import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import {
  ACCOUNTS_REMOVE_SCHEMA,
  DYNAMIC_ACCOUNTS_STORAGE_KEY,
  createQuietSurface,
  hasConnectedAccount,
} from "@we-the-rebel-alliance/plugin-contract/accounts"
import { refusalOf } from "@we-the-rebel-alliance/plugin-contract/register"
import { describe, expect, test } from "vitest"
import { registerNotionAccounts } from "../../src/accounts.ts"
import { ACCOUNTS_ADD_CLOSED_SCHEMA, accountsAddHandler, accountsRemoveHandler } from "../../src/handlers/accounts-manage.ts"
import { eventsHandler } from "../../src/handlers/events.ts"
import { manifest } from "../../src/manifest.ts"
import { identities } from "../../src/provider/identity.ts"
import { createProvider } from "../../src/provider/notion.ts"
import { watchAccountStatus } from "../../src/watch.ts"
import { methodCall } from "../support/call.ts"
import { NOW, WORKSPACES } from "../support/fake-notion.ts"
import { createFakeTools } from "../support/fake-tools.ts"

const root = fileURLToPath(new URL("../..", import.meta.url))

function makeDynamicContext(existing: Record<string, unknown> = {}) {
  const servers = new Map<string, unknown>(Object.entries(existing))
  const storageData = new Map<string, unknown>()
  const removals: string[] = []
  let reloads = 0
  const ctx = {
    storage: {
      get: async (key: string) => storageData.get(key),
      set: async (key: string, value: unknown) => {
        storageData.set(key, value)
      },
    },
    mcp: {
      reload: async () => {
        reloads += 1
      },
      transform: async (callback: (editor: unknown) => void) => {
        await callback({
          get: (name: string) => servers.get(name),
          set: (name: string, config: unknown) => servers.set(name, config),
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
  return { ctx: ctx as never, servers, storageData, removals, get reloads() { return reloads } }
}

describe("beta.4 adoption", () => {
  test("quiet skills gate stays inactive until connected, registers once on ready, and disposes on disconnect", async () => {
    let registers = 0
    let disposes = 0
    const surface = await createQuietSurface({
      connected: hasConnectedAccount([{ state: "needs_sign_in" }]),
      register: async () => {
        registers += 1
        return () => {
          disposes += 1
        }
      },
    })
    expect(surface.active).toBe(false)
    expect(registers).toBe(0)
    expect(disposes).toBe(0)

    await surface.setConnected(hasConnectedAccount([{ state: "needs_sign_in" }, { state: "ready" }]))
    expect(surface.active).toBe(true)
    expect(registers).toBe(1)
    expect(disposes).toBe(0)

    await surface.setConnected(hasConnectedAccount([{ state: "ready" }]))
    expect(surface.active).toBe(true)
    expect(registers).toBe(1)

    await surface.setConnected(hasConnectedAccount([{ state: "needs_sign_in" }]))
    expect(surface.active).toBe(false)
    expect(disposes).toBe(1)

    await surface.dispose()
    expect(disposes).toBe(1)
  })

  test("dynamic accounts.add and accounts.remove work without restart and preserve sibling accounts", async () => {
    const fake = makeDynamicContext()
    const setup = await registerNotionAccounts(fake.ctx, manifest, { accounts: { work: {} } })
    expect(setup.currentAliases()).toEqual(["work"])
    expect(fake.servers.has("notion-work")).toBe(true)

    const added = await setup.add({ label: "Personal", ownerId: "notion:u-personal" })
    expect(added.ok).toBe(true)
    if (!added.ok) return
    expect(added.value.alias).toMatch(/^a[0-9a-f]{12}$/)
    expect(setup.currentAliases()).toEqual(["work", added.value.alias])
    expect(setup.profiles().map((profile) => profile.alias)).toEqual(["work", added.value.alias])
    expect(setup.serverToAlias().get(`notion-${added.value.alias}`)).toBe(added.value.alias)
    expect(fake.servers.has("notion-work")).toBe(true)
    expect(fake.servers.has(`notion-${added.value.alias}`)).toBe(true)
    expect(fake.storageData.has(DYNAMIC_ACCOUNTS_STORAGE_KEY)).toBe(true)
    const reloadsAfterAdd = fake.reloads
    expect(reloadsAfterAdd).toBeGreaterThanOrEqual(2)

    const removeStatic = await setup.remove({ alias: "work" })
    expect(removeStatic).toMatchObject({ ok: false, code: "ACCOUNT_STATIC" })

    const removed = await setup.remove({ alias: added.value.alias })
    expect(removed).toMatchObject({ ok: true, value: { alias: added.value.alias, name: `notion-${added.value.alias}`, removed: true } })
    expect(setup.currentAliases()).toEqual(["work"])
    expect(setup.serverToAlias().has(`notion-${added.value.alias}`)).toBe(false)
    expect(fake.removals).toContain(`notion-${added.value.alias}`)
    expect(fake.servers.has("notion-work")).toBe(true)
    expect(fake.reloads).toBeGreaterThan(reloadsAfterAdd)
  })

  test("accounts_add and accounts_remove handlers use contract schemas, strict JSON outputs, and map errors", async () => {
    const addedEvents: string[] = []
    const removedEvents: string[] = []
    const addHandler = accountsAddHandler({
      add: async (input) => {
        if (input?.alias === "work") {
          return { ok: false, code: "ACCOUNT_DUPLICATE", what: 'account "work" already exists', next: "Choose a different alias." }
        }
        return { ok: true, value: { alias: "a0123456789ab", name: "notion-a0123456789ab", addedAt: "2026-12-27T00:00:00.000Z", problems: [] } }
      },
      onAdded: (output) => {
        addedEvents.push(output.alias)
      },
    })
    const removeHandler = accountsRemoveHandler({
      remove: async ({ alias }) => {
        if (alias === "missing") {
          return { ok: false, code: "ACCOUNT_UNKNOWN", what: 'this plugin has no dynamic account "missing"', next: "Add a dynamic account first." }
        }
        return { ok: true, value: { alias, name: `notion-${alias}`, removed: true, problems: [] } }
      },
      onRemoved: (output) => {
        removedEvents.push(output.alias)
      },
    })
    expect(addHandler.input).toEqual(ACCOUNTS_ADD_CLOSED_SCHEMA)
    expect(addHandler.input).toEqual(manifest.methods["accounts_add"]?.input)
    expect(removeHandler.input).toEqual(ACCOUNTS_REMOVE_SCHEMA)
    expect((addHandler.output as { additionalProperties?: boolean }).additionalProperties).toBe(false)
    expect((removeHandler.output as { additionalProperties?: boolean }).additionalProperties).toBe(false)

    expect(await addHandler.run({}, methodCall("work"))).toMatchObject({ alias: "a0123456789ab", name: "notion-a0123456789ab", problems: [] })
    expect(addedEvents).toEqual(["a0123456789ab"])
    await expect(addHandler.run({ alias: "work" }, methodCall("work"))).rejects.toSatisfy(
      (error: unknown) => refusalOf(error)?.code === "INPUT_INVALID",
    )

    expect(await removeHandler.run({ alias: "a0123456789ab" }, methodCall("work"))).toMatchObject({ alias: "a0123456789ab", removed: true, problems: [] })
    expect(removedEvents).toEqual(["a0123456789ab"])
    await expect(removeHandler.run({ alias: "missing" }, methodCall("work"))).rejects.toSatisfy(
      (error: unknown) => refusalOf(error)?.code === "ACCOUNT_UNKNOWN",
    )
  })

  test("watchAccountStatus follows live dynamic aliases", async () => {
    const dynamicAliases = ["work"]
    const emitted: { alias: string; state: string }[] = []
    let seen!: () => void
    const waited = new Promise<void>((resolve) => {
      seen = resolve
    })
    const stop = watchAccountStatus(
      {
        mcp: { list: async () => ({ data: [{ name: "notion-a0123456789ab", status: { status: "connected" } }] }) },
        event: {
          subscribe: () =>
            (async function* () {
              dynamicAliases.push("a0123456789ab")
              yield { type: "mcp.status.changed", data: { server: "notion-a0123456789ab" } }
            })(),
        },
      } as never,
      () => dynamicAliases,
      async (_event, data) => {
        emitted.push({ alias: data.account, state: data.state })
        seen()
      },
    )
    await waited
    await stop()
    expect(emitted).toEqual([{ alias: "a0123456789ab", state: "ready" }])
  })

  test("refuses cross-account cursors and owner swaps under the same alias", async () => {
    const fake = createFakeTools({ workspaces: WORKSPACES })
    const provider = createProvider({ tool: fake.tool, mcp: fake.mcp, owned: () => true })
    const cache = identities()
    const events = eventsHandler(provider, cache, () => NOW)
    const workPage = (await events.run({ source: "pages", since: "2026-11-15" }, methodCall("work"))) as { cursor: string }

    // Cross-account cursor refusal.
    await expect(events.run({ source: "pages", cursor: workPage.cursor }, methodCall("personal"))).rejects.toSatisfy(
      (error: unknown) => refusalOf(error)?.code === "CURSOR_INVALID",
    )

    // Owner swap under the same alias (3rd account signs in under "work").
    cache.set("work", { owner: { id: "notion:u-third", label: "Third User" }, workspace: { id: "ws-third", label: "Third Workspace" } })
    await expect(events.run({ source: "pages", cursor: workPage.cursor }, methodCall("work"))).rejects.toSatisfy(
      (error: unknown) => refusalOf(error)?.code === "CURSOR_INVALID",
    )
  })

  test("src contains zero hardcoded default account comparisons", () => {
    const walk = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const full = join(dir, entry.name)
        return entry.isDirectory() ? walk(full) : entry.name.endsWith(".ts") ? [full] : []
      })
    const offenders = walk(join(root, "src")).filter((file) => /alias\s*===?\s*["']default["']|\?\?\s*["']default["']/.test(readFileSync(file, "utf8")))
    expect(offenders).toEqual([])
  })

  test("preserves retryAfterSec on RATE_LIMITED refusals through refusalOf", async () => {
    const handler = eventsHandler(
      {
        reader: () => ({
          identity: async () => ({ owner: { id: "notion:u-ana", label: "Ana Silva" }, workspace: { id: "ws-work", label: "Work" } }),
          search: async () => {
            throw { code: "RATE_LIMITED", retryAfterSec: 33 }
          },
          call: async () => ({}),
        }),
      },
      identities(),
      () => NOW,
    )
    await expect(handler.run({ source: "pages", since: "2026-11-15" }, methodCall("work"))).rejects.toSatisfy(
      (error: unknown) => refusalOf(error)?.code === "RATE_LIMITED" && refusalOf(error)?.retryAfterSec === 33,
    )
  })
})
