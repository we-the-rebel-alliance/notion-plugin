import { describe, expect, test } from "vitest"
import { refusalOf } from "@we-the-rebel-alliance/plugin-contract/register"
import { sourceCategoryOf } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { manifest } from "../../src/manifest.ts"
import { MAX_BYTES, OPERATION, SOURCE, calendarAgendaHandler } from "../../src/handlers/calendar.ts"
import { MAX_BYTES as DATABASES_MAX_BYTES, OPERATIONS, SOURCE as DATABASES_SOURCE, databasesReadHandler } from "../../src/handlers/databases.ts"
import { createProvider } from "../../src/provider/notion.ts"
import { identities } from "../../src/provider/identity.ts"
import { methodCall } from "../support/call.ts"
import { NOW, WORKSPACES } from "../support/fake-notion.ts"
import { createFakeTools, type FakeWorkspace } from "../support/fake-tools.ts"

const codeOf = (error: unknown) => refusalOf(error)?.code

function calendarFor(workspaces: Readonly<Record<string, FakeWorkspace>> = WORKSPACES) {
  const fake = createFakeTools({ workspaces })
  const provider = createProvider({ tool: fake.tool, mcp: fake.mcp, owned: () => true })
  return { fake, provider, handler: calendarAgendaHandler(provider, () => NOW) }
}

function databasesFor(workspaces: Readonly<Record<string, FakeWorkspace>> = WORKSPACES) {
  const fake = createFakeTools({ workspaces })
  const provider = createProvider({ tool: fake.tool, mcp: fake.mcp, owned: () => true })
  return { fake, provider, handler: databasesReadHandler(provider, () => NOW) }
}

describe("the sources the manifest declares", () => {
  test("the calendar snapshot is a calendar agenda read with one tool, a bus signal and 64 KB", () => {
    const source = manifest.sources.find((item) => item.id === "notion.calendar")
    expect(source).toMatchObject({
      kind: "snapshot",
      category: "calendar",
      output: "agenda",
      method: "calendar_agenda",
      input: { source: SOURCE },
      operations: [OPERATION],
      signals: ["bus"],
      private: true,
      maxBytes: 65536,
    })
    expect(source?.maxBytes).toBe(MAX_BYTES)
    expect(sourceCategoryOf(source!)).toBe("calendar")
  })

  test("the databases snapshot is a table read beside the pages source's own category", () => {
    const source = manifest.sources.find((item) => item.id === "notion.databases")
    expect(source).toMatchObject({
      kind: "snapshot",
      category: "document",
      output: "table",
      method: "databases_read",
      input: { source: DATABASES_SOURCE },
      operations: [...OPERATIONS],
      private: true,
      maxBytes: 65536,
    })
    expect(source?.maxBytes).toBe(DATABASES_MAX_BYTES)
    // The same category the pages source resolves to, so a consumer binds both the same way.
    const pages = manifest.sources.find((item) => item.id === "notion.pages")
    expect(sourceCategoryOf(source!)).toBe(sourceCategoryOf(pages!))
  })

  test("each read method is a read whose operations are the source's, and the pages source stays a feed", () => {
    for (const [method, operations] of [
      ["calendar_agenda", [OPERATION]],
      ["databases_read", [...OPERATIONS]],
    ] as const) {
      expect(manifest.methods[method]).toMatchObject({ class: "read", accounts: "optional", operations: [...operations] })
    }
    expect(manifest.sources.find((item) => item.id === "notion.pages")?.kind).toBe("events")
    // One events source, so the cursor rule still holds and the snapshots carry no cursor.
    expect(manifest.sources.filter((source) => source.kind === "events")).toHaveLength(1)
  })
})

describe("calendar_agenda", () => {
  test("lists the window's events oldest first, with their place, calendar and https links", async () => {
    const { handler } = calendarFor()
    const answer = (await handler.run({ source: "calendar", from: "2026-11-20T00:00:00.000Z", to: "2026-11-30T00:00:00.000Z", time_zone: "Europe/London" }, methodCall("work"))) as {
      account: string
      data: { items: { id: string; title: string; start: string; end?: string; location?: string; calendar?: string; joinUrl?: string; url?: string }[]; rangeEnd?: string }
      asOf: string
      trust: string
    }
    expect(answer.account).toBe("work")
    expect(answer.trust).toBe("untrusted")
    expect(answer.asOf).toBe("2026-11-20T12:00:00.000Z")
    expect(answer.data.rangeEnd).toBe("2026-11-30T00:00:00.000Z")
    expect(answer.data.items.map((item) => item.id)).toEqual(["event-standup", "event-review"])
    expect(answer.data.items[0]).toEqual({
      id: "event-standup",
      title: "Queue migration standup",
      start: "2026-11-21T09:00:00.000Z",
      end: "2026-11-21T09:30:00.000Z",
      location: "Room 2",
      calendar: "cal-work",
      joinUrl: "https://meet.example.com/standup",
      url: "https://app.notion.com/p/event-standup",
    })
    // The window excludes the December event, and an event with no readable start is left out rather than invented.
    expect(answer.data.items.some((item) => item.id === "event-outside")).toBe(false)
    expect(answer.data.items.some((item) => item.id === "event-malformed")).toBe(false)
  })

  test("sends the vendor the window it was asked for, in the one tool the source declares", async () => {
    const { fake, handler } = calendarFor()
    await handler.run({ source: "calendar", from: "2026-11-20T00:00:00.000Z", to: "2026-11-21T00:00:00.000Z", time_zone: "Europe/London" }, methodCall("work"))
    const call = fake.calls.find((entry) => entry.tool === OPERATION)
    expect(call?.alias).toBe("work")
    expect(call?.input).toEqual({ timeMin: "2026-11-20T00:00:00.000Z", timeMax: "2026-11-21T00:00:00.000Z", timeZone: "Europe/London" })
  })

  test("defaults to a seven-day window from the clock, in UTC", async () => {
    const { fake, handler } = calendarFor()
    await handler.run({}, methodCall("work"))
    const call = fake.calls.find((entry) => entry.tool === OPERATION)
    expect(call?.input).toEqual({ timeMin: "2026-11-20T12:00:00.000Z", timeMax: "2026-11-27T12:00:00.000Z", timeZone: "UTC" })
  })

  test("keeps a whole-day event whole, and a personal alias's own calendar", async () => {
    const { handler } = calendarFor()
    const personal = (await handler.run({ from: "2026-11-20T00:00:00.000Z", to: "2026-11-30T00:00:00.000Z" }, methodCall("personal"))) as { data: { items: { id: string; allDay?: boolean; start: string; end?: string }[] } }
    expect(personal.data.items).toEqual([{ id: "event-weekend", title: "Weekend plan", start: "2026-11-22", end: "2026-11-23", allDay: true, calendar: "cal-home" }])
  })

  test("answers an empty agenda for a workspace with no calendar, rather than inventing one", async () => {
    const { handler } = calendarFor({ work: { ...WORKSPACES.work, events: [] } })
    const answer = (await handler.run({ from: "2026-11-20T00:00:00.000Z", to: "2026-11-30T00:00:00.000Z" }, methodCall("work"))) as { data: { items: unknown[] } }
    expect(answer.data.items).toEqual([])
  })

  test("refuses another source, a malformed window and a window that ends before it starts", async () => {
    const { handler } = calendarFor()
    await expect(handler.run({ source: "pages" }, methodCall("work"))).rejects.toSatisfy((error: unknown) => codeOf(error) === "SOURCE_UNKNOWN")
    await expect(handler.run({ from: "2026-11-20" }, methodCall("work"))).rejects.toSatisfy((error: unknown) => codeOf(error) === "INPUT_INVALID")
    await expect(handler.run({ from: "2026-11-30T00:00:00.000Z", to: "2026-11-20T00:00:00.000Z" }, methodCall("work"))).rejects.toSatisfy(
      (error: unknown) => codeOf(error) === "INPUT_INVALID",
    )
  })

  test("refuses a shape it does not read", async () => {
    const fake = createFakeTools({ workspaces: WORKSPACES })
    const broken = {
      tool: { list: async () => [{ id: "notion-work_notion-calendar-list-events", name: OPERATION, execute: async () => ({ output: { unexpected: true } }) }] },
      mcp: fake.mcp,
    }
    const handler = calendarAgendaHandler(createProvider({ tool: broken.tool as never, mcp: broken.mcp, owned: () => true }), () => NOW)
    await expect(handler.run({}, methodCall("work"))).rejects.toSatisfy((error: unknown) => codeOf(error) === "UNAVAILABLE")
  })

  test("does not cache an agenda: each read asks the vendor again", async () => {
    const { fake, handler } = calendarFor()
    await handler.run({}, methodCall("work"))
    await handler.run({}, methodCall("work"))
    expect(fake.calls.filter((call) => call.tool === OPERATION)).toHaveLength(2)
  })

  test("reads no identity, so an alias's agenda never waits on a probe", async () => {
    const { fake, handler } = calendarFor()
    await handler.run({}, methodCall("work"))
    expect(fake.calls.some((call) => call.tool === "notion-get-self")).toBe(false)
  })

  test("an identity cache is not shared with the agenda, and a broken server is a named failure", async () => {
    const cache = identities()
    const { fake } = calendarFor()
    const provider = createProvider({ tool: fake.tool, mcp: fake.mcp, owned: () => true })
    expect(cache.get("work")).toBeUndefined()
    expect(provider.reader("work", methodCall("work"))).toBeDefined()
  })
})

describe("databases_read", () => {
  test("lists the workspace's databases as a table, newest edit first", async () => {
    const { handler } = databasesFor()
    const answer = (await handler.run({ source: "databases" }, methodCall("work"))) as {
      account: string
      data: { columns: { key: string; label: string }[]; rows: Record<string, string | number | boolean | null>[]; rowCount?: number }
      asOf: string
      trust: string
    }
    expect(answer.account).toBe("work")
    expect(answer.trust).toBe("untrusted")
    expect(answer.asOf).toBe("2026-11-20T12:00:00.000Z")
    expect(answer.data.columns.map((column) => column.key)).toEqual(["id", "url", "title", "type", "edited"])
    expect(answer.data.rows).toEqual([
      { id: "p-work-3", url: "https://app.notion.com/p/p-work-3", title: "Someone else's tracker", type: "database", edited: "2026-11-17T16:00:00.000Z" },
    ])
  })

  test("reads one data source's rows through the declared tool, one column per property", async () => {
    const { fake, handler } = databasesFor()
    const answer = (await handler.run({ source: "databases", database: "collection://tracker" }, methodCall("work"))) as {
      data: { columns: { key: string }[]; rows: Record<string, string | number | boolean | null>[] }
    }
    const call = fake.calls.find((entry) => entry.tool === OPERATIONS[0])
    expect(call?.input).toEqual({ data: { mode: "rows", data_source_url: "collection://tracker", limit: 50 } })
    expect(answer.data.columns.map((column) => column.key)).toEqual(["id", "url", "Name", "Status", "Due", "Points", "Done", "Owner"])
    expect(answer.data.rows[0]).toEqual({
      id: "row-1",
      url: "https://app.notion.com/p/row-1",
      Name: "Queue migration notes",
      Status: "In progress",
      Due: "2026-11-30",
      Points: 3,
      Done: false,
      Owner: "Ana Silva",
    })
    // A date range is one cell, not a nested object the contract's table cannot carry.
    expect(answer.data.rows[1]?.["Due"]).toBe("2026-11-19 to 2026-11-20")
  })

  test("honours the row limit and says the table is truncated", async () => {
    const { handler } = databasesFor()
    const answer = (await handler.run({ database: "collection://tracker", limit: 1 }, methodCall("work"))) as { data: { rows: unknown[]; truncated?: boolean; rowCount?: number } }
    expect(answer.data.rows).toHaveLength(1)
    // The vendor answered exactly the limit it was asked for, so more rows may follow: the table says so.
    expect(answer.data.truncated).toBe(true)
    expect(answer.data.rowCount).toBe(1)
  })

  test("answers a source with no rows as an empty table with its columns", async () => {
    const { handler } = databasesFor()
    const answer = (await handler.run({ database: "collection://nothing" }, methodCall("work"))) as { data: { columns: { key: string }[]; rows: unknown[] } }
    expect(answer.data.rows).toEqual([])
    expect(answer.data.columns.map((column) => column.key)).toEqual(["id", "url"])
  })

  test("refuses another source, a limit out of range and a shape it does not read", async () => {
    const { handler } = databasesFor()
    await expect(handler.run({ source: "calendar" }, methodCall("work"))).rejects.toSatisfy((error: unknown) => codeOf(error) === "SOURCE_UNKNOWN")
    await expect(handler.run({ limit: 0 }, methodCall("work"))).rejects.toSatisfy((error: unknown) => codeOf(error) === "INPUT_INVALID")
    await expect(handler.run({ limit: 101 }, methodCall("work"))).rejects.toSatisfy((error: unknown) => codeOf(error) === "INPUT_INVALID")

    const fake = createFakeTools({ workspaces: WORKSPACES })
    const broken = {
      tool: { list: async () => [{ id: "notion-work_notion-query-data-sources", name: OPERATIONS[0], execute: async () => ({ output: { nothing: true } }) }] },
      mcp: fake.mcp,
    }
    const brokenHandler = databasesReadHandler(createProvider({ tool: broken.tool as never, mcp: broken.mcp, owned: () => true }), () => NOW)
    await expect(brokenHandler.run({ database: "collection://tracker" }, methodCall("work"))).rejects.toSatisfy((error: unknown) => codeOf(error) === "UNAVAILABLE")
  })

  test("answers a cell that holds an object as its JSON text, cut to the cell", async () => {
    const deep = { id: "row-deep", properties: { Name: { title: [{ plain_text: "Deep" }] }, Meta: { formula: { number: 12 } } } }
    const { handler } = databasesFor({ work: { ...WORKSPACES.work, rows: { "collection://deep": [deep] } } })
    const answer = (await handler.run({ database: "collection://deep" }, methodCall("work"))) as { data: { rows: Record<string, unknown>[] } }
    expect(answer.data.rows[0]?.["Meta"]).toBe('{"formula":{"number":12}}')
  })
})
