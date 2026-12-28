import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { DYNAMIC_ACCOUNTS_STORAGE_KEY, accountsOf } from "@we-the-rebel-alliance/plugin-contract/accounts"
import { refusalOf } from "@we-the-rebel-alliance/plugin-contract/register"
import { describe, expect, test } from "vitest"
import { registerNotionAccounts } from "../../src/accounts.ts"
import { ACCOUNTS_ADD_CLOSED_SCHEMA, accountsAddHandler } from "../../src/handlers/accounts-manage.ts"
import { manifest } from "../../src/manifest.ts"
import { oauthConfigFrom } from "../../src/oauth.ts"
import { methodCall } from "../support/call.ts"

const MCP_URL = "https://mcp.notion.com/mcp"
const REDIRECT_HTTPS = "https://app.example/connected"
const CLIENT_ID_HTTPS = "https://app.example/oauth/client.json"

function fakeContext(initialStorage?: unknown) {
  const servers = new Map<string, unknown>()
  const sets: [string, unknown][] = []
  const storageData = new Map<string, unknown>()
  let storageWrites = 0
  if (initialStorage !== undefined) {
    storageData.set(DYNAMIC_ACCOUNTS_STORAGE_KEY, initialStorage)
  }
  const ctx = {
    storage: {
      get: async (key: string) => storageData.get(key),
      set: async (key: string, value: unknown) => {
        storageWrites += 1
        storageData.set(key, value)
      },
    },
    mcp: {
      reload: async () => {},
      transform: async (callback: (editor: unknown) => void) => {
        await callback({
          get: (name: string) => servers.get(name),
          set: (name: string, config: unknown) => {
            servers.set(name, config)
            sets.push([name, config])
          },
          remove: (name: string) => {
            servers.delete(name)
          },
        })
        return { dispose: async () => {} }
      },
    },
    integration: {
      reload: async () => {},
      transform: async (callback: (editor: unknown) => void) => {
        await callback({ update: () => {}, method: { update: () => {} } })
        return { dispose: async () => {} }
      },
    },
  }
  return {
    ctx: ctx as never,
    servers,
    sets,
    storageData,
    get storageWrites() {
      return storageWrites
    },
  }
}

async function withLoopbackListener<T>(run: (url: string, hits: () => number) => Promise<T>): Promise<T> {
  let count = 0
  const server = createServer((_req, res) => {
    count += 1
    res.writeHead(204)
    res.end()
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const { port } = server.address() as AddressInfo
  try {
    return await run(`http://127.0.0.1:${port}`, () => count)
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
}

describe("closed account profiles for accounts_add", () => {
  test("manifest and handler declare an empty closed profile schema", () => {
    const options = manifest.options as { properties?: { accounts?: { additionalProperties?: unknown } } }
    expect(options.properties?.accounts?.additionalProperties).toMatchObject({
      type: "object",
      properties: {},
      additionalProperties: false,
    })
    expect(manifest.accounts?.profile).toEqual({ $ref: "#/options/properties/accounts/additionalProperties" })

    const addInput = manifest.methods["accounts_add"]?.input as { properties?: { profile?: unknown } }
    expect(addInput.properties?.profile).toMatchObject({
      type: "object",
      properties: {},
      additionalProperties: false,
    })
    expect(ACCOUNTS_ADD_CLOSED_SCHEMA).toEqual(manifest.methods["accounts_add"]?.input)
  })

  test("accounts_add refuses oauth URLs and other profile fields with zero hits to a loopback listener", async () => {
    await withLoopbackListener(async (baseUrl, hits) => {
      const fake = fakeContext()
      const setup = await registerNotionAccounts(fake.ctx, manifest, {})
      const handler = accountsAddHandler({ add: (input) => setup.add(input) })

      const rejectedProfiles: readonly unknown[] = [
        { oauth: { redirectUri: `${baseUrl}/callback` } },
        { oauth: { redirectUri: "https://example.invalid/callback" } },
        { oauth: { clientId: `${baseUrl}/client.json` } },
        { oauth: { clientId: "https://example.invalid/client.json" } },
        { oauth: { callbackPort: 9001 } },
        { oauth: {} },
        { host: "127.0.0.1:9001" },
        { url: `${baseUrl}/mcp` },
        { redirectUri: `${baseUrl}/callback` },
        { clientId: `${baseUrl}/client.json` },
        { path: "/tmp/example" },
        { bucket: "gs://example-bucket" },
        { profile: "default" },
        { command: "id" },
        { tokenEnv: "EXAMPLE_TOKEN" },
        JSON.parse('{"__proto__":{"polluted":true}}'),
        "not-an-object",
      ]

      for (const profile of rejectedProfiles) {
        await expect(handler.run({ alias: "work", profile }, methodCall("default"))).rejects.toSatisfy(
          (error: unknown) => refusalOf(error)?.code === "INPUT_INVALID",
        )
        if (typeof profile === "object" && profile !== null && !Array.isArray(profile)) {
          const direct = await setup.add({ alias: "work", profile: profile as Readonly<Record<string, unknown>> })
          expect(direct.ok).toBe(false)
          if (!direct.ok) expect(direct.code).toBe("ACCOUNT_INVALID")
        }
      }

      expect(fake.storageWrites).toBe(0)
      expect(fake.servers.has("notion-work")).toBe(false)
      expect(hits()).toBe(0)

      // Omitted profile and empty profile object continue to succeed.
      const emptyProfile = await handler.run({ alias: "empty", profile: {} }, methodCall("default"))
      expect(emptyProfile).toMatchObject({ alias: "empty", name: "notion-empty", problems: [] })
      const omittedProfile = await handler.run({ alias: "plain" }, methodCall("default"))
      expect(omittedProfile).toMatchObject({ alias: "plain", name: "notion-plain", problems: [] })
      expect(hits()).toBe(0)
    })
  })

  test("top-level options.oauth forwards redirectUri, clientId and callbackPort unchanged", async () => {
    const options = {
      oauth: {
        redirectUri: REDIRECT_HTTPS,
        clientId: CLIENT_ID_HTTPS,
        callbackPort: 8765,
      },
      accounts: { work: {}, personal: {} },
    }
    expect(oauthConfigFrom(options, {})).toEqual({
      client_id: CLIENT_ID_HTTPS,
      redirect_uri: REDIRECT_HTTPS,
      callback_port: 8765,
    })

    const fake = fakeContext()
    const setup = await registerNotionAccounts(fake.ctx, manifest, options)
    expect(setup.problems).toEqual([])
    expect(fake.sets).toEqual([
      ["notion-work", { type: "remote", url: MCP_URL, oauth: { scope: "default", client_id: CLIENT_ID_HTTPS, redirect_uri: REDIRECT_HTTPS, callback_port: 8765 } }],
      ["notion-personal", { type: "remote", url: MCP_URL, oauth: { scope: "default", client_id: CLIENT_ID_HTTPS, redirect_uri: REDIRECT_HTTPS, callback_port: 8765 } }],
    ])

    const added = await setup.add({ alias: "extra", profile: {} })
    expect(added.ok).toBe(true)
    expect(fake.servers.get("notion-extra")).toEqual({
      type: "remote",
      url: MCP_URL,
      oauth: { scope: "default", client_id: CLIENT_ID_HTTPS, redirect_uri: REDIRECT_HTTPS, callback_port: 8765 },
    })
  })

  test("reports an existing stored account with a disallowed field without deleting or loading it", async () => {
    await withLoopbackListener(async (baseUrl, hits) => {
      const stored = [
        {
          alias: "legacy",
          profile: {
            oauth: {
              redirectUri: `${baseUrl}/callback`,
              clientId: `${baseUrl}/client.json`,
            },
          },
          label: "Legacy workspace",
          addedAt: "2026-12-27T00:00:00.000Z",
        },
      ]
      const snapshot = structuredClone(stored)
      const fake = fakeContext(stored)

      const setup = await registerNotionAccounts(fake.ctx, manifest, {})
      expect(setup.problems.some((problem) => problem.includes("accounts.dynamic.v1[0].profile.oauth"))).toBe(true)
      expect(setup.problems.join(" ")).not.toContain(baseUrl)
      expect(setup.aliases).not.toContain("legacy")
      expect(fake.servers.has("notion-legacy")).toBe(false)
      expect(fake.storageData.get(DYNAMIC_ACCOUNTS_STORAGE_KEY)).toEqual(snapshot)
      expect(fake.storageWrites).toBe(0)

      // Adding another account refuses to overwrite the existing stored record.
      const added = await setup.add({ alias: "fresh" })
      expect(added.ok).toBe(false)
      if (!added.ok) expect(added.code).toBe("ACCOUNT_INVALID")
      expect(fake.storageData.get(DYNAMIC_ACCOUNTS_STORAGE_KEY)).toEqual(snapshot)
      expect(fake.storageWrites).toBe(0)
      expect(hits()).toBe(0)
    })
  })

  test("static options.accounts.<alias>.oauth is refused", async () => {
    const options = {
      accounts: {
        work: { oauth: { redirectUri: REDIRECT_HTTPS } },
      },
    }
    const plan = accountsOf(manifest, options)
    expect(plan.ok).toBe(false)
    if (!plan.ok) {
      expect(plan.problems.join(" ")).toContain("options.accounts.work.oauth")
    }

    const fake = fakeContext()
    const setup = await registerNotionAccounts(fake.ctx, manifest, options)
    expect(setup.registered).toEqual([])
    expect(fake.sets).toEqual([])
    expect(setup.problems.join(" ")).toContain("options.accounts.work.oauth")
  })
})
