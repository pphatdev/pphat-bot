import { HttpError, formatPrBody, parseRepoSlug } from '../http';
import type {
  CreateCommentPayload,
  CreateIssuePayload,
  CreatePullRequestPayload,
  Env,
} from '../types';
import { type FetchLike, githubRequest } from './client';
import { createAppJwt } from './jwt';

interface GitHubUser {
  login: string;
}

interface GitHubRepo {
  full_name: string;
  default_branch: string;
  permissions?: {
    admin?: boolean;
    maintain?: boolean;
    push?: boolean;
    triage?: boolean;
    pull?: boolean;
  };
}

interface GitHubInstallation {
  id: number;
  account?: {
    login?: string;
    type?: string;
  };
  permissions?: Record<string, string>;
}

interface GitHubAccessTokenResponse {
  token: string;
}

interface GitHubIssueResponse {
  number: number;
  html_url: string;
  user?: {
    login?: string;
  };
}

interface GitHubPullRequest {
  number: number;
  html_url: string;
  user?: {
    login?: string;
  };
}

interface GitHubCommentResponse {
  id: number;
  html_url: string;
  user?: {
    login?: string;
  };
}

interface GitHubErrorPayload {
  message?: string;
  errors?: unknown;
}

type RequiredPermission = 'issues' | 'pull_requests';

/**
 * Permissions asked for when minting an installation token. `contents: read`
 * is not a capability the bot uses directly: GitHub resolves the head and base
 * refs when creating a pull request, and on a private repository it cannot do
 * that with `pull_requests` alone — it answers 422 Validation Failed.
 */
type TokenPermissions = Partial<{
  issues: 'write';
  pull_requests: 'write';
  contents: 'read';
}>;

/** GitHub's `errors` array, flattened to one line a caller can act on. */
function describeGitHubErrors(payload: GitHubErrorPayload | null | undefined): string | undefined {
  const errors = payload?.errors;
  if (!Array.isArray(errors) || errors.length === 0) return undefined;

  const parts = errors
    .map((entry) => {
      if (typeof entry === 'string') return entry;
      if (!entry || typeof entry !== 'object') return undefined;
      const e = entry as { field?: unknown; code?: unknown; message?: unknown };
      const field = typeof e.field === 'string' ? e.field : undefined;
      const code = typeof e.code === 'string' ? e.code : undefined;
      const message = typeof e.message === 'string' ? e.message : undefined;
      const detail = message || code;
      if (!detail) return undefined;
      return field ? `${field}: ${detail}` : detail;
    })
    .filter((part): part is string => Boolean(part));

  return parts.length > 0 ? parts.join('; ') : undefined;
}

function getAppLinks(env: Env) {
  const slug = env.APP_SLUG || 'pphat';
  return {
    appUrl: env.APP_PAGE_URL || `https://github.com/apps/${slug}`,
    installUrl: env.APP_INSTALL_URL || `https://github.com/apps/${slug}/installations/new`,
    permissionsUrl: `https://github.com/settings/apps/${slug}/permissions`,
    installationsSettingsUrl: 'https://github.com/settings/installations',
  };
}

function assertAppConfigured(env: Env): { appId: string; privateKey: string } {
  const appId = env.PPHAT_APP_ID?.trim();
  const privateKey = env.PPHAT_APP_PRIVATE_KEY?.trim();
  if (!appId || !privateKey) {
    throw new HttpError(
      500,
      'SERVER_NOT_CONFIGURED',
      'Worker secrets PPHAT_APP_ID and PPHAT_APP_PRIVATE_KEY are not configured.',
    );
  }
  return { appId, privateKey };
}

function assertOwnerAllowed(owner: string, env: Env) {
  const raw = env.ALLOWED_OWNERS?.trim();
  if (!raw) return;
  const allowed = new Set(
    raw
      .split(',')
      .map((entry) => entry.trim().toLowerCase())
      .filter(Boolean),
  );
  if (allowed.size > 0 && !allowed.has(owner.toLowerCase())) {
    throw new HttpError(403, 'OWNER_NOT_ALLOWED', `Repository owner "${owner}" is not enabled on this bot instance.`);
  }
}

function resolveMentionHandle(
  installation: GitHubInstallation,
  callerLogin: string,
  explicitMention?: string,
): string {
  if (explicitMention) return explicitMention;
  const accountLogin = installation.account?.login?.trim();
  const accountType = installation.account?.type;
  // GitHub @mentions ping personal user accounts; if an Organization owns the installation, fall back to the caller.
  if (accountLogin && accountType !== 'Organization') {
    return `@${accountLogin}`;
  }
  return `@${callerLogin}`;
}

async function authorizeCallerForRepo(
  callerToken: string,
  owner: string,
  name: string,
  env: Env,
  fetchImpl?: FetchLike,
): Promise<{ login: string; repo: GitHubRepo }> {
  assertOwnerAllowed(owner, env);

  const userRes = await githubRequest<GitHubUser & GitHubErrorPayload>(env, '/user', {
    token: callerToken,
    fetchImpl,
  });
  if (userRes.status === 401) {
    throw new HttpError(401, 'INVALID_CALLER_TOKEN', 'Provided GitHub user token is invalid or expired.');
  }
  if (!userRes.ok || !userRes.data?.login) {
    throw new HttpError(502, 'GITHUB_UPSTREAM_ERROR', `Failed to verify caller identity (${userRes.status}).`);
  }

  const repoRes = await githubRequest<GitHubRepo & GitHubErrorPayload>(env, `/repos/${owner}/${name}`, {
    token: callerToken,
    fetchImpl,
  });
  if (repoRes.status === 404) {
    throw new HttpError(
      404,
      'REPO_NOT_FOUND',
      `Repository ${owner}/${name} was not found or caller @${userRes.data.login} lacks access.`,
    );
  }
  if (!repoRes.ok || !repoRes.data) {
    throw new HttpError(502, 'GITHUB_UPSTREAM_ERROR', `Failed to inspect repository access (${repoRes.status}).`);
  }

  const perms = repoRes.data.permissions;
  const canWrite = Boolean(perms?.push || perms?.maintain || perms?.admin);
  if (!canWrite) {
    throw new HttpError(
      403,
      'FORBIDDEN',
      `GitHub user @${userRes.data.login} does not have push/write permission on ${owner}/${name}.`,
    );
  }

  return { login: userRes.data.login, repo: repoRes.data };
}

async function resolveInstallation(
  appJwt: string,
  owner: string,
  name: string,
  requiredWritePerms: RequiredPermission[],
  env: Env,
  fetchImpl?: FetchLike,
): Promise<GitHubInstallation> {
  const links = getAppLinks(env);
  const installRes = await githubRequest<GitHubInstallation & GitHubErrorPayload>(
    env,
    `/repos/${owner}/${name}/installation`,
    { token: appJwt, fetchImpl },
  );

  if (installRes.status === 404) {
    throw new HttpError(
      422,
      'APP_NOT_INSTALLED',
      `GitHub App "${env.APP_SLUG || 'pphat'}" is not installed on ${owner}/${name}.`,
      links,
    );
  }
  if (!installRes.ok || !installRes.data?.id) {
    throw new HttpError(
      502,
      'GITHUB_UPSTREAM_ERROR',
      `Failed to verify app installation on ${owner}/${name} (${installRes.status}).`,
    );
  }

  const perms = installRes.data.permissions ?? {};
  const missing = requiredWritePerms.filter((perm) => perms[perm] !== 'write');
  if (missing.length > 0) {
    const details = missing.map((perm) => `${perm}=${perms[perm] || 'none'}`).join(', ');
    throw new HttpError(
      403,
      'APP_MISSING_PERMISSIONS',
      `GitHub App installation on ${owner}/${name} requires write permission (${details}).`,
      links,
    );
  }

  return installRes.data;
}

async function mintInstallationToken(
  appJwt: string,
  installationId: number,
  repoName: string,
  permissions: TokenPermissions,
  env: Env,
  fetchImpl?: FetchLike,
): Promise<string> {
  const tokenRes = await githubRequest<GitHubAccessTokenResponse & GitHubErrorPayload>(
    env,
    `/app/installations/${installationId}/access_tokens`,
    {
      method: 'POST',
      token: appJwt,
      body: {
        repositories: [repoName],
        permissions,
      },
      fetchImpl,
    },
  );
  if (!tokenRes.ok || !tokenRes.data?.token) {
    throw new HttpError(
      502,
      'INSTALLATION_TOKEN_FAILED',
      `Failed to mint installation token (${tokenRes.status}).`,
    );
  }
  return tokenRes.data.token;
}

async function prepareRepoBotAction(
  callerToken: string,
  rawRepo: string,
  requiredWritePerms: RequiredPermission[],
  env: Env,
  fetchImpl?: FetchLike,
) {
  const { full, owner, name } = parseRepoSlug(rawRepo);
  const caller = await authorizeCallerForRepo(callerToken, owner, name, env, fetchImpl);
  const { appId, privateKey } = assertAppConfigured(env);
  const appJwt = await createAppJwt(appId, privateKey);
  const installation = await resolveInstallation(appJwt, owner, name, requiredWritePerms, env, fetchImpl);
  return { full, owner, name, caller, repo: caller.repo, appJwt, installation };
}

export async function checkInstallationStatus(
  callerToken: string,
  rawRepo: string,
  env: Env,
  fetchImpl?: FetchLike,
) {
  const { full, caller, installation } = await prepareRepoBotAction(
    callerToken,
    rawRepo,
    ['issues', 'pull_requests'],
    env,
    fetchImpl,
  );
  const links = getAppLinks(env);
  const installedBy = installation.account?.login?.trim() || null;
  const accountType = installation.account?.type ?? null;
  const defaultMention = resolveMentionHandle(installation, caller.login);

  return {
    ok: true,
    repo: full,
    requestedBy: caller.login,
    installed: true,
    installationId: installation.id,
    installedBy,
    accountType,
    defaultMention,
    permissions: installation.permissions ?? {},
    ...links,
  };
}

export async function createIssueAsBot(
  callerToken: string,
  payload: CreateIssuePayload,
  env: Env,
  fetchImpl?: FetchLike,
) {
  const { full, owner, name, caller, appJwt, installation } = await prepareRepoBotAction(
    callerToken,
    payload.repo,
    ['issues'],
    env,
    fetchImpl,
  );

  const installationToken = await mintInstallationToken(
    appJwt,
    installation.id,
    name,
    { issues: 'write' },
    env,
    fetchImpl,
  );

  const installedBy = installation.account?.login?.trim() || null;
  const formattedBody = formatPrBody({
    body: payload.body,
    mention: payload.mention,
  });

  const issueRes = await githubRequest<GitHubIssueResponse & GitHubErrorPayload>(
    env,
    `/repos/${owner}/${name}/issues`,
    {
      method: 'POST',
      token: installationToken,
      body: {
        title: payload.title,
        body: formattedBody,
        ...(payload.labels ? { labels: payload.labels } : {}),
        ...(payload.assignees ? { assignees: payload.assignees } : {}),
      },
      fetchImpl,
    },
  );

  if (!issueRes.ok || !issueRes.data?.html_url) {
    throw new HttpError(
      issueRes.status >= 400 && issueRes.status < 500 ? issueRes.status : 502,
      'ISSUE_CREATE_FAILED',
      [issueRes.data?.message || `GitHub issue creation failed (${issueRes.status}).`, describeGitHubErrors(issueRes.data)]
        .filter(Boolean)
        .join(' — '),
    );
  }

  return {
    ok: true,
    repo: full,
    issueNumber: issueRes.data.number,
    issueUrl: issueRes.data.html_url,
    author: issueRes.data.user?.login ?? `${env.APP_SLUG || 'pphat'}[bot]`,
    requestedBy: caller.login,
    installedBy,
  };
}

export async function createPullRequestAsBot(
  callerToken: string,
  payload: CreatePullRequestPayload,
  env: Env,
  fetchImpl?: FetchLike,
) {
  const { full, owner, name, caller, repo, appJwt, installation } = await prepareRepoBotAction(
    callerToken,
    payload.repo,
    ['pull_requests'],
    env,
    fetchImpl,
  );

  // An omitted base means this repository's default branch — main, master, or
  // anything else its owner chose. Only GitHub knows which, and it told us in
  // the access check above.
  const base = payload.base ?? repo.default_branch;
  if (!base) {
    throw new HttpError(
      502,
      'GITHUB_UPSTREAM_ERROR',
      `GitHub did not report a default branch for ${full}; pass "base" explicitly.`,
    );
  }
  if (payload.head === base) {
    throw new HttpError(400, 'INVALID_PAYLOAD', '"head" and "base" branches must differ.');
  }

  // Ask for contents: read as well, so GitHub can resolve head and base on a
  // private repository. Only when the installation holds it: requesting a
  // permission an installation was never granted fails the mint outright.
  const contentsGrant = installation.permissions?.contents;
  const prTokenPermissions: TokenPermissions = {
    pull_requests: 'write',
    ...(contentsGrant === 'read' || contentsGrant === 'write' ? { contents: 'read' as const } : {}),
  };

  const installationToken = await mintInstallationToken(
    appJwt,
    installation.id,
    name,
    prTokenPermissions,
    env,
    fetchImpl,
  );

  const installedBy = installation.account?.login?.trim() || null;
  const mentionHandle = resolveMentionHandle(installation, caller.login, payload.mention);
  const formattedBody = formatPrBody({
    body: payload.body,
    issue: payload.issue,
    mention: mentionHandle,
  });

  const prRes = await githubRequest<GitHubPullRequest & GitHubErrorPayload>(
    env,
    `/repos/${owner}/${name}/pulls`,
    {
      method: 'POST',
      token: installationToken,
      body: {
        title: payload.title,
        body: formattedBody,
        head: payload.head,
        base,
        draft: Boolean(payload.draft),
      },
      fetchImpl,
    },
  );

  if (prRes.status === 422) {
    const query = `head=${encodeURIComponent(`${owner}:${payload.head}`)}&base=${encodeURIComponent(base)}&state=open`;
    const existingRes = await githubRequest<GitHubPullRequest[]>(
      env,
      `/repos/${owner}/${name}/pulls?${query}`,
      { token: installationToken, fetchImpl },
    );
    if (existingRes.ok && Array.isArray(existingRes.data) && existingRes.data.length > 0) {
      const existing = existingRes.data[0]!;
      return {
        ok: true,
        alreadyExists: true,
        repo: full,
        prNumber: existing.number,
        prUrl: existing.html_url,
        author: existing.user?.login ?? `${env.APP_SLUG || 'pphat'}[bot]`,
        requestedBy: caller.login,
        installedBy,
        mentioned: mentionHandle,
        head: payload.head,
        base,
      };
    }

    const detail = describeGitHubErrors(prRes.data);
    const reason = prRes.data?.message || 'GitHub rejected pull request creation.';
    throw new HttpError(
      422,
      'GITHUB_VALIDATION_FAILED',
      detail ? `${reason} (${detail})` : reason,
    );
  }

  if (!prRes.ok || !prRes.data?.html_url) {
    throw new HttpError(
      prRes.status >= 400 && prRes.status < 500 ? prRes.status : 502,
      'PR_CREATE_FAILED',
      [prRes.data?.message || `GitHub PR creation failed (${prRes.status}).`, describeGitHubErrors(prRes.data)]
        .filter(Boolean)
        .join(' — '),
    );
  }

  return {
    ok: true,
    alreadyExists: false,
    repo: full,
    prNumber: prRes.data.number,
    prUrl: prRes.data.html_url,
    author: prRes.data.user?.login ?? `${env.APP_SLUG || 'pphat'}[bot]`,
    requestedBy: caller.login,
    installedBy,
    mentioned: mentionHandle,
    head: payload.head,
    base,
  };
}

export async function createCommentAsBot(
  callerToken: string,
  payload: CreateCommentPayload,
  env: Env,
  fetchImpl?: FetchLike,
) {
  const { full, owner, name, caller, appJwt, installation } = await prepareRepoBotAction(
    callerToken,
    payload.repo,
    [],
    env,
    fetchImpl,
  );

  const perms = installation.permissions ?? {};
  const tokenPerms: Partial<Record<RequiredPermission, 'write'>> = {};
  if (perms.issues === 'write') tokenPerms.issues = 'write';
  if (perms.pull_requests === 'write') tokenPerms.pull_requests = 'write';

  if (!tokenPerms.issues && !tokenPerms.pull_requests) {
    throw new HttpError(
      403,
      'APP_MISSING_PERMISSIONS',
      `GitHub App installation on ${owner}/${name} requires write permission for issues or pull_requests.`,
      getAppLinks(env),
    );
  }

  const installationToken = await mintInstallationToken(
    appJwt,
    installation.id,
    name,
    tokenPerms,
    env,
    fetchImpl,
  );

  const commentRes = await githubRequest<GitHubCommentResponse & GitHubErrorPayload>(
    env,
    `/repos/${owner}/${name}/issues/${payload.issueNumber}/comments`,
    {
      method: 'POST',
      token: installationToken,
      body: { body: payload.body },
      fetchImpl,
    },
  );

  if (!commentRes.ok || !commentRes.data?.html_url) {
    throw new HttpError(
      commentRes.status >= 400 && commentRes.status < 500 ? commentRes.status : 502,
      'COMMENT_CREATE_FAILED',
      [commentRes.data?.message || `GitHub comment creation failed (${commentRes.status}).`, describeGitHubErrors(commentRes.data)]
        .filter(Boolean)
        .join(' — '),
    );
  }

  return {
    ok: true,
    repo: full,
    issueNumber: payload.issueNumber,
    commentId: commentRes.data.id,
    commentUrl: commentRes.data.html_url,
    author: commentRes.data.user?.login ?? `${env.APP_SLUG || 'pphat'}[bot]`,
    requestedBy: caller.login,
  };
}
