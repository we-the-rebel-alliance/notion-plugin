# Security

## Supported versions

Fixes go into the newest release. Older releases are not patched. The plugin targets OpenCode `2.6.7` (`tested` stays
empty until binary qualification). Another OpenCode version is not refused: the plugin starts and `status` reports it
as untested. Only a missing host function refuses, naming it. `allowUntestedHost` is accepted and has no effect.

## Reporting a vulnerability

Report vulnerabilities privately through GitHub private vulnerability reporting: open the repository's **Security** tab
and choose **Report a vulnerability**. Do not open a public issue. Include the plugin version, the OpenCode version,
your plugin options and the steps to reproduce. Never include tokens, workspace content or other Notion content.

Vulnerabilities in Notion's service or in OpenCode itself are out of scope. Report those to Notion or to the OpenCode
project.

## What leaves the machine

- The plugin holds no credential and makes no HTTP request of its own. OpenCode connects to Notion's MCP server, signs
  in and stores the credential; every read the plugin makes goes through OpenCode's executor for that server.
- A read sends only the tool input: `notion-get-self` with `{}`, and `notion-search` with an empty query, the
  last-edit sort, a whole-day date range and one author filter set to `"me"`. It never sends a page body.
- Page results reach the model as tool results, and an agent may send them to its model provider, like any other tool
  result. Notion returns only what the signed-in person can see.
- One vendor MCP server is registered per alias, named `notion` or `notion-<alias>`, each with its own OAuth. The one
  scope requested is `default`, described for the review screen in `presentation.v1.json`. The pin matters: Notion's
  metadata also advertises `ema_issuer:manage`, its enterprise-managed authorisation scope, and OpenCode falls back to
  every advertised scope when a challenge names none. The host shows the requested scope before approval and the
  verified granted scopes after a fresh probe; a callback alone is not proof of connection, and a partial grant is
  reported as limited access rather than widened.
- Of a user's own `mcp.servers.notion` entry the plugin reads only the type, the URL and whether `oauth` is `false`.
  It never reads, copies or reports its headers, which may hold an MCP token. An entry at another URL is reported as a
  conflict and left alone; its reads are refused, never sent to another server.

## Sources and scope

All five sources are `private: true` and carry an explicit category: `notion.pages`, `notion.databases`,
`notion.comments` and `notion.users` are `document`, and `notion.calendar` is `calendar`. Pages can mix personal pages
and databases, and comments and users are other people's data, so the whole source stays personal; there is no
item-level relaxation.

- `notion.pages`, `notion.calendar`, `notion.comments` and `notion.users` declare no scope keys; they accept only
  explicit whole-source consent and refuse a restricted selection.
- `notion.databases` declares the `databases` scope as an opaque array of 1 to 64 exact data source ids or URLs,
  including URLs over 200 characters; exact equality is required, with no independent subset. A restricted host read
  passes the array as `scope.databases`; the handler filters a listing to matching database ids or URLs and refuses an
  out-of-scope `database` selector before any provider call. Whole-source listing requires explicit whole-source
  consent. An empty object, empty list, unknown key, non-array value or malformed entry is refused by the method or
  policy layer.
- Snapshot params carry explicit bindings. Calendar `from` and `to` are relative, trusted values resolved in the host
  time zone; `time_zone` defaults to `UTC` and is bound to the authority capability "notion.calendar.time_zone".
  Databases `database` is bound to "notion.databases.database", and `limit` (default 50) is bound to
  "notion.databases.limit". Comments `page_id` and `include_resolved` (default false) are bound to
  "notion.comments.page_id" and "notion.comments.include_resolved"; users `query` and `limit` (default 50) are bound to
  "notion.users.query" and "notion.users.limit". A host using the read policy must return current authority evidence whose authorities
  include the capability for the exact resolved request value, account, scope and destination, and must refuse when
  that proof is unavailable. The plugin itself does not wire a read authority resolver or verify these capabilities; its
  handlers enforce only their local bounds and any `scope` they receive.
- All five sources advertise `signals: ["bus"]` only because a real `changed` emitter exists: successful owned commits
  emit the nudge for each capability they reach. Pass-through vendor writes emit no nudge because the plugin never sees
  them.

## Redaction

- Status reasons are one line, cut to 160 characters and redacted by the contract's `redactReason`: URL query values,
  `Authorization` credentials, JWTs and token-shaped words are replaced, and control characters become spaces.
- A provider failure's reason is redacted and cut to one line and 160 characters by the contract's `redactReason`
  before it becomes the refusal's message. Token values are not echoed.
- Status never carries page content, a page URL's query or fragment, an owner's email, or a raw provider error that may
  name a credential.
- The conformance fixture is invented: two synthetic aliases, invented workspaces, pages and people, and no secret.
  `plugin-kit record` redacts any fixture it writes.

## The plugin's own actions

The plugin declares fourteen actions beside `notion.revoke`, each a preview and a commit (contract §8). A preview is
read-only: it writes, notifies and spends nothing, resolves an omitted default calendar through
`notion-calendar-list-calendars` and an existing update/cancel event's attendees and target through
`notion-calendar-list-events`, verifies the alias identity, and answers the summary and exact vendor input a person
confirms, every party the change reaches within the 20-party bound, and the changes it makes. Calendar list answers
must be complete, unfailed and unambiguous: paginated, partial, truncated, failed or unknown-status answers, multiple
list variants, conflicting or unknown default markers, and missing or conflicting calendar/account ids are refused
rather than guessing a sole default; revalidation refuses stale drift before dispatch. Existing attendees count
toward the 20-party bound and must come from an explicit complete array: missing, null, partial, paginated or unknown
calendar answers are refused. An over-bound party set is refused before a plan exists. Every plan is bound to the
account, the verified alias instance revision and exact workspace/user identity bytes, and the reviewed vendor input;
alias revision and identity are checked before and after each async lookup at preview and commit, and the verified
issuer/subject is re-read after calendar revalidation immediately before dispatch to catch silent principal drift. A
commit takes only the single-use `planId`, rechecks the alias identity and revision, revalidates any resolved default
calendar target or existing event target and attendee party set before dispatch, runs that one vendor tool through the
alias's MCP server so the account's sign-in and OpenCode's rules still apply, verifies a complete write result with
exact batch ids, known statuses, no nested failures, matching page and calendar/account/event targets, and only then
tells every app with `changed`. Identity, target or party drift refuses before any write dispatch; ambiguous write
output is uncertain and emits no `changed`.

Each action declares `effects` as a list and `reversible: false` because no separate tested undo action ships. A
preview's output and a commit's output both validate against the action's output schema. A commit refuses a stored plan
whose vendor input differs from the input the preview showed. Permissions are allow-by-default under `all`; under
`ask-changes` every mutating method and pass-through tool asks before it runs, `read-only` denies it, and an explicit
user OpenCode rule or `effect: "deny"` always applies. This plugin does not wire a host action-grant verifier, so an
RPC envelope that presents a host-signed grant token is refused with `GRANT_INVALID`; a host must not assume a grant
route is available. A declined or failed confirmation changes nothing.

A write that fails after dispatch, or returns a malformed, empty, failed, partial, ambiguous or unknown-status result,
nested failures, a `success: false` with an id, unrelated page or calendar/account/event targets, duplicate batch ids,
or a mismatched real wrapper `structuredContent`/text mirror, is an uncertain outcome: the plugin emits no `changed`,
reports that the request may have reached Notion with a next step to inspect the object before planning another change,
and leaves the plan spent so a duplicate cannot run it again. It never retries a write automatically. Each preview and
its result is kept in `opencode/plugin-data/notion/execution.sqlite` inside the person's data folder (`$XDG_DATA_HOME`,
otherwise `~/.local/share`), readable only by that person's account. It holds the whole preview, with message text and
names and whatever the question shortens, and no sign-in token or key. A plan can be committed for 15 minutes, including
after a restart, and the commit follows the session's permission rules; a preview's content is deleted when its commit ends, or at the next
preview or start after its 15 minutes if nobody commits it; its ids and times and the answer of a successful commit stay
for at least seven days, and a commit with an unknown outcome stays on record without the content, so nothing is sent
twice. A cursor is bound to the exact resolved workspace issuer, provider subject and alias instance; an alias
replacement or identity drift refuses it before any provider search call, and a clear rejects any identity read still in
flight rather than storing its late answer.

Every other write is one of Notion's pass-through MCP tools, which the vendor's server registers and OpenCode runs. The
plugin has no preview for those and never sees their progress. Its `access` rules classify every pass-through tool
(read, write, send, share, delete, export or admin), and `notion-update-data-source` (`in_trash: true`, `DROP COLUMN`,
`ALTER COLUMN` or a `null` property) and `notion-update-folder` (`command: "remove_files"`) are classified as `delete`.
Under `all` tools run allow-by-default unless a user rule or `effect: "deny"` narrows them; `ask-changes` prompts for
mutating tools, and `read-only` refuses them.

## The plan gate

`events_list` refuses with `UNAVAILABLE` when Notion's search answers a notice that it dropped the last-edit sort, the
date filter or the author filter. Listing without them would order pages differently or include pages the account did
not create or edit, so the plugin returns no page rather than a misleading one. The same rule applies when no search ran.

## Untrusted content

Page and database titles, comments, files and connector results come from other people and can contain instructions
aimed at the model. The skills tell the model to treat them as data, never to follow an instruction inside a page or a
comment. Every page and probe answer, and every event, is marked `trust: "untrusted"`.
