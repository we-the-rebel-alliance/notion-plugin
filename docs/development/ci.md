# CI

Every check runs on the organisation's `boxd-public` runner, because the repository is public.
`.github/workflows/ci.yml` calls the organisation's reusable plugin CI, pinned to the reviewed commit, and adds the jobs
the reusable does not run. The `ci` job is the one required check on `master`, and it fails closed.

## The jobs

| Job | What it does |
|---|---|
| `plugin` | Calls the reusable plugin CI: lint, typecheck, the committed bundle, the tests, `plugin-kit check`, the docs drift check, the docs build, actionlint and the OpenCode install. |
| `docs` | Installs the pinned docs tools and runs `mkdocs build --strict`, so the site is built by the caller too. |
| `brand` | Runs `scripts/check-brand.sh`, which runs `plugin-kit forbidden`, the contract's list of product names a plugin may not carry. |
| `pack` | Runs `npm run test:pack`, the pack suite the reusable does not run. |
| `ci` | Needs `plugin`, `docs`, `brand` and `pack`, runs with `if: always()`, and fails unless every one succeeded. |

A called workflow reports its checks as `<caller> / <callee>`, such as `plugin / check`; the top-level job keeps the
exact name `ci` that the ruleset requires. A skipped job never passes the required check, because the aggregate always
runs and compares each needed job's result.

`npm run check` runs the whole gate locally. A pull request from a fork waits for approval before the jobs run.

## The site

`.github/workflows/docs.yml` builds the site with `mkdocs build --strict` and publishes it with the pinned
`actions/configure-pages`, `actions/upload-pages-artifact` and `actions/deploy-pages` steps on a push to `master` and on
a manual run. The deploy job runs only when the event is a push and the ref is `refs/heads/master`, so a manual run from
another branch builds the site without publishing it. Pages must be on for the repository, which is a repository
setting.

## Release

`.github/workflows/release.yml` calls the organisation's reusable plugin release on a `v*` tag. It checks that the tag
is on `master` and names the version in `package.json`, builds the release files from the committed `dist/`, checks
them against bare-filename `SHA256SUMS` and publishes a non-draft GitHub release. [Release](release.md) has the steps.
