# Contract

What this repository is for, where its concerns end, and how a release reaches a host. The README states the same in
five lines.

- **For:** people and teams who work in Notion from an OpenCode agent.
- **Not for:** a shared memory across sessions and services; the recall service in `memory`, through `memory-plugin`,
  owns that.
- **Publishes:** GitHub releases tagged `v<version>`, currently `v0.0.12`, with the packed tarball, its conformance
  report and `SHA256SUMS`.
- **Consumes:** `plugin-contract` `v0.0.0-beta` at its pinned commit, OpenCode's plugin API `2.6.4` and Notion's MCP
  server.
- **Run by:** the OpenCode hosts that install it, our own host and a person's OpenCode; `deploy` does not run it.

## For

People and teams who work in Notion from an OpenCode agent. The plugin registers one Notion MCP server per account
alias: `notion` for `default`, `notion-<alias>` for every other alias. Each has its own sign-in, so an agent can reach
two workspaces at once without one alias's credential reaching the other's tools.

The plugin adds these to Notion's own tools:

- `events_list`, the pages and databases an account created or edited, by last edit, with a cursor and no page content.
  It reads the `notion.pages` events source.
- `calendar_agenda`, one window of the account's Notion calendars as an agenda of at most fifty events. It reads the
  `notion.calendar` snapshot.
- `databases_read`, the account's databases, or one database's rows as a table. It reads the `notion.databases` snapshot.
- Eight typed actions beside `notion.revoke`, each a preview and a commit that calls one vendor tool: a comment, a page
  create, update and delete, a meeting note, and a calendar create, update and cancel. Each names the effect it really
  has, so a person sees whether it notifies someone, stays local or cannot be undone.
- `probe`, the signed-in owner and workspace for one alias.
- `status` and the `/notion` command, every alias, its state and one next step.
- Two skills, `notion` and `notion-write`, that say which tool to reach for and how to change a page.

The `access` option keeps reads and changes apart: reads run at every level, changes ask or are off.

## Not for

A shared memory across sessions, or one memory over several services. The shared recall service in `memory`, installed
through `memory-plugin`, owns that. Notion's own memory tools are the vendor's and are passed through unchanged; they
are not this plugin's memory.

This repository is not a Notion client of its own either. Notion's MCP server owns the tools, the OAuth scope and the
sign-in; OpenCode owns the MCP transport, permission asks and tool execution. The plugin makes no HTTP request to Notion
and holds no credential.

## Publishes

A release is a GitHub release on a tag `v<version>`, currently `v0.0.12`. Nothing is published to npm; a consumer pins
the tag.

| Artefact | What it holds | Schema or API version |
|---|---|---|
| `we-the-rebel-alliance-notion-plugin-<version>.tgz` | The packed repository: the committed `dist/index.js` server entry, `skills/`, `assets/`, `README.md`, `LICENSE` and `NOTICE`. | Capability manifest wire version 1; tested OpenCode range `>=2.5.1 <2.7.0` |
| `conformance.json` | The `plugin-kit check --json` report: `ok` and every finding from the conformance kit and the repository checks. | The `plugin-kit` report from `plugin-contract` `v0.0.0-beta` |
| `SHA256SUMS` | The SHA-256 digest of the tarball and `conformance.json`. | SHA-256 |

Install a release with:

```sh
opencode plugin add github:we-the-rebel-alliance/notion-plugin#v0.0.12
```

A Git install does not update by itself: remove the tag you installed and add the next one.

## Consumes

| Source | What it takes | Pin |
|---|---|---|
| `@we-the-rebel-alliance/plugin-contract` | The manifest schema, accounts and registration, access rules, events and cursor model, bus, outputs and errors, and the `plugin-kit` conformance and release checks. The runtime modules are bundled into `dist/index.js`; the kit stays a development dependency. | `#v0.0.0-beta` in `package.json`; commit `06404083bb6a9f201e05c95410afefcbee0ca570` in `package-lock.json` |
| OpenCode | The public plugin API `@opencode/plugin`, `@opencode/client` and `@opencode/sdk`. The host supplies `@opencode/plugin` at run time, so it is not bundled. | `2.6.4` in `devDependencies`; host range `>=2.5.1 <2.7.0`, tested on `2.6.4` |
| Notion's MCP server | `notion-get-self` and `notion-search` reads, and every pass-through Notion tool, through OpenCode's executor. | `https://mcp.notion.com/mcp`, OAuth scope `default`; the vendor serves it, so no version is pinned |

The plugin has no runtime dependency and no credential store.

## Run by

The OpenCode hosts that install it: a person's OpenCode, and the host we run for our own agents. `deploy` does not run
it, because there is no service, daemon or container to deploy. The host supplies OpenCode `>=2.5.1 <2.7.0` and the
plugin's sign-in through Notion's MCP server.
