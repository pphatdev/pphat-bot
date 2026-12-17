export interface Env {
  APP_SLUG: string;
  APP_PAGE_URL: string;
  APP_INSTALL_URL: string;
  PPHAT_APP_ID?: string;
  PPHAT_APP_PRIVATE_KEY?: string;
  ALLOWED_OWNERS?: string;
  MARKETPLACE_WEBHOOK_SECRET?: string;
  GITHUB_API_BASE?: string;
}

export interface CreateIssuePayload {
  repo: string;
  title: string;
  body: string;
  labels?: string[];
  assignees?: string[];
  mention?: string;
}

export interface CreatePullRequestPayload {
  repo: string;
  title: string;
  body: string;
  head: string;
  /** Omitted means the repository's own default branch, resolved at call time. */
  base?: string;
  issue?: number;
  mention?: string;
  draft?: boolean;
}

export interface CreateCommentPayload {
  repo: string;
  issueNumber: number;
  body: string;
}

export interface ApiErrorBody {
  ok: false;
  error: string;
  message: string;
  appUrl?: string;
  installUrl?: string;
  permissionsUrl?: string;
  installationsSettingsUrl?: string;
}
