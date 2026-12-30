# Capabilities

Every method, source, action and bus event the manifest declares.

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

## Notes

`status` answers with the plugin's name, version, host `2.6.7` with empty `tested`, state, one entry per alias with
its MCP `server` name, the agents that lack the generated access rules, and one next step. It takes no account and makes
no provider call. The `/notion` command shows the same answer.

`probe` reads `notion-get-self` through one alias's MCP server and answers the signed-in owner and the workspace as an
organisation, with `trust: "untrusted"`. It reads no page, database or comment.

`events_list` reads `notion.pages`, a personal `document` feed with `signals: ["bus"]`: the pages and databases the
account edited or created, by their last edit. It searches with an empty query, `sort: "last_edited"`, a last-edited
date range and one author filter (`edited_by_user_ids` or `created_by_user_ids`, each `"me"`), walks once with each
filter and lists the union once per page. Notion applies that sort and those filters only on Business and Enterprise
workspaces; when a notice says an option was dropped, the read is refused with `UNAVAILABLE` rather than listing pages
in another order.

Each event is one page at one edit time: `external_id` is the page id and that time, `thread` is the page id, `kind` is
`doc`, `actors` is empty because search names no editor, `text` is empty because no content is read, and `url` is kept
only on `app.notion.com`, notion.so or www.notion.so, without its query or fragment. An edit is listed ten minutes
after its minute ends, so search's index has caught up. A 50-result search that fills a day leaves a hole: the page
carries `gap: { reason: "window-truncated", since }` once, and the next page moves past it. The cursor is bound to the
plugin, the source and the account alias, so another alias's cursor is `CURSOR_INVALID`. The source declares no scope
keys; it accepts only explicit whole-source consent and refuses a restricted selection.

`calendar_agenda` reads `notion.calendar`, a personal `calendar` snapshot with `signals: ["bus"]`, `output: "agenda"`
and bounded params. `from` and `to` are relative parameters with a trusted binding and published `from` default `now`;
absolute values must be ISO date-times with an offset. `time_zone` is IANA-validated, defaults to `UTC`, and is bound to
the authority capability "notion.calendar.time_zone". The handler reads one window of Notion Calendar as an agenda of at
most fifty events, oldest first; an omitted `to` ends seven days after the start. It declares no scope keys and refuses
a restricted selection.

`comments_read` reads `notion.comments`, a personal `document` snapshot with `signals: ["bus"]`, `output: "table"`,
bounded `page_id` and `include_resolved` params and no scope keys. It reads one page's comments through
`notion-get-comments`, hides resolved threads unless `include_resolved` is true, and answers id, page, discussion,
author, text, created time, resolved state and https link. It declares no scope keys and refuses a restricted selection.

`users_read` reads `notion.users`, a personal `document` snapshot with `signals: ["bus"]`, `output: "table"`, bounded
`query` and `limit` params and no scope keys. It reads the workspace's members and bots through `notion-get-users` and
answers id, name, type and email. It declares no scope keys and refuses a restricted selection.

`databases_read` reads `notion.databases`, a personal `document` snapshot with `signals: ["bus"]`, `output: "table"`,
bounded `database` and `limit` params and an opaque `databases` scope array of 1 to 64 exact data source ids or URLs
(including URLs over 200 characters; exact equality, no independent subset). `database` is bound to the authority
capability "notion.databases.database"; `limit` (1 to 100, default 50) is bound to "notion.databases.limit". Without a
database it lists the databases the account can see, newest edit first; whole-source listing requires explicit
whole-source consent. With a database it reads that data source's rows, one column per property. When a restricted
selection is passed as `scope.databases`, the handler filters the listing to matching ids or URLs and refuses an
out-of-scope database before any provider call; an empty, malformed or unknown scope is refused. It reads no page body.
The plugin does not verify a host read grant or capability itself; a host read policy must check the named capabilities
for the exact resolved request value, account, scope and destination.

Every `mcp:<tool>` row is a pass-through tool of Notion's own MCP server. The plugin neither registers nor proxies it:
OpenCode names it `<server>_<tool>`, and the alias selects the server. All of them take no `account`; use the server
name, or sign in with the account whose tools you want. All 79 tools are classified individually, and
`notion-connector-search` searches the sources connected in Notion rather than Notion pages. Permissions are
allow-by-default under `all`; `ask-changes` asks before every mutating call, `read-only` denies mutating calls, and a
user rule or `effect: "deny"` always applies. The plugin emits no bus nudge for pass-through writes because the vendor's server owns them.

`accounts_list` lists every connected Notion account alias (`{ account, userId, name, workspaceId?, workspace?, active }`) in
options order, omitting signed-out aliases.

`notion.revoke` (`effects: ["local"]`) pairs `plan_revoke` and `revoke` to clear cached identity and reset one alias's MCP
connection to `needs_auth` without affecting other aliases. The fourteen typed actions each declare `effects`, `reversible: false`,
form titles for every input field, an effect-free preview and a `trust: "untrusted"` commit wrapper. Notion's own writes
remain `mcp:` rows in Methods with their class and effect, owned by Notion's MCP server and OpenCode's access rules.

### Action event bindings

Each action declares its source, the events and input field for the person's words, or why it fits no event:

| Action | Sources | Events | Field for the person's words | Why it fits no event |
| --- | --- | --- | --- | --- |
| `notion.revoke` | none | none | none | Resets one account alias's local sign-in state and never acts on a Notion event. |
| `notion.comment` | `notion.pages` | `doc` (`page_id: ids.page_id`) | `markdown` | none |
| `notion.page-create` | `notion.pages` | none | none | Creates a new page with a caller-supplied title and destination rather than acting on an existing event. |
| `notion.page-update` | `notion.pages` | `doc` (`page_id: ids.page_id`) | `content` (defaults `command` to `insert_content` when omitted) | none |
| `notion.page-delete` | `notion.pages` | `doc` (`page_id: ids.page_id`) | none (takes only the page id) | none |
| `notion.page-move` | `notion.pages` | `doc` (`page_id: ids.page_id`) | none (takes only the page id and new parent) | none |
| `notion.page-duplicate` | `notion.pages` | `doc` (`page_id: ids.page_id`) | none (takes only the page id) | none |
| `notion.page-restore` | `notion.pages` | `doc` (`page_id: ids.page_id`) | none (takes only the page id) | none |
| `notion.meeting-note-create` | `notion.pages` | none | none | Creates a new meeting note that does not correspond to a `doc` event in `notion.pages`. |
| `notion.database-create` | `notion.databases` | none | none | Creates a new database under a parent page because `notion.databases` is a snapshot source that emits no events. |
| `notion.database-update` | `notion.databases` | none | none | Updates database metadata identified by a snapshot read because `notion.databases` emits no events. |
| `notion.view-create` | `notion.databases` | none | none | Creates a saved view on a database identified by a snapshot read because `notion.databases` emits no events. |
| `notion.calendar-create` | `notion.calendar` | none | none | Creates new calendar events from scratch because `notion.calendar` is a snapshot source that emits no events. |
| `notion.calendar-update` | `notion.calendar` | none | none | Updates existing calendar events identified by a snapshot read because `notion.calendar` emits no events. |
| `notion.calendar-cancel` | `notion.calendar` | none | none | Cancels existing calendar events identified by a snapshot read because `notion.calendar` emits no events. |

All fifteen actions keep `reversible: false` because no separate tested undo action ships; `notion.page-update` notes
that Notion's version history keeps earlier copies, and `notion.page-delete` notes that `notion-restore-pages` can
restore pages from Trash until Trash is emptied.
