# Automations

An events source is read with a cursor in OpenCode automation state. The suggested cadence is a hint for the
automation, not a schedule the plugin sets.

<!-- generated:automations -->
| Source | Method | Provider floor | Suggested | Signals |
|---|---|---|---|---|
| `notion.pages` | `tools.notion.events_list` | none | 10 min | `bus` |
<!-- /generated:automations -->

## A timer that reads the pages source

Use an OpenCode automation with an `every` trigger and a Code Mode step. Keep the cursor in the automation's own state,
and pass it back on the next run.

```js
const saved = state.cursor
const page = await tools.notion.events_list({
  source: "pages",
  account: "work",
  ...(saved === undefined ? {} : { cursor: saved }),
})
for (const event of page.events) {
  // event.external_id, event.title, event.occurred_at, event.url; event.text is empty by design.
}
// The cursor the source issued moves past every edit this page accounts for.
state.cursor = page.cursor
return state
```

- The cursor is opaque and bound to the source and the alias. Never move it between accounts; another alias's cursor is
  `CURSOR_INVALID`.
- A `refused[]` entry is one the source will never deliver; the page's cursor already moves past it. Render it rather
  than inventing the edit it covers.
- A `gap` is the source's own `window-truncated` report: render it rather than inventing the edits it covers.
- A rate limit has two shapes. A call whose first search is rate-limited answers no page at all, with `RATE_LIMITED`,
  and the cursor stays where it was. A call a later search interrupts answers a partial page instead: the edits read so
  far, `more: true`, and the cursor the call was given, so the next run reads the same window again rather than skip
  what was never reached.
- `more: false` is not "done": a later run may list new edits, starting from the saved cursor.
- The first run without a cursor starts 24 hours back, or at `since`.
- The source refuses with `UNAVAILABLE` when the workspace's plan dropped the last-edit sort or the author filter. Do
  not fall back to an unsorted listing.

## Nudges from commits

All five sources declare `signals: ["bus"]`. A successful owned commit emits `changed` for every capability it
reaches: page and comment commits nudge `notion.pages` and, for page writes, `notion.databases`; meeting notes nudge
both `notion.pages` and `notion.databases`; database, view and meeting-note commits nudge `notion.databases`; calendar
commits nudge `notion.calendar`. Each nudge names the capability,
the account alias and the commit reason, and carries no content. The account watcher emits `account` when an alias's MCP
server state changes and clears that alias's identity cache.

Notion's pass-through MCP tools are owned by the vendor's server and never pass through the plugin, so the plugin emits
no `changed` nudge for them; pull reads remain the source of truth. All four snapshots are read on demand and carry no cursor.
