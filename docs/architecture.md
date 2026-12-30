# Architecture

The plugin is a thin layer over Notion's official MCP server. OpenCode owns the MCP transport, OAuth, credentials,
permission asks and tool execution. The contract owns the manifest, accounts, access rules, doors, status and errors.
The plugin owns what only it knows: the per-alias server names, five sources with their bounded params and scope,
fourteen typed actions beside `revoke`, the provider reads and one status view.

## Layers

| Path | Role |
| --- | --- |
| `src/index.ts` | `Plugin.define({ id: "notion", setup })`: the host gate, account registration, the provider, one `register` call, the `/notion` command and the account watcher |
| `src/manifest.ts` | Reads `package.json` for the capabilities manifest and the version |
| `src/accounts.ts` | One MCP server per alias through `registerAccounts`; adopts the user's own `notion` entry at Notion's URL, or reports a conflict |
| `src/oauth.ts` | Validates and forwards an optional proxy OAuth redirect, its local callback port and the environment pair |
| `src/provider/server.ts` | The one Notion MCP URL, the pinned OAuth scope and the remote server config |
| `src/provider/notion.ts` | The provider client: alias → server → MCP tool, error mapping, `notion-get-self` identity and `notion-search` parsing |
| `src/provider/identity.ts` | The per-alias identity cache |
| `src/actions.ts` | The fourteen actions: one plan and one commit each, the one declaration `package.json` renders, preview and commit answer shapes, reviewed-input plan checks and write-uncertainty errors |
| `src/handlers/events.ts` | `events_list`: the search walk, last-edit ordering, the plan gate, gaps, the URL filter and the cursor |
| `src/handlers/calendar.ts` | `calendar_agenda`: one bounded window of the account's calendars as the contract's `agenda` |
| `src/handlers/databases.ts` | `databases_read`: the account's databases or one database's rows as the contract's `table`, with the `databases` scope enforced before provider calls |
| `src/handlers/comments.ts` | `comments_read`: one page's comments as the contract's `table`, with `page_id` and `include_resolved` params |
| `src/handlers/users.ts` | `users_read`: the workspace's members and bots as the contract's `table`, with `query` and `limit` params |
| `src/handlers/probe.ts` | `probe`: one identity read per alias, no content, answering the source it was asked about |
| `src/handlers/accounts-list.ts` | `accounts_list`: signed-in aliases with their owner and workspace identities |
| `src/handlers/revoke.ts` | `plan_revoke` and `revoke`: local sign-in revocation for one alias |
| `src/handlers/status.ts` | `status`: host, state, one entry per alias with its MCP server, and one next step |
| `src/skills.ts` | Reads and checks every `skills/*/SKILL.md` as YAML; setup calls it before anything registers, then `registerSkills` adds them through `ctx.skill.transform` |
| `src/status.ts` | The `/notion` command view, which renders the same status answer |
| `src/watch.ts` | The `account` bus watcher: an alias's MCP server status changed |

There is no TUI, no per-request hook and no copied contract code.

## The provider client

`createProvider({ tool, mcp, owned })` wraps OpenCode's own MCP boundary. It does not speak HTTP to Notion and
holds no credential. For one alias it derives the server name with `accountName("notion", alias)` and the tool id with
`toolAction(server, tool)` (`notion` for `default`, `notion-work` otherwise), then finds that entry in `ctx.tool.list()`
and calls its `execute` with the handler's call facts. The MCP tool's own permission action
(`notion-work_notion-search`) is what OpenCode checks, so the alias's sign-in and rules apply to every one of the 79
vendor methods as well as the plugin's own reads and commits.

The tool list is read once per handler call and shared by every search in that call. A missing tool is read against
`ctx.mcp.list()`: a sign-in that needs attention is `NEEDS_SIGN_IN`, and a server that is connecting, disabled, failed
or not registered is `UNAVAILABLE` with the next step. Notion's own read error is `RATE_LIMITED` (with
`retry_after_seconds` when it names one) or `UNAVAILABLE`; a write error is treated as an uncertain outcome whose next
step asks the person to inspect Notion before planning another change. A permission refusal is `PERMISSION_DENIED`.

A cursor is bound to the plugin, source, alias and exact resolved identity instance (workspace issuer and provider
subject); alias replacement, identity drift or an old cursor refuses with `CURSOR_INVALID`
before any provider search call. Clearing an alias retires its pending identity read and rejects resolution from before
the clear, so a late answer can never repopulate the cache.

The provider's `notion-search` reader reads a search answer: a notice that the plan dropped the sort, the date filter
or an author filter is the plan refusal; another shape, or results not ordered newest first, is `UNAVAILABLE`. A result
needs an id, a timestamp with a zone and a `page` or `database` type; a URL is kept only when it is https on one of the
source's `urlHosts`, without query or fragment.

## Reads, scope and previews

The manifest is contract wire version 2. All four snapshots declare `params` for the inputs they accept, with explicit
bindings and published defaults: the calendar's trusted relative `from` and `to` and its authority-bound `time_zone`
(default `UTC`); the databases' authority-bound `database` and `limit` (default 50); the comments' authority-bound
`page_id` and `include_resolved` (default false); and the users' authority-bound `query` and `limit` (default 50). The
databases source declares an opaque `databases` scope array of 1 to 64 exact data source ids or URLs, including longer
URLs; exact equality is required. When a host passes a restricted selection as `scope.databases`, the handler filters a
listing to matching database ids or URLs and refuses an out-of-scope `database` selector before any provider call.
Whole-source listing requires explicit whole-source consent. A source with no scope descriptor (pages, calendar,
comments and users) accepts only whole-source consent and refuses a restricted selection. All five sources are personal,
explicitly categorised and advertise `signals: ["bus"]`. The plugin production code does not verify a host read grant or authority capability; a host read
policy must verify the named capabilities for the exact resolved request value, account, scope and destination, and
refuse when proof is unavailable.

An owned action's preview validates its input, resolves an omitted calendar-create target from the read-only calendar
list and an existing update/cancel event's target and attendees from the read-only calendar events read, verifies and
binds the alias identity instance (revision, exact workspace issuer and provider subject), builds the exact vendor
call, and answers a public `output` containing the reviewed summary and exact vendor input, beside `changes`, every
affected party including existing attendees within the 20-party bound (over-bound is refused before a plan), `cost` and
`trust`. Calendar lists and event audiences must be explicit, complete and unambiguous: missing, null, partial,
paginated, truncated, failed, unknown-status, multi-variant, conflicting-id or ambiguous-default-marker answers are
refused rather than binding a guessed sole default; commit revalidation refuses stale default drift before dispatch. The stored plan is bound to that reviewed input and original identity instance: a commit refuses a plan
whose private vendor input, alias revision, workspace or user differs, revalidates a resolved default calendar target
or existing event target and attendee set before dispatch, and re-reads the verified issuer/subject after that
revalidation before dispatching to catch silent principal drift. The alias revision is checked before and after each
async lookup at preview and commit. A commit verifies the vendor's write result is complete, including exact batch ids,
known statuses, no nested failures, matching page and calendar/account/event targets and consistent real wrapper
structured/text output, before it emits `changed` for its capability (and the databases a page write reaches), and
answers a `trust: "untrusted"` wrapper. Malformed, empty, failed, partial, ambiguous, unknown-status,
duplicate/unrelated batch and inconsistent wrapper results are reported as explicit uncertain outcomes without
invalidation or automatic retry.

## What is cached

The only cache is the per-alias identity: the owner and workspace identifiers and labels from a `notion-get-self` read,
held in memory for the plugin instance. `probe`, `events_list` and action previews share it, concurrent readers of one
alias share one read, and a failed, cleared or superseded read is kept by nobody; clearing an alias rejects an in-flight
resolution instead of returning its stale identity. Action commits re-read the current identity before dispatch and
refuse on mismatch. The plugin also persists `{ owner, workspace }` owner metadata per alias under
`$XDG_STATE_HOME/notion/owners` (or `~/.local/state/notion/owners`, directory mode `0700`, files mode `0600`) so
`status` can display known owner details across restarts while connected. Persisted metadata never populates the
verified in-memory identity cache, so reads and writes still perform a live `notion-get-self` verification after a
restart. Transient `clear()` calls keep persisted metadata on disk across MCP reconnects; `needs_auth`,
`needs_sign_in`, explicit `forget()`, account removal, revoke and identity drift delete it. The cache holds no
credentials and no page content.

## OpenCode APIs used

| API | Use |
| --- | --- |
| `ctx.app.version` | `assertHost` targets `2.6.7`; another version starts and `status` reports it as untested, and only a missing host function refuses |
| `ctx.mcp.transform` | Reads the user's `notion` entry and lets `registerAccounts` set one server per alias |
| `ctx.mcp.list` | The provider's connection state, and status's per-alias state and server name |
| `ctx.tool.list` and an MCP tool's `execute` | Every own read and commit call, on the alias's own server |
| `ctx.agent.list` | The `/notion` view's unguarded-agent list; the status handler asks the call instead |
| `ctx.skill.transform` | Adds the `notion` and `notion-write` skills from `registerSkills` at setup |
| `ctx.command.transform` and `ctx.session.synthetic` | The `/notion` status view |
| `ctx.event.subscribe` | `mcp.status.changed` for the alias servers, which emits `account` |
| `ctx.permission.assert`, `ctx.agent.transform`, `ctx.tool.transform` and `ctx.rpc.register` | Reached only through the contract's `register`, never by the plugin |

## Setup order

1. `assertHost(ctx, manifest)` checks `ctx.app.version` against `2.6.7`. Another version is not refused: the plugin
   starts and `status` reports it as untested. Only a missing host function refuses, naming it. `allowUntestedHost` is
   accepted and has no effect.
2. `readSkills()` reads and checks every `skills/*/SKILL.md` before anything registers, so a bad file fails setup early
   with one `SCHEMA_VIOLATION`.
3. `registerNotionAccounts` reads the user's `notion` entry, then registers `notion-<alias>` for every alias it owns.
4. The provider, the identity cache, the handler table and the status reader are built.
5. `register(ctx, manifest, handlers)` adds the access rules, the namespace and one RPC id `notion`, and builds the
   bus writer from that registration; `registration.bus` and every `call.bus` are always present.
6. `registerSkills(ctx, skills)` adds the checked skills through `ctx.skill.transform`.
7. The account watcher subscribes. It reads the aliases this plugin owns, so an adopted or conflicting `notion` entry
   is never watched.
8. The `/notion` command is registered last. Its view derives the rules with `accessLevel`/`rulesFor` from the options
   and asks `unguardedAgents` for the agents; the status handler asks `call.unguardedAgents()` instead, so it keeps no
   state filled after `register` returns. Setup returns one cleanup that stops the watcher and disposes the three
   registrations, in that order.
