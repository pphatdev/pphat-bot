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
- `POST /api/marketplace/webhook` — Receive GitHub Marketplace deliveries (signature-verified; no caller token)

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
  "base": "main",
  "issue": 42,
  "mention": "@pphatdev",
  "draft": false
}
```

`base` is optional — when omitted, the pull request targets the repository's own
default branch, read from GitHub at call time. Nothing is guessed: a repository
whose default is `trunk` gets `trunk`.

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
   pnpm deploy
   ```

   Which owners the service will act for is `ALLOWED_OWNERS` in
   `wrangler.jsonc`, not a secret and not a dashboard variable. A deploy
   deletes any variable the config does not declare, so a value set only in
   the Cloudflare dashboard disappears at the next deploy — and this one
   failing open means any caller with write access to any repository where the
   App is installed can use the Worker.

> [!IMPORTANT]
> Never commit `.dev.vars` or paste your `.pem` private key into `wrangler.jsonc`. Always store `PPHAT_APP_ID` and `PPHAT_APP_PRIVATE_KEY` as Cloudflare Worker secrets (`wrangler secret put`).

## Continuous Integration, Previews & Deploys

**Production deploys come from Cloudflare Workers Builds, not from GitHub
Actions.** Workers Builds is connected to this repository: it builds and
deploys every push to `main`, and runs `wrangler preview` on every other
branch. Don't add a deploy workflow here — two systems deploying one branch
race each other, and a rollback in one is invisible to the other.

GitHub Actions runs one workflow, and it does not deploy:

| Workflow | Trigger | What it does |
|---|---|---|
| [`ci.yml`](.github/workflows/ci.yml) | Pull requests, pushes to `main` | `pnpm typecheck`, `pnpm test`, `wrangler deploy --dry-run`. No Cloudflare credentials needed. |

No repository secrets are required. Cloudflare owns previews and deploys, and
authenticates through its own connection to this repository, so no Cloudflare
credentials are stored in GitHub at all.

`main` is protected: no direct pushes, a passing `Typecheck, test, dry-run`
required before merge, and every commit signed. The full rule and the commands
that reapply it are in
[`.github/BRANCH_PROTECTION.md`](.github/BRANCH_PROTECTION.md).

`PPHAT_APP_ID` and `PPHAT_APP_PRIVATE_KEY` are **not** set by CI. They are Worker
secrets, uploaded once with `wrangler secret put`, and they survive a deploy.

### Workers Builds and the `previews` block

Cloudflare **Workers Builds** runs `npx wrangler preview` on every branch other
than `main`, which is how a change gets a URL to try before it merges. That command requires a `previews` block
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

A Preview is therefore well isolated: it cannot act as the App until you give it
its own credentials, and a broken Preview cannot affect what `main` serves.

## Policies

- [Privacy policy](PRIVACY.md) — what the service receives, and why it stores
  none of it
- [Terms of service](TERMS.md) — intended use, limitations, and no warranty
- [Security policy](.github/SECURITY.md) — how to report a vulnerability
  privately
