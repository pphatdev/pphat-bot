# AGENTS.md

## Commands

- `pnpm dev` — run local Worker via Wrangler
- `pnpm typecheck` — `tsc --noEmit`
- `pnpm test` — run Vitest unit/worker tests
- `pnpm deploy` — deploy Worker via Wrangler

## Architecture & Security

- Pure TypeScript Cloudflare Worker using Web Standard `fetch` and `crypto.subtle` (supports both PKCS#1 `BEGIN RSA PRIVATE KEY` and PKCS#8 `BEGIN PRIVATE KEY` PEMs via `pkcs1ToPkcs8` in `src/github/jwt.ts`).
- Every write/check route requires `Authorization: Bearer <github_user_token>` and checks caller push/maintain/admin access on `{owner}/{repo}` before minting a short-lived, single-repo `pull_requests: write` installation token.
- Never log or serialize `PPHAT_APP_PRIVATE_KEY`, JWTs, installation tokens, or caller bearer tokens. Keep secrets in `wrangler secret put` / `.dev.vars` (never in `wrangler.jsonc`).
