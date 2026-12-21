# Capabilities

Every method, source, action and bus event the manifest declares.

<!-- generated:capabilities -->
### Methods

| Method | Class | Accounts | Operations |
|---|---|---|---|
| `status` | read | none | none |
| `accounts_list` | read | none | `notion-get-self` |
| `probe` | read | optional | `notion-get-self` |
| `events_list` | read | optional | `notion-get-self`, `notion-search` |
| `plan_revoke` | read | optional | none |
| `revoke` | write | optional | none |
| `plan_comment` | read | optional | none |
| `commit_comment` | send | optional | `notion-create-comment` |
| `plan_page_create` | read | optional | none |
| `commit_page_create` | write | optional | `notion-create-pages` |
| `plan_page_update` | read | optional | none |
| `commit_page_update` | write | optional | `notion-update-page` |
| `plan_page_delete` | read | optional | none |
| `commit_page_delete` | delete | optional | `notion-delete-pages` |
| `plan_meeting_note_create` | read | optional | none |
| `commit_meeting_note_create` | write | optional | `notion-create-meeting-note` |
| `plan_calendar_create` | read | optional | none |
| `commit_calendar_create` | send | optional | `notion-calendar-create-events` |
| `plan_calendar_update` | read | optional | none |
| `commit_calendar_update` | send | optional | `notion-calendar-update-events` |
| `plan_calendar_cancel` | read | optional | none |
| `commit_calendar_cancel` | delete | optional | `notion-calendar-cancel-events` |
| `calendar_agenda` | read | optional | `notion-calendar-list-events` |
| `databases_read` | read | optional | `notion-query-data-sources`, `notion-search` |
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

| Source | Kind | Reads or output | Method | Cost |
|---|---|---|---|---|
| `notion.pages` | events | `doc` | `events_list` | free |
| `notion.calendar` | snapshot | `agenda` | `calendar_agenda` | free |
| `notion.databases` | snapshot | `table` | `databases_read` | free |

### Actions

| Action | Effect | Preview | Commit |
|---|---|---|---|
| `notion.revoke` | local | `plan_revoke` | `revoke` |
| `notion.comment` | notify | `plan_comment` | `commit_comment` |
| `notion.page-create` | notify | `plan_page_create` | `commit_page_create` |
| `notion.page-update` | local | `plan_page_update` | `commit_page_update` |
| `notion.page-delete` | irreversible | `plan_page_delete` | `commit_page_delete` |
| `notion.meeting-note-create` | local | `plan_meeting_note_create` | `commit_meeting_note_create` |
| `notion.calendar-create` | notify | `plan_calendar_create` | `commit_calendar_create` |
| `notion.calendar-update` | notify | `plan_calendar_update` | `commit_calendar_update` |
| `notion.calendar-cancel` | irreversible | `plan_calendar_cancel` | `commit_calendar_cancel` |

### Bus events

`rpc.notion.changed`, `rpc.notion.account`
<!-- /generated:capabilities -->

## Notes

`status` answers with the plugin's name, version, host range, state, one entry per alias, the agents that lack the
generated access rules, and one next step. It takes no account and makes no provider call. The `/notion` command shows
the same answer.

`probe` reads `notion-get-self` through one alias's MCP server and answers the signed-in owner and the workspace as an
organisation, with `trust: "untrusted"`. It reads no page, database or comment.

`events_list` reads `notion.pages`: the pages and databases the account edited or created, by their last edit. It
searches with an empty query, `sort: "last_edited"`, a last-edited date range and one author filter
(`edited_by_user_ids` or `created_by_user_ids`, each `"me"`), walks once with each filter and lists the union once per
page. Notion applies that sort and those filters only on Business and Enterprise workspaces; when a notice says an
option was dropped, the read is refused with `UNAVAILABLE` rather than listing pages in another order.

Each event is one page at one edit time: `external_id` is the page id and that time, `thread` is the page id, `kind` is
`doc`, `actors` is empty because search names no editor, `text` is empty because no content is read, and `url` is kept
only on `app.notion.com`, `notion.so` or `www.notion.so`, without its query or fragment. An edit is listed ten minutes
after its minute ends, so search's index has caught up. A 50-result search that fills a day leaves a hole: the page
carries `gap: { reason: "window-truncated", since }` once, and the next page moves past it. The cursor is bound to the
plugin, the source and the account alias, so another alias's cursor is `CURSOR_INVALID`.

Every `mcp:<tool>` row is a pass-through tool of Notion's own MCP server. The plugin neither registers nor proxies it:
OpenCode names it `<server>_<tool>`, and the alias selects the server. All of them take no `account`; use the server
name, or sign in with the account whose tools you want. `notion-connector-search` searches the sources connected in
Notion, not Notion pages, so it asks even at `all`.

`accounts_list` lists every connected Notion account alias (`{ account, userId, name, workspaceId?, workspace?, active }`) in
options order, omitting signed-out aliases.

`notion.revoke` (`effect: "local"`) pairs `plan_revoke` and `revoke` to clear cached identity and reset one alias's MCP
connection to `needs_auth` without affecting other aliases. Notion's own writes remain `mcp:` rows in Methods with
their class and effect, owned by Notion's MCP server and OpenCode's access rules.
