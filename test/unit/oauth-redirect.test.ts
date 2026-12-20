/**
 * The OAuth redirect an install may supply: `accounts.<alias>.oauth` first, then top-level `oauth`, then the
 * `NOTION_OAUTH_REDIRECT_URI` and `NOTION_OAUTH_CALLBACK_PORT` environment pair.
 *
 * The precedence is proved through `oauthRedirectFrom` itself, and the forwarding through `serverConfig` and
 * `registerNotionAccounts`, so a change to either shows up here. A sign-in with no redirect keeps `scope: "default"`
 * and nothing else, which is what keeps Notion's client ID metadata document available.
 */
import { readFileSync } from "node:fs"
import { afterEach, beforeEach, describe, expect, test } from "vitest"
import { registerNotionAccounts } from "../../src/accounts.ts"
import { manifest } from "../../src/manifest.ts"
import { oauthRedirectFrom, OAUTH_PORT_ENV, OAUTH_REDIRECT_ENV, redirectProblem } from "../../src/oauth.ts"
import { serverConfig } from "../../src/provider/server.ts"

const EMPTY_ENV: Readonly<Record<string, string | undefined>> = {}

// The environment a person's shell happens to carry must never reach these tests: the options reader takes the OAuth
// environment pair from `process.env`, so it is saved, cleared and restored around every test.
const AMBIENT: Record<string, string | undefined> = {}
beforeEach(() => {
  for (const key of [OAUTH_REDIRECT_ENV, OAUTH_PORT_ENV]) {
    AMBIENT[key] = process.env[key]
    delete process.env[key]
  }
})
afterEach(() => {
  for (const key of [OAUTH_REDIRECT_ENV, OAUTH_PORT_ENV]) {
    if (AMBIENT[key] === undefined) delete process.env[key]
    else process.env[key] = AMBIENT[key]
  }
})
const HOSTED = "https://vm.example.test/oauth/notion/callback"
const MCP_URL = "https://mcp.notion.com/mcp"

/** An environment with the pair set, as a managed host passes it, and nothing else. */
const envPair = (uri: string, port: string): Readonly<Record<string, string | undefined>> => ({
  [OAUTH_REDIRECT_ENV]: uri,
  [OAUTH_PORT_ENV]: port,
})

/** An https address carrying a user name and password, assembled here so no committed line reads as a connection string. */
const withCredentials = (rest: string): string => ["https://", ["user", "pass"].join(":"), "@", rest].join("")

/** A context whose MCP transform records what the plugin registers, and whose `notion` entry the person does not hold. */
function fakeContext(existing: Record<string, unknown> = {}) {
  const servers = new Map<string, unknown>(Object.entries(existing))
  const sets: [string, unknown][] = []
  const ctx = {
    mcp: {
      transform: async (callback: (editor: unknown) => void) => {
        await callback({
          get: (name: string) => servers.get(name),
          set: (name: string, config: unknown) => {
            servers.set(name, config)
            sets.push([name, config])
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

describe("the OAuth redirect", () => {
  test("with none set anywhere the server carries the scope alone, so discovery still applies", async () => {
    expect(oauthRedirectFrom({}, undefined, EMPTY_ENV)).toBeUndefined()
    expect(serverConfig()).toEqual({ type: "remote", url: MCP_URL, oauth: { scope: "default" } })
    const fake = fakeContext()
    const result = await registerNotionAccounts(fake.ctx, manifest, {})
    expect(result.problems).toEqual([])
    expect(fake.sets).toEqual([
      ["notion", { type: "remote", url: MCP_URL, oauth: { scope: "default" } }],
    ])
  })

  test("an alias wins over the top level, which wins over the environment pair", () => {
    const options = {
      oauth: { redirectUri: HOSTED, callbackPort: 8765 },
      accounts: {
        org: { oauth: { redirectUri: "https://org.example.test/cb", callbackPort: 9001 } },
        hosted: {},
      },
    }
    expect(oauthRedirectFrom(options, "org", envPair("https://env.example.test/cb", "7777"))).toEqual({
      redirectUri: "https://org.example.test/cb",
      callbackPort: 9001,
    })
    expect(oauthRedirectFrom(options, "hosted", envPair("https://env.example.test/cb", "7777"))).toEqual({
      redirectUri: HOSTED,
      callbackPort: 8765,
    })
    expect(oauthRedirectFrom(options, undefined, envPair("https://env.example.test/cb", "7777"))).toEqual({
      redirectUri: HOSTED,
      callbackPort: 8765,
    })
  })

  test("an install with no oauth option takes the environment pair", () => {
    expect(oauthRedirectFrom({}, undefined, envPair(HOSTED, "8787"))).toEqual({ redirectUri: HOSTED, callbackPort: 8787 })
    expect(oauthRedirectFrom({ accounts: { work: {} } }, "work", envPair(HOSTED, "8787"))).toEqual({
      redirectUri: HOSTED,
      callbackPort: 8787,
    })
  })

  test("a configured redirect reaches Mcp.RemoteConfig.oauth as redirect_uri and callback_port, keeping the scope", () => {
    expect(serverConfig({ redirectUri: HOSTED, callbackPort: 8765 })).toEqual({
      type: "remote",
      url: MCP_URL,
      oauth: { scope: "default", redirect_uri: HOSTED, callback_port: 8765 },
    })
  })

  test("registering forwards a redirect only for the aliases that set one", async () => {
    const fake = fakeContext()
    const result = await registerNotionAccounts(fake.ctx, manifest, {
      accounts: {
        org: { oauth: { redirectUri: HOSTED, callbackPort: 8765 } },
        plain: {},
      },
    })
    expect(result.problems).toEqual([])
    expect(fake.sets).toEqual([
      ["notion-org", { type: "remote", url: MCP_URL, oauth: { scope: "default", redirect_uri: HOSTED, callback_port: 8765 } }],
      ["notion-plain", { type: "remote", url: MCP_URL, oauth: { scope: "default" } }],
    ])
  })

  test("the environment pair fills an alias that sets no redirect of its own", async () => {
    process.env[OAUTH_REDIRECT_ENV] = HOSTED
    process.env[OAUTH_PORT_ENV] = "8787"
    const fake = fakeContext()
    const result = await registerNotionAccounts(fake.ctx, manifest, { accounts: { work: {} } })
    expect(result.problems).toEqual([])
    expect(fake.sets).toEqual([
      ["notion-work", { type: "remote", url: MCP_URL, oauth: { scope: "default", redirect_uri: HOSTED, callback_port: 8787 } }],
    ])
  })

  test("an invalid redirect URL or port is refused, and the value never appears in the error", () => {
    const cases: readonly [Record<string, unknown>, RegExp][] = [
      [{ oauth: { redirectUri: "ftp://vm.example.test/cb", callbackPort: 8765 } }, /OPTIONS_INVALID: oauth\.redirectUri must use https: or http:/],
      [{ oauth: { redirectUri: "http://vm.example.test/cb", callbackPort: 8765 } }, /must use https: unless it points at localhost/],
      [{ oauth: { redirectUri: withCredentials("vm.example.test/cb"), callbackPort: 8765 } }, /must not carry a user name or password/],
      [{ oauth: { redirectUri: `${HOSTED}?a=1`, callbackPort: 8765 } }, /must not carry a query or a fragment/],
      [{ oauth: { redirectUri: `${HOSTED}#top`, callbackPort: 8765 } }, /must not carry a query or a fragment/],
      [{ oauth: { redirectUri: "not a url", callbackPort: 8765 } }, /must be an absolute URL/],
      [{ oauth: { redirectUri: HOSTED, callbackPort: 0 } }, /must be a whole number from 1 to 65535, set beside redirectUri/],
      [{ oauth: { redirectUri: HOSTED, callbackPort: 65_536 } }, /must be a whole number from 1 to 65535/],
      [{ oauth: { redirectUri: HOSTED, callbackPort: 8765.5 } }, /must be a whole number from 1 to 65535/],
      [{ oauth: { callbackPort: 8765 } }, /sets callbackPort without redirectUri/],
      [{ oauth: { redirectUri: HOSTED } }, /must be a whole number from 1 to 65535/],
    ]
    for (const [raw, expected] of cases) {
      expect(() => oauthRedirectFrom(raw, undefined, EMPTY_ENV)).toThrow(expected)
    }
  })

  test("a trailing query or fragment marker is refused, even when it carries nothing", () => {
    expect(redirectProblem(`${HOSTED}?`)).toBe("must not carry a query or a fragment")
    expect(redirectProblem(`${HOSTED}#`)).toBe("must not carry a query or a fragment")
    expect(redirectProblem("http://127.0.0.1:8765/callback?")).toBe("must not carry a query or a fragment")
    expect(() => oauthRedirectFrom({ oauth: { redirectUri: `${HOSTED}?`, callbackPort: 8765 } }, undefined, EMPTY_ENV)).toThrow(
      /OPTIONS_INVALID: oauth\.redirectUri must not carry a query or a fragment/,
    )
  })

  test("a redirectUri of the wrong type or a blank value names its own fault, never a missing pair", () => {
    for (const rawUri of [42, null, true] as const) {
      expect(() => oauthRedirectFrom({ oauth: { redirectUri: rawUri, callbackPort: 8765 } }, undefined, EMPTY_ENV)).toThrow(
        /OPTIONS_INVALID: oauth\.redirectUri must be an absolute URL string/,
      )
    }
    expect(() => oauthRedirectFrom({ oauth: { redirectUri: "   ", callbackPort: 8765 } }, undefined, EMPTY_ENV)).toThrow(
      /OPTIONS_INVALID: oauth\.redirectUri is empty, so it names no address/,
    )
    // A port with genuinely no redirectUri is the one case that reports the missing half of the pair.
    expect(() => oauthRedirectFrom({ oauth: { callbackPort: 8765 } }, undefined, EMPTY_ENV)).toThrow(/sets callbackPort without redirectUri/)
  })

  test("an unknown key in an oauth block or a profile is refused rather than ignored", () => {
    expect(() => oauthRedirectFrom({ oauth: { redirectUri: HOSTED, callbackPort: 8765, scope: "default" } }, undefined, EMPTY_ENV)).toThrow(
      /OPTIONS_INVALID: oauth\.scope is not an oauth redirect option/,
    )
    expect(() => oauthRedirectFrom({ oauth: "https://vm.example.test/cb" }, undefined, EMPTY_ENV)).toThrow(/OPTIONS_INVALID: oauth must be an object/)
  })

  test("the environment pair must be set together, and a bad half is refused", () => {
    expect(() => oauthRedirectFrom({}, undefined, { [OAUTH_REDIRECT_ENV]: HOSTED })).toThrow(/reads NOTION_OAUTH_REDIRECT_URI without NOTION_OAUTH_CALLBACK_PORT/)
    expect(() => oauthRedirectFrom({}, undefined, { [OAUTH_PORT_ENV]: "8765" })).toThrow(/reads NOTION_OAUTH_CALLBACK_PORT without NOTION_OAUTH_REDIRECT_URI/)
    expect(() => oauthRedirectFrom({}, undefined, envPair(HOSTED, "0"))).toThrow(/the NOTION_OAUTH_CALLBACK_PORT value must be a whole number from 1 to 65535/)
    expect(() => oauthRedirectFrom({}, undefined, envPair(HOSTED, "eighty"))).toThrow(/the NOTION_OAUTH_CALLBACK_PORT value must be a whole number/)
    expect(() => oauthRedirectFrom({}, undefined, envPair("http://vm.example.test/cb", "8765"))).toThrow(/must use https: unless it points at localhost/)
  })

  test("the environment variables are named for this plugin and carry no secret", () => {
    expect(OAUTH_REDIRECT_ENV).toBe("NOTION_OAUTH_REDIRECT_URI")
    expect(OAUTH_PORT_ENV).toBe("NOTION_OAUTH_CALLBACK_PORT")
  })

  test("a bad redirect registers no server at all", async () => {
    const fake = fakeContext()
    const result = await registerNotionAccounts(fake.ctx, manifest, {
      accounts: { org: { oauth: { redirectUri: "ftp://vm.example.test/cb", callbackPort: 8765 } } },
    })
    expect(fake.sets).toEqual([])
    expect(result.registered).toEqual([])
    expect(result.problems[0]).toMatch(/OPTIONS_INVALID: accounts\.org\.oauth\.redirectUri/)
  })

  test("a loopback redirect is accepted with its own port", () => {
    expect(redirectProblem("http://127.0.0.1:8765/callback")).toBeUndefined()
    expect(redirectProblem("http://localhost:8765/callback")).toBeUndefined()
    expect(redirectProblem("http://[::1]:8765/callback")).toBeUndefined()
    expect(oauthRedirectFrom({ oauth: { redirectUri: "http://127.0.0.1:9090/callback", callbackPort: 9090 } }, undefined, EMPTY_ENV)).toEqual({
      redirectUri: "http://127.0.0.1:9090/callback",
      callbackPort: 9090,
    })
  })
})

test("the connection screen describes only the requested Notion scope", () => {
  const file = new URL("../../presentation.v1.json", import.meta.url)
  const { connection } = JSON.parse(readFileSync(file, "utf8"))
  const scopes = (serverConfig() as { oauth: { scope: string } }).oauth.scope.split(" ")
  expect(Object.keys(connection.scopeDescriptions).sort()).toEqual(scopes.sort())
})
