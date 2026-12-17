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
        json({ id: 777, permissions: { pull_requests: 'write', metadata: 'read' } }),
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
          mention: '@pphatdev',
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
      head: 'fix/mobile-nav',
      base: 'master',
    });
    expect(capturedAuth).toBe('Bearer ghs_install_token');
    expect(capturedTokenScope).toEqual({
      repositories: ['pphat.me'],
      permissions: { pull_requests: 'write' },
    });
    expect(capturedPrBody).toBe('@pphatdev\n\nFixed mobile navbar z-index.\n\nCloses #55');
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
});
