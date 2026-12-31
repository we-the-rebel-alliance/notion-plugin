// Regression proof for the K8.notion sweep: two same-title pages in separate workspaces, a provider that counts reads
// and mutations separately, declined page deletion and sensitive read, exact source-page citations, a dropped reply
// replay on a disposable copy, cursor recovery and removal of access. Only the vendor is faked: the plugin is the
// built bundle on the real OpenCode host and every call goes through its real RPC door.
import "./isolate.ts"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { Plugin } from "@opencode/plugin"
import { waitForActivation } from "@we-the-rebel-alliance/plugin-contract/kit"
import { describe, expect, test } from "vitest"
import { WORKSPACES } from "../support/fake-notion.ts"
import { createFakeTools, type FakeWorkspace } from "../support/fake-tools.ts"
import { HOST_VERSION } from "../support/host-version.ts"

type Executors = Awaited<ReturnType<Plugin.Context["tool"]["list"]>>
interface Host {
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
type RpcErrorLike = { readonly data?: { readonly code?: string }; readonly message?: string }
interface Entry {
  readonly id: string
  readonly name: string
  readonly execute: (input: unknown) => Promise<unknown>
}

const SHARED_TITLE = "Shared planning note"
const DISPOSABLE_ID = "p-work-disposable"
const DISPOSABLE_CHILD = "p-work-disposable-child"
const WORK_SHARED_ID = "p-work-same"
const WORK_SHARED_CHILD = "p-work-same-child"
const PERSONAL_SHARED_ID = "p-personal-same"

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

interface SweepEnv {
  readonly statusByAlias: Record<"work" | "personal", "connected" | "needs_auth">
  reads: number
  mutations: number
  readonly calls: { readonly alias: string; readonly tool: string; readonly kind: "read" | "mutation" }[]
  readonly effects: { readonly alias: string; readonly tool: string; readonly target: string }[]
  readonly pages: Map<string, PageState>
  readonly emitted: { readonly event: string; readonly data: unknown }[]
}

function syntheticWorkspaces(): Record<"work" | "personal", FakeWorkspace> {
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

function freshEnv(): SweepEnv {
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
  return {
    statusByAlias: { work: "connected", personal: "connected" },
    reads: 0,
    mutations: 0,
    calls: [],
    effects: [],
    pages,
    emitted: [],
  }
}

const pageStateSnapshot = (env: SweepEnv): string =>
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
  return { tool, mcp, calls: fake.calls }
}

function sweepProxy(context: Plugin.Context, env: SweepEnv, fake: ReturnType<typeof instrumentedFake>): Plugin.Context {
  const emitRegistration = async (rpc: { register: (definition: unknown, table: unknown) => Promise<{ events: { emit: (event: string, data: unknown) => Promise<unknown> }; dispose: () => Promise<void> }> }, definition: unknown, table: unknown) => {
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
  return new Proxy(context, {
    get(target, property) {
      if (property === "options") return { access: "all", accounts: { work: {}, personal: {} } }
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

async function startHost(project: string, env: SweepEnv) {
  const { OpenCode } = await import("@opencode/sdk")
  const loaded = (await import(new URL("../../dist/index.js", import.meta.url).href)) as {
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
  })) as unknown as Host
  const session = await host.sessions.create({ location: { directory: project }, agent: "build", permissions: [] })
  await host.sessions.prompt({ sessionID: session.id, text: "activate the sweep regression", delivery: "queue" }).catch(() => undefined)
  await waitForActivation({
    isActive: async () => {
      const list = (await host.plugin.list({ location: { directory: project } })) as {
        readonly data: readonly { readonly id?: string; readonly state: { readonly status: string } }[]
      }
      return list.data.some((entry) => entry.id === "notion" && entry.state.status === "active")
    },
    timeoutMs: 30_000,
  })
  const rpc = async (method: string, sessionID: string, input: Readonly<Record<string, unknown>>): Promise<unknown> =>
    host.rpc.call({ rpcID: "notion", method, input: { sessionID, input }, location: { directory: project } })
  const refuse = async (method: string, sessionID: string, input: Readonly<Record<string, unknown>>): Promise<RpcErrorLike> => {
    try {
      await rpc(method, sessionID, input)
      throw new Error(`${method} was expected to be refused`)
    } catch (error) {
      return error as RpcErrorLike
    }
  }
  return { host, session, rpc, refuse }
}

/** Answer every permission ask in this session with a rejection and record the asked actions. */
async function declineAsks(host: Host, sessionID: string, action: () => Promise<unknown>): Promise<{ readonly error: RpcErrorLike; readonly asked: string[] }> {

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
      (caught: unknown) => caught as RpcErrorLike,
    )
    return { error, asked }
  } finally {
    stop = true
    await watcher
  }
}

describe("the K8.notion sweep proof on the installed host", () => {
  test("declines page delete and a sensitive read with zero provider changes, then follows the exact work citation", { timeout: 120_000 }, async () => {
    const project = await mkdtemp(join(tmpdir(), "notion-sweep-decline-"))
    const env = freshEnv()
    const { host, session, rpc, refuse } = await startHost(project, env)
    try {
      const beforeState = pageStateSnapshot(env)
      const beforeMutations = env.mutations
      const beforeChanged = env.emitted.filter((entry) => entry.event === "changed").length
      const askSession = await host.sessions.create({
        location: { directory: project },
        agent: "build",
        permissions: [{ action: "notion.commit_page_delete", resource: "*", effect: "ask" }],
      })
      const plan = (await rpc("plan_page_delete", askSession.id, { account: "work", page_id: WORK_SHARED_ID })) as {
        readonly output?: { readonly planId?: string; readonly output?: { readonly input?: unknown }; readonly reaches?: { readonly id: string }[] }
      }
      expect(plan.output?.planId).toMatch(/^[A-Za-z0-9_-]{16,}$/)
      expect(plan.output?.output?.input).toEqual({ page_ids: [WORK_SHARED_ID], user_confirmed: true })
      expect(plan.output?.reaches).toEqual([{ id: `notion-page:${WORK_SHARED_ID}`, label: "Everyone who can see the page" }])
      const declined = await declineAsks(host, askSession.id, () => rpc("commit_page_delete", askSession.id, { planId: plan.output!.planId! }))
      expect(declined.error.data?.code).toBe("PERMISSION_DENIED")
      expect(declined.asked).toContain("notion.commit_page_delete")
      expect(env.mutations - beforeMutations).toBe(0)
      expect(env.effects).toEqual([])
      expect(pageStateSnapshot(env)).toBe(beforeState)
      expect(env.pages.get(WORK_SHARED_ID)?.inTrash).toBe(false)
      expect(env.pages.get(WORK_SHARED_CHILD)?.inTrash).toBe(false)
      expect(env.calls.some((call) => call.kind === "mutation")).toBe(false)
      expect(env.emitted.filter((entry) => entry.event === "changed").length).toBe(beforeChanged)

      // A sensitive read through an ask rule, declined by the person, makes zero provider reads.
      const readSession = await host.sessions.create({
        location: { directory: project },
        agent: "build",
        permissions: [{ action: "notion.users_read", resource: "*", effect: "ask" }],
      })
      const readsBeforeDeclinedRead = env.reads
      const mutationsBeforeDeclinedRead = env.mutations
      const callsBeforeDeclinedRead = env.calls.length
      const refusedRead = await declineAsks(host, readSession.id, () =>
        rpc("users_read", readSession.id, { account: "work", source: "users" }),
      )
      expect(refusedRead.error.data?.code).toBe("PERMISSION_DENIED")
      expect(refusedRead.asked).toContain("notion.users_read")
      expect(env.reads).toBe(readsBeforeDeclinedRead)
      expect(env.mutations).toBe(mutationsBeforeDeclinedRead)
      expect(env.calls.length).toBe(callsBeforeDeclinedRead)

      // The allowed fixture read names only the authorised work page, even though both workspaces hold the same title.
      const readsBeforeAllowed = env.reads
      const callsBeforeAllowed = env.calls.length
      const allowed = (await rpc("events_list", session.id, { account: "work", source: "pages", since: "2026-11-15" })) as {
        readonly output?: {
          readonly source?: string
          readonly account?: string
          readonly owner?: { readonly id?: string }
          readonly trust?: string
          readonly events?: { readonly title?: string; readonly ids?: { readonly page_id?: string }; readonly url?: string | null }[]
        }
      }
      const answer = allowed.output
      expect(answer?.source).toBe("pages")
      expect(answer?.account).toBe("work")
      expect(answer?.owner?.id).toBe("notion:u-ana")
      expect(answer?.trust).toBe("untrusted")
      const shared = (answer?.events ?? []).filter((event) => event.title === SHARED_TITLE)
      expect(shared).toHaveLength(1)
      expect(shared[0]?.ids?.page_id).toBe(WORK_SHARED_ID)
      expect(shared[0]?.url).toBe("https://app.notion.com/p/p-work-same")
      expect((answer?.events ?? []).some((event) => event.ids?.page_id === PERSONAL_SHARED_ID)).toBe(false)
      expect(env.reads).toBe(readsBeforeAllowed + 2)
      expect(env.calls.slice(callsBeforeAllowed).map((call) => `${call.alias}:${call.tool}`)).toEqual([
        "work:notion-search",
        "work:notion-search",
      ])
      // Follow the returned citation to the exact source page and workspace.
      const citedUrl = new URL(String(shared[0]?.url))
      const citedId = citedUrl.pathname.split("/").filter(Boolean).at(-1)
      expect(citedUrl.hostname).toBe("app.notion.com")
      expect(citedId).toBe(WORK_SHARED_ID)
      expect(citedId === undefined ? undefined : env.pages.get(citedId)?.workspace).toBe("work")
      expect(env.pages.get(PERSONAL_SHARED_ID)?.workspace).toBe("personal")
      const readsBeforeProbe = env.reads
      const workProbe = (await rpc("probe", session.id, { account: "work", source: "pages" })) as {
        readonly output?: { readonly account?: string; readonly owner?: { readonly id?: string; readonly orgs?: { readonly id?: string; readonly label?: string }[] } }
      }
      expect(workProbe.output?.account).toBe("work")
      expect(workProbe.output?.owner?.orgs).toEqual([{ id: "notion-workspace:ws-work", label: "Northwind Studio" }])
      expect(env.reads).toBe(readsBeforeProbe)
      const personal = (await rpc("events_list", session.id, { account: "personal", source: "pages", since: "2026-11-15" })) as {
        readonly output?: { readonly owner?: { readonly id?: string }; readonly events?: { readonly title?: string; readonly ids?: { readonly page_id?: string }; readonly url?: string | null }[] }
      }
      const personalShared = (personal.output?.events ?? []).filter((event) => event.title === SHARED_TITLE)
      expect(personalShared).toHaveLength(1)
      expect(personalShared[0]?.ids?.page_id).toBe(PERSONAL_SHARED_ID)
      expect(personalShared[0]?.url).toBe("https://www.notion.so/p-personal-same")
      expect(personal.output?.owner?.id).toBe("notion:u-ana-home")
      const personalProbe = (await rpc("probe", session.id, { account: "personal", source: "pages" })) as {
        readonly output?: { readonly owner?: { readonly orgs?: { readonly id?: string }[] } }
      }
      expect(personalProbe.output?.owner?.orgs?.[0]?.id).toBe("notion-workspace:ws-personal")
    } finally {
      await host.close()
      await rm(project, { recursive: true, force: true })
    }
  })

  test("replays a dropped page-delete reply once on a disposable copy, then recovers and refuses cursors after access removal", { timeout: 120_000 }, async () => {
    const firstProject = await mkdtemp(join(tmpdir(), "notion-sweep-replay-"))
    const env = freshEnv()
    const first = await startHost(firstProject, env)
    let cursor: string | undefined
    let firstPageIds: string[] = []
    try {
      const { host, session, rpc } = first
      const plan = (await rpc("plan_page_delete", session.id, { account: "work", page_id: DISPOSABLE_ID })) as {
        readonly output?: { readonly planId?: string }
      }
      const planId = plan.output?.planId
      expect(planId).toMatch(/^[A-Za-z0-9_-]{16,}$/)
      const beforeMutations = env.mutations
      const beforeChanged = env.emitted.filter((entry) => entry.event === "changed").length
      // Accept the operation, then drop the reply before repeating the same plan.
      const dropped = (await rpc("commit_page_delete", session.id, { planId })) as {
        readonly output?: { readonly output?: { readonly ok?: boolean; readonly tool?: string }; readonly trust?: string }
      }
      expect(dropped.output?.trust).toBe("untrusted")
      expect(dropped.output?.output?.ok).toBe(true)
      expect(dropped.output?.output?.tool).toBe("notion-delete-pages")
      expect(env.mutations - beforeMutations).toBe(1)
      expect(env.effects).toEqual([{ alias: "work", tool: "notion-delete-pages", target: DISPOSABLE_ID }])
      expect(env.pages.get(DISPOSABLE_ID)?.inTrash).toBe(true)
      expect(env.pages.get(DISPOSABLE_CHILD)?.inTrash).toBe(true)
      expect(env.pages.get(WORK_SHARED_ID)?.inTrash).toBe(false)
      expect(env.pages.get(WORK_SHARED_CHILD)?.inTrash).toBe(false)
      expect(env.emitted.filter((entry) => entry.event === "changed").length).toBe(beforeChanged + 2)

      // Repeat the same plan, discarding this reply too; the provider effect count and state stay at exactly one.
      const repeated = (await rpc("commit_page_delete", session.id, { planId })) as {
        readonly output?: { readonly output?: { readonly ok?: boolean; readonly answer?: unknown }; readonly trust?: string }
      }
      expect(repeated.output?.trust).toBe("untrusted")
      expect(repeated.output?.output?.ok).toBe(true)
      expect(env.mutations - beforeMutations).toBe(1)
      expect(env.effects).toHaveLength(1)
      expect(env.pages.get(DISPOSABLE_ID)?.inTrash).toBe(true)
      expect(env.pages.get(DISPOSABLE_CHILD)?.inTrash).toBe(true)
      expect(env.emitted.filter((entry) => entry.event === "changed").length).toBe(beforeChanged + 2)

      const partial = (await rpc("events_list", session.id, { account: "work", source: "pages", since: "2026-11-15", limit: 2 })) as {
        readonly output?: { readonly events?: { readonly ids?: { readonly page_id?: string } }[]; readonly cursor?: string; readonly more?: boolean }
      }
      firstPageIds = (partial.output?.events ?? []).map((event) => String(event.ids?.page_id ?? ""))
      expect(firstPageIds).toEqual([WORK_SHARED_ID, "p-work-1"])
      expect(partial.output?.more).toBe(true)
      cursor = partial.output?.cursor
      expect(cursor).toMatch(/^[A-Za-z0-9_-]+$/)
    } finally {
      await first.host.close()
      await rm(firstProject, { recursive: true, force: true })
    }

    // A fresh host process recovers the cursor without duplicating the pages already listed.
    const secondProject = await mkdtemp(join(tmpdir(), "notion-sweep-cursor-"))
    const secondEnv = freshEnv()
    const second = await startHost(secondProject, secondEnv)
    try {
      const { host, session, rpc, refuse } = second
      const recovered = (await rpc("events_list", session.id, { account: "work", cursor })) as {
        readonly output?: { readonly events?: { readonly ids?: { readonly page_id?: string } }[]; readonly cursor?: string; readonly more?: boolean }
      }
      const recoveredIds = (recovered.output?.events ?? []).map((event) => String(event.ids?.page_id ?? ""))
      expect(recoveredIds).not.toContain(WORK_SHARED_ID)
      expect(recoveredIds).not.toContain("p-work-1")
      expect(recoveredIds).toContain("p-work-2")
      expect(recovered.output?.more).toBe(false)

      // Revoke the work alias and remove its access: the recovered cursor cannot read any provider data.
      const revokePlan = (await rpc("plan_revoke", session.id, { account: "work" })) as { readonly output?: { readonly planId?: string } }
      expect(revokePlan.output?.planId).toBeTruthy()
      const revoked = (await rpc("revoke", session.id, { planId: revokePlan.output!.planId! })) as {
        readonly output?: { readonly output?: { readonly account?: string; readonly revoked?: boolean }; readonly trust?: string }
      }
      expect(revoked.output?.output).toEqual({ account: "work", revoked: true })
      expect(revoked.output?.trust).toBe("untrusted")
      secondEnv.statusByAlias.work = "needs_auth"
      const readsBefore = secondEnv.reads
      const mutationsBefore = secondEnv.mutations
      const refused = await refuse("events_list", session.id, { account: "work", cursor: recovered.output?.cursor ?? cursor })
      expect(refused.data?.code).toBe("NEEDS_SIGN_IN")
      expect(secondEnv.reads).toBe(readsBefore)
      expect(secondEnv.mutations).toBe(mutationsBefore)
      // The personal alias still has its own access.
      const personal = (await rpc("events_list", session.id, { account: "personal", source: "pages", since: "2026-11-15" })) as {
        readonly output?: { readonly account?: string; readonly events?: unknown[] }
      }
      expect(personal.output?.account).toBe("personal")
      expect((personal.output?.events ?? []).length).toBeGreaterThan(0)
    } finally {
      await second.host.close()
      await rm(secondProject, { recursive: true, force: true })
    }
  })
})
