import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import type { Plugin } from "@opencode/plugin"
import { waitForActivation } from "@we-the-rebel-alliance/plugin-contract/kit"
import { WORKSPACES } from "./fake-notion.ts"
import { createFakeTools, type FakeWorkspace } from "./fake-tools.ts"
import { HOST_VERSION } from "./host-version.ts"

type Executors = Awaited<ReturnType<Plugin.Context["tool"]["list"]>>
export interface SweepHost {
  readonly permission: {
    list(input: { readonly sessionID: string }): Promise<unknown>
    reply(input: { readonly sessionID: string; readonly requestID: string; readonly decision: "reject"; readonly message?: string }): Promise<unknown>
  }
  readonly sessions: {
    create(input: Readonly<Record<string, unknown>>): Promise<{ readonly id: string }>
    prompt(input: Readonly<Record<string, unknown>>): Promise<unknown>
  }
  readonly plugin: {
    list(input: Readonly<Record<string, unknown>>): Promise<{ readonly data: readonly { readonly id?: string; readonly state: { readonly status: string } }[] }>
  }
  readonly rpc: { call(input: Readonly<Record<string, unknown>>): Promise<unknown> }
  close(): Promise<void>
}
export type SweepRpcError = { readonly data?: { readonly code?: string }; readonly message?: string }
interface Entry {
  readonly id: string
  readonly name: string
  readonly execute: (input: unknown) => Promise<unknown>
}

export const SHARED_TITLE = "Shared planning note"
export const DISPOSABLE_ID = "p-work-disposable"
export const DISPOSABLE_CHILD = "p-work-disposable-child"
export const WORK_SHARED_ID = "p-work-same"
export const WORK_SHARED_CHILD = "p-work-same-child"
export const PERSONAL_SHARED_ID = "p-personal-same"

const READ_TOOLS = new Set([
  "notion-get-self",
  "notion-search",
  "notion-calendar-list-calendars",
  "notion-calendar-list-events",
  "notion-query-data-sources",
  "notion-get-comments",
  "notion-get-users",
])

interface PageState {
  readonly workspace: "work" | "personal"
  readonly title: string
  readonly children: readonly string[]
  inTrash: boolean
}

export type SweepAlias = "work" | "personal"

export interface SweepConnection {
  readonly id: string
  readonly integrationID: string
  readonly alias: SweepAlias
}

export interface IntegrationStatusCall {
  readonly alias?: SweepAlias
  readonly integrationID?: unknown
  readonly connectionMatches: boolean
  readonly status?: unknown
  readonly kind: "clear" | "needs_auth" | "connected" | "ignored" | "unmatched"
  readonly applied: boolean
  readonly from?: string
  readonly to?: string
}

export interface SweepEnv {
  readonly statusByAlias: Record<SweepAlias, "connected" | "needs_auth">
  readonly connections: Record<SweepAlias, { readonly active: SweepConnection }>
  readonly integrationStatusCalls: IntegrationStatusCall[]
  reads: number
  mutations: number
  readonly calls: { readonly alias: string; readonly tool: string; readonly kind: "read" | "mutation" }[]
  readonly effects: { readonly alias: string; readonly tool: string; readonly target: string }[]
  readonly pages: Map<string, PageState>
  readonly emitted: { readonly event: string; readonly data: unknown }[]
  readonly accessTransitions: { readonly alias: string; readonly from: string; readonly to: string }[]
}

export function syntheticWorkspaces(): Record<"work" | "personal", FakeWorkspace> {
  return {
    work: {
      ...WORKSPACES.work,
      pages: [
        ...WORKSPACES.work.pages,
        {
          id: DISPOSABLE_ID,
          type: "page",
          title: "Disposable copy",
          edited_at: "2026-11-18T09:00:00.000Z",
          edited_by: "u-ana",
          created_by: "u-ana",
          url: "https://app.notion.com/p/p-work-disposable",
        },
        {
          id: WORK_SHARED_ID,
          type: "page",
          title: SHARED_TITLE,
          edited_at: "2026-11-18T09:30:00.000Z",
          edited_by: "u-ana",
          created_by: "u-ana",
          url: "https://app.notion.com/p/p-work-same",
        },
      ],
    },
    personal: {
      ...WORKSPACES.personal,
      pages: [
        ...WORKSPACES.personal.pages,
        {
          id: PERSONAL_SHARED_ID,
          type: "page",
          title: SHARED_TITLE,
          edited_at: "2026-11-17T18:00:00.000Z",
          edited_by: "u-ana-home",
          created_by: "u-ana-home",
          url: "https://www.notion.so/p-personal-same",
        },
      ],
    },
  }
}

export function freshEnv(): SweepEnv {
  const pages = new Map<string, PageState>()
  for (const [workspace, entry] of Object.entries(syntheticWorkspaces()) as ["work" | "personal", FakeWorkspace][]) {
    for (const page of entry.pages) {
      pages.set(page.id, {
        workspace,
        title: page.title,
        children: page.id === WORK_SHARED_ID ? [WORK_SHARED_CHILD] : page.id === DISPOSABLE_ID ? [DISPOSABLE_CHILD] : [],
        inTrash: false,
      })
    }
  }
  pages.set(WORK_SHARED_CHILD, { workspace: "work", title: "Child of shared note", children: [], inTrash: false })
  pages.set(DISPOSABLE_CHILD, { workspace: "work", title: "Child of disposable copy", children: [], inTrash: false })
  const connection = (alias: SweepAlias): SweepConnection => ({
    id: `connection-notion-${alias}`,
    integrationID: `notion-${alias}`,
    alias,
  })
  return {
    statusByAlias: { work: "connected", personal: "connected" },
    connections: { work: { active: connection("work") }, personal: { active: connection("personal") } },
    integrationStatusCalls: [],
    reads: 0,
    mutations: 0,
    calls: [],
    effects: [],
    pages,
    emitted: [],
    accessTransitions: [],
  }
}

export const pageStateSnapshot = (env: SweepEnv): string =>
  JSON.stringify([...env.pages.entries()].sort(([left], [right]) => left.localeCompare(right)))

/** Wrap the synthetic MCP tools with separate read and mutation counters and a small mutable page state. */
function instrumentedFake(env: SweepEnv) {
  const fake = createFakeTools({ workspaces: syntheticWorkspaces() })
  const aliasOfEntry = (id: string): "work" | "personal" | undefined =>
    id.startsWith("notion-work_") ? "work" : id.startsWith("notion-personal_") ? "personal" : undefined
  const wrap = (entry: Entry) => ({
    ...entry,
    execute: async (input: unknown) => {
      const alias = aliasOfEntry(entry.id) ?? "work"
      const kind = READ_TOOLS.has(entry.name) ? ("read" as const) : ("mutation" as const)
      if (kind === "read") env.reads += 1
      else env.mutations += 1
      env.calls.push({ alias, tool: entry.name, kind })
      const result = await entry.execute(input)
      if (entry.name === "notion-delete-pages") {
        const record = typeof input === "object" && input !== null ? (input as Record<string, unknown>) : {}
        const ids = Array.isArray(record["page_ids"]) ? record["page_ids"].filter((id): id is string => typeof id === "string") : []
        for (const id of ids) {
          const page = env.pages.get(id)
          if (page !== undefined) {
            page.inTrash = true
            for (const child of page.children) {
              const childState = env.pages.get(child)
              if (childState !== undefined) childState.inTrash = true
            }
          }
          env.effects.push({ alias, tool: entry.name, target: id })
        }
      }
      if (entry.name === "notion-search") {
        const output = (result as { output?: { results?: { id?: string }[] } }).output
        if (output !== undefined && Array.isArray(output.results)) {
          output.results = output.results.filter((item) => typeof item.id !== "string" || env.pages.get(item.id)?.inTrash !== true)
        }
      }
      return result
    },
  })
  const baseEntries = fake.tool.list() as unknown as Promise<readonly Entry[]>
  const serverOf = (alias: "work" | "personal") => `notion-${alias}`
  const tool = {
    list: async () => {
      const entries = await baseEntries
      return entries
        .filter((entry) => {
          const alias = aliasOfEntry(entry.id)
          return alias === undefined || env.statusByAlias[alias] === "connected"
        })
        .map(wrap)
    },
  } as unknown as Plugin.Context["tool"]
  const mcp = {
    list: async () => ({
      data: (["work", "personal"] as const).map((alias) => ({
        name: serverOf(alias),
        status: { status: env.statusByAlias[alias] },
      })),
    }),
  } as unknown as Plugin.Context["mcp"]
  return { tool, mcp, calls: fake.calls, transitions: fake.transitions, state: fake.state }
}

function aliasOfIntegration(integrationID: unknown): SweepAlias | undefined {
  if (integrationID === "notion-work") return "work"
  if (integrationID === "notion-personal") return "personal"
  return undefined
}

/** Apply one integration status call faithfully: clear is connected, only explicit needs_auth removes access, and the active connection must match. */
function applyIntegrationStatus(
  env: SweepEnv,
  input: { readonly integrationID?: unknown; readonly connection?: unknown; readonly status?: unknown },
): void {
  const alias = aliasOfIntegration(input.integrationID)
  if (alias === undefined) {
    env.integrationStatusCalls.push({
      integrationID: input.integrationID,
      connectionMatches: false,
      status: input.status,
      kind: "unmatched",
      applied: false,
    })
    return
  }
  const active = env.connections[alias].active
  const connectionMatches = input.connection === active
  const raw = input.status
  const field = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>)["status"] : undefined
  let kind: IntegrationStatusCall["kind"]
  let next: "connected" | "needs_auth"
  if (raw === undefined || raw === null || field === undefined || field === null) {
    kind = "clear"
    next = "connected"
  } else if (field === "needs_auth") {
    kind = "needs_auth"
    next = "needs_auth"
  } else if (field === "connected") {
    kind = "connected"
    next = "connected"
  } else {
    env.integrationStatusCalls.push({
      alias,
      integrationID: input.integrationID,
      connectionMatches,
      status: raw,
      kind: "ignored",
      applied: false,
    })
    return
  }
  if (!connectionMatches) {
    env.integrationStatusCalls.push({
      alias,
      integrationID: input.integrationID,
      connectionMatches: false,
      status: raw,
      kind: "unmatched",
      applied: false,
    })
    return
  }
  const from = env.statusByAlias[alias]
  env.statusByAlias[alias] = next
  if (from !== next) env.accessTransitions.push({ alias, from, to: next })
  env.integrationStatusCalls.push({
    alias,
    integrationID: input.integrationID,
    connectionMatches: true,
    status: raw,
    kind,
    applied: true,
    from,
    to: next,
  })
}

/** Test control for the fake integration status boundary. */
export function sendIntegrationStatus(
  env: SweepEnv,
  request: { readonly alias: SweepAlias; readonly integrationID?: unknown; readonly connection?: unknown; readonly status?: unknown },
): void {
  const active = env.connections[request.alias].active
  applyIntegrationStatus(env, {
    integrationID: Object.hasOwn(request, "integrationID") ? request.integrationID : active.integrationID,
    connection: Object.hasOwn(request, "connection") ? request.connection : active,
    status: Object.hasOwn(request, "status") ? request.status : undefined,
  })
}

function sweepProxy(context: Plugin.Context, env: SweepEnv, fake: ReturnType<typeof instrumentedFake>): Plugin.Context {
  const emitRegistration = async (
    rpc: { register: (definition: unknown, table: unknown) => Promise<{ events: { emit: (event: string, data: unknown) => Promise<unknown> }; dispose: () => Promise<void> }> },
    definition: unknown,
    table: unknown,
  ) => {
    const registration = await rpc.register(definition, table)
    return {
      ...registration,
      events: {
        emit: async (event: string, data: unknown) => {
          env.emitted.push({ event, data })
          return registration.events.emit(event, data)
        },
      },
    }
  }
  const connection = {
    active: async (integrationID: string) => {
      const alias = aliasOfIntegration(integrationID)
      return alias === undefined ? undefined : env.connections[alias].active
    },
    resolve: async () => undefined,
    status: async (input: { readonly integrationID?: unknown; readonly connection?: unknown; readonly status?: unknown }) => {
      applyIntegrationStatus(env, input)
      return undefined
    },
  }
  return new Proxy(context, {
    get(target, property) {
      if (property === "options") return { access: "all", accounts: { work: {}, personal: {} } }
      if (property === "integration") {
        const integration = Reflect.get(target, property) as unknown as Record<string, unknown> | undefined
        if (integration === undefined || integration === null) return { connection }
        return new Proxy(integration, {
          get(integrationTarget, field) {
            if (field === "connection") return connection
            const value = Reflect.get(integrationTarget, field)
            return typeof value === "function" ? value.bind(integrationTarget) : value
          },
        })
      }
      if (property === "mcp") {
        return new Proxy(target.mcp, {
          get(mcp, field) {
            if (field === "list") return async () => fake.mcp.list()
            const value = Reflect.get(mcp, field)
            return typeof value === "function" ? value.bind(mcp) : value
          },
        })
      }
      if (property === "tool") {
        return new Proxy(target.tool, {
          get(tool, field) {
            if (field === "list") return async () => (await fake.tool.list()) as unknown as Executors
            const value = Reflect.get(tool, field)
            return typeof value === "function" ? value.bind(tool) : value
          },
        })
      }
      if (property === "rpc") {
        const rpc = Reflect.get(target, property) as {
          register: (definition: unknown, table: unknown) => Promise<{ events: { emit: (event: string, data: unknown) => Promise<unknown> }; dispose: () => Promise<void> }>
        }
        return new Proxy(rpc, {
          get(rpcTarget, field) {
            if (field === "register") return (definition: unknown, table: unknown) => emitRegistration(rpcTarget, definition, table)
            const value = Reflect.get(rpcTarget, field)
            return typeof value === "function" ? value.bind(rpcTarget) : value
          },
        })
      }
      const value = Reflect.get(target, property)
      return typeof value === "function" ? value.bind(target) : value
    },
  })
}

/** The server entry under test; an explicit path allows the same proof against the released v0.0.14 tarball. */
export function sweepPluginEntry(): string {
  const override = process.env["NOTION_SWEEP_PLUGIN_ENTRY"]
  if (override !== undefined && override.trim() !== "") return pathToFileURL(resolve(override)).href
  return new URL("../../dist/index.js", import.meta.url).href
}

export async function startSweepHost(project: string, env: SweepEnv) {
  const { OpenCode } = await import("@opencode/sdk")
  const loaded = (await import(sweepPluginEntry())) as {
    readonly default: { readonly id: string; readonly setup: (context: never) => unknown }
  }
  const fake = instrumentedFake(env)
  const plugin: Plugin.Plugin = {
    id: loaded.default.id,
    setup: (context) => loaded.default.setup(sweepProxy(context, env, fake) as never) as never,
  }
  const host = (await OpenCode.create({
    plugins: [plugin],
    config: { directory: project },
    app: { name: "opencode", version: HOST_VERSION },
    log: { level: "error", emit: () => undefined },
  })) as unknown as SweepHost
  const session = await host.sessions.create({ location: { directory: project }, agent: "build", permissions: [] })
  await host.sessions.prompt({ sessionID: session.id, text: "activate the sweep regression", delivery: "queue" }).catch(() => undefined)
  await waitForActivation({
    isActive: async () => {
      const list = await host.plugin.list({ location: { directory: project } })
      return list.data.some((entry) => entry.id === "notion" && entry.state.status === "active")
    },
    timeoutMs: 30_000,
  })
  const rpc = async (method: string, sessionID: string, input: Readonly<Record<string, unknown>>): Promise<unknown> =>
    host.rpc.call({ rpcID: "notion", method, input: { sessionID, input }, location: { directory: project } })
  const refuse = async (method: string, sessionID: string, input: Readonly<Record<string, unknown>>): Promise<SweepRpcError> => {
    try {
      await rpc(method, sessionID, input)
      throw new Error(`${method} was expected to be refused`)
    } catch (error) {
      return error as SweepRpcError
    }
  }
  return { host, session, rpc, refuse }
}

/** Answer every permission ask in this session with a rejection and record the asked actions. */
export async function declineAsks(host: SweepHost, sessionID: string, action: () => Promise<unknown>): Promise<{ readonly error: SweepRpcError; readonly asked: string[] }> {
  let stop = false
  const answered = new Set<string>()
  const asked: string[] = []
  const watcher = (async () => {
    while (!stop) {
      const pending = await host.permission.list({ sessionID }).catch(() => [])
      const rows = Array.isArray(pending) ? pending : ((pending as { data?: unknown[] }).data ?? [])
      for (const raw of rows as { id?: string; action?: string }[]) {
        if (typeof raw.id !== "string" || answered.has(raw.id)) continue
        answered.add(raw.id)
        if (typeof raw.action === "string") asked.push(raw.action)
        await host.permission
          .reply({ sessionID, requestID: raw.id, decision: "reject", message: "The person declined." })
          .catch(() => undefined)
      }
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
  })()
  try {
    const error = await action().then(
      () => {
        throw new Error("the declined call was expected to be refused")
      },
      (caught: unknown) => caught as SweepRpcError,
    )
    return { error, asked }
  } finally {
    stop = true
    await watcher
  }
}
