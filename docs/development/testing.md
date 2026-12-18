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
| `npm test` | the unit, conformance and host suites pass |
| `plugin-kit check` | conformance T0 and T1, the doc file set, the forbidden patterns and no bundled kit |
| `npm run test:pack` | the tarball carries the built entry, the skills, the icons, `README.md`, `LICENSE` and `NOTICE`, and nothing else |

## The test files

| File | What it proves |
|---|---|
| `test/unit/accounts.test.ts` | one MCP server per alias, the adoption of the user's own `notion` entry and the conflict |
| `test/unit/oauth-redirect.test.ts` | the OAuth redirect precedence (alias, top-level, `NOTION_OAUTH_*` environment pair), the URL and port refusals, the `callback_port` forwarding and the discovery preservation when no redirect is set |
| `test/unit/events.test.ts` | the search walk, last-edit ordering, the plan gate, gaps, the URL filter and the cursor |
| `test/unit/lockfile.test.ts` | the contract's tag and commit, and every `cross-spawn` copy past its advisory |
| `test/unit/manifest.test.ts` | the manifest's methods, classes, accounts, source and events |
| `test/unit/notice.test.ts` | the bundled licences in `NOTICE` |
| `test/unit/probe.test.ts` | one identity read per alias and no content |
| `test/unit/provider.test.ts` | alias to server to MCP tool, the error mapping and the `notion-search` answer parser |
| `test/unit/repository-style.test.ts` | the README's sections and contract, the docs site, the workflows, every relative link and the standard's legacy words |
| `test/unit/skills.test.ts` | the shipped skills, their YAML and the setup transform |
| `test/unit/status.test.ts` | the per-alias state, the next step and the redaction |
| `test/unit/watch.test.ts` | the `account` bus watcher and the identity cache it clears |
| `test/conformance/fixture.test.ts` | the recorded conformance answers, replayed so a changed answer fails the test |
| `test/host/host.test.ts` | the tested range and the clean `HOST_UNTESTED` refusal |
| `test/host/registration.test.ts` | the registration against the real host's API |
| `test/host/rpc.test.ts` | a populated `events_list` page over the host's RPC door, which encodes it against the page schema |
| `test/host/skills.test.ts` | the real 2.5.1 host registers every skill and its YAML description |
| `test/pack/pack.test.ts` | the packed tarball and its file set |

## The conformance fixture

`fixtures/conformance.json` is the plugin's evidence to the conformance kit. The fake Notion boundary under
`test/support/` answers two invented accounts. `RECORD=1 npm test` writes the fixture; `npm test` without `RECORD`
fails on a difference instead of editing the file. `npx plugin-kit record` validates and redacts it.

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
