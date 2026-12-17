# Branch protection for `main`

Workers Builds deploys every push to `main`, so a merge is a release. Without
protection, a merge ships whether or not CI passed. This file is the rule in
force and the commands that reapply it.

> [!NOTE]
> **Active since 17 December 2026.** The rule needed the repository to be
> public: branch protection and rulesets both return
> `403 Upgrade to GitHub Pro or make this repository public` on a private
> repository on a Free account.

Current state, from
`gh api repos/pphatdev/pphat-bot/branches/main/protection`:

```json
{
  "checks": ["Typecheck, test, dry-run"],
  "admins": true,
  "signatures": true,
  "linear": true,
  "force_push": false,
  "deletions": false,
  "conversation": true
}
```

What this means day to day: `main` takes no direct pushes, from anyone,
including the owner. Every change goes through a pull request whose CI check
passes, and every commit reaching `main` carries a verifiable signature —
GitHub signs squash merges itself, so a branch of unsigned commits still merges.

## The rule

| Setting | Value | Why |
|---|---|---|
| Required status check | `Typecheck, test, dry-run` | The `ci.yml` job. A merge that fails it would deploy anyway. |
| Strict (branch up to date) | off | One maintainer, frequent small pull requests; forcing a rebase on every merge buys little here. |
| Required reviewers | none | A single maintainer cannot approve their own pull request, so requiring one deadlocks every merge. CODEOWNERS still requests the review. |
| Linear history | required | Matches the squash-merge flow already in use. |
| Conversation resolution | required | A review comment stays open until it is answered. |
| Force pushes | blocked | History of a deployed branch should not move. |
| Deletions | blocked | — |
| Enforced for admins | yes | A gate the owner routinely steps over is not a gate. |
| Signed commits | required | Enabled by a second call, see below. Every commit on `main` carries a signature GitHub can verify. |

`Workers Builds: pphat-bot` is deliberately **not** required: it is the
deploying system, it reports after its own build, and a Cloudflare-side outage
should not block a merge.

Contributors get the same rules explained from their side, with the commands
they need, in
[CONTRIBUTING.md → How `main` is protected](CONTRIBUTING.md#how-main-is-protected).

## Apply it

```bash
gh api --method PUT repos/pphatdev/pphat-bot/branches/main/protection \
  --input .github/branch-protection.json
```

Signed commits are a separate endpoint, not a field of the payload above:

```bash
gh api --method POST \
  repos/pphatdev/pphat-bot/branches/main/protection/required_signatures
```

Then confirm:

```bash
gh api repos/pphatdev/pphat-bot/branches/main/protection \
  --jq '{checks: .required_status_checks.contexts, admins: .enforce_admins.enabled, signatures: .required_signatures.enabled}'
```

> [!WARNING]
> Signing must work on every machine you push from *before* this is enabled, or
> pushes from the others are rejected. See
> [Signing your commits](CONTRIBUTING.md#signing-your-commits).

## If you'd rather not gate merges

The alternative that needs no plan change is to gate the **deploy** instead of
the merge, in the Cloudflare dashboard under Workers → pphat-bot → Settings →
Builds, by changing the deploy command to run the checks first:

```bash
pnpm typecheck && pnpm test && npx wrangler deploy
```

A failing test then fails the build and nothing is deployed. It does not stop a
red commit from reaching `main`, only from reaching production.
