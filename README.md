# pphat-bot

Cloudflare Worker service for the [`pphat`](https://github.com/apps/pphat) GitHub App. Allows authorized repository contributors to create issues, open pull requests, and post comments as `pphat[bot]` without sharing the App's `.pem` private key.

## How Authorization Works

1. The caller passes their own GitHub token (`Authorization: Bearer <token>`, e.g. from `gh auth token`).
2. `pphat-bot` verifies the caller via `GET /user` and checks `GET /repos/{owner}/{repo}` to confirm the caller has `push`, `maintain`, or `admin` permission on the target repository.
3. `pphat-bot` signs an `RS256` JWT using Web Crypto (`crypto.subtle`) and verifies `GET /repos/{owner}/{repo}/installation` (`issues: write` and `pull_requests: write`). If the app is not installed yet, it returns `422 APP_NOT_INSTALLED` along with `https://github.com/apps/pphat/installations/new`.
4. For pull requests, `pphat-bot` inspects who installed the app (`installation.account.login`) and automatically `@mentions` that user (or the caller if installed on an Organization, unless `mention` is explicitly provided).
5. `pphat-bot` mints a short-lived, repository-scoped installation token (`issues: write` or `pull_requests: write`) and executes the GitHub action as `pphat[bot]`.

## Endpoints

- `GET /` — Service info and app links
- `GET /health` — Readiness check (`{ ok: true, configured: boolean }`)
- `GET /api/installation?repo=owner/repo` — Check caller access, app installation status (`issues: write` + `pull_requests: write`), `installedBy`, and `defaultMention`
- `POST /api/issues` — Create a GitHub issue as `pphat[bot]`
- `POST /api/pulls` — Create a PR as `pphat[bot]`
- `POST /api/comments` — Post a comment on an issue or PR as `pphat[bot]`

### `POST /api/issues` Payload

```json
{
  "repo": "pphatdev/pphat.me",
  "title": "fix(nav): resolve mobile overlap",
  "body": "Purpose and acceptance criteria.",
  "labels": ["bug"],
  "assignees": ["pphatdev"]
}
```

### `POST /api/pulls` Payload

```json
{
  "repo": "pphatdev/pphat.me",
  "title": "fix(nav): resolve overlap",
  "body": "Summary of recent implementation.",
  "head": "fix/mobile-nav",
  "base": "master",
  "issue": 42,
  "mention": "@pphatdev",
  "draft": false
}
```

`mention` is optional — when omitted, `pphat-bot` automatically mentions the GitHub account that installed the app on that repository (`installation.account.login`).

## Setup & Deployment

1. Install dependencies:
   ```bash
   pnpm install
   ```
2. Local testing & typecheck:
   ```bash
   pnpm typecheck
   pnpm test
   ```
3. Local dev (copy `.dev.vars.example` to `.dev.vars`, never commit `.dev.vars`):
   ```bash
   cp .dev.vars.example .dev.vars
   pnpm dev
   ```
4. Deploy to Cloudflare Workers and upload secrets:
   ```bash
   npx wrangler secret put PPHAT_APP_ID
   npx wrangler secret put PPHAT_APP_PRIVATE_KEY
   # Optional: restrict to specific owners/orgs
   # npx wrangler secret put ALLOWED_OWNERS
   pnpm deploy
   ```

> [!IMPORTANT]
> Never commit `.dev.vars` or paste your `.pem` private key into `wrangler.jsonc`. Always store `PPHAT_APP_ID` and `PPHAT_APP_PRIVATE_KEY` as Cloudflare Worker secrets (`wrangler secret put`).

## Continuous Integration & Preview Builds

Three GitHub Actions workflows live in [`.github/workflows/`](.github/workflows):

| Workflow | Trigger | What it does |
|---|---|---|
| [`ci.yml`](.github/workflows/ci.yml) | Pull requests, pushes to `main` | `pnpm typecheck`, `pnpm test`, `wrangler deploy --dry-run`. No Cloudflare credentials needed. |
| [`preview.yml`](.github/workflows/preview.yml) | Pull requests from this repository | `wrangler versions upload` publishes a Worker version that serves no production traffic, then posts its preview URL to the pull request. |
| [`deploy.yml`](.github/workflows/deploy.yml) | Pushes to `main`, manual dispatch | Re-runs the checks, `wrangler deploy`, then calls `/health` on both hostnames. |

### Required repository secrets

| Secret | Used by | Notes |
|---|---|---|
| `CLOUDFLARE_API_TOKEN` | Preview, Deploy | Scope it to **Workers Scripts: Edit** on this account only. |
| `CLOUDFLARE_ACCOUNT_ID` | Preview, Deploy | From the Cloudflare dashboard. |

`PPHAT_APP_ID` and `PPHAT_APP_PRIVATE_KEY` are **not** set by CI. They are Worker
secrets, uploaded once with `wrangler secret put`, and they survive a deploy.

### What a preview build is, and isn't

`wrangler versions upload` uploads a new version and leaves the deployed version
serving traffic. The new version is reachable only at its own preview URL
(`preview_urls` is enabled in `wrangler.jsonc`), so a reviewer can exercise a
change before it merges — and `main` is unaffected if the preview is broken.

Two things follow from how Workers versions work, and both matter here:

- **A preview version inherits the live Worker's secrets.** It signs with the
  real App private key and mints real installation tokens. Anything it does on
  GitHub actually happens.
- **A preview URL is public.** It still refuses every caller without a GitHub
  token that has write access to the target repository, so the authorization
  model is the protection — not the obscurity of the URL.

For that reason `preview.yml` never runs for a pull request from a fork; it
checks that the head repository is this one before uploading anything. Review
fork contributions from the diff and a local `pnpm dev`.

> [!NOTE]
> Cloudflare **Workers Builds** is also connected to this repository and its
> check currently fails on every pull request
> ([#15](https://github.com/pphatdev/pphat-bot/issues/15)). Pull request
> previews come from `preview.yml` until that is fixed or disconnected.
