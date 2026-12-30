import { generateKeyPairSync } from "node:crypto"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { AgentLike, PermissionRule } from "@we-the-rebel-alliance/plugin-contract/access"
import type { ActHost } from "@we-the-rebel-alliance/plugin-contract/act"
import type { GrantWiring } from "@we-the-rebel-alliance/plugin-contract/register"
import { register, type RegisterContext, type Registration } from "@we-the-rebel-alliance/plugin-contract/register"
import { actionHandlers } from "../../src/actions.ts"
import { accountsAddHandler, accountsRemoveHandler } from "../../src/handlers/accounts-manage.ts"
import { accountsListHandler } from "../../src/handlers/accounts-list.ts"
import { calendarAgendaHandler } from "../../src/handlers/calendar.ts"
import { commentsReadHandler } from "../../src/handlers/comments.ts"
import { databasesReadHandler } from "../../src/handlers/databases.ts"
import { eventsHandler } from "../../src/handlers/events.ts"
import { probeHandler } from "../../src/handlers/probe.ts"
import { usersReadHandler } from "../../src/handlers/users.ts"
import { planRevokeHandler, revokeHandler } from "../../src/handlers/revoke.ts"
import { createStatus } from "../../src/handlers/status.ts"
import { manifest, PACKAGE, version } from "../../src/manifest.ts"
import { identities } from "../../src/provider/identity.ts"
import { createProvider } from "../../src/provider/notion.ts"
import { methodCall } from "./call.ts"
import { NOW, WORKSPACES } from "./fake-notion.ts"
import { createFakeTools, type FakeWorkspace } from "./fake-tools.ts"
import { HOST_VERSION } from "./host-version.ts"

interface HarnessOptions {
  readonly access?: "all" | "ask-changes" | "read-only"
  readonly workspaces?: Readonly<Record<string, FakeWorkspace>>
  readonly aliases?: readonly string[]
  readonly grant?: boolean
  readonly now?: number
}

interface PermissionCall {
  readonly action: string
  readonly resources: readonly string[]
  readonly sessionID: string
  readonly metadata?: unknown
  readonly save?: readonly string[]
}

export interface RegisteredHarness {
  readonly registration: Registration
  readonly host: ActHost
  readonly handlers: Record<string, { run: (input: unknown, call: unknown) => Promise<unknown> }>
  readonly fake: ReturnType<typeof createFakeTools>
  readonly rpcHandlers: Record<string, (input: unknown, context: unknown) => Promise<unknown>>
  readonly emitted: { readonly event: string; readonly data: unknown }[]
  readonly permissionCalls: PermissionCall[]
  readonly sessions: { readonly rules: readonly PermissionRule[]; closed: boolean; title: string }[]
  readonly agents: AgentLike[]
  readonly grant: {
    readonly privateKey: string
    readonly publicKey: string
    readonly kid: string
    readonly audience: string
    readonly used: Set<string>
  }
  /** Make the next permission asks refuse or allow. */
  setPermission(decision: "allow" | "decline"): void
  /** Call one registered RPC method directly as the OpenCode door does. */
  callRpc(method: string, input: unknown, extra?: Readonly<Record<string, unknown>>): Promise<unknown>
  close(): Promise<void>
}

/** Register the real plugin handlers over a synthetic MCP boundary, with no host server and no network. */
export async function createRegistered(options: HarnessOptions = {}): Promise<RegisteredHarness> {
  const workspaces = options.workspaces ?? WORKSPACES
  const fake = createFakeTools({ workspaces })
  const provider = createProvider({ tool: fake.tool, mcp: fake.mcp, owned: () => true })
  const cache = identities()
  const aliases = options.aliases ?? Object.keys(workspaces)
  const status = createStatus({
    manifest,
    version,
    hostVersion: HOST_VERSION,
    aliases,
    problems: [],
    mcp: fake.mcp,
    identities: cache,
  })
  const handlers = {
    status: status.handler,
    accounts_list: accountsListHandler({ aliases, mcp: fake.mcp, provider, identities: cache }),
    accounts_add: accountsAddHandler({
      add: async () => ({ ok: false, code: "UNSUPPORTED", what: "dynamic accounts are not configured in this harness", next: "Configure accounts in options.accounts." }),
    }),
    accounts_remove: accountsRemoveHandler({
      remove: async () => ({ ok: false, code: "UNSUPPORTED", what: "dynamic accounts are not configured in this harness", next: "Configure accounts in options.accounts." }),
    }),
    probe: probeHandler(provider, cache),
    events_list: eventsHandler(provider, cache),
    calendar_agenda: calendarAgendaHandler(provider),
    databases_read: databasesReadHandler(provider),
    comments_read: commentsReadHandler(provider),
    users_read: usersReadHandler(provider),
    plan_revoke: planRevokeHandler(),
    revoke: revokeHandler({
      clearIdentity: (alias) => cache.clear(alias),
      revokeAccount: async () => undefined,
    }),
    ...actionHandlers(provider, cache, () => NOW),
  }
  const agents: AgentLike[] = [{ id: "build", permissions: [] as PermissionRule[] }]
  const permissionCalls: PermissionCall[] = []
  const emitted: { readonly event: string; readonly data: unknown }[] = []
  const sessions: { readonly rules: readonly PermissionRule[]; closed: boolean; title: string }[] = []
  let decision: "allow" | "decline" = "allow"
  let rpcHandlers: Record<string, (input: unknown, context: unknown) => Promise<unknown>> = {}
  let session = 0
  const ctx: RegisterContext = {
    options: { access: options.access ?? "all", accounts: Object.fromEntries(aliases.map((alias) => [alias, {}])) },
    agent: {
      list: async () => ({ data: agents }),
      get: async ({ agentID }: { agentID: string }) => ({ data: { permissions: agents.find((agent) => agent.id === agentID)?.permissions ?? [] } }),
      transform: async (
        callback: (editor: {
          list: () => readonly AgentLike[]
          update: (id: string, update: (agent: { permissions: PermissionRule[] }) => void) => void
        }) => void,
      ) => {
        callback({
          list: () => agents,
          update: (id, update) => {
            const found = agents.find((agent) => agent.id === id)
            if (found !== undefined) update(found as unknown as { permissions: PermissionRule[] })
          },
        })
        return { dispose: async () => undefined }
      },
    },
    session: {
      get: async () => ({ agent: "build", permissions: agents.find((agent) => agent.id === "build")?.permissions ?? [] }),
    },
    permission: {
      assert: async (input: unknown) => {
        permissionCalls.push(input as PermissionCall)
        if (decision === "decline") throw new Error("the person declined the ask")
      },
      hook: async () => ({ dispose: async () => undefined }),
    },
    tool: {
      transform: async (callback: (editor: { namespace: () => void; add: () => void; list: () => readonly never[]; update: () => undefined }) => void) => {
        callback({ namespace: () => undefined, add: () => undefined, list: () => [], update: () => undefined })
        return { dispose: async () => undefined }
      },
    },
    rpc: {
      register: async (_definition: unknown, table: Record<string, (input: unknown, context: unknown) => Promise<unknown>>) => {
        rpcHandlers = table
        return {
          events: { emit: async (event: string, data: unknown) => void emitted.push({ event, data }) },
          dispose: async () => undefined,
        }
      },
    },
  } as unknown as RegisterContext

  const { privateKey, publicKey } = generateKeyPairSync("ed25519")
  const grant = {
    privateKey: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    publicKey: publicKey.export({ type: "spki", format: "pem" }).toString(),
    kid: "host_2026_12",
    audience: PACKAGE,
    used: new Set<string>(),
  }
  const journalDir = mkdtempSync(join(tmpdir(), "notion-reg-journal-"))
  const wiring: {
    telemetry: { version: string }
    execution: { path: string }
    grant?: GrantWiring
  } = { telemetry: { version }, execution: { path: join(journalDir, "execution.sqlite") } }
  if (options.grant === true) {
    wiring.grant = {
      keys: { keys: { [grant.kid]: grant.publicKey } },
      audience: grant.audience,
      store: {
        consume: async (claims) => {
          if (grant.used.has(claims.jti)) return false
          grant.used.add(claims.jti)
          return true
        },
      },
      ...(options.now === undefined ? {} : { now: () => options.now! }),
    }
  }
  const registration = await register(ctx, manifest, handlers as never, wiring)

  const callRpc = async (method: string, input: unknown, extra: Readonly<Record<string, unknown>> = {}): Promise<unknown> => {
    const handler = rpcHandlers[method]
    if (handler === undefined) throw new Error(`no rpc handler ${method}`)
    return handler(
      { sessionID: "ses_test", input, ...extra },
      {
        signal: new AbortController().signal,
        error: (_type: string, message: string, data: { code: string; next: string }) => {
          throw Object.assign(new Error(message), { data, code: data.code, next: data.next })
        },
      },
    )
  }
  const host: ActHost = {
    openSession: async ({ rules, title }) => {
      const record = { rules, closed: false, title }
      sessions.push(record)
      return {
        sessionID: `ses_act_${session++}`,
        close: async () => {
          record.closed = true
        },
      }
    },
    status: async () => ({ name: manifest.plugin.name, accounts: aliases.map((alias) => ({ alias })) }),
    call: async (request) => {
      const extra: Record<string, unknown> = {}
      if (request.grant !== undefined) extra["grant"] = request.grant
      if (request.consumer !== undefined) extra["consumer"] = request.consumer
      const answer = await callRpc(request.method, request.input, extra)
      return answer
    },
  }
  return {
    registration,
    host,
    handlers: handlers as never,
    fake,
    get rpcHandlers() {
      return rpcHandlers
    },
    emitted,
    permissionCalls,
    sessions,
    agents,
    grant,
    setPermission(next) {
      decision = next
    },
    callRpc,
    close: async () => {
      await registration.dispose()
      rmSync(journalDir, { recursive: true, force: true })
    },
  }
}

export { methodCall }
