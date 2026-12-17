export interface Env {
  APP_SLUG: string;
  APP_PAGE_URL: string;
  APP_INSTALL_URL: string;
  PPHAT_APP_ID?: string;
  PPHAT_APP_PRIVATE_KEY?: string;
  ALLOWED_OWNERS?: string;
  GITHUB_API_BASE?: string;
}

export interface CreatePullRequestPayload {
  repo: string;
  title: string;
  body: string;
  head: string;
  base: string;
  issue?: number;
  mention?: string;
  draft?: boolean;
}

export interface ApiErrorBody {
  ok: false;
  error: string;
  message: string;
  appUrl?: string;
  installUrl?: string;
}
