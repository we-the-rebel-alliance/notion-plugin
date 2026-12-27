# Access levels

`access` is `all` (the default), `ask-changes` or `read-only`. It generates one rule for every declared method and one
per alias for each pass-through MCP tool: `notion-work_notion-search` is the `work` server's tool, so a rule or saved
approval for one alias never reaches another alias's tools.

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
- the four session-content reads: `notion-list-session-events`, `notion-query-sessions`,
  `notion-read-session-event` and `notion-search-sessions`

The same `effect: "ask"` narrowing applies to `revoke`, which changes local sign-in state.

## The person's own rules

OpenCode applies the agent's and the session's rules after the ones the plugin generates, so a later rule the person
adds wins for one method. A saved approval on a pass-through tool applies to that alias's server only.

## The plugin's own actions, and the vendor's pass-through tools

The plugin declares eight actions beside `notion.revoke`, each a preview and a commit (contract §8). A preview,
`plan_<name>`, is read-only and writes, notifies and spends nothing: it checks the input, resolves an omitted default
calendar target through the read-only calendar list and existing update/cancel event attendees through the read-only
calendar events read, verifies and binds the alias identity instance/workspace/user, builds the exact call the vendor
tool will take, names every party the change reaches including existing attendees within the 20-party bound (an
over-bound change is refused before a plan), and answers the plan a host shows. Calendar list and attendee answers
must be explicit, complete and unambiguous; missing, null, partial, paginated, truncated, failed, unknown-status,
multi-variant, conflicting-id or ambiguous-default-marker answers are refused instead of guessing a default. A commit,
`commit_<name>`, takes only the single-use `planId`, rechecks the alias identity before and after async lookups and
re-reads the verified issuer/subject after calendar revalidation before dispatch, revalidates resolved calendar targets
and existing event parties, and runs that one vendor tool through the alias's MCP server, so the account's sign-in and
OpenCode's rules still apply; it checks the write result is complete including exact batch ids, known statuses, no
nested failures, matching page/calendar targets and consistent wrapper output, then tells every app with `changed`.
Malformed, empty, failed, partial, ambiguous, unknown-status or inconsistent write results are explicit uncertain
outcomes with no invalidation and no automatic retry. For an action-backed vendor tool, the vendor's own tool asks every
time; the action shows more before you decide. `read-only` still refuses mutating tools. `notion-create-file-upload`
and `notion-create-attachment` ask every time even when a saved rule allows the plugin. `notion-update-data-source`
with `in_trash: true`, `DROP COLUMN`, `ALTER COLUMN` or a `null` property, and `notion-update-folder` with
`command: "remove_files"`, are classified as `delete` and ask every time.

| Action | Effects | Class | Reversible |
| --- | --- | --- | --- |
| `notion.revoke` | local | write | false: sign in again to restore |
| `notion.comment` | notify | send | false: a comment has no undo |
| `notion.page-create` | notify | write | false: no tested undo action ships |
| `notion.page-update` | local | write | false: no tested undo action ships; version history keeps earlier copies |
| `notion.page-delete` | irreversible | delete | false: `notion-restore-pages` can restore from Trash until it is emptied |
| `notion.meeting-note-create` | local | write | false: no tested undo action ships |
| `notion.calendar-create` | notify | send | false: no tested undo action ships |
| `notion.calendar-update` | notify | send | false: no tested undo action ships |
| `notion.calendar-cancel` | irreversible | delete | false: a cancelled event is not restored by this plugin |

`effects` is a nonempty list: `local` stands alone, while `notify`, `spend` and `irreversible` can combine. Every action
declares `reversible: false` because no separate tested undo action ships; the plugin never claims an undo it cannot
perform. A preview's `output` shows the summary and exact vendor input the person confirms, and a commit's `output`
shows the result; both carry `trust: "untrusted"`. A failed commit may have reached Notion, so its next step asks the
person to check before planning another change; the plan is spent and is not replayed automatically.

Every other write is one of Notion's pass-through MCP tools, which the vendor's server registers and OpenCode runs. The
plugin has no preview for those and never sees their progress, so it emits no `changed` nudge for them. Its `access`
rules still classify every pass-through tool (read, write, send, share, delete, export or admin), and `ask-changes` or
`read-only` restricts them; the vendor and OpenCode own the call.

## Next

- [Configuration](../configuration.md) sets the option.
- [Security](../security.md) explains what leaves the machine.
