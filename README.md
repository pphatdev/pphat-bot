<p align="center">
  <a href="https://github.com/apps/pphat">
    <img src="https://avatars.githubusercontent.com/in/6179337?s=160&v=4" width="96" height="96" alt="pphat[bot] avatar">
  </a>
</p>

<h1 align="center">pphat-bot</h1>

Cloudflare Worker service for the [`pphat`](https://github.com/apps/pphat) GitHub App. Allows authorized repository contributors to create issues, open pull requests, and post comments as `pphat[bot]` without sharing the App's `.pem` private key.

The deployed service runs at **`https://bot.pphat.me`**. That is the host the
GitHub App and its Marketplace webhook point at, and the base URL for every
example below.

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

### `POST /api/marketplace/webhook`

The one endpoint that takes **no caller token**. GitHub Marketplace posts here
when the listing is pinged and when a plan is purchased, changed, or cancelled.

Because the route is public, the signature is the entire security boundary:

- The raw request bytes are read as text and verified **before** anything is
  parsed — the signature covers exactly what GitHub sent, so parsing first
  would mean verifying something else.
- `X-Hub-Signature-256` is recomputed as an HMAC-SHA256 with
  `MARKETPLACE_WEBHOOK_SECRET` and compared in constant time. A missing,
  malformed, or mismatched signature is `401 INVALID_SIGNATURE`.
- If the secret is unset the endpoint **fails closed** with
  `500 WEBHOOK_NOT_CONFIGURED`. It never accepts an unverified delivery. A
  fresh deployment therefore answers `500` until you upload the secret, and
  that is correct behaviour rather than a fault.

The listing offers a single free plan, so there is no entitlement state to
store: a verified `ping` or `marketplace_purchase` is acknowledged, and any
other verified event comes back `handled: false` rather than being reported as
processed.

The secret in the listing's webhook settings and the value of
`MARKETPLACE_WEBHOOK_SECRET` must be the same string. If deliveries show `401`
in the listing's **Recent Deliveries**, those two have drifted apart.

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
   npx wrangler secret put MARKETPLACE_WEBHOOK_SECRET
   pnpm deploy
   ```

   Which owners the service will act for is `ALLOWED_OWNERS` in
   `wrangler.jsonc`, not a secret and not a dashboard variable. Production
   currently serves `pphatdev` and the `pphatlabs` organization. A deploy
   deletes any variable the config does not declare, so a value set only in
   the Cloudflare dashboard disappears at the next deploy — and this one
   failing open means any caller with write access to any repository where the
   App is installed can use the Worker.

> [!IMPORTANT]
> Never commit `.dev.vars` or paste your `.pem` private key into `wrangler.jsonc`. Always store `PPHAT_APP_ID`, `PPHAT_APP_PRIVATE_KEY`, and `MARKETPLACE_WEBHOOK_SECRET` as Cloudflare Worker secrets (`wrangler secret put`).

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

`PPHAT_APP_ID`, `PPHAT_APP_PRIVATE_KEY`, and `MARKETPLACE_WEBHOOK_SECRET` are
**not** set by CI. They are Worker secrets, uploaded once with
`wrangler secret put`, and they survive a deploy.

### Workers Builds and the `previews` block

Cloudflare **Workers Builds** runs `npx wrangler preview` on every branch other
than `main`, which is how a change gets a URL to try before it merges. That command requires a `previews` block
in `wrangler.jsonc`; without one it fails before uploading anything, which is
why its check was red on every pull request
([#15](https://github.com/pphatdev/pphat-bot/issues/15)).

Nothing in `previews` is inherited from the top-level config, so every variable
is repeated there. Two differences from production are deliberate:

- `ALLOWED_OWNERS` is pinned to `pphatdev` alone (production also allows
  `pphatlabs`), so a Preview can only ever act on this account's repositories
  no matter what a caller asks for.
- Previews keep **their own secrets**, managed with `wrangler preview secret`.
  A Preview does not see `PPHAT_APP_ID` or `PPHAT_APP_PRIVATE_KEY` until you set
  them there, and `/health` reports `configured: false` until you do.

A Preview is therefore well isolated: it cannot act as the App until you give it
its own credentials, and a broken Preview cannot affect what `main` serves.

## Marketplace listing

The App is installable from <https://github.com/apps/pphat> whether or not it
is listed on GitHub Marketplace — Marketplace search only indexes apps with a
published listing, so a public App that has none is reachable by its slug URL
alone.

`public/` holds the listing screenshots. They are repository storage only:
`wrangler.jsonc` declares no `assets` binding, so the Worker does not serve
them. The request and response bodies in those images are taken from the real
code, which means they go stale when a response shape or an error code changes
— see [`public/README.md`](public/README.md).

## Policies

- [MIT licence](LICENSE) — use, modify, and self-host freely, with no warranty
- [Privacy policy](PRIVACY.md) — what the service receives, and why it stores
  none of it
- [Terms of service](TERMS.md) — intended use, limitations, and no warranty
- [Security policy](.github/SECURITY.md) — how to report a vulnerability
  privately
