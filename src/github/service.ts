import { HttpError, formatPrBody, parseRepoSlug } from '../http';
import type { CreatePullRequestPayload, Env } from '../types';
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

interface GitHubAccessTokenResponse {
  token: string;
}

interface GitHubPullRequest {
  number: number;
  html_url: string;
  user?: {
    login?: string;
  };
}

interface GitHubErrorPayload {
  message?: string;
  errors?: unknown;
}

function getAppLinks(env: Env) {
  return {
    appUrl: env.APP_PAGE_URL || 'https://github.com/apps/pphat',
    installUrl: env.APP_INSTALL_URL || 'https://github.com/apps/pphat/installations/new',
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

  const prPerm = installRes.data.permissions?.pull_requests;
  if (prPerm !== 'write') {
    throw new HttpError(
      403,
      'APP_MISSING_PERMISSIONS',
      `GitHub App installation on ${owner}/${name} has pull_requests=${prPerm || 'none'} (requires "write").`,
      links,
    );
  }

  return installRes.data;
}

export async function checkInstallationStatus(
  callerToken: string,
  rawRepo: string,
  env: Env,
  fetchImpl?: FetchLike,
) {
  const { full, owner, name } = parseRepoSlug(rawRepo);
  const caller = await authorizeCallerForRepo(callerToken, owner, name, env, fetchImpl);
  const { appId, privateKey } = assertAppConfigured(env);
  const appJwt = await createAppJwt(appId, privateKey);
  const installation = await resolveInstallation(appJwt, owner, name, env, fetchImpl);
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

export async function createPullRequestAsBot(
  callerToken: string,
  payload: CreatePullRequestPayload,
  env: Env,
  fetchImpl?: FetchLike,
) {
  const { full, owner, name } = parseRepoSlug(payload.repo);
  const caller = await authorizeCallerForRepo(callerToken, owner, name, env, fetchImpl);
  const { appId, privateKey } = assertAppConfigured(env);
  const appJwt = await createAppJwt(appId, privateKey);
  const installation = await resolveInstallation(appJwt, owner, name, env, fetchImpl);

  const tokenRes = await githubRequest<GitHubAccessTokenResponse & GitHubErrorPayload>(
    env,
    `/app/installations/${installation.id}/access_tokens`,
    {
      method: 'POST',
      token: appJwt,
      body: {
        repositories: [name],
        permissions: { pull_requests: 'write' },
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

  const installationToken = tokenRes.data.token;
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
        base: payload.base,
        draft: Boolean(payload.draft),
      },
      fetchImpl,
    },
  );

  if (prRes.status === 422) {
    const query = `head=${encodeURIComponent(`${owner}:${payload.head}`)}&base=${encodeURIComponent(payload.base)}&state=open`;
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
        base: payload.base,
      };
    }

    throw new HttpError(
      422,
      'GITHUB_VALIDATION_FAILED',
      prRes.data?.message || 'GitHub rejected pull request creation.',
    );
  }

  if (!prRes.ok || !prRes.data?.html_url) {
    throw new HttpError(
      prRes.status >= 400 && prRes.status < 500 ? prRes.status : 502,
      'PR_CREATE_FAILED',
      prRes.data?.message || `GitHub PR creation failed (${prRes.status}).`,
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
    base: payload.base,
  };
}
