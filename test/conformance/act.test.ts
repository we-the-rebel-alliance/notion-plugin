import { randomUUID } from "node:crypto"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, describe, expect, test } from "vitest"
import { act } from "@we-the-rebel-alliance/plugin-contract/act"
import { signGrant } from "@we-the-rebel-alliance/plugin-contract/grant"
import { readInstalledManifest } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { DECLINED_NEXT_STEP } from "@we-the-rebel-alliance/plugin-contract/register"
import { ACTIONS } from "../../src/actions.ts"
import { PACKAGE } from "../../src/manifest.ts"
import { createRegistered, type RegisteredHarness } from "../support/registered.ts"
import { WORKSPACES } from "../support/fake-notion.ts"

const root = join(import.meta.dirname, "..", "..")
const installed = readInstalledManifest(root)
if (!installed.ok) throw new Error(`the package manifest does not validate: ${installed.problems.join("; ")}`)
const installedManifest = installed.value

const dataHome = mkdtempSync(join(tmpdir(), "notion-act-"))
const previousDataHome = process.env["XDG_DATA_HOME"]
process.env["XDG_DATA_HOME"] = dataHome
afterAll(() => {
  if (previousDataHome === undefined) delete process.env["XDG_DATA_HOME"]
  else process.env["XDG_DATA_HOME"] = previousDataHome
  rmSync(dataHome, { recursive: true, force: true })
})

const NOW_SEC = 1_800_000_000
const GRANT_TOKEN_FIELD = ["grant", "Token"].join("")

function tokenFor(
  harness: RegisteredHarness,
  options: {
    readonly action: string
    readonly method: string
    readonly account?: string
    readonly input: unknown
    readonly cfm?: boolean
    readonly audience?: string
    readonly manifest?: string
    readonly capability?: string
    readonly jti?: string
    readonly consumer?: string
  },
): string {
  return signGrant({
    key: harness.grant.privateKey,
    kid: harness.grant.kid,
    audience: options.audience ?? harness.grant.audience,
    consumer: options.consumer ?? "consumer:test",
    capability: options.capability ?? `notion.${options.method}`,
    account: options.account ?? "work",
    act: options.action,
    input: options.input,
    manifest: options.manifest ?? installedManifest.hash,
    iat: NOW_SEC - 5,
    exp: NOW_SEC + 55,
    jti: options.jti ?? randomUUID(),
    ...(options.cfm === false ? {} : { cfm: true }),
  })
}

const PAGE_CREATE_INPUT = { title: "Migration retrospective", parent: { page_id: "p-work-1" }, content: "What went well." }

describe("actions through a registered plugin and act", () => {
  test("a preview writes nothing, a commit needs a matching grant, and a completed plan replays once", async () => {
    const harness = await createRegistered({ grant: true, now: NOW_SEC })
    try {
      const grant = { consumer: "consumer:test", action: "notion.page-create", account: "work", manifestHash: installedManifest.hash }
      const preview = await act(harness.host, {
        installed: installedManifest,
        action: "notion.page-create",
        grant,
        consumer: "consumer:test",
        phase: "preview",
        input: PAGE_CREATE_INPUT,
      })
      expect(preview.ok, preview.ok ? "" : preview.failure.message).toBe(true)
      if (!preview.ok || preview.phase !== "preview") return
      expect(preview.preview.method).toBe("commit_page_create")
      expect(preview.preview.planId).toMatch(/^[A-Za-z0-9_-]{16,}$/)
      expect(preview.preview.trust).toBe("untrusted")
      expect(preview.preview.changes?.length).toBeGreaterThan(0)
      expect(preview.preview.reaches).toEqual([{ id: "notion-page:p-work-1", label: "Everyone who can see the page" }])
      expect(preview.preview.output).toMatchObject({ account: "work", action: "notion.page-create", tool: "notion-create-pages" })
      expect(harness.fake.calls.map((call) => call.tool)).toEqual(["notion-get-self"])
      expect(harness.sessions).toHaveLength(1)
      expect(harness.sessions[0]?.closed).toBe(true)
      expect(harness.sessions[0]?.rules.some((rule) => rule.action === "notion.plan_page_create" && rule.effect === "allow")).toBe(true)
      expect(harness.sessions[0]?.rules.some((rule) => rule.action === "notion.commit_page_create")).toBe(false)

      const planId = preview.preview.planId

      const wrongAccount = tokenFor(harness, { action: "notion.page-create", method: "commit_page_create", account: "personal", input: { planId } })
      const mismatch = await act(harness.host, {
        installed: installedManifest,
        action: "notion.page-create",
        grant: { ...grant, account: "personal" },
        consumer: "consumer:test",
        phase: "commit",
        planId,
        [GRANT_TOKEN_FIELD]: wrongAccount,
      })
      expect(mismatch).toMatchObject({ ok: false, failure: { code: "ACCOUNT_MISMATCH" } })
      expect(harness.fake.calls.map((call) => call.tool)).toEqual(["notion-get-self"])

      const noConfirm = tokenFor(harness, { action: "notion.page-create", method: "commit_page_create", input: { planId }, cfm: false })
      const unconfirmed = await act(harness.host, {
        installed: installedManifest,
        action: "notion.page-create",
        grant,
        consumer: "consumer:test",
        phase: "commit",
        planId,
        [GRANT_TOKEN_FIELD]: noConfirm,
      })
      expect(unconfirmed).toMatchObject({ ok: false, failure: { code: "GRANT_INVALID" } })
      expect(harness.fake.calls.map((call) => call.tool)).toEqual(["notion-get-self"])

      const token = tokenFor(harness, { action: "notion.page-create", method: "commit_page_create", input: { planId } })
      const commit = await act(harness.host, {
        installed: installedManifest,
        action: "notion.page-create",
        grant,
        consumer: "consumer:test",
        phase: "commit",
        planId,
        [GRANT_TOKEN_FIELD]: token,
      })
      expect(commit.ok, commit.ok ? "" : commit.failure.message).toBe(true)
      if (commit.ok && commit.phase === "commit") {
        expect(commit.result.output).toMatchObject({ account: "work", action: "notion.page-create", ok: true, tool: "notion-create-pages" })
      }
      expect(harness.fake.calls.map((call) => call.tool)).toEqual(["notion-get-self", "notion-get-self", "notion-create-pages"])
      expect(harness.fake.calls[2]).toMatchObject({ alias: "work", tool: "notion-create-pages" })
      expect(harness.emitted).toEqual(
        expect.arrayContaining([
          { event: "changed", data: { capability: "notion.pages", account: "work", reason: "page_create" } },
          { event: "changed", data: { capability: "notion.databases", account: "work", reason: "page_create" } },
        ]),
      )
      const emittedCount = harness.emitted.length

      const replayToken = tokenFor(harness, { action: "notion.page-create", method: "commit_page_create", input: { planId } })
      const replay = await act(harness.host, {
        installed: installedManifest,
        action: "notion.page-create",
        grant,
        consumer: "consumer:test",
        phase: "commit",
        planId,
        [GRANT_TOKEN_FIELD]: replayToken,
      })
      expect(replay.ok, replay.ok ? "" : replay.failure.message).toBe(true)
      if (replay.ok && replay.phase === "commit" && commit.ok && commit.phase === "commit") {
        expect(replay.result.output).toEqual(commit.result.output)
      }
      expect(harness.fake.calls).toHaveLength(3)
      expect(harness.emitted).toHaveLength(emittedCount)

      const reusedToken = await act(harness.host, {
        installed: installedManifest,
        action: "notion.page-create",
        grant,
        consumer: "consumer:test",
        phase: "commit",
        planId,
        [GRANT_TOKEN_FIELD]: token,
      })
      expect(reusedToken).toMatchObject({ ok: false, failure: { code: "GRANT_INVALID" } })
      expect(harness.fake.calls).toHaveLength(3)

      const wrongMethodToken = tokenFor(harness, {
        action: "notion.comment",
        method: "commit_comment",
        input: { planId },
      })
      const wrongMethod = await harness
        .callRpc("commit_comment", { planId }, { grant: wrongMethodToken, consumer: "consumer:test" })
        .then(
          () => undefined,
          (error: unknown) => error as { data?: { code?: string } },
        )
      expect(wrongMethod?.data?.code).toBe("PLAN_INVALID")
      expect(harness.fake.calls).toHaveLength(3)
    } finally {
      await harness.close()
    }
  })

  test("an unhosted commit runs through the forced permission ask and the local journal", async () => {
    const harness = await createRegistered({ access: "ask-changes", grant: false })
    try {
      const grant = { consumer: "consumer:test", action: "notion.comment", account: "work", manifestHash: installedManifest.hash }
      const preview = await act(harness.host, {
        installed: installedManifest,
        action: "notion.comment",
        grant,
        consumer: "consumer:test",
        phase: "preview",
        input: { page_id: "p-work-1", markdown: "Unhosted comment." },
      })
      expect(preview.ok, preview.ok ? "" : preview.failure.message).toBe(true)
      if (!preview.ok || preview.phase !== "preview") return
      const planId = preview.preview.planId
      harness.setPermission("allow")
      const committed = (await harness.callRpc("commit_comment", { planId }, { consumer: "consumer:test" })) as {
        output: { action: string; ok: boolean; tool: string }
      }
      expect(committed.output).toMatchObject({ action: "notion.comment", ok: true, tool: "notion-create-comment" })
      const ask = harness.permissionCalls.find((entry) => entry.action === "notion.commit_comment")
      expect(ask?.metadata).toMatchObject({ required: true, input: expect.any(Object) })
      expect(ask?.save).toBeUndefined()
      expect(harness.fake.calls.filter((call) => call.tool === "notion-create-comment")).toHaveLength(1)
    } finally {
      await harness.close()
    }
  })

  test("a declined permission ask changes nothing and releases the plan for one approved ask", async () => {
    const harness = await createRegistered({ access: "ask-changes", grant: false })
    try {
      const grant = { consumer: "consumer:test", action: "notion.comment", account: "work", manifestHash: installedManifest.hash }
      const preview = await act(harness.host, {
        installed: installedManifest,
        action: "notion.comment",
        grant,
        consumer: "consumer:test",
        phase: "preview",
        input: { page_id: "p-work-1", markdown: "The migration notes read well." },
      })
      expect(preview.ok, preview.ok ? "" : preview.failure.message).toBe(true)
      if (!preview.ok || preview.phase !== "preview") return
      const planId = preview.preview.planId

      harness.setPermission("decline")
      const declined = await harness.callRpc("commit_comment", { planId }, { consumer: "consumer:test" }).then(
        () => undefined,
        (error: unknown) => error as { code?: string; data?: { next?: string } },
      )
      expect(declined?.code).toBe("PERMISSION_DENIED")
      expect(declined?.data?.next).toBe(DECLINED_NEXT_STEP)
      expect(harness.fake.calls.map((call) => call.tool)).toEqual(["notion-get-self"])
      expect(harness.emitted).toEqual([])

      harness.setPermission("allow")
      const committed = (await harness.callRpc("commit_comment", { planId }, { consumer: "consumer:test" })) as {
        output: { account: string; action: string; ok: boolean; tool: string }
        trust: string
      }
      expect(committed.trust).toBe("untrusted")
      expect(committed.output).toMatchObject({ account: "work", action: "notion.comment", ok: true, tool: "notion-create-comment" })
      expect(harness.fake.calls.map((call) => call.tool)).toEqual(["notion-get-self", "notion-get-self", "notion-create-comment"])
      expect(harness.fake.calls[2]).toMatchObject({ alias: "work", tool: "notion-create-comment" })
      expect(harness.emitted).toEqual([{ event: "changed", data: { capability: "notion.pages", account: "work", reason: "comment" } }])

      const replay = (await harness.callRpc("commit_comment", { planId }, { consumer: "consumer:test" })) as {
        output: { account: string; action: string; ok: boolean; tool: string }
        trust: string
      }
      expect(replay).toEqual(committed)
      expect(harness.fake.calls).toHaveLength(3)
    } finally {
      await harness.close()
    }
  })

  test("a plugin without grant wiring refuses a host-signed action token and leaves the plan unspent", async () => {
    const harness = await createRegistered({ access: "ask-changes", grant: false })
    try {
      const grant = { consumer: "consumer:test", action: "notion.page-delete", account: "work", manifestHash: installedManifest.hash }
      const preview = await act(harness.host, {
        installed: installedManifest,
        action: "notion.page-delete",
        grant,
        consumer: "consumer:test",
        phase: "preview",
        input: { page_ids: ["p-work-1"] },
      })
      expect(preview.ok, preview.ok ? "" : preview.failure.message).toBe(true)
      if (!preview.ok || preview.phase !== "preview") return
      const planId = preview.preview.planId
      const token = signGrant({
        key: harness.grant.privateKey,
        kid: harness.grant.kid,
        audience: PACKAGE,
        consumer: "consumer:test",
        capability: "notion.commit_page_delete",
        account: "work",
        act: "notion.page-delete",
        input: { planId },
        manifest: installedManifest.hash,
        iat: NOW_SEC - 5,
        exp: NOW_SEC + 55,
        jti: randomUUID(),
        cfm: true,
      })
      const refused = await act(harness.host, {
        installed: installedManifest,
        action: "notion.page-delete",
        grant,
        consumer: "consumer:test",
        phase: "commit",
        planId,
        [GRANT_TOKEN_FIELD]: token,
      })
      expect(refused).toMatchObject({ ok: false, failure: { code: "GRANT_INVALID" } })
      expect(harness.fake.calls.map((call) => call.tool)).toEqual(["notion-get-self"])
      expect(harness.emitted).toEqual([])

      harness.setPermission("allow")
      const committed = (await harness.callRpc("commit_page_delete", { planId }, { consumer: "consumer:test" })) as {
        output: { action: string; ok: boolean; tool: string }
      }
      expect(committed.output).toMatchObject({ action: "notion.page-delete", ok: true, tool: "notion-delete-pages" })
      expect(harness.fake.calls.some((call) => call.tool === "notion-delete-pages")).toBe(true)
    } finally {
      await harness.close()
    }
  })

  test("an uncertain write failure is not retried, reports the ambiguity, and consumes the plan", async () => {
    const harness = await createRegistered({
      grant: true,
      now: NOW_SEC,
      workspaces: {
        work: { ...WORKSPACES.work, writeFailure: { "notion-create-comment": "connection reset after dispatch" } },
        personal: WORKSPACES.personal,
      },
      aliases: ["work", "personal"],
    })
    try {
      const grant = { consumer: "consumer:test", action: "notion.comment", account: "work", manifestHash: installedManifest.hash }
      const preview = await act(harness.host, {
        installed: installedManifest,
        action: "notion.comment",
        grant,
        consumer: "consumer:test",
        phase: "preview",
        input: { page_id: "p-work-1", markdown: "The migration notes read well." },
      })
      expect(preview.ok, preview.ok ? "" : preview.failure.message).toBe(true)
      if (!preview.ok || preview.phase !== "preview") return
      const planId = preview.preview.planId

      const token = tokenFor(harness, { action: "notion.comment", method: "commit_comment", input: { planId } })
      const failed = await act(harness.host, {
        installed: installedManifest,
        action: "notion.comment",
        grant,
        consumer: "consumer:test",
        phase: "commit",
        planId,
        [GRANT_TOKEN_FIELD]: token,
      })
      expect(failed.ok).toBe(false)
      if (!failed.ok) {
        expect(failed.failure.code).toBe("UNAVAILABLE")
        expect(failed.failure.message).toContain("was dispatched, but its outcome could not be confirmed")
        expect(failed.failure.next).toContain("Do not retry automatically")
      }
      expect(harness.fake.calls.filter((call) => call.tool === "notion-create-comment")).toHaveLength(1)
      expect(harness.fake.calls).toHaveLength(3)
      expect(harness.emitted).toEqual([])

      const replayToken = tokenFor(harness, { action: "notion.comment", method: "commit_comment", input: { planId } })
      const replay = await act(harness.host, {
        installed: installedManifest,
        action: "notion.comment",
        grant,
        consumer: "consumer:test",
        phase: "commit",
        planId,
        [GRANT_TOKEN_FIELD]: replayToken,
      })
      expect(replay).toMatchObject({ ok: false, failure: { code: "PLAN_USED" } })
      expect(harness.fake.calls).toHaveLength(3)
      expect(harness.emitted).toEqual([])
    } finally {
      await harness.close()
    }
  })

  test("every action replays its committed plan once and a declined commit changes nothing", async () => {
    const harness = await createRegistered({ access: "ask-changes", grant: false })
    const inputs: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
      "notion.comment": { page_id: "p-work-1", markdown: "The migration notes read well." },
      "notion.page-create": { title: "Migration retrospective", parent: { page_id: "p-work-1" }, content: "What went well." },
      "notion.page-update": { page_id: "p-work-1", command: "update_properties", properties: { title: "Queue migration notes, revised" } },
      "notion.page-delete": { page_id: "p-work-1" },
      "notion.page-move": { page_id: "p-work-2", new_parent: { page_id: "p-work-1" } },
      "notion.page-duplicate": { page_id: "p-work-1" },
      "notion.page-restore": { page_id: "p-work-1" },
      "notion.meeting-note-create": { title: "Queue migration standup", content: "Decisions and owners." },
      "notion.database-create": { parent_page_id: "p-work-1", title: "Migration tracker", description: "Tracks the queue migration." },
      "notion.database-update": { data_source_id: "collection://tracker", title: "Queue tracker", description: "Updated tracker." },
      "notion.view-create": { data_source_id: "collection://tracker", name: "Late", type: "table" },
      "notion.calendar-create": {
        time_zone: "Europe/London",
        events: [
          {
            summary: "Queue migration sync",
            startTime: "2026-11-24T09:00:00.000Z",
            endTime: "2026-11-24T09:30:00.000Z",
            attendees: [{ email: "ana@example.com", displayName: "Ana Silva" }],
            calendar: { accountId: "cal-ana", calendarId: "cal-work" },
          },
        ],
      },
      "notion.calendar-update": {
        time_zone: "Europe/London",
        updates: [
          {
            accountId: "cal-ana",
            calendarId: "cal-work",
            eventId: "event-standup",
            eventSummary: "Queue migration standup",
            startTime: "2026-11-21T10:00:00.000Z",
            endTime: "2026-11-21T10:30:00.000Z",
          },
        ],
      },
      "notion.calendar-cancel": {
        events: [{ accountId: "cal-ana", calendarId: "cal-work", eventId: "event-review", eventSummary: "Launch review" }],
      },
    }
    const writeTools = new Set(ACTIONS.map((action) => action.tool))
    const page = (id: string, title: string, parent: string | null = null, inTrash = false) => ({ id, title, parent, in_trash: inTrash, type: "page" })
    const expectedTransitions: Readonly<Record<string, { readonly target: string; readonly before: unknown; readonly after: unknown }>> = {
      "notion.comment": { target: "page:p-work-1", before: 2, after: 3 },
      "notion.page-create": { target: "page:p-work-1", before: [], after: [{ id: "page-new-1", parent: "p-work-1" }] },
      "notion.page-update": { target: "page:p-work-1", before: page("p-work-1", "Queue migration notes"), after: page("p-work-1", "Queue migration notes, revised") },
      "notion.page-delete": {
        target: "page:p-work-1",
        before: page("p-work-1", "Queue migration notes, revised"),
        after: page("p-work-1", "Queue migration notes, revised", null, true),
      },
      "notion.page-move": { target: "page:p-work-2", before: page("p-work-2", "Launch checklist"), after: page("p-work-2", "Launch checklist", "p-work-1") },
      "notion.page-duplicate": { target: "page:p-work-1", before: [], after: ["copy-p-work-1"] },
      "notion.page-restore": {
        target: "page:p-work-1",
        before: page("p-work-1", "Queue migration notes, revised", null, true),
        after: page("p-work-1", "Queue migration notes, revised"),
      },
      "notion.meeting-note-create": { target: "workspace", before: [], after: [{ id: "meeting-note-1", title: "Queue migration standup" }] },
      "notion.database-create": { target: "page:p-work-1", before: [], after: ["database-new-1"] },
      "notion.database-update": { target: "data-source:collection://tracker", before: { title: "Existing tracker" }, after: { title: "Queue tracker" } },
      "notion.view-create": {
        target: "data-source:collection://tracker",
        before: [],
        after: [{ id: "view-new-1", name: "Late", type: "table" }],
      },
      "notion.calendar-create": {
        target: "calendar:cal-ana/cal-work",
        before: ["event-standup", "event-review", "event-malformed"],
        after: ["event-standup", "event-review", "event-malformed", "event-new-1"],
      },
      "notion.calendar-update": {
        target: "event:cal-ana/cal-work/event-standup",
        before: { summary: "Queue migration standup", start: "2026-11-21T09:00:00.000Z", end: "2026-11-21T09:30:00.000Z", status: "active" },
        after: { summary: "Queue migration standup", start: "2026-11-21T10:00:00.000Z", end: "2026-11-21T10:30:00.000Z", status: "active" },
      },
      "notion.calendar-cancel": {
        target: "event:cal-ana/cal-work/event-review",
        before: { summary: "Launch review", start: "2026-11-23T14:00:00.000Z", end: "2026-11-23T15:00:00.000Z", status: "active" },
        after: { summary: "Launch review", start: "2026-11-23T14:00:00.000Z", end: "2026-11-23T15:00:00.000Z", status: "cancelled" },
      },
    }
    const mutations = () => harness.fake.calls.filter((call) => writeTools.has(call.tool))
    const changed = () => harness.emitted.filter((entry) => entry.event === "changed")
    try {
      for (const action of ACTIONS) {
        const preview = (await harness.callRpc(action.preview, { account: "work", ...inputs[action.id]! }, { consumer: "consumer:test" })) as {
          readonly planId?: string
          readonly method?: string
        }
        expect(preview.method, action.id).toBe(action.commit)
        const planId = preview.planId
        expect(planId, action.id).toMatch(/^[A-Za-z0-9_-]{16,}$/)
        const previewCalls = harness.fake.calls.filter((call) => call.tool === action.tool).length
        const transitionsBefore = harness.fake.transitions.length
        const changedBefore = changed().length

        harness.setPermission("decline")
        await expect(harness.callRpc(action.commit, { planId }, { consumer: "consumer:test" }), action.id).rejects.toMatchObject({
          code: "PERMISSION_DENIED",
        })
        expect(harness.fake.calls.filter((call) => call.tool === action.tool).length, action.id).toBe(previewCalls)
        expect(harness.fake.transitions.length, action.id).toBe(transitionsBefore)
        expect(changed().length, action.id).toBe(changedBefore)

        harness.setPermission("allow")
        const commit = (await harness.callRpc(action.commit, { planId }, { consumer: "consumer:test" })) as {
          readonly output: { readonly account: string; readonly action: string; readonly ok: boolean; readonly tool: string }
          readonly trust: string
        }
        expect(commit.trust, action.id).toBe("untrusted")
        expect(commit.output, action.id).toMatchObject({ account: "work", action: action.id, ok: true, tool: action.tool })
        expect(harness.fake.calls.filter((call) => call.tool === action.tool).length, action.id).toBe(previewCalls + 1)
        expect(harness.fake.transitions.length, action.id).toBe(transitionsBefore + 1)
        expect(harness.fake.transitions.at(-1), action.id).toEqual({
          alias: "work",
          tool: action.tool,
          ...expectedTransitions[action.id]!,
        })
        const stateAfterCommit = JSON.stringify(harness.fake.state)
        const changedAfterCommit = changed().length
        expect(changedAfterCommit, action.id).toBe(changedBefore + 1 + (action.alsoCapabilities?.length ?? 0))

        const replay = await harness.callRpc(action.commit, { planId }, { consumer: "consumer:test" })
        expect(replay, action.id).toEqual(commit)
        expect(harness.fake.calls.filter((call) => call.tool === action.tool).length, action.id).toBe(previewCalls + 1)
        expect(harness.fake.transitions.length, action.id).toBe(transitionsBefore + 1)
        expect(JSON.stringify(harness.fake.state), action.id).toBe(stateAfterCommit)
        expect(changed().length, action.id).toBe(changedAfterCommit)
      }
      expect(mutations().length).toBe(ACTIONS.length)
      expect(harness.fake.transitions).toHaveLength(ACTIONS.length)
    } finally {
      await harness.close()
    }
  })

  test("an expired or mismatched grant is refused without running the vendor tool", async () => {
    const harness = await createRegistered({ grant: true, now: NOW_SEC })
    try {
      const grant = { consumer: "consumer:test", action: "notion.page-delete", account: "work", manifestHash: installedManifest.hash }
      const preview = await act(harness.host, {
        installed: installedManifest,
        action: "notion.page-delete",
        grant,
        consumer: "consumer:test",
        phase: "preview",
        input: { page_ids: ["p-work-1"] },
      })
      expect(preview.ok, preview.ok ? "" : preview.failure.message).toBe(true)
      if (!preview.ok || preview.phase !== "preview") return
      const planId = preview.preview.planId
      const expired = signGrant({
        key: harness.grant.privateKey,
        kid: harness.grant.kid,
        audience: PACKAGE,
        consumer: "consumer:test",
        capability: "notion.commit_page_delete",
        account: "work",
        act: "notion.page-delete",
        input: { planId },
        manifest: installedManifest.hash,
        iat: NOW_SEC - 120,
        exp: NOW_SEC - 60,
        jti: randomUUID(),
        cfm: true,
      })
      const refused = await act(harness.host, {
        installed: installedManifest,
        action: "notion.page-delete",
        grant,
        consumer: "consumer:test",
        phase: "commit",
        planId,
        [GRANT_TOKEN_FIELD]: expired,
      })
      expect(refused).toMatchObject({ ok: false, failure: { code: "GRANT_INVALID" } })
      expect(harness.fake.calls.map((call) => call.tool)).toEqual(["notion-get-self"])

      const wrongAudience = tokenFor(harness, {
        action: "notion.page-delete",
        method: "commit_page_delete",
        input: { planId },
        audience: "@we-the-rebel-alliance/other-plugin",
      })
      const wrong = await act(harness.host, {
        installed: installedManifest,
        action: "notion.page-delete",
        grant,
        consumer: "consumer:test",
        phase: "commit",
        planId,
        [GRANT_TOKEN_FIELD]: wrongAudience,
      })
      expect(wrong).toMatchObject({ ok: false, failure: { code: "GRANT_INVALID" } })
      expect(harness.fake.calls.map((call) => call.tool)).toEqual(["notion-get-self"])
    } finally {
      await harness.close()
    }
  })
})
