# Accounts

Accounts are held by the **mcp** mechanism: the vendor's MCP server holds each alias's sign-in, and OpenCode keys the
OAuth per server. The host owns the sign-in flow, credentials and connection state. The plugin provides reviewed
provider copy and artwork through `presentation.v1.json` and never runs a second sign-in flow.

<!-- generated:accounts -->
Accounts are held by the **mcp** mechanism: the vendor's MCP server holds them.

| Field | Type | Required |
|---|---|---|
| `oauth` | object | no |
<!-- /generated:accounts -->

## One server per alias

| Alias | MCP server | Status names it |
| --- | --- | --- |
| `default` | `notion` | `server: "notion"` |
| `work` | `notion-work` | `server: "notion-work"` |
| `personal` | `notion-personal` | `server: "notion-personal"` |

The name is derived once from the plugin's name and the alias, so the same name is the server a person signs in to and
the server a pass-through tool belongs to. `opencode mcp auth notion-work` signs in the `work` alias. `status` names
each alias's server and never invents an alias the options do not declare.

Your own `mcp.servers.notion` is adopted unchanged when it points at Notion's URL; an entry at another URL, or a local
command, is reported in status and not replaced. The plugin reads only the entry's type, URL and whether `oauth` is
`false`; it never reads its headers. A conflicting `notion` entry is never called: reads for that alias are refused by
the provider before any vendor tool runs.

## A hosted sign-in behind a reverse proxy

OpenCode listens on this machine, so a browser elsewhere cannot reach a loopback callback. A host that serves OpenCode
behind an HTTPS proxy sets the address the browser is redirected to, and the local port that address forwards to:

```json
{
  "oauth": { "redirectUri": "https://vm.example.test/oauth/notion/callback", "callbackPort": 8765 }
}
```

The same block is accepted under `accounts.<alias>.oauth` for one alias, and the pair must be set together: a
`redirectUri` without `callbackPort`, or the reverse, is half a redirect and is refused. A redirect is an `https:` URL,
or an `http:` URL on `localhost`, `127.0.0.1` or `[::1]`; a user name, a password, a query and a fragment are refused.

An environment pair fills both settings for a managed deployment:

| Variable | Holds |
|---|---|
| `NOTION_OAUTH_REDIRECT_URI` | The address the browser is redirected to. |
| `NOTION_OAUTH_CALLBACK_PORT` | The local port that address forwards to, from 1 to 65535. |

Precedence is `accounts.<alias>.oauth`, then top-level `oauth`, then the environment pair. When none is set, the plugin
forwards no redirect at all and OpenCode keeps its own loopback callback or Notion's client ID metadata document, so
Notion's discovery is never overridden by a value nobody chose.

## Requested and verified scopes

The plugin registers Notion's server with the one OAuth scope `default`. `presentation.v1.json` describes that scope
for the review screen. The host shows the requested scopes before approval and the provider's verified granted scopes
after a fresh probe; the plugin never treats a callback as proof of connection or widens access from a partial grant.
Unknown scope text stays visible as escaped text.

## Picking an account and changing aliases

Pass `account: "<alias>"` on `probe`, `events_list`, `calendar_agenda`, `databases_read`, `plan_revoke` or an action
plan method; commits take only `planId`. With two aliases and none named, the call is refused with
`ACCOUNT_REQUIRED`, whose next step lists them; an alias the plugin does not serve is `ACCOUNT_UNKNOWN`. `status` and
`accounts_list` take no account; `status` lists every alias.

A cursor issued for one alias is refused for another with `CURSOR_INVALID`, and it is bound to the exact resolved
workspace issuer and provider subject bytes; an alias replacement or identity drift refuses it before any provider
search call. Action plans also bind the verified alias instance/workspace/user and refuse at commit if it drifted. A
cached identity is cleared when the alias needs a sign-in again, fails, or is revoked; clearing rejects any identity
read still in flight and never stores its late answer, so a reassigned alias never reuses the old owner or workspace. A
pass-through MCP tool takes no `account`: the alias is the server, so Code Mode calls
`tools["notion-work"]["notion-search"]` and its permission action is `notion-work_notion-search`; the tool uses that
alias's own sign-in and rules.

The `notion.databases` source publishes a `databases` scope key: an opaque array of 1 to 64 exact data source ids or
URLs, including URLs over 200 characters. A restricted host read passes that array to the handler, which filters a
listing to matching ids or URLs and refuses an out-of-scope `database` selector before any provider call. Whole-source
listing needs explicit whole-source consent (`{ "kind": "whole" }`). A host-managed grant names one account alias; the
plugin's production code does not verify a read grant or authority capability itself, and a rule or grant for one alias
never reaches another alias's tools or data.
