# Error codes

Every failure returns JSON shaped like this, never a bare status page:

```json
{ "ok": false, "error": "APP_NOT_INSTALLED", "message": "..." }
```

Some errors add fields. `APP_NOT_INSTALLED` and `APP_MISSING_PERMISSIONS`
include `appUrl`, `installUrl`, `permissionsUrl`, and `installationsSettingsUrl`
so a caller can fix the problem without reading the source.

Quote the `error` value when you open an issue — it tells us which branch of the
service you reached.

## Request validation

| Code | Status | Means |
|---|---|---|
| `METHOD_NOT_ALLOWED` | 405 | Wrong verb for the route. |
| `NOT_FOUND` | 404 | No such endpoint. |
| `UNSUPPORTED_MEDIA_TYPE` | 415 | Body wasn't sent as `application/json`. |
| `PAYLOAD_TOO_LARGE` | 413 | Request body exceeded the limit. |
| `INVALID_JSON` | 400 | Body isn't parseable JSON. |
| `INVALID_PAYLOAD` | 400 | A field is missing, too long, or malformed. |
| `INVALID_REPO` | 400 | `repo` is absent or isn't `owner/name`. |

## Caller authorization

| Code | Status | Means |
|---|---|---|
| `UNAUTHORIZED` | 401 | No `Authorization: Bearer <token>` header. |
| `INVALID_CALLER_TOKEN` | 401 | GitHub rejected the caller's token. |
| `REPO_NOT_FOUND` | 404 | Repository doesn't exist, or the caller can't see it. |
| `FORBIDDEN` | 403 | Caller lacks `push`, `maintain`, or `admin` on the repository. |
| `OWNER_NOT_ALLOWED` | 403 | Owner isn't in `ALLOWED_OWNERS`. |

## App installation

| Code | Status | Means | Fix |
|---|---|---|---|
| `APP_NOT_INSTALLED` | 422 | The App isn't installed on the repository. | [Install it](https://github.com/apps/pphat/installations/new). |
| `APP_MISSING_PERMISSIONS` | 403 | Installed, but missing `issues: write` and/or `pull_requests: write`. | Grant the permission in the App's settings. |

## Marketplace webhook

| Code | Status | Means |
|---|---|---|
| `INVALID_SIGNATURE` | 401 | `X-Hub-Signature-256` is absent, malformed, or doesn't match the body. |
| `WEBHOOK_NOT_CONFIGURED` | 500 | Worker is missing `MARKETPLACE_WEBHOOK_SECRET`, so no delivery can be verified. |

## Upstream and service

| Code | Status | Means |
|---|---|---|
| `SERVER_NOT_CONFIGURED` | 500 | Worker is missing `PPHAT_APP_ID` or `PPHAT_APP_PRIVATE_KEY`. |
| `INSTALLATION_TOKEN_FAILED` | 502 | GitHub refused to mint the installation token. |
| `ISSUE_CREATE_FAILED` | 4xx / 502 | GitHub rejected `POST /api/issues`. |
| `PR_CREATE_FAILED` | 4xx / 502 | GitHub rejected `POST /api/pulls`. |
| `COMMENT_CREATE_FAILED` | 4xx / 502 | GitHub rejected `POST /api/comments`. |
| `GITHUB_VALIDATION_FAILED` | 422 | GitHub refused the pull request itself — for example no commits between `head` and `base`. |
| `GITHUB_UPSTREAM_ERROR` | 502 | GitHub was unreachable or returned something unusable. |
| `INTERNAL_ERROR` | 500 | Unhandled fault. Always a bug — please report it. |

A `*_CREATE_FAILED` code passes GitHub's own status through when it is a 4xx, so
a 422 there usually means GitHub disagreed with the payload rather than that the
service misbehaved.

When GitHub returns an `errors` array, its contents are appended to `message`,
so a rejection names the field it objected to — `Validation Failed (head:
invalid)` rather than `Validation Failed`.
