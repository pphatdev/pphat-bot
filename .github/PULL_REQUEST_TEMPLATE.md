## Summary

<!-- What does this change, and why? One or two sentences is plenty. -->

Closes #

## What changed

<!-- A short list. Skip anything that's obvious from the diff. -->

-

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
- [ ] No secrets in the diff — no `.pem`, no `.dev.vars`, no tokens in code, tests, or fixtures
- [ ] Nothing logs or serializes a private key, JWT, installation token, or caller token
- [ ] New runtime code uses Web Standard APIs only (`fetch`, `crypto.subtle`) — no Node built-ins

## Notes for reviewers

<!-- Anything you're unsure about, or a decision worth a second opinion. -->
