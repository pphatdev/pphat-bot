## Summary

<!-- What does this change, and why? One or two sentences is plenty. -->

Closes #

## What changed

<!-- A short list. Skip anything that's obvious from the diff. -->

-

## Affected surface

<!-- Tick what this touches. Leave the rest. -->

- [ ] `GET /api/installation`
- [ ] `POST /api/issues`
- [ ] `POST /api/pulls`
- [ ] `POST /api/comments`
- [ ] Authorization or token minting (`src/github/`)
- [ ] Worker configuration or bindings (`wrangler.jsonc`)
- [ ] Documentation or templates only

## How to try it

<!--
If this changes behaviour, show someone how to see it. A curl command against
`pnpm dev` is ideal. Replace your token with <redacted> before pasting.
-->

```bash
curl -s -H "Authorization: Bearer <redacted>" \
  "http://localhost:8787/api/installation?repo=owner/repo"
```

## Checks

- [ ] `pnpm typecheck` passes
- [ ] `pnpm test` passes
- [ ] `npx wrangler deploy --dry-run` passes *(only if `wrangler.jsonc` or bindings changed)*
- [ ] Tests cover the new behaviour, including each new failure mode
- [ ] No secrets in the diff — no `.pem`, no `.dev.vars`, no tokens in code, tests, or fixtures
- [ ] Nothing logs or serializes a private key, JWT, installation token, or caller token
- [ ] Caller write access is verified before any installation token is minted
- [ ] Installation tokens stay single-repository and request only the permissions the route needs
- [ ] New runtime code uses Web Standard APIs only (`fetch`, `crypto.subtle`) — no Node built-ins
- [ ] New `error` codes are documented in [`.github/ERROR_CODES.md`](ERROR_CODES.md)

## Notes for reviewers

<!-- Anything you're unsure about, or a decision worth a second opinion. -->
