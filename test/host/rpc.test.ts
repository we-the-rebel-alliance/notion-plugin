// `events_list` over OpenCode 2.4.1's real RPC door, with a populated page.
//
// The page schema carries `pattern` keywords, and OpenCode 2.4.1 refuses to encode an RPC answer against a schema it
// does not trust. `plugin-contract` v0.4.1 attaches its Standard Schema validator to every RPC output schema, so the
// page crosses the door. The existing host test only reaches refusal paths, which throw before the output is encoded;
// this test drives the call to a successful page, so a contract below v0.4.1 fails here with `rpc.invalid_output`.
//
// Only the vendor is faked: `ctx.mcp` lists the alias as connected and `ctx.tool.list` answers the fake Notion
// executors. Everything else is the real host: the plugin's own setup, `register`, the RPC door and the host's output
// encoding of the page schema.
import "./isolate.ts"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { Plugin } from "@opencode/plugin"
import { waitForActivation } from "@we-the-rebel-alliance/plugin-contract/kit"
import { describe, expect, test } from "vitest"
import { WORKSPACES } from "../support/fake-notion.ts"
import { createFakeTools, type FakeTools } from "../support/fake-tools.ts"

type Executors = Awaited<ReturnType<Plugin.Context["tool"]["list"]>>

/** The vendor is a fake: one connected server for the work alias and its two read tools, and nothing else differs. */
function vendorProxy(context: Plugin.Context, fake: FakeTools): Plugin.Context {
  return new Proxy(context, {
    get(target, property) {
      if (property === "options") return { access: "all", accounts: { work: {} } }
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
            if (field === "list") return async () => fake.tool.list() as unknown as Executors
            const value = Reflect.get(tool, field)
            return typeof value === "function" ? value.bind(tool) : value
          },
        })
      }
      // `ctx.rpc` is itself a callable that carries `register`; binding it would drop that property, so it passes as is.
      if (property === "rpc") return Reflect.get(target, property)
      const value = Reflect.get(target, property)
      return typeof value === "function" ? value.bind(target) : value
    },
  })
}

describe("events_list over the OpenCode 2.4.1 RPC door", () => {
  test(
    "answers a populated page, which the host encodes against the page schema",
    { timeout: 90_000 },
    async () => {
      const project = await mkdtemp(join(tmpdir(), "notion-rpc-project-"))
      const { OpenCode } = await import("@opencode/sdk")
      const loaded = (await import(new URL("../../dist/index.js", import.meta.url).href)) as {
        readonly default: { readonly id: string; readonly setup: (context: never) => unknown }
      }
      const fake = createFakeTools({ workspaces: { work: WORKSPACES.work } })
      const plugin: Plugin.Plugin = {
        id: loaded.default.id,
        setup: (context) => loaded.default.setup(vendorProxy(context, fake) as never) as never,
      }
      const host = await OpenCode.create({
        plugins: [plugin],
        config: { directory: project },
        app: { name: "opencode", version: "2.4.1" },
        log: { level: "error", emit: () => undefined },
      })
      try {
        const session = await host.sessions.create({ location: { directory: project }, agent: "build", permissions: [] })
        await host.sessions.prompt({ sessionID: session.id, text: "activate the rpc test", delivery: "queue" }).catch(() => undefined)
        await waitForActivation({
          isActive: async () => {
            const list = (await host.plugin.list({ location: { directory: project } })) as {
              readonly data: readonly { readonly id?: string; readonly state: { readonly status: string } }[]
            }
            return list.data.some((entry) => entry.id === "notion" && entry.state.status === "active")
          },
          timeoutMs: 30_000,
        })
        const answer = (await host.rpc.call({
          rpcID: "notion",
          method: "events_list",
          input: { sessionID: session.id, input: { source: "pages", account: "work", since: "2026-11-15T00:00:00.000Z" } },
          location: { directory: project },
        })) as {
          readonly output?: { readonly source?: string; readonly account?: string; readonly events?: readonly unknown[]; readonly trust?: string }
        }
        expect(answer.output?.source).toBe("pages")
        expect(answer.output?.account).toBe("work")
        expect(answer.output?.trust).toBe("untrusted")
        expect((answer.output?.events ?? []).length).toBeGreaterThan(0)
      } finally {
        await host.close()
        await rm(project, { recursive: true, force: true })
      }
    },
  )
})
