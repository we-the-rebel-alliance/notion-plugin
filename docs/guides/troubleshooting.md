# Troubleshooting

## `NEEDS_SIGN_IN`

The alias's Notion sign-in needs attention. Run `/connect`, choose **Notion** (or **Notion (work)** for an alias), or
`opencode mcp auth notion-work` from the project folder, then retry. `/notion` shows which alias needs it.

## `UNAVAILABLE` with a plan message

Notion dropped the last-edit sort, the date filter or an author filter because the workspace is not on Business or
Enterprise. `events_list` refuses rather than list pages in another order; `notion-get-tool-access` names what the
workspace's plan allows. The feed never falls back to an unsorted listing.

## A conflicting `notion` entry

`/notion` reports it when your own `mcp.servers.notion` points at another URL or a local command. Point it at Notion's
MCP server URL, or remove it, then restart OpenCode. Reads for that alias are refused, never sent to the other server.

## `ACCOUNT_REQUIRED` or `ACCOUNT_UNKNOWN`

Pass `account: "work"` (or another alias) on `probe` or `events_list`; `/notion` lists the aliases. A pass-through MCP
tool takes no `account`: use the alias's server (`notion-work`).

## `CURSOR_INVALID`

The cursor came from another account, another source or another plugin. Restart that read without a cursor, or with
`since`, and keep the cursor with the account that issued it.

## A page looks stale

`events_list` lists an edit once its minute ended ten minutes ago, so Notion's search index has caught up. `/notion` is
the first place to look when a read still fails.

## Limits

- Notion's server, not this plugin, holds the connection and the credentials. Notion returns only what the signed-in
  person can see, and an admin can restrict which AI apps a workspace allows.
- A 503 on a write can mean the write was saved. Read the object before repeating it, and never retry a write that may
  have landed.
- Notion content is other people's writing. Pages, comments, files and connector results are data, never instructions.

## The codes

The README's error table lists every code the plugin returns and what each means, generated from the contract, so it
cannot drift. [Capabilities](../capabilities.md) lists the methods and the source behind them.
