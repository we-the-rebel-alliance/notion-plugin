/**
 * OAuth client options for Notion's remote MCP server.
 *
 * When `options.oauth` configures `clientId` alongside `redirectUri`, both `client_id` and `redirect_uri` are
 * forwarded via `plugin-contract`'s `openCodeOAuthConfig(checked.value)`. Without `clientId`, only `redirect_uri` is
 * forwarded (dynamic client registration). `clientSecret` / `client_secret` are always refused, and legacy
 * `callbackPort` / loopback redirects / `NOTION_OAUTH_*` environment variables remain supported without handing
 * `callbackPort` to `plugin-contract`.
 */
import { readFileSync } from "node:fs"
import { afterEach, beforeEach, describe, expect, test } from "vitest"
import { registerNotionAccounts } from "../../src/accounts.ts"
import { manifest } from "../../src/manifest.ts"
import { OAUTH_PORT_ENV, OAUTH_REDIRECT_ENV, oauthConfigFrom } from "../../src/oauth.ts"
import { serverConfig } from "../../src/provider/server.ts"

const REDIRECT = "https://app.example/connected"
const CLIENT_ID = "https://app.example/oauth/client.json"
const MCP_URL = "https://mcp.notion.com/mcp"

const SAVED_ENV: Record<string, string | undefined> = {}
const ENV_KEYS = [OAUTH_REDIRECT_ENV, OAUTH_PORT_ENV] as const

beforeEach(() => {
  for (const key of ENV_KEYS) {
    SAVED_ENV[key] = process.env[key]
    delete process.env[key]
  }
})
afterEach(() => {
  for (const key of ENV_KEYS) {
    if (SAVED_ENV[key] === undefined) delete process.env[key]
    else process.env[key] = SAVED_ENV[key]
  }
})

function fakeContext() {
  const servers = new Map<string, unknown>()
  const sets: [string, unknown][] = []
  const data = new Map<string, unknown>()
  const ctx = {
    storage: {
      get: async (key: string) => data.get(key),
      set: async (key: string, value: unknown) => {
        data.set(key, value)
      },
    },
    mcp: {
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
      transform: async (callback: (editor: unknown) => void) => {
        await callback({ update: () => {}, method: { update: () => {} } })
        return { dispose: async () => {} }
      },
    },
  }
  return { ctx: ctx as never, sets, servers }
}

describe("options.oauth validation (clientId + redirectUri forwarding + legacy compatibility)", () => {
  test("absent oauth and empty env keep scope alone", async () => {
    expect(oauthConfigFrom({}, undefined, {})).toBeUndefined()
    expect(serverConfig()).toEqual({ type: "remote", url: MCP_URL, oauth: { scope: "default" } })
    const fake = fakeContext()
    const result = await registerNotionAccounts(fake.ctx, manifest, {})
    expect(result.problems).toEqual([])
    expect(fake.sets).toEqual([["notion", { type: "remote", url: MCP_URL, oauth: { scope: "default" } }]])
  })

  test("forwards both client_id and redirect_uri when options.oauth sets clientId and redirectUri", async () => {
    const options = { oauth: { redirectUri: REDIRECT, clientId: CLIENT_ID } }
    const resolved = oauthConfigFrom(options, undefined, {})
    expect(resolved).toEqual({ client_id: CLIENT_ID, redirect_uri: REDIRECT })
    expect("client_secret" in (resolved ?? {})).toBe(false)
    expect("callback_port" in (resolved ?? {})).toBe(false)

    const fake = fakeContext()
    const result = await registerNotionAccounts(fake.ctx, manifest, {
      ...options,
      accounts: { work: {}, personal: {} },
    })
    expect(result.problems).toEqual([])
    expect(fake.sets).toEqual([
      ["notion-work", { type: "remote", url: MCP_URL, oauth: { scope: "default", client_id: CLIENT_ID, redirect_uri: REDIRECT } }],
      ["notion-personal", { type: "remote", url: MCP_URL, oauth: { scope: "default", client_id: CLIENT_ID, redirect_uri: REDIRECT } }],
    ])
    for (const [, config] of fake.sets) {
      const oauth = (config as { oauth: Record<string, unknown> }).oauth
      expect(oauth["client_id"]).toBe(CLIENT_ID)
      expect(oauth["redirect_uri"]).toBe(REDIRECT)
      expect("client_secret" in oauth).toBe(false)
    }
  })

  test("forwards only redirect_uri when options.oauth omits clientId", async () => {
    const options = { oauth: { redirectUri: REDIRECT } }
    const resolved = oauthConfigFrom(options, undefined, {})
    expect(resolved).toEqual({ redirect_uri: REDIRECT })
    expect("client_id" in (resolved ?? {})).toBe(false)
    expect("client_secret" in (resolved ?? {})).toBe(false)
    expect("callback_port" in (resolved ?? {})).toBe(false)

    const fake = fakeContext()
    const result = await registerNotionAccounts(fake.ctx, manifest, {
      ...options,
      accounts: { work: {} },
    })
    expect(result.problems).toEqual([])
    expect(fake.sets).toEqual([
      ["notion-work", { type: "remote", url: MCP_URL, oauth: { scope: "default", redirect_uri: REDIRECT } }],
    ])
    const first = fake.sets[0]
    expect(first).toBeDefined()
    const oauth = (first![1] as { oauth: Record<string, unknown> }).oauth
    expect(oauth["redirect_uri"]).toBe(REDIRECT)
    expect("client_id" in oauth).toBe(false)
    expect("client_secret" in oauth).toBe(false)
  })

  test("preserves legacy callbackPort without redirectUri and without failing the contract check", async () => {
    const fake = fakeContext()
    const result = await registerNotionAccounts(fake.ctx, manifest, { oauth: { callbackPort: 1455 } })
    expect(result.problems).toEqual([])
    expect(fake.sets).toEqual([
      ["notion", { type: "remote", url: MCP_URL, oauth: { scope: "default", callback_port: 1455 } }],
    ])
    const first = fake.sets[0]
    expect(first).toBeDefined()
    const oauth = (first![1] as { oauth: Record<string, unknown> }).oauth
    expect("client_id" in oauth).toBe(false)
    expect("client_secret" in oauth).toBe(false)
  })

  test("preserves legacy redirectUri + callbackPort and legacy env vars with alias > top-level > env precedence", async () => {
    process.env[OAUTH_REDIRECT_ENV] = "https://env.example/connected"
    process.env[OAUTH_PORT_ENV] = "1455"

    expect(oauthConfigFrom({})).toEqual({ redirect_uri: "https://env.example/connected", callback_port: 1455 })
    expect(oauthConfigFrom({ oauth: { redirectUri: REDIRECT, callbackPort: 8765, clientId: CLIENT_ID } })).toEqual({
      client_id: CLIENT_ID,
      redirect_uri: REDIRECT,
      callback_port: 8765,
    })

    const fake = fakeContext()
    const result = await registerNotionAccounts(fake.ctx, manifest, {
      oauth: { redirectUri: REDIRECT, callbackPort: 8765 },
      accounts: {
        org: { oauth: { redirectUri: "http://127.0.0.1:9001/callback", callbackPort: 9001 } },
        plain: {},
      },
    })
    expect(result.problems).toEqual([])
    expect(fake.sets).toEqual([
      ["notion-org", { type: "remote", url: MCP_URL, oauth: { scope: "default", redirect_uri: "http://127.0.0.1:9001/callback", callback_port: 9001 } }],
      ["notion-plain", { type: "remote", url: MCP_URL, oauth: { scope: "default", redirect_uri: REDIRECT, callback_port: 8765 } }],
    ])
  })

  test("rejects clientSecret, client_secret, invalid clientId, invalid ports, invalid redirect URIs and unknown keys", () => {
    const cases: readonly [Record<string, unknown>, RegExp][] = [
      [{ oauth: { redirectUri: REDIRECT, clientSecret: "secret" } }, /clientSecret/],
      [{ oauth: { redirectUri: REDIRECT, client_secret: "" } }, /client_secret/],
      [{ oauth: { redirectUri: REDIRECT, clientId: "" } }, /clientId/],
      [{ oauth: { redirectUri: REDIRECT, clientId: "http://app.example/oauth/client.json" } }, /https/],
      [{ oauth: { redirectUri: REDIRECT, clientId: `${CLIENT_ID}?a=1` } }, /query/],
      [{ oauth: { callbackPort: 0 } }, /callbackPort/],
      [{ oauth: { callbackPort: 65_536 } }, /callbackPort/],
      [{ oauth: { callbackPort: 1455.5 } }, /callbackPort/],
      [{ oauth: { redirectUri: "ftp://app.example/connected" } }, /https/],
      [{ oauth: { redirectUri: "http://app.example/connected" } }, /https/],
      [{ oauth: { redirectUri: "https://app.example:8443/connected" } }, /port/],
      [{ oauth: { redirectUri: `${REDIRECT}?a=1` } }, /query/],
      [{ oauth: { redirectUri: `${REDIRECT}#frag` } }, /fragment/],
      [{ oauth: { redirectUri: REDIRECT, extra: true } }, /extra/],
    ]
    for (const [options, expected] of cases) {
      expect(() => oauthConfigFrom(options, undefined, {})).toThrow(expected)
    }
  })

  test("invalid options.oauth registers no server at all", async () => {
    const fake = fakeContext()
    const result = await registerNotionAccounts(fake.ctx, manifest, {
      oauth: { redirectUri: REDIRECT, client_secret: "" },
    })
    expect(fake.sets).toEqual([])
    expect(result.registered).toEqual([])
    expect(result.problems[0]).toMatch(/OPTIONS_INVALID.*client_secret/)
  })
})

test("the connection screen describes only the requested Notion scope", () => {
  const file = new URL("../../presentation.v1.json", import.meta.url)
  const { connection } = JSON.parse(readFileSync(file, "utf8"))
  const scopes = (serverConfig() as { oauth: { scope: string } }).oauth.scope.split(" ")
  expect(Object.keys(connection.scopeDescriptions).sort()).toEqual(scopes.sort())
})
