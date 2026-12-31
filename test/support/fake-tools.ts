import type { ProviderOptions } from "../../src/provider/notion.ts"

interface FakePage {
  readonly id: string
  readonly type: "page" | "database"
  readonly title: string
  readonly edited_at: string
  readonly edited_by: string
  readonly created_by: string
  readonly url?: string
}

/** One event on a fake calendar, as Notion Calendar's read lists it. */
export interface FakeEvent {
  readonly accountId: string
  readonly calendarId: string
  readonly eventId: string
  readonly summary: string
  /** An ISO date-time with a zone, or a date alone for a whole-day event. */
  readonly start: string
  readonly end?: string
  readonly location?: string
  readonly joinUrl?: string
  readonly url?: string
  readonly attendees?: readonly { readonly email: string; readonly displayName?: string; readonly isOptional?: boolean }[]
}

/** One calendar a fake account can list, with the default marker the preview resolves. */
interface FakeCalendar {
  readonly accountId: string
  readonly calendarId: string
  readonly summary?: string
  readonly primary?: boolean
}

/** One comment on a fake page, as `notion-get-comments` answers it. */
export interface FakeComment {
  readonly id: string
  readonly discussionId?: string
  readonly author?: string
  readonly text: string
  readonly created?: string
  readonly resolved?: boolean
  readonly url?: string
}

/** One workspace member or bot, as `notion-get-users` answers it. */
export interface FakeUser {
  readonly id: string
  readonly name?: string
  readonly email?: string
  readonly type?: "person" | "bot"
}

/** One row of a fake data source, as `notion-query-data-sources` answers a rows read. A row may omit its id, as a real answer can. */
interface FakeRow {
  readonly id?: string
  readonly url?: string
  readonly properties: Readonly<Record<string, unknown>>
}

export interface FakeWorkspace {
  readonly id: string
  readonly name?: string
  readonly user: { readonly id: string; readonly name?: string; readonly email?: string; readonly type?: "person" | "bot" }
  readonly plan?: "business" | "free"
  readonly pages: readonly FakePage[]
  readonly status?: "connected" | "needs_auth" | "needs_client_registration" | "pending" | "failed" | "disabled"
  /** A message for `notion-search`; the fake answers it as Notion's own failure. */
  readonly failure?: string
  /** Add one result that cannot be placed in time, to prove the page's gap. */
  readonly malformed?: boolean
  /** The events a calendar read answers, its calendars list and the rows a data source read answers. */
  readonly events?: readonly FakeEvent[]
  /** Override the calendar list-events answer, or make that read fail like Notion's own error. */
  readonly eventsAnswer?: unknown
  readonly eventsFailure?: string
  /** Override the calendar list-calendars answer, or make that read fail like Notion's own error. */
  readonly calendarsAnswer?: unknown
  readonly calendarsFailure?: string
  readonly calendars?: readonly FakeCalendar[]
  readonly rows?: Readonly<Record<string, readonly FakeRow[]>>
  /** The comments each page holds and the workspace's members and bots. */
  readonly comments?: Readonly<Record<string, readonly FakeComment[]>>
  readonly users?: readonly FakeUser[]
  /** The tools a write answers as Notion's own failure; a tool named here refuses. */
  readonly writeFailure?: Readonly<Record<string, string>>
}

interface FakeOptions {
  readonly workspaces: Readonly<Record<string, FakeWorkspace>>
}

interface ToolCall {
  readonly alias: string
  readonly tool: string
  readonly input: unknown
}

export interface FakeTransition {
  readonly alias: string
  readonly tool: string
  readonly target: string
  readonly before: unknown
  readonly after: unknown
}

export interface FakeTools {
  readonly tool: ProviderOptions["tool"]
  readonly mcp: ProviderOptions["mcp"]
  readonly calls: ToolCall[]
  readonly transitions: FakeTransition[]
  readonly state: Record<string, unknown>
}

const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)

/** The server name of one alias, exactly as `accounts.accountName` derives it. */
const serverOf = (alias: string) => (alias === "default" ? "notion" : `notion-${alias}`)

/** A whole UTC day of a timestamp, as the fake search's date filter compares it. */
const dayOf = (timestamp: string) => timestamp.slice(0, 10)

/** The writes a fake workspace accepts, each answering an object of Notion's own shape. */
const WRITES: readonly string[] = [
  "notion-create-comment",
  "notion-create-pages",
  "notion-update-page",
  "notion-delete-pages",
  "notion-move-pages",
  "notion-duplicate-page",
  "notion-restore-pages",
  "notion-create-database",
  "notion-update-data-source",
  "notion-create-view",
  "notion-create-meeting-note",
  "notion-calendar-create-events",
  "notion-calendar-update-events",
  "notion-calendar-cancel-events",
]

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/

/** One period end as Notion writes it: a date alone is a whole-day event, anything else a date-time. */
const endpointOf = (at: string) => (DATE_ONLY.test(at) ? { date: at } : { dateTime: at })

/** The event an update names, nested under `event` as the vendor takes it. */
const fixEvent = (update: unknown): Record<string, unknown> | undefined => (record(update) && record(update["event"]) ? update["event"] : undefined)

/** Refuse a calendar write whose shape is not the vendor's, so a test proves the plugin sends what Notion takes. */
function calendarShape(tool: string, input: Record<string, unknown>): void {
  const updates = tool === "notion-calendar-update-events" ? input["updates"] : tool === "notion-calendar-cancel-events" ? input["events"] : undefined
  if (updates !== undefined) {
    if (!Array.isArray(updates) || updates.length === 0) throw new Error(`${tool} needs a non-empty list`)
    for (const entry of updates) {
      const event = tool === "notion-calendar-update-events" ? fixEvent(entry) : entry
      if (!record(event) || !record(event["calendar"]) || typeof event["eventId"] !== "string") throw new Error(`${tool} needs each event nested under event with its calendar and eventId`)
    }
  }
  if (tool === "notion-calendar-update-events" && Array.isArray(updates)) {
    for (const entry of updates) {
      if (!record(entry) || (entry["updateType"] !== "UPDATE" && entry["updateType"] !== "RSVP")) throw new Error("updateType must be UPDATE or RSVP")
      const period = record(entry["update"]) && record(entry["update"]["period"]) ? entry["update"]["period"] : undefined
      if (period !== undefined && period["type"] !== "DATE_TIME") throw new Error("a period needs type DATE_TIME")
    }
  }
  const events = tool === "notion-calendar-create-events" ? input["events"] : undefined
  if (Array.isArray(events)) {
    for (const event of events) {
      const period = record(event) && record(event["period"]) ? event["period"] : undefined
      if (period === undefined || period["type"] !== "DATE_TIME") throw new Error("a period needs type DATE_TIME")
    }
  }
}

/** Notion's answer to one write, from the input it was given: invented ids, and no content echoed back. */
function writeAnswer(tool: string, input: Record<string, unknown>): unknown {
  if (tool === "notion-create-comment") return { object: "comment", id: "comment-1", page_id: input["page_id"], markdown: input["markdown"] }
  if (tool === "notion-create-pages") {
    const pages = Array.isArray(input["pages"]) ? input["pages"] : []
    return { pages: pages.map((_page, index) => ({ id: `page-new-${index + 1}`, url: `https://app.notion.com/p/page-new-${index + 1}`, properties: {} })) }
  }
  if (tool === "notion-update-page") return { page_id: input["page_id"] }
  if (tool === "notion-delete-pages") {
    const ids = Array.isArray(input["page_ids"]) ? input["page_ids"] : []
    return { object: "list", trashed: ids.map((id) => ({ id, in_trash: true })) }
  }
  if (tool === "notion-move-pages") {
    const ids = Array.isArray(input["page_or_database_ids"]) ? input["page_or_database_ids"] : []
    return { object: "list", moved: ids.map((id) => ({ id, page_id: id })) }
  }
  if (tool === "notion-duplicate-page") {
    const id = typeof input["page_id"] === "string" ? input["page_id"] : "page"
    return { object: "page", id: `copy-${id}`, page_id: `copy-${id}`, url: `https://app.notion.com/p/copy-${id}` }
  }
  if (tool === "notion-restore-pages") {
    const ids = Array.isArray(input["page_ids"]) ? input["page_ids"] : []
    return { object: "list", restored: ids.map((id) => ({ id, page_id: id, in_trash: false })) }
  }
  if (tool === "notion-create-database") {
    return { object: "database", id: "database-new-1", url: "https://app.notion.com/p/database-new-1", title: input["title"] }
  }
  if (tool === "notion-update-data-source") {
    return { object: "data_source", id: input["data_source_id"], data_source_id: input["data_source_id"], title: input["title"] }
  }
  if (tool === "notion-create-view") {
    return { object: "view", id: "view-new-1", view_id: "view-new-1", name: input["name"], type: input["type"] }
  }
  if (tool === "notion-create-meeting-note") return { object: "page", id: "meeting-note-1", title: input["title"], url: "https://app.notion.com/p/meeting-note-1" }
  if (tool === "notion-calendar-create-events") {
    const events = Array.isArray(input["events"]) ? input["events"] : []
    return { events: events.map((_event, index) => ({ eventId: `event-new-${index + 1}`, status: "confirmed" })) }
  }
  if (tool === "notion-calendar-update-events") {
    const updates = Array.isArray(input["updates"]) ? input["updates"] : []
    return { updates: updates.map((update, index) => ({ eventId: fixEvent(update)?.eventId ?? `event-new-${index + 1}`, status: "updated" })) }
  }
  const events = Array.isArray(input["events"]) ? input["events"] : []
  return { events: events.map((event, index) => ({ eventId: (record(event) && typeof event["eventId"] === "string" ? event["eventId"] : `event-new-${index + 1}`), status: "cancelled" })) }
}

/** Record one independent provider state transition for a write tool, before and after its state change. */
function applyTransition(
  alias: string,
  tool: string,
  input: Record<string, unknown>,
  state: Record<string, unknown>,
  transitions: FakeTransition[],
): void {
  const text = (value: unknown): string | undefined => (typeof value === "string" && value.trim() !== "" ? value.trim() : undefined)
  const list = (value: unknown): string[] => (Array.isArray(value) ? value.flatMap((entry) => (typeof entry === "string" ? [entry] : [])) : [])
  const pageState = (id: string, title = "", parent: string | null = null, inTrash = false): Record<string, unknown> => ({
    id,
    title,
    parent,
    in_trash: inTrash,
    type: "page",
  })
  const eventState = (summary: string, start: string | null = null, end: string | null = null, status = "active"): Record<string, unknown> => ({
    summary,
    start,
    end,
    status,
  })
  const change = (target: string, key: string, fallback: unknown, update: (before: unknown) => unknown): void => {
    const current = state[key] === undefined ? structuredClone(fallback) : structuredClone(state[key])
    const before = structuredClone(current)
    const after = update(structuredClone(current))
    state[key] = after
    transitions.push({ alias, tool, target, before: structuredClone(before), after: structuredClone(after) })
  }
  if (tool === "notion-create-comment") {
    const pageId = text(input["page_id"]) ?? ""
    const key = `${alias}:comments:${pageId}`
    change(`page:${pageId}`, key, 0, (before) => (typeof before === "number" ? before + 1 : 1))
    return
  }
  if (tool === "notion-create-pages") {
    const parent = record(input["parent"]) ? input["parent"] : undefined
    const parentId = parent !== undefined ? (text(parent["page_id"]) ?? text(parent["database_id"]) ?? text(parent["data_source_id"]) ?? "workspace") : "workspace"
    const key = `${alias}:children:${parentId}`
    const pages = Array.isArray(input["pages"]) ? input["pages"] : []
    change(`page:${parentId}`, key, [], (before) => [
      ...(Array.isArray(before) ? before : []),
      ...pages.map((_page, index) => ({ id: `page-new-${index + 1}`, parent: parentId })),
    ])
    return
  }
  if (tool === "notion-update-page") {
    const pageId = text(input["page_id"]) ?? ""
    const key = `${alias}:page:${pageId}`
    change(`page:${pageId}`, key, pageState(pageId), (before) => {
      const held: Record<string, unknown> = record(before) ? { ...before } : pageState(pageId)
      const properties = record(input["properties"]) ? input["properties"] : undefined
      const title = properties !== undefined ? text(properties["title"]) : undefined
      if (title !== undefined) held["title"] = title
      if (text(input["content"]) !== undefined || text(input["new_str"]) !== undefined) held["content_revision"] = Number(held["content_revision"] ?? 0) + 1
      return held
    })
    return
  }
  if (tool === "notion-delete-pages") {
    for (const id of list(input["page_ids"])) {
      const key = `${alias}:page:${id}`
      change(`page:${id}`, key, pageState(id), (before) => {
        const held: Record<string, unknown> = record(before) ? { ...before } : pageState(id)
        held["in_trash"] = true
        return held
      })
    }
    return
  }
  if (tool === "notion-move-pages") {
    const parent = record(input["new_parent"]) ? input["new_parent"] : undefined
    const parentId = parent !== undefined ? (text(parent["page_id"]) ?? text(parent["database_id"]) ?? text(parent["data_source_id"]) ?? null) : null
    for (const id of list(input["page_or_database_ids"])) {
      const key = `${alias}:page:${id}`
      change(`page:${id}`, key, pageState(id), (before) => {
        const held: Record<string, unknown> = record(before) ? { ...before } : pageState(id)
        held["parent"] = parentId
        return held
      })
    }
    return
  }
  if (tool === "notion-duplicate-page") {
    const pageId = text(input["page_id"]) ?? ""
    const key = `${alias}:copies:${pageId}`
    change(`page:${pageId}`, key, [], (before) => [...(Array.isArray(before) ? before : []), `copy-${pageId}`])
    return
  }
  if (tool === "notion-restore-pages") {
    for (const id of list(input["page_ids"])) {
      const key = `${alias}:page:${id}`
      change(`page:${id}`, key, pageState(id), (before) => {
        const held: Record<string, unknown> = record(before) ? { ...before } : pageState(id)
        held["in_trash"] = false
        return held
      })
    }
    return
  }
  if (tool === "notion-create-meeting-note") {
    const key = `${alias}:meeting-notes`
    change("workspace", key, [], (before) => [
      ...(Array.isArray(before) ? before : []),
      { id: "meeting-note-1", title: text(input["title"]) ?? "" },
    ])
    return
  }
  if (tool === "notion-create-database") {
    const parent = record(input["parent"]) ? input["parent"] : undefined
    const parentId = parent !== undefined ? (text(parent["page_id"]) ?? "workspace") : "workspace"
    const key = `${alias}:databases:${parentId}`
    change(`page:${parentId}`, key, [], (before) => [...(Array.isArray(before) ? before : []), "database-new-1"])
    return
  }
  if (tool === "notion-update-data-source") {
    const source = text(input["data_source_id"]) ?? ""
    const key = `${alias}:data-source:${source}`
    change(`data-source:${source}`, key, { title: "Existing tracker" }, (before) => {
      const held = record(before) ? { ...before } : { title: "Existing tracker" }
      const title = text(input["title"])
      if (title !== undefined) held["title"] = title
      return held
    })
    return
  }
  if (tool === "notion-create-view") {
    const source = text(input["data_source_id"]) ?? ""
    const key = `${alias}:views:${source}`
    change(`data-source:${source}`, key, [], (before) => [
      ...(Array.isArray(before) ? before : []),
      { id: "view-new-1", name: text(input["name"]) ?? "", type: text(input["type"]) ?? "" },
    ])
    return
  }
  if (tool === "notion-calendar-create-events") {
    const events = Array.isArray(input["events"]) ? input["events"] : []
    for (const [index, entry] of events.entries()) {
      if (!record(entry)) continue
      const calendar = record(entry["calendar"]) ? entry["calendar"] : undefined
      const accountId = calendar !== undefined ? (text(calendar["accountId"]) ?? "") : ""
      const calendarId = calendar !== undefined ? (text(calendar["calendarId"]) ?? "") : ""
      const key = `${alias}:calendar:${accountId}/${calendarId}:events`
      change(`calendar:${accountId}/${calendarId}`, key, [], (before) => [...(Array.isArray(before) ? before : []), `event-new-${index + 1}`])
    }
    return
  }
  if (tool === "notion-calendar-update-events") {
    const updates = Array.isArray(input["updates"]) ? input["updates"] : []
    for (const entry of updates) {
      if (!record(entry) || !record(entry["event"])) continue
      const event = entry["event"]
      const calendar = record(event["calendar"]) ? event["calendar"] : undefined
      const accountId = calendar !== undefined ? (text(calendar["accountId"]) ?? "") : ""
      const calendarId = calendar !== undefined ? (text(calendar["calendarId"]) ?? "") : ""
      const eventId = text(event["eventId"]) ?? ""
      const key = `${alias}:event:${accountId}/${calendarId}/${eventId}`
      change(`event:${accountId}/${calendarId}/${eventId}`, key, eventState(text(event["eventSummary"]) ?? ""), (before) => {
        const held: Record<string, unknown> = record(before) ? { ...before } : eventState("")
        const update = record(entry["update"]) ? entry["update"] : undefined
        const period = update !== undefined && record(update["period"]) ? update["period"] : undefined
        const start = period !== undefined && record(period["start"]) ? text(period["start"]["dateTime"] ?? period["start"]["date"]) : undefined
        const end = period !== undefined && record(period["end"]) ? text(period["end"]["dateTime"] ?? period["end"]["date"]) : undefined
        if (start !== undefined) held["start"] = start
        if (end !== undefined) held["end"] = end
        return held
      })
    }
    return
  }
  if (tool === "notion-calendar-cancel-events") {
    const events = Array.isArray(input["events"]) ? input["events"] : []
    for (const entry of events) {
      if (!record(entry)) continue
      const calendar = record(entry["calendar"]) ? entry["calendar"] : undefined
      const accountId = calendar !== undefined ? (text(calendar["accountId"]) ?? "") : ""
      const calendarId = calendar !== undefined ? (text(calendar["calendarId"]) ?? "") : ""
      const eventId = text(entry["eventId"]) ?? ""
      const key = `${alias}:event:${accountId}/${calendarId}/${eventId}`
      change(`event:${accountId}/${calendarId}/${eventId}`, key, eventState(text(entry["eventSummary"]) ?? ""), (before) => {
        const held: Record<string, unknown> = record(before) ? { ...before } : eventState("")
        held["status"] = "cancelled"
        return held
      })
    }
  }
}

/**
 * A fake of OpenCode's MCP boundary: one tool entry per alias's server, with `notion-get-self` and `notion-search`
 * answering the invented workspace deterministically, beside the calendar, data source and write tools the plugin's
 * own methods call. The provider under test is the real one.
 */
export function createFakeTools(options: FakeOptions): FakeTools {
  const calls: ToolCall[] = []
  const transitions: FakeTransition[] = []
  const state: Record<string, unknown> = {}
  const entries: { id: string; name: string; execute: (input: unknown) => Promise<unknown> }[] = []

  for (const [alias, workspace] of Object.entries(options.workspaces)) {
    const server = serverOf(alias)
    const status = workspace.status ?? "connected"
    for (const page of workspace.pages) {
      state[`${alias}:page:${page.id}`] = { id: page.id, title: page.title, parent: null, in_trash: false, type: page.type }
    }
    for (const [pageId, comments] of Object.entries(workspace.comments ?? {})) {
      state[`${alias}:comments:${pageId}`] = comments.length
    }
    for (const source of Object.keys(workspace.rows ?? {})) {
      state[`${alias}:data-source:${source}`] = { title: "Existing tracker" }
      state[`${alias}:views:${source}`] = []
    }
    const calendarEvents = new Map<string, string[]>()
    for (const event of workspace.events ?? []) {
      const key = `${event.accountId}/${event.calendarId}`
      calendarEvents.set(key, [...(calendarEvents.get(key) ?? []), event.eventId])
      state[`${alias}:event:${key}/${event.eventId}`] = {
        summary: event.summary,
        start: event.start,
        end: event.end ?? null,
        status: "active",
      }
    }
    for (const [key, ids] of calendarEvents) state[`${alias}:calendar:${key}:events`] = ids
    if (status !== "connected") continue
    const fail = (tool: string, message?: string) => {
      const error = new Error(message ?? workspace.failure ?? `${tool} failed`) as Error & { _tag: string }
      error._tag = "Tool.Error"
      return error
    }
    entries.push({
      id: `${server}_notion-get-self`,
      name: "notion-get-self",
      execute: async (input) => {
        calls.push({ alias, tool: "notion-get-self", input })
        return {
          output: {
            object: "user",
            workspace: { id: workspace.id, ...(workspace.name === undefined ? {} : { name: workspace.name }) },
            user: {
              object: "user",
              id: workspace.user.id,
              type: workspace.user.type ?? "person",
              ...(workspace.user.name === undefined ? {} : { name: workspace.user.name }),
              ...(workspace.user.email === undefined ? {} : { email: workspace.user.email }),
            },
          },
        }
      },
    })
    entries.push({
      id: `${server}_notion-search`,
      name: "notion-search",
      execute: async (input) => {
        calls.push({ alias, tool: "notion-search", input })
        if (workspace.failure !== undefined) throw fail("notion-search")
        if (!record(input) || !record(input["filters"])) return { output: { type: "workspace_search", results: [] } }
        const filters = input["filters"]
        const range = record(filters["last_edited_date_range"]) ? filters["last_edited_date_range"] : {}
        const start = typeof range["start_date"] === "string" ? range["start_date"] : ""
        const end = typeof range["end_date"] === "string" ? range["end_date"] : undefined
        const edited = Array.isArray(filters["edited_by_user_ids"]) && filters["edited_by_user_ids"].includes("me")
        const created = Array.isArray(filters["created_by_user_ids"]) && filters["created_by_user_ids"].includes("me")
        // A listing read sends no author filter and asks for every kind; it gets the whole workspace.
        const unfiltered = !edited && !created
        const author = edited ? "edited_by" : created ? "created_by" : undefined
        const listed: Record<string, unknown>[] = workspace.pages
          .filter((page) => (unfiltered ? true : author === undefined ? false : page[author] === workspace.user.id))
          .filter((page) => dayOf(page.edited_at) >= start && (end === undefined || dayOf(page.edited_at) <= end))
          .sort((left, right) => right.edited_at.localeCompare(left.edited_at))
          .slice(0, 50)
          .map((page) => ({
            object: page.type,
            id: page.id,
            type: page.type,
            title: page.title,
            url: page.url ?? null,
            timestamp: page.edited_at,
          }))
        if (workspace.malformed === true) listed.push({ object: "page", id: "not-a-page-id", timestamp: "not-a-time" })
        if (workspace.plan === "free" && !unfiltered) {
          return { output: { type: "workspace_search", notices: ["The sort option was omitted on this plan."], results: listed } }
        }
        return { output: { type: "workspace_search", results: listed } }
      },
    })
    entries.push({
      id: `${server}_notion-calendar-list-calendars`,
      name: "notion-calendar-list-calendars",
      execute: async (input) => {
        calls.push({ alias, tool: "notion-calendar-list-calendars", input })
        if (workspace.calendarsFailure !== undefined) throw fail("notion-calendar-list-calendars", workspace.calendarsFailure)
        if (workspace.calendarsAnswer !== undefined) return { output: workspace.calendarsAnswer }
        return { output: { calendars: (workspace.calendars ?? []).map((calendar) => ({ ...calendar })) } }
      },
    })
    entries.push({
      id: `${server}_notion-calendar-list-events`,
      name: "notion-calendar-list-events",
      execute: async (input) => {
        calls.push({ alias, tool: "notion-calendar-list-events", input })
        if (workspace.eventsFailure !== undefined) throw fail("notion-calendar-list-events", workspace.eventsFailure)
        if (workspace.eventsAnswer !== undefined) return { output: workspace.eventsAnswer }
        const range = record(input) ? input : {}
        const from = typeof range["timeMin"] === "string" ? Date.parse(range["timeMin"]) : Number.NEGATIVE_INFINITY
        const to = typeof range["timeMax"] === "string" ? Date.parse(range["timeMax"]) : Number.POSITIVE_INFINITY
        const events = (workspace.events ?? [])
          .filter((event) => {
            const at = Date.parse(event.start)
            return Number.isNaN(at) || (at >= from && at <= to)
          })
          .map((event) => ({
            calendar: { accountId: event.accountId, calendarId: event.calendarId },
            eventId: event.eventId,
            summary: event.summary,
            // A date alone is a whole-day event, which Notion writes as `date`; a date-time is written as `dateTime`.
            period: { start: endpointOf(event.start), end: event.end === undefined ? undefined : endpointOf(event.end) },
            ...(event.location === undefined ? {} : { location: event.location }),
            ...(event.joinUrl === undefined ? {} : { conferenceUrl: event.joinUrl }),
            ...(event.url === undefined ? {} : { htmlLink: event.url }),
            attendees: (event.attendees ?? []).map((attendee) => ({ ...attendee })),
          }))
        return { output: { events } }
      },
    })
    entries.push({
      id: `${server}_notion-query-data-sources`,
      name: "notion-query-data-sources",
      execute: async (input) => {
        calls.push({ alias, tool: "notion-query-data-sources", input })
        const data = record(input) && record(input["data"]) ? input["data"] : {}
        const source = typeof data["data_source_url"] === "string" ? data["data_source_url"] : undefined
        const rows = source === undefined ? [] : (workspace.rows?.[source] ?? [])
        const limit = typeof data["limit"] === "number" ? data["limit"] : 50
        return { output: { rows: rows.slice(0, limit).map((row) => ({ ...(row.id === undefined ? {} : { id: row.id }), url: row.url ?? `https://app.notion.com/p/${row.id ?? "unnamed"}`, properties: row.properties })) } }
      },
    })
    entries.push({
      id: `${server}_notion-get-comments`,
      name: "notion-get-comments",
      execute: async (input) => {
        calls.push({ alias, tool: "notion-get-comments", input })
        const pageId = record(input) && typeof input["page_id"] === "string" ? input["page_id"] : ""
        const includeResolved = record(input) && input["include_resolved"] === true
        const comments = (workspace.comments?.[pageId] ?? []).filter((comment) => includeResolved || comment.resolved !== true)
        return {
          output: {
            object: "list",
            comments: comments.map((comment) => ({
              id: comment.id,
              discussion_id: comment.discussionId ?? `discussion-${comment.id}`,
              created_by: { object: "user", id: "u-ana", name: comment.author ?? workspace.user.name ?? "Unknown" },
              rich_text: [{ plain_text: comment.text }],
              created_time: comment.created ?? "2026-11-18T10:15:00.000Z",
              resolved: comment.resolved ?? false,
              ...(comment.url === undefined ? {} : { url: comment.url }),
            })),
            has_more: false,
            next_cursor: null,
          },
        }
      },
    })
    entries.push({
      id: `${server}_notion-get-users`,
      name: "notion-get-users",
      execute: async (input) => {
        calls.push({ alias, tool: "notion-get-users", input })
        const query = record(input) && typeof input["query"] === "string" ? input["query"].toLowerCase() : ""
        const limit = record(input) && typeof input["page_size"] === "number" ? input["page_size"] : 50
        const users = (workspace.users ?? []).filter((user) => {
          if (query === "") return true
          return (user.name ?? "").toLowerCase().includes(query) || (user.email ?? "").toLowerCase().includes(query)
        })
        return {
          output: {
            object: "list",
            users: users.slice(0, limit).map((user) => ({
              object: "user",
              id: user.id,
              name: user.name ?? "",
              type: user.type ?? "person",
              person: { email: user.email ?? "" },
            })),
            has_more: users.length > limit,
            next_cursor: users.length > limit ? "cursor-next" : null,
          },
        }
      },
    })
    for (const tool of WRITES) {
      entries.push({
        id: `${server}_${tool}`,
        name: tool,
        execute: async (input) => {
          calls.push({ alias, tool, input })
          const refused = workspace.writeFailure?.[tool]
          if (refused !== undefined) throw fail(tool, refused)
          const held = record(input) ? input : {}
          calendarShape(tool, held)
          applyTransition(alias, tool, held, state, transitions)
          return { output: writeAnswer(tool, held) }
        },
      })
    }
  }

  const tool = {
    list: async () => entries as never,
  } as unknown as ProviderOptions["tool"]

  const mcp = {
    list: async () => ({
      data: Object.entries(options.workspaces).map(([alias, workspace]) => ({
        name: serverOf(alias),
        status: { status: workspace.status ?? "connected" },
      })),
    }),
  } as unknown as ProviderOptions["mcp"]

  return { tool, mcp, calls, transitions, state }
}
