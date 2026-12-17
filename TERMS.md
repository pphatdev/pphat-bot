# Terms of service

_Last updated: 17 December 2026_

These terms cover `pphat-bot`, the open-source Cloudflare Worker in this
repository and the `pphat` GitHub App it authenticates as.

## What this service is

A developer utility. It creates issues, pull requests, and comments on GitHub
as `pphat[bot]`, so that scripts, CI jobs, and coding agents can act on a
repository without being handed the GitHub App's private key.

It is not a hosted product sold to you. The source is public under the
[MIT licence](LICENSE) so that it can be audited and self-hosted; each operator
deploys and runs their own instance.

## Who may use it

You may use an instance if you hold `push`, `maintain`, or `admin` permission
on the repository you are targeting. The service verifies this on every
request; it grants no access you do not already have. An operator may further
restrict their instance to a list of repository owners.

## Acceptable use

Do not use the service to:

- act on repositories you are not authorised to write to, or attempt to bypass
  the access checks;
- publish content that violates the
  [GitHub Acceptable Use Policies](https://docs.github.com/site-policy/acceptable-use-policies/github-acceptable-use-policies),
  including spam, harassment, or malware;
- generate automated traffic at a volume that degrades the service or abuses
  GitHub's API rate limits;
- attempt to extract the GitHub App's private key or any token the service
  mints, or otherwise interfere with its operation.

You are responsible for everything published through your use of the service,
including content produced by automation you set up. Actions appear under the
`pphat[bot]` identity, but they are attributable to the caller whose token
authorised them.

## Limitations

- **No availability commitment.** There is no uptime guarantee, no support
  commitment, and no service level agreement. An instance may be changed or
  shut down at any time.
- **No data retention.** The service stores nothing. See the
  [privacy policy](PRIVACY.md).
- **Dependent on GitHub.** The service is a thin layer over the GitHub API. It
  is subject to GitHub's availability, rate limits, and terms, and it cannot do
  anything GitHub does not permit.
- **Permissions are scoped deliberately.** The App requests only
  `issues: write`, `pull_requests: write`, and `contents: read`. Anything
  outside that is out of scope by design.

## No warranty

The software and any instance of it are provided "as is", without warranty of
any kind, express or implied, including but not limited to the warranties of
merchantability, fitness for a particular purpose, and non-infringement. To the
maximum extent permitted by law, no contributor or operator is liable for any
claim, damages, or other liability arising from the software or its use,
including lost data, lost work, or unintended changes to a repository.

## Changes

These terms may change as the service does. Revisions are published in this
file, and its history is visible in the repository.

## Contact

Open an issue at <https://github.com/pphatdev/pphat-bot/issues>. Security
reports go through [the security policy](.github/SECURITY.md) instead.
