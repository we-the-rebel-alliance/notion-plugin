# Configuration

The options and their defaults, generated from `capabilities.options`.

<!-- generated:configuration -->
| Option | Type | Default | Description |
|---|---|---|---|
| `access` | `all` \| `ask-changes` \| `read-only` | `"all"` | How much the plugin's methods may do. |
| `accounts` | object | none | One profile per account alias; the vendor's MCP server holds each alias's sign-in. |
| `oauth` | object | none | OAuth client options (redirectUri, optional clientId, optional legacy callbackPort; client_secret is refused). When set, redirectUri and clientId are forwarded to OpenCode. Leave it out to use OpenCode's own loopback callback; NOTION_OAUTH_REDIRECT_URI and NOTION_OAUTH_CALLBACK_PORT fill absent values. |
| `allowUntestedHost` | boolean | `false` | Accepted and has no effect. The plugin starts on other OpenCode versions, and status reports them as untested. |
<!-- /generated:configuration -->

## Examples

One account, the default:

```json
{ "access": "ask-changes" }
```

Two aliases, each empty because the vendor's MCP server holds the sign-in:

```json
{ "accounts": { "work": {}, "personal": {} } }
```

An alias map only names the accounts; it never holds a token. Sign each alias in via `/mcps` (choosing `notion` or
`notion-<alias>`) or `opencode mcp auth notion-work`, and the vendor's server keeps the credential.

The plugin targets OpenCode `2.6.7`. Another version is not refused: the plugin starts and `status` reports it as
untested. Only a missing host function refuses, naming it. `allowUntestedHost` is accepted and has no effect.

## Snapshot params and scope

All four snapshots publish bounded read-time inputs, bindings and defaults in the manifest. In a host-authorised read the
host policy resolves relative values and checks the binding before the handler runs; direct tool calls receive the
resolved values and the handlers enforce the local limits below. A host using the read policy must supply current
authority evidence and check the named capability for the exact resolved value, selected account, scope and
destination; when that proof is unavailable the read refuses rather than widening. The plugin itself does not verify a
host read grant or capability.

- `notion.calendar`: `from` and `to` are relative parameters with a trusted binding. Absolute values must be an ISO
  date-time with an offset and whole seconds, at most 64 characters. The published `from` default is `now`, and the
  handler ends the window seven days after it starts when `to` is omitted. `time_zone` is an IANA time zone with the
  published default `UTC` and the authority capability "notion.calendar.time_zone". The source has no scope key, so
  only explicit whole-source consent (`{ "kind": "whole" }`) reads it; a restricted selection is refused.
- `notion.databases`: `database` is a data source URL or id of at most 2048 characters with the authority capability
  "notion.databases.database"; `limit` is an integer from 1 to 100 with published default 50 and the authority
  capability "notion.databases.limit". The `databases` scope key is an opaque array of 1 to 64 exact data source ids or
  URLs, including URLs longer than 200 characters; exact equality is required, with no independent subset. A restricted
  grant filters a listing to matching database ids and URLs and refuses an out-of-scope `database` selector before any
  provider call; an empty, malformed or unknown scope is refused. Whole-source listing uses explicit whole-source
  consent, `{ "kind": "whole" }`; omitting a request selection inherits the grant and never turns a restricted grant
  into a whole read.
- `notion.comments`: `page_id` is the page id or URL of at most 2048 characters with the authority capability
  "notion.comments.page_id"; `include_resolved` is a boolean with published default `false` and the authority capability
  "notion.comments.include_resolved". The source has no scope key and accepts only whole-source consent.
- `notion.users`: `query` is optional text of at most 200 characters with the authority capability "notion.users.query";
  `limit` is an integer from 1 to 100 with published default 50 and the authority capability "notion.users.limit". The
  source has no scope key and accepts only whole-source consent.
- `notion.pages`: an events feed with no scope keys; it accepts only whole-source consent and refuses a restricted
  selection.

The `databases_read` method accepts `scope.databases` as a non-empty array. Leaving `scope` out of an ordinary tool call
addresses the alias's signed-in account without a host read grant; that is an ordinary tool call governed by the access
rules, not a host-authorised read.
