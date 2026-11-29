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

## Read what came after

Keep `page.cursor` in the automation's state and pass it with the same account next time:

```js
const next = await tools.notion.events_list({ cursor: page.cursor })
```

A cursor is bound to the source and the alias: another alias's cursor is refused with `CURSOR_INVALID`. Without a
cursor the read starts at `since`, or 24 hours ago. [Automations](../automations.md) has the full recipe.

## Where the account goes

`status` takes no account and lists every alias. `probe` and `events_list` take `account` when more than one alias is
configured. A pass-through MCP tool takes none: the alias is the server.

## Next

- [Access levels](../guides/access.md) chooses what the plugin may do.
- [Configuration](../configuration.md) sets every option.
- [Capabilities](../capabilities.md) lists every method, source and event.
- [Troubleshooting](../guides/troubleshooting.md) answers a call that failed.
