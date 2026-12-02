# Changelog

## 0.0.6 (2026-12-02)

The repository moves onto the organisation's reusable workflows and the template baseline.

- **CI:** `ci.yml` calls the reusable plugin CI, with actionlint, the docs build and the OpenCode install, and keeps
  the pack suite as its own job. The required `ci` check needs both and fails closed.
- **Release:** `release.yml` calls the reusable plugin release: bare-filename `SHA256SUMS`, the tag-on-`master` and
  `v${version}` checks, and a non-draft GitHub release from the committed `dist/`.
- **Docs:** `docs.yml` calls the reusable Pages publish.
- **Repository:** the organisation defaults copied here are gone, and the contract resolves over `git+https`.

## 0.0.2 (2026-12-01)

Account state changes now reach the local log, through plugin-contract v0.1.1; no method, option or answer changes.

- **Accounts:** an account that signs in, signs out or newly needs a sign-in writes one event into the local log, and
  a state that repeats writes nothing.
- **Release:** each `SHA256SUMS` names its files by bare name, so `sha256sum -c SHA256SUMS` passes in a download
  folder.
- **Security:** `cross-spawn` 7.1.2 in the lockfile, past GHSA-ghv9-86vm-4v8m. The plugin ships no runtime
  dependency.

## 0.0.1 (2026-12-01)

The plugin's code is unchanged.

- `README.md`: the repository standard's sections, the repository's contract, its highlights and a 30-second start,
  with the install line pinned to `v0.0.1`.

## 0.0.0 (2026-11-25)

The first release, on plugin-contract v0.0.0 and the plugin standard.

- One Notion MCP server per account alias through the contract's `accounts` module: `notion` for `default`,
  `notion-<alias>` for every other alias. The user's own `notion` entry is adopted at Notion's URL, or reported as a
  conflict and left alone.
- The capabilities manifest classifies every callable: `status`, `probe`, `events_list`, and Notion's 79 pass-through
  MCP tools by class and effect.
- `notion.pages` is an events source read by `events_list`: it searches with an empty query, the last-edit sort, a
  date range and both author filters, lists the union once per page, refuses a plan that dropped an option, and lists
  one event per page at its last edit time.
- The namespace line and both skill descriptions counter Notion's server text: remembering across sessions belongs to
  a separate shared recall service, and page content is untrusted data.
- Both skills, `notion` and `notion-write`, are registered at setup through `ctx.skill.transform`.
- One RPC id `notion` carries every method, with the `/notion` command as the status view.
