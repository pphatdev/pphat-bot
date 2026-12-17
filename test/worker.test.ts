import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { handleRequest } from '../src/index';
import type { Env } from '../src/types';

function createTestEnv(overrides: Partial<Env> = {}): Env {
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pkcs1Pem = privateKey.export({ type: 'pkcs1', format: 'pem' }).toString();

  return {
    APP_SLUG: 'pphat',
    APP_PAGE_URL: 'https://github.com/apps/pphat',
    APP_INSTALL_URL: 'https://github.com/apps/pphat/installations/new',
    PPHAT_APP_ID: '123456',
    PPHAT_APP_PRIVATE_KEY: pkcs1Pem,
    ...overrides,
  };
}

function mockGitHubFetch(handlers: Record<string, (init?: RequestInit) => Response | Promise<Response>>): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input.toString());
    const key = `${(init?.method || 'GET').toUpperCase()} ${url.pathname}${url.search}`;
    const handler = handlers[key] ?? handlers[`${(init?.method || 'GET').toUpperCase()} ${url.pathname}`];
    if (!handler) {
      throw new Error(`Unexpected GitHub API call in test: ${key}`);
    }
    return handler(init);
  }) as typeof fetch;
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('pphat-bot Worker routes', () => {
  it('serves service info and health status without leaking secrets', async () => {
    const env = createTestEnv();
    const rootRes = await handleRequest(new Request('https://bot.pphat.me/'), env);
    expect(rootRes.status).toBe(200);
    const rootJson = (await rootRes.json()) as Record<string, unknown>;
    expect(rootJson.service).toBe('pphat-bot');

    const healthRes = await handleRequest(new Request('https://bot.pphat.me/health'), env);
    expect(healthRes.status).toBe(200);
    expect(await healthRes.json()).toEqual({ ok: true, configured: true });
  });

  it('returns APP_NOT_INSTALLED with installUrl when app is not installed on repo', async () => {
    const env = createTestEnv();
    const fetchMock = mockGitHubFetch({
      'GET /user': () => json({ login: 'contributor' }),
      'GET /repos/pphatdev/pphat.me': () =>
        json({ full_name: 'pphatdev/pphat.me', default_branch: 'master', permissions: { push: true } }),
      'GET /repos/pphatdev/pphat.me/installation': () => json({ message: 'Not Found' }, 404),
    });

    const res = await handleRequest(
      new Request('https://bot.pphat.me/api/installation?repo=pphatdev/pphat.me', {
        headers: { authorization: 'Bearer ghu_caller' },
      }),
      env,
      fetchMock,
    );

    expect(res.status).toBe(422);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.error).toBe('APP_NOT_INSTALLED');
    expect(body.installUrl).toBe('https://github.com/apps/pphat/installations/new');
  });

  it('blocks callers who lack push access on the target repository', async () => {
    const env = createTestEnv();
    const fetchMock = mockGitHubFetch({
      'GET /user': () => json({ login: 'stranger' }),
      'GET /repos/pphatdev/pphat.me': () =>
        json({ full_name: 'pphatdev/pphat.me', default_branch: 'master', permissions: { pull: true, push: false } }),
    });

    const res = await handleRequest(
      new Request('https://bot.pphat.me/api/pulls', {
        method: 'POST',
        headers: {
          authorization: 'Bearer ghu_stranger',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          repo: 'pphatdev/pphat.me',
          title: 'feat: unauthorized',
          body: 'Should fail',
          head: 'feat/test',
        }),
      }),
      env,
      fetchMock,
    );

    expect(res.status).toBe(403);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.error).toBe('FORBIDDEN');
  });

  it('mints scoped installation token and opens PR as pphat[bot]', async () => {
    const env = createTestEnv();
    let capturedPrBody = '';
    let capturedAuth = '';
    let capturedTokenScope: unknown = null;

    const fetchMock = mockGitHubFetch({
      'GET /user': () => json({ login: 'alice' }),
      'GET /repos/pphatdev/pphat.me': () =>
        json({ full_name: 'pphatdev/pphat.me', default_branch: 'master', permissions: { push: true } }),
      'GET /repos/pphatdev/pphat.me/installation': () =>
        json({
          id: 777,
          account: { login: 'pphatdev', type: 'User' },
          permissions: { pull_requests: 'write', metadata: 'read' },
        }),
      'POST /app/installations/777/access_tokens': (init) => {
        capturedTokenScope = JSON.parse(String(init?.body || '{}'));
        return json({ token: 'ghs_install_token' }, 201);
      },
      'POST /repos/pphatdev/pphat.me/pulls': (init) => {
        capturedAuth = (init?.headers as Record<string, string>)['Authorization'] || '';
        const parsed = JSON.parse(String(init?.body || '{}')) as { body: string };
        capturedPrBody = parsed.body;
        return json(
          {
            number: 222,
            html_url: 'https://github.com/pphatdev/pphat.me/pull/222',
            user: { login: 'pphat[bot]' },
          },
          201,
        );
      },
    });

    const res = await handleRequest(
      new Request('https://bot.pphat.me/api/pulls', {
        method: 'POST',
        headers: {
          authorization: 'Bearer ghu_alice',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          repo: 'pphatdev/pphat.me',
          title: 'fix(nav): resolve overlap',
          body: 'Fixed mobile navbar z-index.',
          head: 'fix/mobile-nav',
          base: 'master',
          issue: 55,
        }),
      }),
      env,
      fetchMock,
    );

    expect(res.status).toBe(201);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toEqual({
      ok: true,
      alreadyExists: false,
      repo: 'pphatdev/pphat.me',
      prNumber: 222,
      prUrl: 'https://github.com/pphatdev/pphat.me/pull/222',
      author: 'pphat[bot]',
      requestedBy: 'alice',
      installedBy: 'pphatdev',
      mentioned: '@pphatdev',
      head: 'fix/mobile-nav',
      base: 'master',
    });
    expect(capturedAuth).toBe('Bearer ghs_install_token');
    expect(capturedTokenScope).toEqual({
      repositories: ['pphat.me'],
      permissions: { pull_requests: 'write' },
    });
    // The installation grants no contents access, so none is requested.
    expect(capturedPrBody).toBe('@pphatdev\n\nFixed mobile navbar z-index.\n\nCloses #55');
  });

  it('opens the PR against the repository default branch when base is omitted', async () => {
    const env = createTestEnv();
    let capturedPr: Record<string, unknown> = {};

    const fetchMock = mockGitHubFetch({
      'GET /user': () => json({ login: 'alice' }),
      'GET /repos/pphatdev/pphat.me': () =>
        // A repository whose default branch is neither "master" nor the caller's guess.
        json({ full_name: 'pphatdev/pphat.me', default_branch: 'trunk', permissions: { push: true } }),
      'GET /repos/pphatdev/pphat.me/installation': () =>
        json({
          id: 777,
          account: { login: 'pphatdev', type: 'User' },
          permissions: { pull_requests: 'write', metadata: 'read' },
        }),
      'POST /app/installations/777/access_tokens': () => json({ token: 'ghs_install_token' }, 201),
      'POST /repos/pphatdev/pphat.me/pulls': (init) => {
        capturedPr = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
        return json(
          { number: 7, html_url: 'https://github.com/pphatdev/pphat.me/pull/7', user: { login: 'pphat[bot]' } },
          201,
        );
      },
    });

    const res = await handleRequest(
      new Request('https://bot.pphat.me/api/pulls', {
        method: 'POST',
        headers: { authorization: 'Bearer ghu_alice', 'content-type': 'application/json' },
        body: JSON.stringify({
          repo: 'pphatdev/pphat.me',
          title: 'feat: no base given',
          body: 'Body',
          head: 'feat/branch',
        }),
      }),
      env,
      fetchMock,
    );

    expect(res.status).toBe(201);
    expect(capturedPr.base).toBe('trunk');
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.base).toBe('trunk');
  });

  it('rejects a head that equals the resolved default branch', async () => {
    const env = createTestEnv();

    const fetchMock = mockGitHubFetch({
      'GET /user': () => json({ login: 'alice' }),
      'GET /repos/pphatdev/pphat.me': () =>
        json({ full_name: 'pphatdev/pphat.me', default_branch: 'main', permissions: { push: true } }),
      'GET /repos/pphatdev/pphat.me/installation': () =>
        json({
          id: 777,
          account: { login: 'pphatdev', type: 'User' },
          permissions: { pull_requests: 'write', metadata: 'read' },
        }),
    });

    const res = await handleRequest(
      new Request('https://bot.pphat.me/api/pulls', {
        method: 'POST',
        headers: { authorization: 'Bearer ghu_alice', 'content-type': 'application/json' },
        body: JSON.stringify({
          repo: 'pphatdev/pphat.me',
          title: 'feat: same branch',
          body: 'Body',
          head: 'main',
        }),
      }),
      env,
      fetchMock,
    );

    expect(res.status).toBe(400);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.error).toBe('INVALID_PAYLOAD');
  });

  it('requests contents: read for pull requests so private repo refs resolve', async () => {
    const env = createTestEnv();
    let capturedTokenScope: unknown = null;

    const fetchMock = mockGitHubFetch({
      'GET /user': () => json({ login: 'alice' }),
      'GET /repos/pphatdev/secret-repo': () =>
        json({ full_name: 'pphatdev/secret-repo', default_branch: 'main', permissions: { push: true }, private: true }),
      'GET /repos/pphatdev/secret-repo/installation': () =>
        json({
          id: 777,
          account: { login: 'pphatdev', type: 'User' },
          permissions: { pull_requests: 'write', contents: 'read', metadata: 'read' },
        }),
      'POST /app/installations/777/access_tokens': (init) => {
        capturedTokenScope = JSON.parse(String(init?.body || '{}'));
        return json({ token: 'ghs_install_token' }, 201);
      },
      'POST /repos/pphatdev/secret-repo/pulls': () =>
        json({ number: 9, html_url: 'https://github.com/pphatdev/secret-repo/pull/9', user: { login: 'pphat[bot]' } }, 201),
    });

    const res = await handleRequest(
      new Request('https://bot.pphat.me/api/pulls', {
        method: 'POST',
        headers: { authorization: 'Bearer ghu_alice', 'content-type': 'application/json' },
        body: JSON.stringify({
          repo: 'pphatdev/secret-repo',
          title: 'fix: private repo',
          body: 'Body',
          head: 'fix/branch',
          base: 'main',
        }),
      }),
      env,
      fetchMock,
    );

    expect(res.status).toBe(201);
    expect(capturedTokenScope).toEqual({
      repositories: ['secret-repo'],
      permissions: { pull_requests: 'write', contents: 'read' },
    });
  });

  it('surfaces GitHub validation details instead of a bare "Validation Failed"', async () => {
    const env = createTestEnv();

    const fetchMock = mockGitHubFetch({
      'GET /user': () => json({ login: 'alice' }),
      'GET /repos/pphatdev/pphat.me': () =>
        json({ full_name: 'pphatdev/pphat.me', default_branch: 'main', permissions: { push: true } }),
      'GET /repos/pphatdev/pphat.me/installation': () =>
        json({
          id: 777,
          account: { login: 'pphatdev', type: 'User' },
          permissions: { pull_requests: 'write', metadata: 'read' },
        }),
      'POST /app/installations/777/access_tokens': () => json({ token: 'ghs_install_token' }, 201),
      'POST /repos/pphatdev/pphat.me/pulls': () =>
        json(
          {
            message: 'Validation Failed',
            errors: [{ resource: 'PullRequest', field: 'head', code: 'invalid' }],
          },
          422,
        ),
      'GET /repos/pphatdev/pphat.me/pulls': () => json([]),
    });

    const res = await handleRequest(
      new Request('https://bot.pphat.me/api/pulls', {
        method: 'POST',
        headers: { authorization: 'Bearer ghu_alice', 'content-type': 'application/json' },
        body: JSON.stringify({
          repo: 'pphatdev/pphat.me',
          title: 'fix: nope',
          body: 'Body',
          head: 'missing/branch',
          base: 'main',
        }),
      }),
      env,
      fetchMock,
    );

    expect(res.status).toBe(422);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.error).toBe('GITHUB_VALIDATION_FAILED');
    expect(body.message).toBe('Validation Failed (head: invalid)');
    expect(JSON.stringify(body)).not.toContain('ghs_install_token');
  });

  it('auto-mentions the installer account on any other repo when mention is omitted', async () => {
    const env = createTestEnv();
    let capturedPrBody = '';

    const fetchMock = mockGitHubFetch({
      'GET /user': () => json({ login: 'contributor' }),
      'GET /repos/bob/cool-app': () =>
        json({ full_name: 'bob/cool-app', default_branch: 'main', permissions: { push: true } }),
      'GET /repos/bob/cool-app/installation': () =>
        json({
          id: 888,
          account: { login: 'bob', type: 'User' },
          permissions: { pull_requests: 'write' },
        }),
      'POST /app/installations/888/access_tokens': () => json({ token: 'ghs_bob_token' }, 201),
      'POST /repos/bob/cool-app/pulls': (init) => {
        const parsed = JSON.parse(String(init?.body || '{}')) as { body: string };
        capturedPrBody = parsed.body;
        return json(
          {
            number: 10,
            html_url: 'https://github.com/bob/cool-app/pull/10',
            user: { login: 'pphat[bot]' },
          },
          201,
        );
      },
    });

    const res = await handleRequest(
      new Request('https://bot.pphat.me/api/pulls', {
        method: 'POST',
        headers: {
          authorization: 'Bearer ghu_contrib',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          repo: 'bob/cool-app',
          title: 'feat: add feature',
          body: 'Implemented feature.',
          head: 'feat/add',
          base: 'main',
          issue: 4,
        }),
      }),
      env,
      fetchMock,
    );

    expect(res.status).toBe(201);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.installedBy).toBe('bob');
    expect(body.mentioned).toBe('@bob');
    expect(capturedPrBody).toBe('@bob\n\nImplemented feature.\n\nCloses #4');
  });

  it('falls back to caller handle when installed on an Organization and no explicit mention is provided', async () => {
    const env = createTestEnv();
    let capturedPrBody = '';

    const fetchMock = mockGitHubFetch({
      'GET /user': () => json({ login: 'dev-user' }),
      'GET /repos/acme-org/web': () =>
        json({ full_name: 'acme-org/web', default_branch: 'main', permissions: { push: true } }),
      'GET /repos/acme-org/web/installation': () =>
        json({
          id: 999,
          account: { login: 'acme-org', type: 'Organization' },
          permissions: { pull_requests: 'write' },
        }),
      'POST /app/installations/999/access_tokens': () => json({ token: 'ghs_org_token' }, 201),
      'POST /repos/acme-org/web/pulls': (init) => {
        const parsed = JSON.parse(String(init?.body || '{}')) as { body: string };
        capturedPrBody = parsed.body;
        return json(
          {
            number: 3,
            html_url: 'https://github.com/acme-org/web/pull/3',
            user: { login: 'pphat[bot]' },
          },
          201,
        );
      },
    });

    const res = await handleRequest(
      new Request('https://bot.pphat.me/api/pulls', {
        method: 'POST',
        headers: {
          authorization: 'Bearer ghu_dev',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          repo: 'acme-org/web',
          title: 'fix: org fallback',
          body: 'Fixed issue.',
          head: 'fix/org',
          base: 'main',
        }),
      }),
      env,
      fetchMock,
    );

    expect(res.status).toBe(201);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.installedBy).toBe('acme-org');
    expect(body.mentioned).toBe('@dev-user');
    expect(capturedPrBody).toBe('@dev-user\n\nFixed issue.');
  });

  it('enforces ALLOWED_OWNERS when configured', async () => {
    const env = createTestEnv({ ALLOWED_OWNERS: 'pphatdev' });
    const res = await handleRequest(
      new Request('https://bot.pphat.me/api/installation?repo=otherorg/repo', {
        headers: { authorization: 'Bearer ghu_alice' },
      }),
      env,
    );
    expect(res.status).toBe(403);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.error).toBe('OWNER_NOT_ALLOWED');
  });

  it('requires both issues and pull_requests write permissions on /api/installation', async () => {
    const env = createTestEnv();
    const fetchMock = mockGitHubFetch({
      'GET /user': () => json({ login: 'pphatdev' }),
      'GET /repos/pphatdev/pphat.me': () =>
        json({ full_name: 'pphatdev/pphat.me', default_branch: 'master', permissions: { admin: true } }),
      'GET /repos/pphatdev/pphat.me/installation': () =>
        json({
          id: 777,
          account: { login: 'pphatdev', type: 'User' },
          permissions: { issues: 'read', pull_requests: 'write' },
        }),
    });

    const res = await handleRequest(
      new Request('https://bot.pphat.me/api/installation?repo=pphatdev/pphat.me', {
        headers: { authorization: 'Bearer ghu_pphat' },
      }),
      env,
      fetchMock,
    );

    expect(res.status).toBe(403);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.error).toBe('APP_MISSING_PERMISSIONS');
    expect(body.permissionsUrl).toBe('https://github.com/settings/apps/pphat/permissions');
  });

  it('creates an issue as pphat[bot] via POST /api/issues', async () => {
    const env = createTestEnv();
    let capturedTokenScope: unknown = null;

    const fetchMock = mockGitHubFetch({
      'GET /user': () => json({ login: 'alice' }),
      'GET /repos/pphatdev/pphat.me': () =>
        json({ full_name: 'pphatdev/pphat.me', default_branch: 'master', permissions: { push: true } }),
      'GET /repos/pphatdev/pphat.me/installation': () =>
        json({
          id: 777,
          account: { login: 'pphatdev', type: 'User' },
          permissions: { issues: 'write', pull_requests: 'write' },
        }),
      'POST /app/installations/777/access_tokens': (init) => {
        capturedTokenScope = JSON.parse(String(init?.body || '{}'));
        return json({ token: 'ghs_issue_token' }, 201);
      },
      'POST /repos/pphatdev/pphat.me/issues': () =>
        json(
          {
            number: 99,
            html_url: 'https://github.com/pphatdev/pphat.me/issues/99',
            user: { login: 'pphat[bot]' },
          },
          201,
        ),
    });

    const res = await handleRequest(
      new Request('https://bot.pphat.me/api/issues', {
        method: 'POST',
        headers: {
          authorization: 'Bearer ghu_alice',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          repo: 'pphatdev/pphat.me',
          title: 'fix(nav): mobile alignment',
          body: 'Align nav items on mobile.',
          labels: ['bug'],
        }),
      }),
      env,
      fetchMock,
    );

    expect(res.status).toBe(201);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toEqual({
      ok: true,
      repo: 'pphatdev/pphat.me',
      issueNumber: 99,
      issueUrl: 'https://github.com/pphatdev/pphat.me/issues/99',
      author: 'pphat[bot]',
      requestedBy: 'alice',
      installedBy: 'pphatdev',
    });
    expect(capturedTokenScope).toEqual({
      repositories: ['pphat.me'],
      permissions: { issues: 'write' },
    });
  });

  it('posts a comment as pphat[bot] via POST /api/comments', async () => {
    const env = createTestEnv();

    const fetchMock = mockGitHubFetch({
      'GET /user': () => json({ login: 'alice' }),
      'GET /repos/pphatdev/pphat.me': () =>
        json({ full_name: 'pphatdev/pphat.me', default_branch: 'master', permissions: { push: true } }),
      'GET /repos/pphatdev/pphat.me/installation': () =>
        json({
          id: 777,
          account: { login: 'pphatdev', type: 'User' },
          permissions: { issues: 'write', pull_requests: 'write' },
        }),
      'POST /app/installations/777/access_tokens': () => json({ token: 'ghs_comment_token' }, 201),
      'POST /repos/pphatdev/pphat.me/issues/99/comments': () =>
        json(
          {
            id: 5001,
            html_url: 'https://github.com/pphatdev/pphat.me/issues/99#issuecomment-5001',
            user: { login: 'pphat[bot]' },
          },
          201,
        ),
    });

    const res = await handleRequest(
      new Request('https://bot.pphat.me/api/comments', {
        method: 'POST',
        headers: {
          authorization: 'Bearer ghu_alice',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          repo: 'pphatdev/pphat.me',
          issueNumber: 99,
          body: 'Implemented in PR #100.',
        }),
      }),
      env,
      fetchMock,
    );

    expect(res.status).toBe(201);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toEqual({
      ok: true,
      repo: 'pphatdev/pphat.me',
      issueNumber: 99,
      commentId: 5001,
      commentUrl: 'https://github.com/pphatdev/pphat.me/issues/99#issuecomment-5001',
      author: 'pphat[bot]',
      requestedBy: 'alice',
    });
  });
});
