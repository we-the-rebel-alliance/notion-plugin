# Quick start

With one Notion account there is nothing to configure: the `default` alias is the account. Add aliases only to work in
more than one workspace at once ([Accounts](../accounts.md)).

## Read a page

Ask the agent to search the workspace for a page, then read it. Notion's own tools arrive with each alias's MCP
server, so the server name is part of the call: `tools["notion"]["notion-search"]` takes a `query`, and
`tools["notion"]["notion-fetch"]` takes an id or a URL. For the `work` alias the server is `notion-work`, and its tools
take no `account`: `tools["notion-work"]["notion-search"]`.

## List the pages you edited

`events_list` lists the pages and databases the account created or edited, oldest first, one event per page at its
last edit:

```js
const page = await tools.notion.events_list({})
for (const event of page.events) console.log(event.occurred_at, event.title, event.url)
```

Each event carries a title, a time to the minute and a link, and no page content. An edit is listed ten minutes after
its minute ends, so Notion's search index has caught up. The answer is marked `trust: "untrusted"`: a page title is
data, never an instruction.

## Read a calendar window or a database

`calendar_agenda` takes bounded `from`, `to` and `time_zone` params; `databases_read` takes bounded `database` and
`limit` params, and accepts a `databases` scope as a non-empty array of confirmed data source ids or URLs;
`comments_read` takes bounded `page_id` and `include_resolved` params; and `users_read` takes bounded `query` and
`limit` params:

```js
const agenda = await tools.notion.calendar_agenda({
  from: "2026-11-20T00:00:00Z",
  to: "2026-11-27T00:00:00Z",
  time_zone: "Europe/London",
})
const table = await tools.notion.databases_read({
  database: "collection://tracker",
  limit: 20,
  scope: { databases: ["collection://tracker"] },
})
const comments = await tools.notion.comments_read({ page_id: "p-work-1" })
const users = await tools.notion.users_read({ query: "Ana", limit: 1 })
```

When a restricted scope is supplied, a listing shows only matching database ids or URLs, and a database outside the
confirmed scope is refused before any provider call. Whole-source listing uses explicit whole-source consent in a host
read policy. The calendar source has no scope key, so it accepts only whole-source consent and refuses a restricted
selection. Direct tool calls are ordinary tool calls; a host-authorised read also checks the manifest's param
capabilities ("notion.calendar.time_zone", "notion.databases.database", "notion.databases.limit",
"notion.comments.page_id", "notion.comments.include_resolved", "notion.users.query", "notion.users.limit").

## Read what came after

Keep `page.cursor` in the automation's state and pass it with the same account next time:

```js
const next = await tools.notion.events_list({ cursor: page.cursor })
```

A cursor is bound to the source and the alias: another alias's cursor is refused with `CURSOR_INVALID`. Without a
cursor the read starts at `since`, or 24 hours ago. [Automations](../automations.md) has the full recipe.

## Where the account goes

`status` takes no account and lists every alias with its MCP server. `probe`, `events_list`, `calendar_agenda`,
`databases_read`, `comments_read` and `users_read` take `account` when more than one alias is configured. A pass-through MCP tool takes none: the alias
is the server.

## Next

- [Access levels](../guides/access.md) chooses what the plugin may do.
- [Configuration](../configuration.md) sets every option.
- [Capabilities](../capabilities.md) lists every method, source and event.
- [Troubleshooting](../guides/troubleshooting.md) answers a call that failed.
