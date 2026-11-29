# Access levels

`access` is `all` (the default), `ask-changes` or `read-only`. It generates one rule for every declared method and one
per alias for each pass-through MCP tool: `notion-work_notion-search` is the `work` server's tool, so a rule or grant
for one alias never reaches another alias's tools.

| `access` | Reads | Writes, sends, shares, deletes, exports and admin calls |
| --- | --- | --- |
| `"all"` | allow | allow |
| `"ask-changes"` | allow | ask |
| `"read-only"` | allow | deny |

## Reads that ask at every level

Some reads return other people's personal data or a connected source, so they ask even at `all`:

- `notion-get-users`
- `notion-calendar-list-contacts`
- `notion-calendar-list-coworkers-events`
- `notion-list-private-pages`
- `notion-memory-search`
- `notion-connector-search`
- the four session-content reads

## The person's own rules

OpenCode applies the agent's and the session's rules after the ones the plugin generates, so a later rule the person
adds wins for one method. A saved approval on a pass-through tool applies to that alias's server only.

## No writes of the plugin's own

The plugin declares no action and no plan-and-commit pair. Every write is one of Notion's pass-through MCP tools, which
the vendor's server registers and OpenCode runs. The plugin has no preview to show and no commit to verify, and it never
sees a write's progress. Its rules still classify every pass-through tool, so `ask-changes` and `read-only` restrict
them; the vendor and OpenCode own the call.

## Next

- [Configuration](../configuration.md) sets the option.
- [Security](../security.md) explains what leaves the machine.
