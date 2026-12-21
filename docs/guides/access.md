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

## The plugin's own actions, and the vendor's pass-through tools

The plugin declares eight actions beside `notion.revoke`, each a preview and a commit (contract §8). A preview,
`plan_<name>`, writes nothing and calls Notion not at all: it checks the input, builds the exact call the vendor tool
will take, names the parties the change reaches, and answers the plan a host shows. A commit, `commit_<name>`, takes
only the single-use `planId` and runs that one vendor tool through the alias's MCP server, so the account's sign-in and
OpenCode's rules still apply; then it tells every app with `changed`.

| Action | Effect | Class | Undone by |
| --- | --- | --- | --- |
| `notion.comment` | notify | send | nothing: a comment has no undo |
| `notion.page-create` | notify | write | moving or trashing the page |
| `notion.page-update` | local | write | the page's version history |
| `notion.page-delete` | irreversible | delete | `notion-restore-pages`, until Trash is emptied |
| `notion.meeting-note-create` | local | write | trashing the note |
| `notion.calendar-create` | notify | send | cancelling the event |
| `notion.calendar-update` | notify | send | updating it again |
| `notion.calendar-cancel` | irreversible | delete | nothing: a cancelled event is not restored by this plugin |

An effect is honest, never generous: a change that tells someone is `notify`, one that keeps to the person's own
workspace is `local`, and a delete or a cancellation that cannot be brought back is `irreversible`, even where a
vendor tool could reverse it.

Every other write is one of Notion's pass-through MCP tools, which the vendor's server registers and OpenCode runs. The
plugin has no preview for those and never sees their progress. Its `access` rules still classify every pass-through
tool (read, write, send, share, delete, export or admin), and `ask-changes` or `read-only` restricts them; the vendor
and OpenCode own the call.

## Next

- [Configuration](../configuration.md) sets the option.
- [Security](../security.md) explains what leaves the machine.
