import { describe, expect, test } from "vitest"
import { DYNAMIC_ACCOUNTS_STORAGE_KEY } from "@we-the-rebel-alliance/plugin-contract/accounts"
import { registerNotionAccounts } from "../../src/accounts.ts"
import { manifest } from "../../src/manifest.ts"

function makeStorage() {
  const data = new Map<string, unknown>()
  return {
    data,
    get: async (key: string) => data.get(key),
    set: async (key: string, value: unknown) => {
      data.set(key, value)
    },
  }
}

function fakeContext(existing: Record<string, unknown> = {}) {
  const servers = new Map<string, unknown>(Object.entries(existing))
  const sets: [string, unknown][] = []
  const removals: string[] = []
  let mcpReloads = 0
  const storage = makeStorage()
  const ctx = {
    storage,
    mcp: {
      reload: async () => {
        mcpReloads += 1
      },
      transform: async (callback: (editor: unknown) => void) => {
        await callback({
          get: (name: string) => servers.get(name),
          set: (name: string, config: unknown) => {
            servers.set(name, config)
            sets.push([name, config])
          },
          remove: (name: string) => {
            servers.delete(name)
            removals.push(name)
          },
        })
        return { dispose: async () => {} }
      },
    },
    integration: {
      transform: async (callback: (editor: unknown) => void) => {
        await callback({ update: () => {}, method: { update: () => {} } })
        return { dispose: async () => {} }
      },
    },
  }
  return {
    ctx: ctx as never,
    sets,
    removals,
    servers,
    storage,
    get mcpReloads() {
      return mcpReloads
    },
  }
}

const remote = (url: string, oauth: unknown = { scope: "default" }) => ({ type: "remote", url, oauth })

describe("account registration and the user's own notion entry", () => {
  test("registers notion for the default alias when the person has no entry", async () => {
    const fake = fakeContext()
    const result = await registerNotionAccounts(fake.ctx, manifest, {})
    expect(result.aliases).toEqual(["default"])
    expect(result.registered).toEqual(["default"])
    expect(result.source).toBeUndefined()
    expect(fake.sets.map(([name]) => name)).toEqual(["notion"])
    expect(fake.sets[0]?.[1]).toMatchObject({ type: "remote", url: "https://mcp.notion.com/mcp", oauth: { scope: "default" } })
  })

  test("adopts the person's own entry at Notion's URL and registers nothing for it", async () => {
    const fake = fakeContext({ notion: remote("https://mcp.notion.com/mcp", false) })
    const result = await registerNotionAccounts(fake.ctx, manifest, {})
    expect(result.source).toMatchObject({ type: "adopted", signIn: "own" })
    expect(result.registered).toEqual([])
    expect(fake.sets).toEqual([])
    expect(result.owned("default")).toBe(true)
  })

  test("reports another URL as a conflict, hides its path, and leaves it alone", async () => {
    const fake = fakeContext({ notion: remote("https://another.example.com/mcp?token=secret") })
    const result = await registerNotionAccounts(fake.ctx, manifest, {})
    expect(result.source).toMatchObject({ type: "conflict", url: "https://another.example.com/…" })
    expect(result.registered).toEqual([])
    expect(fake.sets).toEqual([])
    expect(result.owned("default")).toBe(false)
    expect(JSON.stringify(result)).not.toContain("token=secret")
  })

  test("reports a local command as a conflict", async () => {
    const fake = fakeContext({ notion: { type: "local", command: ["a-server"] } })
    const result = await registerNotionAccounts(fake.ctx, manifest, {})
    expect(result.source).toMatchObject({ type: "conflict", url: "a local command" })
    expect(fake.sets).toEqual([])
    expect(result.owned("default")).toBe(false)
  })

  test("fails closed when the person's notion entry cannot be read", async () => {
    let transforms = 0
    const ctx = {
      storage: makeStorage(),
      mcp: {
        transform: async () => {
          transforms += 1
          throw new Error("the MCP configuration is unreadable")
        },
      },
      integration: {
        transform: async () => ({ dispose: async () => {} }),
      },
    }
    const result = await registerNotionAccounts(ctx as never, manifest, {})
    expect(result.registered).toEqual([])
    expect(result.problems[0]).toContain("UNAVAILABLE")
    expect(result.problems[0]).toContain("mcp.servers.notion")
    expect(transforms).toBe(1)
  })

  test("registers one server per alias, and preserves an adopted or conflicting root server during dynamic add/remove", async () => {
    const fake = fakeContext()
    const options = { accounts: { work: {}, personal: {} } }
    const result = await registerNotionAccounts(fake.ctx, manifest, options)
    expect(result.registered).toEqual(["work", "personal"])
    expect(fake.sets.map(([name]) => name)).toEqual(["notion-work", "notion-personal"])

    const adopted = fakeContext({ notion: remote("https://mcp.notion.com/mcp") })
    const mixed = await registerNotionAccounts(adopted.ctx, manifest, options)
    expect(mixed.source).toMatchObject({ type: "adopted" })
    expect(mixed.registered).toEqual(["work", "personal"])
    expect(adopted.sets.map(([name]) => name)).toEqual(["notion-work", "notion-personal"])

    const added = await mixed.add({ label: "Second Workspace", ownerId: "notion:u-two" })
    expect(added.ok).toBe(true)
    if (!added.ok) return
    expect(adopted.servers.has("notion")).toBe(true)
    expect(adopted.servers.has(`notion-${added.value.alias}`)).toBe(true)
    expect(adopted.storage.data.has(DYNAMIC_ACCOUNTS_STORAGE_KEY)).toBe(true)
    expect(mixed.owned("default")).toBe(true)
    expect(mixed.owned(added.value.alias)).toBe(true)
  })

  test("uses server-name ownership without overwriting a conflicting root entry when adding a dynamic account", async () => {
    const fake = fakeContext({ notion: remote("https://other.example.com/mcp") })
    const setup = await registerNotionAccounts(fake.ctx, manifest, {})
    expect(setup.source?.type).toBe("conflict")
    expect(setup.owned("default")).toBe(false)
    expect(fake.sets).toEqual([])

    const added = await setup.add({ label: "Work" })
    expect(added.ok).toBe(true)
    if (!added.ok) return
    expect(setup.owned(added.value.alias)).toBe(true)
    expect(fake.servers.get("notion")).toEqual(remote("https://other.example.com/mcp"))
    expect(fake.servers.has(`notion-${added.value.alias}`)).toBe(true)
    expect(setup.serverToAlias().get(`notion-${added.value.alias}`)).toBe(added.value.alias)
  })
})
