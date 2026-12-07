# Changelog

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
