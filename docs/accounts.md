# Accounts

Accounts are held by the **mcp** mechanism: the vendor's MCP server holds each alias's sign-in, and OpenCode keys the
OAuth per server. The host owns the sign-in flow, credentials and connection state. The plugin provides reviewed
provider copy and artwork through `presentation.v1.json` and never runs a second sign-in flow.

<!-- generated:accounts -->
Accounts are held by the **mcp** mechanism: the vendor's MCP server holds them.

The profile has no fields.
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

## OAuth client options

When `options.oauth` is configured, the validated value is passed to `openCodeOAuthConfig(checked.value)` so both
`redirect_uri` and (when supplied) `client_id` are forwarded to OpenCode. Leave `clientId` out to keep dynamic client
registration; `client_secret` is always refused. Anyone who previously signed in through a dynamically registered client
must sign in again once when `clientId` is set.

```json
{
  "oauth": {
    "redirectUri": "https://app.example.test/connected",
    "clientId": "https://app.example.test/oauth/client.json"
  }
}
```

For existing OpenCode configurations, `callbackPort` under top-level `options.oauth`, loopback `http:` redirect URIs,
and the `NOTION_OAUTH_REDIRECT_URI` / `NOTION_OAUTH_CALLBACK_PORT` environment variables remain supported without
forwarding `callbackPort` to `openCodeOAuthConfig`. When no redirect is configured, OpenCode uses its own loopback
callback and Notion's discovery metadata.

## Runtime accounts

In addition to static aliases declared in `options.accounts`, runtime accounts can be added and removed without
restarting the plugin through the `accounts_add` and `accounts_remove` admin methods on the primary `notion` RPC
registration (`accounts: "none"`, `class: "admin"`).
Added accounts accept no profile fields: omit `profile` or pass `{}`. Stored dynamic accounts that contain profile
fields are not deleted; they are skipped and reported in `status` problems until repaired.
Dynamic records are stored under `accounts.dynamic.v1` in plugin storage, merged after static aliases, and reloaded
through the host MCP registry. Removing one dynamic account leaves sibling accounts active; static aliases are refused
with `ACCOUNT_STATIC`. Skills remain unregistered while no owned account is connected and are disposed if all accounts
disconnect.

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
