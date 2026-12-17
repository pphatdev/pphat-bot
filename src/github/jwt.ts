const PKCS1_HEADER = '-----BEGIN RSA PRIVATE KEY-----';
const PKCS1_FOOTER = '-----END RSA PRIVATE KEY-----';
const PKCS8_HEADER = '-----BEGIN PRIVATE KEY-----';
const PKCS8_FOOTER = '-----END PRIVATE KEY-----';

// ASN.1 DER prefix inside PrivateKeyInfo: version=0 + rsaEncryption OID (1.2.840.113549.1.1.1) + NULL
const PKCS8_RSA_HEADER = new Uint8Array([
  0x02, 0x01, 0x00,
  0x30, 0x0d,
  0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01,
  0x05, 0x00,
]);

function base64UrlEncode(input: Uint8Array | string): string {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64ToBytes(base64: string): Uint8Array {
  const cleaned = base64.replace(/\s+/g, '');
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function encodeDerLength(len: number): Uint8Array {
  if (len < 0x80) {
    return new Uint8Array([len]);
  }
  const bytes: number[] = [];
  let n = len;
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n >>>= 8;
  }
  return new Uint8Array([0x80 | bytes.length, ...bytes]);
}

function concatBytes(...chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

/**
 * Wrap a PKCS#1 RSAPrivateKey DER buffer into a PKCS#8 PrivateKeyInfo DER buffer
 * so Web Crypto `crypto.subtle.importKey('pkcs8', ...)` accepts GitHub App `.pem` keys.
 */
export function pkcs1ToPkcs8(pkcs1Der: Uint8Array): Uint8Array {
  const octetLength = encodeDerLength(pkcs1Der.length);
  const bodyLength = PKCS8_RSA_HEADER.length + 1 + octetLength.length + pkcs1Der.length;
  const seqLength = encodeDerLength(bodyLength);

  return concatBytes(
    new Uint8Array([0x30]),
    seqLength,
    PKCS8_RSA_HEADER,
    new Uint8Array([0x04]),
    octetLength,
    pkcs1Der,
  );
}

export async function importAppPrivateKey(rawPem: string): Promise<CryptoKey> {
  const normalized = rawPem.replace(/\\n/g, '\n').trim();
  let pkcs8Bytes: Uint8Array;

  if (normalized.includes(PKCS1_HEADER) && normalized.includes(PKCS1_FOOTER)) {
    const body = normalized.slice(
      normalized.indexOf(PKCS1_HEADER) + PKCS1_HEADER.length,
      normalized.indexOf(PKCS1_FOOTER),
    );
    pkcs8Bytes = pkcs1ToPkcs8(base64ToBytes(body));
  } else if (normalized.includes(PKCS8_HEADER) && normalized.includes(PKCS8_FOOTER)) {
    const body = normalized.slice(
      normalized.indexOf(PKCS8_HEADER) + PKCS8_HEADER.length,
      normalized.indexOf(PKCS8_FOOTER),
    );
    pkcs8Bytes = base64ToBytes(body);
  } else {
    throw new Error('Private key must be PEM-encoded PKCS#1 or PKCS#8 RSA key.');
  }

  return crypto.subtle.importKey(
    'pkcs8',
    pkcs8Bytes.buffer.slice(pkcs8Bytes.byteOffset, pkcs8Bytes.byteOffset + pkcs8Bytes.byteLength) as ArrayBuffer,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  );
}

export async function createAppJwt(
  appId: string,
  rawPrivateKey: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<string> {
  const trimmedId = appId.trim();
  if (!trimmedId) {
    throw new Error('PPHAT_APP_ID is empty.');
  }

  const key = await importAppPrivateKey(rawPrivateKey);
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const payload = base64UrlEncode(
    JSON.stringify({
      iat: nowSeconds - 60,
      exp: nowSeconds + 540,
      iss: trimmedId,
    }),
  );

  const signingInput = `${header}.${payload}`;
  const signature = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    key,
    new TextEncoder().encode(signingInput),
  );

  return `${signingInput}.${base64UrlEncode(new Uint8Array(signature))}`;
}
