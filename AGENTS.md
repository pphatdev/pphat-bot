# AGENTS.md

## Commands

- `pnpm dev` — run local Worker via Wrangler
- `pnpm typecheck` — `tsc --noEmit`
- `pnpm test` — run Vitest unit/worker tests
- `pnpm deploy` — deploy Worker via Wrangler

## Architecture & Security

- Pure TypeScript Cloudflare Worker using Web Standard `fetch` and `crypto.subtle` (supports both PKCS#1 `BEGIN RSA PRIVATE KEY` and PKCS#8 `BEGIN PRIVATE KEY` PEMs via `pkcs1ToPkcs8` in `src/github/jwt.ts`).
- Every write/check route requires `Authorization: Bearer <github_user_token>` and checks caller push/maintain/admin access on `{owner}/{repo}` before minting a short-lived, single-repo installation token (`issues: write` and/or `pull_requests: write`, plus `contents: read` on `/api/pulls` so GitHub can resolve the head and base refs on a private repository).
- Never log or serialize `PPHAT_APP_PRIVATE_KEY`, JWTs, installation tokens, or caller bearer tokens. Keep secrets in `wrangler secret put` / `.dev.vars` (never in `wrangler.jsonc`).

## Issue, PR & Auto-Mention Flow (`src/github/service.ts`)

1. Verify caller identity (`GET /user`) and write access (`push`, `maintain`, or `admin` on `GET /repos/{owner}/{repo}`) using the caller's Bearer token.
2. Check `GET /repos/{owner}/{repo}/installation` with the App JWT (`issues: write` for `/api/issues`, `pull_requests: write` for `/api/pulls`, both on `/api/installation`). If missing (`404`), return `422 APP_NOT_INSTALLED` with `https://github.com/apps/pphat` and `https://github.com/apps/pphat/installations/new`; if permissions are missing, return `403 APP_MISSING_PERMISSIONS` with `permissionsUrl` and `installationsSettingsUrl`.
3. For PRs, resolve `@mention` automatically via `resolveMentionHandle`:
   - Explicit `mention` in request body if provided.
   - Otherwise `@<installation.account.login>` when the app installer is a `User` account.
   - Otherwise `@<caller.login>` when installed on an `Organization` account.
4. Mint a single-repo scoped installation token and create the issue, PR (ensuring `Closes #<issue>` when `issue` is provided), or comment as `pphat[bot]`.

## Issue-to-PR Agent Workflow (for `pphat-bot`)

When the user reports an issue, bug, or feature to implement on this repository (skip for pure questions or explanations):

1. **Create GitHub issue first**: Open the issue via `pphat-bot` (`POST /api/issues`, or `gh issue create` fallback) based on the user's purpose and capture `#<num>`.
2. **Branch from `main`**: Sync `main` (`git fetch origin main && git checkout main && git pull --ff-only origin main`) and checkout `feat/<slug>`, `fix/<slug>`, `chore/<slug>`, or `docs/<slug>`.
3. **Implement & verify**: Make minimal, well-typed changes and run `pnpm typecheck` and `pnpm test` (plus `npx wrangler deploy --dry-run` if `wrangler.jsonc` or bindings change).
4. **Commit without Co-contribute & push**: Commit with Conventional Commits (`<type>(<scope>): <summary>`). Never add `Co-authored-by:` or any co-contributor trailers (verify with `git log -1 --pretty=fuller`). Push with `git push -u origin <branch>`.
5. **Open PR via `pphat` Bot (`https://github.com/apps/pphat`)**: Summarize the recent implementation, include `Closes #<num>`, and mention `@pphatdev` (or the app installer account automatically via `pphat-bot`). If the app is not installed/authorized on the repo yet, stop and give the user `https://github.com/apps/pphat` and `https://github.com/apps/pphat/installations/new`.
