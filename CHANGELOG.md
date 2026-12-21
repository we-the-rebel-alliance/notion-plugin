# Changelog

## Unreleased

- **Contract pin:** `@we-the-rebel-alliance/plugin-contract` moves from `v0.10.0` to `v0.0.0-beta`, over
  `git+https://`, at commit `06404083bb6a9f201e05c95410afefcbee0ca570`, and `dist/index.js` and the NOTICE are
  rebuilt from it. The prerelease tag is pinned by name, so the manifest, the lockfile and the release tests now
  accept an optional prerelease suffix.

## 0.0.12 (2026-12-21)

Wave 4 (`#62`) adds two high-value snapshot sources beside `notion.pages`, and eight typed preview-then-commit
actions beside `notion.revoke`, all over the existing Notion MCP tool bridge:

- **`notion.calendar`:** a `calendar` snapshot with `agenda` output, read by `calendar_agenda` through
  `notion-calendar-list-events`. It names its window with `from` and `to` (or a seven-day default from now) and answers
  at most fifty events, oldest first, with their place, calendar and https links. `signals: ["bus"]`, private, 64 KB.
  It reads Notion Calendar, never another calendar product, and an answer it cannot read is `UNAVAILABLE` rather than
  an invented empty agenda.
- **`notion.databases`:** a `document` snapshot with `table` output, read by `databases_read` through
  `notion-query-data-sources` (and `notion-search` to list databases). Without `database` it lists the databases the
  person can see, newest edit first, with no sort or date filter, so a Free or Plus workspace still answers; with a
  data source URL or id it answers that database's rows, one column per property. Each property name becomes a column
  key the contract's table accepts (letters, digits, underscore and hyphen, at most 40, made unique) and a label of at
  most 40, so "Due Date" and "date:Due:start" are read; a row with no id takes the one at the end of its URL. Private,
  64 KB.
- **Eight actions,** each `plan_<name>` -> `commit_<name>` with a single-use `planId`, account binding and a bus
  `changed` emission: `notion.comment` (notify/send), `notion.page-create` (notify/write), `notion.page-update`
  (local/write), `notion.page-delete` (irreversible/delete), `notion.meeting-note-create` (local/write),
  `notion.calendar-create` (notify/send), `notion.calendar-update` (notify/send) and `notion.calendar-cancel`
  (irreversible/delete). A preview writes nothing and calls Notion not at all; a commit runs the stored vendor call
  through the alias's MCP server, so the account's sign-in and OpenCode's rules still apply. Each preview builds the
  vendor's exact shape: a calendar period names its type, a calendar update nests its event and names `UPDATE` or
  `RSVP`, and a page update sends only the field its command takes. A page write also emits `changed` for the databases
  it reaches.
- **One declaration:** `ACTIONS` in `src/actions.ts` renders what `package.json` carries, and a unit test fails when
  the two drift apart.
- **`probe`** answers the source it is asked about, from `pages` to `calendar` and `databases`.
- Every pre-existing `mcp:*` row and its `effect: "ask"` narrowing is unchanged; the fixture, docs, skills, AGENTS.md,
  bundle and tests follow.

## 0.0.11 (2026-12-20)

- Export `presentation.v1.json` and the SVG and PNG icons for neutral and branded hosts.
- Pin `plugin-contract` `v0.10.0`, commit `2b82d278d07186852382fba26b51f974f3529466`.
- Check the connection metadata and exported artwork in the packed plugin.

## 0.0.10 (2026-12-19)

- **OpenCode 2.6.4 and contract pin (`v0.9.0`):** upgrades `@opencode/plugin` and `@opencode/sdk` to `2.6.4`, sets `host.opencode` to `>=2.5.1 <2.7.0` (`tested: ["2.6.4", "2.5.1"]`), and pins `@we-the-rebel-alliance/plugin-contract` (`plugin-contract` v0.9.0) at commit `d4a0d0db5b48e06d883555ab9fb39ba94e6c692a` over `git+https://`.

## 0.0.9 (2026-12-18)

Sign-in behind an HTTPS reverse proxy that forwards to the local listener, with the redirect left out when nobody sets
one so Notion's own discovery still applies:

- **OAuth redirect options:** a new optional `oauth: { redirectUri, callbackPort }` at the top level and under
  `accounts.<alias>.oauth`, and `NOTION_OAUTH_REDIRECT_URI` and `NOTION_OAUTH_CALLBACK_PORT` for a managed deployment.
  Both variables must be set together. Precedence is the alias, then top-level `oauth`, then the environment pair.
- **Forwarding:** `redirect_uri` and `callback_port` reach `Mcp.RemoteConfig.oauth` beside the pinned
  `scope: "default"` only when they were set, so a sign-in with no redirect keeps OpenCode's own loopback callback or
  Notion's client ID metadata document.
- **Refusals:** a redirect must be an `https:` URL or an `http:` loopback one, with no user name, password, query or
  fragment, and a half pair, a non-integer port or a port outside 1 to 65535 is `OPTIONS_INVALID`. A refused value
  registers no server.
- **Account registration:** `registerNotionAccounts` in `src/accounts.ts` reads the same resolution, so a hosted
  redirect and the environment pair reach every alias.
- **Contract pin and account tools:** `@we-the-rebel-alliance/plugin-contract` moves from `v0.6.0` to the released
  `v0.8.0` tag (#56), adding the new `notion.revoke` action and the `accounts_list`, `plan_revoke` and `revoke` tools
  alongside multi-account reconciliation.
- `test/unit/oauth-redirect.test.ts` proves the precedence, the refusals, the forwarding and the discovery preservation.
- `package.json`, `package-lock.json`, the built `dist/index.js`, `fixtures/conformance.json`, the install pins and this
  changelog name version `0.0.9`.

## 0.0.8 (2026-12-14)

Runs on OpenCode 2.5.1 and plugin-contract v0.6.0, and applies Decision 0058.

- **OpenCode 2.5.1:** `@opencode/plugin`, `@opencode/client` and `@opencode/sdk` move to `2.5.1` in `devDependencies`,
  and the manifest keeps the range `>=2.4.5 <2.6.0` with `tested` now `["2.5.1"]`. The host tests, the conformance
  fixture and the status assertions follow.
- **Contract pin:** `plugin-contract` moves to `v0.6.0`, commit `b3af392c48abf670a85706b13230af0db119d63e`, over
  `git+https://`, with `dist/index.js` and the NOTICE rebuilt from it.
- **Telemetry trace:** `register` keeps `{ telemetry: { version } }`, and status passes the call's `traceparent` and
  `tracestate` to the account recorder, so an `account.*@1` event continues the host's trace instead of starting one.
  The plugin's own call still starts a root trace, because a command has no call.
- **Organisation workflows:** CI calls `reusable-plugin-ci.yml` and `reusable-repository-check.yml` at `master`, the
  plugin CI on `opencode-version: "2.5.1"`, and the required `ci` check needs the new `repo-check` job. The release
  workflow pins `reusable-plugin-release.yml` at commit `df619fa03ec7fcd69cf0c415170edc204c6418b9`.
- **Decision 0058:** the README carries the managed header between `<!-- header:start -->` and `<!-- header:end -->`,
  generated by `repo-check --fix`. `AGENTS.md` is inside the 120-line budget with the organisation baseline block and
  no host version literal. The MIT `LICENSE` carries the canonical copyright line.
- **Version:** prepared as `0.0.8`, one strict `0.0.1` increment above `0.0.7`, with `package.json`, `package-lock.json`,
  the bundle, the conformance fixture and the install pins moved together.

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
