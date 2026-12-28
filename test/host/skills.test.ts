import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { Plugin } from "@opencode/plugin"
import { load, resolve } from "@opencode/plugin/host"
import { OpenCode } from "@opencode/sdk"
import { waitForActivation } from "@we-the-rebel-alliance/plugin-contract/kit"
import { fileURLToPath } from "node:url"
import { test } from "vitest"
import { parse as parseYaml } from "yaml"
import { HOST_VERSION } from "../support/host-version.ts"

const root = fileURLToPath(new URL("../..", import.meta.url))

/** The real host's domains this test reads, as `@opencode/plugin` exposes them to a plugin. */
interface Host {
  readonly sessions: {
    create(input: Record<string, unknown>): Promise<{ readonly id: string }>
    prompt(input: Record<string, unknown>): Promise<unknown>
  }
  readonly plugin: {
    list(input: Record<string, unknown>): Promise<{ readonly data: readonly { readonly id?: string }[] }>
  }
  readonly skill: {
    list(input: Record<string, unknown>): Promise<{
      readonly data: readonly { readonly id: string; readonly name: string; readonly description?: string; readonly path: string; readonly content: string }[]
    }>
  }
  close(): Promise<void>
}

function wrapWithConnection(definition: Plugin.Plugin, getStatus: () => string, emitStatus: (push: (status: string) => void) => void): Plugin.Plugin {
  return {
    id: definition.id,
    setup: (context: Plugin.Context) => {
      const wrapped = new Proxy(context, {
        get(target, property) {
          if (property === "mcp") {
            return new Proxy(target.mcp, {
              get(mcp, field) {
                if (field === "list") return async () => ({ data: [{ name: "notion", status: { status: getStatus() } }] })
                const value = Reflect.get(mcp, field)
                return typeof value === "function" ? value.bind(mcp) : value
              },
            })
          }
          if (property === "event") {
            return {
              subscribe: ({ signal }: { signal: AbortSignal }) => {
                const queue: string[] = []
                let notify: (() => void) | undefined
                emitStatus((next) => {
                  queue.push(next)
                  notify?.()
                  notify = undefined
                })
                return (async function* () {
                  while (!signal.aborted) {
                    if (queue.length === 0) {
                      await new Promise<void>((resolveWait) => {
                        const onAbort = () => resolveWait()
                        signal.addEventListener("abort", onAbort, { once: true })
                        notify = () => {
                          signal.removeEventListener("abort", onAbort)
                          resolveWait()
                        }
                      })
                    }
                    if (signal.aborted) return
                    while (queue.length > 0) {
                      queue.shift()
                      yield { type: "mcp.status.changed", data: { server: "notion" } }
                    }
                  }
                })()
              },
            }
          }
          if (property === "rpc") return Reflect.get(target, property)
          const value = Reflect.get(target, property)
          return typeof value === "function" ? value.bind(target) : value
        },
      })
      return definition.setup(wrapped)
    },
  }
}

async function waitForSkillState(host: Host, project: string, ids: readonly string[], expected: boolean, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const answer = await host.skill.list({ location: { directory: project } })
    const matches = ids.every((id) => answer.data.some((candidate) => candidate.id === id) === expected)
    if (matches) return
    if (Date.now() > deadline) {
      throw new Error(`timed out waiting for skills registered=${String(expected)}`)
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 50))
  }
}

test(
  "the real OpenCode host keeps skills quiet until connected, registers them on ready, and disposes on disconnect",
  async () => {
    const entry = resolve({ directory: root }).server
    assert.ok(entry !== undefined, "the package has no server entry")
    const module = (await load(entry)) as { readonly default?: Plugin.Plugin }
    const definition = module.default
    assert.ok(definition !== undefined, "the server entry exports no Plugin.define value")

    const ids = readdirSync(join(root, "skills"), { withFileTypes: true })
      .filter((dir) => dir.isDirectory())
      .map((dir) => dir.name)
      .sort()
    assert.ok(ids.length > 0, "the package ships no skill")

    let status = "needs_auth"
    let pushChange: (next: string) => void = () => {}
    const wrapped = wrapWithConnection(definition, () => status, (push) => {
      pushChange = push
    })

    const previousStateHome = process.env["XDG_STATE_HOME"]
    const stateHome = mkdtempSync(join(tmpdir(), "plugin-skill-state-"))
    process.env["XDG_STATE_HOME"] = stateHome
    const project = mkdtempSync(join(tmpdir(), "plugin-skill-project-"))
    try {
      const host = (await OpenCode.create({
        plugins: [wrapped],
        config: { directory: project },
        app: { name: "opencode", version: HOST_VERSION },
        log: { level: "error", emit: () => undefined },
      })) as unknown as Host

      try {
        const session = await host.sessions.create({ location: { directory: project }, agent: "build", permissions: [] })
        await host.sessions.prompt({ sessionID: session.id, text: "activate the skill registration", delivery: "queue" }).catch(() => undefined)
        await waitForActivation({
          isActive: async () => {
            const list = await host.plugin.list({ location: { directory: project } }).catch(() => undefined)
            return list?.data.some((item) => item.id === definition.id) ?? false
          },
          timeoutMs: 20_000,
        })

        // Initially disconnected: no Notion skill is registered.
        await waitForSkillState(host, project, ids, false)

        // Transition to connected: every skill registers with exact YAML frontmatter metadata.
        status = "connected"
        pushChange(status)
        await waitForSkillState(host, project, ids, true)

        const answer = await host.skill.list({ location: { directory: project } })
        for (const id of ids) {
          const skill = answer.data.find((candidate) => candidate.id === id)
          assert.ok(skill !== undefined, `the host did not register the ${id} skill`)
          assert.equal(skill.name, id)
          assert.equal(skill.path, join(root, "skills", id, "SKILL.md"))
          assert.ok(skill.content.trim().length > 0, `the ${id} skill has no body`)
          const text = readFileSync(skill.path, "utf8")
          const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text)
          assert.ok(frontmatter !== null, `the ${id} skill has no frontmatter`)
          const parsed = parseYaml(frontmatter[1] ?? "") as { readonly description?: unknown }
          assert.equal(typeof parsed.description, "string", `the ${id} skill has no YAML description`)
          const expected = parsed.description as string
          assert.notEqual(expected.trim(), "", `the ${id} skill has an empty description`)
          for (const marker of [">", "|", ">-", "|-", ">+", "|+"]) {
            assert.notEqual(expected.trim(), marker, `the ${id} skill registers the block marker ${marker}, not its text`)
          }
          assert.equal(skill.description, expected, `the ${id} skill description is not the YAML text`)
        }

        // Transition back to disconnected: skills are disposed.
        status = "needs_auth"
        pushChange(status)
        await waitForSkillState(host, project, ids, false)
      } finally {
        await host.close()
      }
    } finally {
      if (previousStateHome === undefined) delete process.env["XDG_STATE_HOME"]
      else process.env["XDG_STATE_HOME"] = previousStateHome
      rmSync(stateHome, { recursive: true, force: true })
      rmSync(project, { recursive: true, force: true })
    }
  },
  120_000,
)
