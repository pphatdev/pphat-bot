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
4. Upload secrets, and deploy by hand if you need to (merging to `main` is
   the normal path — Workers Builds deploys it for you):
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

**Production deploys come from Cloudflare Workers Builds, not from GitHub
Actions.** Workers Builds is connected to this repository: it builds and
deploys every push to `main`, and runs `wrangler preview` on every other
branch. Don't add a deploy workflow here — two systems deploying one branch
race each other, and a rollback in one is invisible to the other.

Two GitHub Actions workflows live in [`.github/workflows/`](.github/workflows),
and neither deploys:

| Workflow | Trigger | What it does |
|---|---|---|
| [`ci.yml`](.github/workflows/ci.yml) | Pull requests, pushes to `main` | `pnpm typecheck`, `pnpm test`, `wrangler deploy --dry-run`. No Cloudflare credentials needed. |
| [`preview.yml`](.github/workflows/preview.yml) | Pull requests from this repository | `wrangler versions upload` publishes a Worker version that serves no production traffic, then posts its preview URL to the pull request. Skips itself, rather than failing, when Cloudflare credentials are absent. |

### Optional repository secrets

| Secret | Used by | Notes |
|---|---|---|
| `CLOUDFLARE_API_TOKEN` | `preview.yml` only | Scope it to **Workers Scripts: Edit** on this account only. |
| `CLOUDFLARE_ACCOUNT_ID` | `preview.yml` only | From the Cloudflare dashboard. |

Without them, `preview.yml` skips and says so in the job summary; `ci.yml` and
Workers Builds are unaffected. The preview job declares no GitHub environment:
an environment keeps the last deployment result on the repository page, where a
failed run lingers as a red marker long after it stops mattering. The preview
URL arrives as a comment on the pull request instead. Nothing in GitHub Actions needs them to deploy,
because Actions does not deploy.

Nothing currently *blocks* a merge whose CI failed — branch protection is
unavailable on a private repository on a Free account. The intended rule and the
one command that applies it are kept in
[`.github/BRANCH_PROTECTION.md`](.github/BRANCH_PROTECTION.md).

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

### Workers Builds and the `previews` block

Cloudflare **Workers Builds** is also connected to this repository and runs
`npx wrangler preview` on every branch. That command requires a `previews` block
in `wrangler.jsonc`; without one it fails before uploading anything, which is
why its check was red on every pull request
([#15](https://github.com/pphatdev/pphat-bot/issues/15)).

Nothing in `previews` is inherited from the top-level config, so every variable
is repeated there. Two differences from production are deliberate:

- `ALLOWED_OWNERS` is pinned to `pphatdev`, so a Preview can only ever act on
  this account's repositories no matter what a caller asks for.
- Previews keep **their own secrets**, managed with `wrangler preview secret`.
  A Preview does not see `PPHAT_APP_ID` or `PPHAT_APP_PRIVATE_KEY` until you set
  them there, and `/health` reports `configured: false` until you do.

That makes a Workers Builds Preview the more isolated of the two mechanisms. The
Actions preview above is kept because it works today and comments the URL on the
pull request; the overlap is a deliberate choice, not an oversight.
