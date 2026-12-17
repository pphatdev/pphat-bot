# Marketplace listing assets

Screenshots used on the [GitHub Marketplace listing](https://github.com/marketplace)
for the `pphat` App. They are kept here so the listing can be rebuilt from the
repository rather than from someone's disk.

| File | Shows |
|---|---|
| `marketplace-01-pull-request.png` | `POST /api/pulls` — opening a PR as `pphat[bot]`, with `Closes #<issue>` and the `@mention` resolved automatically |
| `marketplace-02-create-issue.png` | `POST /api/issues` — creating an issue, and the `403 FORBIDDEN` a caller without write access receives |
| `marketplace-03-installation-status.png` | `GET /api/installation` — permissions and installer, and the `APP_NOT_INSTALLED` response with its fix URL |

All three are 1600 × 1000 PNGs. GitHub asks for at least 1200px wide and a
consistent aspect ratio across images, so replacements should keep those
dimensions.

## Keeping them accurate

The request and response bodies in these images are not mock-ups: the field
names come from `src/github/service.ts` and the error codes from
`.github/ERROR_CODES.md`. **If a response shape or an error code changes, these
images are out of date** and need regenerating, or the listing will describe an
API that no longer exists.

They are not served by the Worker — `wrangler.jsonc` declares no `assets`
binding, and `public/` is repository storage only.
