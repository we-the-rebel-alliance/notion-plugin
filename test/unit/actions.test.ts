import { describe, expect, test } from "vitest"
import { refusalOf } from "@we-the-rebel-alliance/plugin-contract/register"
import { ACTIONS, actionHandlers, actionManifest, COMMIT_OUTPUT, type ActionSpec } from "../../src/actions.ts"
import { manifest } from "../../src/manifest.ts"
import { createProvider } from "../../src/provider/notion.ts"
import { methodCall } from "../support/call.ts"
import { WORKSPACES } from "../support/fake-notion.ts"
import { createFakeTools, type FakeWorkspace } from "../support/fake-tools.ts"

const codeOf = (error: unknown) => refusalOf(error)?.code

/** A bus stand-in: every `changed` a commit emits is recorded here. */
function bus() {
  const sent: { event: string; data: unknown }[] = []
  return {
    sent,
    bus: {
      name: "notion",
      async emit(event: string, data: unknown) {
        sent.push({ event, data })
        return { ok: true as const }
      },
    },
  }
}

/** The plugin's handlers over the fake vendor, with the bus a commit needs. */
function handlersFor(workspaces: Readonly<Record<string, FakeWorkspace>> = WORKSPACES) {
  const fake = createFakeTools({ workspaces })
  const provider = createProvider({ tool: fake.tool, mcp: fake.mcp, owned: () => true })
  return { fake, provider, handlers: actionHandlers(provider) }
}

/** One action's invented input, as a person would enter it. */
const INPUT: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  "notion.comment": { page_id: "p-work-1", markdown: "The migration notes read well." },
  "notion.page-create": { title: "Migration retrospective", parent: { page_id: "p-work-1" }, content: "What went well." },
  "notion.page-update": { page_id: "p-work-1", command: "update_properties", properties: { title: "Queue migration notes, revised" } },
  "notion.page-delete": { page_ids: ["p-work-1"] },
  "notion.meeting-note-create": { title: "Queue migration standup" },
  "notion.calendar-create": { time_zone: "Europe/London", events: [{ summary: "Sync", startTime: "2026-11-24T09:00:00.000Z", endTime: "2026-11-24T09:30:00.000Z" }] },
  "notion.calendar-update": { time_zone: "Europe/London", updates: [{ accountId: "cal-ana", calendarId: "cal-work", eventId: "event-standup", summary: "Renamed" }] },
  "notion.calendar-cancel": { events: [{ accountId: "cal-ana", calendarId: "cal-work", eventId: "event-review" }] },
}

/** A preview answer, as a host stores it: the plan handler's own answer. */
const previewFor = async (handlers: ReturnType<typeof actionHandlers>, action: ActionSpec, account = "work") =>
  (await handlers[action.preview]!.run(INPUT[action.id]!, methodCall(account))) as Record<string, unknown>

describe("the action table", () => {
  test("declares all nine actions in the manifest's order, with a preview and a different commit", () => {
    expect(ACTIONS.map((action) => action.id)).toEqual([
      "notion.comment",
      "notion.page-create",
      "notion.page-update",
      "notion.page-delete",
      "notion.meeting-note-create",
      "notion.calendar-create",
      "notion.calendar-update",
      "notion.calendar-cancel",
    ])
    for (const action of ACTIONS) {
      expect(action.preview).not.toBe(action.commit)
      expect(action.preview).toBe(`plan_${action.commit.replace(/^commit_/, "")}`)
    }
    expect(manifest.actions.map((action) => action.id)).toEqual(["notion.revoke", ...ACTIONS.map((action) => action.id)])
  })

  test("classifies every effect honestly, and keeps each commit's class beside its effect", () => {
    const expected: Readonly<Record<string, { effect: string; className: string; reversible: boolean }>> = {
      "notion.comment": { effect: "notify", className: "send", reversible: false },
      "notion.page-create": { effect: "notify", className: "write", reversible: true },
      "notion.page-update": { effect: "local", className: "write", reversible: true },
      "notion.page-delete": { effect: "irreversible", className: "delete", reversible: true },
      "notion.meeting-note-create": { effect: "local", className: "write", reversible: true },
      "notion.calendar-create": { effect: "notify", className: "send", reversible: true },
      "notion.calendar-update": { effect: "notify", className: "send", reversible: true },
      "notion.calendar-cancel": { effect: "irreversible", className: "delete", reversible: false },
    }
    for (const action of manifest.actions) {
      const truth = expected[action.id]
      if (truth === undefined) continue
      expect(action.effect, action.id).toBe(truth.effect)
      expect(manifest.methods[action.commit]?.class, action.id).toBe(truth.className)
      expect(action.reversible, action.id).toBe(truth.reversible)
    }
  })

  test("binds each action to the source it writes to, and each commit to exactly one vendor tool", () => {
    const sources: Readonly<Record<string, readonly string[] | undefined>> = {
      "notion.comment": ["notion.pages"],
      "notion.page-create": ["notion.pages"],
      "notion.page-update": ["notion.pages"],
      "notion.page-delete": ["notion.pages"],
      "notion.meeting-note-create": ["notion.pages"],
      "notion.calendar-create": ["notion.calendar"],
      "notion.calendar-update": ["notion.calendar"],
      "notion.calendar-cancel": ["notion.calendar"],
    }
    for (const action of manifest.actions) {
      expect(action.appliesTo?.sources, action.id).toEqual(sources[action.id])
      if (action.id === "notion.revoke") continue
      const commit = manifest.methods[action.commit]
      expect(commit?.operations, action.id).toHaveLength(1)
      expect(String(commit?.operations?.[0]).startsWith("notion-"), action.id).toBe(true)
    }
  })

  test("every declared action is the one the manifest carries, and every output is the commit's", () => {
    // Compare by id: the manifest's copy is only in step once the fixture and docs are regenerated from ACTIONS.
    const rendered = actionManifest()
    expect(rendered.actions.map((action) => action["id"])).toEqual(manifest.actions.filter((action) => action.id !== "notion.revoke").map((action) => action.id))
    for (const declared of rendered.actions) {
      const onDisk = manifest.actions.find((action) => action.id === declared["id"])
      expect(onDisk).toEqual(declared)
    }
    for (const action of ACTIONS) expect(action.output).toEqual(COMMIT_OUTPUT)
  })
})

describe("a preview", () => {
  test("writes nothing, calls Notion not at all, and answers the plan its commit runs", async () => {
    const { fake, handlers } = handlersFor()
    for (const action of ACTIONS) {
      const preview = await previewFor(handlers, action)
      expect(preview["method"], action.id).toBe(action.commit)
      expect(preview["trust"], action.id).toBe("untrusted")
      expect(preview["changes"], action.id).toBeInstanceOf(Array)
      expect((preview["changes"] as unknown[]).length, action.id).toBeGreaterThan(0)
      expect(preview["vendor"], action.id).toMatchObject({ tool: action.tool })
      expect(preview["output"], action.id).toMatchObject({ action: action.id, tool: action.tool, account: "work" })
    }
    expect(fake.calls).toEqual([])
  })

  test("names the parties a change reaches, and one change at least", async () => {
    const { handlers } = handlersFor()
    const comment = await previewFor(handlers, ACTIONS[0]!)
    expect(comment["reaches"]).toEqual([{ id: "notion-page:p-work-1", label: "Everyone who can see the page" }])
    expect(comment["changes"]).toEqual(expect.arrayContaining([expect.stringContaining("Post a comment on the page p-work-1")]))
    // A local note names no party and writes only to the person's own workspace.
    const note = await previewFor(handlers, ACTIONS.find((action) => action.id === "notion.meeting-note-create")!)
    expect(note["reaches"]).toBeUndefined()
  })

  test("builds the exact vendor input, and never invents a field the vendor does not take", async () => {
    const { handlers } = handlersFor()
    const comment = (await previewFor(handlers, ACTIONS[0]!))["vendor"] as { input: Record<string, unknown> }
    expect(comment.input).toEqual({ page_id: "p-work-1", markdown: "The migration notes read well." })

    const remove = (await previewFor(handlers, ACTIONS.find((action) => action.id === "notion.page-delete")!))["vendor"] as { input: Record<string, unknown> }
    expect(remove.input).toEqual({ page_ids: ["p-work-1"], user_confirmed: true })
  })

  test("refuses input the vendor would reject: a missing field, a bad time, two parents at once", async () => {
    const { handlers } = handlersFor()
    const comment = handlers["plan_comment"]!
    await expect(comment.run({ markdown: "No page" }, methodCall("work"))).rejects.toSatisfy((error: unknown) => codeOf(error) === "INPUT_INVALID")
    await expect(comment.run({ page_id: "p", markdown: "x", reply_to_comment_id: "c", discussion_id: "d" }, methodCall("work"))).rejects.toSatisfy(
      (error: unknown) => codeOf(error) === "INPUT_INVALID",
    )

    const create = handlers["plan_calendar_create"]!
    await expect(create.run({ time_zone: "UTC", events: [{ summary: "x", startTime: "2026-11-24", endTime: "2026-11-24" }] }, methodCall("work"))).rejects.toSatisfy(
      (error: unknown) => codeOf(error) === "INPUT_INVALID",
    )
    await expect(create.run({ time_zone: "UTC", events: [{ summary: "x", startTime: "2026-11-24T10:00:00Z", endTime: "2026-11-24T09:00:00Z" }] }, methodCall("work"))).rejects.toSatisfy(
      (error: unknown) => codeOf(error) === "INPUT_INVALID",
    )

    const pageCreate = handlers["plan_page_create"]!
    await expect(pageCreate.run({ title: "x", parent: { page_id: "p", database_id: "d" } }, methodCall("work"))).rejects.toSatisfy((error: unknown) => codeOf(error) === "INPUT_INVALID")
    await expect(pageCreate.run({ title: "x" }, methodCall("work"))).rejects.toSatisfy((error: unknown) => codeOf(error) === "INPUT_INVALID")
  })

  test("names the account it was planned for, so a commit from another alias is refused", async () => {
    const { handlers } = handlersFor()
    const preview = await previewFor(handlers, ACTIONS[0]!, "personal")
    expect((preview["output"] as { account: string }).account).toBe("personal")
    const { bus: writer } = bus()
    await expect(handlers["commit_comment"]!.run({ planId: "plan_1" }, { ...methodCall("work"), plan: preview, bus: writer } as never)).rejects.toSatisfy(
      (error: unknown) => codeOf(error) === "ACCOUNT_MISMATCH",
    )
  })
})

describe("the vendor shapes a plan builds", () => {
  test("a calendar create names each period's type", async () => {
    const { handlers } = handlersFor()
    const preview = await previewFor(handlers, ACTIONS.find((action) => action.id === "notion.calendar-create")!)
    const input = (preview["vendor"] as { input: { events: { period: { type: string } }[] } }).input
    expect(input.events[0]?.period.type).toBe("DATE_TIME")
  })

  test("a calendar update nests the event, names UPDATE or RSVP in capitals, and types the period", async () => {
    const { handlers } = handlersFor()
    const change = (await handlers["plan_calendar_update"]!.run(
      {
        time_zone: "Europe/London",
        updates: [{ accountId: "cal-ana", calendarId: "cal-work", eventId: "event-standup", startTime: "2026-11-21T10:00:00Z", endTime: "2026-11-21T10:30:00Z" }],
      },
      methodCall("work"),
    )) as { vendor: { input: { updates: Record<string, unknown>[] } } }
    const changed = change.vendor.input.updates[0]!
    expect(changed["updateType"]).toBe("UPDATE")
    expect(changed["event"]).toEqual({ calendar: { accountId: "cal-ana", calendarId: "cal-work" }, eventId: "event-standup" })
    expect(changed["calendar"]).toBeUndefined()
    expect((changed["update"] as { period: { type: string } }).period.type).toBe("DATE_TIME")

    const answered = (await handlers["plan_calendar_update"]!.run(
      { time_zone: "Europe/London", updates: [{ accountId: "cal-ana", calendarId: "cal-work", eventId: "event-standup", responseStatus: "accepted" }] },
      methodCall("work"),
    )) as { vendor: { input: { updates: Record<string, unknown>[] } } }
    const rsvp = answered.vendor.input.updates[0]!
    expect(rsvp["updateType"]).toBe("RSVP")
    expect(rsvp["event"]).toEqual({ calendar: { accountId: "cal-ana", calendarId: "cal-work" }, eventId: "event-standup" })
    expect(rsvp["rsvp"]).toEqual({ responseStatus: "accepted" })
    expect(rsvp["update"]).toBeUndefined()
  })

  test("a page update forwards exactly the field its command takes", async () => {
    const { handlers } = handlersFor()
    const run = (input: Record<string, unknown>) => handlers["plan_page_update"]!.run({ page_id: "p-work-1", ...input }, methodCall("work")) as Promise<{ vendor: { input: Record<string, unknown> } }>

    expect((await run({ command: "replace_content", new_str: "A whole new body." })).vendor.input).toEqual({ page_id: "p-work-1", command: "replace_content", new_str: "A whole new body." })
    expect((await run({ command: "insert_content", content: "- one" })).vendor.input).toEqual({ page_id: "p-work-1", command: "insert_content", content: "- one" })
    expect((await run({ command: "apply_template", template_id: "tpl-1" })).vendor.input).toEqual({ page_id: "p-work-1", command: "apply_template", template_id: "tpl-1" })
    // update_content keeps the exact whitespace of old_str, which is what Notion matches on.
    const exact = "## Plan\n\n  indented line"
    const update = (await run({ command: "update_content", content_updates: [{ old_str: exact, new_str: "## Plan\n\n    deeper" }] })).vendor.input
    expect((update["content_updates"] as { old_str: string }[])[0]?.old_str).toBe(exact)
  })

  test("a page update refuses the wrong field for its command, and a null properties object", async () => {
    const { handlers } = handlersFor()
    const run = (input: Record<string, unknown>) => handlers["plan_page_update"]!.run({ page_id: "p-work-1", ...input }, methodCall("work"))
    const invalid = (error: unknown) => codeOf(error) === "INPUT_INVALID"

    await expect(run({ command: "replace_content" })).rejects.toSatisfy(invalid)
    await expect(run({ command: "apply_template" })).rejects.toSatisfy(invalid)
    await expect(run({ command: "update_content", content: "bare body" })).rejects.toSatisfy(invalid)
    await expect(run({ command: "insert_content", content_updates: [{ old_str: "a", new_str: "b" }] })).rejects.toSatisfy(invalid)
    await expect(run({ command: "update_properties", properties: null })).rejects.toSatisfy(invalid)
    await expect(run({ command: "update_properties", properties: {}, new_str: "x" })).rejects.toSatisfy(invalid)
  })

  test("a calendar action refuses an absent or empty list rather than sending nothing", async () => {
    const { handlers } = handlersFor()
    const invalid = (error: unknown) => codeOf(error) === "INPUT_INVALID"
    await expect(handlers["plan_calendar_create"]!.run({ time_zone: "UTC" }, methodCall("work"))).rejects.toSatisfy(invalid)
    await expect(handlers["plan_calendar_update"]!.run({ time_zone: "UTC" }, methodCall("work"))).rejects.toSatisfy(invalid)
    await expect(handlers["plan_calendar_cancel"]!.run({ events: [] }, methodCall("work"))).rejects.toSatisfy(invalid)
  })

  test("a party's id stays inside 320 characters, however long the address", async () => {
    const { handlers } = handlersFor()
    const local = "a".repeat(300)
    const preview = (await handlers["plan_calendar_create"]!.run(
      {
        time_zone: "UTC",
        events: [{ summary: "Sync", startTime: "2026-11-24T09:00:00Z", endTime: "2026-11-24T09:30:00Z", attendees: [{ email: `${local}@example.com` }] }],
      },
      methodCall("work"),
    )) as { reaches?: { id: string }[] }
    for (const party of preview.reaches ?? []) expect(party.id.length).toBeLessThanOrEqual(320)
  })
})

describe("a commit", () => {
  test("runs the one vendor tool the plan recorded, then emits changed for its source", async () => {
    const { fake, handlers } = handlersFor()
    for (const action of ACTIONS) {
      const preview = await previewFor(handlers, action)
      const recorded = bus()
      const answer = (await handlers[action.commit]!.run({ planId: `plan_${action.commit}` }, { ...methodCall("work"), plan: preview, bus: recorded.bus } as never)) as {
        account: string
        action: string
        ok: boolean
        tool: string
      }
      expect(answer, action.id).toMatchObject({ account: "work", action: action.id, ok: true, tool: action.tool })
      const call = fake.calls[fake.calls.length - 1]
      expect(call?.tool, action.id).toBe(action.tool)
      expect(call?.alias, action.id).toBe("work")
      const reason = action.commit.replace(/^commit_/, "")
      const expected = [action.capability, ...(action.alsoCapabilities ?? [])].map((capability) => ({
        event: "changed",
        data: { capability, account: "work", reason },
      }))
      expect(recorded.sent, action.id).toEqual(expected)
    }
  })

  test("passes the vendor input the preview recorded, byte for byte", async () => {
    const { fake, handlers } = handlersFor()
    const action = ACTIONS.find((entry) => entry.id === "notion.calendar-create")!
    const preview = await previewFor(handlers, action)
    const { bus: writer } = bus()
    await handlers[action.commit]!.run({ planId: "plan_1" }, { ...methodCall("work"), plan: preview, bus: writer } as never)
    const call = fake.calls.find((entry) => entry.tool === action.tool)
    expect(call?.input).toEqual((preview["vendor"] as { input: unknown }).input)
    expect(call?.input).toEqual({
      timeZone: "Europe/London",
      events: [
        {
          summary: "Sync",
          period: {
            type: "DATE_TIME",
            start: { dateTime: "2026-11-24T09:00:00.000Z", timeZone: "Europe/London" },
            end: { dateTime: "2026-11-24T09:30:00.000Z", timeZone: "Europe/London" },
          },
        },
      ],
    })
  })

  test("refuses a plan that is not this action's, or that names another tool", async () => {
    const { handlers } = handlersFor()
    const { bus: writer } = bus()
    const commit = handlers["commit_comment"]!
    await expect(commit.run({ planId: "plan_1" }, { ...methodCall("work"), plan: { method: "commit_page_delete" }, bus: writer } as never)).rejects.toSatisfy(
      (error: unknown) => codeOf(error) === "PLAN_INVALID",
    )
    const foreign = { method: "commit_comment", output: { account: "work" }, vendor: { tool: "notion-delete-pages", input: {} } }
    await expect(commit.run({ planId: "plan_1" }, { ...methodCall("work"), plan: foreign, bus: writer } as never)).rejects.toSatisfy(
      (error: unknown) => codeOf(error) === "PLAN_INVALID",
    )
  })

  test("leaves out an answer too large to carry, and still succeeds", async () => {
    const fake = createFakeTools({ workspaces: WORKSPACES })
    const huge = createProvider({
      tool: {
        list: async () => [
          {
            id: "notion-work_notion-create-comment",
            name: "notion-create-comment",
            execute: async () => ({ output: { padding: "x".repeat(20_000) } }),
          },
        ],
      } as never,
      mcp: fake.mcp,
      owned: () => true,
    })
    const handlers = actionHandlers(huge)
    const preview = await previewFor(handlers, ACTIONS[0]!)
    const { bus: writer } = bus()
    const answer = (await handlers["commit_comment"]!.run({ planId: "plan_1" }, { ...methodCall("work"), plan: preview, bus: writer } as never)) as Record<string, unknown>
    expect(answer["ok"]).toBe(true)
    expect(answer["answer"]).toBeUndefined()
  })

  test("maps the vendor's own failure to a contract code and emits no changed", async () => {
    const { handlers } = handlersFor({ work: { ...WORKSPACES.work, writeFailure: { "notion-create-comment": "rate_limited retry_after_seconds 20" } } })
    const preview = await previewFor(handlers, ACTIONS[0]!)
    const recorded = bus()
    await expect(handlers["commit_comment"]!.run({ planId: "plan_1" }, { ...methodCall("work"), plan: preview, bus: recorded.bus } as never)).rejects.toSatisfy(
      (error: unknown) => codeOf(error) === "RATE_LIMITED",
    )
    expect(recorded.sent).toEqual([])
  })
})
