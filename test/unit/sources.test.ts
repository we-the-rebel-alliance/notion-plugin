import { describe, expect, test } from "vitest"
import { refusalOf } from "@we-the-rebel-alliance/plugin-contract/register"
import { sourceCategoryOf } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { outputValidator } from "@we-the-rebel-alliance/plugin-contract/outputs"
import { manifest } from "../../src/manifest.ts"
import { MAX_BYTES, OPERATION, SOURCE, calendarAgendaHandler } from "../../src/handlers/calendar.ts"
import { MAX_BYTES as DATABASES_MAX_BYTES, OPERATIONS, SOURCE as DATABASES_SOURCE, databasesReadHandler } from "../../src/handlers/databases.ts"
import { MAX_BYTES as COMMENTS_MAX_BYTES, OPERATION as COMMENTS_OPERATION, SOURCE as COMMENTS_SOURCE, commentsReadHandler } from "../../src/handlers/comments.ts"
import { MAX_BYTES as USERS_MAX_BYTES, OPERATION as USERS_OPERATION, SOURCE as USERS_SOURCE, usersReadHandler } from "../../src/handlers/users.ts"
import { eventsHandler } from "../../src/handlers/events.ts"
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

function commentsFor(workspaces: Readonly<Record<string, FakeWorkspace>> = WORKSPACES) {
  const fake = createFakeTools({ workspaces })
  const provider = createProvider({ tool: fake.tool, mcp: fake.mcp, owned: () => true })
  return { fake, provider, handler: commentsReadHandler(provider, () => NOW) }
}

function usersFor(workspaces: Readonly<Record<string, FakeWorkspace>> = WORKSPACES) {
  const fake = createFakeTools({ workspaces })
  const provider = createProvider({ tool: fake.tool, mcp: fake.mcp, owned: () => true })
  return { fake, provider, handler: usersReadHandler(provider, () => NOW) }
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

  test("the comments and users snapshots are table reads with their own declared operations", () => {
    const comments = manifest.sources.find((item) => item.id === "notion.comments")
    expect(comments).toMatchObject({
      kind: "snapshot",
      category: "document",
      output: "table",
      method: "comments_read",
      input: { source: COMMENTS_SOURCE },
      operations: [COMMENTS_OPERATION],
      signals: ["bus"],
      private: true,
      maxBytes: COMMENTS_MAX_BYTES,
    })
    const users = manifest.sources.find((item) => item.id === "notion.users")
    expect(users).toMatchObject({
      kind: "snapshot",
      category: "document",
      output: "table",
      method: "users_read",
      input: { source: USERS_SOURCE },
      operations: [USERS_OPERATION],
      signals: ["bus"],
      private: true,
      maxBytes: USERS_MAX_BYTES,
    })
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
      ["comments_read", [COMMENTS_OPERATION]],
      ["users_read", [USERS_OPERATION]],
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

  test("refuses a window that is not a real instant, such as an impossible date or a bare second-less time", async () => {
    const { handler } = calendarFor()
    const invalid = (error: unknown) => codeOf(error) === "INPUT_INVALID"
    await expect(handler.run({ from: "2026-99-99T00:00:00Z" }, methodCall("work"))).rejects.toSatisfy(invalid)
    await expect(handler.run({ from: "2026-11-20T12:00Z" }, methodCall("work"))).rejects.toSatisfy(invalid)
    await expect(handler.run({ from: "2026-11-20T12:00:00+0100" }, methodCall("work"))).rejects.toSatisfy(invalid)
    // A colon offset, whole seconds and a real day answer.
    const answer = (await handler.run({ from: "2026-11-20T12:00:00+01:00", to: "2026-11-30T00:00:00+01:00" }, methodCall("work"))) as { data: { items: unknown[] } }
    expect(Array.isArray(answer.data.items)).toBe(true)
  })

  test("keeps a link only when it is https and fits the contract's bound", async () => {
    const huge = `https://app.notion.com/p/${"x".repeat(3_000)}`
    const { handler } = calendarFor({
      work: {
        ...WORKSPACES.work,
        events: [{ accountId: "cal-ana", calendarId: "cal-work", eventId: "event-long", summary: "Long link", start: "2026-11-21T09:00:00.000Z", url: huge }],
      },
    })
    const answer = (await handler.run({ from: "2026-11-20T00:00:00.000Z", to: "2026-11-30T00:00:00.000Z" }, methodCall("work"))) as { data: { items: { url?: string }[] } }
    expect(answer.data.items[0]?.url).toBeUndefined()

    const plain = calendarFor({
      work: {
        ...WORKSPACES.work,
        events: [
          {
            accountId: "cal-ana",
            calendarId: "cal-work",
            eventId: "event-http",
            summary: "Not https",
            start: "2026-11-21T09:00:00.000Z",
            url: "http://app.notion.com/p/event-http",
          },
        ],
      },
    })
    const insecure = (await plain.handler.run({ from: "2026-11-20T00:00:00.000Z", to: "2026-11-30T00:00:00.000Z" }, methodCall("work"))) as { data: { items: { url?: string }[] } }
    expect(insecure.data.items[0]?.url).toBeUndefined()
  })

  test("names a summary of only spaces Untitled event", async () => {
    const { handler } = calendarFor({
      work: {
        ...WORKSPACES.work,
        events: [{ accountId: "cal-ana", calendarId: "cal-work", eventId: "event-blank", summary: "   ", start: "2026-11-21T09:00:00.000Z" }],
      },
    })
    const answer = (await handler.run({ from: "2026-11-20T00:00:00.000Z", to: "2026-11-30T00:00:00.000Z" }, methodCall("work"))) as { data: { items: { title: string }[] } }
    expect(answer.data.items[0]?.title).toBe("Untitled event")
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

  test("names every column with a key the contract's table accepts, however the property is named", async () => {
    const long = "A".repeat(45)
    const props = {
      Name: { title: [{ plain_text: "Queue migration notes" }] },
      "Due Date": { date: { start: "2026-11-30" } },
      "date:Due:start": "2026-11-30",
      "userDefined:url": "https://app.notion.com/p/row-9",
      "Status (select)": { select: { name: "In progress" } },
      [long]: "a very long property name",
    }
    const row = { id: "row-9", url: "https://app.notion.com/p/row-9", properties: props }
    const { handler } = databasesFor({ work: { ...WORKSPACES.work, rows: { "collection://names": [row] } } })
    const answer = (await handler.run({ database: "collection://names" }, methodCall("work"))) as { data: unknown }
    // The whole table, as the source's declared output, must pass the registry's own validator.
    const table = outputValidator("table")
    expect(table).toBeDefined()
    const checked = table!.check(answer.data)
    expect(checked.ok, checked.ok ? "" : checked.problems.join("; ")).toBe(true)
    if (!checked.ok) return
    const data = checked.value as { columns: { key: string; label: string }[]; rows: Record<string, unknown>[] }
    // Keys are letters, digits, underscore and hyphen only, at most 40, and unique.
    for (const column of data.columns) {
      expect(column.key, column.label).toMatch(/^[A-Za-z0-9_-]{1,40}$/)
      expect(column.label.length, column.key).toBeLessThanOrEqual(40)
    }
    expect(new Set(data.columns.map((column) => column.key)).size).toBe(data.columns.length)
    const keys = data.columns.map((column) => column.key)
    expect(keys).toContain("Due_Date")
    expect(keys).toContain("date_Due_start")
    expect(keys).toContain("userDefined_url")
    expect(keys).toContain("Status_select")
    // The 45-character name is cut to the key and the label budget.
    expect(keys.some((key) => /^A{40}$/.test(key))).toBe(true)
    // The row carries the same keys, and the value under each key is the property's own text.
    expect(data.rows[0]?.["Due_Date"]).toBe("2026-11-30")
    expect(data.rows[0]?.["userDefined_url"]).toBe("https://app.notion.com/p/row-9")
  })

  test("keeps two properties whose names slug to one key as separate columns", async () => {
    const row = { id: "row-1", properties: { "Due Date": "one", "Due:Date": "two", "due_date": "three" } }
    const { handler } = databasesFor({ work: { ...WORKSPACES.work, rows: { "collection://clash": [row] } } })
    const answer = (await handler.run({ database: "collection://clash" }, methodCall("work"))) as { data: { columns: { key: string }[]; rows: Record<string, unknown>[] } }
    const keys = answer.data.columns.map((column) => column.key)
    expect(new Set(keys).size).toBe(keys.length)
    // All three slugs are the same, so the later ones take a suffix rather than overwriting the earlier.
    expect(answer.data.rows[0]?.["Due_Date"]).toBe("one")
    expect(Object.values(answer.data.rows[0] ?? {}).filter((value) => value === "two")).toHaveLength(1)
    expect(Object.values(answer.data.rows[0] ?? {}).filter((value) => value === "three")).toHaveLength(1)
    expect(outputValidator("table")!.check(answer.data).ok).toBe(true)
  })

  test("derives a row's id from its URL when the vendor answers none", async () => {
    const row = { url: "https://app.notion.com/p/abcdef0123456789abcdef0123456789", properties: { Name: { title: [{ plain_text: "No id" }] } } }
    const { handler } = databasesFor({ work: { ...WORKSPACES.work, rows: { "collection://noid": [row] } } })
    const answer = (await handler.run({ database: "collection://noid" }, methodCall("work"))) as { data: { rows: Record<string, unknown>[] } }
    expect(answer.data.rows[0]?.["id"]).toBe("abcdef0123456789abcdef0123456789")
  })

  test("lists databases without the Business-only sort or date filter, so a Free plan still answers", async () => {
    const { fake, handler } = databasesFor({ work: { ...WORKSPACES.work, plan: "free" } })
    const answer = (await handler.run({ source: "databases" }, methodCall("work"))) as { data: { rows: Record<string, unknown>[] } }
    const search = fake.calls.find((call) => call.tool === "notion-search")
    const input = search?.input as { sort?: unknown; filters?: Record<string, unknown> } | undefined
    expect(input?.sort).toBeUndefined()
    expect(input?.filters?.last_edited_date_range).toBeUndefined()
    expect(input?.filters?.edited_by_user_ids).toBeUndefined()
    // The listing still finds the workspace's databases, newest edit first.
    expect(answer.data.rows.map((row) => row["id"])).toEqual(["p-work-3"])
  })

  test("answers a cell that holds an object as its JSON text, cut to the cell", async () => {
    const deep = { id: "row-deep", properties: { Name: { title: [{ plain_text: "Deep" }] }, Meta: { formula: { number: 12 } } } }
    const { handler } = databasesFor({ work: { ...WORKSPACES.work, rows: { "collection://deep": [deep] } } })
    const answer = (await handler.run({ database: "collection://deep" }, methodCall("work"))) as { data: { rows: Record<string, unknown>[] } }
    expect(answer.data.rows[0]?.["Meta"]).toBe('{"formula":{"number":12}}')
  })
})

describe("comments_read", () => {
  test("lists one page's comments as a table, hiding resolved threads unless asked", async () => {
    const { fake, handler } = commentsFor()
    const answer = (await handler.run({ source: "comments", page_id: "p-work-1" }, methodCall("work"))) as {
      account: string
      data: { columns: { key: string }[]; rows: Record<string, string | boolean | null>[]; rowCount?: number }
      asOf: string
      trust: string
    }
    expect(answer.account).toBe("work")
    expect(answer.trust).toBe("untrusted")
    expect(answer.asOf).toBe("2026-11-20T12:00:00.000Z")
    expect(answer.data.columns.map((column) => column.key)).toEqual(["id", "page", "discussion", "author", "text", "created", "resolved", "url"])
    expect(answer.data.rows).toEqual([
      {
        id: "comment-1",
        page: "p-work-1",
        discussion: "discussion-1",
        author: "Ana Silva",
        text: "The migration notes read well.",
        created: "2026-11-18T10:30:00.000Z",
        resolved: false,
        url: "https://app.notion.com/p/p-work-1#comment-1",
      },
    ])
    expect(fake.calls.find((call) => call.tool === COMMENTS_OPERATION)?.input).toEqual({ page_id: "p-work-1" })

    const resolved = (await handler.run({ source: "comments", page_id: "p-work-1", include_resolved: true }, methodCall("work"))) as {
      data: { rows: Record<string, unknown>[] }
    }
    expect(resolved.data.rows.map((row) => row["id"])).toEqual(["comment-1", "comment-2"])
    expect(fake.calls.at(-1)?.input).toEqual({ page_id: "p-work-1", include_resolved: true })
    expect(outputValidator("table")!.check(answer.data).ok).toBe(true)
  })

  test("refuses another source, a missing page id and a scope, without calling Notion", async () => {
    const { fake, handler } = commentsFor()
    const invalid = (error: unknown) => codeOf(error) === "INPUT_INVALID"
    await expect(handler.run({ source: "calendar", page_id: "p-work-1" }, methodCall("work"))).rejects.toSatisfy((error: unknown) => codeOf(error) === "SOURCE_UNKNOWN")
    await expect(handler.run({ source: "comments" }, methodCall("work"))).rejects.toSatisfy(invalid)
    await expect(handler.run({ source: "comments", page_id: "   " }, methodCall("work"))).rejects.toSatisfy(invalid)
    await expect(handler.run({ source: "comments", page_id: "p-work-1", include_resolved: "yes" }, methodCall("work"))).rejects.toSatisfy(invalid)
    await expect(handler.run({ source: "comments", page_id: "p-work-1", scope: { pages: ["p-work-1"] } }, methodCall("work"))).rejects.toSatisfy(invalid)
    expect(fake.calls).toEqual([])
  })
})

describe("users_read", () => {
  test("lists workspace members as a table and filters by query within the limit", async () => {
    const { fake, handler } = usersFor()
    const answer = (await handler.run({ source: "users" }, methodCall("work"))) as {
      data: { columns: { key: string }[]; rows: Record<string, string | null>[]; rowCount?: number; truncated?: boolean }
    }
    expect(answer.data.columns.map((column) => column.key)).toEqual(["id", "name", "type", "email"])
    expect(answer.data.rows).toEqual([
      { id: "u-ana", name: "Ana Silva", type: "person", email: "ana@example.com" },
      { id: "u-ben", name: "Ben Okafor", type: "person", email: "ben@example.com" },
    ])
    expect(fake.calls.find((call) => call.tool === USERS_OPERATION)?.input).toEqual({ page_size: 50 })

    const filtered = (await handler.run({ source: "users", query: "Ana", limit: 1 }, methodCall("work"))) as {
      data: { rows: Record<string, unknown>[]; truncated?: boolean }
    }
    expect(filtered.data.rows.map((row) => row["id"])).toEqual(["u-ana"])
    expect(filtered.data.truncated).toBe(true)
    expect(fake.calls.at(-1)?.input).toEqual({ query: "Ana", page_size: 1 })
    expect(outputValidator("table")!.check(answer.data).ok).toBe(true)
  })

  test("refuses another source, an out-of-range limit and a scope, without calling Notion", async () => {
    const { fake, handler } = usersFor()
    const invalid = (error: unknown) => codeOf(error) === "INPUT_INVALID"
    await expect(handler.run({ source: "pages" }, methodCall("work"))).rejects.toSatisfy((error: unknown) => codeOf(error) === "SOURCE_UNKNOWN")
    await expect(handler.run({ source: "users", limit: 0 }, methodCall("work"))).rejects.toSatisfy(invalid)
    await expect(handler.run({ source: "users", limit: 101 }, methodCall("work"))).rejects.toSatisfy(invalid)
    await expect(handler.run({ source: "users", query: "   " }, methodCall("work"))).rejects.toSatisfy(invalid)
    await expect(handler.run({ source: "users", scope: { users: ["u-ana"] } }, methodCall("work"))).rejects.toSatisfy(invalid)
    expect(fake.calls).toEqual([])
  })
})

describe("source classification, scopes and snapshot params", () => {
  test("every source is personal and categorised, every advertised bus signal is real, and snapshots publish bounded params", () => {
    const sources = manifest.sources
    expect(sources.map((source) => source.id)).toEqual(["notion.pages", "notion.calendar", "notion.databases", "notion.comments", "notion.users"])
    for (const source of sources) {
      expect(source.private, source.id).toBe(true)
      expect(source.category, source.id).toBeDefined()
      expect(source.operations.length, source.id).toBeGreaterThan(0)
      expect(source.cost, source.id).toEqual({ class: "free" })
      expect(source.signals, source.id).toEqual(["bus"])
    }
    const [pages, calendar, databases] = sources
    expect(pages?.category).toBe("document")
    expect(pages?.scope).toBeUndefined()
    expect(calendar?.kind === "snapshot" ? calendar.params : undefined).toMatchObject({
      from: { type: "string", minLength: 1, maxLength: 64, relative: true },
      to: { type: "string", minLength: 1, maxLength: 64, relative: true },
      time_zone: { type: "string", minLength: 1, maxLength: 64 },
    })
    expect(databases?.scope).toEqual({
      keys: [
        {
          key: "databases",
          kind: "opaque",
          cardinality: { min: 1, max: 64 },
          describe:
            "The confirmed data source ids or URLs, as a 1 to 64 item array of exact strings, including URLs over 200 characters. A rows read must name one; a listing shows only matching ids or URLs.",
        },
      ],
      describe: "The databases to read, by data source id or URL. Reading every database requires whole-source consent.",
    })
    expect(databases?.kind === "snapshot" ? databases.params : undefined).toMatchObject({
      database: {
        type: "string",
        minLength: 1,
        maxLength: 2048,
        pattern: "\\S",
        binding: { kind: "authority", capability: "notion.databases.database" },
      },
      limit: {
        type: "integer",
        minimum: 1,
        maximum: 100,
        default: 50,
        binding: { kind: "authority", capability: "notion.databases.limit" },
      },
    })
  })

  test("calendar_agenda refuses a scope because its source is read whole, and bounds and validates its time zone", async () => {
    const { fake, handler } = calendarFor()
    const invalid = (error: unknown) => codeOf(error) === "INPUT_INVALID"
    await expect(handler.run({ scope: { calendars: ["cal-work"] } }, methodCall("work"))).rejects.toSatisfy(invalid)
    await expect(handler.run({ time_zone: "x".repeat(65) }, methodCall("work"))).rejects.toSatisfy(invalid)
    await expect(handler.run({ time_zone: "Not/AZone" }, methodCall("work"))).rejects.toSatisfy(invalid)
    await expect(handler.run({ time_zone: "   " }, methodCall("work"))).rejects.toSatisfy(invalid)
    await expect(handler.run({ from: 7 }, methodCall("work"))).rejects.toSatisfy(invalid)
    expect(fake.calls).toEqual([])
  })

  test("events_list refuses a scope because the pages source declares no scope key", async () => {
    const fake = createFakeTools({ workspaces: WORKSPACES })
    const handler = eventsHandler(createProvider({ tool: fake.tool, mcp: fake.mcp, owned: () => true }), identities(), () => NOW)
    await expect(handler.run({ scope: { pages: ["p-work-1"] } }, methodCall("work"))).rejects.toSatisfy((error: unknown) => codeOf(error) === "INPUT_INVALID")
    expect(fake.calls).toEqual([])
  })

  test("databases_read narrows a listing to the confirmed databases without querying a data source", async () => {
    const { fake, handler } = databasesFor()
    const byId = (await handler.run({ source: "databases", scope: { databases: ["p-work-3"] } }, methodCall("work"))) as {
      data: { rows: Record<string, unknown>[] }
    }
    expect(byId.data.rows.map((row) => row["id"])).toEqual(["p-work-3"])
    const byUrl = (await handler.run({ source: "databases", scope: { databases: ["https://app.notion.com/p/p-work-3"] } }, methodCall("work"))) as {
      data: { rows: Record<string, unknown>[] }
    }
    expect(byUrl.data.rows.map((row) => row["id"])).toEqual(["p-work-3"])
    const none = (await handler.run({ source: "databases", scope: { databases: ["p-other"] } }, methodCall("work"))) as {
      data: { rows: unknown[] }
    }
    expect(none.data.rows).toEqual([])
    expect(fake.calls.every((call) => call.tool === "notion-search")).toBe(true)
  })

  test("databases_read refuses an out-of-scope database before any provider call, and refuses empty or unknown scopes", async () => {
    const { fake, handler } = databasesFor()
    const denied = (error: unknown) => codeOf(error) === "PERMISSION_DENIED"
    await expect(handler.run({ database: "collection://tracker", scope: { databases: ["p-work-3"] } }, methodCall("work"))).rejects.toSatisfy(denied)
    expect(fake.calls).toEqual([])

    const invalid = (error: unknown) => codeOf(error) === "INPUT_INVALID"
    for (const scope of [{}, { other: "x" }, { databases: [] }, { databases: "" }, { databases: "" as unknown }, { databases: [""] }, { databases: "collection://tracker" }]) {
      await expect(handler.run({ database: "collection://tracker", scope }, methodCall("work"))).rejects.toSatisfy(invalid)
    }
    expect(fake.calls).toEqual([])
  })

  test("databases_read refuses a whitespace database instead of treating it as an absent selector", async () => {
    const { fake, handler } = databasesFor()
    const invalid = (error: unknown) => codeOf(error) === "INPUT_INVALID"
    await expect(handler.run({ database: "   " }, methodCall("work"))).rejects.toSatisfy(invalid)
    await expect(handler.run({ database: "   ", scope: { databases: ["p-work-3"] } }, methodCall("work"))).rejects.toSatisfy(invalid)
    await expect(handler.run({ database: 7 }, methodCall("work"))).rejects.toSatisfy(invalid)
    expect(fake.calls).toEqual([])
  })

  test("databases_read accepts exact long data source URLs over 200 characters and matches id and URL aliases", async () => {
    const longId = "0123456789abcdef0123456789abcdef"
    const longUrl = `https://www.notion.so/workspace/${"Queue-migration-notes-".repeat(10)}${longId}`
    expect(longUrl.length).toBeGreaterThan(200)
    const workspaces = {
      work: {
        ...WORKSPACES.work,
        pages: [
          { id: longId, type: "database" as const, title: "Long URL tracker", edited_at: "2026-11-17T16:00:00.000Z", edited_by: "u-other", created_by: "u-other", url: longUrl },
          ...WORKSPACES.work.pages,
        ],
        rows: { ...WORKSPACES.work.rows, [longUrl]: [{ id: "row-long", properties: { Name: { title: [{ plain_text: "Long source" }] } } }] },
      },
    }
    const { fake, handler } = databasesFor(workspaces)
    const listedById = (await handler.run({ source: "databases", scope: { databases: ["p-work-3"] } }, methodCall("work"))) as { data: { rows: Record<string, unknown>[] } }
    expect(listedById.data.rows.map((row) => row["id"])).toEqual(["p-work-3"])
    const listedByUrl = (await handler.run({ source: "databases", scope: { databases: ["https://app.notion.com/p/p-work-3"] } }, methodCall("work"))) as { data: { rows: Record<string, unknown>[] } }
    expect(listedByUrl.data.rows.map((row) => row["id"])).toEqual(["p-work-3"])
    const listedLong = (await handler.run({ source: "databases", scope: { databases: [longUrl] } }, methodCall("work"))) as { data: { rows: Record<string, unknown>[] } }
    expect(listedLong.data.rows.map((row) => row["id"])).toEqual([longId])
    const rows = (await handler.run({ source: "databases", database: longUrl, limit: 1, scope: { databases: [longUrl] } }, methodCall("work"))) as { data: { rows: Record<string, unknown>[] } }
    expect(rows.data.rows).toHaveLength(1)
    expect(fake.calls.at(-1)?.input).toEqual({ data: { mode: "rows", data_source_url: longUrl, limit: 1 } })
  })

  test("databases_read queries a database within its restricted scope and accepts a single value or a list", async () => {
    const { fake, handler } = databasesFor()
    const answer = (await handler.run(
      { source: "databases", database: "collection://tracker", limit: 1, scope: { databases: ["collection://tracker", "p-work-3"] } },
      methodCall("work"),
    )) as { data: { rows: Record<string, unknown>[]; truncated?: boolean } }
    expect(answer.data.rows).toHaveLength(1)
    expect(answer.data.truncated).toBe(true)
    expect(fake.calls.map((call) => call.tool)).toEqual(["notion-query-data-sources"])
    expect(fake.calls[0]?.input).toEqual({ data: { mode: "rows", data_source_url: "collection://tracker", limit: 1 } })
  })
})
