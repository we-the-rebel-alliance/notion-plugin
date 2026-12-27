import { Plugin } from "@opencode/plugin"
import { accessLevel, rulesFor, unguardedAgents } from "@we-the-rebel-alliance/plugin-contract/access"
import { accountName, redactReason } from "@we-the-rebel-alliance/plugin-contract/accounts"
import { assertHost, createMcpActionAllowance, register } from "@we-the-rebel-alliance/plugin-contract/register"
import { registerNotionAccounts, type ServerSource } from "./accounts.ts"
import { actionHandlers } from "./actions.ts"
import { accountsListHandler } from "./handlers/accounts-list.ts"
import { calendarAgendaHandler } from "./handlers/calendar.ts"
import { databasesReadHandler } from "./handlers/databases.ts"
import { eventsHandler } from "./handlers/events.ts"
import { probeHandler } from "./handlers/probe.ts"
import { planRevokeHandler, revokeHandler } from "./handlers/revoke.ts"
import { createStatus } from "./handlers/status.ts"
import { manifest, version } from "./manifest.ts"
import { classifyNotionMcpCall, RAW_WRITE_ROUTES } from "./mcp-routes.ts"
import { identities } from "./provider/identity.ts"
import { createProvider } from "./provider/notion.ts"
import { readSkills, registerSkills } from "./skills.ts"
import { registerStatusCommand } from "./status.ts"
import { watchAccountStatus } from "./watch.ts"

/** The one next step a conflicting `notion` entry gives. */
function conflictProblem(source: ServerSource): string {
  return `Your mcp.servers.notion points at ${source.url}; point it at the Notion MCP URL or remove it, then restart OpenCode.`
}

export default Plugin.define({
  id: manifest.plugin.name,
  async setup(ctx) {
    assertHost(ctx, manifest)
    // Check every skill before anything registers, so a malformed file fails setup with one clear SCHEMA_VIOLATION.
    const skills = readSkills()
    const options = ctx.options ?? {}
    const accounts = await registerNotionAccounts(ctx, manifest, options)
    const cache = identities()
    const owned = (alias: string) => !(alias === "default" && accounts.source?.type === "conflict")
    const allowance = createMcpActionAllowance({ plugin: manifest.plugin.name, aliases: accounts.aliases, manifest, routes: RAW_WRITE_ROUTES })
    const provider = createProvider({ tool: ctx.tool, mcp: ctx.mcp, owned, allowance })
    const problems = [...accounts.problems, ...(accounts.source?.type === "conflict" ? [conflictProblem(accounts.source)] : [])]
    const status = createStatus({
      manifest,
      version,
      hostVersion: ctx.app.version,
      aliases: accounts.aliases,
      problems,
      mcp: ctx.mcp,
      identities: cache,
    })
    const handlers = {
      status: status.handler,
      accounts_list: accountsListHandler({ aliases: accounts.aliases, mcp: ctx.mcp, provider, identities: cache }),
      probe: probeHandler(provider, cache),
      events_list: eventsHandler(provider, cache),
      calendar_agenda: calendarAgendaHandler(provider),
      databases_read: databasesReadHandler(provider),
      plan_revoke: planRevokeHandler(),
      revoke: revokeHandler({
        clearIdentity: (alias) => cache.clear(alias),
        revokeAccount: async (alias) => {
          const server = accountName("notion", alias)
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
        },
      }),
      ...actionHandlers(provider, cache),
    }
    const registration = await register(ctx, manifest, handlers, { telemetry: { version }, mcpGuard: allowance, classifyMcpCall: classifyNotionMcpCall })
    const skillsRegistration = await registerSkills(ctx, skills)
    const level = accessLevel(options)
    const rules = level.ok ? rulesFor(manifest, level.value, accounts.aliases) : []
    const watched = accounts.aliases.filter(owned)
    const stopWatch = watchAccountStatus(ctx, watched, (event, data) => registration.bus.emit(event, data), (alias) => cache.clear(alias))
    const command = await registerStatusCommand(ctx, async () => {
      try {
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
      await skillsRegistration.dispose().catch(() => undefined)
      await registration.dispose()
    }
  },
})
