# Testing

`npm ci --ignore-scripts` installs the development tooling only; the plugin has no runtime dependencies. `npm test`
runs the unit, conformance and host suites with Vitest, and `npm run test:pack` runs the pack suite.

`npm run check` is the whole gate, in the order CI runs it:

| Step | What it proves |
|---|---|
| `npm run lint` | `@biomejs/biome` finds no lint error |
| `npm run typecheck` | the sources and tests typecheck under strict settings |
| `npm run bundle` | `dist/index.js` is built from `src/index.ts` with esbuild; commit the result |
| `plugin-kit docs --check` | every generated doc section matches the manifest |
| `npm test` | the unit, conformance and host suites pass, including presentation screens |
| `plugin-kit check` | conformance T0 and T1 on exact OpenCode 2.6.7, the doc file set, forbidden patterns and no bundled kit |
| `npm run test:pack` | the tarball carries the exact whitelist, installs offline and loads from the installed package |

## The test files

| File | What it proves |
|---|---|
| `test/unit/accounts.test.ts` | one MCP server per alias, the adoption of the user's own `notion` entry and the conflict |
| `test/unit/accounts-profile.test.ts` | closed account profiles on `accounts_add`, stored-record reporting without deletion, and top-level `options.oauth` forwarding |
| `test/unit/actions.test.ts` | the fifteen action entries, previews, vendor shapes, commits, write-result authority, calendar target resolution and party bounds |
| `test/unit/oauth-redirect.test.ts` | the OAuth redirect precedence (top-level, `NOTION_OAUTH_` environment pair), the URL and port refusals, the `callback_port` forwarding and the discovery preservation when no redirect is set |
| `test/unit/events.test.ts` | the search walk, last-edit ordering, the plan gate, gaps, the URL filter and the cursor |
| `test/unit/lockfile.test.ts` | the contract's tag and commit, and every `cross-spawn` copy past its advisory |
| `test/unit/manifest.test.ts` | the v2 manifest's methods, classes, accounts, effects, sources, params, scope, bindings, signals, consent projection and hash |
| `test/unit/read-policy.test.ts` | the installed manifest compiled through `compileReadPolicySource`, scope selection equality, calendar relative windows, defaults, capability refusals and long database selectors |
| `test/unit/vendor.test.ts` | all 79 explicit vendor methods, collision refusal, per-alias rules, allow-by-default permissions and alias-bound synthetic MCP calls |
| `test/unit/presentation.test.ts` | presentation v1 indexing, neutral and alternate-brand screens, requested versus granted scopes and wrong-account or wrong-alias failure |
| `test/unit/sources.test.ts` | the five sources, calendar, databases, comments and users params, opaque scope arrays, long URLs, local scope enforcement and refusals before provider calls |
| `test/unit/notice.test.ts` | the bundled licences in `NOTICE` |
| `test/unit/probe.test.ts` | one identity read per alias, no content, accounts list and revoke |
| `test/unit/provider.test.ts` | alias to server to MCP tool, the error mapping, write uncertainty and the `notion-search` answer parser |
| `test/unit/repository-style.test.ts` | the README's sections and contract, the docs site, the workflows, every relative link and the standard's legacy words |
| `test/unit/skills.test.ts` | the shipped skills, their YAML and the setup transform |
| `test/unit/status.test.ts` | the per-alias state, MCP server name, next step and redaction |
| `test/unit/watch.test.ts` | the `account` bus watcher and the identity cache it clears |
| `test/conformance/fixture.test.ts` | the recorded conformance answers, replayed so a changed answer fails the test |
| `test/conformance/read.test.ts` | the v2 read helper over synthetic handlers with a test host authority resolver: fences, relative params, whole and restricted selections, capabilities, defaults, pick, revocation and refusals before calls |
| `test/conformance/act.test.ts` | the v2 act helper over a test harness that wires a test grant verifier: effect-free preview, grant and ask confirmation, decline, duplicate protection, replay, wrong account and uncertain write failure, and every action's declined commit and replay |
| `test/conformance/synthetic-fixture.ts` | the programmatic provider fixture exported as `createFixture(factory)`: two synthetic aliases, all 79 MCP classifications, exact expected effects and mutable target-bearing state for all 15 actions and every mutating MCP tool |
| `test/conformance/synthetic-fixture.test.ts` | the pinned factory and controlled model-free 2.6.7 SDK host: all 14 provider actions decline, approve, replay and fail uncertain with exact state and attempts, revoke isolation, every mutating MCP tool, malformed and duplicate negative controls, ordered attempt traces, two-page cursor restart and dynamic account persistence |
| `test/host/host.test.ts` | host `2.6.7` load, untested status on another OpenCode version, and `allowUntestedHost` having no effect |
| `test/host/registration.test.ts` | the registration against the real 2.6.7 host's API |
| `test/host/rpc.test.ts` | a populated `events_list` page over the host's RPC door, which encodes it against the page schema |
| `test/host/sweep.test.ts` | the real SDK host with a provider counting reads and mutations separately and recording state transitions: two same-title pages in separate workspaces, declined page delete and sensitive read, exact source citation, dropped-reply replay, fresh-process cursor recovery and removal of access |
| `test/host/skills.test.ts` | the real 2.6.7 host registers every skill and its YAML description |
| `test/pack/pack.test.ts` | the packed tarball's exact bytes, manifest v2, presentation index and clean installed load |

## The conformance fixture

`fixtures/conformance.json` is the plugin's evidence to the conformance kit. The fake Notion boundary under
`test/support/` answers two invented accounts. `RECORD=1 npm test` writes the fixture; `npm test` without `RECORD`
fails on a difference instead of editing the file. `npx plugin-kit record` validates and redacts it.

`test/conformance/synthetic-fixture.ts` exports `createFixture(factory = syntheticProviderFixture)`. It builds the
spec, captures an independent public reference before invoking the caller's factory exactly once, checks the returned
public value and frozen descriptors against that reference, and returns the factory's own trusted value. The fixture
declares synthetic `work` and `personal` aliases, all 79 MCP tool classifications with all 41 mutating tools, exact
inputs for plans and reads, and `expectedEffects` with account, operation, target and before/after state for all 15
declared actions and every mutating MCP tool. Newer factories additionally receive `options: {}` and connected
`mcpStatus` for `notion-work` and `notion-personal`; the pinned factory ignores those fields.

The pinned `plugin-contract` 0.8.3 worker queues a model turn for its activation prompt and cannot supply MCP status,
so the test suite does not run that generic worker or the bare CLI check. Instead `test/conformance/synthetic-fixture.test.ts`
loads the installed bundle through the pinned 2.6.7 SDK host, activates with `sessions.prompt({ resume: false })` and
propagates activation errors, and drives the fixture callbacks through a controlled vendor boundary. It exercises the
14 provider actions with decline, approval, replay and uncertainty; revoke and sibling identity; every mutating MCP tool
with exact response and state transitions; negative wrong-account, foreign-server, unknown-tool, malformed, duplicate
and null/extra-argument controls; ordered attempt traces; two-page cursor continuation across host restarts with wrong
alias and wrong owner rejection; and dynamic account add, refusal, remove and persistence across reopen. A separate
35-control factory compatibility check passes for both the pinned factory and a newer contract copy.

A local diagnostic with a newer plugin-contract snapshot that provides model-free activation and `mcpStatus` runs
`runConformance` with the same `createFixture(newerFactory)` instance. It reports no unproven entries, and
`T1.mcp-mutations` passes for all 41 mutating MCP tools (deny, ask refusal, approved effect and state, denied replay and
uncertain path), while `T1.accounts.dynamicProfile` passes. The remaining 52 T1 errors are visible limitations awaiting
shared host support: 42 plan, RPC-confirmation and replay errors because the newer worker does not install the fixture
mock MCP tools into `ctx.tool.list` or the connected server path used by this plugin provider; 2 account-probe errors
for the same reason; 2 `T1.synthetic-fixture` errors because non-provider `accounts_add` and `accounts_remove` writes
have no provider effect to record; and 6 revoke effect errors because the worker integration connection status does not
mutate fixture state. Cursor persistence is not run by the generic diagnostic after those host errors and is proved by
the controlled SDK test instead.

## The docs site

```sh
python3 -m venv .cache/docs-venv
.cache/docs-venv/bin/pip install -r docs/requirements.txt
.cache/docs-venv/bin/mkdocs build --strict
.cache/docs-venv/bin/mkdocs serve
```

The virtual environment lives in `.cache`, which Git ignores and `plugin-kit check` skips.

`mkdocs build --strict` fails on a broken relative link or a missing file. CI runs it in the `docs` job, which the `ci`
check needs, and `test/unit/repository-style.test.ts` holds the nav and every relative link as well.
