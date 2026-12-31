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

`plugin-kit check` reports provider-dependent checks as unproven warnings because its CLI never imports a synthetic
provider fixture from disk. This plugin's provider reads through `ctx.tool.list` and a connected `ctx.mcp` server,
while a trusted `syntheticProviderFixture` mock MCP backend is only dispatched through `run.invokeMcp` and is not
installed into `ctx.tool.list` or `ctx.mcp.list` for that path. A programmatic `createHost` with a fixture therefore
still refuses `plan_page_delete` with `UNAVAILABLE` and zero mock MCP calls. The separate proof is
`test/host/sweep.test.ts` on the real SDK host with the fake vendor boundary; set `NOTION_SWEEP_PLUGIN_ENTRY` to the
released `v0.0.14` tarball's `dist/index.js` to qualify the exact release with the same proof.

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
