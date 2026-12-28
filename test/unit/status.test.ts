import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, describe, expect, test } from "vitest"
import { createStatus, formatStatus } from "../../src/handlers/status.ts"
import { identities } from "../../src/provider/identity.ts"
import { manifest } from "../../src/manifest.ts"
import { methodCall } from "../support/call.ts"
import { HOST_VERSION } from "../support/host-version.ts"

const dataHome = mkdtempSync(join(tmpdir(), "notion-status-"))
const previousDataHome = process.env["XDG_DATA_HOME"]
process.env["XDG_DATA_HOME"] = dataHome
const eventLog = join(dataHome, "opencode", "plugin-data", "notion", "events.jsonl")

afterAll(() => {
  if (previousDataHome === undefined) delete process.env["XDG_DATA_HOME"]
  else process.env["XDG_DATA_HOME"] = previousDataHome
  rmSync(dataHome, { recursive: true, force: true })
})

/** One spooled event, as the test reads it. */
interface WrittenEvent {
  readonly type: string
  readonly data: Record<string, unknown>
  readonly traceparent?: string
  readonly tracestate?: string
}

/** The events the recorder has written so far, in order. */
function writtenEvents(): WrittenEvent[] {
  try {
    return readFileSync(eventLog, "utf8")
      .split("\n")
      .filter((line) => line.trim() !== "")
      .map((line) => JSON.parse(line) as WrittenEvent)
  } catch {
    return []
  }
}

/** One event as the test reads it: its type, and the alias its data names. */
const accountEvents = (events: readonly WrittenEvent[]) =>
  events.map((event) => [event.type, event.data["account"]])

const statusFor = (servers: { name: string; status: { status: string; error?: string } }[]) => {
  const cache = identities()
  cache.set("work", { owner: { id: "notion:u-ana", label: "Ana Silva" }, workspace: { id: "ws-work", label: "Northwind Studio" } })
  const status = createStatus({
    manifest,
    version: "0.0.0-beta.6",
    hostVersion: HOST_VERSION,
    aliases: ["work", "personal"],
    problems: [],
    mcp: { list: async () => ({ data: servers }) } as never,
    identities: cache,
  })
  return status
}

describe("status", () => {
  test("maps each alias's server state and adds the owner the probe cache knows", async () => {
    const status = statusFor([
      { name: "notion-work", status: { status: "connected" } },
      { name: "notion-personal", status: { status: "needs_auth" } },
    ])
    const answer = await status.read({ ok: true, agents: ["plan"] })
    expect(answer.name).toBe("notion")
    expect(answer.version).toBe("0.0.0-beta.6")
    expect(answer.host).toEqual({ version: HOST_VERSION, range: "2.6.7", tested: [], note: "OpenCode 2.6.7 is the supported target for notion, and has not been recorded as tested yet." })
    expect(answer.state).toBe("needs_sign_in")
    expect(answer.accounts.map((account) => [account.alias, account.state, account.server])).toEqual([
      ["work", "ready", "notion-work"],
      ["personal", "needs_sign_in", "notion-personal"],
    ])
    expect(answer.accounts[0]?.owner?.orgs?.[0]).toEqual({ id: "notion-workspace:ws-work", label: "Northwind Studio" })
    expect(answer.unguardedAgents).toEqual(["plan"])
    expect(answer.nextStep).toBe("Open /mcps, choose notion-personal and sign in, or run: opencode mcp auth notion-personal")
  })

  test("writes one account event for a change, and nothing for a status that repeats", async () => {
    let servers = [
      { name: "notion-work", status: { status: "connected" } },
      { name: "notion-personal", status: { status: "needs_auth" } },
    ]
    const cache = identities()
    const status = createStatus({
      manifest,
      version: "0.0.0-beta.6",
      hostVersion: HOST_VERSION,
      aliases: ["work", "personal"],
      problems: [],
      mcp: { list: async () => ({ data: servers }) } as never,
      identities: cache,
    })
    const before = writtenEvents().length

    await status.read({ ok: true, agents: [] })
    expect(accountEvents(writtenEvents().slice(before))).toEqual([
      ["account.signed_in@1", "work"],
      ["account.needs_sign_in@1", "personal"],
    ])

    await status.read({ ok: true, agents: [] })
    expect(writtenEvents()).toHaveLength(before + 2)

    servers = [
      { name: "notion-work", status: { status: "needs_auth" } },
      { name: "notion-personal", status: { status: "needs_auth" } },
    ]
    await status.read({ ok: true, agents: [] })
    expect(accountEvents(writtenEvents().slice(before + 2))).toEqual([["account.signed_out@1", "work"]])
  })

  test("continues the call's trace on the account event it writes", async () => {
    const status = createStatus({
      manifest,
      version: "0.0.0-beta.6",
      hostVersion: HOST_VERSION,
      aliases: ["work"],
      problems: [],
      mcp: { list: async () => ({ data: [{ name: "notion-work", status: { status: "connected" } }] }) } as never,
      identities: identities(),
    })
    const before = writtenEvents().length
    const traceparent = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01"
    const call = methodCall("work", { traceparent, tracestate: "vendor=value", unguardedAgents: async () => ({ ok: true, agents: [] }) })

    await status.handler.run({}, call)

    const [event] = writtenEvents().slice(before)
    expect(event?.type).toBe("account.signed_in@1")
    expect(event?.traceparent).toBe(traceparent)
    expect(event?.tracestate).toBe("vendor=value")
  })

  test("a failed server is an error for its alias; a server that never registered asks for a sign-in", async () => {
    const status = statusFor([
      { name: "notion-work", status: { status: "failed", error: "the token was refused" } },
      { name: "notion-personal", status: { status: "connected" } },
    ])
    const answer = await status.read({ ok: true, agents: [] })
    expect(answer.accounts.find((account) => account.alias === "work")?.state).toBe("error")
    expect(answer.accounts.find((account) => account.alias === "work")?.reason).toContain("the token was refused")
    const missing = statusFor([{ name: "notion-work", status: { status: "connected" } }])
    expect((await missing.read({ ok: true, agents: [] })).accounts.find((account) => account.alias === "personal")?.state).toBe("needs_sign_in")
  })

  test("a setup problem makes the state an error and becomes the next step", async () => {
    const cache = identities()
    const status = createStatus({
      manifest,
      version: "0.0.0-beta.6",
      hostVersion: HOST_VERSION,
      aliases: ["work"],
      problems: ["Your mcp.servers.notion points at another server."],
      mcp: { list: async () => ({ data: [{ name: "notion-work", status: { status: "connected" } }] }) } as never,
      identities: cache,
    })
    const answer = await status.read({ ok: true, agents: [] })
    expect(answer.state).toBe("error")
    expect(answer.nextStep).toContain("mcp.servers.notion")
  })

  test("passes the call's unguarded-agents result straight through, including a failure", async () => {
    const status = statusFor([{ name: "notion-work", status: { status: "connected" } }])
    const call = methodCall("work", { unguardedAgents: async () => ({ ok: true, agents: ["build"] }) })
    const answer = (await status.handler.run({}, call)) as { unguardedAgents: string[] }
    expect(answer.unguardedAgents).toEqual(["build"])

    const failed = await status.read({ ok: false, error: "the host refused the agent list" })
    expect(failed.state).toBe("error")
    expect(failed.unguardedAgents).toEqual([])
    expect(failed.nextStep).toContain("the host refused the agent list")
  })

  test("formats the command view without content", () => {
    const text = formatStatus({
      name: "notion",
      version: "0.0.0-beta.6",
      host: { version: HOST_VERSION, range: ">=2.5.1 <2.7.0", tested: ["2.6.4", "2.5.1"] },
      state: "ready",
      accounts: [{ alias: "work", state: "ready", owner: { id: "notion:u-ana", label: "Ana Silva" } }],
      unguardedAgents: [],
      nextStep: null,
    })
    expect(text).toContain("Accounts: work: ready (Ana Silva)")
    expect(text).toContain("Next step: Nothing to do.")
  })

  test("a server that reconnects writes no further account event", async () => {
    const servers = [{ name: "notion-work", status: { status: "connected" } }, { name: "notion-personal", status: { status: "needs_auth" } }]
    const status = statusFor(servers)
    await status.read({ ok: true, agents: [] })
    const before = writtenEvents().length
    for (const next of ["pending", "connected"]) {
      servers[0]!.status = { status: next }
      await status.read({ ok: true, agents: [] })
    }
    expect(writtenEvents().slice(before)).toEqual([])
  })

  test("a connecting server is error with retry guidance, writes no account event, and src never points to /connect", async () => {
    const status = statusFor([
      { name: "notion-work", status: { status: "pending" } },
      { name: "notion-personal", status: { status: "connected" } },
    ])
    const before = writtenEvents().length
    const answer = await status.read({ ok: true, agents: [] })
    expect(answer.state).toBe("error")
    expect(answer.nextStep).toBe("Ask again in a few seconds.")
    expect(answer.accounts.find((account) => account.alias === "work")).toMatchObject({
      state: "error",
      reason: "the server is still connecting",
    })
    expect(writtenEvents().slice(before).filter((event) => event.data["account"] === "work")).toEqual([])

    const srcRoot = join(import.meta.dirname, "..", "..", "src")
    const walk = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const full = join(dir, entry.name)
        return entry.isDirectory() ? walk(full) : entry.name.endsWith(".ts") ? [full] : []
      })
    const offenders = walk(srcRoot).filter((file) => readFileSync(file, "utf8").includes("/connect"))
    expect(offenders).toEqual([])
  })

  test("persists owner metadata per alias with mode 0600, reports it only when ready after restart, and clears it on sign-out or removal", async () => {
    const ownersDir = mkdtempSync(join(tmpdir(), "notion-owners-"))
    try {
      const cacheA = identities({ ownersDir })
      await cacheA.resolve("work", async () => ({
        owner: { id: "notion:u-ana", label: "Ana Silva" },
        workspace: { id: "ws-work", label: "Northwind Studio" },
      }))
      cacheA.set("personal", {
        owner: { id: "notion:u-bob", label: "Bob Lee" },
        workspace: { id: "ws-personal", label: "Personal Notes" },
      })

      // Rejects traversal aliases cleanly without writing outside ownersDir.
      cacheA.set("../escape", { owner: { id: "notion:u-bad", label: "Bad" } })
      cacheA.set("a/b", { owner: { id: "notion:u-bad", label: "Bad" } })
      expect(readdirSync(ownersDir).sort()).toEqual(["personal.json", "work.json"])

      const workFile = join(ownersDir, "work.json")
      expect(statSync(workFile).mode & 0o777).toBe(0o600)
      expect(statSync(ownersDir).mode & 0o777).toBe(0o700)
      const stored = JSON.parse(readFileSync(workFile, "utf8")) as Record<string, unknown>
      expect(stored).toEqual({
        owner: { id: "notion:u-ana", label: "Ana Silva" },
        workspace: { id: "ws-work", label: "Northwind Studio" },
      })

      // Transient clear leaves persisted owner intact for status after reconnect or restart.
      cacheA.clear("work")
      expect(existsSync(workFile)).toBe(true)

      // Fresh Identities instance after restart: verified cache stays empty, status still reports persisted owners when ready.
      const cacheB = identities({ ownersDir })
      expect(cacheB.get("work")).toBeUndefined()
      const servers: { name: string; status: { status: string } }[] = [
        { name: "notion-work", status: { status: "connected" } },
        { name: "notion-personal", status: { status: "pending" } },
      ]
      const status = createStatus({
        manifest,
        version: "0.0.0-beta.8",
        hostVersion: HOST_VERSION,
        aliases: ["work", "personal"],
        problems: [],
        mcp: { list: async () => ({ data: servers }) } as never,
        identities: cacheB,
      })
      const readyAnswer = await status.read({ ok: true, agents: [] })
      expect(readyAnswer.accounts.find((account) => account.alias === "work")?.owner).toEqual({
        id: "notion:u-ana",
        label: "Ana Silva",
        orgs: [{ id: "notion-workspace:ws-work", label: "Northwind Studio" }],
      })
      expect(cacheB.get("work")).toBeUndefined()
      // Transient pending state omits persisted owner and keeps the file on disk.
      expect(readyAnswer.accounts.find((account) => account.alias === "personal")?.owner).toBeUndefined()
      expect(existsSync(join(ownersDir, "personal.json"))).toBe(true)

      // Once a real read sees a new owner, the persisted file is overwritten.
      await cacheB.resolve("work", async () => ({
        owner: { id: "notion:u-new", label: "New User" },
        workspace: { id: "ws-new", label: "New Studio" },
      }))
      const updated = await status.read({ ok: true, agents: [] })
      expect(updated.accounts.find((account) => account.alias === "work")?.owner).toEqual({
        id: "notion:u-new",
        label: "New User",
        orgs: [{ id: "notion-workspace:ws-new", label: "New Studio" }],
      })

      // Real needs_auth omits owner and deletes only that alias's persisted file.
      servers[0] = { name: "notion-work", status: { status: "needs_auth" } }
      const signedOut = await status.read({ ok: true, agents: [] })
      expect(signedOut.accounts.find((account) => account.alias === "work")?.owner).toBeUndefined()
      expect(existsSync(workFile)).toBe(false)
      expect(existsSync(join(ownersDir, "personal.json"))).toBe(true)

      // Explicit forget (revoke / accounts_remove) removes the remaining alias file.
      cacheB.forget("personal")
      expect(existsSync(join(ownersDir, "personal.json"))).toBe(false)
    } finally {
      rmSync(ownersDir, { recursive: true, force: true })
    }
  })
})
