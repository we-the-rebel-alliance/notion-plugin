/**
 * Programmatic synthetic provider fixture for the Notion plugin.
 *
 * `createFixture(factory)` builds the fixture spec once, captures an independent public reference before invoking
 * the caller's public factory exactly once, checks the returned public datum against that reference, and returns the
 * factory's own value unchanged. Callers pass the matching public `syntheticProviderFixture` and can reuse the same
 * module instance with `runConformance`.
 */
import { readFileSync } from "node:fs"
import { isDeepStrictEqual } from "node:util"
import { syntheticProviderFixture } from "@we-the-rebel-alliance/plugin-contract/conformance"

type Plain = Record<string, unknown>

export type FixtureFactory<T = unknown> = (spec: Plain) => T

const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as {
  readonly capabilities: { readonly methods: Readonly<Record<string, { readonly class: string }>> }
}

const ALIASES = ["work", "personal"] as const
type Alias = (typeof ALIASES)[number]
const ACCOUNTS = [
  { alias: "work", profile: {}, credential: "synthetic-notion-work" },
  { alias: "personal", profile: {}, credential: "synthetic-notion-personal" },
] as const
const SERVER: Record<Alias, string> = { work: "notion-work", personal: "notion-personal" }
const AS_OF = "2026-11-20T12:00:00.000Z"
const OWNER: Record<Alias, { readonly id: string; readonly label: string; readonly workspaceId: string; readonly workspace: string; readonly email: string }> = {
  work: { id: "u-ana", label: "Ana Silva", workspaceId: "ws-work", workspace: "Northwind Studio", email: "ana@example.com" },
  personal: { id: "u-ana-home", label: "Ana Silva", workspaceId: "ws-personal", workspace: "Personal", email: "ana@example.com" },
}

const plain = (value: unknown): value is Plain => typeof value === "object" && value !== null && !Array.isArray(value)
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T

function refuse(what: string): never {
  throw new Error(`UNAVAILABLE: synthetic fixture rejected ${what}. Next step: send the exact synthetic input the fixture describes.`)
}

function exactKeys(value: unknown, required: readonly string[], optional: readonly string[] = [], where = "arguments"): Plain {
  if (!plain(value)) refuse(`${where}, which is not an object`)
  const allowed = new Set([...required, ...optional])
  for (const key of Object.keys(value)) if (!allowed.has(key)) refuse(`${where} unknown field ${key}`)
  for (const key of required) if (!Object.hasOwn(value, key)) refuse(`${where} missing field ${key}`)
  return value
}

const text = (value: unknown, where: string): string => {
  if (typeof value !== "string" || value.trim() === "") refuse(`${where}, which is not a non-empty string`)
  return value
}

const optionalText = (value: unknown, where: string): string | undefined => {
  if (value === undefined) return undefined
  if (typeof value !== "string") refuse(`${where}, which is not a string`)
  return value
}

const array = (value: unknown, where: string): readonly unknown[] => {
  if (!Array.isArray(value)) refuse(`${where}, which is not an array`)
  return value
}

const pageOf = (state: Plain, account: Alias, id: string): Plain => {
  const pages = array(state["pages"], "state.pages")
  const found = pages.find((page) => plain(page) && page["account"] === account && page["id"] === id)
  if (!plain(found)) refuse(`page ${id} for ${account}, which does not exist`)
  return found
}

const dataSourceOf = (state: Plain, account: Alias, id: string): Plain => {
  const sources = array(state["dataSources"], "state.dataSources")
  const found = sources.find((source) => plain(source) && source["account"] === account && source["id"] === id)
  if (!plain(found)) refuse(`data source ${id} for ${account}, which does not exist`)
  return found
}

const eventOf = (state: Plain, account: Alias, accountId: string, calendarId: string, eventId: string): Plain => {
  const events = array(state["calendarEvents"], "state.calendarEvents")
  const found = events.find(
    (event) => plain(event) && event["account"] === account && event["accountId"] === accountId && event["calendarId"] === calendarId && event["eventId"] === eventId,
  )
  if (!plain(found)) refuse(`event ${eventId} for ${account}, which does not exist`)
  return found
}

const uniqueId = (state: Plain, collection: string, prefix: string): string => {
  const list = array(state[collection], `state.${collection}`)
  for (let index = 1; ; index += 1) {
    const id = `${prefix}-${index}`
    if (!list.some((entry) => plain(entry) && entry["id"] === id)) return id
  }
}

function readTool(tool: string, account: Alias, args: Plain, state: Plain): unknown {
  if (tool === "notion-get-self") {
    exactKeys(args, [], [], "notion-get-self arguments")
    const user = array(state["users"], "state.users").find((entry) => plain(entry) && entry["account"] === account)
    const workspaces = state["workspaces"]
    const workspace = plain(workspaces) && plain(workspaces[account]) ? workspaces[account] : undefined
    if (!plain(user) || !plain(workspace)) refuse(`the ${account} identity, which is missing from state`)
    return {
      object: "user",
      workspace: { id: text(workspace["id"], "workspace id"), name: text(workspace["name"], "workspace name") },
      user: {
        object: "user",
        id: text(user["id"], "user id"),
        type: text(user["type"], "user type"),
        name: text(user["name"], "user name"),
        email: text(user["email"], "user email"),
      },
    }
  }
  if (tool === "notion-search") {
    exactKeys(args, ["query", "filters", "page_size", "max_highlight_length"], ["sort"], "notion-search arguments")
    if (args["query"] !== "") refuse("notion-search query other than an empty string")
    if (args["sort"] !== undefined && args["sort"] !== "last_edited") refuse("notion-search sort other than last_edited")
    if (args["page_size"] !== 50) refuse("notion-search page_size other than 50")
    if (args["max_highlight_length"] !== 0) refuse("notion-search max_highlight_length other than 0")
    const filters = exactKeys(args["filters"], [], ["last_edited_date_range", "edited_by_user_ids", "created_by_user_ids"], "notion-search filters")
    const owner = OWNER[account]
    let pages = array(state["pages"], "state.pages").filter((page): page is Plain => plain(page) && page["account"] === account && page["in_trash"] !== true)
    const range = filters["last_edited_date_range"]
    if (range !== undefined) {
      const dates = exactKeys(range, ["start_date"], ["end_date"], "notion-search date range")
      const start = text(dates["start_date"], "notion-search start_date")
      const end = optionalText(dates["end_date"], "notion-search end_date")
      pages = pages.filter((page) => {
        const day = String(page["edited_at"]).slice(0, 10)
        return day >= start && (end === undefined || day <= end)
      })
    }
    for (const field of ["edited_by_user_ids", "created_by_user_ids"] as const) {
      if (filters[field] === undefined) continue
      const ids = array(filters[field], `notion-search ${field}`)
      if (ids.length !== 1 || ids[0] !== "me") refuse(`notion-search ${field} other than ["me"]`)
      const author = field === "edited_by_user_ids" ? "edited_by" : "created_by"
      pages = pages.filter((page) => page[author] === owner.id)
    }
    const results = [...pages]
      .sort((left, right) => String(right["edited_at"]).localeCompare(String(left["edited_at"])) || String(right["id"]).localeCompare(String(left["id"])))
      .map((page) => ({ object: page["type"], id: page["id"], type: page["type"], title: page["title"], url: page["url"] ?? null, timestamp: page["edited_at"] }))
    return { type: "workspace_search", results }
  }
  if (tool === "notion-calendar-list-calendars") {
    exactKeys(args, [], [], "notion-calendar-list-calendars arguments")
    const calendars = array(state["calendars"], "state.calendars").filter((calendar): calendar is Plain => plain(calendar) && calendar["account"] === account)
    return { calendars: calendars.map((calendar) => ({ accountId: calendar["accountId"], calendarId: calendar["calendarId"], summary: calendar["summary"], primary: calendar["primary"] === true })) }
  }
  if (tool === "notion-calendar-list-events") {
    exactKeys(args, ["timeMin", "timeMax", "timeZone"], [], "notion-calendar-list-events arguments")
    const min = Date.parse(text(args["timeMin"], "timeMin"))
    const max = Date.parse(text(args["timeMax"], "timeMax"))
    text(args["timeZone"], "timeZone")
    if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) refuse("calendar event window")
    const events = array(state["calendarEvents"], "state.calendarEvents")
      .filter((event): event is Plain => plain(event) && event["account"] === account && event["status"] !== "cancelled")
      .map((event) => {
        const at = Date.parse(String(event["start"]))
        const inWindow = Number.isNaN(at) ? true : at >= min && at <= max
        return { event, inWindow }
      })
      .filter((entry) => entry.inWindow)
      .map(({ event }) => ({
        calendar: { accountId: event["accountId"], calendarId: event["calendarId"] },
        eventId: event["eventId"],
        summary: event["summary"],
        period: { start: { dateTime: event["start"] }, end: { dateTime: event["end"] } },
        ...(typeof event["location"] === "string" ? { location: event["location"] } : {}),
        ...(typeof event["joinUrl"] === "string" ? { conferenceUrl: event["joinUrl"] } : {}),
        ...(typeof event["url"] === "string" ? { htmlLink: event["url"] } : {}),
        attendees: Array.isArray(event["attendees"]) ? event["attendees"] : [],
      }))
    return { events }
  }
  if (tool === "notion-query-data-sources") {
    const outer = exactKeys(args, ["data"], [], "notion-query-data-sources arguments")
    const data = exactKeys(outer["data"], ["mode", "data_source_url", "limit"], [], "notion-query-data-sources data")
    if (data["mode"] !== "rows") refuse("notion-query-data-sources mode other than rows")
    const source = text(data["data_source_url"], "data_source_url")
    const limit = data["limit"]
    if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1) refuse("notion-query-data-sources limit")
    const rows = plain(state["rows"]) && Array.isArray(state["rows"][source]) ? (state["rows"][source] as readonly Plain[]) : []
    return { rows: rows.slice(0, limit).map((row) => clone(row)) }
  }
  if (tool === "notion-get-comments") {
    const options = exactKeys(args, ["page_id"], ["include_resolved"], "notion-get-comments arguments")
    const pageId = text(options["page_id"], "notion-get-comments page_id")
    const includeResolved = options["include_resolved"] === true
    if (options["include_resolved"] !== undefined && typeof options["include_resolved"] !== "boolean") refuse("notion-get-comments include_resolved")
    pageOf(state, account, pageId)
    const comments = array(state["comments"], "state.comments")
      .filter((comment): comment is Plain => plain(comment) && comment["account"] === account && comment["page_id"] === pageId && (includeResolved || comment["resolved"] !== true))
      .map((comment) => ({
        id: comment["id"],
        discussion_id: comment["discussion_id"],
        created_by: { object: "user", id: OWNER[account].id, name: comment["author"] },
        rich_text: [{ plain_text: comment["text"] }],
        created_time: comment["created"],
        resolved: comment["resolved"],
        ...(typeof comment["url"] === "string" ? { url: comment["url"] } : {}),
      }))
    return { object: "list", comments, has_more: false, next_cursor: null }
  }
  if (tool === "notion-get-users") {
    const options = exactKeys(args, [], ["query", "page_size"], "notion-get-users arguments")
    const query = optionalText(options["query"], "notion-get-users query")
    const size = options["page_size"] === undefined ? 50 : options["page_size"]
    if (typeof size !== "number" || !Number.isInteger(size) || size < 1) refuse("notion-get-users page_size")
    const all = array(state["users"], "state.users").filter((user): user is Plain => plain(user) && user["account"] === account)
    const filtered = query === undefined ? all : all.filter((user) => String(user["name"]).toLowerCase().includes(query.toLowerCase()) || String(user["email"]).toLowerCase().includes(query.toLowerCase()))
    const users = filtered.slice(0, size).map((user) => ({ object: "user", id: user["id"], name: user["name"], type: user["type"], person: { email: user["email"] } }))
    return { object: "list", users, has_more: filtered.length > size, next_cursor: filtered.length > size ? "cursor-next" : null }
  }
  refuse(`unsupported read tool ${tool}`)
}

function mutateAction(tool: string, account: Alias, args: Plain, state: Plain, record: (effect: { operation: string; account: string; target: string }) => void): unknown {
  if (tool === "notion-create-comment") {
    const input = exactKeys(args, ["page_id", "markdown"], [], "notion-create-comment arguments")
    const pageId = text(input["page_id"], "notion-create-comment page_id")
    const markdown = text(input["markdown"], "notion-create-comment markdown")
    pageOf(state, account, pageId)
    const id = uniqueId(state, "comments", "comment")
    const created = { id, account, page_id: pageId, discussion_id: `discussion-${id}`, author: OWNER[account].label, text: markdown, created: AS_OF, resolved: false, url: `https://app.notion.com/p/${pageId}#${id}` }
    ;(state["comments"] as unknown[]).push(created)
    record({ operation: "notion.comment.create", account, target: id })
    return { object: "comment", id, page_id: pageId, markdown }
  }
  if (tool === "notion-create-pages") {
    const input = exactKeys(args, ["pages", "parent"], [], "notion-create-pages arguments")
    const pages = array(input["pages"], "notion-create-pages pages")
    if (pages.length !== 1) refuse("notion-create-pages page count other than one")
    const page = exactKeys(pages[0], ["properties"], ["content"], "notion-create-pages page")
    const properties = exactKeys(page["properties"], ["title"], [], "notion-create-pages properties")
    const title = text(properties["title"], "notion-create-pages title")
    const content = optionalText(page["content"], "notion-create-pages content")
    const parent = input["parent"]
    if (!plain(parent)) refuse("notion-create-pages parent")
    const keys = Object.keys(parent)
    if (keys.length !== 1 || !["page_id", "database_id", "data_source_id", "teamspace_id"].includes(keys[0]!)) refuse("notion-create-pages parent key")
    const parentKey = keys[0]!
    const parentId = text(parent[parentKey], "notion-create-pages parent id")
    if (parentKey === "page_id") pageOf(state, account, parentId)
    const id = uniqueId(state, "pages", "page-new")
    const created: Plain = {
      account,
      id,
      type: "page",
      title,
      parent_id: parentId,
      in_trash: false,
      edited_at: AS_OF,
      edited_by: OWNER[account].id,
      created_by: OWNER[account].id,
      url: `https://app.notion.com/p/${id}`,
      ...(content === undefined ? {} : { content }),
    }
    ;(state["pages"] as unknown[]).push(created)
    record({ operation: "notion.page.create", account, target: id })
    return { pages: [{ id, url: created["url"], properties: {} }] }
  }
  if (tool === "notion-update-page") {
    const input = exactKeys(args, ["page_id", "command", "properties"], [], "notion-update-page arguments")
    if (input["command"] !== "update_properties") refuse("notion-update-page command other than update_properties")
    const pageId = text(input["page_id"], "notion-update-page page_id")
    const properties = exactKeys(input["properties"], ["title"], [], "notion-update-page properties")
    const title = text(properties["title"], "notion-update-page title")
    pageOf(state, account, pageId)["title"] = title
    record({ operation: "notion.page.update", account, target: pageId })
    return { page_id: pageId }
  }
  if (tool === "notion-delete-pages") {
    const input = exactKeys(args, ["page_ids", "user_confirmed"], [], "notion-delete-pages arguments")
    const ids = array(input["page_ids"], "notion-delete-pages page_ids")
    if (ids.length !== 1) refuse("notion-delete-pages page count other than one")
    if (input["user_confirmed"] !== true) refuse("notion-delete-pages confirmation")
    const id = text(ids[0], "notion-delete-pages page id")
    const page = pageOf(state, account, id)
    if (page["in_trash"] === true) refuse(`notion-delete-pages page ${id}, which is already in Trash`)
    page["in_trash"] = true
    record({ operation: "notion.page.delete", account, target: id })
    return { object: "list", trashed: [{ id, in_trash: true }] }
  }
  if (tool === "notion-move-pages") {
    const input = exactKeys(args, ["page_or_database_ids", "new_parent"], [], "notion-move-pages arguments")
    const ids = array(input["page_or_database_ids"], "notion-move-pages ids")
    if (ids.length !== 1) refuse("notion-move-pages page count other than one")
    const id = text(ids[0], "notion-move-pages id")
    const parent = exactKeys(input["new_parent"], ["page_id"], [], "notion-move-pages new_parent")
    const parentId = text(parent["page_id"], "notion-move-pages parent")
    pageOf(state, account, parentId)
    const page = pageOf(state, account, id)
    if (page["parent_id"] === parentId) refuse(`notion-move-pages page ${id}, which already has that parent`)
    page["parent_id"] = parentId
    record({ operation: "notion.page.move", account, target: id })
    return { object: "list", moved: [{ id, page_id: id }] }
  }
  if (tool === "notion-duplicate-page") {
    const input = exactKeys(args, ["page_id"], [], "notion-duplicate-page arguments")
    const id = text(input["page_id"], "notion-duplicate-page page_id")
    const source = pageOf(state, account, id)
    const copyId = `copy-${id}`
    if (array(state["pages"], "state.pages").some((page) => plain(page) && page["id"] === copyId)) refuse(`notion-duplicate-page duplicate ${copyId}`)
    const copy = { ...clone(source), id: copyId, url: `https://app.notion.com/p/${copyId}`, in_trash: false }
    ;(state["pages"] as unknown[]).push(copy)
    record({ operation: "notion.page.duplicate", account, target: copyId })
    return { object: "page", id: copyId, page_id: copyId, url: copy["url"] }
  }
  if (tool === "notion-restore-pages") {
    const input = exactKeys(args, ["page_ids"], [], "notion-restore-pages arguments")
    const ids = array(input["page_ids"], "notion-restore-pages page_ids")
    if (ids.length !== 1) refuse("notion-restore-pages page count other than one")
    const id = text(ids[0], "notion-restore-pages page id")
    const page = pageOf(state, account, id)
    if (page["in_trash"] !== true) refuse(`notion-restore-pages page ${id}, which is not in Trash`)
    page["in_trash"] = false
    record({ operation: "notion.page.restore", account, target: id })
    return { object: "list", restored: [{ id, page_id: id, in_trash: false }] }
  }
  if (tool === "notion-create-meeting-note") {
    const input = exactKeys(args, ["title", "content"], [], "notion-create-meeting-note arguments")
    const title = text(input["title"], "notion-create-meeting-note title")
    const content = text(input["content"], "notion-create-meeting-note content")
    const id = uniqueId(state, "meetingNotes", "meeting-note")
    ;(state["meetingNotes"] as unknown[]).push({ account, id, title, content, created: AS_OF })
    record({ operation: "notion.meeting_note.create", account, target: id })
    return { object: "page", id, title, url: `https://app.notion.com/p/${id}` }
  }
  if (tool === "notion-create-database") {
    const input = exactKeys(args, ["parent", "title", "description"], [], "notion-create-database arguments")
    const parent = exactKeys(input["parent"], ["page_id"], [], "notion-create-database parent")
    const parentId = text(parent["page_id"], "notion-create-database parent id")
    pageOf(state, account, parentId)
    const title = text(input["title"], "notion-create-database title")
    const description = text(input["description"], "notion-create-database description")
    const id = uniqueId(state, "databases", "database-new")
    ;(state["databases"] as unknown[]).push({ account, id, parent_page_id: parentId, title, description })
    record({ operation: "notion.database.create", account, target: id })
    return { object: "database", id, url: `https://app.notion.com/p/${id}`, title }
  }
  if (tool === "notion-update-data-source") {
    const input = exactKeys(args, ["data_source_id"], ["title", "description"], "notion-update-data-source arguments")
    const id = text(input["data_source_id"], "notion-update-data-source data_source_id")
    const title = optionalText(input["title"], "notion-update-data-source title")
    const description = optionalText(input["description"], "notion-update-data-source description")
    if (title === undefined && description === undefined) refuse("notion-update-data-source without title or description")
    const source = dataSourceOf(state, account, id)
    if (title !== undefined) source["title"] = title
    if (description !== undefined) source["description"] = description
    record({ operation: "notion.database.update", account, target: id })
    return { object: "data_source", id, data_source_id: id, title: source["title"] }
  }
  if (tool === "notion-create-view") {
    const input = exactKeys(args, ["data_source_id", "name", "type"], [], "notion-create-view arguments")
    const sourceId = text(input["data_source_id"], "notion-create-view data_source_id")
    dataSourceOf(state, account, sourceId)
    const name = text(input["name"], "notion-create-view name")
    const type = text(input["type"], "notion-create-view type")
    const id = uniqueId(state, "views", "view-new")
    ;(state["views"] as unknown[]).push({ account, id, data_source_id: sourceId, name, type })
    record({ operation: "notion.view.create", account, target: id })
    return { object: "view", id, view_id: id, name, type }
  }
  if (tool === "notion-calendar-create-events") {
    const input = exactKeys(args, ["timeZone", "events"], [], "notion-calendar-create-events arguments")
    text(input["timeZone"], "notion-calendar-create-events timeZone")
    const events = array(input["events"], "notion-calendar-create-events events")
    if (events.length !== 1) refuse("notion-calendar-create-events event count other than one")
    const event = exactKeys(events[0], ["summary", "period", "location", "attendees", "calendar"], [], "notion-calendar-create-events event")
    const summary = text(event["summary"], "event summary")
    const location = text(event["location"], "event location")
    const period = exactKeys(event["period"], ["type", "start", "end"], [], "event period")
    if (period["type"] !== "DATE_TIME") refuse("event period type")
    const start = exactKeys(period["start"], ["dateTime", "timeZone"], [], "event start")
    const end = exactKeys(period["end"], ["dateTime", "timeZone"], [], "event end")
    const calendar = exactKeys(event["calendar"], ["accountId", "calendarId"], [], "event calendar")
    const accountId = text(calendar["accountId"], "event calendar accountId")
    const calendarId = text(calendar["calendarId"], "event calendar calendarId")
    const attendees = array(event["attendees"], "event attendees").map((entry) => {
      const person = exactKeys(entry, ["email", "displayName"], [], "event attendee")
      return { email: text(person["email"], "attendee email"), displayName: text(person["displayName"], "attendee displayName") }
    })
    if (attendees.length !== 1) refuse("notion-calendar-create-events attendee count other than one")
    const id = uniqueId(state, "calendarEvents", "event-new")
    const created = {
      account,
      accountId,
      calendarId,
      eventId: id,
      summary,
      start: text(start["dateTime"], "event start dateTime"),
      end: text(end["dateTime"], "event end dateTime"),
      location,
      attendees,
      status: "active",
    }
    ;(state["calendarEvents"] as unknown[]).push(created)
    record({ operation: "notion.calendar.create", account, target: id })
    return { events: [{ eventId: id, status: "confirmed" }] }
  }
  if (tool === "notion-calendar-update-events") {
    const input = exactKeys(args, ["timeZone", "updates"], [], "notion-calendar-update-events arguments")
    text(input["timeZone"], "notion-calendar-update-events timeZone")
    const updates = array(input["updates"], "notion-calendar-update-events updates")
    if (updates.length !== 1) refuse("notion-calendar-update-events update count other than one")
    const entry = exactKeys(updates[0], ["event", "updateType", "update"], [], "calendar update")
    if (entry["updateType"] !== "UPDATE") refuse("calendar update type other than UPDATE")
    const eventRef = exactKeys(entry["event"], ["calendar", "eventId", "eventSummary"], [], "calendar update event")
    const calendar = exactKeys(eventRef["calendar"], ["accountId", "calendarId"], [], "calendar update calendar")
    const accountId = text(calendar["accountId"], "update calendar accountId")
    const calendarId = text(calendar["calendarId"], "update calendar calendarId")
    const eventId = text(eventRef["eventId"], "update eventId")
    text(eventRef["eventSummary"], "update eventSummary")
    const update = exactKeys(entry["update"], ["period"], [], "calendar update body")
    const period = exactKeys(update["period"], ["type", "start", "end"], [], "calendar update period")
    if (period["type"] !== "DATE_TIME") refuse("calendar update period type")
    const start = exactKeys(period["start"], ["dateTime", "timeZone"], [], "calendar update start")
    const end = exactKeys(period["end"], ["dateTime", "timeZone"], [], "calendar update end")
    const event = eventOf(state, account, accountId, calendarId, eventId)
    if (event["status"] === "cancelled") refuse(`calendar update event ${eventId}, which is cancelled`)
    event["start"] = text(start["dateTime"], "update start dateTime")
    event["end"] = text(end["dateTime"], "update end dateTime")
    record({ operation: "notion.calendar.update", account, target: eventId })
    return { updates: [{ eventId, status: "updated" }] }
  }
  if (tool === "notion-calendar-cancel-events") {
    const input = exactKeys(args, ["events"], [], "notion-calendar-cancel-events arguments")
    const events = array(input["events"], "notion-calendar-cancel-events events")
    if (events.length !== 1) refuse("notion-calendar-cancel-events event count other than one")
    const entry = exactKeys(events[0], ["calendar", "eventId", "eventSummary"], [], "calendar cancel event")
    const calendar = exactKeys(entry["calendar"], ["accountId", "calendarId"], [], "calendar cancel calendar")
    const accountId = text(calendar["accountId"], "cancel calendar accountId")
    const calendarId = text(calendar["calendarId"], "cancel calendar calendarId")
    const eventId = text(entry["eventId"], "cancel eventId")
    text(entry["eventSummary"], "cancel eventSummary")
    const event = eventOf(state, account, accountId, calendarId, eventId)
    if (event["status"] === "cancelled") refuse(`calendar cancel event ${eventId}, which is already cancelled`)
    event["status"] = "cancelled"
    record({ operation: "notion.calendar.cancel", account, target: eventId })
    return { events: [{ eventId, status: "cancelled" }] }
  }
  return undefined
}

function mcpCall(call: unknown, context: { readonly state: Plain; readonly account?: string; readonly recordEffect: (effect: { operation: string; account: string; target: string }) => void }): unknown {
  if (!plain(call)) refuse("call, which is not an object")
  const server = call["server"]
  const account = call["account"]
  const tool = call["tool"]
  const args = call["arguments"]
  if (typeof server !== "string") refuse("server")
  if (typeof account !== "string" || !ALIASES.includes(account as Alias)) refuse(`account ${String(account)}`)
  if (!plain(args)) refuse("arguments, which is not an object")
  const alias = account as Alias
  if (server !== SERVER[alias]) refuse(`server ${server} for account ${alias}`)
  if (context.account !== undefined && context.account !== alias) refuse(`active account ${context.account} for call account ${alias}`)
  if (typeof tool !== "string") refuse("tool")
  if (!Object.hasOwn(pkg.capabilities.methods, `mcp:${tool}`)) refuse(`unknown tool ${tool}`)
  const state = context.state
  if (!plain(state)) refuse("provider state, which is not an object")
  const mutating = pkg.capabilities.methods[`mcp:${tool}`]!.class !== "read"
  if (!mutating) return readTool(tool, alias, args, state)
  if (ACTION_VENDOR_INPUTS[tool] === undefined && args["id"] !== undefined) {
    const generic = exactKeys(args, ["id"], [], `${tool} arguments`)
    const target = text(generic["id"], `${tool} id`)
    const records = array(state["mcpRecords"], "state.mcpRecords") as unknown[]
    if (records.some((entry) => plain(entry) && entry["account"] === alias && entry["tool"] === tool && entry["target"] === target)) {
      refuse(`${tool} duplicate record ${target}`)
    }
    records.push({ account: alias, tool, target, arguments: { id: target } })
    context.recordEffect({ operation: `mcp.${tool}`, account: alias, target })
    return { object: "synthetic_mutation", tool, id: target }
  }
  const output = mutateAction(tool, alias, args, state, context.recordEffect)
  if (output === undefined) refuse(`unsupported mutating tool ${tool}`)
  return output
}

const ACTION_VENDOR_INPUTS: Readonly<Record<string, Plain>> = {
  "notion-create-comment": { page_id: "p-work-1", markdown: "The migration notes read well." },
  "notion-create-pages": { pages: [{ properties: { title: "Migration retrospective" }, content: "What went well, and what did not." }], parent: { page_id: "p-work-1" } },
  "notion-update-page": { page_id: "p-work-1", command: "update_properties", properties: { title: "Queue migration notes, revised" } },
  "notion-delete-pages": { page_ids: ["p-work-1"], user_confirmed: true },
  "notion-move-pages": { page_or_database_ids: ["p-work-2"], new_parent: { page_id: "p-work-1" } },
  "notion-duplicate-page": { page_id: "p-work-1" },
  "notion-restore-pages": { page_ids: ["p-work-trashed"] },
  "notion-create-meeting-note": { title: "Queue migration standup", content: "Decisions and owners." },
  "notion-create-database": { parent: { page_id: "p-work-1" }, title: "Migration tracker", description: "Tracks the queue migration." },
  "notion-update-data-source": { data_source_id: "collection://tracker", title: "Queue tracker", description: "Updated tracker." },
  "notion-create-view": { data_source_id: "collection://tracker", name: "Late", type: "table" },
  "notion-calendar-create-events": {
    timeZone: "Europe/London",
    events: [
      {
        summary: "Queue migration sync",
        period: {
          type: "DATE_TIME",
          start: { dateTime: "2026-11-24T09:00:00.000Z", timeZone: "Europe/London" },
          end: { dateTime: "2026-11-24T09:30:00.000Z", timeZone: "Europe/London" },
        },
        location: "Room 2",
        attendees: [{ email: "ana@example.com", displayName: "Ana Silva" }],
        calendar: { accountId: "cal-ana", calendarId: "cal-work" },
      },
    ],
  },
  "notion-calendar-update-events": {
    timeZone: "Europe/London",
    updates: [
      {
        event: { calendar: { accountId: "cal-ana", calendarId: "cal-work" }, eventId: "event-standup", eventSummary: "Queue migration standup" },
        updateType: "UPDATE",
        update: {
          period: {
            type: "DATE_TIME",
            start: { dateTime: "2026-11-21T10:00:00.000Z", timeZone: "Europe/London" },
            end: { dateTime: "2026-11-21T10:30:00.000Z", timeZone: "Europe/London" },
          },
        },
      },
    ],
  },
  "notion-calendar-cancel-events": {
    events: [{ calendar: { accountId: "cal-ana", calendarId: "cal-work" }, eventId: "event-review", eventSummary: "Launch review" }],
  },
}

const GENERIC_TARGET = (tool: string): string => `synthetic-${tool}-target`

function mcpTools(): { readonly name: string; readonly mutating: boolean; readonly arguments?: Plain }[] {
  return Object.entries(pkg.capabilities.methods)
    .filter(([method]) => method.startsWith("mcp:"))
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([method, item]) => {
      const name = method.slice("mcp:".length)
      const mutating = item.class !== "read"
      return {
        name,
        mutating,
        ...(mutating ? { arguments: ACTION_VENDOR_INPUTS[name] === undefined ? { id: GENERIC_TARGET(name) } : clone(ACTION_VENDOR_INPUTS[name]) } : {}),
      }
    })
}

const PAGE_WORK_OLD = {
  account: "work",
  id: "p-work-old",
  type: "page",
  title: "Before the window",
  parent_id: null,
  in_trash: false,
  edited_at: "2026-11-14T09:00:00.000Z",
  edited_by: "u-ana",
  created_by: "u-ana",
  url: "https://app.notion.com/p/p-work-old",
}
const PAGE_WORK_1 = {
  account: "work",
  id: "p-work-1",
  type: "page",
  title: "Queue migration notes",
  parent_id: null,
  in_trash: false,
  edited_at: "2026-11-18T10:15:00.000Z",
  edited_by: "u-ana",
  created_by: "u-ana",
  url: "https://app.notion.com/p/p-work-1",
}
const PAGE_WORK_2 = {
  account: "work",
  id: "p-work-2",
  type: "page",
  title: "Launch checklist",
  parent_id: null,
  in_trash: false,
  edited_at: "2026-11-19T08:40:00.000Z",
  edited_by: "u-ana",
  created_by: "u-ana",
  url: "https://www.notion.so/p-work-2",
}
const PAGE_WORK_3 = {
  account: "work",
  id: "p-work-3",
  type: "database",
  title: "Someone else's tracker",
  parent_id: null,
  in_trash: false,
  edited_at: "2026-11-17T16:00:00.000Z",
  edited_by: "u-other",
  created_by: "u-other",
  url: "https://app.notion.com/p/p-work-3",
}
const PAGE_WORK_4 = {
  account: "work",
  id: "p-work-4",
  type: "page",
  title: "External link",
  parent_id: null,
  in_trash: false,
  edited_at: "2026-11-18T11:00:00.000Z",
  edited_by: "u-ana",
  created_by: "u-ana",
  url: "https://example.com/p/p-work-4",
}
const PAGE_WORK_TRAHSHED = {
  account: "work",
  id: "p-work-trashed",
  type: "page",
  title: "Old draft",
  parent_id: null,
  in_trash: true,
  edited_at: "2026-11-16T09:00:00.000Z",
  edited_by: "u-ana",
  created_by: "u-ana",
  url: "https://app.notion.com/p/p-work-trashed",
}
const PAGE_PERSONAL_1 = {
  account: "personal",
  id: "p-personal-1",
  type: "page",
  title: "Weekend plan",
  parent_id: null,
  in_trash: false,
  edited_at: "2026-11-17T19:05:00.000Z",
  edited_by: "u-ana-home",
  created_by: "u-ana-home",
  url: "https://app.notion.com/p/p-personal-1",
}
const PAGE_PERSONAL_2 = {
  account: "personal",
  id: "p-personal-2",
  type: "page",
  title: "Reading list",
  parent_id: null,
  in_trash: false,
  edited_at: "2026-11-16T20:00:00.000Z",
  edited_by: "u-ana-home",
  created_by: "u-other",
  url: "https://www.notion.so/p-personal-2",
}
const COMMENT_1 = {
  id: "comment-1",
  account: "work",
  page_id: "p-work-1",
  discussion_id: "discussion-1",
  author: "Ana Silva",
  text: "The migration notes read well.",
  created: "2026-11-18T10:30:00.000Z",
  resolved: false,
  url: "https://app.notion.com/p/p-work-1#comment-1",
}
const COMMENT_2 = {
  id: "comment-2",
  account: "work",
  page_id: "p-work-1",
  discussion_id: "discussion-1",
  author: "Ben Okafor",
  text: "Resolved note.",
  created: "2026-11-18T11:00:00.000Z",
  resolved: true,
}
const DATA_SOURCE_1 = { account: "work", id: "collection://tracker", title: "Migration tracker", description: "Tracks the queue migration." }
const ROW_1 = {
  id: "row-1",
  url: "https://app.notion.com/p/row-1",
  properties: { Name: { title: [{ plain_text: "Queue migration notes" }] }, Status: { select: { name: "In progress" } }, Due: { date: { start: "2026-11-30" } }, Points: 3, Done: false, Owner: { people: [{ name: "Ana Silva" }] } },
}
const EVENT_STANDUP = {
  account: "work",
  accountId: "cal-ana",
  calendarId: "cal-work",
  eventId: "event-standup",
  summary: "Queue migration standup",
  start: "2026-11-21T09:00:00.000Z",
  end: "2026-11-21T09:30:00.000Z",
  location: "Room 2",
  joinUrl: "https://meet.example.com/standup",
  url: "https://app.notion.com/p/event-standup",
  attendees: [{ email: "ana@example.com", displayName: "Ana Silva" }],
  status: "active",
}
const EVENT_REVIEW = {
  account: "work",
  accountId: "cal-ana",
  calendarId: "cal-work",
  eventId: "event-review",
  summary: "Launch review",
  start: "2026-11-23T14:00:00.000Z",
  end: "2026-11-23T15:00:00.000Z",
  attendees: [{ email: "ana@example.com", displayName: "Ana Silva" }, { email: "ben@example.com", displayName: "Ben Okafor" }],
  status: "active",
}

function initialState(): Plain {
  return {
    asOf: AS_OF,
    pages: clone([PAGE_WORK_OLD, PAGE_WORK_1, PAGE_WORK_2, PAGE_WORK_3, PAGE_WORK_4, PAGE_WORK_TRAHSHED, PAGE_PERSONAL_1, PAGE_PERSONAL_2]),
    comments: clone([COMMENT_1, COMMENT_2]),
    dataSources: clone([DATA_SOURCE_1]),
    rows: { "collection://tracker": clone([ROW_1]) },
    views: [],
    meetingNotes: [],
    databases: [],
    calendarEvents: clone([EVENT_STANDUP, EVENT_REVIEW]),
    calendars: [
      { account: "work", accountId: "cal-ana", calendarId: "cal-work", summary: "Work calendar", primary: true },
      { account: "work", accountId: "cal-ana", calendarId: "cal-personal", summary: "Personal calendar", primary: false },
      { account: "personal", accountId: "cal-ana-home", calendarId: "cal-home", summary: "Home calendar", primary: true },
    ],
    users: [
      { account: "work", id: "u-ana", name: "Ana Silva", email: "ana@example.com", type: "person" },
      { account: "work", id: "u-ben", name: "Ben Okafor", email: "ben@example.com", type: "person" },
      { account: "personal", id: "u-ana-home", name: "Ana Silva", email: "ana@example.com", type: "person" },
    ],
    workspaces: {
      work: { id: "ws-work", name: "Northwind Studio" },
      personal: { id: "ws-personal", name: "Personal" },
    },
    integrations: [
      { account: "work", status: "connected" },
      { account: "personal", status: "connected" },
    ],
    mcpRecords: [],
  }
}

const ACCOUNT = "work"

function expectedEffects(): Plain {
  const commentAfter = {
    id: "comment-3",
    account: "work",
    page_id: "p-work-1",
    discussion_id: "discussion-comment-3",
    author: "Ana Silva",
    text: "The migration notes read well.",
    created: AS_OF,
    resolved: false,
    url: "https://app.notion.com/p/p-work-1#comment-3",
  }
  const pageCreateAfter = {
    account: "work",
    id: "page-new-1",
    type: "page",
    title: "Migration retrospective",
    parent_id: "p-work-1",
    in_trash: false,
    edited_at: AS_OF,
    edited_by: "u-ana",
    created_by: "u-ana",
    url: "https://app.notion.com/p/page-new-1",
    content: "What went well, and what did not.",
  }
  const pageUpdateAfter = { ...PAGE_WORK_1, title: "Queue migration notes, revised" }
  const pageDeleteAfter = { ...PAGE_WORK_1, in_trash: true }
  const pageMoveAfter = { ...PAGE_WORK_2, parent_id: "p-work-1" }
  const pageDuplicateAfter = { ...PAGE_WORK_1, id: "copy-p-work-1", url: "https://app.notion.com/p/copy-p-work-1", in_trash: false }
  const pageRestoreBefore = PAGE_WORK_TRAHSHED
  const pageRestoreAfter = { ...PAGE_WORK_TRAHSHED, in_trash: false }
  const meetingNoteAfter = { account: "work", id: "meeting-note-1", title: "Queue migration standup", content: "Decisions and owners.", created: AS_OF }
  const databaseCreateAfter = { account: "work", id: "database-new-1", parent_page_id: "p-work-1", title: "Migration tracker", description: "Tracks the queue migration." }
  const dataSourceBefore = DATA_SOURCE_1
  const dataSourceAfter = { ...DATA_SOURCE_1, title: "Queue tracker", description: "Updated tracker." }
  const viewAfter = { account: "work", id: "view-new-1", data_source_id: "collection://tracker", name: "Late", type: "table" }
  const eventCreateAfter = {
    account: "work",
    accountId: "cal-ana",
    calendarId: "cal-work",
    eventId: "event-new-1",
    summary: "Queue migration sync",
    start: "2026-11-24T09:00:00.000Z",
    end: "2026-11-24T09:30:00.000Z",
    location: "Room 2",
    attendees: [{ email: "ana@example.com", displayName: "Ana Silva" }],
    status: "active",
  }
  const eventUpdateAfter = { ...EVENT_STANDUP, start: "2026-11-21T10:00:00.000Z", end: "2026-11-21T10:30:00.000Z" }
  const eventCancelAfter = { ...EVENT_REVIEW, status: "cancelled" }
  const actionEffect = (operation: string, target: string, state: Plain): Plain => ({ operation, account: ACCOUNT, target, state })
  const byAction: Record<string, Plain> = {
    commit_comment: actionEffect("notion.comment.create", "comment-3", {
      path: ["comments"],
      identity: { account: ACCOUNT, id: "comment-3" },
      after: commentAfter,
    }),
    commit_page_create: actionEffect("notion.page.create", "page-new-1", {
      path: ["pages"],
      identity: { account: ACCOUNT, id: "page-new-1" },
      after: pageCreateAfter,
    }),
    commit_page_update: actionEffect("notion.page.update", "p-work-1", {
      path: ["pages"],
      identity: { account: ACCOUNT, id: "p-work-1" },
      before: PAGE_WORK_1,
      after: pageUpdateAfter,
    }),
    commit_page_delete: actionEffect("notion.page.delete", "p-work-1", {
      path: ["pages"],
      identity: { account: ACCOUNT, id: "p-work-1" },
      before: PAGE_WORK_1,
      after: pageDeleteAfter,
    }),
    commit_page_move: actionEffect("notion.page.move", "p-work-2", {
      path: ["pages"],
      identity: { account: ACCOUNT, id: "p-work-2" },
      before: PAGE_WORK_2,
      after: pageMoveAfter,
    }),
    commit_page_duplicate: actionEffect("notion.page.duplicate", "copy-p-work-1", {
      path: ["pages"],
      identity: { account: ACCOUNT, id: "copy-p-work-1" },
      after: pageDuplicateAfter,
    }),
    commit_page_restore: actionEffect("notion.page.restore", "p-work-trashed", {
      path: ["pages"],
      identity: { account: ACCOUNT, id: "p-work-trashed" },
      before: pageRestoreBefore,
      after: pageRestoreAfter,
    }),
    commit_meeting_note_create: actionEffect("notion.meeting_note.create", "meeting-note-1", {
      path: ["meetingNotes"],
      identity: { account: ACCOUNT, id: "meeting-note-1" },
      after: meetingNoteAfter,
    }),
    commit_database_create: actionEffect("notion.database.create", "database-new-1", {
      path: ["databases"],
      identity: { account: ACCOUNT, id: "database-new-1" },
      after: databaseCreateAfter,
    }),
    commit_database_update: actionEffect("notion.database.update", "collection://tracker", {
      path: ["dataSources"],
      identity: { account: ACCOUNT, id: "collection://tracker" },
      before: dataSourceBefore,
      after: dataSourceAfter,
    }),
    commit_view_create: actionEffect("notion.view.create", "view-new-1", {
      path: ["views"],
      identity: { account: ACCOUNT, id: "view-new-1" },
      after: viewAfter,
    }),
    commit_calendar_create: actionEffect("notion.calendar.create", "event-new-1", {
      path: ["calendarEvents"],
      identity: { account: ACCOUNT, eventId: "event-new-1" },
      after: eventCreateAfter,
    }),
    commit_calendar_update: actionEffect("notion.calendar.update", "event-standup", {
      path: ["calendarEvents"],
      identity: { account: ACCOUNT, eventId: "event-standup" },
      before: EVENT_STANDUP,
      after: eventUpdateAfter,
    }),
    commit_calendar_cancel: actionEffect("notion.calendar.cancel", "event-review", {
      path: ["calendarEvents"],
      identity: { account: ACCOUNT, eventId: "event-review" },
      before: EVENT_REVIEW,
      after: eventCancelAfter,
    }),
    revoke: actionEffect("notion.revoke", "work", {
      path: ["integrations"],
      identity: { account: "work" },
      before: { account: "work", status: "connected" },
      after: { account: "work", status: "needs_auth" },
    }),
  }
  const toolToCommit: Readonly<Record<string, string>> = {
    "notion-create-comment": "commit_comment",
    "notion-create-pages": "commit_page_create",
    "notion-update-page": "commit_page_update",
    "notion-delete-pages": "commit_page_delete",
    "notion-move-pages": "commit_page_move",
    "notion-duplicate-page": "commit_page_duplicate",
    "notion-restore-pages": "commit_page_restore",
    "notion-create-meeting-note": "commit_meeting_note_create",
    "notion-create-database": "commit_database_create",
    "notion-update-data-source": "commit_database_update",
    "notion-create-view": "commit_view_create",
    "notion-calendar-create-events": "commit_calendar_create",
    "notion-calendar-update-events": "commit_calendar_update",
    "notion-calendar-cancel-events": "commit_calendar_cancel",
  }
  const effects: Plain = { ...clone(byAction) }
  for (const [tool, commit] of Object.entries(toolToCommit)) effects[`mcp:${tool}`] = clone(byAction[commit])
  for (const [method, item] of Object.entries(pkg.capabilities.methods)) {
    if (!method.startsWith("mcp:") || item.class === "read") continue
    const tool = method.slice("mcp:".length)
    if (toolToCommit[tool] !== undefined) continue
    const target = GENERIC_TARGET(tool)
    effects[method] = {
      operation: `mcp.${tool}`,
      account: ACCOUNT,
      target,
      state: {
        path: ["mcpRecords"],
        identity: { account: ACCOUNT, tool, target },
        after: { account: ACCOUNT, tool, target, arguments: { id: target } },
      },
    }
  }
  return effects
}

function fixtureInputs(): Plain {
  return {
    status: {},
    accounts_list: {},
    accounts_add: { alias: "extra" },
    accounts_remove: { alias: "extra" },
    probe: { source: "pages" },
    events_list: { source: "pages", since: "2026-11-15", limit: 2 },
    calendar_agenda: { source: "calendar", from: "2026-11-20T00:00:00.000Z", to: "2026-11-30T00:00:00.000Z", time_zone: "Europe/London" },
    databases_read: { source: "databases" },
    comments_read: { source: "comments", page_id: "p-work-1" },
    users_read: { source: "users", limit: 50 },
    plan_revoke: {},
    plan_comment: { page_id: "p-work-1", markdown: "The migration notes read well." },
    plan_page_create: { title: "Migration retrospective", parent: { page_id: "p-work-1" }, content: "What went well, and what did not." },
    plan_page_update: { page_id: "p-work-1", command: "update_properties", properties: { title: "Queue migration notes, revised" } },
    plan_page_delete: { page_id: "p-work-1" },
    plan_page_move: { page_id: "p-work-2", new_parent: { page_id: "p-work-1" } },
    plan_page_duplicate: { page_id: "p-work-1" },
    plan_page_restore: { page_id: "p-work-trashed" },
    plan_meeting_note_create: { title: "Queue migration standup", content: "Decisions and owners." },
    plan_database_create: { parent_page_id: "p-work-1", title: "Migration tracker", description: "Tracks the queue migration." },
    plan_database_update: { data_source_id: "collection://tracker", title: "Queue tracker", description: "Updated tracker." },
    plan_view_create: { data_source_id: "collection://tracker", name: "Late", type: "table" },
    plan_calendar_create: {
      time_zone: "Europe/London",
      events: [
        {
          summary: "Queue migration sync",
          startTime: "2026-11-24T09:00:00.000Z",
          endTime: "2026-11-24T09:30:00.000Z",
          location: "Room 2",
          attendees: [{ email: "ana@example.com", displayName: "Ana Silva" }],
          calendar: { accountId: "cal-ana", calendarId: "cal-work" },
        },
      ],
    },
    plan_calendar_update: {
      time_zone: "Europe/London",
      updates: [{ accountId: "cal-ana", calendarId: "cal-work", eventId: "event-standup", eventSummary: "Queue migration standup", startTime: "2026-11-21T10:00:00.000Z", endTime: "2026-11-21T10:30:00.000Z" }],
    },
    plan_calendar_cancel: { events: [{ accountId: "cal-ana", calendarId: "cal-work", eventId: "event-review", eventSummary: "Launch review" }] },
  }
}

function fixtureSpec(): Plain {
  return {
    plugin: "notion",
    accounts: clone(ACCOUNTS),
    options: {},
    mcpStatus: { "notion-work": { status: "connected" }, "notion-personal": { status: "connected" } },
    state: initialState(),
    inputs: fixtureInputs(),
    expectedEffects: expectedEffects(),
    mcp: { tools: mcpTools(), call: mcpCall },
  }
}

function descriptorsFrozen(value: unknown, active = new Set<object>()): boolean {
  if (value === null || typeof value !== "object") return typeof value === "string" || typeof value === "boolean" || value === null || Number.isFinite(value)
  if (!Object.isFrozen(value) || active.has(value)) return false
  const array = Array.isArray(value)
  const keys = Reflect.ownKeys(value)
  if (array ? Object.getPrototypeOf(value) !== Array.prototype || keys.length !== value.length + 1 : ![Object.prototype, null].includes(Object.getPrototypeOf(value) as object)) return false
  active.add(value)
  const ok = keys.every((key) => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    if (!descriptor || descriptor.configurable || !("value" in descriptor) || descriptor.writable) return false
    if (array && key === "length") return !descriptor.enumerable
    if (array && (typeof key !== "string" || !/^(0|[1-9]\d*)$/.test(key) || Number(key) >= value.length)) return false
    return typeof key === "string" && descriptor.enumerable && descriptorsFrozen(descriptor.value, active)
  })
  active.delete(value)
  return ok
}

function validPublic(result: unknown, reference: Plain): boolean {
  if (!plain(result) || !descriptorsFrozen(result)) return false
  const allowed = new Set(["kind", "plugin", "accounts", "state", "inputs", "expectedEffects", "options", "mcpStatus", "uncertain"])
  const keys = Reflect.ownKeys(result)
  if (!keys.every((key) => typeof key === "string" && allowed.has(key))) return false
  if (result["kind"] !== reference["kind"]) return false
  if (!isDeepStrictEqual(result["plugin"], reference["plugin"])) return false
  if (!isDeepStrictEqual(result["accounts"], reference["accounts"])) return false
  if (!isDeepStrictEqual(result["state"], reference["state"])) return false
  if (!isDeepStrictEqual(result["inputs"], reference["inputs"])) return false
  if (!isDeepStrictEqual(result["expectedEffects"], reference["expectedEffects"])) return false
  if (Object.hasOwn(result, "options") && !isDeepStrictEqual(result["options"], reference["options"])) return false
  if (Object.hasOwn(result, "mcpStatus") && !isDeepStrictEqual(result["mcpStatus"], reference["mcpStatus"])) return false
  if (Object.hasOwn(result, "uncertain")) return false
  return true
}

/** Build the fixture from the caller's public factory, invoking that factory once with the sole spec argument. */
export function createFixture<T = unknown>(factory: FixtureFactory<T> = syntheticProviderFixture as unknown as FixtureFactory<T>): T {
  const spec = fixtureSpec()
  const reference: Plain = {
    kind: "synthetic-provider-fixture",
    plugin: spec["plugin"],
    accounts: clone(spec["accounts"]),
    state: clone(spec["state"]),
    inputs: clone(spec["inputs"]),
    expectedEffects: clone(spec["expectedEffects"]),
    options: clone(spec["options"]),
    mcpStatus: clone(spec["mcpStatus"]),
  }
  const result = factory(spec)
  if (!validPublic(result, reference)) {
    throw new Error("SYNTHETIC_FIXTURE_INVALID: the supplied factory returned a fixture that does not match the independent public reference")
  }
  return result
}
