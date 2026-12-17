# Getting help

Start with whichever of these matches what you have:

| You have | Go to |
|---|---|
| An `error` code from a response | [ERROR_CODES.md](ERROR_CODES.md) |
| "The App isn't installed / is missing a permission" | [App installation issue](https://github.com/pphatdev/pphat-bot/issues/new?template=app_installation.yml) |
| A reproducible wrong behaviour | [Bug report](https://github.com/pphatdev/pphat-bot/issues/new?template=bug_report.yml) |
| An idea for a new capability | [Feature request](https://github.com/pphatdev/pphat-bot/issues/new?template=feature_request.yml) |
| A question, or no idea which of the above it is | [Discussions](https://github.com/pphatdev/pphat-bot/discussions) |
| A vulnerability | [SECURITY.md](SECURITY.md) — never a public issue |
| A change you want to make yourself | [CONTRIBUTING.md](CONTRIBUTING.md) |

## Before you open anything

Run the installation check against the repository in question. It answers most
questions on its own — whether the App is installed, which permissions the
installation holds, and which handle the bot will mention:

```bash
curl -s -H "Authorization: Bearer $(gh auth token)" \
  "https://<worker>/api/installation?repo=owner/repo"
```

Paste that response into your report, with your token replaced by `<redacted>`.

This is a personally maintained project. Replies come when they come, and
security reports go to the front of the queue.
