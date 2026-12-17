# Privacy policy

_Last updated: 17 December 2026_

`pphat-bot` is a Cloudflare Worker that creates issues, pull requests, and
comments on GitHub on behalf of a caller who already has write access to the
repository. This page describes what it does with data. It is short because the
service keeps almost nothing.

## The short version

The service has no database and no persistent storage of any kind. It stores no
user accounts, no repository contents, and no credentials. Every request is
handled in memory and nothing about it survives the response, apart from the
hosting platform's own request logs.

## What the service receives

To do its job, a request must carry:

- **Your GitHub token**, sent as `Authorization: Bearer <token>`. It is used to
  confirm who you are (`GET /user`) and that you hold `push`, `maintain`, or
  `admin` permission on the target repository, and then discarded when the
  request ends. It is never written to storage and never logged.
- **The target repository** and the **content you asked to publish** — an issue
  title and body, a pull request title, body, head and base, or a comment body.
  This is forwarded to the GitHub API and not retained here.

The service also creates, uses, and discards two short-lived credentials of its
own: a JWT signed with the GitHub App's private key (valid nine minutes) and an
installation token from GitHub scoped to the single repository named in the
request (valid up to one hour).

## What the service stores

Nothing of its own.

The GitHub App's ID and private key are held as encrypted secrets on the
hosting platform. They are configuration, not user data, and are never exposed
in responses, logs, or error messages.

## Logging

Cloudflare Workers observability is enabled, which records standard request
telemetry: timestamp, path, HTTP status, duration, and any uncaught error. The
code never logs the App private key, generated JWTs, installation tokens, or
caller bearer tokens. Retention follows the operator's Cloudflare account
settings.

## Who the data is shared with

- **GitHub** (`api.github.com`) — the whole point of the service. Your request
  is carried out against GitHub's API, and GitHub's own privacy policy governs
  what happens there.
- **Cloudflare** — the operator's hosting provider, which processes the request
  and its telemetry.

That is the complete list. The service contacts no other host, has no runtime
dependencies, and includes no analytics, tracking, or advertising. Data is
never sold, and never used to train anything.

## Self-hosted deployments

Each operator runs their own instance of this Worker with their own GitHub App
and their own Cloudflare account. If you are using someone else's deployment,
that operator controls its configuration and log retention; this policy
describes the software's behaviour, not their account settings.

## Your rights

Because the service stores no personal data, there is nothing to export,
correct, or delete here. Content you published through it lives on GitHub and
can be edited or deleted there as usual.

## Contact

Questions about this policy: open an issue at
<https://github.com/pphatdev/pphat-bot/issues>. For anything security related,
please follow [the security policy](.github/SECURITY.md) instead and report it
privately.
