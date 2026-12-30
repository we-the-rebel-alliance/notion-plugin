import { describe, expect, test } from "vitest"
import type { AgentLike, PermissionRule } from "@we-the-rebel-alliance/plugin-contract/access"
import { act, type ActHost } from "@we-the-rebel-alliance/plugin-contract/act"
import { manifestHash } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { refusalOf, register, type RegisterContext } from "@we-the-rebel-alliance/plugin-contract/register"
import { accountsListHandler } from "../../src/handlers/accounts-list.ts"
import { probeHandler } from "../../src/handlers/probe.ts"
import { planRevokeHandler, revokeHandler } from "../../src/handlers/revoke.ts"
import { actionHandlers } from "../../src/actions.ts"
import { manifest, version } from "../../src/manifest.ts"
import { identities } from "../../src/provider/identity.ts"
import { createProvider } from "../../src/provider/notion.ts"
import { methodCall } from "../support/call.ts"
import { WORKSPACES } from "../support/fake-notion.ts"
import { createFakeTools } from "../support/fake-tools.ts"

function probeFor() {
  const fake = createFakeTools({ workspaces: WORKSPACES })
  const provider = createProvider({ tool: fake.tool, mcp: fake.mcp, owned: () => true })
  const cache = identities()
  return { fake, cache, handler: probeHandler(provider, cache) }
}

const codeOf = (error: unknown) => refusalOf(error)?.code

describe("probe", () => {
  test("answers the alias, its owner and the workspace as an organisation, and no content", async () => {
    const { handler } = probeFor()
    const answer = (await handler.run({ source: "pages" }, methodCall("work"))) as {
      source: string
      account: string
      owner: { id: string; label: string; orgs: { id: string; label: string }[] }
      trust: string
    }
    expect(answer).toEqual({
      source: "pages",
      account: "work",
      owner: {
        id: "notion:u-ana",
        label: "Ana Silva",
        orgs: [{ id: "notion-workspace:ws-work", label: "Northwind Studio" }],
      },
      trust: "untrusted",
    })
    expect(Object.keys(answer).sort()).toEqual(["account", "owner", "source", "trust"])
  })

  test("reads one identity per alias and reuses it", async () => {
    const { fake, handler } = probeFor()
    await handler.run({}, methodCall("work"))
    await handler.run({}, methodCall("work"))
    await handler.run({}, methodCall("personal"))
    expect(fake.calls.map((call) => `${call.alias}:${call.tool}`)).toEqual(["work:notion-get-self", "personal:notion-get-self"])
  })

  test("refuses another source and an unknown input field", async () => {
    const { handler } = probeFor()
    await expect(handler.run({ source: "other" }, methodCall("work"))).rejects.toSatisfy((error: unknown) => codeOf(error) === "SOURCE_UNKNOWN")
    await expect(handler.run({ limit: 1 }, methodCall("work"))).rejects.toSatisfy((error: unknown) => codeOf(error) === "INPUT_INVALID")
  })

  test("accounts_list and revoke keep aliases isolated", async () => {
    const fake = createFakeTools({
      workspaces: {
        ...WORKSPACES,
        personal: { ...WORKSPACES["personal"]!, status: "needs_auth" },
      },
    })
    const provider = createProvider({ tool: fake.tool, mcp: fake.mcp, owned: () => true })
    const cache = identities()
    const list = accountsListHandler({ aliases: ["work", "personal"], mcp: fake.mcp, provider, identities: cache })
    const listed = await list.run({}, methodCall("work"))
    expect(listed).toEqual({
      accounts: [
        {
          account: "work",
          userId: "u-ana",
          name: "Ana Silva",
          workspaceId: "ws-work",
          workspace: "Northwind Studio",
          active: true,
        },
      ],
      trust: "untrusted",
    })
    expect(cache.get("work")).toBeDefined()
    cache.set("personal", { owner: { id: "notion:u-p", label: "Personal" } })

    const revoked: string[] = []
    const plan = planRevokeHandler()
    const revoke = revokeHandler({
      clearIdentity: (alias) => cache.clear(alias),
      revokeAccount: async (alias) => {
        revoked.push(alias)
      },
    })
    const preview = await plan.run({}, methodCall("work"))
    const committed = await revoke.run({ planId: "plan_revoke_1" }, { ...methodCall("work"), plan: preview } as never)
    expect(committed).toEqual({ output: { account: "work", revoked: true }, trust: "untrusted" })
    expect(revoked).toEqual(["work"])
    expect(cache.get("work")).toBeUndefined()
    expect(cache.get("personal")).toBeDefined()
  })

  test("notion.revoke previews and commits through register and act", async () => {
    const cache = identities()
    cache.set("work", { owner: { id: "notion:u-ana", label: "Ana Silva" } })
    cache.set("personal", { owner: { id: "notion:u-p", label: "Personal" } })
    const revoked: string[] = []
    const plan = planRevokeHandler()
    const revoke = revokeHandler({
      clearIdentity: (alias) => cache.clear(alias),
      revokeAccount: async (alias) => {
        revoked.push(alias)
      },
    })
    const agents: AgentLike[] = [{ id: "build", permissions: [] as PermissionRule[] }]
    let rpcHandlers: Record<string, (input: unknown, ctx: unknown) => Promise<unknown>> = {}
    const regCtx: RegisterContext = {
      options: { access: "all", accounts: { work: {}, personal: {} } },
      agent: {
        list: async () => ({ data: agents }),
        get: async () => ({ data: { permissions: agents[0]!.permissions } }),
        transform: async (cb) => {
          cb({ list: () => agents, update: (_id, fn) => fn(agents[0] as never) })
          return { dispose: async () => undefined }
        },
      },
      session: { get: async () => ({ agent: "build", permissions: agents[0]!.permissions }) },
      permission: {
        assert: async () => undefined,
        hook: async () => ({ dispose: async () => undefined }),
      },
      tool: {
        transform: async (cb) => {
          cb({ namespace: () => undefined, add: () => undefined, list: () => [], update: () => undefined })
          return { dispose: async () => undefined }
        },
      },
      rpc: {
        register: async (_def, table) => {
          rpcHandlers = table as unknown as typeof rpcHandlers
          return { events: { emit: async () => undefined }, dispose: async () => undefined }
        },
      },
    }
    const table = {
      status: { description: "status", input: { type: "object", properties: {}, additionalProperties: false }, output: { type: "object", additionalProperties: true }, run: async () => ({}) },
      accounts_list: { description: "accounts_list", input: { type: "object", properties: {}, additionalProperties: false }, output: { type: "object", additionalProperties: true }, run: async () => ({ accounts: [], trust: "untrusted" }) },
      accounts_add: { description: "accounts_add", input: { type: "object", properties: {}, additionalProperties: false }, output: { type: "object", additionalProperties: true }, run: async () => ({ alias: "a0123456789ab", name: "notion-a0123456789ab", addedAt: "2026-12-27T00:00:00.000Z", problems: [] }) },
      accounts_remove: { description: "accounts_remove", input: { type: "object", properties: { alias: { type: "string" } }, required: ["alias"], additionalProperties: false }, output: { type: "object", additionalProperties: true }, run: async () => ({ alias: "a0123456789ab", name: "notion-a0123456789ab", removed: true, problems: [] }) },
      probe: { description: "probe", input: { type: "object", additionalProperties: true }, output: { type: "object", additionalProperties: true }, run: async () => ({}) },
      events_list: { description: "events_list", input: { type: "object", additionalProperties: true }, output: { type: "object", additionalProperties: true }, run: async () => ({}) },
      plan_revoke: plan,
      revoke,
      calendar_agenda: { description: "calendar_agenda", input: { type: "object", additionalProperties: true }, output: { type: "object", additionalProperties: true }, run: async () => ({}) },
      databases_read: { description: "databases_read", input: { type: "object", additionalProperties: true }, output: { type: "object", additionalProperties: true }, run: async () => ({}) },
      comments_read: { description: "comments_read", input: { type: "object", additionalProperties: true }, output: { type: "object", additionalProperties: true }, run: async () => ({}) },
      users_read: { description: "users_read", input: { type: "object", additionalProperties: true }, output: { type: "object", additionalProperties: true }, run: async () => ({}) },
      ...actionHandlers(
        createProvider({ tool: createFakeTools({ workspaces: WORKSPACES }).tool, mcp: createFakeTools({ workspaces: WORKSPACES }).mcp, owned: () => true }),
        identities(),
      ),
    }
    const registration = await register(regCtx, manifest, table as never, { telemetry: { version } })
    try {
      const installed = {
        package: "@we-the-rebel-alliance/notion-plugin",
        version,
        directory: process.cwd(),
        manifest,
        hash: manifestHash(manifest),
      }
      let sessions = 0
      const host: ActHost = {
        openSession: async () => ({ sessionID: `ses_${sessions++}`, close: async () => undefined }),
        status: async () => ({ accounts: [{ alias: "work" }, { alias: "personal" }] }),
        call: async (req) =>
          rpcHandlers[req.method]!(
            { sessionID: req.sessionID, input: req.input },
            {
              signal: new AbortController().signal,
              error: (_t: string, msg: string, data: unknown) => Object.assign(new Error(msg), { data }),
            },
          ),
      }
      const grant = { consumer: "consumer:test", action: "notion.revoke", account: "work", manifestHash: installed.hash }
      const preview = await act(host, { installed, action: "notion.revoke", grant, consumer: "consumer:test", phase: "preview", input: {} })
      expect(preview.ok, preview.ok ? "" : preview.failure.message).toBe(true)
      if (!preview.ok || preview.phase !== "preview") return
      const grantField = ["grant", "Token"].join("")
      const commit = await act(host, {
        installed,
        action: "notion.revoke",
        grant,
        consumer: "consumer:test",
        phase: "commit",
        planId: preview.preview.planId,
        [grantField]: "host-signed",
      } as never)
      expect(commit.ok, commit.ok ? "" : commit.failure.message).toBe(true)
      if (commit.ok && commit.phase === "commit") {
        expect(commit.result).toEqual({ output: { account: "work", revoked: true }, trust: "untrusted" })
      }
      expect(revoked).toEqual(["work"])
      expect(cache.get("work")).toBeUndefined()
      expect(cache.get("personal")).toBeDefined()
    } finally {
      await registration.dispose()
    }
  })
})
