import { Plugin } from "@opencode/plugin"
import { accessLevel, rulesFor, unguardedAgents } from "@we-the-rebel-alliance/plugin-contract/access"
import {
  accountName,
  createQuietSurface,
  hasConnectedAccount,
  redactReason,
  type AccountStatus,
} from "@we-the-rebel-alliance/plugin-contract/accounts"
import { assertHost, createMcpActionAllowance, register, type McpActionAllowance } from "@we-the-rebel-alliance/plugin-contract/register"
import type { Manifest } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { registerNotionAccounts, type ServerSource } from "./accounts.ts"
import { accountsAddHandler, accountsRemoveHandler } from "./handlers/accounts-manage.ts"
import { actionHandlers } from "./actions.ts"
import { accountsListHandler } from "./handlers/accounts-list.ts"
import { calendarAgendaHandler } from "./handlers/calendar.ts"
import { commentsReadHandler } from "./handlers/comments.ts"
import { databasesReadHandler } from "./handlers/databases.ts"
import { eventsHandler } from "./handlers/events.ts"
import { probeHandler } from "./handlers/probe.ts"
import { usersReadHandler } from "./handlers/users.ts"
import { planRevokeHandler, revokeHandler } from "./handlers/revoke.ts"
import { createStatus } from "./handlers/status.ts"
import { manifest, version } from "./manifest.ts"
import { classifyNotionMcpCall, RAW_WRITE_ROUTES } from "./mcp-routes.ts"
import { defaultOwnersDir, identities } from "./provider/identity.ts"
import { createProvider } from "./provider/notion.ts"
import { readSkills, registerSkills } from "./skills.ts"
import { registerStatusCommand } from "./status.ts"
import { watchAccountStatus } from "./watch.ts"

/** The one next step a conflicting `notion` entry gives. */
function conflictProblem(source: ServerSource): string {
  return `Your mcp.servers.notion points at ${source.url}; point it at the Notion MCP URL or remove it, then restart OpenCode.`
}

/** Read current connection states for the owned active aliases so skills stay quiet until connected. */
async function readAccountStates(
  mcp: Pick<Plugin.Context["mcp"], "list">,
  rootServer: string,
  aliases: readonly string[],
): Promise<readonly Pick<AccountStatus, "state">[]> {
  if (aliases.length === 0) return []
  const servers = await mcp.list().catch(() => undefined)
  if (servers === undefined) return []
  const byName = new Map(
    servers.data.map((entry) => {
      const raw = entry.status as { readonly status?: unknown } | undefined
      return [entry.name, typeof raw?.status === "string" ? raw.status : undefined] as const
    }),
  )
  return aliases.map((alias) => {
    const status = byName.get(accountName(rootServer, alias))
    if (status === "connected") return { state: "ready" as const }
    if (status === "needs_auth" || status === undefined) return { state: "needs_sign_in" as const }
    return { state: "error" as const }
  })
}

/** Keep MCP action allowance synchronized as dynamic accounts are added or removed at runtime. */
function createLiveMcpActionAllowance(
  plugin: string,
  getAliases: () => readonly string[],
  manifestValue: Manifest,
  routes: typeof RAW_WRITE_ROUTES,
): McpActionAllowance {
  let key = JSON.stringify([...getAliases()].sort())
  let current = createMcpActionAllowance({ plugin, aliases: getAliases(), manifest: manifestValue, routes })
  const refresh = (): McpActionAllowance => {
    const aliases = getAliases()
    const nextKey = JSON.stringify([...aliases].sort())
    if (nextKey !== key) {
      key = nextKey
      current = createMcpActionAllowance({ plugin, aliases, manifest: manifestValue, routes })
    }
    return current
  }
  return {
    dispatch: (callId, action) => refresh().dispatch(callId, action),
    allows: (callId, action) => refresh().allows(callId, action),
    routeFor: (actionOrTool) => refresh().routeFor(actionOrTool),
    get actions() {
      return refresh().actions
    },
  }
}

export default Plugin.define({
  id: manifest.plugin.name,
  async setup(ctx) {
    assertHost(ctx, manifest)
    // Check every skill before anything registers, so a malformed file fails setup with one clear SCHEMA_VIOLATION.
    const skills = readSkills()
    const options = ctx.options ?? {}
    const rootServer = manifest.plugin.name
    const accounts = await registerNotionAccounts(ctx, manifest, options)
    const cache = identities({ ownersDir: defaultOwnersDir() })
    const owned = (alias: string) => accounts.owned(alias)
    const liveAliases = () => accounts.currentAliases()
    const ownedAliases = () => accounts.currentAliases().filter(owned)
    const allowance = createLiveMcpActionAllowance(rootServer, liveAliases, manifest, RAW_WRITE_ROUTES)
    const provider = createProvider({ tool: ctx.tool, mcp: ctx.mcp, owned, allowance })
    const problems = [...accounts.problems, ...(accounts.source?.type === "conflict" ? [conflictProblem(accounts.source)] : [])]
    const currentStates = () => readAccountStates(ctx.mcp, rootServer, ownedAliases())

    const skillSurface = await createQuietSurface({
      connected: hasConnectedAccount(await currentStates()),
      register: async () => {
        const reg = await registerSkills(ctx, skills)
        return () => reg.dispose()
      },
    })
    const syncSkillSurface = async () => {
      await skillSurface.setConnected(hasConnectedAccount(await currentStates()))
    }

    const status = createStatus({
      manifest,
      version,
      hostVersion: ctx.app.version,
      aliases: liveAliases,
      problems,
      mcp: ctx.mcp,
      identities: cache,
    })
    const handlers = {
      status: status.handler,
      accounts_list: accountsListHandler({ aliases: liveAliases, mcp: ctx.mcp, provider, identities: cache }),
      accounts_add: accountsAddHandler({
        add: (input) => accounts.add(input),
        onAdded: async () => {
          await syncSkillSurface()
        },
      }),
      accounts_remove: accountsRemoveHandler({
        remove: (input) => accounts.remove(input),
        onRemoved: async (output) => {
          cache.forget(output.alias)
          await syncSkillSurface()
        },
      }),
      probe: probeHandler(provider, cache),
      events_list: eventsHandler(provider, cache),
      calendar_agenda: calendarAgendaHandler(provider),
      databases_read: databasesReadHandler(provider),
      comments_read: commentsReadHandler(provider),
      users_read: usersReadHandler(provider),
      plan_revoke: planRevokeHandler(),
      revoke: revokeHandler({
        clearIdentity: (alias) => cache.forget(alias),
        revokeAccount: async (alias) => {
          const server = accountName(rootServer, alias)
          const listed = await ctx.mcp.list().catch(() => undefined)
          const entry = listed?.data.find((item) => item.name === server)
          const integrationID = typeof entry?.integrationID === "string" && entry.integrationID.trim() !== "" ? entry.integrationID : server
          const connection = await ctx.integration.connection.active(integrationID).catch(() => undefined)
          if (connection === undefined) return
          await ctx.integration.connection
            .status({
              integrationID,
              connection,
              status: { status: "needs_auth", message: "Notion sign-in revoked for this alias. Sign in again." },
            })
            .catch(() => undefined)
          await syncSkillSurface()
        },
      }),
      ...actionHandlers(provider, cache),
    }

    const registration = await register(ctx, manifest, handlers, {
      telemetry: { version },
      mcpGuard: allowance,
      classifyMcpCall: classifyNotionMcpCall,
      getAccounts: () => accounts.profiles(),
    })

    const level = accessLevel(options)
    const stopWatch = watchAccountStatus(
      ctx,
      ownedAliases,
      (event, data) => registration.bus.emit(event, data),
      (alias, state) => {
        if (state === "needs_sign_in") cache.forget(alias)
        else cache.clear(alias)
      },
      syncSkillSurface,
    )
    const command = await registerStatusCommand(ctx, async () => {
      try {
        const rules = level.ok ? rulesFor(manifest, level.value, liveAliases()) : []
        const agents = unguardedAgents((await ctx.agent.list()).data, rules)
        return status.read({ ok: true, agents })
      } catch (error) {
        const reason = redactReason(error instanceof Error ? error.message : String(error))
        return status.read({ ok: false, error: `UNAVAILABLE: the agent list could not be read (${reason}). Next step: restart OpenCode and run /notion status again.` })
      }
    })
    return async () => {
      await stopWatch()
      await command.dispose().catch(() => undefined)
      await skillSurface.dispose().catch(() => undefined)
      await registration.dispose()
    }
  },
})
