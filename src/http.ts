import type { ApiErrorBody, CreatePullRequestPayload } from './types';

const REPO_PATTERN = /^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+$/;
const MAX_JSON_BYTES = 131_072;

export class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  readonly extra?: Partial<ApiErrorBody>;

  constructor(status: number, code: string, message: string, extra?: Partial<ApiErrorBody>) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
    },
  });
}

export function extractBearerToken(request: Request): string {
  const auth = request.headers.get('authorization');
  if (!auth) {
    throw new HttpError(401, 'UNAUTHORIZED', 'Missing Authorization: Bearer <github_token> header.');
  }
  const match = auth.match(/^Bearer\s+(\S+)$/i);
  if (!match?.[1]) {
    throw new HttpError(401, 'UNAUTHORIZED', 'Authorization header must use Bearer token format.');
  }
  return match[1];
}

export function parseRepoSlug(raw: string): { full: string; owner: string; name: string } {
  const trimmed = raw.trim();
  if (!REPO_PATTERN.test(trimmed)) {
    throw new HttpError(400, 'INVALID_REPO', 'Repository must be in "owner/repo" format.');
  }
  const [owner, name] = trimmed.split('/') as [string, string];
  if (owner === '.' || owner === '..' || name === '.' || name === '..') {
    throw new HttpError(400, 'INVALID_REPO', 'Repository segments cannot be "." or "..".');
  }
  return { full: `${owner}/${name}`, owner, name };
}

export async function readJsonBody(request: Request): Promise<Record<string, unknown>> {
  const contentType = request.headers.get('content-type') || '';
  if (!contentType.toLowerCase().includes('application/json')) {
    throw new HttpError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Content-Type must be application/json.');
  }

  const contentLengthHeader = request.headers.get('content-length');
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > MAX_JSON_BYTES) {
      throw new HttpError(413, 'PAYLOAD_TOO_LARGE', 'Request body exceeds 128 KiB limit.');
    }
  }

  const rawText = await request.text();
  if (new TextEncoder().encode(rawText).byteLength > MAX_JSON_BYTES) {
    throw new HttpError(413, 'PAYLOAD_TOO_LARGE', 'Request body exceeds 128 KiB limit.');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new HttpError(400, 'INVALID_JSON', 'Request body is not valid JSON.');
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new HttpError(400, 'INVALID_JSON', 'JSON body must be an object.');
  }

  return parsed as Record<string, unknown>;
}

export function validatePullRequestPayload(raw: Record<string, unknown>): CreatePullRequestPayload {
  if (typeof raw.repo !== 'string') {
    throw new HttpError(400, 'INVALID_PAYLOAD', '"repo" is required (e.g. "owner/repo").');
  }
  const { full: repo } = parseRepoSlug(raw.repo);

  if (typeof raw.title !== 'string' || !raw.title.trim()) {
    throw new HttpError(400, 'INVALID_PAYLOAD', '"title" must be a non-empty string.');
  }
  const title = raw.title.trim();
  if (title.length > 256) {
    throw new HttpError(400, 'INVALID_PAYLOAD', '"title" must be 256 characters or fewer.');
  }

  if (typeof raw.body !== 'string' || !raw.body.trim()) {
    throw new HttpError(400, 'INVALID_PAYLOAD', '"body" must be a non-empty string.');
  }
  const body = raw.body.trim();
  if (body.length > 65_536) {
    throw new HttpError(400, 'INVALID_PAYLOAD', '"body" must be 65,536 characters or fewer.');
  }

  if (typeof raw.head !== 'string' || !raw.head.trim()) {
    throw new HttpError(400, 'INVALID_PAYLOAD', '"head" branch name is required.');
  }
  const head = raw.head.trim();

  const base = typeof raw.base === 'string' && raw.base.trim() ? raw.base.trim() : 'master';
  if (head === base) {
    throw new HttpError(400, 'INVALID_PAYLOAD', '"head" and "base" branches must differ.');
  }

  let issue: number | undefined;
  if (raw.issue !== undefined && raw.issue !== null && raw.issue !== '') {
    const parsedIssue = typeof raw.issue === 'number' ? raw.issue : Number(String(raw.issue).replace(/^#/, ''));
    if (!Number.isInteger(parsedIssue) || parsedIssue <= 0) {
      throw new HttpError(400, 'INVALID_PAYLOAD', '"issue" must be a positive integer.');
    }
    issue = parsedIssue;
  }

  let mention: string | undefined;
  if (raw.mention !== undefined && raw.mention !== null && raw.mention !== '') {
    if (typeof raw.mention !== 'string') {
      throw new HttpError(400, 'INVALID_PAYLOAD', '"mention" must be a string.');
    }
    const clean = raw.mention.trim().replace(/^@+/, '');
    if (!/^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,38})$/.test(clean)) {
      throw new HttpError(400, 'INVALID_PAYLOAD', 'Invalid GitHub handle in "mention".');
    }
    mention = `@${clean}`;
  }

  const draft = Boolean(raw.draft);

  return { repo, title, body, head, base, issue, mention, draft };
}

export function formatPrBody(options: { body: string; issue?: number; mention?: string }): string {
  let result = options.body.trim();

  if (options.mention) {
    const normalized = options.mention.startsWith('@') ? options.mention : `@${options.mention}`;
    const escaped = normalized.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (!new RegExp(`(^|\\s)${escaped}(\\b|$)`, 'i').test(result)) {
      result = `${normalized}\n\n${result}`;
    }
  }

  if (options.issue) {
    const pattern = new RegExp(
      `\\b(close|closes|closed|fix|fixes|fixed|resolve|resolves|resolved)\\s+#${options.issue}\\b`,
      'i',
    );
    if (!pattern.test(result)) {
      result = `${result}\n\nCloses #${options.issue}`;
    }
  }

  return result;
}
