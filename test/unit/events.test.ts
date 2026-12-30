import { describe, expect, test } from "vitest"
import { encodeBoundCursor } from "@we-the-rebel-alliance/plugin-contract/cursor"
import { refusalOf } from "@we-the-rebel-alliance/plugin-contract/register"
import { eventsHandler, listEvents, SOURCE } from "../../src/handlers/events.ts"
import { manifest } from "../../src/manifest.ts"
import { identities } from "../../src/provider/identity.ts"
import { createProvider, type Edited, type Searched, type SearchRequest } from "../../src/provider/notion.ts"
import { methodCall } from "../support/call.ts"
import { NOW, WORKSPACES } from "../support/fake-notion.ts"
import { createFakeTools, type FakeWorkspace } from "../support/fake-tools.ts"

function eventsFor(workspaces: Readonly<Record<string, FakeWorkspace>> = WORKSPACES) {
  const fake = createFakeTools({ workspaces })
  const provider = createProvider({ tool: fake.tool, mcp: fake.mcp, owned: () => true })
  const cache = identities()
  return { fake, cache, handler: eventsHandler(provider, cache, () => NOW) }
}

const codeOf = (error: unknown) => refusalOf(error)?.code

describe("events_list", () => {
  test("lists the union of both author filters once per page, oldest first", async () => {
    const { handler } = eventsFor()
    const page = (await handler.run({ source: "pages", since: "2026-11-15" }, methodCall("work"))) as {
      source: string
      account: string
      events: { external_id: string; kind: string; text: string; actors: unknown[]; labels: string[]; url: string | null; occurred_at: string }[]
      owner: { id: string }
      trust: string
      more: boolean
    }
    expect(page.source).toBe(SOURCE)
    expect(page.account).toBe("work")
    expect(page.owner.id).toBe("notion:u-ana")
    expect(page.trust).toBe("untrusted")
    expect(page.more).toBe(false)
    expect(page.events.map((event) => event.external_id)).toEqual([
      "p-work-1@2026-11-18T10:15:00.000Z",
      "p-work-4@2026-11-18T11:00:00.000Z",
      "p-work-2@2026-11-19T08:40:00.000Z",
    ])
    expect(page.events[0]).toMatchObject({
      kind: "doc",
      text: "",
      actors: [],
      labels: ["page"],
      url: "https://app.notion.com/p/p-work-1",
      ids: { page_id: "p-work-1" },
    })
    expect(page.events[1]?.url).toBeNull()
    expect(page.events[2]?.url).toBe("https://www.notion.so/p-work-2")
  })

  test("declares the doc kind, page_id ids and every appliesTo.events binding", () => {
    const source = manifest.sources.find((entry) => entry.id === "notion.pages")
    expect(source).toMatchObject({ kind: "events", reads: "doc" })
    const mapped = Object.fromEntries(
      manifest.actions
        .filter((action) => action.appliesTo?.events !== undefined)
        .map((action) => [action.id, action.appliesTo?.events]),
    )
    expect(mapped).toEqual({
      "notion.comment": [{ kind: "doc", input: { page_id: "ids.page_id" }, promptField: "markdown" }],
      "notion.page-update": [{ kind: "doc", input: { page_id: "ids.page_id" }, promptField: "content" }],
      "notion.page-delete": [{ kind: "doc", input: { page_id: "ids.page_id" } }],
      "notion.page-move": [{ kind: "doc", input: { page_id: "ids.page_id" } }],
      "notion.page-duplicate": [{ kind: "doc", input: { page_id: "ids.page_id" } }],
      "notion.page-restore": [{ kind: "doc", input: { page_id: "ids.page_id" } }],
    })
    for (const action of manifest.actions.filter((entry) => entry.appliesTo?.events !== undefined)) {
      for (const binding of action.appliesTo?.events ?? []) {
        expect(binding.kind, action.id).toBe("doc")
        const properties = action.input.properties as Record<string, unknown> | undefined
        for (const [field, value] of Object.entries(binding.input)) {
          expect(properties, `${action.id}.${field}`).toHaveProperty(field)
          expect(value, `${action.id}.${field}`).toBe("ids.page_id")
        }
        if (binding.promptField !== undefined) {
          expect(properties?.[binding.promptField], action.id).toMatchObject({ type: "string" })
          expect(Object.hasOwn(binding.input, binding.promptField), action.id).toBe(false)
        }
      }
    }
    expect(manifest.actions.find((action) => action.id === "notion.page-create")?.appliesTo?.events).toBeUndefined()
  })

  test("lists another alias's own pages", async () => {
    const { handler } = eventsFor()
    const page = (await handler.run({ source: "pages", since: "2026-11-15" }, methodCall("personal"))) as { events: { external_id: string }[] }
    expect(page.events.map((event) => event.external_id)).toEqual([
      "p-personal-2@2026-11-16T20:00:00.000Z",
      "p-personal-1@2026-11-17T19:05:00.000Z",
    ])
  })

  test("refuses one alias's cursor under another", async () => {
    const { handler } = eventsFor()
    const work = (await handler.run({ source: "pages", since: "2026-11-15" }, methodCall("work"))) as { cursor: string }
    await expect(handler.run({ source: "pages", cursor: work.cursor }, methodCall("personal"))).rejects.toSatisfy((error: unknown) => codeOf(error) === "CURSOR_INVALID")
  })

  test("answers an empty page for a window with no edits, and its cursor does not duplicate", async () => {
    const { handler } = eventsFor()
    const empty = (await handler.run({ source: "pages", since: "2026-11-20T00:00:00Z" }, methodCall("work"))) as { events: unknown[]; cursor: string; more: boolean }
    expect(empty.events).toEqual([])
    expect(empty.more).toBe(false)
    const again = (await handler.run({ source: "pages", cursor: empty.cursor }, methodCall("work"))) as { events: unknown[] }
    expect(again.events).toEqual([])
  })

  test("refuses an unknown source and an invalid input", async () => {
    const { handler } = eventsFor()
    await expect(handler.run({ source: "other" }, methodCall("work"))).rejects.toSatisfy((error: unknown) => codeOf(error) === "SOURCE_UNKNOWN")
    await expect(handler.run({ limit: 0 }, methodCall("work"))).rejects.toSatisfy((error: unknown) => codeOf(error) === "INPUT_INVALID")
  })

  test("refuses a search whose plan dropped the sort or the author filter", async () => {
    const { handler } = eventsFor({ work: { ...WORKSPACES.work, plan: "free" } })
    await expect(handler.run({ source: "pages", since: "2026-11-15" }, methodCall("work"))).rejects.toSatisfy((error: unknown) => {
      const refusal = refusalOf(error)
      return refusal?.code === "UNAVAILABLE" && /Business or Enterprise/.test(refusal.what)
    })
  })

  test("does not list an edit younger than the ten-minute settle", async () => {
    const at = new Date(NOW - 5 * 60_000).toISOString()
    const page = await listEvents(
      { search: async () => ({ items: [{ id: "p-recent", t: Date.parse(at), type: "page", title: "Just now", url: null }], count: 1 }) },
      "work",
      { owner: { id: "notion:u-ana", label: "Ana Silva" } },
      { since: NOW - 24 * 3_600_000, limit: 100 },
      NOW,
    )
    expect(page.events).toEqual([])
  })

  test("resumes after the (timestamp, page id) pair, so two edits at one time split without a skip or duplicate", async () => {
    const tie = "2026-11-18T10:15:00.000Z"
    const pages = [
      { id: "p-tie-a", type: "page" as const, title: "Tie A", edited_at: tie, edited_by: "u-ana", created_by: "u-ana" },
      { id: "p-tie-b", type: "page" as const, title: "Tie B", edited_at: tie, edited_by: "u-ana", created_by: "u-ana" },
    ]
    const { handler } = eventsFor({ work: { ...WORKSPACES.work, pages } })

    const first = (await handler.run({ source: "pages", since: "2026-11-15", limit: 1 }, methodCall("work"))) as { events: { external_id: string }[]; cursor: string; more: boolean }
    expect(first.events.map((event) => event.external_id)).toEqual([`p-tie-a@${tie}`])
    expect(first.more).toBe(true)
    if (first.events[0] === undefined) throw new Error("the first page must list one event")

    const second = (await handler.run({ source: "pages", cursor: first.cursor, limit: 1 }, methodCall("work"))) as { events: { external_id: string }[]; cursor: string; more: boolean }
    expect(second.events.map((event) => event.external_id)).toEqual([`p-tie-b@${tie}`])
    expect(second.more).toBe(false)
    if (second.events[0] === undefined) throw new Error("the second page must list one event")

    const third = (await handler.run({ source: "pages", cursor: second.cursor, limit: 1 }, methodCall("work"))) as { events: unknown[] }
    expect(third.events).toEqual([])
  })

  test("answers a malformed search result as a gap and still lists the valid event", async () => {
    const { handler } = eventsFor({ work: { ...WORKSPACES.work, malformed: true } })
    const page = (await handler.run({ source: "pages", since: "2026-11-15" }, methodCall("work"))) as {
      events: { external_id: string }[]
      gap?: { reason: string; since: string }
    }
    expect(page.events.map((event) => event.external_id)).toContain("p-work-1@2026-11-18T10:15:00.000Z")
    expect(page.gap?.reason).toBe("window-truncated")
  })

  test("redacts a token-shaped provider reason end to end", async () => {
    // A token-shaped value built at runtime, so the source carries no credential-shaped literal.
    const token = ["ghp", "test0123456789abcdef0123456789abcdef"].join("_")
    const { handler } = eventsFor({ work: { ...WORKSPACES.work, failure: `upstream failed with ${token}` } })
    try {
      await handler.run({ source: "pages", since: "2026-11-15" }, methodCall("work"))
      throw new Error("the read must fail")
    } catch (error) {
      const refusal = refusalOf(error)
      expect(refusal?.code).toBe("UNAVAILABLE")
      expect(refusal?.message ?? "").not.toContain(token)
      expect(refusal?.message ?? "").not.toContain("ghp_")
    }
  })

  test("answers a hole as one gap on the page that passes it, and lists the edits after it", async () => {
    const above = Date.parse("2026-01-10T12:00:00.000Z")
    const older: Edited = { id: "p-old", t: Date.parse("2026-01-09T12:00:00.000Z"), type: "page", title: "Old", url: null }
    const filled: Edited[] = Array.from({ length: 50 }, (_, index) => ({ id: `p-${index}`, t: above, type: "page", title: `Page ${index}`, url: null }))
    const read = {
      async search(request: SearchRequest): Promise<Searched> {
        const end = request.filters.last_edited_date_range?.end_date
        if (end === "2026-01-09") return { items: [older], count: 1 }
        if (end === "2026-01-10" || end === undefined) return { items: filled, count: 50 }
        return { items: [], count: 0 }
      },
    }
    const identity = { owner: { id: "notion:u-ana", label: "Ana Silva" } }
    const first = await listEvents(read, "work", identity, { since: Date.parse("2026-01-01"), limit: 100 }, Date.parse("2026-01-11T12:00:00Z"))
    expect(first.gap).toBeUndefined()
    expect(first.events.map((event) => event.external_id)).toEqual(["p-old@2026-01-09T12:00:00.000Z"])
    expect(first.more).toBe(true)

    const second = await listEvents(read, "work", identity, { cursor: first.cursor, limit: 100 }, Date.parse("2026-01-11T12:00:00Z"))
    expect(second.gap?.reason).toBe("window-truncated")
    expect(second.events).toHaveLength(50)
  })

  test("resumes past 30 search batches without dropping older pages or emitting a truncation gap", async () => {
    const startMs = Date.parse("2026-01-01T10:00:00.000Z")
    const dayMs = 24 * 3_600_000
    const allPages: Edited[] = []
    for (let day = 0; day < 40; day++) {
      for (let item = 0; item < 30; item++) {
        allPages.push({
          id: `p-d${String(day).padStart(2, "0")}-${String(item).padStart(2, "0")}`,
          t: startMs + day * dayMs + item * 60_000,
          type: "page",
          title: `Day ${day} item ${item}`,
          url: null,
        })
      }
    }
    const descending = [...allPages].sort((a, b) => b.t - a.t || (a.id > b.id ? -1 : 1))
    const read = {
      async search(request: SearchRequest): Promise<Searched> {
        if (request.filters.created_by_user_ids !== undefined) {
          const subset = descending.slice(-10)
          const range = request.filters.last_edited_date_range
          const filtered = subset.filter((item) => {
            const d = new Date(item.t).toISOString().slice(0, 10)
            return (range?.start_date === undefined || d >= range.start_date) && (range?.end_date === undefined || d <= range.end_date)
          })
          return { items: filtered.slice(0, 50), count: Math.min(filtered.length, 50) }
        }
        const range = request.filters.last_edited_date_range
        const filtered = descending.filter((item) => {
          const d = new Date(item.t).toISOString().slice(0, 10)
          return (range?.start_date === undefined || d >= range.start_date) && (range?.end_date === undefined || d <= range.end_date)
        })
        const slice = filtered.slice(0, 50)
        return { items: slice, count: slice.length }
      },
    }
    const identity = { owner: { id: "notion:u-ana", label: "Ana Silva" } }
    const now = Date.parse("2026-02-15T12:00:00.000Z")
    const collected: string[] = []
    let cursor: string | undefined
    let more = true
    let calls = 0
    let firstSawPause = false
    while (more && calls < 40) {
      calls += 1
      const page = await listEvents(
        read,
        "work",
        identity,
        cursor === undefined ? { since: Date.parse("2026-01-01T00:00:00.000Z"), limit: 500 } : { cursor, limit: 500 },
        now,
      )
      expect(page.gap).toBeUndefined()
      if (calls === 1) {
        firstSawPause = page.events.length === 0 && page.more === true
      }
      collected.push(...page.events.map((event) => String(event.ids?.page_id ?? "")))
      cursor = page.cursor
      more = page.more
    }
    expect(firstSawPause).toBe(true)
    expect(more).toBe(false)
    expect(collected).toHaveLength(allPages.length)
    expect(new Set(collected).size).toBe(allPages.length)
    expect(collected).toEqual(allPages.map((page) => page.id))
  })

  test("pauses instead of silently returning done when MAX_SEARCHES expires mid-day-probe", async () => {
    const dayMs = 24 * 3_600_000
    const allPages: Edited[] = []
    // 28 days (2026-01-03..30) x 49 afternoon edits starting at 12:00Z.
    const jan3 = Date.parse("2026-01-03T12:00:00.000Z")
    for (let day = 0; day < 28; day++) {
      for (let item = 0; item < 49; item++) {
        allPages.push({
          id: `d${day}-j${item}`,
          t: jan3 + day * dayMs + item * 60_000,
          type: "page",
          title: `D${day} ${item}`,
          url: null,
        })
      }
    }
    // Day 2026-01-02 holds 52 edits (> SEARCH_PAGE = 50), so missed-0 and missed-1 fall past the API's whole-day cap.
    for (let item = 0; item < 50; item++) {
      allPages.push({
        id: `missed-${item}`,
        t: Date.parse("2026-01-02T00:00:00.000Z") + item * 60_000,
        type: "page",
        title: `Missed ${item}`,
        url: null,
      })
    }
    allPages.push({ id: "anchor", t: Date.parse("2026-01-02T01:00:00.000Z"), type: "page", title: "Anchor", url: null })
    allPages.push({ id: "top-jan2", t: Date.parse("2026-01-02T12:00:00.000Z"), type: "page", title: "Top Jan 2", url: null })
    allPages.push({ id: "old-1", t: Date.parse("2026-01-01T00:01:00.000Z"), type: "page", title: "Old 1", url: null })

    const descending = [...allPages].sort((a, b) => b.t - a.t || (a.id > b.id ? -1 : 1))
    const read = {
      async search(request: SearchRequest): Promise<Searched> {
        const range = request.filters.last_edited_date_range
        const filtered = descending.filter((item) => {
          const d = new Date(item.t).toISOString().slice(0, 10)
          return (range?.start_date === undefined || d >= range.start_date) && (range?.end_date === undefined || d <= range.end_date)
        })
        const slice = filtered.slice(0, 50)
        return { items: slice, count: slice.length }
      },
    }
    const identity = { owner: { id: "notion:u-ana", label: "Ana Silva" } }
    const now = Date.parse("2026-02-01T12:00:00.000Z")
    const collected = new Set<string>()
    const gaps: { reason: string; since: string }[] = []
    let cursor: string | undefined
    let more = true
    let calls = 0
    let firstPaused = false
    while (more && calls < 40) {
      calls += 1
      const page = await listEvents(
        read,
        "work",
        identity,
        cursor === undefined ? { since: Date.parse("2026-01-01T00:00:00.000Z"), limit: 500 } : { cursor, limit: 500 },
        now,
      )
      if (calls === 1) firstPaused = page.events.length === 0 && page.more === true && page.gap === undefined
      if (page.gap !== undefined) gaps.push(page.gap)
      for (const event of page.events) collected.add(String(event.ids?.page_id ?? ""))
      cursor = page.cursor
      more = page.more
    }
    // Call 1 pauses cleanly at missed-2 rather than returning done() from the earlier UTC-12 date probe.
    expect(firstPaused).toBe(true)
    expect(more).toBe(false)
    // On resume, the genuine whole-day 50-item cap on 2026-01-02 is reported explicitly as a gap, never silently hidden.
    expect(gaps).toContainEqual({ reason: "window-truncated", since: "2026-01-01T00:01:00.000Z" })
    expect(collected.has("old-1")).toBe(true)
    expect(collected.has("missed-2")).toBe(true)
    expect(collected.has("anchor")).toBe(true)
    expect(collected.has("top-jan2")).toBe(true)
  })

  test("surfaces retryAfterSec capped at 86400 on RATE_LIMITED when no progress can be made", async () => {
    const read = {
      async search(): Promise<Searched> {
        throw { code: "RATE_LIMITED", retryAfterSec: 42 }
      },
    }
    const identity = { owner: { id: "notion:u-ana", label: "Ana Silva" } }
    await expect(listEvents(read, "work", identity, { since: Date.parse("2026-11-15"), limit: 100 }, NOW)).rejects.toSatisfy((error: unknown) => {
      const refusal = refusalOf(error)
      return refusal?.code === "RATE_LIMITED" && (error as { retryAfterSec?: number }).retryAfterSec === 42 && refusal.next.includes("42 seconds")
    })

    const hugeRead = {
      async search(): Promise<Searched> {
        throw { code: "RATE_LIMITED", retryAfterSec: 999_999 }
      },
    }
    await expect(listEvents(hugeRead, "work", identity, { since: Date.parse("2026-11-15"), limit: 100 }, NOW)).rejects.toSatisfy(
      (error: unknown) => (error as { retryAfterSec?: number }).retryAfterSec === 86_400,
    )
  })

  test("preserves backward progress when rate-limited mid-walk on a resumed segment", async () => {
    const startMs = Date.parse("2026-01-01T10:00:00.000Z")
    const dayMs = 24 * 3_600_000
    const allPages: Edited[] = []
    for (let day = 0; day < 6; day++) {
      for (let item = 0; item < 25; item++) {
        allPages.push({
          id: `p-res-${day}-${String(item).padStart(2, "0")}`,
          t: startMs + day * dayMs + item * 60_000,
          type: "page",
          title: `Res ${day} ${item}`,
          url: null,
        })
      }
    }
    const descending = [...allPages].sort((a, b) => b.t - a.t || (a.id > b.id ? -1 : 1))
    let mode: "cut-first" | "cut-resumed" | "ok" = "cut-first"
    let searches = 0
    const searchFrom = (request: SearchRequest): Searched => {
      const range = request.filters.last_edited_date_range
      const filtered = descending.filter((item) => {
        const d = new Date(item.t).toISOString().slice(0, 10)
        return (range?.start_date === undefined || d >= range.start_date) && (range?.end_date === undefined || d <= range.end_date)
      })
      const slice = filtered.slice(0, 50)
      return { items: slice, count: slice.length }
    }
    const read = {
      async search(request: SearchRequest): Promise<Searched> {
        searches += 1
        if (mode === "cut-first" && searches >= 2) throw { code: "RATE_LIMITED", retryAfterSec: 10 }
        if (mode === "cut-resumed" && searches >= 3) throw { code: "RATE_LIMITED", retryAfterSec: 10 }
        return searchFrom(request)
      },
    }
    const identity = { owner: { id: "notion:u-ana", label: "Ana Silva" } }
    const now = Date.parse("2026-01-12T12:00:00.000Z")

    // First call pauses at T1 (ceil is now defined).
    const first = await listEvents(read, "work", identity, { since: Date.parse("2026-01-01T00:00:00.000Z"), limit: 100 }, now)
    expect(first.events).toEqual([])
    expect(first.more).toBe(true)
    const firstCeil = (JSON.parse(Buffer.from(first.cursor, "base64url").toString("utf8")) as { h: number[] }).h[0]!

    // Resumed call makes backward progress to T2 < T1 in edited walk, then hits 429; created walk must not overwrite T2 with T1.
    mode = "cut-resumed"
    searches = 0
    const resumedCut = await listEvents(read, "work", identity, { cursor: first.cursor, limit: 100 }, now)
    expect(resumedCut.events).toEqual([])
    expect(resumedCut.more).toBe(true)
    const secondCeil = (JSON.parse(Buffer.from(resumedCut.cursor, "base64url").toString("utf8")) as { h: number[] }).h[0]!
    expect(secondCeil).toBeLessThan(firstCeil)

    // Once recovered, collect every page once, oldest first.
    mode = "ok"
    const collected: string[] = []
    let cursor = resumedCut.cursor
    let more = true
    let calls = 0
    while (more && calls < 10) {
      calls += 1
      const page = await listEvents(read, "work", identity, { cursor, limit: 100 }, now)
      expect(page.gap).toBeUndefined()
      collected.push(...page.events.map((event) => String(event.ids?.page_id ?? "")))
      cursor = page.cursor
      more = page.more
    }
    expect(more).toBe(false)
    expect(collected).toEqual(allPages.map((page) => page.id))
  })

  test("keeps progress on a mid-page 429 cut without re-emitting newer pages, and finishes cleanly once recovered", async () => {
    const startMs = Date.parse("2026-01-01T10:00:00.000Z")
    const dayMs = 24 * 3_600_000
    const allPages: Edited[] = []
    for (let day = 0; day < 4; day++) {
      for (let item = 0; item < 25; item++) {
        allPages.push({
          id: `p-rl-${day}-${String(item).padStart(2, "0")}`,
          t: startMs + day * dayMs + item * 60_000,
          type: "page",
          title: `RL ${day} ${item}`,
          url: null,
        })
      }
    }
    const descending = [...allPages].sort((a, b) => b.t - a.t || (a.id > b.id ? -1 : 1))
    let limited = true
    let failOnSearch = 2
    let searchCount = 0
    const read = {
      async search(request: SearchRequest): Promise<Searched> {
        searchCount += 1
        if (limited && searchCount >= failOnSearch) {
          throw { code: "RATE_LIMITED", retryAfterSec: 17 }
        }
        const range = request.filters.last_edited_date_range
        const filtered = descending.filter((item) => {
          const d = new Date(item.t).toISOString().slice(0, 10)
          return (range?.start_date === undefined || d >= range.start_date) && (range?.end_date === undefined || d <= range.end_date)
        })
        const slice = filtered.slice(0, 50)
        return { items: slice, count: slice.length }
      },
    }
    const identity = { owner: { id: "notion:u-ana", label: "Ana Silva" } }
    const now = Date.parse("2026-01-10T12:00:00.000Z")

    const cutPage = await listEvents(read, "work", identity, { since: Date.parse("2026-01-01T00:00:00.000Z"), limit: 100 }, now)
    expect(cutPage.events).toEqual([])
    expect(cutPage.more).toBe(true)

    // Still rate-limited on immediate retry: fails immediately with retryAfterSec and zero duplicates.
    searchCount = 0
    failOnSearch = 1
    await expect(listEvents(read, "work", identity, { cursor: cutPage.cursor, limit: 100 }, now)).rejects.toSatisfy((error: unknown) => {
      const refusal = refusalOf(error)
      return refusal?.code === "RATE_LIMITED" && (error as { retryAfterSec?: number }).retryAfterSec === 17
    })

    // Once Notion recovers, resume from the saved cursor and collect every page once, oldest first.
    limited = false
    const collected: string[] = []
    let cursor = cutPage.cursor
    let more = true
    let calls = 0
    while (more && calls < 10) {
      calls += 1
      const page = await listEvents(read, "work", identity, { cursor, limit: 100 }, now)
      expect(page.gap).toBeUndefined()
      collected.push(...page.events.map((event) => String(event.ids?.page_id ?? "")))
      cursor = page.cursor
      more = page.more
    }
    expect(more).toBe(false)
    expect(collected).toHaveLength(allPages.length)
    expect(new Set(collected).size).toBe(allPages.length)
    expect(collected).toEqual(allPages.map((page) => page.id))
  })
})

describe("cursor identity instance binding", () => {
  test("refuses an old cursor after an owner swap before any search call", async () => {
    const mutable = {
      ...WORKSPACES.work,
      user: { ...WORKSPACES.work.user },
    } as { id: string; user: { id: string; name?: string; email?: string; type?: "person" | "bot" } } & typeof WORKSPACES.work
    const fake = createFakeTools({ workspaces: { work: mutable, personal: WORKSPACES.personal } })
    const provider = createProvider({ tool: fake.tool, mcp: fake.mcp, owned: () => true })
    const cache = identities()
    const handler = eventsHandler(provider, cache, () => NOW)
    const first = (await handler.run({ source: "pages", since: "2026-11-15" }, methodCall("work"))) as { cursor: string }
    const before = fake.calls.length
    cache.clear("work")
    mutable.id = "ws-replaced"
    mutable.user.id = "u-replaced"
    await expect(handler.run({ source: "pages", cursor: first.cursor }, methodCall("work"))).rejects.toSatisfy(
      (error: unknown) => codeOf(error) === "CURSOR_INVALID",
    )
    expect(fake.calls.slice(before).map((call) => call.tool)).toEqual(["notion-get-self"])

    const replacement = (await handler.run({ source: "pages", since: "2026-11-15" }, methodCall("work"))) as { cursor: string }
    const afterReplacement = fake.calls.length
    cache.set("work", { owner: { id: "notion:u-someone-else", label: "Someone Else" }, workspace: { id: "ws-replaced", label: "Other" } })
    await expect(handler.run({ source: "pages", cursor: replacement.cursor }, methodCall("work"))).rejects.toSatisfy(
      (error: unknown) => codeOf(error) === "CURSOR_INVALID",
    )
    expect(fake.calls.slice(afterReplacement)).toEqual([])
  })

  test("clear retires a pending identity read, rejects its stale resolution and never stores its late identity", async () => {
    let releaseFirst: ((identity: { owner: { id: string; label: string } }) => void) | undefined
    const firstRead = new Promise<{ owner: { id: string; label: string } }>((resolve) => {
      releaseFirst = resolve
    })
    let reads = 0
    const cache = identities()
    const pending = cache.resolve("work", () => {
      reads += 1
      return firstRead
    })
    cache.clear("work")
    await expect(pending).rejects.toSatisfy((error: unknown) => codeOf(error) === "UNAVAILABLE")
    const replacement = { owner: { id: "notion:u-new", label: "New owner" } }
    expect(
      await cache.resolve("work", async () => {
        reads += 1
        return replacement
      }),
    ).toBe(replacement)
    const revision = cache.revision("work")
    releaseFirst?.({ owner: { id: "notion:u-old", label: "Old owner" } })
    await Promise.resolve()
    await Promise.resolve()
    expect(cache.get("work")).toBe(replacement)
    expect(cache.revision("work")).toBe(revision)
    expect(await cache.resolve("work", async () => ({ owner: { id: "notion:u-late", label: "Late" } }))).toBe(replacement)
    expect(reads).toBe(2)
  })

  test("binds a cursor to the exact issuer and subject, not only the alias or owner id", async () => {
    let searches = 0
    const read = {
      async search(): Promise<Searched> {
        searches += 1
        return { items: [], count: 0 }
      },
    }
    const one = { owner: { id: "notion:U-ABC", label: "Case" }, workspace: { id: "WS-Case", label: "Case workspace" } }
    const first = await listEvents(read, "work", one, { since: Date.parse("2026-11-15"), limit: 100 }, NOW)
    expect(first.events).toEqual([])
    const searchesBefore = searches
    for (const changed of [
      { owner: { id: "notion:U-ABC", label: "Case" }, workspace: { id: "WS-Other", label: "Other workspace" } },
      { owner: { id: "notion:u-abc", label: "Case" }, workspace: { id: "WS-Case", label: "Case workspace" } },
      { owner: { id: "notion:U-OTHER", label: "Other" }, workspace: { id: "WS-Case", label: "Case workspace" } },
    ]) {
      await expect(listEvents(read, "work", changed, { cursor: first.cursor, limit: 100 }, NOW)).rejects.toSatisfy(
        (error: unknown) => codeOf(error) === "CURSOR_INVALID",
      )
    }
    expect(searches).toBe(searchesBefore)
    const again = await listEvents(read, "work", one, { cursor: first.cursor, limit: 100 }, NOW)
    expect(again.events).toEqual([])
  })

  test("omits in-memory rev so cursors survive restarts across differing transition counts, and still decodes prior rev cursors", async () => {
    const fakeA = createFakeTools({ workspaces: WORKSPACES })
    const providerA = createProvider({ tool: fakeA.tool, mcp: fakeA.mcp, owned: () => true })
    const cacheA = identities()
    for (let index = 0; index < 5; index += 1) cacheA.clear("work")
    expect(cacheA.revision("work")).toBe(5)
    const handlerA = eventsHandler(providerA, cacheA, () => NOW)
    const fromA = (await handlerA.run({ source: "pages", since: "2026-11-15" }, methodCall("work"))) as { cursor: string; events: unknown[] }
    expect(fromA.events.length).toBeGreaterThan(0)
    const envelopeA = JSON.parse(Buffer.from(fromA.cursor, "base64url").toString("utf8")) as Record<string, unknown>
    expect(envelopeA).not.toHaveProperty("rev")
    expect(envelopeA["iss"]).toBe("notion-workspace:ws-work")
    expect(envelopeA["sub"]).toBe("notion:u-ana")

    // Fresh Identities instance with 0 transitions accepts the cursor cleanly.
    const fakeB = createFakeTools({ workspaces: WORKSPACES })
    const providerB = createProvider({ tool: fakeB.tool, mcp: fakeB.mcp, owned: () => true })
    const cacheB = identities()
    expect(cacheB.revision("work")).toBe(0)
    const handlerB = eventsHandler(providerB, cacheB, () => NOW)
    const resumed = (await handlerB.run({ source: "pages", cursor: fromA.cursor }, methodCall("work"))) as { events: unknown[]; more: boolean; cursor: string }
    expect(resumed.events).toEqual([])
    expect(resumed.more).toBe(false)

    // Previously persisted cursor containing `"rev": 5` still resumes for the same issuer, subject and account.
    const legacyCursor = encodeBoundCursor(
      {
        plugin: "notion",
        source: SOURCE,
        account: "work",
        scope: { accountInstance: [JSON.stringify(["notion-workspace:ws-work", "notion:u-ana", "work", 5])] },
      },
      { a: "work", t: NOW - 3_600_000, i: "~", rev: 5, iss: "notion-workspace:ws-work", sub: "notion:u-ana" },
    )
    const fromLegacy = (await handlerB.run({ source: "pages", cursor: legacyCursor }, methodCall("work"))) as { cursor: string; events: unknown[] }
    expect(fromLegacy.events).toEqual([])
    const nextEnvelope = JSON.parse(Buffer.from(fromLegacy.cursor, "base64url").toString("utf8")) as Record<string, unknown>
    expect(nextEnvelope).not.toHaveProperty("rev")

    // A different issuer, subject or account is still rejected even when `rev` is present.
    await expect(handlerB.run({ source: "pages", cursor: legacyCursor }, methodCall("personal"))).rejects.toSatisfy(
      (error: unknown) => codeOf(error) === "CURSOR_INVALID",
    )
    const swappedFake = createFakeTools({
      workspaces: {
        work: { ...WORKSPACES.work, id: "ws-other", user: { ...WORKSPACES.work.user, id: "u-other" } },
        personal: WORKSPACES.personal,
      },
    })
    const swappedProvider = createProvider({ tool: swappedFake.tool, mcp: swappedFake.mcp, owned: () => true })
    const swappedHandler = eventsHandler(swappedProvider, identities(), () => NOW)
    await expect(swappedHandler.run({ source: "pages", cursor: legacyCursor }, methodCall("work"))).rejects.toSatisfy(
      (error: unknown) => codeOf(error) === "CURSOR_INVALID",
    )
    expect(swappedFake.calls.map((call) => call.tool)).toEqual(["notion-get-self"])
  })
})
