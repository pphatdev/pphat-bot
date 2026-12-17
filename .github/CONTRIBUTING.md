# Contributing to pphat-bot

Thanks for helping out. This service hands out GitHub App credentials, so the
bar for anything touching authorization is higher than for a typical Worker —
most of the guidance below is about that.

- [What the service does](#what-the-service-does)
- [Getting set up](#getting-set-up)
- [Before you open a pull request](#before-you-open-a-pull-request)
- [Branches and commits](#branches-and-commits)
- [Rules that aren't negotiable](#rules-that-arent-negotiable)
- [Reporting a security problem](#reporting-a-security-problem)

## What the service does

It verifies that a caller may write to a repository, then acts on that
repository as `pphat[bot]` using a short-lived, single-repository installation
token. The App's private key never leaves the Worker.

| Endpoint | Method | Installation permission | Purpose |
|---|---|---|---|
| `/` | GET | — | Service and endpoint discovery. |
| `/health` | GET | — | Reports whether the Worker has its secrets. |
| `/api/installation` | GET | `issues` + `pull_requests` | Installation, permission, and mention check. |
| `/api/issues` | POST | `issues: write` | Open an issue as the bot. |
| `/api/pulls` | POST | `pull_requests: write` | Open a pull request as the bot. |
| `/api/comments` | POST | `issues: write` | Comment on an issue or pull request as the bot. |

Failure modes are documented in [ERROR_CODES.md](ERROR_CODES.md). Keep that file
in step with the code — a new `error` string is part of the public contract.

## Getting set up

```bash
pnpm install
cp .dev.vars.example .dev.vars   # then fill in PPHAT_APP_ID and PPHAT_APP_PRIVATE_KEY
pnpm dev                         # http://localhost:8787
```

`.dev.vars` and every `*.pem` file are gitignored. Keep it that way — never
paste a private key into `wrangler.jsonc`, a test, or an issue.

Check that the Worker picked up your secrets:

```bash
curl -s http://localhost:8787/health
# {"ok":true,"configured":true}
```

If `configured` is `false`, `.dev.vars` is missing a value or the dev server
started before you filled it in. Restart the server after editing that file.

Then exercise a real repository you can write to:

```bash
curl -s -H "Authorization: Bearer $(gh auth token)" \
  "http://localhost:8787/api/installation?repo=owner/repo"
```

## Before you open a pull request

```bash
pnpm typecheck
pnpm test
npx wrangler deploy --dry-run   # only if you changed wrangler.jsonc or bindings
```

Add a test alongside the change. `test/http.test.ts` covers payload validation,
`test/worker.test.ts` covers routing and the authorization sequence with a
stubbed `fetch`, and `test/jwt.test.ts` covers PEM handling. A new endpoint or a
new failure mode belongs in one of them.

## Branches and commits

Branch from `main`, named for what you're doing: `feat/`, `fix/`, `chore/`, or
`docs/` followed by a short slug.

Commits use [Conventional Commits](https://www.conventionalcommits.org/):
`<type>(<scope>): <summary>`, for example `fix(auth): reject empty repo slug`.
Reference the issue with `Closes #<number>` in the body.

## Rules that aren't negotiable

These protect the App's private key and the tokens it mints:

1. **Never log a secret.** Not the private key, not a JWT, not an installation
   token, not the caller's bearer token — not in logs, errors, responses, or
   test fixtures. Don't put one in an object you later serialize.
2. **Check access before minting a token.** Every write path verifies the caller
   has `push`, `maintain`, or `admin` on the target repository first. Adding a
   route that skips this is the one change that won't be merged.
3. **Keep tokens narrow.** Installation tokens are scoped to a single repository
   and to the permissions that route actually needs — `issues: write`,
   `pull_requests: write`, or both. Don't widen them for convenience.
4. **Web Standard APIs only.** `fetch` and `crypto.subtle`. Node built-ins and
   libraries that depend on them won't run on Workers.
5. **Fail with a code.** New failure modes return a stable `error` string and a
   message that tells the caller what to do, not a bare 500. Document it in
   [ERROR_CODES.md](ERROR_CODES.md).

## Reporting a security problem

Don't open a public issue. See [SECURITY.md](SECURITY.md).
