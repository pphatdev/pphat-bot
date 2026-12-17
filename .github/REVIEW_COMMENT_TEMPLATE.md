# Review comment conventions

GitHub has no built-in template for review comments, so this file is the
convention instead. Copy a prefix below into your comment so the author knows
immediately whether they have to act.

Why it matters: the difference between "you must fix this before merge" and
"here's a thought" is invisible unless you say it. Saying it saves a round trip.

## Prefixes

| Prefix | Means | Author must act? |
|---|---|---|
| `blocking:` | Correctness, security, or data-loss problem. | Yes, before merge. |
| `question:` | You don't understand something and can't judge it yet. | Yes — answer it. |
| `suggestion:` | A better approach, but the current one works. | Their call. |
| `nit:` | Style, naming, wording. | No — optional. |
| `praise:` | Something worth keeping or copying. | No. |
| `future:` | Out of scope here; belongs in its own issue. | No — open an issue. |

## Examples

**blocking** — say what breaks and when:

> `blocking:` If `installation.account` is `null` this throws before the 404
> handler runs, so the caller gets a 500 instead of `APP_NOT_INSTALLED`.
> Reproduce with an installation that was deleted mid-request.

**question** — ask, don't assume:

> `question:` Is `base` guaranteed non-empty here? If a caller omits it, do we
> fall back to the repository's default branch or send `""` to the API?
>
> (For the record, this one was real: `base` defaulted to the literal `master`.)

**suggestion** — offer, and say it's optional:

> `suggestion:` This could reuse `requireWriteAccess` instead of re-checking
> permissions inline. Non-blocking — happy either way.

**nit** — mark it clearly so it's easy to skip:

> `nit:` `resolveMention` reads a little better than `getMentionFor` here.

## What this repo's reviewers look at first

Checked on every pull request, in this order:

1. **Secret handling.** Does anything log, serialize, return, or store a private
   key, JWT, installation token, or the caller's bearer token? Includes error
   messages and test fixtures.
2. **Access checks.** Is caller write access (`push`, `maintain`, or `admin`)
   verified *before* any installation token is minted? No new path may skip it.
3. **Token scope.** Installation tokens stay single-repository and request only
   what the route needs — `issues: write` for `/api/issues` and `/api/comments`,
   `pull_requests: write` for `/api/pulls`, which also needs `contents: read`
   to resolve refs on a private repository. Never more than the route uses.
4. **Error contract.** New failure modes return a stable `error` code and an
   actionable message, not a bare 500, and land in
   [ERROR_CODES.md](ERROR_CODES.md).
5. **Payload validation.** Untrusted input is bounded and shaped before it
   reaches GitHub: repository slug, string lengths, handles, issue numbers.
6. **Runtime.** Web Standard APIs only. A Node built-in won't run on Workers.
7. **Tests.** Each new branch of behaviour, success and failure, is covered.

## Responding to a review

Reply to every comment, even if only to say you've done it. For anything you
disagree with, say why and leave it unresolved — the reviewer resolves their own
comments, so a thread stays open until you've actually agreed.
