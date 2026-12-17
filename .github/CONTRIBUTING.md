# Contributing to pphat-bot

Thanks for helping out. This service hands out GitHub App credentials, so the
bar for anything touching authorization is higher than for a typical Worker —
most of the guidance below is about that.

- [What the service does](#what-the-service-does)
- [Getting set up](#getting-set-up)
- [How `main` is protected](#how-main-is-protected)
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
| `/api/pulls` | POST | `pull_requests: write`, `contents: read` | Open a pull request as the bot. |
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

## How `main` is protected

`main` is a release branch: Cloudflare Workers Builds deploys every push to it.
It is protected accordingly, and the rules apply to everyone, maintainer
included.

| Rule | What it means for you |
|---|---|
| No direct pushes | `git push origin main` is refused. Work on a branch and open a pull request. |
| `Typecheck, test, dry-run` must pass | A red check blocks the merge button. Run the same commands locally first. |
| Signed commits | Every commit that lands on `main` carries a verifiable signature. |
| Conversations resolved | Each review thread must be answered before merge. |
| Linear history | Pull requests are squash-merged; no merge commits. |
| No force pushes or deletions | On `main` only. Your own branch is yours to rewrite. |

### What you actually have to do

Most of this costs you nothing. Concretely:

1. **Branch, don't push to `main`.**

   ```bash
   git checkout main && git pull --ff-only
   git checkout -b fix/short-slug
   ```

2. **Run the checks before you push**, so the pull request opens green:

   ```bash
   pnpm typecheck && pnpm test
   npx wrangler deploy --dry-run   # only if you touched wrangler.jsonc or bindings
   ```

3. **Reply to every review comment**, even just to say you've done it. An
   unresolved thread blocks the merge; see
   [REVIEW_COMMENT_TEMPLATE.md](REVIEW_COMMENT_TEMPLATE.md).

4. **Sign your commits** — see [Signing your commits](#signing-your-commits)
   below. Worth knowing: the signature rule binds commits *on `main`*, and a
   squash merge is created and signed by GitHub itself. So a pull request of
   unsigned commits still merges. Sign anyway: it is what lets a reviewer tell
   your commits from someone else's, and the moment you can push to `main`
   directly, unsigned commits are refused outright.

### If a push or merge is refused

| Message | Cause | Fix |
|---|---|---|
| `protected branch hook declined` on push | You pushed to `main`. | Move the commits to a branch: `git branch fix/slug && git reset --hard origin/main`. |
| Merge button greyed out, check red | CI failed. | Read the job log, fix, push again. |
| Merge button greyed out, threads open | An unanswered review comment. | Reply to each, then resolve. |
| `commit ... is not signed` | Signing isn't set up on this machine. | [Set it up](#signing-your-commits), then `git rebase --force-rebase origin/main` to re-sign the branch. |

Forks are welcome and work exactly like branches here: the same CI runs, the
same review, the same merge. Nothing in this repository's automation treats a
fork differently.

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

### Signing your commits

Every commit should carry a signature GitHub can verify. Squash merges made
through the web UI are signed by GitHub automatically; commits you make locally
are not, unless you set this up once:

```bash
# A key used only for signing. Keeping it separate from the key you
# authenticate with means a leak of one is not a leak of both.
ssh-keygen -t ed25519 -C "git signing key" -f ~/.ssh/id_ed25519_signing

git config --global gpg.format ssh
git config --global user.signingkey ~/.ssh/id_ed25519_signing.pub
git config --global commit.gpgsign true
git config --global tag.gpgsign true
```

Then add `~/.ssh/id_ed25519_signing.pub` at
<https://github.com/settings/ssh/new> with the key type set to **Signing Key**.
GitHub keeps authentication keys and signing keys in separate lists: an
authentication key does not verify signatures, and a signing key grants no
access. Without the signing entry your commits show as *Unverified*.

If you reuse the key you already push with instead of generating one, it still
has to be added a second time under the signing type — one key, two entries.

To let `git log --show-signature` verify your own commits locally:

```bash
mkdir -p ~/.config/git
printf '%s %s\n' "$(git config user.email)" "$(cut -d' ' -f1,2 ~/.ssh/id_ed25519_signing.pub)" \
  >> ~/.config/git/allowed_signers
git config --global gpg.ssh.allowedSignersFile ~/.config/git/allowed_signers
```

Protect the key with a passphrase, so a copy of the file alone cannot forge
your signatures:

```bash
ssh-keygen -p -f ~/.ssh/id_ed25519_signing
```

Git then asks for it on every commit unless an agent holds it:

```bash
eval "$(ssh-agent -s)"            # if one is not already running
ssh-add ~/.ssh/id_ed25519_signing
```

On macOS, `ssh-add --apple-use-keychain` stores it in the keychain, and
`AddKeysToAgent yes` in `~/.ssh/config` loads it on first use. A shell with no
agent — a CI runner, or a tool running commands on your behalf — cannot sign at
all with a passphrased key, so commit from a session where the agent is
reachable.

Check it worked on your next commit:

```bash
git log -1 --show-signature     # expect "Good "git" signature"
git log -1 --pretty='%G?'       # expect U (unknown signer) or G (good)
```

### Commit messages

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
   `pull_requests: write`, or both. `/api/pulls` also asks for `contents: read`,
   and only that: GitHub resolves the head and base refs when creating a pull
   request, and cannot do it on a private repository otherwise. Don't widen
   them for convenience.
4. **Web Standard APIs only.** `fetch` and `crypto.subtle`. Node built-ins and
   libraries that depend on them won't run on Workers.
5. **Fail with a code.** New failure modes return a stable `error` string and a
   message that tells the caller what to do, not a bare 500. Document it in
   [ERROR_CODES.md](ERROR_CODES.md).

## Reporting a security problem

Don't open a public issue. See [SECURITY.md](SECURITY.md).
