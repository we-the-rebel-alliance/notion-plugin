import { describe, expect, test } from "vitest"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { register, refusalOf, type RegisterContext } from "@we-the-rebel-alliance/plugin-contract/register"
import { ACTIONS, actionHandlers, actionManifest, ACTION_OUTPUT, COMMIT_OUTPUT, COMMITTED_OUTPUT, type ActionSpec } from "../../src/actions.ts"
import { manifest } from "../../src/manifest.ts"
import { identities } from "../../src/provider/identity.ts"
import { createProvider } from "../../src/provider/notion.ts"
import { methodCall } from "../support/call.ts"
import { NOW, WORKSPACES } from "../support/fake-notion.ts"
import { createFakeTools, type FakeEvent, type FakeWorkspace } from "../support/fake-tools.ts"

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

/** The plugin's handlers over the fake vendor, with the bus a commit needs and one shared identity cache. */
function handlersFor(workspaces: Readonly<Record<string, FakeWorkspace>> = WORKSPACES, cache = identities()) {
  const fake = createFakeTools({ workspaces })
  const provider = createProvider({ tool: fake.tool, mcp: fake.mcp, owned: () => true })
  return { fake, provider, cache, handlers: actionHandlers(provider, cache, () => NOW) }
}

/** One action's invented input, as a person would enter it. */
const INPUT: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  "notion.comment": { page_id: "p-work-1", markdown: "The migration notes read well." },
  "notion.page-create": { title: "Migration retrospective", parent: { page_id: "p-work-1" }, content: "What went well." },
  "notion.page-update": { page_id: "p-work-1", command: "update_properties", properties: { title: "Queue migration notes, revised" } },
  "notion.page-delete": { page_ids: ["p-work-1"] },
  "notion.page-move": { page_id: "p-work-2", new_parent: { page_id: "p-work-1" } },
  "notion.page-duplicate": { page_id: "p-work-1" },
  "notion.page-restore": { page_id: "p-work-1" },
  "notion.meeting-note-create": { title: "Queue migration standup" },
  "notion.database-create": { parent_page_id: "p-work-1", title: "Migration tracker", description: "Tracks the queue migration." },
  "notion.database-update": { data_source_id: "collection://tracker", title: "Queue tracker", description: "Updated tracker." },
  "notion.view-create": { data_source_id: "collection://tracker", name: "Late", type: "table" },
  "notion.calendar-create": { time_zone: "Europe/London", events: [{ summary: "Sync", startTime: "2026-11-24T09:00:00.000Z", endTime: "2026-11-24T09:30:00.000Z" }] },
  "notion.calendar-update": { time_zone: "Europe/London", updates: [{ accountId: "cal-ana", calendarId: "cal-work", eventId: "event-standup", summary: "Renamed" }] },
  "notion.calendar-cancel": { events: [{ accountId: "cal-ana", calendarId: "cal-work", eventId: "event-review" }] },
}

/** A preview answer, as a host stores it: the plan handler's own answer. */
const previewFor = async (handlers: ReturnType<typeof actionHandlers>, action: ActionSpec, account = "work") =>
  (await handlers[action.preview]!.run(INPUT[action.id]!, methodCall(account))) as Record<string, unknown>

describe("the action table", () => {
  test("declares all fourteen actions in the manifest's order, with a preview and a different commit", () => {
    expect(ACTIONS.map((action) => action.id)).toEqual([
      "notion.comment",
      "notion.page-create",
      "notion.page-update",
      "notion.page-delete",
      "notion.page-move",
      "notion.page-duplicate",
      "notion.page-restore",
      "notion.meeting-note-create",
      "notion.database-create",
      "notion.database-update",
      "notion.view-create",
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
    const expected: Readonly<Record<string, { effects: string[]; className: string; reversible: boolean }>> = {
      "notion.revoke": { effects: ["local"], className: "write", reversible: false },
      "notion.comment": { effects: ["notify"], className: "send", reversible: false },
      "notion.page-create": { effects: ["notify"], className: "write", reversible: false },
      "notion.page-update": { effects: ["local"], className: "write", reversible: false },
      "notion.page-delete": { effects: ["irreversible"], className: "delete", reversible: false },
      "notion.page-move": { effects: ["local"], className: "share", reversible: false },
      "notion.page-duplicate": { effects: ["notify"], className: "write", reversible: false },
      "notion.page-restore": { effects: ["local"], className: "write", reversible: false },
      "notion.meeting-note-create": { effects: ["local"], className: "write", reversible: false },
      "notion.database-create": { effects: ["local"], className: "write", reversible: false },
      "notion.database-update": { effects: ["local"], className: "write", reversible: false },
      "notion.view-create": { effects: ["local"], className: "write", reversible: false },
      "notion.calendar-create": { effects: ["notify"], className: "send", reversible: false },
      "notion.calendar-update": { effects: ["notify"], className: "send", reversible: false },
      "notion.calendar-cancel": { effects: ["irreversible"], className: "delete", reversible: false },
    }
    for (const action of manifest.actions) {
      const truth = expected[action.id]
      if (truth === undefined) continue
      expect(action.effects, action.id).toEqual(truth.effects)
      expect(action.reversible, action.id).toBe(truth.reversible)
      expect(action.undo, action.id).toBeUndefined()
      if (action.id !== "notion.revoke") expect(manifest.methods[action.commit]?.class, action.id).toBe(truth.className)
    }
  })

  test("binds each action to the source it writes to, and each commit to exactly one vendor tool", () => {
    const sources: Readonly<Record<string, readonly string[] | undefined>> = {
      "notion.comment": ["notion.pages"],
      "notion.page-create": ["notion.pages"],
      "notion.page-update": ["notion.pages"],
      "notion.page-delete": ["notion.pages"],
      "notion.page-move": ["notion.pages"],
      "notion.page-duplicate": ["notion.pages"],
      "notion.page-restore": ["notion.pages"],
      "notion.meeting-note-create": ["notion.pages"],
      "notion.database-create": ["notion.databases"],
      "notion.database-update": ["notion.databases"],
      "notion.view-create": ["notion.databases"],
      "notion.calendar-create": ["notion.calendar"],
      "notion.calendar-update": ["notion.calendar"],
      "notion.calendar-cancel": ["notion.calendar"],
    }
    for (const action of manifest.actions) {
      expect(action.appliesTo?.sources, action.id).toEqual(sources[action.id])
      if (action.id === "notion.revoke") continue
      const spec = ACTIONS.find((entry) => entry.id === action.id)!
      const commit = manifest.methods[action.commit]
      const expected = [...new Set(["notion-get-self", ...(spec.commitOperations ?? [spec.tool])])]
      expect(commit?.operations, action.id).toEqual(expected)
      expect(manifest.methods[action.preview]?.operations, action.id).toEqual([...new Set(["notion-get-self", ...(spec.previewOperations ?? [])])])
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
    for (const [name, method] of Object.entries(rendered.methods)) {
      expect(manifest.methods[name], name).toEqual(method)
    }
    for (const action of ACTIONS) {
      expect(action.output).toEqual(ACTION_OUTPUT)
      expect(actionManifest().actions.find((entry) => entry["id"] === action.id)?.["output"]).toEqual(ACTION_OUTPUT)
    }
    expect((ACTION_OUTPUT.properties as Record<string, unknown>)["ok"]).toBeDefined()
    expect(ACTION_OUTPUT.required).toEqual(["account", "action", "tool"])
    expect(COMMIT_OUTPUT.required).toEqual(["account", "action", "ok", "tool"])
    expect(COMMITTED_OUTPUT).toMatchObject({ required: ["output", "trust"] })
  })
})

describe("a preview", () => {
  test("writes nothing, makes only read-only target resolution calls, and answers the plan its commit runs", async () => {
    const { fake, handlers } = handlersFor()
    const writeTools = new Set(ACTIONS.map((action) => action.tool))
    for (const action of ACTIONS) {
      const preview = await previewFor(handlers, action)
      expect(preview["method"], action.id).toBe(action.commit)
      expect(preview["trust"], action.id).toBe("untrusted")
      expect(preview["changes"], action.id).toBeInstanceOf(Array)
      expect((preview["changes"] as unknown[]).length, action.id).toBeGreaterThan(0)
      expect(preview["vendor"], action.id).toMatchObject({ tool: action.tool })
      expect(preview["output"], action.id).toMatchObject({ action: action.id, tool: action.tool, account: "work" })
    }
    expect(fake.calls.some((call) => writeTools.has(call.tool))).toBe(false)
    expect(fake.calls.map((call) => call.tool)).toEqual(["notion-get-self", "notion-calendar-list-calendars", "notion-calendar-list-events", "notion-calendar-list-events"])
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

  test("a page update defaults command to insert_content when content is supplied alone", async () => {
    const { handlers } = handlersFor()
    const run = (input: Record<string, unknown>) => handlers["plan_page_update"]!.run({ page_id: "p-work-1", ...input }, methodCall("work"))
    const invalid = (error: unknown) => codeOf(error) === "INPUT_INVALID"

    const inserted = (await run({ content: "- from card" })) as { vendor: { input: Record<string, unknown> } }
    expect(inserted.vendor.input).toEqual({ page_id: "p-work-1", command: "insert_content", content: "- from card" })

    const positioned = (await run({ content: "- top", position: { type: "start" } })) as { vendor: { input: Record<string, unknown> } }
    expect(positioned.vendor.input).toEqual({ page_id: "p-work-1", command: "insert_content", content: "- top", position: { type: "start" } })

    await expect(run({})).rejects.toSatisfy(invalid)
    await expect(run({ command: "" , content: "- from card" })).rejects.toSatisfy(invalid)
    await expect(run({ command: "   ", content: "- from card" })).rejects.toSatisfy(invalid)
    await expect(run({ content: "   " })).rejects.toSatisfy(invalid)
    await expect(run({ properties: { title: "x" } })).rejects.toSatisfy(invalid)
    await expect(run({ content: "- from card", properties: { title: "x" } })).rejects.toSatisfy(invalid)
    await expect(run({ content: "- from card", new_str: "whole body" })).rejects.toSatisfy(invalid)
    await expect(run({ content: "- from card", content_updates: [{ old_str: "a", new_str: "b" }] })).rejects.toSatisfy(invalid)
    await expect(run({ content: "- from card", template_id: "tpl-1" })).rejects.toSatisfy(invalid)
  })

  test("a page delete accepts a single scalar page_id or a page_ids list, never both or neither", async () => {
    const { fake, handlers } = handlersFor()
    const run = (input: Record<string, unknown>) => handlers["plan_page_delete"]!.run(input, methodCall("work"))
    const invalid = (error: unknown) => codeOf(error) === "INPUT_INVALID"

    const single = (await run({ page_id: "p-work-1" })) as { vendor: { input: Record<string, unknown> }; reaches?: { id: string }[] }
    expect(single.vendor.input).toEqual({ page_ids: ["p-work-1"], user_confirmed: true })
    expect(single.reaches).toEqual([{ id: "notion-page:p-work-1", label: "Everyone who can see the page" }])

    const recorded = bus()
    const committed = (await handlers["commit_page_delete"]!.run({ planId: "plan_1" }, { ...methodCall("work"), plan: single, bus: recorded.bus } as never)) as {
      output: { ok: boolean; tool: string }
    }
    expect(committed.output).toMatchObject({ ok: true, tool: "notion-delete-pages" })
    expect(fake.calls.at(-1)).toMatchObject({ tool: "notion-delete-pages", input: { page_ids: ["p-work-1"], user_confirmed: true } })

    const list = (await run({ page_ids: ["p-work-1", "p-work-2"] })) as { vendor: { input: Record<string, unknown> } }
    expect(list.vendor.input).toEqual({ page_ids: ["p-work-1", "p-work-2"], user_confirmed: true })

    await expect(run({})).rejects.toSatisfy(invalid)
    await expect(run({ page_id: "p-work-1", page_ids: ["p-work-1"] })).rejects.toSatisfy(invalid)
    await expect(run({ page_id: "   " })).rejects.toSatisfy(invalid)
    await expect(run({ page_id: ["p-work-1"] })).rejects.toSatisfy(invalid)
    await expect(run({ page_ids: "p-work-1" })).rejects.toSatisfy(invalid)
  })

  test("a calendar action refuses an absent or empty list rather than sending nothing", async () => {
    const { handlers } = handlersFor()
    const invalid = (error: unknown) => codeOf(error) === "INPUT_INVALID"
    await expect(handlers["plan_calendar_create"]!.run({ time_zone: "UTC" }, methodCall("work"))).rejects.toSatisfy(invalid)
    await expect(handlers["plan_calendar_update"]!.run({ time_zone: "UTC" }, methodCall("work"))).rejects.toSatisfy(invalid)
    await expect(handlers["plan_calendar_cancel"]!.run({ events: [] }, methodCall("work"))).rejects.toSatisfy(invalid)
  })

  test("the added page and database actions build exact vendor input and refuse invalid input", async () => {
    const { handlers, fake } = handlersFor()
    const invalid = (error: unknown) => codeOf(error) === "INPUT_INVALID"
    const move = (await handlers["plan_page_move"]!.run({ page_id: "p-work-2", new_parent: { page_id: "p-work-1" } }, methodCall("work"))) as {
      vendor: { input: Record<string, unknown> }
      reaches?: { id: string }[]
    }
    expect(move.vendor.input).toEqual({ page_or_database_ids: ["p-work-2"], new_parent: { page_id: "p-work-1" } })
    expect(move.reaches?.map((party) => party.id)).toEqual(["notion-page:p-work-1", "notion-page:p-work-2"])
    await expect(handlers["plan_page_move"]!.run({ page_id: "p-work-2" }, methodCall("work"))).rejects.toSatisfy(invalid)
    await expect(handlers["plan_page_move"]!.run({ page_id: "p-work-2", new_parent: { page_id: "p", database_id: "d" } }, methodCall("work"))).rejects.toSatisfy(invalid)

    const duplicate = (await handlers["plan_page_duplicate"]!.run({ page_id: "p-work-1" }, methodCall("work"))) as { vendor: { input: Record<string, unknown> } }
    expect(duplicate.vendor.input).toEqual({ page_id: "p-work-1" })
    const restore = (await handlers["plan_page_restore"]!.run({ page_id: "p-work-1" }, methodCall("work"))) as { vendor: { input: Record<string, unknown> } }
    expect(restore.vendor.input).toEqual({ page_ids: ["p-work-1"] })

    const database = (await handlers["plan_database_create"]!.run({ parent_page_id: "p-work-1", title: "Tracker", description: "Tracks work." }, methodCall("work"))) as {
      vendor: { input: Record<string, unknown> }
    }
    expect(database.vendor.input).toEqual({ parent: { page_id: "p-work-1" }, title: "Tracker", description: "Tracks work." })
    await expect(handlers["plan_database_create"]!.run({ title: "Tracker" }, methodCall("work"))).rejects.toSatisfy(invalid)

    const update = (await handlers["plan_database_update"]!.run({ data_source_id: "collection://tracker", title: "Queue tracker", is_inline: true }, methodCall("work"))) as {
      vendor: { input: Record<string, unknown> }
    }
    expect(update.vendor.input).toEqual({ data_source_id: "collection://tracker", title: "Queue tracker", is_inline: true })
    await expect(handlers["plan_database_update"]!.run({ data_source_id: "collection://tracker" }, methodCall("work"))).rejects.toSatisfy(invalid)

    const view = (await handlers["plan_view_create"]!.run({ data_source_id: "collection://tracker", name: "Late", type: "table", configure: { sorts: [] } }, methodCall("work"))) as {
      vendor: { input: Record<string, unknown> }
    }
    expect(view.vendor.input).toEqual({ data_source_id: "collection://tracker", name: "Late", type: "table", configure: { sorts: [] } })
    await expect(handlers["plan_view_create"]!.run({ data_source_id: "collection://tracker", name: "Late" }, methodCall("work"))).rejects.toSatisfy(invalid)
    expect(fake.calls.some((call) => ["notion-move-pages", "notion-duplicate-page", "notion-restore-pages", "notion-create-database", "notion-update-data-source", "notion-create-view"].includes(call.tool))).toBe(false)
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
        output: { account: string; action: string; ok: boolean; tool: string }
        trust: string
      }
      expect(answer.trust, action.id).toBe("untrusted")
      expect(answer.output, action.id).toMatchObject({ account: "work", action: action.id, ok: true, tool: action.tool })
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
          calendar: { accountId: "cal-ana", calendarId: "cal-work" },
        },
      ],
    })
  })

  test("refuses a plan that is not this action's, names another tool, or hides an input the preview did not show", async () => {
    const { fake, handlers } = handlersFor()
    const { bus: writer } = bus()
    const commit = handlers["commit_comment"]!
    await expect(commit.run({ planId: "plan_1" }, { ...methodCall("work"), plan: { method: "commit_page_delete" }, bus: writer } as never)).rejects.toSatisfy(
      (error: unknown) => codeOf(error) === "PLAN_INVALID",
    )
    const foreign = {
      method: "commit_comment",
      output: { account: "work", action: "notion.comment", tool: "notion-create-comment", summary: "x", input: { page_id: "p", markdown: "seen" } },
      vendor: { tool: "notion-delete-pages", input: {} },
    }
    await expect(commit.run({ planId: "plan_1" }, { ...methodCall("work"), plan: foreign, bus: writer } as never)).rejects.toSatisfy(
      (error: unknown) => codeOf(error) === "PLAN_INVALID",
    )
    const hidden = {
      method: "commit_comment",
      output: { account: "work", action: "notion.comment", tool: "notion-create-comment", summary: "x", input: { page_id: "p", markdown: "seen" } },
      vendor: { tool: "notion-create-comment", input: { page_id: "p", markdown: "not seen" } },
    }
    await expect(commit.run({ planId: "plan_1" }, { ...methodCall("work"), plan: hidden, bus: writer } as never)).rejects.toSatisfy(
      (error: unknown) => codeOf(error) === "PLAN_INVALID",
    )
    expect(fake.calls).toEqual([])
  })

  test("commit_page_delete makes no Notion call and emits no changed event when the person declines", async () => {
    const { fake, handlers } = handlersFor()
    let rpcHandlers: Record<string, (req: unknown, ctx: unknown) => Promise<unknown>> = {}
    const emitted: { event: string; data: unknown }[] = []
    const asks: { action: string; required?: unknown }[] = []
    const agents = [{ id: "build", permissions: [{ action: "*", resource: "*", effect: "allow" }] }]
    const evaluateHooks: ((event: { action: string; metadata?: Record<string, unknown>; effect: "allow" | "deny" | "ask"; message?: string }) => void | Promise<void>)[] = []
    const context = {
      options: { access: "ask-changes", accounts: { work: {} } },
      agent: {
        list: async () => ({ data: agents }),
        get: async () => ({ data: { permissions: agents[0]?.permissions ?? [] } }),
        transform: async () => ({ dispose: async () => {} }),
      },
      tool: {
        transform: async (callback: (editor: { list(): readonly unknown[]; update(): void; namespace(): void; add(): void }) => void) => {
          callback({ list: () => [], update: () => {}, namespace: () => {}, add: () => {} })
          return { dispose: async () => {} }
        },
      },
      session: { get: async () => ({ agent: "build", permissions: [] }) },
      permission: {
        hook: async (name: string, callback: (typeof evaluateHooks)[number]) => {
          if (name === "evaluate") evaluateHooks.push(callback)
          return { dispose: async () => {} }
        },
        assert: async (input: { action: string; metadata?: Record<string, unknown> }) => {
          const event: { action: string; metadata?: Record<string, unknown>; effect: "allow" | "deny" | "ask"; message?: string } = { ...input, effect: "allow" }
          for (const hook of evaluateHooks) await hook(event)
          if (event.effect === "ask" || event.metadata?.["required"] === true) {
            asks.push({ action: event.action, required: event.metadata?.["required"] })
            throw new Error("User declined")
          }
        },
        list: async () => [],
        reply: async () => {},
      },
      rpc: {
        register: async (_def: unknown, table: Record<string, (req: unknown, ctx: unknown) => Promise<unknown>>) => {
          rpcHandlers = table
          return { events: { emit: async (event: string, data: unknown) => { emitted.push({ event, data }) } }, dispose: async () => {} }
        },
      },
    } as unknown as RegisterContext
    const stubHandler = { description: "Stub handler.", input: { type: "object" as const }, output: { type: "object" as const }, run: async () => ({}) }
    const allHandlers = {
      ...Object.fromEntries(
        Object.keys(manifest.methods)
          .filter((name) => !name.startsWith("mcp:"))
          .map((name) => [name, stubHandler]),
      ),
      ...handlers,
    }
    const registration = await register(context, manifest, allHandlers, {
      execution: { path: join(mkdtempSync(join(tmpdir(), "notion-decline-")), "execution.sqlite") },
    })
    const call = async (method: string, input: unknown) =>
      rpcHandlers[method]!(
        { sessionID: "example-ses-notion", input },
        {
          signal: new AbortController().signal,
          error: (_t: string, msg: string, data: unknown) => {
            throw Object.assign(new Error(msg), { data })
          },
        },
      )
    try {
      const planned = (await call("plan_page_delete", { account: "work", page_ids: ["p-work-1"] })) as { planId: string }
      const before = fake.calls.filter((entry) => entry.tool === "notion-delete-pages").length
      await expect(call("commit_page_delete", { planId: planned.planId })).rejects.toThrow(/declined/)
      expect(asks.at(-1)?.action).toBe("notion.commit_page_delete")
      expect(asks.at(-1)?.required).toBe(true)
      expect(fake.calls.filter((entry) => entry.tool === "notion-delete-pages")).toHaveLength(before)
      expect(emitted.filter((entry) => entry.event === "changed")).toEqual([])
    } finally {
      await registration.dispose()
    }
  })

  test("leaves out an answer too large to carry, and still succeeds", async () => {
    const huge = responseHandlers(ACTIONS[0]!, () => ({
      output: { object: "comment", id: "comment-1", page_id: "p-work-1", markdown: "ok", padding: "x".repeat(20_000) },
    }))
    const preview = await previewFor(huge.handlers, ACTIONS[0]!)
    const { bus: writer } = bus()
    const answer = (await huge.handlers["commit_comment"]!.run({ planId: "plan_1" }, { ...methodCall("work"), plan: preview, bus: writer } as never)) as {
      output: Record<string, unknown>
      trust: string
    }
    expect(answer.trust).toBe("untrusted")
    expect(answer.output["ok"]).toBe(true)
    expect(answer.output["answer"]).toBeUndefined()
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

/** The fake vendor with one write tool overridden to answer whatever the test's responder returns. */
function responseHandlers(action: ActionSpec, responder: (input: unknown) => unknown | Promise<unknown>, workspaces: Readonly<Record<string, FakeWorkspace>> = WORKSPACES) {
  const fake = createFakeTools({ workspaces })
  const provider = createProvider({
    tool: {
      list: async () => {
        const entries = await fake.tool.list()
        return entries.map((entry) =>
          entry.id === `notion-work_${action.tool}`
            ? {
                ...entry,
                execute: async (input: unknown) => {
                  fake.calls.push({ alias: "work", tool: action.tool, input })
                  return responder(input)
                },
              }
            : entry,
        )
      },
    } as never,
    mcp: fake.mcp,
    owned: () => true,
  })
  const cache = identities()
  return { fake, cache, handlers: actionHandlers(provider, cache, () => NOW) }
}

describe("write result validation and uncertainty", () => {
  test("accepts the real Tool.Result text wrapper for a complete write result", async () => {
    const payload = { object: "comment", id: "comment-9", page_id: "p-work-1", markdown: "The migration notes read well." }
    const action = ACTIONS.find((entry) => entry.id === "notion.comment")!
    const { handlers, fake } = responseHandlers(action, () => ({ content: [{ type: "text", text: JSON.stringify(payload) }] }))
    const preview = await previewFor(handlers, action)
    const recorded = bus()
    const answer = (await handlers[action.commit]!.run({ planId: "plan_1" }, { ...methodCall("work"), plan: preview, bus: recorded.bus } as never)) as {
      output: Record<string, unknown>
      trust: string
    }
    expect(answer.output).toMatchObject({ ok: true, tool: "notion-create-comment", answer: payload })
    expect(recorded.sent).toEqual([{ event: "changed", data: { capability: "notion.pages", account: "work", reason: "comment" } }])
    expect(fake.calls.filter((call) => call.tool === action.tool)).toHaveLength(1)
  })

  test("accepts the real MCP structuredContent wrapper only when its text agrees", async () => {
    const payload = { object: "comment", id: "comment-9", page_id: "p-work-1", markdown: "The migration notes read well." }
    const action = ACTIONS.find((entry) => entry.id === "notion.comment")!
    const consistent = responseHandlers(action, () => ({
      structuredContent: payload,
      content: [{ type: "text", text: JSON.stringify(payload) }],
    }))
    const preview = await previewFor(consistent.handlers, action)
    const recorded = bus()
    const answer = (await consistent.handlers[action.commit]!.run({ planId: "plan_1" }, { ...methodCall("work"), plan: preview, bus: recorded.bus } as never)) as {
      output: Record<string, unknown>
    }
    expect(answer.output).toMatchObject({ ok: true, answer: payload })
    expect(recorded.sent).toHaveLength(1)

    const inconsistent = responseHandlers(action, () => ({
      structuredContent: payload,
      content: [{ type: "text", text: JSON.stringify({ ...payload, id: "comment-other" }) }],
    }))
    const otherPreview = await previewFor(inconsistent.handlers, action)
    const secondRecorded = bus()
    await expect(
      inconsistent.handlers[action.commit]!.run({ planId: "plan_1" }, { ...methodCall("work"), plan: otherPreview, bus: secondRecorded.bus } as never),
    ).rejects.toSatisfy((error: unknown) => codeOf(error) === "UNAVAILABLE")
    expect(secondRecorded.sent).toEqual([])
  })

  test("rejects malformed, empty and partial write results without emitting successful invalidations", async () => {
    const cases: readonly {
      readonly name: string
      readonly id: string
      readonly input: Readonly<Record<string, unknown>>
      readonly result: unknown
    }[] = [
      { name: "empty comment object", id: "notion.comment", input: INPUT["notion.comment"]!, result: { output: {} } },
      { name: "malformed comment JSON", id: "notion.comment", input: INPUT["notion.comment"]!, result: { content: [{ type: "text", text: "{" }] } },
      { name: "empty content wrapper", id: "notion.comment", input: INPUT["notion.comment"]!, result: { content: [] } },
      { name: "error marker", id: "notion.comment", input: INPUT["notion.comment"]!, result: { output: { object: "comment", id: "c", isError: true } } },
      { name: "success false with an id", id: "notion.comment", input: INPUT["notion.comment"]!, result: { output: { object: "comment", success: false, id: "comment-1" } } },
      { name: "inconsistent structured text", id: "notion.comment", input: INPUT["notion.comment"]!, result: { structuredContent: { object: "comment", id: "comment-1" }, content: [{ type: "text", text: "{\"id\":\"other\"}" }] } },
      { name: "partial page create", id: "notion.page-create", input: INPUT["notion.page-create"]!, result: { output: { object: "list", results: [] } } },
      { name: "duplicate page create ids", id: "notion.page-create", input: INPUT["notion.page-create"]!, result: { output: { object: "list", results: [{ id: "page-1" }, { id: "page-1" }] } } },
      { name: "partial page update", id: "notion.page-update", input: INPUT["notion.page-update"]!, result: { output: { object: "page" } } },
      {
        name: "partial page delete",
        id: "notion.page-delete",
        input: { page_ids: ["p-work-1", "p-work-2"] },
        result: { output: { object: "list", trashed: [{ id: "p-work-1", in_trash: true }] } },
      },
      {
        name: "unrelated page delete id",
        id: "notion.page-delete",
        input: { page_ids: ["p-work-1", "p-work-2"] },
        result: { output: { object: "list", trashed: [{ id: "p-work-1", in_trash: true }, { id: "p-other", in_trash: true }] } },
      },
      {
        name: "duplicate page delete id",
        id: "notion.page-delete",
        input: { page_ids: ["p-work-1", "p-work-2"] },
        result: { output: { object: "list", trashed: [{ id: "p-work-1", in_trash: true }, { id: "p-work-1", in_trash: true }] } },
      },
      { name: "partial page move", id: "notion.page-move", input: INPUT["notion.page-move"]!, result: { output: { moved: [] } } },
      { name: "empty page duplicate", id: "notion.page-duplicate", input: INPUT["notion.page-duplicate"]!, result: { output: { object: "page" } } },
      { name: "unrelated database update", id: "notion.database-update", input: INPUT["notion.database-update"]!, result: { output: { id: "collection://other" } } },
      { name: "empty view create", id: "notion.view-create", input: INPUT["notion.view-create"]!, result: { output: { object: "view" } } },
      { name: "partial meeting note", id: "notion.meeting-note-create", input: INPUT["notion.meeting-note-create"]!, result: { output: { object: "page" } } },
      {
        name: "partial calendar create",
        id: "notion.calendar-create",
        input: {
          time_zone: "Europe/London",
          events: [
            { summary: "One", startTime: "2026-11-24T09:00:00Z", endTime: "2026-11-24T09:30:00Z", calendar: { accountId: "cal-ana", calendarId: "cal-work" } },
            { summary: "Two", startTime: "2026-11-25T09:00:00Z", endTime: "2026-11-25T09:30:00Z", calendar: { accountId: "cal-ana", calendarId: "cal-work" } },
          ],
        },
        result: { output: { events: [{ eventId: "event-new-1", status: "confirmed" }] } },
      },
      {
        name: "failed calendar event in a list",
        id: "notion.calendar-create",
        input: {
          time_zone: "Europe/London",
          events: [
            { summary: "One", startTime: "2026-11-24T09:00:00Z", endTime: "2026-11-24T09:30:00Z", calendar: { accountId: "cal-ana", calendarId: "cal-work" } },
            { summary: "Two", startTime: "2026-11-25T09:00:00Z", endTime: "2026-11-25T09:30:00Z", calendar: { accountId: "cal-ana", calendarId: "cal-work" } },
          ],
        },
        result: { output: { events: [{ eventId: "event-new-1", status: "confirmed" }, { eventId: "event-new-2", status: "failed" }] } },
      },
      {
        name: "partial calendar update",
        id: "notion.calendar-update",
        input: {
          time_zone: "Europe/London",
          updates: [
            { accountId: "cal-ana", calendarId: "cal-work", eventId: "event-standup", summary: "One" },
            { accountId: "cal-ana", calendarId: "cal-work", eventId: "event-review", summary: "Two" },
          ],
        },
        result: { output: { updates: [{ eventId: "event-standup", status: "updated" }] } },
      },
      {
        name: "unrelated calendar update id",
        id: "notion.calendar-update",
        input: {
          time_zone: "Europe/London",
          updates: [
            { accountId: "cal-ana", calendarId: "cal-work", eventId: "event-standup", summary: "One" },
            { accountId: "cal-ana", calendarId: "cal-work", eventId: "event-review", summary: "Two" },
          ],
        },
        result: { output: { updates: [{ eventId: "event-standup", status: "updated" }, { eventId: "event-other", status: "updated" }] } },
      },
      {
        name: "duplicate calendar update id",
        id: "notion.calendar-update",
        input: {
          time_zone: "Europe/London",
          updates: [
            { accountId: "cal-ana", calendarId: "cal-work", eventId: "event-standup", summary: "One" },
            { accountId: "cal-ana", calendarId: "cal-work", eventId: "event-review", summary: "Two" },
          ],
        },
        result: { output: { updates: [{ eventId: "event-standup", status: "updated" }, { eventId: "event-standup", status: "updated" }] } },
      },
      {
        name: "partial calendar cancel",
        id: "notion.calendar-cancel",
        input: {
          events: [
            { accountId: "cal-ana", calendarId: "cal-work", eventId: "event-standup" },
            { accountId: "cal-ana", calendarId: "cal-work", eventId: "event-review" },
          ],
        },
        result: { output: { events: [{ eventId: "event-standup", status: "cancelled" }] } },
      },
      {
        name: "duplicate calendar cancel id",
        id: "notion.calendar-cancel",
        input: {
          events: [
            { accountId: "cal-ana", calendarId: "cal-work", eventId: "event-standup" },
            { accountId: "cal-ana", calendarId: "cal-work", eventId: "event-review" },
          ],
        },
        result: { output: { events: [{ eventId: "event-standup", status: "cancelled" }, { eventId: "event-standup", status: "cancelled" }] } },
      },
    ]
    for (const entry of cases) {
      const action = ACTIONS.find((candidate) => candidate.id === entry.id)!
      const { handlers } = responseHandlers(action, () => entry.result)
      const preview = (await handlers[action.preview]!.run(entry.input, methodCall("work"))) as Record<string, unknown>
      const recorded = bus()
      await expect(
        handlers[action.commit]!.run({ planId: "plan_1" }, { ...methodCall("work"), plan: preview, bus: recorded.bus } as never),
        entry.name,
      ).rejects.toSatisfy((error: unknown) => {
        const refusal = refusalOf(error)
        return refusal?.code === "UNAVAILABLE" && /after the request may have reached Notion/.test(refusal.message) && /do not repeat/.test(refusal.what + refusal.next)
      })
      expect(recorded.sent, entry.name).toEqual([])
    }
  })

  test("accepts documented Notion page_id, pages, async_task and existing meeting note answers", async () => {
    const accepted: readonly {
      readonly name: string
      readonly id: string
      readonly input: Readonly<Record<string, unknown>>
      readonly answer: Record<string, unknown>
    }[] = [
      {
        name: "page update with page_id and warnings",
        id: "notion.page-update",
        input: INPUT["notion.page-update"]!,
        answer: { page_id: "p-work-1", warnings: [{ code: "indentation_mismatch", message: "Dropped one line." }] },
      },
      {
        name: "page update queued as async_task",
        id: "notion.page-update",
        input: INPUT["notion.page-update"]!,
        answer: {
          object: "async_task",
          id: "task_update_1",
          status: "queued",
          status_url: "https://api.notion.com/v1/async_tasks/task_update_1",
          poll_after_seconds: 2,
          operation: { surface: "mcp", name: "update_page" },
        },
      },
      {
        name: "page create with pages and warnings",
        id: "notion.page-create",
        input: INPUT["notion.page-create"]!,
        answer: {
          pages: [{ id: "page-new-1", url: "https://www.notion.so/page-new-1", properties: { "userDefined:URL": "https://example.com" } }],
          warnings: [{ index: 0, code: "property_autofix", message: "Wrote property URL using userDefined:URL." }],
        },
      },
      {
        name: "page create queued as async_task",
        id: "notion.page-create",
        input: INPUT["notion.page-create"]!,
        answer: {
          object: "async_task",
          id: "task_create_1",
          status: "queued",
          status_url: "https://api.notion.com/v1/async_tasks/task_create_1",
          poll_after_seconds: 2,
          operation: { surface: "mcp", name: "create_pages" },
        },
      },
      {
        name: "meeting note returning existing note",
        id: "notion.meeting-note-create",
        input: INPUT["notion.meeting-note-create"]!,
        answer: { id: "meeting-note-1", status: "existing" },
      },
    ]
    for (const entry of accepted) {
      const action = ACTIONS.find((candidate) => candidate.id === entry.id)!
      const { handlers } = responseHandlers(action, () => ({ output: entry.answer }))
      const preview = (await handlers[action.preview]!.run(entry.input, methodCall("work"))) as Record<string, unknown>
      const recorded = bus()
      const committed = (await handlers[action.commit]!.run(
        { planId: "plan_1" },
        { ...methodCall("work"), plan: preview, bus: recorded.bus } as never,
      )) as { output: Record<string, unknown> }
      expect(committed.output, entry.name).toMatchObject({ ok: true, answer: entry.answer })
      expect(recorded.sent.length, entry.name).toBeGreaterThan(0)
    }

    const rejected: readonly {
      readonly name: string
      readonly id: string
      readonly answer: Record<string, unknown>
    }[] = [
      { name: "unrelated page_id", id: "notion.page-update", answer: { page_id: "p-other" } },
      { name: "failed update async_task", id: "notion.page-update", answer: { object: "async_task", id: "task_bad", status: "failed" } },
      { name: "incomplete update async_task", id: "notion.page-update", answer: { object: "async_task", status: "queued" } },
      { name: "failed create async_task", id: "notion.page-create", answer: { object: "async_task", id: "task_bad_2", status: "failed" } },
    ]
    for (const entry of rejected) {
      const action = ACTIONS.find((candidate) => candidate.id === entry.id)!
      const { handlers } = responseHandlers(action, () => ({ output: entry.answer }))
      const preview = (await handlers[action.preview]!.run(INPUT[entry.id]!, methodCall("work"))) as Record<string, unknown>
      const recorded = bus()
      await expect(
        handlers[action.commit]!.run({ planId: "plan_1" }, { ...methodCall("work"), plan: preview, bus: recorded.bus } as never),
        entry.name,
      ).rejects.toSatisfy((error: unknown) => codeOf(error) === "UNAVAILABLE")
      expect(recorded.sent, entry.name).toEqual([])
    }
  })
})

describe("calendar update mixing and target/reaches", () => {
  test("rejects mixed RSVP and event/attendee fields without dropping data", async () => {
    const { fake, handlers } = handlersFor()
    const invalid = (error: unknown) => codeOf(error) === "INPUT_INVALID"
    const base = { accountId: "cal-ana", calendarId: "cal-work", eventId: "event-standup" }
    for (const mixed of [
      { ...base, responseStatus: "accepted", attendees: [{ email: "ana@example.com" }] },
      { ...base, responseStatus: "accepted", summary: "Renamed" },
      { ...base, responseStatus: "accepted", location: "Room 2" },
      { ...base, responseStatus: "accepted", startTime: "2026-11-21T10:00:00Z", endTime: "2026-11-21T10:30:00Z" },
      { ...base, comment: "Note", attendees: [{ email: "ana@example.com" }] },
    ]) {
      await expect(handlers["plan_calendar_update"]!.run({ time_zone: "UTC", updates: [mixed] }, methodCall("work"))).rejects.toSatisfy(invalid)
    }
    expect(fake.calls).toEqual([])
    const { handlers: fresh, fake: freshFake } = handlersFor()
    const pure = (await fresh["plan_calendar_update"]!.run(
      { time_zone: "UTC", updates: [{ ...base, attendees: [{ email: "ana@example.com" }] }] },
      methodCall("work"),
    )) as { vendor: { input: { updates: { updateType: string; update?: { attendees?: unknown } }[] } }; reaches?: { id: string }[] }
    expect(pure.vendor.input.updates[0]?.updateType).toBe("UPDATE")
    expect(pure.vendor.input.updates[0]?.update?.attendees).toEqual([{ email: "ana@example.com" }])
    expect(pure.reaches?.some((party) => party.id === "mailto:ana@example.com")).toBe(true)
    expect(freshFake.calls.some((call) => call.tool === "notion-calendar-update-events")).toBe(false)
    expect(freshFake.calls.map((call) => call.tool)).toContain("notion-calendar-list-events")
  })

  test("resolves an omitted calendar to the real default target before consent", async () => {
    const { fake, handlers } = handlersFor()
    const preview = (await handlers["plan_calendar_create"]!.run(
      { time_zone: "Europe/London", events: [{ summary: "Sync", startTime: "2026-11-24T09:00:00Z", endTime: "2026-11-24T09:30:00Z", attendees: [{ email: "ana@example.com" }] }] },
      methodCall("work"),
    )) as { vendor: { input: { events: { calendar: unknown }[] } }; reaches: { id: string }[] }
    expect(preview.vendor.input.events[0]?.calendar).toEqual({ accountId: "cal-ana", calendarId: "cal-work" })
    expect(preview.reaches).toContainEqual({ id: "notion-calendar:cal-ana/cal-work", label: "Everyone who can see the calendar" })
    expect(preview.reaches).toContainEqual({ id: "mailto:ana@example.com", label: "ana@example.com" })
    expect(fake.calls.map((call) => call.tool)).toEqual(["notion-calendar-list-calendars", "notion-get-self"])
  })

  test("refuses an ambiguous, empty or malformed calendar list before a plan exists", async () => {
    const ambiguous = { ...WORKSPACES.work, calendars: [{ accountId: "cal-ana", calendarId: "cal-work" }, { accountId: "cal-ana", calendarId: "cal-personal" }] }
    const empty = { ...WORKSPACES.work, calendars: [] }
    for (const workspace of [ambiguous, empty]) {
      const { fake, handlers } = handlersFor({ work: workspace, personal: WORKSPACES.personal })
      await expect(
        handlers["plan_calendar_create"]!.run({ time_zone: "UTC", events: [{ summary: "Sync", startTime: "2026-11-24T09:00:00Z", endTime: "2026-11-24T09:30:00Z" }] }, methodCall("work")),
      ).rejects.toSatisfy((error: unknown) => codeOf(error) === "UNAVAILABLE")
      expect(fake.calls.map((call) => call.tool)).toEqual(["notion-calendar-list-calendars"])
    }
  })

  test("includes every affected recipient and rejects an over-bound preview before a plan", async () => {
    const attendees = (count: number) => Array.from({ length: count }, (_, index) => ({ email: `person-${index}@example.com` }))
    const { handlers } = handlersFor()
    const atBound = (await handlers["plan_calendar_create"]!.run(
      { time_zone: "UTC", events: [{ summary: "Sync", startTime: "2026-11-24T09:00:00Z", endTime: "2026-11-24T09:30:00Z", attendees: attendees(19) }] },
      methodCall("work"),
    )) as { reaches: { id: string }[] }
    expect(atBound.reaches).toHaveLength(20)
    expect(atBound.reaches[0]?.id).toBe("notion-calendar:cal-ana/cal-work")
    expect(atBound.reaches.filter((party) => party.id.startsWith("mailto:"))).toHaveLength(19)

    const { fake: overFake, handlers: over } = handlersFor()
    await expect(
      over["plan_calendar_create"]!.run(
        { time_zone: "UTC", events: [{ summary: "Sync", startTime: "2026-11-24T09:00:00Z", endTime: "2026-11-24T09:30:00Z", attendees: attendees(20) }] },
        methodCall("work"),
      ),
    ).rejects.toSatisfy((error: unknown) => codeOf(error) === "INPUT_INVALID")
    expect(overFake.calls).toEqual([])

    const updates = Array.from({ length: 20 }, (_, index) => ({
      accountId: "cal-ana",
      calendarId: "cal-work",
      eventId: `event-${index}`,
      summary: "Renamed",
    }))
    await expect(over["plan_calendar_update"]!.run({ time_zone: "UTC", updates }, methodCall("work"))).rejects.toSatisfy(
      (error: unknown) => codeOf(error) === "INPUT_INVALID",
    )
    expect(overFake.calls).toEqual([])
  })

  test("revalidates a resolved calendar target before any write dispatch and refuses drift", async () => {
    const workspaces: { work: FakeWorkspace & { calendars: { accountId: string; calendarId: string; summary: string; primary?: boolean }[] }; personal: FakeWorkspace } = {
      work: {
        ...WORKSPACES.work,
        calendars: [
          { accountId: "cal-ana", calendarId: "cal-work", summary: "Work calendar", primary: true },
          { accountId: "cal-ana", calendarId: "cal-personal", summary: "Personal calendar" },
        ],
      },
      personal: WORKSPACES.personal,
    }
    const { fake, handlers } = handlersFor(workspaces)
    const preview = await previewFor(handlers, ACTIONS.find((action) => action.id === "notion.calendar-create")!)
    workspaces.work.calendars = [{ accountId: "cal-ana", calendarId: "cal-personal", summary: "Personal calendar", primary: true }]
    const recorded = bus()
    await expect(
      handlers["commit_calendar_create"]!.run({ planId: "plan_1" }, { ...methodCall("work"), plan: preview, bus: recorded.bus } as never),
    ).rejects.toSatisfy((error: unknown) => codeOf(error) === "PLAN_INVALID")
    expect(fake.calls.some((call) => call.tool === "notion-calendar-create-events")).toBe(false)
    expect(recorded.sent).toEqual([])

    // A revalidation read failure before the write is also refused with no write dispatch or invalidation.
    const failingWorkspaces: { work: FakeWorkspace & { calendars: { accountId: string; calendarId: string; summary: string; primary?: boolean }[] }; personal: FakeWorkspace } = {
      work: {
        ...WORKSPACES.work,
        calendars: [{ accountId: "cal-ana", calendarId: "cal-work", summary: "Work calendar", primary: true }],
      },
      personal: WORKSPACES.personal,
    }
    const second = handlersFor(failingWorkspaces)
    const secondPreview = await previewFor(second.handlers, ACTIONS.find((action) => action.id === "notion.calendar-create")!)
    failingWorkspaces.work.calendars = []
    const secondRecorded = bus()
    await expect(
      second.handlers["commit_calendar_create"]!.run({ planId: "plan_1" }, { ...methodCall("work"), plan: secondPreview, bus: secondRecorded.bus } as never),
    ).rejects.toSatisfy((error: unknown) => codeOf(error) === "UNAVAILABLE")
    expect(second.fake.calls.some((call) => call.tool === "notion-calendar-create-events")).toBe(false)
    expect(secondRecorded.sent).toEqual([])
  })
})

describe("plan identity instance binding", () => {
  test("binds every write plan to the verified alias identity and refuses after the alias is cleared", async () => {
    for (const action of ACTIONS) {
      const { fake, cache, handlers } = handlersFor()
      const preview = await previewFor(handlers, action)
      expect(preview["planIdentity"], action.id).toEqual({
        account: "work",
        revision: 0,
        issuer: "notion-workspace:ws-work",
        subject: "notion:u-ana",
      })
      cache.clear("work")
      const before = fake.calls.length
      const recorded = bus()
      await expect(
        handlers[action.commit]!.run({ planId: "plan_1" }, { ...methodCall("work"), plan: preview, bus: recorded.bus } as never),
        action.id,
      ).rejects.toSatisfy((error: unknown) => codeOf(error) === "PLAN_INVALID")
      expect(fake.calls.slice(before), action.id).toEqual([])
      expect(recorded.sent, action.id).toEqual([])
    }
  })

  test("rechecks the current workspace and user at commit and refuses drift without a write", async () => {
    const mutable = {
      ...WORKSPACES.work,
      user: { ...WORKSPACES.work.user },
    } as { id: string; user: { id: string; name?: string; email?: string; type?: "person" | "bot" } } & FakeWorkspace
    const { fake, handlers } = handlersFor({ work: mutable, personal: WORKSPACES.personal })
    const action = ACTIONS.find((entry) => entry.id === "notion.comment")!
    const preview = await previewFor(handlers, action)
    mutable.id = "ws-other"
    mutable.user.id = "u-other"
    const recorded = bus()
    const before = fake.calls.length
    await expect(
      handlers[action.commit]!.run({ planId: "plan_1" }, { ...methodCall("work"), plan: preview, bus: recorded.bus } as never),
    ).rejects.toSatisfy((error: unknown) => codeOf(error) === "PLAN_INVALID")
    expect(fake.calls.slice(before).map((call) => call.tool)).toEqual(["notion-get-self"])
    expect(fake.calls.some((call) => call.tool === action.tool)).toBe(false)
    expect(recorded.sent).toEqual([])
  })

  test("refuses a plan with no identity binding or a changed binding before any provider call", async () => {
    const { fake, handlers } = handlersFor()
    const action = ACTIONS.find((entry) => entry.id === "notion.comment")!
    const preview = await previewFor(handlers, action)
    const recorded = bus()
    const { planIdentity: _removed, ...withoutIdentity } = preview as { planIdentity?: unknown } & Record<string, unknown>
    const before = fake.calls.length
    await expect(
      handlers[action.commit]!.run({ planId: "plan_1" }, { ...methodCall("work"), plan: withoutIdentity, bus: recorded.bus } as never),
    ).rejects.toSatisfy((error: unknown) => codeOf(error) === "PLAN_INVALID")
    expect(fake.calls.slice(before)).toEqual([])
    await expect(
      handlers[action.commit]!.run(
        { planId: "plan_2" },
        {
          ...methodCall("work"),
          plan: { ...preview, planIdentity: { ...(preview["planIdentity"] as Record<string, unknown>), issuer: "notion-workspace:ws-other" } },
          bus: recorded.bus,
        } as never,
      ),
    ).rejects.toSatisfy((error: unknown) => codeOf(error) === "PLAN_INVALID")
    expect(fake.calls.some((call) => call.tool === action.tool)).toBe(false)
    expect(recorded.sent).toEqual([])
  })
})

describe("calendar event attendee resolution and revalidation", () => {
  test("includes existing attendees for update and cancel previews, and rechecks them before dispatch", async () => {
    const { handlers } = handlersFor()
    const update = (await handlers["plan_calendar_update"]!.run(
      { time_zone: "UTC", updates: [{ accountId: "cal-ana", calendarId: "cal-work", eventId: "event-review", summary: "Renamed" }] },
      methodCall("work"),
    )) as { reaches: { id: string; label?: string }[] }
    expect(update.reaches).toContainEqual({ id: "notion-calendar:cal-ana/cal-work", label: "Everyone who can see the calendar" })
    expect(update.reaches).toContainEqual({ id: "notion-event:event-review", label: "Everyone invited to the event" })
    expect(update.reaches).toContainEqual({ id: "mailto:ana@example.com", label: "Ana Silva" })
    expect(update.reaches).toContainEqual({ id: "mailto:ben@example.com", label: "Ben Okafor" })
    const cancel = (await handlers["plan_calendar_cancel"]!.run(
      { events: [{ accountId: "cal-ana", calendarId: "cal-work", eventId: "event-review" }] },
      methodCall("work"),
    )) as { reaches: { id: string; label?: string }[] }
    expect(cancel.reaches).toContainEqual({ id: "notion-event:event-review", label: "Everyone invited to the event" })
    expect(cancel.reaches).toContainEqual({ id: "mailto:ana@example.com", label: "Ana Silva" })
    expect(cancel.reaches).toContainEqual({ id: "mailto:ben@example.com", label: "Ben Okafor" })
  })

  test("refuses a missing, malformed, ambiguous or unreadable existing event before a plan or write", async () => {
    const invalidCases: readonly { readonly name: string; readonly work: FakeWorkspace; readonly code: string }[] = [
      { name: "missing event", work: WORKSPACES.work, code: "UNAVAILABLE" },
      {
        name: "malformed attendee",
        work: {
          ...WORKSPACES.work,
          eventsAnswer: { events: [{ calendar: { accountId: "cal-ana", calendarId: "cal-work" }, eventId: "event-standup", attendees: "not-a-list" }] },
        },
        code: "UNAVAILABLE",
      },
      {
        name: "duplicate event target",
        work: {
          ...WORKSPACES.work,
          eventsAnswer: {
            events: [
              { calendar: { accountId: "cal-ana", calendarId: "cal-work" }, eventId: "event-standup", attendees: [] },
              { calendar: { accountId: "cal-ana", calendarId: "cal-work" }, eventId: "event-standup", attendees: [] },
            ],
          },
        },
        code: "UNAVAILABLE",
      },
      { name: "calendar read failure", work: { ...WORKSPACES.work, eventsFailure: "calendar service unavailable" }, code: "UNAVAILABLE" },
    ]
    for (const entry of invalidCases) {
      const { fake, handlers } = handlersFor({ work: entry.work, personal: WORKSPACES.personal })
      const eventId = entry.name === "missing event" ? "event-absent" : "event-standup"
      await expect(
        handlers["plan_calendar_update"]!.run(
          { time_zone: "UTC", updates: [{ accountId: "cal-ana", calendarId: "cal-work", eventId, summary: "Renamed" }] },
          methodCall("work"),
        ),
        entry.name,
      ).rejects.toSatisfy((error: unknown) => codeOf(error) === entry.code)
      expect(fake.calls.some((call) => call.tool === "notion-calendar-update-events"), entry.name).toBe(false)
      expect(fake.calls.some((call) => call.tool === "notion-create-comment"), entry.name).toBe(false)
    }
  })

  test("refuses over-bound existing attendees plus new invites before a plan", async () => {
    const newAttendees = Array.from({ length: 18 }, (_, index) => ({ email: `new-${index}@example.com` }))
    const { handlers } = handlersFor()
    await expect(
      handlers["plan_calendar_update"]!.run(
        {
          time_zone: "UTC",
          updates: [{ accountId: "cal-ana", calendarId: "cal-work", eventId: "event-review", attendees: newAttendees }],
        },
        methodCall("work"),
      ),
    ).rejects.toSatisfy((error: unknown) => codeOf(error) === "INPUT_INVALID")

    const many = Array.from({ length: 19 }, (_, index) => ({ email: `existing-${index}@example.com` }))
    const work = {
      ...WORKSPACES.work,
      events: [{ accountId: "cal-ana", calendarId: "cal-work", eventId: "event-crowded", summary: "Crowded", start: "2026-11-21T09:00:00.000Z", attendees: many }],
    }
    const second = handlersFor({ work, personal: WORKSPACES.personal })
    await expect(
      second.handlers["plan_calendar_cancel"]!.run({ events: [{ accountId: "cal-ana", calendarId: "cal-work", eventId: "event-crowded" }] }, methodCall("work")),
    ).rejects.toSatisfy((error: unknown) => codeOf(error) === "INPUT_INVALID")
  })

  test("revalidates existing event targets and attendee parties before dispatch and refuses drift or read failure", async () => {
    const originalEvents = [...(WORKSPACES.work.events ?? [])]
    const mutable = { ...WORKSPACES.work, events: originalEvents } as unknown as {
      events: readonly FakeEvent[]
      eventsFailure?: string
      user: { id: string; name?: string; email?: string; type?: "person" | "bot" }
      id: string
    }
    const { fake, handlers } = handlersFor({ work: mutable as unknown as FakeWorkspace, personal: WORKSPACES.personal })
    const updateAction = ACTIONS.find((entry) => entry.id === "notion.calendar-update")!
    const preview = await previewFor(handlers, updateAction)
    mutable.events = originalEvents.map((event) =>
      event.eventId === "event-standup" ? { ...event, attendees: [...(event.attendees ?? []), { email: "new-party@example.com" }] } : event,
    )
    const recorded = bus()
    await expect(
      handlers[updateAction.commit]!.run({ planId: "plan_1" }, { ...methodCall("work"), plan: preview, bus: recorded.bus } as never),
    ).rejects.toSatisfy((error: unknown) => codeOf(error) === "PLAN_INVALID")
    expect(fake.calls.some((call) => call.tool === "notion-calendar-update-events")).toBe(false)
    expect(recorded.sent).toEqual([])

    const secondEvents = [...(WORKSPACES.work.events ?? [])]
    const mutableSecond = { ...WORKSPACES.work, events: secondEvents } as unknown as {
      events: readonly FakeEvent[]
      eventsFailure?: string
      user: { id: string; name?: string; email?: string; type?: "person" | "bot" }
      id: string
    }
    const second = handlersFor({ work: mutableSecond as unknown as FakeWorkspace, personal: WORKSPACES.personal })
    const cancelAction = ACTIONS.find((entry) => entry.id === "notion.calendar-cancel")!
    const secondPreview = await previewFor(second.handlers, cancelAction)
    mutableSecond.events = []
    const secondRecorded = bus()
    await expect(
      second.handlers[cancelAction.commit]!.run({ planId: "plan_1" }, { ...methodCall("work"), plan: secondPreview, bus: secondRecorded.bus } as never),
    ).rejects.toSatisfy((error: unknown) => codeOf(error) === "PLAN_INVALID")
    expect(second.fake.calls.some((call) => call.tool === "notion-calendar-cancel-events")).toBe(false)
    expect(secondRecorded.sent).toEqual([])

    const thirdEvents = [...(WORKSPACES.work.events ?? [])]
    const mutableThird = { ...WORKSPACES.work, events: thirdEvents } as unknown as {
      events: readonly FakeEvent[]
      eventsFailure?: string
      user: { id: string; name?: string; email?: string; type?: "person" | "bot" }
      id: string
    }
    const third = handlersFor({ work: mutableThird as unknown as FakeWorkspace, personal: WORKSPACES.personal })
    const thirdPreview = await previewFor(third.handlers, updateAction)
    mutableThird.eventsFailure = "calendar service unavailable"
    const thirdRecorded = bus()
    await expect(
      third.handlers[updateAction.commit]!.run({ planId: "plan_1" }, { ...methodCall("work"), plan: thirdPreview, bus: thirdRecorded.bus } as never),
    ).rejects.toSatisfy((error: unknown) => codeOf(error) === "UNAVAILABLE")
    expect(third.fake.calls.some((call) => call.tool === "notion-calendar-update-events")).toBe(false)
    expect(thirdRecorded.sent).toEqual([])
  })
})

describe("interleaving identity and authoritative audience checks", () => {
  interface SyntheticToolEntry {
    readonly id?: unknown
    readonly name?: unknown
    readonly execute: (input: unknown) => Promise<unknown>
  }

  function interceptedHandlers(
    workspaces: Readonly<Record<string, FakeWorkspace>>,
    wrap: (entry: SyntheticToolEntry) => SyntheticToolEntry,
  ) {
    const fake = createFakeTools({ workspaces })
    const provider = createProvider({
      tool: {
        list: async () => (await fake.tool.list()).map((entry) => wrap(entry as unknown as SyntheticToolEntry)),
      } as never,
      mcp: fake.mcp,
      owned: () => true,
    })
    const cache = identities()
    return { fake, cache, handlers: actionHandlers(provider, cache, () => NOW) }
  }

  test("refuses a preview when the alias is cleared during an async calendar event lookup", async () => {
    let started!: () => void
    const startedLookup = new Promise<void>((resolve) => {
      started = resolve
    })
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const mutable = {
      ...WORKSPACES.work,
      user: { ...WORKSPACES.work.user },
    } as { id: string; user: { id: string; name?: string; email?: string; type?: "person" | "bot" } } & FakeWorkspace
    const { fake, cache, handlers } = interceptedHandlers({ work: mutable, personal: WORKSPACES.personal }, (entry) => {
      if (entry.id !== "notion-work_notion-calendar-list-events") return entry
      const base = entry.execute
      return {
        ...entry,
        execute: async (input) => {
          const pending = base(input)
          started()
          const answer = await pending
          await gate
          return answer
        },
      }
    })
    const preview = handlers["plan_calendar_update"]!.run(
      { time_zone: "UTC", updates: [{ accountId: "cal-ana", calendarId: "cal-work", eventId: "event-review", summary: "Renamed" }] },
      methodCall("work"),
    )
    await startedLookup
    cache.clear("work")
    mutable.id = "ws-replacement"
    mutable.user.id = "u-replacement"
    release()
    await expect(preview).rejects.toSatisfy((error: unknown) => {
      const refusal = refusalOf(error)
      return refusal?.code === "UNAVAILABLE" && /identity changed/.test(refusal.what)
    })
    expect(fake.calls.some((call) => call.tool === "notion-calendar-list-events")).toBe(true)
    expect(fake.calls.some((call) => call.tool === "notion-calendar-update-events")).toBe(false)
    expect(cache.get("work")).toBeUndefined()
  })

  test("refuses a preview when the alias is cleared during an async default-calendar lookup", async () => {
    let started!: () => void
    const startedLookup = new Promise<void>((resolve) => {
      started = resolve
    })
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const mutable = {
      ...WORKSPACES.work,
      user: { ...WORKSPACES.work.user },
    } as { id: string; user: { id: string; name?: string; email?: string; type?: "person" | "bot" } } & FakeWorkspace
    const { fake, cache, handlers } = interceptedHandlers({ work: mutable, personal: WORKSPACES.personal }, (entry) => {
      if (entry.id !== "notion-work_notion-calendar-list-calendars") return entry
      const base = entry.execute
      return {
        ...entry,
        execute: async (input) => {
          const pending = base(input)
          started()
          const answer = await pending
          await gate
          return answer
        },
      }
    })
    const preview = handlers["plan_calendar_create"]!.run(
      { time_zone: "UTC", events: [{ summary: "Sync", startTime: "2026-11-24T09:00:00Z", endTime: "2026-11-24T09:30:00Z" }] },
      methodCall("work"),
    )
    await startedLookup
    cache.clear("work")
    mutable.id = "ws-replacement"
    mutable.user.id = "u-replacement"
    release()
    await expect(preview).rejects.toSatisfy((error: unknown) => {
      const refusal = refusalOf(error)
      return refusal?.code === "UNAVAILABLE" && /identity changed/.test(refusal.what)
    })
    expect(fake.calls.some((call) => call.tool === "notion-calendar-create-events")).toBe(false)
    expect(cache.get("work")).toBeUndefined()
  })

  test("re-reads the verified issuer and subject after calendar revalidation and refuses silent principal drift", async () => {
    const mutable = {
      ...WORKSPACES.work,
      user: { ...WORKSPACES.work.user },
    } as { id: string; user: { id: string; name?: string; email?: string; type?: "person" | "bot" } } & FakeWorkspace
    let driftOnRead = false
    const { fake, handlers } = interceptedHandlers({ work: mutable, personal: WORKSPACES.personal }, (entry) => {
      if (entry.id !== "notion-work_notion-calendar-list-events") return entry
      const base = entry.execute
      return {
        ...entry,
        execute: async (input) => {
          if (driftOnRead) {
            mutable.id = "ws-silent-drift"
            mutable.user.id = "u-silent-drift"
          }
          return base(input)
        },
      }
    })
    const update = ACTIONS.find((entry) => entry.id === "notion.calendar-update")!
    const preview = await previewFor(handlers, update)
    driftOnRead = true
    const before = fake.calls.length
    const recorded = bus()
    await expect(
      handlers[update.commit]!.run({ planId: "plan_1" }, { ...methodCall("work"), plan: preview, bus: recorded.bus } as never),
    ).rejects.toSatisfy((error: unknown) => codeOf(error) === "PLAN_INVALID")
    const calls = fake.calls.slice(before).map((call) => call.tool)
    expect(calls.filter((tool) => tool === "notion-get-self")).toHaveLength(2)
    expect(calls).not.toContain("notion-calendar-update-events")
    expect(recorded.sent).toEqual([])
  })

  test("refuses a commit when the alias is cleared during its calendar revalidation lookup", async () => {
    let lookupCalls = 0
    let started!: () => void
    const startedLookup = new Promise<void>((resolve) => {
      started = resolve
    })
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const { fake, cache, handlers } = interceptedHandlers(WORKSPACES, (entry) => {
      if (entry.id !== "notion-work_notion-calendar-list-events") return entry
      const base = entry.execute
      return {
        ...entry,
        execute: async (input) => {
          lookupCalls += 1
          const pending = base(input)
          if (lookupCalls === 1) return pending
          const answer = await pending
          started()
          await gate
          return answer
        },
      }
    })
    const update = ACTIONS.find((entry) => entry.id === "notion.calendar-update")!
    const preview = await previewFor(handlers, update)
    const commit = handlers[update.commit]!.run(
      { planId: "plan_1" },
      { ...methodCall("work"), plan: preview, bus: bus().bus } as never,
    )
    await startedLookup
    cache.clear("work")
    release()
    await expect(commit).rejects.toSatisfy((error: unknown) => codeOf(error) === "PLAN_INVALID")
    expect(fake.calls.some((call) => call.tool === "notion-calendar-update-events")).toBe(false)
    expect(cache.get("work")).toBeUndefined()
  })

  test("refuses incomplete calendar event audiences at preview and commit", async () => {
    const standup = {
      calendar: { accountId: "cal-ana", calendarId: "cal-work" },
      eventId: "event-standup",
      summary: "Queue migration standup",
      attendees: [],
    }
    const nextPageTokenField = ["nextPage", "Token"].join("")
    const badAnswers: readonly { readonly name: string; readonly answer: unknown }[] = [
      { name: "missing attendees", answer: { events: [{ calendar: standup.calendar, eventId: standup.eventId, summary: standup.summary }] } },
      { name: "null attendees", answer: { events: [{ ...standup, attendees: null }] } },
      { name: "next page token", answer: { events: [standup], [nextPageTokenField]: "next-page" } },
      { name: "has more flag", answer: { events: [standup], has_more: true } },
      { name: "truncated flag", answer: { events: [standup], truncated: true } },
      { name: "complete false", answer: { events: [standup], complete: false } },
      { name: "count mismatch", answer: { events: [standup], total: 2 } },
      { name: "unknown status", answer: { events: [standup], status: "queued" } },
      { name: "ambiguous list keys", answer: { events: [standup], items: [] } },
    ]
    for (const bad of badAnswers) {
      const { fake, handlers } = handlersFor({ work: { ...WORKSPACES.work, eventsAnswer: bad.answer }, personal: WORKSPACES.personal })
      await expect(
        handlers["plan_calendar_update"]!.run(
          { time_zone: "UTC", updates: [{ accountId: "cal-ana", calendarId: "cal-work", eventId: "event-standup", summary: "Renamed" }] },
          methodCall("work"),
        ),
        bad.name,
      ).rejects.toSatisfy((error: unknown) => codeOf(error) === "UNAVAILABLE")
      expect(fake.calls.some((call) => call.tool === "notion-calendar-update-events"), bad.name).toBe(false)
    }

    const work = {
      ...WORKSPACES.work,
      events: [{ accountId: "cal-ana", calendarId: "cal-work", eventId: "event-standup", summary: "Queue migration standup", start: "2026-11-21T09:00:00.000Z", attendees: [] }],
    }
    const positive = handlersFor({ work, personal: WORKSPACES.personal })
    const preview = (await positive.handlers["plan_calendar_update"]!.run(
      { time_zone: "UTC", updates: [{ accountId: "cal-ana", calendarId: "cal-work", eventId: "event-standup", summary: "Renamed" }] },
      methodCall("work"),
    )) as { reaches: { id: string }[] }
    expect(preview.reaches.map((party) => party.id)).toEqual(["notion-calendar:cal-ana/cal-work", "notion-event:event-standup"])

    const mutable = {
      ...WORKSPACES.work,
      user: { ...WORKSPACES.work.user },
    } as { id: string; user: { id: string; name?: string; email?: string; type?: "person" | "bot" }; eventsAnswer?: unknown } & FakeWorkspace
    const atCommit = handlersFor({ work: mutable, personal: WORKSPACES.personal })
    const update = ACTIONS.find((entry) => entry.id === "notion.calendar-update")!
    const commitPreview = await previewFor(atCommit.handlers, update)
    mutable.eventsAnswer = { events: [standup], [nextPageTokenField]: "next-page" }
    const recorded = bus()
    await expect(
      atCommit.handlers[update.commit]!.run({ planId: "plan_1" }, { ...methodCall("work"), plan: commitPreview, bus: recorded.bus } as never),
    ).rejects.toSatisfy((error: unknown) => codeOf(error) === "UNAVAILABLE")
    expect(atCommit.fake.calls.some((call) => call.tool === "notion-calendar-update-events")).toBe(false)
    expect(recorded.sent).toEqual([])
  })
})

describe("write result authority validation", () => {
  test("rejects unknown statuses, nested failures, unrelated page ids and mismatched calendar outputs without changed", async () => {
    const calendarInput = {
      time_zone: "UTC",
      events: [
        {
          summary: "Sync",
          startTime: "2026-11-24T09:00:00Z",
          endTime: "2026-11-24T09:30:00Z",
          calendar: { accountId: "cal-ana", calendarId: "cal-work" },
        },
      ],
    }
    const cases: readonly {
      readonly name: string
      readonly id: string
      readonly input: Readonly<Record<string, unknown>>
      readonly result: unknown
    }[] = [
      { name: "unknown comment status", id: "notion.comment", input: INPUT["notion.comment"]!, result: { output: { object: "comment", id: "comment-1", status: "pending" } } },
      { name: "nested comment failure", id: "notion.comment", input: INPUT["notion.comment"]!, result: { output: { object: "comment", id: "comment-1", details: { success: false } } } },
      { name: "nested unknown status", id: "notion.comment", input: INPUT["notion.comment"]!, result: { output: { object: "comment", id: "comment-1", details: { state: "queued" } } } },
      { name: "unrelated page update id", id: "notion.page-update", input: INPUT["notion.page-update"]!, result: { output: { object: "page", id: "p-work-other", updated: true } } },
      { name: "unknown calendar update status", id: "notion.calendar-update", input: INPUT["notion.calendar-update"]!, result: { output: { updates: [{ eventId: "event-standup", status: "pending" }] } } },
      { name: "nested calendar cancel failure", id: "notion.calendar-cancel", input: INPUT["notion.calendar-cancel"]!, result: { output: { events: [{ eventId: "event-review", status: "cancelled", meta: { ok: false } }] } } },
      {
        name: "mismatched calendar update calendar",
        id: "notion.calendar-update",
        input: INPUT["notion.calendar-update"]!,
        result: { output: { updates: [{ eventId: "event-standup", calendar: { accountId: "cal-other", calendarId: "cal-work" }, status: "updated" }] } },
      },
      {
        name: "mismatched calendar cancel account",
        id: "notion.calendar-cancel",
        input: INPUT["notion.calendar-cancel"]!,
        result: { output: { events: [{ eventId: "event-review", accountId: "cal-other", status: "cancelled" }] } },
      },
      {
        name: "mismatched calendar create calendar",
        id: "notion.calendar-create",
        input: calendarInput,
        result: { output: { events: [{ eventId: "event-new-1", calendar: { accountId: "cal-ana", calendarId: "cal-personal" }, status: "confirmed" }] } },
      },
    ]
    for (const entry of cases) {
      const action = ACTIONS.find((candidate) => candidate.id === entry.id)!
      const { handlers } = responseHandlers(action, () => entry.result)
      const preview = (await handlers[action.preview]!.run(entry.input, methodCall("work"))) as Record<string, unknown>
      const recorded = bus()
      await expect(
        handlers[action.commit]!.run({ planId: "plan_1" }, { ...methodCall("work"), plan: preview, bus: recorded.bus } as never),
        entry.name,
      ).rejects.toSatisfy((error: unknown) => {
        const refusal = refusalOf(error)
        return refusal?.code === "UNAVAILABLE" && /after the request may have reached Notion/.test(refusal.message) && /do not repeat/.test(refusal.what + refusal.next)
      })
      expect(recorded.sent, entry.name).toEqual([])
    }
  })

  test("accepts explicit account/calendar/event calendar output and refuses ambiguous batch ids", async () => {
    const update = ACTIONS.find((entry) => entry.id === "notion.calendar-update")!
    const positive = responseHandlers(update, () => ({
      output: {
        updates: [
          {
            eventId: "event-standup",
            calendar: { accountId: "cal-ana", calendarId: "cal-work" },
            status: "updated",
          },
        ],
      },
    }))
    const preview = await previewFor(positive.handlers, update)
    const recorded = bus()
    const answer = (await positive.handlers[update.commit]!.run({ planId: "plan_1" }, { ...methodCall("work"), plan: preview, bus: recorded.bus } as never)) as {
      output: Record<string, unknown>
    }
    expect(answer.output).toMatchObject({ ok: true, tool: "notion-calendar-update-events" })
    expect(recorded.sent).toEqual([{ event: "changed", data: { capability: "notion.calendar", account: "work", reason: "calendar_update" } }])

    const workspaces: Readonly<Record<string, FakeWorkspace>> = {
      work: {
        ...WORKSPACES.work,
        events: [
          { accountId: "cal-ana", calendarId: "cal-work", eventId: "event-dup", summary: "Dup work", start: "2026-11-21T09:00:00.000Z", attendees: [] },
          { accountId: "cal-ana", calendarId: "cal-personal", eventId: "event-dup", summary: "Dup personal", start: "2026-11-21T09:00:00.000Z", attendees: [] },
        ],
      },
      personal: WORKSPACES.personal,
    }
    const input = {
      time_zone: "UTC",
      updates: [
        { accountId: "cal-ana", calendarId: "cal-work", eventId: "event-dup", summary: "A" },
        { accountId: "cal-ana", calendarId: "cal-personal", eventId: "event-dup", summary: "B" },
      ],
    }
    const ambiguous = responseHandlers(
      update,
      () => ({ output: { updates: [{ eventId: "event-dup", status: "updated" }, { eventId: "event-dup", status: "updated" }] } }),
      workspaces,
    )
    const ambiguousPreview = (await ambiguous.handlers[update.preview]!.run(input, methodCall("work"))) as Record<string, unknown>
    const ambiguousRecorded = bus()
    await expect(
      ambiguous.handlers[update.commit]!.run({ planId: "plan_1" }, { ...methodCall("work"), plan: ambiguousPreview, bus: ambiguousRecorded.bus } as never),
    ).rejects.toSatisfy((error: unknown) => codeOf(error) === "UNAVAILABLE")
    expect(ambiguousRecorded.sent).toEqual([])

    const explicit = responseHandlers(
      update,
      () => ({
        output: {
          updates: [
            { eventId: "event-dup", calendar: { accountId: "cal-ana", calendarId: "cal-work" }, status: "updated" },
            { eventId: "event-dup", calendar: { accountId: "cal-ana", calendarId: "cal-personal" }, status: "updated" },
          ],
        },
      }),
      workspaces,
    )
    const explicitPreview = (await explicit.handlers[update.preview]!.run(input, methodCall("work"))) as Record<string, unknown>
    const explicitRecorded = bus()
    const explicitAnswer = (await explicit.handlers[update.commit]!.run(
      { planId: "plan_1" },
      { ...methodCall("work"), plan: explicitPreview, bus: explicitRecorded.bus } as never,
    )) as { output: Record<string, unknown> }
    expect(explicitAnswer.output).toMatchObject({ ok: true, tool: "notion-calendar-update-events" })
    expect(explicitRecorded.sent).toHaveLength(1)
  })
})

describe("calendar list completeness and default resolution", () => {
  const workCalendar = { accountId: "cal-ana", calendarId: "cal-work", summary: "Work calendar", primary: true, status: "active" }
  const personalCalendar = { accountId: "cal-ana", calendarId: "cal-personal", summary: "Personal calendar" }
  const createInput = {
    time_zone: "UTC",
    events: [{ summary: "Sync", startTime: "2026-11-24T09:00:00Z", endTime: "2026-11-24T09:30:00Z" }],
  }
  const nextPageTokenField = ["nextPage", "Token"].join("")
  const validList = { calendars: [workCalendar, personalCalendar], complete: true, count: 2 }

  test("resolves realistic complete calendar lists for preview and commit, including alternate single variants", async () => {
    const { fake, handlers } = handlersFor({ work: { ...WORKSPACES.work, calendarsAnswer: validList }, personal: WORKSPACES.personal })
    const preview = (await handlers["plan_calendar_create"]!.run(createInput, methodCall("work"))) as {
      vendor: { input: { events: { calendar: unknown }[] } }
      reaches: { id: string }[]
    }
    expect(preview.vendor.input.events[0]?.calendar).toEqual({ accountId: "cal-ana", calendarId: "cal-work" })
    expect(preview.reaches).toContainEqual({ id: "notion-calendar:cal-ana/cal-work", label: "Everyone who can see the calendar" })
    const recorded = bus()
    const committed = (await handlers["commit_calendar_create"]!.run(
      { planId: "plan_1" },
      { ...methodCall("work"), plan: preview, bus: recorded.bus } as never,
    )) as { output: Record<string, unknown> }
    expect(committed.output).toMatchObject({ ok: true, tool: "notion-calendar-create-events" })
    expect(recorded.sent).toEqual([{ event: "changed", data: { capability: "notion.calendar", account: "work", reason: "calendar_create" } }])
    const write = fake.calls.find((call) => call.tool === "notion-calendar-create-events")
    expect(write?.input).toMatchObject({ events: [{ calendar: { accountId: "cal-ana", calendarId: "cal-work" } }] })

    for (const variant of ["items", "results"]) {
      const answer = { [variant]: [{ calendar: { accountId: "cal-ana", calendarId: "cal-work" }, summary: "Work", default: true, status: "active" }] }
      const alternate = handlersFor({ work: { ...WORKSPACES.work, calendarsAnswer: answer }, personal: WORKSPACES.personal })
      const itemPreview = (await alternate.handlers["plan_calendar_create"]!.run(createInput, methodCall("work"))) as {
        vendor: { input: { events: { calendar: unknown }[] } }
      }
      expect(itemPreview.vendor.input.events[0]?.calendar, variant).toEqual({ accountId: "cal-ana", calendarId: "cal-work" })
      expect(alternate.fake.calls.some((call) => call.tool === "notion-calendar-create-events"), variant).toBe(false)
    }
  })

  test("refuses paginated, partial, failed, ambiguous, marker, id and variant calendar list answers at preview", async () => {
    const badLists: readonly { readonly name: string; readonly answer: unknown }[] = [
      { name: "next page token", answer: { ...validList, [nextPageTokenField]: "next-page" } },
      { name: "has more", answer: { ...validList, has_more: true } },
      { name: "truncated", answer: { ...validList, truncated: true } },
      { name: "partial", answer: { ...validList, partial: true } },
      { name: "complete false", answer: { ...validList, complete: false } },
      { name: "count mismatch", answer: { ...validList, total: 3 } },
      { name: "failed result", answer: { ...validList, success: false } },
      { name: "unknown top status", answer: { ...validList, status: "queued" } },
      { name: "unknown entry status", answer: { calendars: [{ ...workCalendar, status: "mystery" }] } },
      { name: "two list variants", answer: { calendars: [workCalendar], items: [personalCalendar] } },
      { name: "three list variants", answer: { calendars: [workCalendar], items: [personalCalendar], results: [] } },
      { name: "two default markers", answer: { calendars: [workCalendar, { ...personalCalendar, default: true }] } },
      { name: "conflicting markers on one entry", answer: { calendars: [{ ...workCalendar, primary: true, default: false }] } },
      { name: "unknown marker value", answer: { calendars: [{ ...workCalendar, primary: "yes" }] } },
      { name: "sole explicit non-default", answer: { calendars: [{ ...workCalendar, primary: false }] } },
      { name: "missing account id", answer: { calendars: [{ calendarId: "cal-work", primary: true }] } },
      { name: "missing calendar id", answer: { calendars: [{ accountId: "cal-ana", primary: true }] } },
      { name: "conflicting extra id", answer: { calendars: [{ ...workCalendar, id: "cal-other" }] } },
      { name: "conflicting account id", answer: { calendars: [{ ...workCalendar, account: "cal-other" }] } },
      { name: "duplicate calendar target", answer: { calendars: [workCalendar, { ...workCalendar, primary: false }] } },
      { name: "nested failed entry", answer: { calendars: [{ ...workCalendar, error: "failed" }] } },
    ]
    for (const bad of badLists) {
      const { fake, handlers } = handlersFor({ work: { ...WORKSPACES.work, calendarsAnswer: bad.answer }, personal: WORKSPACES.personal })
      await expect(handlers["plan_calendar_create"]!.run(createInput, methodCall("work")), bad.name).rejects.toSatisfy(
        (error: unknown) => codeOf(error) === "UNAVAILABLE",
      )
      expect(fake.calls.some((call) => call.tool === "notion-calendar-create-events"), bad.name).toBe(false)
    }

    const failed = handlersFor({ work: { ...WORKSPACES.work, calendarsFailure: "calendar service unavailable" }, personal: WORKSPACES.personal })
    await expect(failed.handlers["plan_calendar_create"]!.run(createInput, methodCall("work"))).rejects.toSatisfy(
      (error: unknown) => codeOf(error) === "UNAVAILABLE",
    )
    expect(failed.fake.calls.some((call) => call.tool === "notion-calendar-create-events")).toBe(false)
  })

  test("refuses the same incomplete or ambiguous calendar lists when revalidating at commit", async () => {
    const badLists: readonly { readonly name: string; readonly answer: unknown }[] = [
      { name: "next page token", answer: { ...validList, [nextPageTokenField]: "next-page" } },
      { name: "truncated", answer: { ...validList, truncated: true } },
      { name: "failed result", answer: { ...validList, success: false } },
      { name: "unknown status", answer: { ...validList, status: "queued" } },
      { name: "two variants", answer: { calendars: [workCalendar], results: [personalCalendar] } },
      { name: "two defaults", answer: { calendars: [workCalendar, { ...personalCalendar, primary: true }] } },
      { name: "conflicting marker", answer: { calendars: [{ ...workCalendar, primary: true, isDefault: false }] } },
      { name: "missing account id", answer: { calendars: [{ calendarId: "cal-work", primary: true }] } },
      { name: "conflicting extra id", answer: { calendars: [{ ...workCalendar, id: "cal-other" }] } },
      { name: "duplicate target", answer: { calendars: [workCalendar, { ...workCalendar, primary: false }] } },
    ]
    for (const bad of badLists) {
      const mutable = { ...WORKSPACES.work, calendarsAnswer: validList } as unknown as {
        id: string
        user: { id: string; name?: string; email?: string; type?: "person" | "bot" }
        calendarsAnswer?: unknown
        calendarsFailure?: string
      }
      const { fake, handlers } = handlersFor({ work: mutable as unknown as FakeWorkspace, personal: WORKSPACES.personal })
      const preview = await previewFor(handlers, ACTIONS.find((action) => action.id === "notion.calendar-create")!)
      mutable.calendarsAnswer = bad.answer
      const recorded = bus()
      await expect(
        handlers["commit_calendar_create"]!.run({ planId: "plan_1" }, { ...methodCall("work"), plan: preview, bus: recorded.bus } as never),
        bad.name,
      ).rejects.toSatisfy((error: unknown) => codeOf(error) === "UNAVAILABLE")
      expect(fake.calls.some((call) => call.tool === "notion-calendar-create-events"), bad.name).toBe(false)
      expect(recorded.sent, bad.name).toEqual([])
    }

    const failing = { ...WORKSPACES.work, calendarsAnswer: validList } as unknown as {
      id: string
      user: { id: string; name?: string; email?: string; type?: "person" | "bot" }
      calendarsAnswer?: unknown
      calendarsFailure?: string
    }
    const failureRun = handlersFor({ work: failing as unknown as FakeWorkspace, personal: WORKSPACES.personal })
    const failurePreview = await previewFor(failureRun.handlers, ACTIONS.find((action) => action.id === "notion.calendar-create")!)
    failing.calendarsFailure = "calendar service unavailable"
    const failureRecorded = bus()
    await expect(
      failureRun.handlers["commit_calendar_create"]!.run({ planId: "plan_1" }, { ...methodCall("work"), plan: failurePreview, bus: failureRecorded.bus } as never),
    ).rejects.toSatisfy((error: unknown) => codeOf(error) === "UNAVAILABLE")
    expect(failureRun.fake.calls.some((call) => call.tool === "notion-calendar-create-events")).toBe(false)
    expect(failureRecorded.sent).toEqual([])
  })

  test("refuses stale default drift, including sole-calendar changes, before any write dispatch", async () => {
    const cases: readonly { readonly before: unknown; readonly after: unknown }[] = [
      {
        before: { calendars: [workCalendar] },
        after: { calendars: [{ ...personalCalendar, primary: true }] },
      },
      {
        before: { calendars: [{ accountId: "cal-ana", calendarId: "cal-work", summary: "Work" }] },
        after: { calendars: [{ accountId: "cal-ana", calendarId: "cal-personal", summary: "Personal" }] },
      },
    ]
    for (const entry of cases) {
      const mutable = { ...WORKSPACES.work, calendarsAnswer: entry.before } as unknown as {
        id: string
        user: { id: string; name?: string; email?: string; type?: "person" | "bot" }
        calendarsAnswer?: unknown
      }
      const { fake, handlers } = handlersFor({ work: mutable as unknown as FakeWorkspace, personal: WORKSPACES.personal })
      const preview = await previewFor(handlers, ACTIONS.find((action) => action.id === "notion.calendar-create")!)
      mutable.calendarsAnswer = entry.after
      const recorded = bus()
      await expect(
        handlers["commit_calendar_create"]!.run({ planId: "plan_1" }, { ...methodCall("work"), plan: preview, bus: recorded.bus } as never),
      ).rejects.toSatisfy((error: unknown) => codeOf(error) === "PLAN_INVALID")
      expect(fake.calls.some((call) => call.tool === "notion-calendar-create-events")).toBe(false)
      expect(recorded.sent).toEqual([])
    }
  })
})
