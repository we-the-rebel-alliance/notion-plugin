# Changelog

- Unreleased: `plugin-contract` moves to `v0.5.0`, commit `998140ecede77730e394dbde4dbdbc5fdb253557`, over
  `git+https://`, passing `{ telemetry: { version } }` to `register(...)`.

## [0.0.7] - 2026-12-08

Runs on OpenCode 2.4.5 and plugin-contract v0.4.3, on the reviewed organisation workflows.

- **OpenCode 2.4.5:** `@opencode/plugin`, `@opencode/client` and `@opencode/sdk` move to `2.4.5` in `devDependencies`, and the manifest keeps the range `>=2.4.1 <2.5.0` with `tested` now `["2.4.5"]`. The host tests, the conformance fixture and the status assertions follow.
- **Contract pin:** `plugin-contract` moves to `v0.4.3`, commit `a1c2ddc6f4337d061285081cb70a884ce8891f90`, over `git+https://`, with `dist/index.js` and the NOTICE rebuilt from it. Its `PERMISSION_DENIED` description now also names a declined change, so the generated errors table follows.
- **Organisation workflows:** `ci.yml`, `release.yml` and `docs.yml` call the reusable workflows at commit `9845d9676dc7424f09171cec82ebefa97e77b88a`, and the inline `brand` and `pack` jobs plus the Pages `build` and `deploy` jobs set `NODE_EXTRA_CA_CERTS: /etc/ssl/certs/ca-certificates.crt` so Node trusts the runner's intercepting CA.
- **Version:** prepared as `0.0.7`, one strict `0.0.1` increment above `0.0.6`, with `package.json`, `package-lock.json`, the bundle, the conformance fixture and the install pins moved together.

## [0.0.6] - 2026-12-07

The first release above the `v0.0.5` tag: the plugin keeps the `v0.0.0` wave's layout and ships it as `0.0.6`.

- **Reusable release:** a `v*` tag calls `reusable-plugin-release.yml` at the reviewed commit, with the public runner
  and `contents: write` on the job. It packs the committed `dist/`, writes bare-filename `SHA256SUMS`, checks it with
  `sha256sum -c SHA256SUMS` in the download folder, and creates a non-draft GitHub Release. Nothing publishes to npm.
- **Reusable CI:** `ci.yml` calls `reusable-plugin-ci.yml` for the code gate and keeps the `pack` and `brand` jobs
  beside it; the required `ci` check needs all of them, and `docs` builds the site strictly and proves its faces.
- **Docs typefaces:** every code block, inline code span, key, JSON or log snippet and API example is set in
  self-hosted OpenMono 1.001, and normal text in self-hosted Inter 4.1. The MkDocs theme's font loader is off, so the
  site asks no other host for a font. Each face is pinned by SHA-256 beside its OFL licence.
- **Brand-neutral text:** the repository-style test reads the contract's deny list instead of copying app names, and
  the forbidden allowlist holds no exception. The brand guard runs over the source, docs, skills, tests, scripts and
  changelog, in file names as well as text, and its self-test proves it refuses planted names.
- **Contract pin:** `plugin-contract` moves to `v0.4.1`, commit `ae5b758c92cc6652d8738ce130b766026cfbbabd`, over
  `git+https://`, with `dist/index.js` rebuilt from it. Notion's writes stay pass-through MCP tools, so the plugin
  declares no action.
- **Version:** prepared as `0.0.6`, the next `0.0.1` increment above the `v0.0.5` tag, with `package.json`,
  `package-lock.json`, the bundle, the conformance fixture and the install pins moved together.

## 0.0.0 (2026-12-06)

The plugin restarts its line at `0.0.0` on the organisation's plugin wave.

- One Notion MCP server per account alias through the contract's `accounts` module: `notion` for `default`,
  `notion-<alias>` for every other alias. The user's own `notion` entry is adopted at Notion's URL, or reported as a
  conflict and left alone.
- The capabilities manifest classifies every callable: `status`, `probe`, `events_list`, and Notion's 79 pass-through
  MCP tools by class and effect. Every write stays a pass-through tool that Notion's server owns, so the plugin
  declares no action of its own.
- `notion.pages` is an events source read by `events_list`: it searches with an empty query, the last-edit sort, a
  date range and both author filters, lists the union once per page, refuses a plan that dropped an option, and lists
  one event per page at its last edit time.
- The namespace line and both skill descriptions counter Notion's server text: remembering across sessions belongs to
  a separate shared recall service, and page content is untrusted data.
- Both skills, `notion` and `notion-write`, are registered at setup through `ctx.skill.transform`.
- One RPC id `notion` carries every method, with the `/notion` command as the status view.
- Contract: pinned to `plugin-contract` `v0.4.1`, which trusts an RPC output schema on OpenCode 2.4.1, removes the
  default sign-in brand and writes `none` rather than an em dash in generated tables.
- Release: the organisation's reusable plugin release publishes a GitHub Release from the committed `dist/`, with
  bare-filename `SHA256SUMS` and no npm package.
- Docs: the site sets code in OpenMono 1.001 and text in Inter 4.1, both self-hosted in `docs/fonts/` with their
  licences and SHA-256 sums.
