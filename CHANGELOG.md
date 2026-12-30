# Changelog

## [0.0.15] - 2026-12-30

- Moves `## Capabilities` and `## Errors` directly between `## Documentation` and `## Development` so the README
  follows the canonical ten-section order, and updates install and release references to `v0.0.15`.
- Pins `reusable-plugin-ci.yml` to `b05dc2ef3d171ecce412b4bae157f82f879744ac` while keeping
  `reusable-plugin-release.yml@676c58ee37ae4d3661ffca68150f37bfe84adabc`.
- Completes the skills for all five sources and all fifteen actions with allow-by-default `v0.8.3` wording, removes
  stale beta copy, refreshes the conformance fixture and rebuilds `dist/index.js`.

## [0.0.14] - 2026-12-30

- Updates `@we-the-rebel-alliance/plugin-contract` to `v0.8.3` (`cccf84a31421717b335bde9f7d06bf86e5a863ec`) and rebuilds the bundle.
- Adopts allow-by-default permissions under `options.access: "all"`: declared methods and pass-through tools run unless
  a user OpenCode rule, operator policy or manifest `effect: "deny"` narrows them. `ask-changes` asks before every
  mutating call, `read-only` denies mutating calls, and the stale `effect: "ask"` declarations are removed.
- Adds the `notion.comments` snapshot (`comments_read`, `notion-get-comments`) and the `notion.users` snapshot
  (`users_read`, `notion-get-users`), each a personal 64 KB `table` with bounded authority-bound params and refusal of a
  restricted selection.
- Adds six preview-then-commit actions over Notion's declared MCP tools: `notion.page-move` (`notion-move-pages`),
  `notion.page-duplicate` (`notion-duplicate-page`), `notion.page-restore` (`notion-restore-pages`),
  `notion.database-create` (`notion-create-database`), `notion.database-update` (`notion-update-data-source`, metadata
  only; destructive schema and trash changes stay with the vendor's own tools) and `notion.view-create`
  (`notion-create-view`). Each has a read-only plan, single-use commit, account and identity binding, write-result
  validation and bus `changed` emission.
- Documents the sources, actions and permissions audit in the README, docs and both skills, regenerates the
  conformance fixture and documentation sections, and updates tests.

## 0.0.13 (2026-12-28)

- Updates `@we-the-rebel-alliance/plugin-contract` to `v0.8.1` (`ac7885054679c116c4df5633dfd6a258063fd324`) and rebuilds the bundle.
- Limits what an added account may set; OAuth settings stay in top-level `options.oauth`.

## 0.0.0-beta.8 (2026-12-28)

- Updates `@we-the-rebel-alliance/plugin-contract` to `v0.0.0-beta.7` (commit `3a916c63e9f3696ad9be5793f2ce54d6eda71444`) and rebuilds `dist/index.js`; keeps eager setup so the pinned `default` OAuth scope, per-alias OAuth options, loopback redirects, and existing adopted `notion` server entries are preserved.
- Binds `notion.pages` cursors to the plugin, source, alias and verified identity instance without an in-memory revision counter so cursors continue to resume across restarts and reconnects, whilst still reading prior cursors that carried a revision counter.
- Persists cached alias owner and workspace identifiers and labels locally (mode `0600` in a `0700` directory under `$XDG_STATE_HOME/notion/owners` or `~/.local/state/notion/owners`) so `status` shows known owner information before a live read.

## 0.0.0-beta.7

- Updates `@we-the-rebel-alliance/plugin-contract` to `v0.0.0-beta.5` (runtime account guard and tool prompting updates) and rebuilds the bundle.
- Forwards `options.oauth.clientId` alongside `redirectUri` (as `client_id`) to OpenCode when configured; anyone who previously signed in through a dynamically registered client must sign in again once when `clientId` is set.

## [0.0.0-beta.6] - 2026-12-27

- **Contract:** moves to `plugin-contract` v0.0.0-beta.4, commit `df67af905f984eb7d88ec2eae63bedfa25e61bc2`.
- **OAuth client options:** Notion uses dynamic client registration, so `options.oauth.clientId` is ignored and only
  `redirectUri` is passed to `oauthClientOptions` and `openCodeOAuthConfig` (`client_secret` is always refused).
  Existing `callbackPort` settings (top-level or per-alias), legacy loopback `http:` redirects, and
  `NOTION_OAUTH_REDIRECT_URI` / `NOTION_OAUTH_CALLBACK_PORT` remain supported for existing OpenCode configurations.
- **Quiet skills until connected:** `notion` and `notion-write` stay unregistered until at least one owned account is
  in the `ready` state, using `createQuietSurface` and `hasConnectedAccount`, and are disposed when disconnected or torn
  down.
- **Dynamic accounts:** runtime accounts are managed through `createDynamicAccountsManager` with `ctx.storage` key
  `accounts.dynamic.v1`, live `getAccounts` registration, live alias tracking in `status`, `accounts_list` and status
  watching, live MCP action allowance refresh, and `accounts_add` / `accounts_remove` admin methods on the primary `notion` RPC registration.
- **Rate limits:** `events_list` preserves `retryAfterSec` on `RATE_LIMITED` refusals directly through `refusal(...)`.
- **Ownership checks:** MCP server ownership checks compare against the root server name rather than a literal alias.

## 0.0.0-beta.5 (2026-12-27)

- **Page update event binding:** `notion.page-update` no longer requires `command` in its input schema. When `command`
  is omitted and `content` is supplied without another command's fields, `plan_page_update` defaults `command` to
  `insert_content`, so event invocations using `promptField: "content"` validate and run cleanly. Explicit `command`
  values keep their existing field checks.
- **Page delete event binding:** `notion.page-delete` adds an optional scalar `page_id` input and binds `doc` events
  to `page_id: ids.page_id` instead of array-typed `page_ids`. Callers pass `page_id` or `page_ids` (not both); the
  preview still sends `{ page_ids, user_confirmed: true }` to `notion-delete-pages`.
- **Action event documentation:** `docs/capabilities.md` lists each action's source, event binding, field for the
  person's words, or one-sentence reason it fits no event.

## 0.0.0-beta.4 (2026-12-27)

- **Events backfill:** `events_list` no longer drops older pages as a permanent `window-truncated` hole when a walk
  reaches `MAX_SEARCHES`. It now stores resumable checkpoints in the cursor and returns `more: true` until the whole
  window has been read, oldest first.
- **Rate limits:** HTTP `429` and `Retry-After` responses (including MCP `isError` and `structuredContent` payloads)
  are classified as `RATE_LIMITED` using a linear-time bounded scan over 4,096 characters with strict parsing for
  seconds, explicit units (`ms`, `s`, `min`, `h`), unquoted and quoted HTTP-dates and ISO-8601 date-times (capped at
  `86400` seconds). A mid-walk rate limit saves backward progress in the cursor, including on resumed segments, without
  re-emitting newer pages endlessly.
- **Cursor revision safety:** `notion.pages` keeps strict `rev === revision` matching so a cursor from a higher
  pre-restart revision cannot revive after a restart or be accepted after later in-process clears or replacements. Clean
  restarts at the same revision continue to resume when the exact binding hash, workspace issuer and user subject match.

## 0.0.0-beta.3 (2026-12-27)

- **Contract:** moves to `plugin-contract` v0.0.0-beta.3, commit `adf52f959f68bab604d8a28c457f7d60a1517986`.
- Pass-through MCP tools `notion-create-file-upload` and `notion-create-attachment` ask every time, even when a saved
  rule allows the plugin. `docs/security.md` and `docs/guides/access.md` name both tools.

## 0.0.0-beta.2 (2026-12-27)
- **Sign-in instructions:** name `/mcps` with the server name (`notion` or `notion-<alias>`) and `opencode mcp auth <server>`.
- **Connecting status:** `status` reports a server that is still connecting as `error` with reason `the server is still connecting` and next step `Ask again in a few seconds.`, and emits no account event for it.

## 0.0.0-beta.1 (2026-12-27)

- **Contract:** moves to `plugin-contract` v0.0.0-beta.2, commit `e6eb2d0715665d27fbe5f921171c5de224d2c3bd`.
- **Storage of previews:** the content of a preview is deleted from the local file when its commit ends, or at the next
  preview or start after its 15 minutes if nobody commits it. The answer of a successful commit stays for at least seven
  days, so a repeated commit gets the same answer and nothing runs twice.

## 0.0.0-beta (2026-12-27)

- **Contract:** moves to `plugin-contract` v0.0.0-beta.1, commit `db6f0b6c3d407022e0ec8527df9063589a33fc10`.

`v0.0.0-beta` is a beta release for OpenCode 2.6.7.

- **Manifest v2:** `capabilities.version: 2`; package version `0.0.0-beta`; exact OpenCode host `2.6.7` with empty
  `tested` pending stock binary qualification; `@opencode/client`, `@opencode/plugin` and `@opencode/sdk` pinned to
  `2.6.7`; presentation stays at v1. `allowUntestedHost` is accepted and has no effect.
- **Host baseline:** bumped the supported OpenCode host from `2.6.6` to `2.6.7`.
- **Actions:** all nine actions declare `effects` lists instead of a singular field and `reversible: false` because no
  separate tested undo action ships. Every rendered form field has a title, the shared action output schema carries
  both the reviewed preview (summary and exact vendor input) and the commit result, and commits answer the
  `{ output, trust }` wrapper checked by `act`. A commit refuses a stored plan whose vendor input differs from the
  previewed input.
- **Sources:** `notion.pages` declares category `document` and `signals: ["bus"]`; all three sources are personal and
  advertise the bus signal their successful commits emit. Both snapshots publish bounded `params` with explicit read
  policy bindings: trusted relative calendar `from` and `to`, authority-bound `time_zone`, and authority-bound
  `database` and `limit`, with published `now`, `UTC` and `50` defaults where declared. `notion.databases` publishes an
  opaque `databases` scope array of 1 to 64 exact data source ids or URLs, including URLs over 200 characters, with
  exact equality and explicit whole-source consent for a whole listing. A restricted scope filters a listing to
  matching ids or URLs and refuses an out-of-scope database before provider calls; empty, malformed, non-array, unknown
  or wider selections are refused. The plugin does not wire a host action-grant verifier; docs state the host
  capability and grant requirements without claiming production authority wiring.
- **Uncertain writes:** a vendor write failure reports that the request may have reached Notion and instructs the
  person to inspect before another change; no automatic retry or `changed` emission follows, and the consumed plan
  cannot replay.
- **Feedback, identity and status:** all successful owned commits emit scoped `changed` events, the account watcher
  emits `account` and clears the alias identity cache, and status names each alias's MCP server.
- **Presentation and skills:** neutral and alternate-brand screen fixtures, requested versus verified scopes and
  wrong-account/wrong-alias failure cases; skills and docs refreshed for v2, scopes, params, effects and uncertain
  outcomes.
- **Review hardening:** cursors bind the exact resolved workspace issuer, provider subject and alias instance revision,
  refusing after alias replacement or identity drift before any provider search; alias clear retires pending reads and
  rejects stale resolution so late identities are never stored. Every write plan binds the verified alias
  instance/workspace/user and commits recheck it before dispatch. Calendar-create resolves the real default calendar,
  and calendar update/cancel resolve existing event targets and attendees for preview reaches; all calendar plans
  revalidate targets/parties before dispatch and refuse over-bound party sets instead of trimming. Alias revisions are
  checked before and after each async preview/commit lookup, and verified issuer/subject is re-read after calendar
  revalidation pre-dispatch to catch silent principal drift. Missing/null, partial, paginated or unknown calendar
  audiences are refused rather than treated as empty. Calendar lists must be complete and unambiguous: paginated,
  partial, truncated, failed, unknown-status, multi-variant, conflicting-id or ambiguous-default-marker answers are
  refused at preview and revalidation instead of binding a wrong sole default, with stale default drift refused before
  dispatch. Malformed, empty, failed, partial, ambiguous, unknown-status,
  nested-failure, `success:false`-with-id, unrelated page id, mismatched calendar account/calendar/event,
  unrelated/duplicate batch-id and inconsistent real-wrapper `structuredContent`/text write results emit no `changed`
  and report explicit uncertainty without retry; mixed RSVP and event/attendee updates are refused. Page updates accept
  Notion's `page_id` and queued `async_task` answers; page creates accept `pages` and queued `async_task` answers;
  meeting-note creation accepts status `existing`. `notion-update-data-source` (with `in_trash: true`, `DROP COLUMN`,
  `ALTER COLUMN` or a `null` property) and `notion-update-folder` (with `command: "remove_files"`) are classified as
  `delete` and ask every time. For an action-backed vendor tool, the vendor's own tool asks every time; the action shows
  more before you decide.
- **Cleanup:** removed unused exports and unreachable checks; described every own tool within 300 characters and the
  namespace line within 400 with explicit inputs and neighbouring-service boundaries; sharpened both skills; and
  corrected documentation counts, status redaction wording and stale product names.
- **Tests:** alias-bound synthetic MCP for every one of the 79 vendor methods, collision refusal, sensitive reads,
  v2 `read` and `act` integration, presentation fixtures, exact packed bytes, offline clean install and installed-package
  host load.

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
