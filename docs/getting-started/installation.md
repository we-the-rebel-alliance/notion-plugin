# Installation

## Requirements

- OpenCode `2.6.7` is the supported target (`tested` is empty pending binary qualification). Another OpenCode version is
  not refused: the plugin starts and `status` reports it as untested. Only a missing host function refuses, naming it.
  `allowUntestedHost` is accepted and has no effect.
- A Notion account with access to the pages you ask about.
- A Notion workspace on the Business or Enterprise plan to read the page-edit feed: only those plans sort a search by
  last edit and filter it by creator or editor.

## Install

`v0.0.0-beta.7` is a beta release for OpenCode 2.6.7. Install it with:

```sh
opencode plugin add github:we-the-rebel-alliance/notion-plugin#v0.0.0-beta.7
```

Start a new OpenCode session after the install. In `opencode.json`, the same entry is:

```json
{
  "plugins": ["github:we-the-rebel-alliance/notion-plugin#v0.0.0-beta.7"]
}
```

Set options with the object form:

```json
{
  "plugins": [
    {
      "package": "github:we-the-rebel-alliance/notion-plugin#v0.0.0-beta.7",
      "options": { "access": "ask-changes", "accounts": { "work": {}, "personal": {} } }
    }
  ]
}
```

## Sign in

With no `accounts` option there is one account, `default`, and its MCP server is `notion`. Open `/mcps`, choose
`notion` and sign in, or open the link it shows. In a terminal, `opencode mcp auth notion` opens it directly; run it from the
project folder where the plugin is installed.

With several aliases, each alias has its own server and its own sign-in: `notion-work` for `work`, `notion-personal`
for `personal`. Sign each one in once via `/mcps` (choosing `notion-work` or `notion-personal`) or `opencode mcp auth notion-work`. The host owns the sign-in flow
and connection state; the plugin supplies reviewed copy and artwork through `presentation.v1.json`.

The plugin registers Notion's server with the one OAuth scope `default`, whose description is in
`presentation.v1.json`. It never asks for an API key or an integration token. The review screen shows the requested
scope; after approval a fresh probe reports the verified granted scopes and a missing scope is limited access.

If your own `mcp.servers.notion` points at Notion's URL, the plugin adopts it unchanged, including a token in its
headers. An entry at another URL, or a local command, is reported in status and is not replaced; that alias's reads are
refused rather than sent to another server.

## First check

Open `/mcps`, choose `notion` (or `notion-<alias>`) and sign in, then ask the agent to call the plugin's `status` tool. It reports the installed
version, host `2.6.7` with empty `tested`, the servers, one entry per alias and one next step. `probe` confirms one alias
and reports the signed-in owner and workspace, and takes no page content.

## Next

[Quick start](quickstart.md) reads a page and a page of edits.
