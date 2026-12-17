import type { Env } from '../types';

const DEFAULT_GITHUB_API = 'https://api.github.com';
const API_VERSION = '2022-11-28';

export type FetchLike = typeof fetch;

export interface GitHubResponse<T = unknown> {
  status: number;
  ok: boolean;
  data: T | null;
}

export async function githubRequest<T = unknown>(
  env: Env,
  endpoint: string,
  options: {
    method?: string;
    token: string;
    body?: unknown;
    fetchImpl?: FetchLike;
  },
): Promise<GitHubResponse<T>> {
  const baseUrl = (env.GITHUB_API_BASE || DEFAULT_GITHUB_API).replace(/\/+$/, '');
  const fetchFn = options.fetchImpl ?? fetch;

  const response = await fetchFn(`${baseUrl}${endpoint}`, {
    method: options.method ?? 'GET',
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${options.token}`,
      'X-GitHub-Api-Version': API_VERSION,
      'User-Agent': 'pphat-bot-worker',
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });

  const text = await response.text();
  let data: T | null = null;
  if (text) {
    try {
      data = JSON.parse(text) as T;
    } catch {
      data = { message: text } as T;
    }
  }

  return { status: response.status, ok: response.ok, data };
}
