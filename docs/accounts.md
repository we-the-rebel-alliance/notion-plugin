# Accounts

Accounts are held by the **mcp** mechanism: the vendor's MCP server holds each alias's sign-in, and OpenCode keys the
OAuth per server.

<!-- generated:accounts -->
Accounts are held by the **mcp** mechanism: the vendor's MCP server holds them.

| Field | Type | Required |
|---|---|---|
| `oauth` | object | no |
<!-- /generated:accounts -->

## One server per alias

| Alias | MCP server |
| --- | --- |
| `default` | `notion` |
| `work` | `notion-work` |
| `personal` | `notion-personal` |

The name is derived once from the plugin's name and the alias, so the same name is the server a person signs in to and
the server a pass-through tool belongs to. `opencode mcp auth notion-work` signs in the `work` alias.

Your own `mcp.servers.notion` is adopted unchanged when it points at Notion's URL; an entry at another URL, or a local
command, is reported in status and not replaced. The plugin reads only the entry's type, URL and whether `oauth` is
`false`; it never reads its headers.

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

## Picking an account

Pass `account: "<alias>"` on `probe` or `events_list`. With two aliases and none named, the call is refused with
`ACCOUNT_REQUIRED`, whose next step lists them; an alias the plugin does not serve is `ACCOUNT_UNKNOWN`. `status` takes
no account and lists every alias.

A cursor issued for one alias is refused for another with `CURSOR_INVALID`. A pass-through MCP tool takes no `account`:
the alias is the server (`notion-work_notion-search`), so the tool is reached through that alias's own sign-in and rules.
