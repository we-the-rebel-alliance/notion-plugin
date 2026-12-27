import type { Plugin } from "@opencode/plugin"
import { accountName } from "@we-the-rebel-alliance/plugin-contract/accounts"
import { TRUST } from "@we-the-rebel-alliance/plugin-contract/events"
import type { JsonSchema } from "@we-the-rebel-alliance/plugin-contract/manifest"
import type { MethodCall, MethodHandler } from "@we-the-rebel-alliance/plugin-contract/register"
import type { Identities } from "../provider/identity.ts"
import type { NotionReader } from "../provider/notion.ts"

const EMPTY = { type: "object", properties: {}, additionalProperties: false } as const satisfies JsonSchema

const ACCOUNTS_LIST_OUTPUT = {
  type: "object",
  properties: {
    accounts: {
      type: "array",
      items: {
        type: "object",
        properties: {
          account: { type: "string", minLength: 1 },
          userId: { type: "string", minLength: 1 },
          name: { type: "string", minLength: 1 },
          workspaceId: { type: "string", minLength: 1 },
          workspace: { type: "string", minLength: 1 },
          active: { type: "boolean" },
        },
        required: ["account", "userId", "name", "active"],
        additionalProperties: false,
      },
    },
    trust: { type: "string", enum: [TRUST] },
  },
  required: ["accounts", "trust"],
  additionalProperties: false,
} as const satisfies JsonSchema

/** List every connected Notion account alias with its user and workspace identity, omitting signed-out aliases. */
export function accountsListHandler(deps: {
  readonly aliases: readonly string[] | (() => readonly string[])
  readonly mcp: Pick<Plugin.Context["mcp"], "list">
  readonly provider: { reader: (alias: string, call: MethodCall) => NotionReader }
  readonly identities: Identities
}): MethodHandler {
  return {
    description: "List every signed-in Notion account alias (no account input) with user id, name, workspace and active state, omitting signed-out aliases. Not for reading Notion content.",
    input: EMPTY,
    output: ACCOUNTS_LIST_OUTPUT,
    async run(_input, call) {
      const aliases = typeof deps.aliases === "function" ? deps.aliases() : deps.aliases
      const servers = (await deps.mcp.list().catch(() => ({ data: [] }))).data
      const byName = new Map(servers.map((server) => [server.name, server] as const))
      const accounts: Array<Record<string, unknown>> = []
      for (const alias of aliases) {
        const server = byName.get(accountName("notion", alias))
        const serverState = server === undefined ? undefined : (server.status as { status?: unknown } | undefined)?.status
        if (server !== undefined && typeof serverState === "string" && serverState !== "connected") continue
        try {
          const identity = await deps.identities.resolve(alias, () => deps.provider.reader(alias, call).identity())
          accounts.push({
            account: alias,
            userId: identity.owner.id.replace(/^notion:/, ""),
            name: identity.owner.label,
            ...(identity.workspace === undefined ? {} : { workspaceId: identity.workspace.id, workspace: identity.workspace.label }),
            active: true,
          })
        } catch {
          // Signed-out or unreachable aliases stay omitted; status reports them.
        }
      }
      return { accounts, trust: TRUST }
    },
  }
}
