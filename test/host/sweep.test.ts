// Regression proof for the K8.notion sweep: two same-title pages in separate workspaces, a provider that counts reads
// and mutations separately, declined page deletion and sensitive read, exact source-page citations, a dropped reply
// replay on a disposable copy, fresh-process cursor recovery and removal of access. Only the vendor is faked: the
// plugin is the built bundle on the real OpenCode host and every call goes through its real RPC door.
import "./isolate.ts"
import { spawn } from "node:child_process"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, test } from "vitest"
import {
  declineAsks,
  DISPOSABLE_CHILD,
  DISPOSABLE_ID,
  freshEnv,
  pageStateSnapshot,
  PERSONAL_SHARED_ID,
  sendIntegrationStatus,
  SHARED_TITLE,
  startSweepHost,
  WORK_SHARED_CHILD,
  WORK_SHARED_ID,
} from "../support/sweep.ts"

const root = join(import.meta.dirname, "..", "..")

async function runFreshCursorRead(cursor: string, outputPath: string): Promise<{ readonly code: number | null; readonly stdout: string; readonly stderr: string }> {
  const script = fileURLToPath(new URL("../support/sweep-cursor-child.ts", import.meta.url))
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--no-warnings", "--experimental-strip-types", script, outputPath, cursor], {
      cwd: root,
      env: { ...process.env },
      stdio: ["ignore", "pipe", "pipe"],
    })
    let stdout = ""
    let stderr = ""
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString()
    })
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString()
    })
    child.on("error", reject)
    child.on("close", (code) => resolve({ code, stdout, stderr }))
  })
}

const expectedRecoveredEvents = [
  {
    source: "pages",
    account: "work",
    external_id: "p-work-4@2026-11-18T11:00:00.000Z",
    kind: "doc",
    occurred_at: "2026-11-18T11:00:00.000Z",
    thread: "p-work-4",
    actors: [],
    title: "External link",
    text: "",
    url: null,
    labels: ["page"],
    ids: { page_id: "p-work-4" },
    hash: "sha256:b5f11852cd89fa50bf6bdb32153101d47f99c2f97f9bbe47703489f85f5c5a1e",
  },
  {
    source: "pages",
    account: "work",
    external_id: "p-work-2@2026-11-19T08:40:00.000Z",
    kind: "doc",
    occurred_at: "2026-11-19T08:40:00.000Z",
    thread: "p-work-2",
    actors: [],
    title: "Launch checklist",
    text: "",
    url: "https://www.notion.so/p-work-2",
    labels: ["page"],
    ids: { page_id: "p-work-2" },
    hash: "sha256:b6c7acffe7908f3299a3544ed602c997491afe97094bd2dbee156979da855f9a",
  },
]

describe("the K8.notion sweep proof on the installed host", () => {
  test("declines page delete and a sensitive read with zero provider changes, then follows the exact work citation", { timeout: 120_000 }, async () => {
    const project = await mkdtemp(join(tmpdir(), "notion-sweep-decline-"))
    const env = freshEnv()
    const { host, session, rpc } = await startSweepHost(project, env)
    try {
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

      // Compare the full provider call list, including reads, immediately around the declined commit.
      const callsBeforeDecline = structuredClone(env.calls)
      const readsBeforeDecline = env.reads
      const mutationsBeforeDecline = env.mutations
      const stateBeforeDecline = pageStateSnapshot(env)
      const changedBeforeDecline = env.emitted.filter((entry) => entry.event === "changed").length
      const declined = await declineAsks(host, askSession.id, () => rpc("commit_page_delete", askSession.id, { planId: plan.output!.planId! }))
      expect(declined.error.data?.code).toBe("PERMISSION_DENIED")
      expect(declined.asked).toContain("notion.commit_page_delete")
      expect(env.calls).toEqual(callsBeforeDecline)
      expect(env.reads).toBe(readsBeforeDecline)
      expect(env.mutations).toBe(mutationsBeforeDecline)
      expect(env.effects).toEqual([])
      expect(pageStateSnapshot(env)).toBe(stateBeforeDecline)
      expect(env.pages.get(WORK_SHARED_ID)?.inTrash).toBe(false)
      expect(env.pages.get(WORK_SHARED_CHILD)?.inTrash).toBe(false)
      expect(env.emitted.filter((entry) => entry.event === "changed").length).toBe(changedBeforeDecline)

      // A sensitive read through an ask rule, declined by the person, makes zero provider reads.
      const readSession = await host.sessions.create({
        location: { directory: project },
        agent: "build",
        permissions: [{ action: "notion.users_read", resource: "*", effect: "ask" }],
      })
      const readsBeforeDeclinedRead = env.reads
      const mutationsBeforeDeclinedRead = env.mutations
      const callsBeforeDeclinedRead = structuredClone(env.calls)
      const refusedRead = await declineAsks(host, readSession.id, () =>
        rpc("users_read", readSession.id, { account: "work", source: "users" }),
      )
      expect(refusedRead.error.data?.code).toBe("PERMISSION_DENIED")
      expect(refusedRead.asked).toContain("notion.users_read")
      expect(env.reads).toBe(readsBeforeDeclinedRead)
      expect(env.mutations).toBe(mutationsBeforeDeclinedRead)
      expect(env.calls).toEqual(callsBeforeDeclinedRead)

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
    const first = await startSweepHost(firstProject, env)
    let cursor: string | undefined
    try {
      const { session, rpc } = first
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
      expect((partial.output?.events ?? []).map((event) => String(event.ids?.page_id ?? ""))).toEqual([WORK_SHARED_ID, "p-work-1"])
      expect(partial.output?.more).toBe(true)
      cursor = partial.output?.cursor
      expect(cursor).toMatch(/^[A-Za-z0-9_-]+$/)
    } finally {
      await first.host.close()
      await rm(firstProject, { recursive: true, force: true })
    }

    // A genuinely fresh Node process recovers the cursor and returns the full exact remaining page.
    const childOutputDir = await mkdtemp(join(tmpdir(), "notion-sweep-child-out-"))
    const outputPath = join(childOutputDir, "result.json")
    try {
      const child = await runFreshCursorRead(cursor!, outputPath)
      expect(child.code, child.stderr).toBe(0)
      const written = JSON.parse(await readFile(outputPath, "utf8")) as {
        readonly reads?: number
        readonly mutations?: number
        readonly calls?: readonly string[]
        readonly result?: { readonly output?: Record<string, unknown> }
        readonly error?: unknown
      }
      expect(written.error).toBeUndefined()
      const page = written.result?.output
      expect(Object.keys(page ?? {}).sort()).toEqual(["account", "asOf", "cursor", "events", "more", "owner", "plugin", "source", "trust"])
      expect(page).toMatchObject({
        source: "pages",
        account: "work",
        owner: { id: "notion:u-ana", label: "Ana Silva" },
        events: expectedRecoveredEvents,
        more: false,
        trust: "untrusted",
        plugin: "@we-the-rebel-alliance/notion-plugin",
      })
      expect(page?.["events"]).toEqual(expectedRecoveredEvents)
      expect(page?.["cursor"]).toMatch(/^[A-Za-z0-9_-]+$/)
      expect(Number.isNaN(Date.parse(String(page?.["asOf"])))).toBe(false)
      expect(written.reads).toBe(3)
      expect(written.mutations).toBe(0)
      expect(written.calls).toEqual(["work:notion-get-self:read", "work:notion-search:read", "work:notion-search:read"])
    } finally {
      await rm(childOutputDir, { recursive: true, force: true })
    }

    // A fresh host then revokes the work alias: verify the real status transition, then the refusal from the old cursor.
    const secondProject = await mkdtemp(join(tmpdir(), "notion-sweep-revoke-"))
    const secondEnv = freshEnv()
    const second = await startSweepHost(secondProject, secondEnv)
    try {
      const { session, rpc, refuse } = second
      // Control: a clear status (undefined) is not needs_auth, a stale connection cannot remove access,
      // and a non-explicit status is ignored.
      sendIntegrationStatus(secondEnv, { alias: "personal", status: undefined })
      expect(secondEnv.statusByAlias.personal).toBe("connected")
      expect(secondEnv.accessTransitions).toEqual([])
      expect(secondEnv.integrationStatusCalls.at(-1)).toMatchObject({
        alias: "personal",
        kind: "clear",
        applied: true,
        from: "connected",
        to: "connected",
      })
      const activeWork = secondEnv.connections.work.active
      sendIntegrationStatus(secondEnv, {
        alias: "work",
        connection: { ...activeWork, id: "connection-stale" },
        status: { status: "needs_auth" },
      })
      expect(secondEnv.statusByAlias.work).toBe("connected")
      expect(secondEnv.accessTransitions).toEqual([])
      expect(secondEnv.integrationStatusCalls.at(-1)).toMatchObject({
        alias: "work",
        kind: "unmatched",
        applied: false,
        connectionMatches: false,
      })
      sendIntegrationStatus(secondEnv, { alias: "work", status: { status: "error", message: "not explicit needs_auth" } })
      expect(secondEnv.statusByAlias.work).toBe("connected")
      expect(secondEnv.accessTransitions).toEqual([])
      expect(secondEnv.integrationStatusCalls.at(-1)).toMatchObject({ alias: "work", kind: "ignored", applied: false })
      const revokePlan = (await rpc("plan_revoke", session.id, { account: "work" })) as { readonly output?: { readonly planId?: string } }
      expect(revokePlan.output?.planId).toBeTruthy()
      const callsBeforeRevoke = structuredClone(secondEnv.calls)
      const revoked = (await rpc("revoke", session.id, { planId: revokePlan.output!.planId! })) as {
        readonly output?: { readonly output?: { readonly account?: string; readonly revoked?: boolean }; readonly trust?: string }
      }
      expect(revoked.output?.output).toEqual({ account: "work", revoked: true })
      expect(revoked.output?.trust).toBe("untrusted")
      expect(secondEnv.calls).toEqual(callsBeforeRevoke)
      expect(secondEnv.statusByAlias.work).toBe("needs_auth")
      expect(secondEnv.statusByAlias.personal).toBe("connected")
      expect(secondEnv.accessTransitions).toEqual([{ alias: "work", from: "connected", to: "needs_auth" }])
      expect(secondEnv.integrationStatusCalls.at(-1)).toMatchObject({
        alias: "work",
        kind: "needs_auth",
        applied: true,
        connectionMatches: true,
        from: "connected",
        to: "needs_auth",
      })
      const status = (await rpc("status", session.id, {})) as {
        readonly output?: { readonly accounts?: { readonly alias?: string; readonly state?: string; readonly server?: string }[] }
      }
      expect(status.output?.accounts).toEqual(
        expect.arrayContaining([expect.objectContaining({ alias: "work", state: "needs_sign_in", server: "notion-work" })]),
      )
      const readsBefore = secondEnv.reads
      const mutationsBefore = secondEnv.mutations
      const callsBeforeRefusal = structuredClone(secondEnv.calls)
      const refused = await refuse("events_list", session.id, { account: "work", cursor })
      expect(refused.data?.code).toBe("NEEDS_SIGN_IN")
      expect(secondEnv.reads).toBe(readsBefore)
      expect(secondEnv.mutations).toBe(mutationsBefore)
      expect(secondEnv.calls).toEqual(callsBeforeRefusal)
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
