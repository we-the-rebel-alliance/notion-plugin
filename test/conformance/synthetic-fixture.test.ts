import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import type { Plugin } from "@opencode/plugin"
import { isTrustedSyntheticFixture, syntheticProviderFixture } from "@we-the-rebel-alliance/plugin-contract/conformance"
import { describe, expect, test } from "vitest"
import { createFixture } from "./synthetic-fixture.ts"

const root = join(import.meta.dirname, "..", "..")
const dist = join(root, "dist", "index.js")
const manifest = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as {
  readonly capabilities: {
    readonly methods: Readonly<Record<string, { readonly class: string; readonly commits?: string }>>
    readonly actions: readonly { readonly id: string; readonly preview: string; readonly commit: string }[]
  }
}
const ALIASES = ["work", "personal"] as const
type Alias = (typeof ALIASES)[number]
const SERVER: Record<Alias, string> = { work: "notion-work", personal: "notion-personal" }
const CREDENTIALS = { work: "synthetic-notion-work", personal: "synthetic-notion-personal" }
interface Spec {
  readonly plugin: string
  readonly accounts: readonly { readonly alias: string; readonly profile?: Record<string, unknown>; readonly credential?: string }[]
  readonly options?: Record<string, unknown>
  readonly mcpStatus?: Record<string, unknown>
  readonly state: Record<string, unknown>
  readonly inputs: Record<string, Record<string, unknown>>
  readonly expectedEffects: Record<string, Record<string, unknown>>
  readonly mcp: {
    readonly tools: readonly { readonly name: string; readonly mutating?: boolean; readonly arguments?: Record<string, unknown> }[]
    readonly call: (call: unknown, context: unknown) => unknown | Promise<unknown>
  }
}

interface Host {
  readonly sessions: {
    create(input: Record<string, unknown>): Promise<{ readonly id: string }>
    prompt(input: Record<string, unknown>): Promise<unknown>
  }
  readonly permission: {
    list(input: { readonly sessionID: string }): Promise<unknown>
    reply(input: { readonly sessionID: string; readonly requestID: string; readonly decision: "once" | "always" | "reject"; readonly message?: string }): Promise<unknown>
  }
  readonly plugin: {
    list(input: Record<string, unknown>): Promise<{ readonly data: readonly { readonly id?: string; readonly state?: { readonly status?: string; readonly error?: string } }[] }>
  }
  readonly rpc: { call(input: Record<string, unknown>): Promise<unknown> }
  close(): Promise<void>
}
interface RpcErrorLike {
  readonly data?: { readonly code?: string; readonly next?: string }
  readonly message?: string
}
interface Attempt {
  readonly kind: "mcp" | "integration"
  readonly alias: string
  readonly tool?: string
  readonly method?: string
  readonly arguments?: unknown
}
interface Effect {
  readonly operation: string
  readonly account: string
  readonly target: string
  readonly detail?: unknown
}

interface Runtime {
  readonly spec: Spec
  readonly initial: Record<string, unknown>
  state: Record<string, unknown>
  effects: Effect[]
  integrationEffects: Effect[]
  attempts: Attempt[]
  arm: string | undefined
  activeMethod: string | undefined
  readonly permissionDecisions: { action: string; resources: string[]; probe: string; decision: "approve" | "deny" }[]
  readonly changed: { event: string; data: unknown }[]
  readonly registeredServers: Map<string, unknown>
  readonly integrations: Map<string, { status: string }>
}

const plain = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T

function deepEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false
    return left.every((entry, index) => deepEqual(entry, right[index]))
  }
  if (plain(left) && plain(right)) {
    const leftKeys = Object.keys(left)
    const rightKeys = Object.keys(right)
    if (leftKeys.length !== rightKeys.length) return false
    return leftKeys.every((key) => Object.hasOwn(right, key) && deepEqual(left[key], right[key]))
  }
  return false
}

function stateAt(rootValue: unknown, path: readonly string[]): { present: boolean; value: unknown } {
  let current = rootValue
  for (const key of path) {
    if (!plain(current) || !Object.hasOwn(current, key)) return { present: false, value: undefined }
    current = current[key]
  }
  return { present: true, value: current }
}

function matchesIdentity(entity: unknown, identity: Record<string, unknown>): boolean {
  return plain(entity) && Object.entries(identity).every(([key, expected]) => Object.hasOwn(entity, key) && deepEqual(entity[key], expected))
}

function applyExpectedTransition(base: Record<string, unknown>, expected: Record<string, unknown>): Record<string, unknown> {
  const next = clone(base)
  const state = expected["state"] as Record<string, unknown>
  const path = state["path"] as string[]
  const identity = state["identity"] as Record<string, unknown> | undefined
  const hasBefore = Object.hasOwn(state, "before")
  const hasAfter = Object.hasOwn(state, "after")
  if (identity === undefined) {
    let holder: Record<string, unknown> = next
    for (const key of path.slice(0, -1)) {
      if (!plain(holder[key])) holder[key] = {}
      holder = holder[key] as Record<string, unknown>
    }
    const last = path[path.length - 1]!
    if (hasBefore) expect(holder[last]).toEqual(state["before"])
    if (hasAfter) holder[last] = clone(state["after"])
    else delete holder[last]
    return next
  }
  const location = stateAt(next, path)
  if (!location.present || !Array.isArray(location.value)) throw new Error(`expected transition path ${JSON.stringify(path)} is not an array`)
  const list = location.value as unknown[]
  const index = list.findIndex((entry) => matchesIdentity(entry, identity))
  if (hasBefore) {
    expect(index, JSON.stringify(identity)).toBeGreaterThanOrEqual(0)
    expect(list[index]).toEqual(state["before"])
  } else {
    expect(index, JSON.stringify(identity)).toBe(-1)
  }
  if (hasAfter) {
    if (index >= 0) list[index] = clone(state["after"])
    else list.push(clone(state["after"]))
  } else if (index >= 0) {
    list.splice(index, 1)
  }
  return next
}

function runtimeFixture(): { fixture: unknown; spec: Spec; runtime: Runtime } {
  let captured: Spec | undefined
  const fixture = createFixture((candidate) => {
    captured = candidate as unknown as Spec
    return syntheticProviderFixture(candidate as never)
  })
  expect(isTrustedSyntheticFixture(fixture)).toBe(true)
  expect(captured).toBeDefined()
  const spec = captured!
  expect(spec.plugin).toBe("notion")
  expect(fixture).toMatchObject({
    kind: "synthetic-provider-fixture",
    plugin: "notion",
    accounts: spec.accounts,
    state: spec.state,
    inputs: spec.inputs,
    expectedEffects: spec.expectedEffects,
  })
  const registeredServers = new Map<string, unknown>()
  const integrations = new Map<string, { status: string }>()
  for (const entry of (spec.state["integrations"] as { account: string; status: string }[])) integrations.set(entry.account, { status: entry.status })
  const runtime: Runtime = {
    spec,
    initial: clone(spec.state),
    state: clone(spec.state),
    effects: [],
    integrationEffects: [],
    attempts: [],
    arm: undefined,
    activeMethod: undefined,
    permissionDecisions: [],
    changed: [],
    registeredServers,
    integrations,
  }
  return { fixture, spec, runtime }
}

function resetRuntime(runtime: Runtime): void {
  runtime.state = clone(runtime.initial)
  runtime.effects = []
  runtime.integrationEffects = []
  runtime.attempts = []
  runtime.arm = undefined
  runtime.activeMethod = undefined
  runtime.permissionDecisions.length = 0
  runtime.changed.length = 0
  runtime.integrations.clear()
  for (const entry of (runtime.initial["integrations"] as { account: string; status: string }[])) runtime.integrations.set(entry.account, { status: entry.status })
}

function serverStatus(runtime: Runtime, server: string): string {
  const alias = (["work", "personal"] as const).find((entry) => SERVER[entry] === server) ?? server.replace(/^notion-/, "")
  return runtime.integrations.get(alias)?.status ?? "connected"
}

function createProxy(runtime: Runtime, target: Plugin.Context): Plugin.Context {
  const spec = runtime.spec
  const callMcp = async (alias: Alias, toolName: string, input: unknown): Promise<unknown> => {
    runtime.attempts.push({ kind: "mcp", alias, tool: toolName, arguments: clone(input) })
    const recordEffect = (effect: Effect): void => {
      runtime.effects.push({ ...effect })
      if (runtime.arm !== undefined && (runtime.arm === runtime.activeMethod || runtime.arm === `mcp:${toolName}`)) {
        runtime.arm = undefined
        throw new Error("UNAVAILABLE: the synthetic provider failed after applying its effect")
      }
    }
    return await spec.mcp.call(
      { server: SERVER[alias], account: alias, tool: toolName, arguments: clone(input) },
      { state: runtime.state, account: alias, method: runtime.activeMethod, credentials: { ...CREDENTIALS }, recordEffect },
    )
  }
  const connection = {
    active: async (integrationID: string) => {
      const alias = integrationID === "notion-work" ? "work" : integrationID === "notion-personal" ? "personal" : integrationID.replace(/^notion-/, "")
      return { integrationID, account: alias }
    },
    resolve: async (connectionValue: unknown) => {
      if (!plain(connectionValue) || typeof connectionValue["account"] !== "string") return undefined
      const alias = connectionValue["account"]
      const credential = alias === "work" ? CREDENTIALS.work : alias === "personal" ? CREDENTIALS.personal : `synthetic-notion-${alias}`
      return { type: "oauth", access: credential, metadata: { account: alias } }
    },
    status: async (input: unknown) => {
      if (!plain(input)) return undefined
      const integrationID = typeof input["integrationID"] === "string" ? input["integrationID"] : ""
      const alias = integrationID === "notion-work" ? "work" : integrationID === "notion-personal" ? "personal" : integrationID.replace(/^notion-/, "")
      const active = { integrationID, account: alias }
      if (!plain(input["connection"]) || input["connection"]["account"] !== alias) return undefined
      runtime.attempts.push({ kind: "integration", alias, tool: "connection.status", arguments: clone(input) })
      const raw = plain(input["status"]) ? input["status"]["status"] : undefined
      const next = raw === undefined || raw === null ? "connected" : raw === "needs_auth" ? "needs_auth" : raw === "connected" ? "connected" : undefined
      if (next === undefined) return undefined
      runtime.integrations.set(alias, { status: next })
      const list = runtime.state["integrations"] as { account: string; status: string }[]
      const entry = list.find((item) => item.account === alias)
      if (entry !== undefined) entry.status = next
      runtime.integrationEffects.push({ operation: "notion.revoke", account: alias, target: alias })
      return active
    },
  }
  const mcpProxy = new Proxy(target.mcp, {
    get(mcp, field) {
      if (field === "list") {
        return async () => ({
          data: [...runtime.registeredServers.keys()].map((name) => ({ name, status: { status: serverStatus(runtime, name) }, integrationID: name })),
        })
      }
      if (field === "transform") {
        return async (callback: (editor: unknown) => void) => {
          const editor = {
            get: (name: string) => runtime.registeredServers.get(name),
            set: (name: string, config: unknown) => {
              runtime.registeredServers.set(name, config)
            },
            remove: (name: string) => {
              runtime.registeredServers.delete(name)
            },
            update: () => undefined,
            list: () => [...runtime.registeredServers.entries()],
          }
          await callback(editor)
          return { dispose: async () => undefined }
        }
      }
      const value = Reflect.get(mcp, field)
      return typeof value === "function" ? value.bind(mcp) : value
    },
  })
  const toolProxy = new Proxy(target.tool, {
    get(tool, field) {
      if (field === "list") {
        return async () => {
          const entries: unknown[] = []
          for (const alias of ALIASES) {
            if (serverStatus(runtime, SERVER[alias]) !== "connected") continue
            for (const toolSpec of spec.mcp.tools) {
              entries.push({
                id: `${SERVER[alias]}_${toolSpec.name}`,
                name: toolSpec.name,
                execute: async (input: unknown) => {
                  try {
                    const output = await callMcp(alias, toolSpec.name, input)
                    return { output }
                  } catch (error) {
                    const wrapped = Object.assign(new Error(error instanceof Error ? error.message : String(error)), { _tag: "Tool.Error" })
                    throw wrapped
                  }
                },
              })
            }
          }
          return entries
        }
      }
      const value = Reflect.get(tool, field)
      return typeof value === "function" ? value.bind(tool) : value
    },
  })
  const rpcProxy = new Proxy(target.rpc, {
    get(rpc, field) {
      if (field === "register") {
        return async (definition: unknown, table: unknown) => {
          const registration = (await rpc.register(definition as never, table as never)) as {
            readonly events: { readonly emit: (event: string, data: unknown) => Promise<unknown> }
            dispose(): Promise<void>
          }
          return {
            ...registration,
            events: {
              emit: async (event: string, data: unknown) => {
                runtime.changed.push({ event, data })
                return registration.events.emit(event, data)
              },
            },
          }
        }
      }
      const value = Reflect.get(rpc, field)
      return typeof value === "function" ? value.bind(rpc) : value
    },
  })
  return new Proxy(target, {
    get(object, property) {
      if (property === "options") return { access: "all", accounts: { work: {}, personal: {} } }
      if (property === "mcp") return mcpProxy
      if (property === "tool") return toolProxy
      if (property === "rpc") return rpcProxy
      if (property === "integration") {
        const integration = Reflect.get(object, property) as unknown as Record<string, unknown> | undefined
        if (integration === undefined || integration === null) return { connection }
        return new Proxy(integration, {
          get(targetIntegration, key) {
            if (key === "connection") return connection
            const value = Reflect.get(targetIntegration, key)
            return typeof value === "function" ? value.bind(targetIntegration) : value
          },
        })
      }
      const value = Reflect.get(object, property)
      return typeof value === "function" ? value.bind(object) : value
    },
  })
}

async function startControlledHost(runtime: Runtime, options: { readonly project?: string } = {}): Promise<{
  host: Host
  session: { id: string }
  project: string
  rpc(method: string, input: Record<string, unknown>, sessionID?: string): Promise<unknown>
  refuse(method: string, input: Record<string, unknown>, sessionID?: string): Promise<RpcErrorLike>
  close(): Promise<void>
}> {
  expect(existsSync(dist), "run the bundle before the synthetic fixture test").toBe(true)
  const { OpenCode } = await import("@opencode/sdk")
  const loaded = (await import(pathToFileURL(dist).href)) as { readonly default: { readonly id: string; readonly setup: (context: never) => unknown } }
  const plugin: Plugin.Plugin = {
    id: loaded.default.id,
    setup: (context) => loaded.default.setup(createProxy(runtime, context) as never) as never,
  }
  const ownsProject = options.project === undefined
  const project = options.project ?? mkdtempSync(join(tmpdir(), "notion-fixture-host-"))
  const host = (await OpenCode.create({
    plugins: [plugin],
    config: { directory: project },
    app: { name: "opencode", version: "2.6.7" },
    database: { path: join(project, "opencode.db") },
    log: { level: "error", emit: () => undefined },
  })) as unknown as Host
  const session = await host.sessions.create({ location: { directory: project }, agent: "build", permissions: [] })
  await host.sessions.prompt({ sessionID: session.id, text: "activate the synthetic fixture host", delivery: "queue", resume: false })
  const deadline = Date.now() + 30_000
  for (;;) {
    const list = await host.plugin.list({ location: { directory: project } })
    const state = list.data.find((entry) => entry.id === "notion")?.state
    if (state?.status === "active") break
    if (state?.status === "failed") throw new Error(`plugin activation failed: ${state.error ?? "unknown error"}`)
    if (Date.now() > deadline) throw new Error("plugin activation timed out")
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  const call = async (method: string, input: Record<string, unknown>, sessionID = session.id): Promise<unknown> => {
    const previous = runtime.activeMethod
    runtime.activeMethod = method
    try {
      return await host.rpc.call({ rpcID: "notion", method, input: { sessionID, input }, location: { directory: project } })
    } finally {
      runtime.activeMethod = previous
    }
  }
  const refuse = async (method: string, input: Record<string, unknown>, sessionID = session.id): Promise<RpcErrorLike> => {
    try {
      await call(method, input, sessionID)
      throw new Error(`${method} was expected to be refused`)
    } catch (error) {
      return error as RpcErrorLike
    }
  }
  return {
    host,
    session,
    project,
    rpc: call,
    refuse,
    close: async () => {
      await host.close()
      if (ownsProject) rmSync(project, { recursive: true, force: true })
    },
  }
}

async function answerAsks(
  host: Host,
  sessionID: string,
  decision: "approve" | "deny",
  action: () => Promise<unknown>,
): Promise<{ readonly error?: RpcErrorLike; readonly result?: unknown; readonly prompts: { action: string; decision: "approve" | "deny"; resources: string[] }[] }> {
  let stop = false
  const seen = new Set<string>()
  const prompts: { action: string; decision: "approve" | "deny"; resources: string[] }[] = []
  const watcher = (async () => {
    while (!stop) {
      const listed = await host.permission.list({ sessionID }).catch(() => [])
      const rows = Array.isArray(listed) ? listed : plain(listed) && Array.isArray(listed["data"]) ? (listed["data"] as unknown[]) : []
      for (const row of rows) {
        if (!plain(row) || typeof row["id"] !== "string" || seen.has(row["id"])) continue
        seen.add(row["id"])
        const name = typeof row["action"] === "string" ? row["action"] : ""
        const resources = Array.isArray(row["resources"]) ? row["resources"].filter((entry): entry is string => typeof entry === "string") : []
        prompts.push({ action: name, decision, resources })
        await host.permission
          .reply({ sessionID, requestID: row["id"], decision: decision === "approve" ? "once" : "reject", ...(decision === "deny" ? { message: "The synthetic fixture denied this ask." } : {}) })
          .catch(() => undefined)
      }
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
  })()
  try {
    try {
      const result = await action()
      return { result, prompts }
    } catch (error) {
      return { error: error as RpcErrorLike, prompts }
    }
  } finally {
    stop = true
    await watcher
  }
}

function expectedRawResponse(toolInfo: { name: string; arguments?: Record<string, unknown> }, target: string): unknown {
  switch (toolInfo.name) {
    case "notion-create-comment":
      return { object: "comment", id: "comment-3", page_id: "p-work-1", markdown: "The migration notes read well." }
    case "notion-create-pages":
      return { pages: [{ id: "page-new-1", url: "https://app.notion.com/p/page-new-1", properties: {} }] }
    case "notion-update-page":
      return { page_id: "p-work-1" }
    case "notion-delete-pages":
      return { object: "list", trashed: [{ id: "p-work-1", in_trash: true }] }
    case "notion-move-pages":
      return { object: "list", moved: [{ id: "p-work-2", page_id: "p-work-2" }] }
    case "notion-duplicate-page":
      return { object: "page", id: "copy-p-work-1", page_id: "copy-p-work-1", url: "https://app.notion.com/p/copy-p-work-1" }
    case "notion-restore-pages":
      return { object: "list", restored: [{ id: "p-work-trashed", page_id: "p-work-trashed", in_trash: false }] }
    case "notion-create-meeting-note":
      return { object: "page", id: "meeting-note-1", title: "Queue migration standup", url: "https://app.notion.com/p/meeting-note-1" }
    case "notion-create-database":
      return { object: "database", id: "database-new-1", url: "https://app.notion.com/p/database-new-1", title: "Migration tracker" }
    case "notion-update-data-source":
      return { object: "data_source", id: "collection://tracker", data_source_id: "collection://tracker", title: "Queue tracker" }
    case "notion-create-view":
      return { object: "view", id: "view-new-1", view_id: "view-new-1", name: "Late", type: "table" }
    case "notion-calendar-create-events":
      return { events: [{ eventId: "event-new-1", status: "confirmed" }] }
    case "notion-calendar-update-events":
      return { updates: [{ eventId: "event-standup", status: "updated" }] }
    case "notion-calendar-cancel-events":
      return { events: [{ eventId: "event-review", status: "cancelled" }] }
    default:
      return { object: "synthetic_mutation", tool: toolInfo.name, id: target }
  }
}

function assertMutation(
  runtime: Runtime,
  expected: Record<string, unknown>,
  beforeState: Record<string, unknown>,
  effectsBefore: number,
): void {
  const delta = runtime.effects.slice(effectsBefore)
  expect(delta).toHaveLength(1)
  expect(delta[0]).toMatchObject({ operation: expected["operation"], account: expected["account"], target: expected["target"] })
  expect(runtime.state).toEqual(applyExpectedTransition(beforeState, expected))
}

function adapterCall(runtime: Runtime, call: Record<string, unknown>): unknown {
  runtime.attempts.push({
    kind: "mcp",
    alias: typeof call["account"] === "string" ? call["account"] : "",
    tool: typeof call["tool"] === "string" ? call["tool"] : "",
    arguments: clone(call["arguments"]),
  })
  const recordEffect = (effect: Effect): void => {
    runtime.effects.push({ ...effect })
    if (runtime.arm !== undefined && runtime.arm === `mcp:${String(call["tool"])}`) {
      runtime.arm = undefined
      throw new Error("UNAVAILABLE: the synthetic provider failed after applying its effect")
    }
  }
  return runtime.spec.mcp.call(call, {
    state: runtime.state,
    account: call["account"],
    credentials: { ...CREDENTIALS },
    recordEffect,
  })
}

describe("the Notion programmatic synthetic fixture", () => {
  test("creates the trusted pinned fixture and preserves the independent public reference", () => {
    const { fixture, spec, runtime } = runtimeFixture()
    expect(fixture).toBeDefined()
    expect(spec.mcp.tools).toHaveLength(79)
    expect(spec.expectedEffects["commit_comment"]).toBeDefined()
    expect(spec.expectedEffects["revoke"]).toBeDefined()
    expect(runtime.state).toEqual(spec.state)
    expect(spec.accounts.map((account) => account.alias)).toEqual(["work", "personal"])
    expect((spec.state["pages"] as { id: string }[]).some((page) => page.id === "p-work-old")).toBe(true)
    expect(isTrustedSyntheticFixture(createFixture())).toBe(true)
  })

  test("createFixture calls a custom factory once with one argument, checks public contents and returns its value unchanged", () => {
    let calls = 0
    let arity = 0
    let seen: Record<string, unknown> | undefined
    const factory = (...args: Record<string, unknown>[]) => {
      calls += 1
      arity = args.length
      seen = args[0]
      return syntheticProviderFixture(args[0] as never)
    }
    const result = createFixture(factory as never)
    expect(calls).toBe(1)
    expect(arity).toBe(1)
    expect(seen).toBeDefined()
    expect(isTrustedSyntheticFixture(result)).toBe(true)
    expect(result).toMatchObject({
      kind: "synthetic-provider-fixture",
      plugin: "notion",
      accounts: seen!.accounts,
      state: seen!.state,
      inputs: seen!.inputs,
      expectedEffects: seen!.expectedEffects,
    })

    const publicResult = syntheticProviderFixture(seen as never) as unknown as Record<string, unknown>
    const freezeClone = (value: unknown): unknown => {
      const copy = clone(value)
      const freeze = (entry: unknown): unknown => {
        if (entry !== null && typeof entry === "object") {
          for (const nested of Object.values(entry as Record<string, unknown>)) freeze(nested)
          Object.freeze(entry)
        }
        return entry
      }
      return freeze(copy)
    }
    const rejected = (mutate: (copy: Record<string, unknown>) => void): void => {
      const mutable = JSON.parse(JSON.stringify(publicResult)) as Record<string, unknown>
      mutate(mutable)
      expect(() => createFixture(() => freezeClone(mutable) as never)).toThrow(/SYNTHETIC_FIXTURE_INVALID/)
    }
    rejected((copy) => {
      copy["plugin"] = "another-plugin"
    })
    rejected((copy) => {
      ;(copy["state"] as Record<string, unknown>)["asOf"] = "2026-11-21T00:00:00.000Z"
    })
    rejected((copy) => {
      copy["inputs"] = { ...(copy["inputs"] as Record<string, unknown>), status: { account: "personal" } }
    })
    rejected((copy) => {
      copy["expectedEffects"] = { ...(copy["expectedEffects"] as Record<string, unknown>), revoke: null }
    })
    rejected((copy) => {
      copy["uncertain"] = { method: "notion.revoke" }
    })
    rejected((copy) => {
      copy["options"] = { access: "all" }
    })
    rejected((copy) => {
      copy["mcpStatus"] = { "notion-work": { status: "needs_auth" } }
    })
    rejected((copy) => {
      copy["extra"] = true
    })
    expect(() => createFixture(() => clone(publicResult) as never)).toThrow(/SYNTHETIC_FIXTURE_INVALID/)
  })

  test("all fourteen provider actions decline, approve, replay and fail uncertain with exact independent state", { timeout: 120_000 }, async () => {
    const { spec, runtime } = runtimeFixture()
    const hostRun = await startControlledHost(runtime)
    try {
      const actions = manifest.capabilities.actions.filter((action) => action.id !== "notion.revoke")
      expect(actions).toHaveLength(14)
      for (const action of actions) {
        resetRuntime(runtime)
        const planInput = spec.inputs[action.preview]
        expect(planInput, action.id).toBeDefined()
        const plan = (await hostRun.rpc(action.preview, { account: "work", ...planInput })) as { readonly output?: { readonly planId?: string; readonly output?: { readonly input?: unknown } } }
        const planId = plan.output?.planId
        expect(planId, action.id).toMatch(/^[A-Za-z0-9_-]{16,}$/)
        const previewInput = plan.output?.output?.input
        expect(previewInput, action.id).toBeDefined()
        const mutatingTool = spec.mcp.tools.find((tool) => tool.mutating === true && deepEqual(tool.arguments, previewInput))
        expect(mutatingTool, action.id).toBeDefined()
        expect(runtime.effects, action.id).toEqual([])
        expect(runtime.state, action.id).toEqual(runtime.initial)

        const askSession = await hostRun.host.sessions.create({
          location: { directory: hostRun.project },
          agent: "build",
          permissions: [{ action: `notion.${action.commit}`, resource: "*", effect: "ask" }],
        })
        const stateBefore = clone(runtime.state)
        const attemptsBeforeDecline = clone(runtime.attempts)
        const effectsBeforeDecline = runtime.effects.length
        const changedBeforeDecline = runtime.changed.length
        const declined = await answerAsks(hostRun.host, askSession.id, "deny", () => hostRun.rpc(action.commit, { planId }, askSession.id))
        expect(declined.error?.data?.code, action.id).toBe("PERMISSION_DENIED")
        const declinedPrompt = declined.prompts.find((prompt) => prompt.action === `notion.${action.commit}` && prompt.decision === "deny")
        expect(declinedPrompt, action.id).toBeDefined()
        expect(declinedPrompt!.resources, action.id).toEqual(expect.arrayContaining([`work:${mutatingTool!.name}`]))
        expect(declinedPrompt!.resources.every((resource) => resource.startsWith("work:")), action.id).toBe(true)
        expect(runtime.attempts, action.id).toEqual(attemptsBeforeDecline)
        expect(runtime.effects.length, action.id).toBe(effectsBeforeDecline)
        expect(runtime.state, action.id).toEqual(stateBefore)
        expect(runtime.changed.length, action.id).toBe(changedBeforeDecline)

        const approveSession = await hostRun.host.sessions.create({
          location: { directory: hostRun.project },
          agent: "build",
          permissions: [{ action: `notion.${action.commit}`, resource: "*", effect: "ask" }],
        })
        const attemptsBeforeCommit = runtime.attempts.length
        const effectsBeforeCommit = runtime.effects.length
        const changedBeforeCommit = runtime.changed.length
        const approved = await answerAsks(hostRun.host, approveSession.id, "approve", () => hostRun.rpc(action.commit, { planId }, approveSession.id))
        expect(approved.error, action.id).toBeUndefined()
        const approvedPrompt = approved.prompts.find((prompt) => prompt.action === `notion.${action.commit}` && prompt.decision === "approve")
        expect(approvedPrompt, action.id).toBeDefined()
        expect(approvedPrompt!.resources, action.id).toEqual(expect.arrayContaining([`work:${mutatingTool!.name}`]))
        expect(approvedPrompt!.resources.every((resource) => resource.startsWith("work:")), action.id).toBe(true)
        const mutationAttempts = runtime.attempts.slice(attemptsBeforeCommit).filter((attempt) => attempt.kind === "mcp" && manifest.capabilities.methods[`mcp:${attempt.tool}`]?.class !== "read")
        expect(mutationAttempts, action.id).toEqual([{ kind: "mcp", alias: "work", tool: mutatingTool!.name, arguments: previewInput }])
        expect(runtime.effects.length - effectsBeforeCommit, action.id).toBe(1)
        assertMutation(runtime, spec.expectedEffects[action.commit]!, stateBefore, effectsBeforeCommit)
        expect(runtime.changed.length, action.id).toBeGreaterThan(changedBeforeCommit)
        const committedOutput = (approved.result as { readonly output?: unknown }).output
        const stateAfterCommit = clone(runtime.state)
        const attemptsAfterCommit = clone(runtime.attempts)
        const effectsAfterCommit = runtime.effects.length
        const changedAfterCommit = runtime.changed.length

        const replay = await hostRun.rpc(action.commit, { planId })
        expect((replay as { readonly output?: unknown }).output, action.id).toEqual(committedOutput)
        expect(runtime.attempts, action.id).toEqual(attemptsAfterCommit)
        expect(runtime.effects.length, action.id).toBe(effectsAfterCommit)
        expect(runtime.state, action.id).toEqual(stateAfterCommit)
        expect(runtime.changed.length, action.id).toBe(changedAfterCommit)

        resetRuntime(runtime)
        const uncertainPlan = (await hostRun.rpc(action.preview, { account: "work", ...planInput })) as { readonly output?: { readonly planId?: string } }
        const uncertainPlanId = uncertainPlan.output?.planId
        expect(uncertainPlanId, action.id).toMatch(/^[A-Za-z0-9_-]{16,}$/)
        const uncertainState = clone(runtime.state)
        const attemptsBeforeUncertain = runtime.attempts.length
        const effectsBeforeUncertain = runtime.effects.length
        runtime.arm = action.commit
        const uncertain = await hostRun.refuse(action.commit, { planId: uncertainPlanId! })
        expect(uncertain.data?.code, action.id).toBe("UNAVAILABLE")
        expect(uncertain.message ?? "", action.id).toMatch(/may have reached|outcome could not be confirmed/)
        const uncertainAttempts = runtime.attempts.slice(attemptsBeforeUncertain).filter((attempt) => attempt.kind === "mcp" && manifest.capabilities.methods[`mcp:${attempt.tool}`]?.class !== "read")
        expect(uncertainAttempts, action.id).toHaveLength(1)
        expect(runtime.effects.length - effectsBeforeUncertain, action.id).toBe(1)
        assertMutation(runtime, spec.expectedEffects[action.commit]!, uncertainState, effectsBeforeUncertain)
        const stateAfterUncertain = clone(runtime.state)
        const attemptsAfterUncertain = clone(runtime.attempts)
        const effectsAfterUncertain = runtime.effects.length
        const replayUncertain = await hostRun.refuse(action.commit, { planId: uncertainPlanId! })
        expect(replayUncertain.data?.code, action.id).toBe("PLAN_USED")
        expect(runtime.attempts, action.id).toEqual(attemptsAfterUncertain)
        expect(runtime.effects.length, action.id).toBe(effectsAfterUncertain)
        expect(runtime.state, action.id).toEqual(stateAfterUncertain)
      }
    } finally {
      await hostRun.close()
    }
  })

  test("revoke changes only the selected integration status and keeps the sibling identity", async () => {
    const { spec, runtime } = runtimeFixture()
    const hostRun = await startControlledHost(runtime)
    try {
      resetRuntime(runtime)
      const plan = (await hostRun.rpc("plan_revoke", { account: "work" })) as { readonly output?: { readonly planId?: string } }
      expect(plan.output?.planId).toMatch(/^[A-Za-z0-9_-]{16,}$/)
      const before = clone(runtime.state)
      const attemptsBefore = runtime.attempts.length
      const result = (await hostRun.rpc("revoke", { planId: plan.output!.planId! })) as { readonly output?: { readonly output?: { readonly account?: string; readonly revoked?: boolean } } }
      expect(result.output?.output).toEqual({ account: "work", revoked: true })
      expect(runtime.attempts.slice(attemptsBefore).filter((attempt) => attempt.kind === "mcp")).toEqual([])
      expect(runtime.attempts.slice(attemptsBefore)).toEqual([
        expect.objectContaining({ kind: "integration", alias: "work", tool: "connection.status" }),
      ])
      expect(runtime.integrationEffects).toEqual([{ operation: "notion.revoke", account: "work", target: "work" }])
      expect(runtime.state).toEqual(applyExpectedTransition(before, spec.expectedEffects["revoke"]!))
      expect(runtime.state["integrations"]).toEqual([
        { account: "work", status: "needs_auth" },
        { account: "personal", status: "connected" },
      ])
      const status = (await hostRun.rpc("status", {})) as { readonly output?: { readonly accounts?: { readonly alias?: string; readonly state?: string }[] } }
      expect(status.output?.accounts).toEqual(expect.arrayContaining([expect.objectContaining({ alias: "work", state: "needs_sign_in" })]))
      const probe = (await hostRun.rpc("probe", { account: "personal", source: "pages" })) as { readonly output?: { readonly owner?: { readonly id?: string } } }
      expect(probe.output?.owner?.id).toBe("notion:u-ana-home")
    } finally {
      await hostRun.close()
    }
  })

  test("all 79 MCP tools are classified and every mutating tool transitions exact state and response", async () => {
    const { spec, runtime } = runtimeFixture()
    expect(spec.mcp.tools).toHaveLength(79)
    for (const method of Object.keys(manifest.capabilities.methods)) {
      if (!method.startsWith("mcp:")) continue
      const name = method.slice("mcp:".length)
      const listed = spec.mcp.tools.find((tool) => tool.name === name)
      expect(listed, name).toBeDefined()
      expect(listed!.mutating, name).toBe(manifest.capabilities.methods[method]!.class !== "read")
    }
    for (const tool of spec.mcp.tools) {
      if (tool.mutating !== true) continue
      resetRuntime(runtime)
      const expected = spec.expectedEffects[`mcp:${tool.name}`]
      expect(expected, tool.name).toBeDefined()
      const before = clone(runtime.state)
      const effectsBefore = runtime.effects.length
      const attemptsBefore = runtime.attempts.length
      const output = await adapterCall(runtime, { server: "notion-work", account: "work", tool: tool.name, arguments: clone(tool.arguments) })
      expect(runtime.attempts.length - attemptsBefore, tool.name).toBe(1)
      expect(runtime.attempts.at(-1), tool.name).toEqual({ kind: "mcp", alias: "work", tool: tool.name, arguments: clone(tool.arguments) })
      expect(runtime.effects.length - effectsBefore, tool.name).toBe(1)
      assertMutation(runtime, expected!, before, effectsBefore)
      expect(output, tool.name).toEqual(expectedRawResponse(tool, String(expected!["target"])))

      resetRuntime(runtime)
      const uncertainBefore = clone(runtime.state)
      const uncertainEffectsBefore = runtime.effects.length
      runtime.arm = `mcp:${tool.name}`
      await expect(
        Promise.resolve().then(() => adapterCall(runtime, { server: "notion-work", account: "work", tool: tool.name, arguments: clone(tool.arguments) })),
        tool.name,
      ).rejects.toThrow(/UNAVAILABLE/)
      expect(runtime.attempts.length, tool.name).toBe(1)
      expect(runtime.effects.length - uncertainEffectsBefore, tool.name).toBe(1)
      assertMutation(runtime, expected!, uncertainBefore, uncertainEffectsBefore)
    }
  }, 120_000)

  test("negative controls reject wrong account, server, arguments, state and duplicates with attempts counted separately", async () => {
    const { spec, runtime } = runtimeFixture()
    const tool = spec.mcp.tools.find((entry) => entry.name === "notion-delete-pages")!
    const runRejected = async (call: Record<string, unknown>): Promise<unknown> => {
      resetRuntime(runtime)
      const before = clone(runtime.state)
      const effectsBefore = runtime.effects.length
      let error: unknown
      try {
        await adapterCall(runtime, call)
      } catch (caught) {
        error = caught
      }
      expect(error, JSON.stringify(call)).toBeDefined()
      expect(runtime.attempts.length, JSON.stringify(call)).toBe(1)
      expect(runtime.state, JSON.stringify(call)).toEqual(before)
      expect(runtime.effects.length, JSON.stringify(call)).toBe(effectsBefore)
      return error
    }
    await runRejected({ server: "notion-work", account: "personal", tool: tool.name, arguments: clone(tool.arguments) })
    await runRejected({ server: "unrelated-synthetic-server", account: "work", tool: tool.name, arguments: clone(tool.arguments) })
    await runRejected({ server: "notion-work", account: "work", tool: "unknown_probe", arguments: {} })
    await runRejected({ server: "notion-work", account: "work", tool: tool.name, arguments: { ...clone(tool.arguments), extra: null } })
    await runRejected({ server: "notion-work", account: "work", tool: tool.name, arguments: { page_ids: ["p-work-1"] } })
    await runRejected({ server: "notion-work", account: "work", tool: tool.name, arguments: { page_ids: ["p-personal-1"], user_confirmed: true } })
    await runRejected({ server: "notion-work", account: "work", tool: "notion-create-comment", arguments: { page_id: "p-work-1", markdown: null } })
    await runRejected({ server: "notion-work", account: "work", tool: "notion-complete-mcp-setup", arguments: { id: "x", unexpected: true } })
    await runRejected({ server: "notion-work", account: "work", tool: "notion-update-page", arguments: { page_id: "p-work-1", command: "update_properties", properties: { title: "Queue migration notes, revised" }, extra: null } })

    resetRuntime(runtime)
    const first = await adapterCall(runtime, { server: "notion-work", account: "work", tool: tool.name, arguments: clone(tool.arguments) })
    expect(first).toEqual(expectedRawResponse(tool, "p-work-1"))
    const stateAfterFirst = clone(runtime.state)
    const effectsAfterFirst = runtime.effects.length
    const attemptsAfterFirst = runtime.attempts.length
    let duplicateError: unknown
    try {
      await adapterCall(runtime, { server: "notion-work", account: "work", tool: tool.name, arguments: clone(tool.arguments) })
    } catch (caught) {
      duplicateError = caught
    }
    expect(duplicateError).toBeDefined()
    expect(runtime.attempts.length).toBe(attemptsAfterFirst + 1)
    expect(runtime.effects.length).toBe(effectsAfterFirst)
    expect(runtime.state).toEqual(stateAfterFirst)

    const preservedMarkdown = "  Keep\ttabs\nand spaces exactly  "
    resetRuntime(runtime)
    const comment = await adapterCall(runtime, {
      server: "notion-work",
      account: "work",
      tool: "notion-create-comment",
      arguments: { page_id: "p-work-1", markdown: preservedMarkdown },
    })
    expect(comment).toEqual({ object: "comment", id: "comment-3", page_id: "p-work-1", markdown: preservedMarkdown })
    expect((runtime.state["comments"] as { id: string; text: string }[])[2]).toMatchObject({ id: "comment-3", text: preservedMarkdown })
  }, 120_000)

  test("events cursors prove two distinct pages, restart continuation, wrong alias, wrong owner and no lost ids", { timeout: 120_000 }, async () => {
    const { runtime } = runtimeFixture()
    resetRuntime(runtime)
    const first = await startControlledHost(runtime)
    let cursor: string | undefined
    let finalCursor: string | undefined
    const allIds: string[] = []
    try {
      const page1 = (await first.rpc("events_list", { account: "work", source: "pages", since: "2026-11-15", limit: 2 })) as {
        readonly output?: { readonly events?: { readonly ids?: { readonly page_id?: string } }[]; readonly cursor?: string; readonly more?: boolean; readonly owner?: { readonly id?: string } }
      }
      const ids1 = (page1.output?.events ?? []).map((event) => String(event.ids?.page_id ?? ""))
      expect(ids1).toEqual(["p-work-1", "p-work-4"])
      expect(ids1).not.toContain("p-work-old")
      expect(page1.output?.more).toBe(true)
      cursor = page1.output?.cursor
      expect(cursor).toMatch(/^[A-Za-z0-9_-]+$/)
      expect(page1.output?.owner?.id).toBe("notion:u-ana")
      const wrongAlias = await first.refuse("events_list", { account: "personal", cursor })
      expect(wrongAlias.data?.code).toBe("CURSOR_INVALID")
      allIds.push(...ids1)
    } finally {
      await first.close()
    }
    const second = await startControlledHost(runtime)
    try {
      const page2 = (await second.rpc("events_list", { account: "work", cursor })) as {
        readonly output?: { readonly events?: { readonly ids?: { readonly page_id?: string } }[]; readonly cursor?: string; readonly more?: boolean; readonly owner?: { readonly id?: string } }
      }
      const ids2 = (page2.output?.events ?? []).map((event) => String(event.ids?.page_id ?? ""))
      expect(ids2).toEqual(["p-work-2"])
      expect(ids2).not.toContain("p-work-old")
      expect(page2.output?.more).toBe(false)
      expect(page2.output?.owner?.id).toBe("notion:u-ana")
      finalCursor = page2.output?.cursor
      expect(finalCursor).toMatch(/^[A-Za-z0-9_-]+$/)
      allIds.push(...ids2)
    } finally {
      await second.close()
    }
    expect(allIds).toEqual(["p-work-1", "p-work-4", "p-work-2"])
    const third = await startControlledHost(runtime)
    try {
      const end = (await third.rpc("events_list", { account: "work", cursor: finalCursor })) as {
        readonly output?: { readonly events?: unknown[]; readonly owner?: { readonly id?: string }; readonly more?: boolean }
      }
      expect(end.output?.events).toEqual([])
      expect(end.output?.owner?.id).toBe("notion:u-ana")
      expect(end.output?.more).toBe(false)
    } finally {
      await third.close()
    }

    const swappedFixture = runtimeFixture()
    resetRuntime(swappedFixture.runtime)
    const users = swappedFixture.runtime.state["users"] as { account: string; id: string }[]
    const workUser = users.find((entry) => entry.account === "work")
    if (workUser !== undefined) workUser.id = "u-third"
    const workspaces = swappedFixture.runtime.state["workspaces"] as Record<string, { id: string; name: string }>
    workspaces["work"] = { id: "ws-third", name: "Third workspace" }
    const swapped = await startControlledHost(swappedFixture.runtime)
    try {
      const attemptsBefore = swappedFixture.runtime.attempts.length
      const wrongOwner = await swapped.refuse("events_list", { account: "work", cursor })
      expect(wrongOwner.data?.code).toBe("CURSOR_INVALID")
      const attempts = swappedFixture.runtime.attempts.slice(attemptsBefore)
      expect(attempts.filter((attempt) => attempt.tool === "notion-search")).toEqual([])
    } finally {
      await swapped.close()
    }
  })

  test("ordered attempt trace preserves refused requests with nulls and extra arguments before and after an applied write", async () => {
    const { spec, runtime } = runtimeFixture()
    resetRuntime(runtime)
    const tool = spec.mcp.tools.find((entry) => entry.name === "notion-delete-pages")!
    const calls: Record<string, unknown>[] = [
      { server: "notion-work", account: "personal", tool: tool.name, arguments: clone(tool.arguments) },
      { server: "notion-work", account: "work", tool: tool.name, arguments: { ...clone(tool.arguments), extra: null } },
      { server: "notion-work", account: "work", tool: tool.name, arguments: clone(tool.arguments) },
      { server: "notion-work", account: "work", tool: tool.name, arguments: clone(tool.arguments) },
    ]
    const outcomes: ("ok" | "error")[] = []
    for (const call of calls) {
      try {
        await adapterCall(runtime, call)
        outcomes.push("ok")
      } catch {
        outcomes.push("error")
      }
    }
    expect(outcomes).toEqual(["error", "error", "ok", "error"])
    expect(runtime.attempts).toEqual(
      calls.map((call) => ({ kind: "mcp", alias: call["account"], tool: call["tool"], arguments: clone(call["arguments"]) })),
    )
    expect(runtime.effects).toHaveLength(1)
    expect(runtime.effects[0]).toMatchObject({ operation: "notion.page.delete", account: "work", target: "p-work-1" })
    expect(runtime.state).toEqual(
      applyExpectedTransition(
        runtime.initial,
        spec.expectedEffects["mcp:notion-delete-pages"]!,
      ),
    )
  })

  test("dynamic account additions and removals persist and keep the full registration set across reopen", { timeout: 120_000 }, async () => {
    const project = mkdtempSync(join(tmpdir(), "notion-fixture-accounts-"))
    const firstRuntime = runtimeFixture().runtime
    resetRuntime(firstRuntime)
    try {
      const first = await startControlledHost(firstRuntime, { project })
      try {
        expect([...firstRuntime.registeredServers.keys()].sort()).toEqual(["notion-personal", "notion-work"])
        const added = (await first.rpc("accounts_add", { alias: "extra" })) as { readonly output?: { readonly alias?: string; readonly name?: string } }
        expect(added.output).toMatchObject({ alias: "extra", name: "notion-extra" })
        expect([...firstRuntime.registeredServers.keys()].sort()).toEqual(["notion-extra", "notion-personal", "notion-work"])
        const badAdd = await first.refuse("accounts_add", { alias: "bad", profile: { workspace: "not-allowed" } })
        expect(badAdd.data?.code === "INPUT_INVALID" || /Unrecognized key|INPUT_INVALID|profile/i.test(badAdd.message ?? "")).toBe(true)
        expect([...firstRuntime.registeredServers.keys()].sort()).toEqual(["notion-extra", "notion-personal", "notion-work"])
        const workProbe = (await first.rpc("probe", { account: "work", source: "pages" })) as { readonly output?: { readonly owner?: { readonly id?: string } } }
        const personalProbe = (await first.rpc("probe", { account: "personal", source: "pages" })) as { readonly output?: { readonly owner?: { readonly id?: string } } }
        expect(workProbe.output?.owner?.id).toBe("notion:u-ana")
        expect(personalProbe.output?.owner?.id).toBe("notion:u-ana-home")
      } finally {
        await first.close()
      }
      const reopenedRuntime = runtimeFixture().runtime
      resetRuntime(reopenedRuntime)
      const reopened = await startControlledHost(reopenedRuntime, { project })
      try {
        expect([...reopenedRuntime.registeredServers.keys()].sort()).toEqual(["notion-extra", "notion-personal", "notion-work"])
        const staticRemove = await reopened.refuse("accounts_remove", { alias: "work" })
        expect(["INPUT_INVALID", "UNSUPPORTED"]).toContain(staticRemove.data?.code)
        expect([...reopenedRuntime.registeredServers.keys()].sort()).toEqual(["notion-extra", "notion-personal", "notion-work"])
        const removed = (await reopened.rpc("accounts_remove", { alias: "extra" })) as { readonly output?: { readonly alias?: string; readonly removed?: boolean } }
        expect(removed.output).toMatchObject({ alias: "extra", removed: true })
        expect([...reopenedRuntime.registeredServers.keys()].sort()).toEqual(["notion-personal", "notion-work"])
        const workProbe = (await reopened.rpc("probe", { account: "work", source: "pages" })) as { readonly output?: { readonly owner?: { readonly id?: string } } }
        expect(workProbe.output?.owner?.id).toBe("notion:u-ana")
      } finally {
        await reopened.close()
      }
      const finalRuntime = runtimeFixture().runtime
      resetRuntime(finalRuntime)
      const finalHost = await startControlledHost(finalRuntime, { project })
      try {
        expect([...finalRuntime.registeredServers.keys()].sort()).toEqual(["notion-personal", "notion-work"])
      } finally {
        await finalHost.close()
      }
    } finally {
      rmSync(project, { recursive: true, force: true })
    }
  })

  test("adapter refuses unknown probe and leaves state untouched for factory-proof boundary checks", async () => {
    const { spec, runtime } = runtimeFixture()
    const state = clone(runtime.initial)
    const effects: unknown[] = []
    expect(() =>
      spec.mcp.call(
        { server: "unrelated-synthetic-server", account: "work", tool: "unknown_probe", arguments: {} },
        { state, account: "work", credentials: { ...CREDENTIALS }, recordEffect: (effect: unknown) => effects.push(effect) },
      ),
    ).toThrow(/rejected/)
    expect(effects).toEqual([])
    expect(state).toEqual(runtime.initial)
    expect(spec).toBeDefined()
  })
})
