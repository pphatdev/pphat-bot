import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { handleRequest } from '../src/index';
import type { Env } from '../src/types';

const SECRET = 'test-marketplace-secret';

function createEnv(overrides: Partial<Env> = {}): Env {
  return {
    APP_SLUG: 'pphat',
    APP_PAGE_URL: 'https://github.com/apps/pphat',
    APP_INSTALL_URL: 'https://github.com/apps/pphat/installations/new',
    MARKETPLACE_WEBHOOK_SECRET: SECRET,
    ...overrides,
  };
}

function sign(body: string, secret = SECRET): string {
  return `sha256=${crypto.createHmac('sha256', secret).update(body).digest('hex')}`;
}

function webhookRequest(
  body: string,
  { event = 'ping', signature }: { event?: string; signature?: string | null } = {},
): Request {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-GitHub-Event': event,
  };
  const value = signature === undefined ? sign(body) : signature;
  if (value !== null) headers['X-Hub-Signature-256'] = value;
  return new Request('https://bot.pphat.me/api/marketplace/webhook', {
    method: 'POST',
    headers,
    body,
  });
}

describe('POST /api/marketplace/webhook', () => {
  it('acknowledges the ping GitHub sends when the hook is created', async () => {
    const body = JSON.stringify({ zen: 'Design for failure.', hook_id: 726276654 });
    const res = await handleRequest(webhookRequest(body), createEnv());

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, event: 'ping', action: null, handled: true });
  });

  it('acknowledges a marketplace_purchase and reports its action', async () => {
    const body = JSON.stringify({ action: 'purchased', marketplace_purchase: { plan: { name: 'Free' } } });
    const res = await handleRequest(webhookRequest(body, { event: 'marketplace_purchase' }), createEnv());

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, event: 'marketplace_purchase', action: 'purchased' });
  });

  it('rejects a body that does not match the signature', async () => {
    const res = await handleRequest(
      webhookRequest('{"zen":"tampered"}', { signature: sign('{"zen":"original"}') }),
      createEnv(),
    );

    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ ok: false, error: 'INVALID_SIGNATURE' });
  });

  it('rejects a signature made with the wrong secret', async () => {
    const body = JSON.stringify({ zen: 'Design for failure.' });
    const res = await handleRequest(
      webhookRequest(body, { signature: sign(body, 'not-the-secret') }),
      createEnv(),
    );

    expect(res.status).toBe(401);
  });

  it('rejects a delivery with no signature header', async () => {
    const res = await handleRequest(webhookRequest('{}', { signature: null }), createEnv());

    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ error: 'INVALID_SIGNATURE' });
  });

  it('rejects a malformed signature header', async () => {
    const res = await handleRequest(webhookRequest('{}', { signature: 'sha256=nothex' }), createEnv());

    expect(res.status).toBe(401);
  });

  it('refuses deliveries instead of trusting them when no secret is configured', async () => {
    const res = await handleRequest(
      webhookRequest('{}'),
      createEnv({ MARKETPLACE_WEBHOOK_SECRET: undefined }),
    );

    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({ error: 'WEBHOOK_NOT_CONFIGURED' });
  });

  it('reports a verified event it does not act on as unhandled', async () => {
    const body = JSON.stringify({ action: 'created' });
    const res = await handleRequest(webhookRequest(body, { event: 'installation' }), createEnv());

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, event: 'installation', handled: false });
  });

  it('rejects GET', async () => {
    const res = await handleRequest(
      new Request('https://bot.pphat.me/api/marketplace/webhook'),
      createEnv(),
    );

    expect(res.status).toBe(405);
  });
});
