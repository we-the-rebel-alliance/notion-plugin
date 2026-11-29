# Contributing

Read [AGENTS.md](AGENTS.md) first: it lists the repository rules and the layout. The plugin follows the
[plugin standard](https://github.com/we-the-rebel-alliance/plugin-contract/blob/master/docs/plugin-standard.md).

## Set up

Node.js 24 is required; the real host test uses `@opencode/sdk` 2.4.1, which needs it.

The lockfile records the contract dependency as `git+ssh`, and a runner or a fresh checkout has no key. Rewrite it to HTTPS first:

```sh
git config --global url."https://github.com/".insteadOf "ssh://git@github.com/"
npm ci --ignore-scripts
npm run check
```

`npm run check` runs, in order: `biome lint`, `tsc`, the bundle and a `git diff --exit-code dist/`, `plugin-kit docs --check`, the unit, conformance and
host suites, `plugin-kit check` (T0/T1, the doc file set, forbidden patterns and the bundled-kit check) and the pack
suite. It stops at the first failure. Run one repository's full check at a time: the host and pack suites bind fixed
ports.

Shortcuts: `npm run typecheck`, `npm run bundle`, `npm test`, `npm run test:pack`, `npm run lint`, `npm run docs`.

CI runs the same steps in the `check` job and builds the docs site in the `docs` job; the required `ci` check needs
both. `dist/` is generated and committed; CI bundles it again and fails when the committed copy is stale.

## The docs site

The site is MkDocs on Material, in `mkdocs.yml` and `docs/`. The virtual environment lives in `.cache`, outside the tree
`plugin-kit check` scans, and Git ignores it.

```sh
python3 -m venv .cache/docs-venv
.cache/docs-venv/bin/pip install -r docs/requirements.txt
.cache/docs-venv/bin/mkdocs build --strict
```

Every page is in the `nav`: `mkdocs build --strict` fails on one that is not, and on a relative link that does not
resolve. The generated sections come from the manifest, so run `npx plugin-kit docs` after a manifest change and commit
the result. `test/unit/repository-style.test.ts` holds the README's sections, the site, the workflows, every relative
link and the repository style's legacy words.

## Try it in OpenCode

```sh
npm run bundle
```

Then list the folder in `plugins`, as an absolute path or a path relative to the config file, and restart OpenCode:

```json
{ "plugins": ["/path/to/notion-plugin"] }
```

## Fixtures

`fixtures/conformance.json` is computed by `test/conformance/` from a fake MCP boundary for the synthetic aliases `work`
and `personal`; it holds no real account, page or secret. `RECORD=1 npm test` writes it. Only the fixture is written:
`npm test` without `RECORD` fails on a difference instead of editing the file.

## Releases

The lead cuts releases after merge with `npx plugin-kit release 0.0.0`; CI publishes the GitHub release on the tag. The
workflow attaches the package tarball (`*.tgz`, which contains the committed `dist/`), `conformance.json` and
`SHA256SUMS` with their pinned hashes. Do not tag or publish by hand.
