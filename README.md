# Notion plugin for OpenCode

<!-- header:start -->
<!-- header:meta {"title":"Notion","tagline_1":"Notion in OpenCode.","tagline_2":"Pages, databases, comments and workspace search.","strip":"plugin-contract \u00b7 MCP \u00b7 OpenMono docs","licence":"MIT","lang":"TypeScript","has_release":true} -->

<div align="center">

[![ci](https://github.com/we-the-rebel-alliance/notion-plugin/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/we-the-rebel-alliance/notion-plugin/actions/workflows/ci.yml)
[![docs](https://img.shields.io/badge/docs-mkdocs%20material-blue.svg)](https://we-the-rebel-alliance.github.io/notion-plugin/)
[![release](https://img.shields.io/github/v/release/we-the-rebel-alliance/notion-plugin?include_prereleases&label=release&logo=github)](https://github.com/we-the-rebel-alliance/notion-plugin/releases)
[![licence](https://img.shields.io/badge/licence-MIT-yellow.svg)](LICENSE)
[![runtime](https://img.shields.io/badge/runtime-TypeScript-orange.svg)](#development)

</div>

```text
 _   _       _   _
| \ | | ___ | |_(_) ___  _ __
|  \| |/ _ \| __| |/ _ \| '_ \
| |\  | (_) | |_| | (_) | | | |
|_| \_|\___/ \__|_|\___/|_| |_|

   Notion in OpenCode.
   Pages, databases, comments and workspace search.
```

<div align="center">

**Notion in OpenCode. Pages, databases, comments and workspace search.**
plugin-contract · MCP · OpenMono docs

[Docs](https://we-the-rebel-alliance.github.io/notion-plugin/) · [Quickstart](#30-second-start) · [Contract](docs/reference/contract.md) · [Development](#development) · [Security](https://github.com/we-the-rebel-alliance/notion-plugin/security/policy)

</div>

<!-- header:end -->

Notion's pages, databases, comments, files and calendar in an OpenCode agent, through Notion's own MCP server. The
plugin gives each Notion account alias its own vendor MCP server, so an agent can reach two workspaces at once without
one alias's sign-in reaching the other's tools. It adds five sources: `events_list`, the pages and databases an
account created or edited, by last edit; `calendar_agenda`, one window of the account's Notion calendars;
`databases_read`, the account's databases, or one database's rows as a table; `comments_read`, one page's comments as
a table; and `users_read`, the workspace's members and bots as a table. It adds fourteen typed actions beside
`notion.revoke`, each a preview a person confirms before a commit runs it. It is for people who work in Notion from
OpenCode, and for teams whose agents read and change their workspace.

## What it does

- Searches, reads and changes Notion pages and databases through Notion's own MCP tools, one set per account alias.
- Reads and writes comments, files, folders and suggested edits, and reads calendars and meeting notes through the same
  tools.
- Follows the pages and databases an account created or edited as a cursor-based feed an automation can read.
- Reads one window of the account's Notion calendars as an agenda, a database's rows as a table, one page's comments
  as a table, and the workspace's members and bots as a table.
- Offers fourteen typed actions, from a comment and page moves to database, view and calendar changes, each previewed
  and then committed by its single-use plan, with the effects it really has: local, notify or irreversible.
- Shows every alias, its state and one next step in one place: the `/notion` command and the `status` tool.
- Allows by default under `all`; `ask-changes` asks before every mutating call, `read-only` denies changes, and a user
  OpenCode rule or `effect: "deny"` always applies.
- Ships two skills, `notion` and `notion-write`, that tell the agent which tool to reach for and how to change a page.

## Contract

- **For:** people and teams who work in Notion from an OpenCode agent. Each account alias gets its own Notion MCP
  server and sign-in, so an agent can reach two workspaces without one alias's credential reaching the other's tools.
- **Not for:** a shared memory across sessions and services: a separate shared recall service owns that. It is not a
  Notion client of its own either; Notion's MCP server owns its tools, scope and sign-in.
- **Publishes:** GitHub releases tagged `v<version>`, with the packed tarball
  `we-the-rebel-alliance-notion-plugin-<version>.tgz` (the committed `dist/index.js`, its capability manifest at wire
  version 2 and OpenCode `2.6.7` as the supported beta target with `tested` empty pending release qualification, other
  versions starting with untested status and refusing only when a required API is missing), the
  `conformance.json` report from `plugin-kit check --json` and `SHA256SUMS` for both. No npm package is published.
- **Consumes:** `@we-the-rebel-alliance/plugin-contract` `v0.8.3`, at commit `cccf84a31421717b335bde9f7d06bf86e5a863ec`; OpenCode's plugin API `2.6.7`;
  and Notion's MCP server at `https://mcp.notion.com/mcp`, with the OAuth scope `default`, which the vendor serves
  without a version to pin.
- **Run by:** the OpenCode hosts that install it, our own host and a person's OpenCode. `deploy` does not run it.

### Connection display

Hosts can load `./package.json` and `./presentation.v1.json` from the installed package without starting the plugin.
Use `./icon.svg`, `./icon-128.png` or `./icon-256.png` for the plugin. Supply your own product name, logo and theme through
[the presentation API](https://github.com/we-the-rebel-alliance/plugin-contract/blob/v0.8.3/docs/reference/presentation.md).
The host chooses an available account method and verifies the selected account after approval.
Show only the scopes the current connection requests, then the scopes the provider actually grants.

## Highlights

- **One account, one server.** Each alias gets its own Notion MCP server, named `notion` or `notion-<alias>`, with its
  own sign-in.
- **Two workspaces, no leaks.** One alias's sign-in, cursor and tool rules never reach another alias's tools.
- **The vendor's tools, passed through.** Notion's 79 MCP tools keep Notion's own names and updates; the plugin
  classifies them for the access rules and does not proxy them.
- **An edit feed with a cursor.** `events_list` lists the pages and databases an account created or edited, oldest
  first, one event per page at its last edit, with no page content.
- **Plan-aware.** The feed refuses a search whose plan dropped the last-edit sort or an author filter, rather than list
  pages in another order.
- **No credentials stored.** OpenCode holds the sign-in; the plugin keeps an alias's owner and workspace name in memory,
  and action previews are saved locally in `opencode/plugin-data/notion/execution.sqlite` with no token (see
  [Security](docs/security.md)).
- **Untrusted by default.** Every page and probe answer carries `trust: "untrusted"`, and Notion's text never becomes an
  instruction or a status line.
- **One supported beta host.** OpenCode `2.6.7` is the supported beta target with `tested` empty pending release
  qualification; other versions start and report that version as untested, refusing only when a required API is missing.
- **Bounded reads.** The calendar snapshot publishes trusted relative `from` and `to` params and an authority-bound
  `time_zone` param (default `UTC`); the databases snapshot publishes `database` and `limit` params bound to host
  capabilities, an opaque `databases` scope array of exact data source ids or URLs (including URLs over 200
  characters), and explicit whole-source consent for a whole listing. The comments snapshot publishes authority-bound
  `page_id` and `include_resolved` params, and the users snapshot publishes authority-bound `query` and `limit` params.
  A restricted scope filters a listing to matching ids or URLs and refuses an out-of-scope selector before any provider
  call. Every source is personal, categorised and advertises its real bus signal. The plugin enforces local handler
  bounds and any supplied scope; a host read policy checks the declared capabilities, and on stock OpenCode calls run
  through `ctx.permission.assert` and commits through the plugin-local single-use journal, while a host-supplied grant
  that fails verification still fails closed.

## 30-second start

OpenCode `2.6.7` and a Notion account.

Install `v0.0.14`:

```sh
opencode plugin add github:we-the-rebel-alliance/notion-plugin#v0.0.14
```

Start a new session, open `/mcps`, choose `notion` (or `notion-<alias>`) and sign in, or run `opencode mcp auth notion`. In an app that has no `/mcps`, open its list of MCP servers in the settings and sign in there. Then ask the agent to call the plugin's `status` tool. It
reports each alias, its MCP server, its state and one next step.
[Quick start](docs/getting-started/quickstart.md) reads a page and a page of edits.

## Documentation

The site is at **https://we-the-rebel-alliance.github.io/notion-plugin/**.

| Section | Pages |
|---|---|
| Getting started | [Installation](docs/getting-started/installation.md), [Quick start](docs/getting-started/quickstart.md) |
| Guides | [Access levels](docs/guides/access.md), [Troubleshooting](docs/guides/troubleshooting.md) |
| Reference | [Contract](docs/reference/contract.md), [Capabilities](docs/capabilities.md), [Configuration](docs/configuration.md), [Accounts](docs/accounts.md), [Automations](docs/automations.md), [Security](docs/security.md) |
| Development | [Architecture](docs/architecture.md), [Testing](docs/development/testing.md), [CI](docs/development/ci.md), [Release](docs/development/release.md) |

## Development

Node 24, and Python 3 for the docs site.

```sh
npm ci --ignore-scripts
npm run check

python3 -m venv .cache/docs-venv
.cache/docs-venv/bin/pip install -r docs/requirements.txt
.cache/docs-venv/bin/mkdocs build --strict
```

`npm run check` runs what CI runs: lint, typecheck, the bundle, the tests, the pack check, `plugin-kit check` and
`plugin-kit docs --check`. `.cache` is outside the tree `plugin-kit check` scans, and Git ignores it.
[CONTRIBUTING.md](CONTRIBUTING.md) has the layout and the rules.

## Release

`v0.0.14` targets OpenCode 2.6.7. An annotated tag `v<version>` on a green commit of `master` starts
`release.yml`. The release steps are in [Release](docs/development/release.md).

## Licence

MIT. See [LICENSE](LICENSE).

## Capabilities

The plugin's contract surface, generated from `package.json`.

<!-- generated:capabilities -->
### Methods

| Method | Class | Accounts | Operations |
|---|---|---|---|
| `status` | read | none | none |
| `accounts_list` | read | none | `notion-get-self` |
| `accounts_add` | admin | none | none |
| `accounts_remove` | admin | none | none |
| `probe` | read | optional | `notion-get-self` |
| `events_list` | read | optional | `notion-get-self`, `notion-search` |
| `plan_revoke` | read | optional | none |
| `revoke` | write | optional | none |
| `plan_comment` | read | optional | `notion-get-self` |
| `commit_comment` | send | optional | `notion-get-self`, `notion-create-comment` |
| `plan_page_create` | read | optional | `notion-get-self` |
| `commit_page_create` | write | optional | `notion-get-self`, `notion-create-pages` |
| `plan_page_update` | read | optional | `notion-get-self` |
| `commit_page_update` | write | optional | `notion-get-self`, `notion-update-page` |
| `plan_page_delete` | read | optional | `notion-get-self` |
| `commit_page_delete` | delete | optional | `notion-get-self`, `notion-delete-pages` |
| `plan_page_move` | read | optional | `notion-get-self` |
| `commit_page_move` | share | optional | `notion-get-self`, `notion-move-pages` |
| `plan_page_duplicate` | read | optional | `notion-get-self` |
| `commit_page_duplicate` | write | optional | `notion-get-self`, `notion-duplicate-page` |
| `plan_page_restore` | read | optional | `notion-get-self` |
| `commit_page_restore` | write | optional | `notion-get-self`, `notion-restore-pages` |
| `plan_meeting_note_create` | read | optional | `notion-get-self` |
| `commit_meeting_note_create` | write | optional | `notion-get-self`, `notion-create-meeting-note` |
| `plan_database_create` | read | optional | `notion-get-self` |
| `commit_database_create` | write | optional | `notion-get-self`, `notion-create-database` |
| `plan_database_update` | read | optional | `notion-get-self` |
| `commit_database_update` | write | optional | `notion-get-self`, `notion-update-data-source` |
| `plan_view_create` | read | optional | `notion-get-self` |
| `commit_view_create` | write | optional | `notion-get-self`, `notion-create-view` |
| `plan_calendar_create` | read | optional | `notion-get-self`, `notion-calendar-list-calendars` |
| `commit_calendar_create` | send | optional | `notion-get-self`, `notion-calendar-list-calendars`, `notion-calendar-create-events` |
| `plan_calendar_update` | read | optional | `notion-get-self`, `notion-calendar-list-events` |
| `commit_calendar_update` | send | optional | `notion-get-self`, `notion-calendar-list-events`, `notion-calendar-update-events` |
| `plan_calendar_cancel` | read | optional | `notion-get-self`, `notion-calendar-list-events` |
| `commit_calendar_cancel` | delete | optional | `notion-get-self`, `notion-calendar-list-events`, `notion-calendar-cancel-events` |
| `calendar_agenda` | read | optional | `notion-calendar-list-events` |
| `databases_read` | read | optional | `notion-query-data-sources`, `notion-search` |
| `comments_read` | read | optional | `notion-get-comments` |
| `users_read` | read | optional | `notion-get-users` |
| `mcp:notion-ai-search` | read | none | none |
| `mcp:notion-connector-search` | read | none | none |
| `mcp:notion-calendar-cancel-events` | delete | none | none |
| `mcp:notion-calendar-create-events` | send | none | none |
| `mcp:notion-calendar-list-calendar-resources` | read | none | none |
| `mcp:notion-calendar-list-calendars` | read | none | none |
| `mcp:notion-calendar-list-contacts` | read | none | none |
| `mcp:notion-calendar-list-coworkers-events` | read | none | none |
| `mcp:notion-calendar-list-events` | read | none | none |
| `mcp:notion-calendar-update-events` | send | none | none |
| `mcp:notion-complete-mcp-setup` | admin | none | none |
| `mcp:notion-convert-page-to-skill` | admin | none | none |
| `mcp:notion-convert-to-meetings-database` | write | none | none |
| `mcp:notion-create-attachment` | write | none | none |
| `mcp:notion-create-comment` | send | none | none |
| `mcp:notion-create-database` | write | none | none |
| `mcp:notion-create-file-upload` | write | none | none |
| `mcp:notion-create-folder` | write | none | none |
| `mcp:notion-create-meeting-note` | write | none | none |
| `mcp:notion-create-pages` | write | none | none |
| `mcp:notion-create-suggested-edit` | send | none | none |
| `mcp:notion-create-view` | write | none | none |
| `mcp:notion-delete-comment` | delete | none | none |
| `mcp:notion-delete-databases` | delete | none | none |
| `mcp:notion-delete-pages` | delete | none | none |
| `mcp:notion-download-attachment` | export | none | none |
| `mcp:notion-download-skill` | export | none | none |
| `mcp:notion-duplicate-page` | write | none | none |
| `mcp:notion-fetch` | read | none | none |
| `mcp:notion-get-async-task` | read | none | none |
| `mcp:notion-get-comments` | read | none | none |
| `mcp:notion-get-enabled-skills` | read | none | none |
| `mcp:notion-get-file-download-urls` | export | none | none |
| `mcp:notion-get-groups` | read | none | none |
| `mcp:notion-get-self` | read | none | none |
| `mcp:notion-get-session-status` | read | none | none |
| `mcp:notion-get-setup-guide` | read | none | none |
| `mcp:notion-get-sidebar-tabs` | read | none | none |
| `mcp:notion-get-suggested-edit` | read | none | none |
| `mcp:notion-get-teams` | read | none | none |
| `mcp:notion-get-tool-access` | read | none | none |
| `mcp:notion-get-users` | read | none | none |
| `mcp:notion-get-version-changes` | read | none | none |
| `mcp:notion-link-meeting-note-to-calendar-event` | write | none | none |
| `mcp:notion-list-favorite-pages` | read | none | none |
| `mcp:notion-list-page-backlinks` | read | none | none |
| `mcp:notion-list-private-pages` | read | none | none |
| `mcp:notion-list-recent-pages` | read | none | none |
| `mcp:notion-list-session-events` | read | none | none |
| `mcp:notion-list-shared-pages` | read | none | none |
| `mcp:notion-memory-search` | read | none | none |
| `mcp:notion-move-pages` | share | none | none |
| `mcp:notion-query-data-sources` | read | none | none |
| `mcp:notion-query-meeting-notes` | read | none | none |
| `mcp:notion-query-multiple-data-sources` | read | none | none |
| `mcp:notion-query-sessions` | read | none | none |
| `mcp:notion-read-session-event` | read | none | none |
| `mcp:notion-resolve-suggested-edit` | write | none | none |
| `mcp:notion-restore-pages` | write | none | none |
| `mcp:notion-restore-version` | delete | none | none |
| `mcp:notion-search` | read | none | none |
| `mcp:notion-search-agents` | read | none | none |
| `mcp:notion-search-sessions` | read | none | none |
| `mcp:notion-send-message-to-session` | send | none | none |
| `mcp:notion-set-comment-reaction` | send | none | none |
| `mcp:notion-set-discussion-resolved` | write | none | none |
| `mcp:notion-spawn-session` | admin | none | none |
| `mcp:notion-stop-session` | admin | none | none |
| `mcp:notion-update-comment` | send | none | none |
| `mcp:notion-update-data-source` | write | none | none |
| `mcp:notion-update-folder` | write | none | none |
| `mcp:notion-update-page` | write | none | none |
| `mcp:notion-update-page-favorites` | write | none | none |
| `mcp:notion-update-sidebar-tabs` | write | none | none |
| `mcp:notion-update-skill-settings` | admin | none | none |
| `mcp:notion-update-view` | write | none | none |
| `mcp:notion-upload-skill` | admin | none | none |
| `mcp:notion-view-version` | read | none | none |
| `mcp:notion-wait-session` | read | none | none |

### Sources

| Source | Kind | Reads or output | Method | Category | Private | Operations | Cost |
|---|---|---|---|---|---|---|---|
| `notion.pages` | events | `doc` | `events_list` | document | true | `notion-get-self`, `notion-search` | free |
| `notion.calendar` | snapshot | `agenda` | `calendar_agenda` | calendar | true | `notion-calendar-list-events` | free |
| `notion.databases` | snapshot | `table` | `databases_read` | document | true | `notion-query-data-sources`, `notion-search` | free |
| `notion.comments` | snapshot | `table` | `comments_read` | document | true | `notion-get-comments` | free |
| `notion.users` | snapshot | `table` | `users_read` | document | true | `notion-get-users` | free |

### Actions

| Action | Effects | Preview | Commit |
|---|---|---|---|
| `notion.revoke` | local | `plan_revoke` | `revoke` |
| `notion.comment` | notify | `plan_comment` | `commit_comment` |
| `notion.page-create` | notify | `plan_page_create` | `commit_page_create` |
| `notion.page-update` | local | `plan_page_update` | `commit_page_update` |
| `notion.page-delete` | irreversible | `plan_page_delete` | `commit_page_delete` |
| `notion.page-move` | local | `plan_page_move` | `commit_page_move` |
| `notion.page-duplicate` | notify | `plan_page_duplicate` | `commit_page_duplicate` |
| `notion.page-restore` | local | `plan_page_restore` | `commit_page_restore` |
| `notion.meeting-note-create` | local | `plan_meeting_note_create` | `commit_meeting_note_create` |
| `notion.database-create` | local | `plan_database_create` | `commit_database_create` |
| `notion.database-update` | local | `plan_database_update` | `commit_database_update` |
| `notion.view-create` | local | `plan_view_create` | `commit_view_create` |
| `notion.calendar-create` | notify | `plan_calendar_create` | `commit_calendar_create` |
| `notion.calendar-update` | notify | `plan_calendar_update` | `commit_calendar_update` |
| `notion.calendar-cancel` | irreversible | `plan_calendar_cancel` | `commit_calendar_cancel` |

### Bus events

`rpc.notion.changed`, `rpc.notion.account`
<!-- /generated:capabilities -->

## Errors

The contract's codes, generated from the contract.

<!-- generated:errors -->
| Code | Meaning |
|---|---|
| `NEEDS_SIGN_IN` | the account is not signed in |
| `SCOPE_MISSING` | the call needs a scope the person has not confirmed |
| `ACCOUNT_REQUIRED` | the plugin serves several accounts and the call names none |
| `ACCOUNT_UNKNOWN` | the call names an alias the plugin does not serve |
| `ACCOUNT_MISMATCH` | the item belongs to another account |
| `CURSOR_INVALID` | the cursor is malformed, or belongs to another source, account or scope |
| `CURSOR_EXPIRED` | the provider no longer keeps the history the cursor names |
| `RATE_LIMITED` | the provider asked the plugin to slow down |
| `BUDGET_EXCEEDED` | the read would cost more than the person allows |
| `SOURCE_DISABLED` | the person turned this source or action off |
| `TOO_LARGE` | the answer is larger than the source's maxBytes |
| `INPUT_INVALID` | the input does not match the method's schema |
| `SOURCE_UNKNOWN` | the plugin declares no such source |
| `NOT_FOUND` | the requested item does not exist |
| `SCHEMA_VIOLATION` | an answer does not keep the contract's shape |
| `PERMISSION_DENIED` | the person's grant does not cover the call, or the person declined the change |
| `PLAN_INVALID` | the plan is missing, or belongs to another method |
| `PLAN_USED` | the plan is already in flight or failed after starting |
| `GRANT_INVALID` | the action grant did not verify, or was already spent |
| `HOST_UNTESTED` | OpenCode is outside the plugin's tested range |
| `OPTIONS_INVALID` | the plugin's options do not match their schema |
| `UNAVAILABLE` | the provider could not be reached |
<!-- /generated:errors -->
