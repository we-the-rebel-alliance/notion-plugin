# Contract

What this repository is for, where its concerns end, and how a release reaches a host. The README states the same in
five lines.

- **For:** people and teams who work in Notion from an OpenCode agent.
- **Not for:** a shared memory across sessions and services; a separate shared recall service owns that.
- **Publishes:** GitHub releases tagged `v<version>` with the packed tarball, its conformance report and `SHA256SUMS`.
  `v0.0.14` targets OpenCode 2.6.7.
- **Consumes:** `plugin-contract` `v0.8.3`, OpenCode's plugin API `2.6.7` and Notion's MCP server.
- **Run by:** the OpenCode hosts that install it, our own host and a person's OpenCode; `deploy` does not run it.

## For

People and teams who work in Notion from an OpenCode agent. The plugin registers one Notion MCP server per account
alias: `notion` for `default`, `notion-<alias>` for every other alias. Each has its own sign-in, so an agent can reach
two workspaces at once without one alias's credential reaching the other's tools.

The plugin adds these to Notion's own 79 tools:

- `events_list`, the pages and databases an account created or edited, by last edit, with a cursor and no page content.
  It reads the personal `notion.pages` events source, which declares category `document` and its real bus signal.
- `calendar_agenda`, one bounded window of the account's Notion calendars as an agenda of at most fifty events, with
  trusted relative `from` and `to` params and an authority-bound `time_zone` param (default `UTC`). It reads the
  personal `notion.calendar` snapshot with explicit whole-source consent only.
- `databases_read`, the account's databases, or one database's rows as a table, with `database` and `limit` params bound
  to host capabilities and an opaque `databases` scope array of exact data source ids or URLs (including longer URLs).
  It reads the personal `notion.databases` snapshot; whole-source listing requires explicit whole-source consent.
- `comments_read`, one page's comments as a table, with authority-bound `page_id` and `include_resolved` params. It
  reads the personal `notion.comments` snapshot with explicit whole-source consent only.
- `users_read`, the workspace's members and bots as a table, with authority-bound `query` and `limit` params. It reads
  the personal `notion.users` snapshot with explicit whole-source consent only.
- Fourteen typed actions beside `notion.revoke`, each a preview and a commit that calls one vendor tool: a comment, a
  page create, update, delete, move, duplicate and restore, a meeting note, a database create and update, a view
  create, and a calendar create, update and cancel. Each declares a nonempty `effects` list, `reversible: false`
  because no separate tested undo action ships, titles on every form field, an effect-free preview showing the
  reviewed vendor input, and a `trust: "untrusted"` commit wrapper.
- `probe`, the signed-in owner and workspace for one alias.
- `accounts_list`, the connected aliases; `plan_revoke` and `revoke`, local sign-in state for one alias.
- `status` and the `/notion` command, every alias with its MCP server, its state and one next step.
- Two skills, `notion` and `notion-write`, that say which tool to reach for and how to change a page.

Permissions are allow-by-default under `all`; `ask-changes` asks before every mutating call, `read-only` denies
mutating calls, and an explicit user OpenCode rule or `effect: "deny"` always applies.

## Not for

A shared memory across sessions, or one memory over several services, belongs to a separate shared recall service.
Notion's own memory tools are the vendor's and are passed through unchanged; they are not this plugin's memory.

This repository is not a Notion client of its own either. Notion's MCP server owns the tools, the OAuth scope and the
sign-in; OpenCode owns the MCP transport, permission asks and tool execution. The plugin makes no HTTP request to Notion
and holds no credential.

## Publishes

A release is a GitHub release on an annotated tag `v<version>` on a green commit of `master`. Nothing is published to
npm; a consumer pins the tag.

| Artefact | What it holds | Schema or API version |
|---|---|---|
| `we-the-rebel-alliance-notion-plugin-<version>.tgz` | The packed repository: the committed `dist/index.js` server entry, `skills/`, `assets/`, `presentation.v1.json`, `README.md`, `LICENSE` and `NOTICE`. | Capability manifest wire version 2; exact supported OpenCode `2.6.7` with `tested` empty; presentation v1 |
| `conformance.json` | The `plugin-kit check --json` report: `ok` and every finding from the conformance kit and the repository checks. | The `plugin-kit` report from `plugin-contract` `v0.8.3` |
| `SHA256SUMS` | The SHA-256 digest of the tarball and `conformance.json`. | SHA-256 |

The `0.0.14` release installs from the `v0.0.14` tag.

## Consumes

| Source | What it takes | Pin |
|---|---|---|
| `@we-the-rebel-alliance/plugin-contract` | The manifest schema, accounts and registration, access rules, events and cursor model, read/act, bus, outputs and errors, and the `plugin-kit` conformance and release checks. The runtime modules are bundled into `dist/index.js`; the kit stays a development dependency. | `#v0.8.3` in `package.json`; commit `cccf84a31421717b335bde9f7d06bf86e5a863ec` in `package-lock.json` |
| OpenCode | The public plugin API `@opencode/plugin`, `@opencode/client` and `@opencode/sdk`. The host supplies `@opencode/plugin` at run time, so it is not bundled. | `2.6.7` in `devDependencies`; exact supported host `2.6.7`, `tested` empty pending stock binary qualification |
| Notion's MCP server | `notion-get-self` and `notion-search` reads, and every pass-through Notion tool, through OpenCode's executor. | `https://mcp.notion.com/mcp`, OAuth scope `default` described in `presentation.v1.json`; the vendor serves it, so no version is pinned |

The plugin has no runtime dependency and no credential store.

## Run by

The OpenCode hosts that install it: a person's OpenCode, and the host we run for our own agents. `deploy` does not run
it, because there is no service, daemon or container to deploy. The host supplies OpenCode `2.6.7` and the plugin's
sign-in through Notion's MCP server.
