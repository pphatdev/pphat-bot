import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createAppJwt } from '../src/github/jwt';

function verifyJwt(jwt: string, publicKey: crypto.KeyObject) {
  const parts = jwt.split('.');
  expect(parts).toHaveLength(3);
  const [headerB64, payloadB64, sigB64] = parts as [string, string, string];
  const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8'));
  const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  const valid = crypto.verify(
    'RSA-SHA256',
    Buffer.from(`${headerB64}.${payloadB64}`),
    publicKey,
    Buffer.from(sigB64, 'base64url'),
  );
  return { header, payload, valid };
}

describe('GitHub App Web Crypto JWT', () => {
  it('signs valid RS256 JWT from PKCS#1 RSA private key (GitHub default .pem format)', async () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const pkcs1Pem = privateKey.export({ type: 'pkcs1', format: 'pem' }).toString();

    const jwt = await createAppJwt('123456', pkcs1Pem, 1700000000);
    const { header, payload, valid } = verifyJwt(jwt, publicKey);

    expect(valid).toBe(true);
    expect(header).toEqual({ alg: 'RS256', typ: 'JWT' });
    expect(payload).toEqual({ iat: 1699999940, exp: 1700000540, iss: '123456' });
  });

  it('supports PKCS#8 private keys and escaped \\n env strings', async () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const pkcs8Escaped = privateKey
      .export({ type: 'pkcs8', format: 'pem' })
      .toString()
      .replace(/\n/g, '\\n');

    const jwt = await createAppJwt('654321', pkcs8Escaped, 1700000000);
    const { payload, valid } = verifyJwt(jwt, publicKey);

    expect(valid).toBe(true);
    expect(payload.iss).toBe('654321');
  });

  it('rejects non-PEM private key input', async () => {
    await expect(createAppJwt('123456', 'not-a-pem-key')).rejects.toThrow(/PEM-encoded/);
  });
});
