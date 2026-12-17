import type {
  ApiErrorBody,
  CreateCommentPayload,
  CreateIssuePayload,
  CreatePullRequestPayload,
} from './types';

const REPO_PATTERN = /^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+$/;
const HANDLE_PATTERN = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,38})$/;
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

function parseRequiredString(value: unknown, field: string, maxLength: number): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new HttpError(400, 'INVALID_PAYLOAD', `"${field}" must be a non-empty string.`);
  }
  const trimmed = value.trim();
  if (trimmed.length > maxLength) {
    throw new HttpError(400, 'INVALID_PAYLOAD', `"${field}" must be ${maxLength} characters or fewer.`);
  }
  return trimmed;
}

function parseOptionalHandle(value: unknown, field: string): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string') {
    throw new HttpError(400, 'INVALID_PAYLOAD', `"${field}" must be a string.`);
  }
  const clean = value.trim().replace(/^@+/, '');
  if (!HANDLE_PATTERN.test(clean)) {
    throw new HttpError(400, 'INVALID_PAYLOAD', `Invalid GitHub handle in "${field}".`);
  }
  return `@${clean}`;
}

function parsePositiveInt(value: unknown, field: string): number {
  const parsed = typeof value === 'number' ? value : Number(String(value).replace(/^#/, ''));
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new HttpError(400, 'INVALID_PAYLOAD', `"${field}" must be a positive integer.`);
  }
  return parsed;
}

function parseOptionalStringList(
  value: unknown,
  field: string,
  maxItems: number,
  maxItemLen: number,
): string[] | undefined {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value)) {
    throw new HttpError(400, 'INVALID_PAYLOAD', `"${field}" must be an array of strings.`);
  }
  if (value.length > maxItems) {
    throw new HttpError(400, 'INVALID_PAYLOAD', `"${field}" supports at most ${maxItems} items.`);
  }
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string' || !item.trim()) {
      throw new HttpError(400, 'INVALID_PAYLOAD', `Every item in "${field}" must be a non-empty string.`);
    }
    const trimmed = item.trim();
    if (trimmed.length > maxItemLen) {
      throw new HttpError(400, 'INVALID_PAYLOAD', `Items in "${field}" must be ${maxItemLen} characters or fewer.`);
    }
    out.push(trimmed);
  }
  return out.length > 0 ? out : undefined;
}

export function validateIssuePayload(raw: Record<string, unknown>): CreateIssuePayload {
  if (typeof raw.repo !== 'string') {
    throw new HttpError(400, 'INVALID_PAYLOAD', '"repo" is required (e.g. "owner/repo").');
  }
  const { full: repo } = parseRepoSlug(raw.repo);
  const title = parseRequiredString(raw.title, 'title', 256);
  const body = parseRequiredString(raw.body, 'body', 65_536);
  const labels = parseOptionalStringList(raw.labels, 'labels', 20, 50);
  const rawAssignees = parseOptionalStringList(raw.assignees, 'assignees', 10, 39);
  const assignees = rawAssignees?.map((entry) => {
    const clean = entry.replace(/^@+/, '');
    if (!HANDLE_PATTERN.test(clean)) {
      throw new HttpError(400, 'INVALID_PAYLOAD', `Invalid GitHub handle "${entry}" in "assignees".`);
    }
    return clean;
  });
  const mention = parseOptionalHandle(raw.mention, 'mention');

  return { repo, title, body, labels, assignees, mention };
}

export function validatePullRequestPayload(raw: Record<string, unknown>): CreatePullRequestPayload {
  if (typeof raw.repo !== 'string') {
    throw new HttpError(400, 'INVALID_PAYLOAD', '"repo" is required (e.g. "owner/repo").');
  }
  const { full: repo } = parseRepoSlug(raw.repo);
  const title = parseRequiredString(raw.title, 'title', 256);
  const body = parseRequiredString(raw.body, 'body', 65_536);
  const head = parseRequiredString(raw.head, 'head', 255);

  // No default here. An omitted base means the repository's default branch,
  // which only GitHub knows; guessing a name produces a pull request against a
  // branch that may not exist.
  const base = typeof raw.base === 'string' && raw.base.trim() ? raw.base.trim() : undefined;
  if (base && head === base) {
    throw new HttpError(400, 'INVALID_PAYLOAD', '"head" and "base" branches must differ.');
  }

  let issue: number | undefined;
  if (raw.issue !== undefined && raw.issue !== null && raw.issue !== '') {
    issue = parsePositiveInt(raw.issue, 'issue');
  }

  const mention = parseOptionalHandle(raw.mention, 'mention');
  const draft = Boolean(raw.draft);

  return { repo, title, body, head, base, issue, mention, draft };
}

export function validateCommentPayload(raw: Record<string, unknown>): CreateCommentPayload {
  if (typeof raw.repo !== 'string') {
    throw new HttpError(400, 'INVALID_PAYLOAD', '"repo" is required (e.g. "owner/repo").');
  }
  const { full: repo } = parseRepoSlug(raw.repo);
  const issueNumber = parsePositiveInt(raw.issueNumber ?? raw.issue, 'issueNumber');
  const body = parseRequiredString(raw.body, 'body', 65_536);

  return { repo, issueNumber, body };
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
