# Notion plugin

Notion's pages, databases, comments, files and calendar in an OpenCode agent, through Notion's own MCP server. It
gives each Notion account alias its own vendor MCP server, so an agent can reach two workspaces at once without one
alias's sign-in reaching the other's tools, and it adds five sources with bounded inputs: `events_list` for the pages
and databases an account created or edited by last edit, `calendar_agenda` for one window of Notion Calendar,
`databases_read` for databases or one database's rows as a table, `comments_read` for one page's comments, and
`users_read` for the workspace's members and bots. It is for people who work in Notion from OpenCode,
and for teams whose agents read and change their workspace.

On top of Notion's own 79 tools the plugin adds the five sources, `probe`, `accounts_list`, `plan_revoke` and
`revoke`, fourteen typed actions, `status`, the `/notion` status command and two skills. It holds no credential and makes
no HTTP request of its own: every read and commit goes through OpenCode's executor for the alias's MCP server. The
manifest is contract wire version 2 and supports exact OpenCode `2.6.7` with `tested` empty pending qualification.

## How it fits together

```mermaid
flowchart LR
  Agent["OpenCode agent"] --> Plugin["Notion plugin"]
  Plugin -->|"Notion's tools"| MCP["Notion's MCP server"]
  Plugin -->|"events_list, calendar_agenda, databases_read, comments_read, users_read, probe"| MCP
  MCP --> Workspace["Your Notion workspace"]
```

OpenCode owns the transport, OAuth scope, sign-in state and tool execution. Notion returns only what the signed-in
person can see, and the plugin stores no page content.

## Where to start

| Goal | Page |
|---|---|
| Read what this repository is for and where it ends | [Contract](reference/contract.md) |
| Install the plugin and sign in | [Installation](getting-started/installation.md) |
| Read a page and a page of edits | [Quick start](getting-started/quickstart.md) |
| Choose an access level | [Access levels](guides/access.md) |
| Set every option | [Configuration](configuration.md) |
| Read each method, source and event | [Capabilities](capabilities.md) |
| React to new and edited pages | [Automations](automations.md) |
| When a call fails | [Troubleshooting](guides/troubleshooting.md) |
| Work on the plugin | [Architecture](architecture.md) |
