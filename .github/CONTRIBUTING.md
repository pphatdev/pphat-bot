# Contributing to pphat-bot

Thanks for helping out. This service hands out GitHub App credentials, so the
bar for anything touching authorization is higher than for a typical Worker —
most of the guidance below is about that.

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

## Before you open a pull request

```bash
pnpm typecheck
pnpm test
npx wrangler deploy --dry-run   # only if you changed wrangler.jsonc or bindings
```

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
   and to `pull_requests: write`. Don't widen them for convenience.
4. **Web Standard APIs only.** `fetch` and `crypto.subtle`. Node built-ins and
   libraries that depend on them won't run on Workers.
5. **Fail with a code.** New failure modes return a stable `error` string and a
   message that tells the caller what to do, not a bare 500.

## Reporting a security problem

Don't open a public issue. See [SECURITY.md](SECURITY.md).
