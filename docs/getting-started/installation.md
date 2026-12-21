# Installation

## Requirements

- OpenCode `>=2.5.1 <2.7.0`, tested on 2.6.4. Outside that range the plugin does not start unless `allowUntestedHost`
  is set.
- A Notion account with access to the pages you ask about.
- A Notion workspace on the Business or Enterprise plan to read the page-edit feed: only those plans sort a search by
  last edit and filter it by creator or editor.

## Install a release

Install from a release tag:

```sh
opencode plugin add github:we-the-rebel-alliance/notion-plugin#v0.0.12
```

The current release is `v0.0.12`; a later release pins its own tag. Start a new OpenCode session after the install.

In `opencode.json`, the same entry is:

```json
{
  "plugins": ["github:we-the-rebel-alliance/notion-plugin#v0.0.12"]
}
```

Set options with the object form:

```json
{
  "plugins": [
    {
      "package": "github:we-the-rebel-alliance/notion-plugin#v0.0.12",
      "options": { "access": "ask-changes", "accounts": { "work": {}, "personal": {} } }
    }
  ]
}
```

## Sign in

With no `accounts` option there is one account, `default`, and its MCP server is `notion`. Run `/connect`, choose
**Notion**, and open the link it shows. In a terminal, `opencode mcp auth notion` opens it directly; run it from the
project folder where the plugin is installed.

With several aliases, each alias has its own server and its own sign-in: `notion-work` for `work`, `notion-personal`
for `personal`. Sign each one in once with `/connect` or `opencode mcp auth notion-work`.

The plugin registers Notion's server with the one OAuth scope `default`. It never asks for an API key or an integration
token.

If your own `mcp.servers.notion` points at Notion's URL, the plugin adopts it unchanged, including a token in its
headers. An entry at another URL, or a local command, is reported in status and is not replaced; that alias's reads are
refused rather than sent to another server.

## First check

Run `/connect`, choose **Notion**, then ask the agent to call the plugin's `status` tool. It reports the version, the
OpenCode host, one entry per alias and one next step. `probe` confirms one alias and reports the signed-in owner and
workspace, and takes no page content.

## Next

[Quick start](quickstart.md) reads a page and a page of edits.
