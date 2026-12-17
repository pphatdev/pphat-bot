import { HttpError } from './http';
import type { Env } from './types';

/** Events GitHub sends for a Marketplace listing. */
const HANDLED_EVENTS = new Set(['ping', 'marketplace_purchase']);

const SIGNATURE_HEADER = 'x-hub-signature-256';
const MAX_WEBHOOK_BYTES = 131_072;

function assertWebhookConfigured(env: Env): string {
  const secret = env.MARKETPLACE_WEBHOOK_SECRET?.trim();
  if (!secret) {
    // Never accept an unverified delivery: without the secret there is no way
    // to tell GitHub apart from anyone else who found this public route.
    throw new HttpError(
      500,
      'WEBHOOK_NOT_CONFIGURED',
      'Marketplace webhook secret is not set on this instance.',
    );
  }
  return secret;
}

function hexToBytes(hex: string): Uint8Array | null {
  if (hex.length === 0 || hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) return null;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

/** Length-independent, data-independent comparison. */
function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= (a[i] as number) ^ (b[i] as number);
  }
  return diff === 0;
}

export async function verifyWebhookSignature(
  secret: string,
  rawBody: string,
  signatureHeader: string | null,
): Promise<void> {
  const provided = signatureHeader?.trim() ?? '';
  if (!provided.toLowerCase().startsWith('sha256=')) {
    throw new HttpError(401, 'INVALID_SIGNATURE', 'Missing or malformed X-Hub-Signature-256 header.');
  }

  const providedDigest = hexToBytes(provided.slice('sha256='.length));
  if (!providedDigest) {
    throw new HttpError(401, 'INVALID_SIGNATURE', 'Signature digest is not valid hex.');
  }

  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const expected = new Uint8Array(
    await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(rawBody)),
  );

  if (!timingSafeEqual(expected, providedDigest)) {
    throw new HttpError(401, 'INVALID_SIGNATURE', 'Signature does not match the request body.');
  }
}

/**
 * Handle a GitHub Marketplace delivery.
 *
 * The listing offers a single free plan, so there is no entitlement state to
 * record: a verified delivery is acknowledged and nothing is stored. The
 * signature check is what matters, because this route is unauthenticated.
 */
export async function handleMarketplaceWebhook(request: Request, env: Env) {
  const secret = assertWebhookConfigured(env);

  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > MAX_WEBHOOK_BYTES) {
    throw new HttpError(413, 'PAYLOAD_TOO_LARGE', 'Request body exceeds 128 KiB limit.');
  }

  // The signature covers the exact bytes GitHub sent, so the body must be read
  // as text and verified before it is parsed.
  const rawBody = await request.text();
  if (new TextEncoder().encode(rawBody).byteLength > MAX_WEBHOOK_BYTES) {
    throw new HttpError(413, 'PAYLOAD_TOO_LARGE', 'Request body exceeds 128 KiB limit.');
  }

  await verifyWebhookSignature(secret, rawBody, request.headers.get(SIGNATURE_HEADER));

  const event = request.headers.get('x-github-event')?.trim().toLowerCase() || '';
  if (!HANDLED_EVENTS.has(event)) {
    // Verified, but nothing here acts on it. Say so plainly instead of
    // pretending the event was processed.
    return { ok: true, event: event || null, handled: false };
  }

  let action: string | null = null;
  if (event === 'marketplace_purchase') {
    try {
      const parsed = JSON.parse(rawBody) as { action?: unknown };
      action = typeof parsed.action === 'string' ? parsed.action : null;
    } catch {
      throw new HttpError(400, 'INVALID_JSON', 'Webhook body is not valid JSON.');
    }
  }

  return { ok: true, event, action, handled: true };
}
