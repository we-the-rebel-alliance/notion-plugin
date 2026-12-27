import { randomUUID } from "node:crypto"
import type { Plugin } from "@opencode/plugin"
import { accountName, redactReason } from "@we-the-rebel-alliance/plugin-contract/accounts"
import { toolAction } from "@we-the-rebel-alliance/plugin-contract/access"
import type { Owner } from "@we-the-rebel-alliance/plugin-contract/manifest"
import type { McpActionAllowance } from "@we-the-rebel-alliance/plugin-contract/register"

/** The identity read, and the search the listing reads. */
const SELF_TOOL = "notion-get-self"
const SEARCH_TOOL = "notion-search"

/** The hosts an event's URL may name; any other URL is left out. The source's `urlHosts`. */
export const URL_HOSTS: readonly string[] = ["app.notion.com", "notion.so", "www.notion.so"]

const ID = /^[\w-]{1,128}$/
const ISO_WITH_ZONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:?\d{2})$/
const OWNER_LABEL_MAX = 200

/** The call facts the provider passes to OpenCode's MCP tool executor. */
interface CallContext {
  readonly sessionID: string
  readonly agent: string
  readonly messageID: string
  readonly id: string
  readonly signal: AbortSignal
  readonly progress: (update?: Readonly<Record<string, unknown>>) => Promise<void>
}

/** One page or database as `notion-search` lists it, with the time it was last edited. */
export interface Edited {
  readonly id: string
  /** Epoch milliseconds, to the minute. */
  readonly t: number
  readonly type: "page" | "database"
  readonly title: string
  readonly url: string | null
}

/** One search: what it listed that can be placed in time, and how many results it held in all. */
export interface Searched {
  readonly items: readonly Edited[]
  readonly count: number
  /** Results that could not be placed in time; a page answers a gap when any were dropped. */
  readonly malformed?: number
}

/**
 * What `notion-search` is asked for. The events walk asks for the last-edit sort, a whole-day range and one author
 * filter, all of which Notion applies only on a Business or Enterprise plan. A plain listing asks for none of them, so
 * it answers on every plan; it reads only what it can place in time and never depends on the vendor's order.
 */
export interface SearchRequest {
  readonly query: ""
  readonly sort?: "last_edited"
  readonly filters: {
    readonly last_edited_date_range?: { readonly start_date: string; readonly end_date?: string }
    readonly edited_by_user_ids?: readonly ["me"]
    readonly created_by_user_ids?: readonly ["me"]
  }
  readonly page_size: number
  readonly max_highlight_length: 0
}

/** Who is signed in to one alias: the user, and the workspace when the answer names it. */
export interface Identity {
  readonly owner: Owner
  /** The workspace's id and label, for `owner.orgs`; absent when the answer names no workspace. */
  readonly workspace?: { readonly id: string; readonly label: string }
}

/**
 * The exact resolved identity instance a cursor or plan is bound to: the workspace-specific issuer evidence this
 * connector has (or the provider's own namespace when no workspace is named) and the exact provider subject bytes.
 * Host-credential issuer verification remains the host/contract boundary; this tuple never widens authority.
 */
export function identityInstance(identity: Identity): { readonly issuer: string; readonly subject: string } {
  return {
    issuer: identity.workspace === undefined ? "notion" : `notion-workspace:${identity.workspace.id}`,
    subject: identity.owner.id,
  }
}

/** One alias's transport, as a handler uses it. Every call goes through the same MCP tool list. */
export interface NotionReader {
  identity(): Promise<Identity>
  search(request: SearchRequest): Promise<Searched>
  /**
   * One tool of the alias's server, by the vendor's own name, answered as its structured output or its JSON text. A
   * preview never calls it; a commit does, with the input its plan recorded. A write failure is reported as an
   * uncertain outcome, because the vendor may have applied it before its answer was lost.
   */
  call(tool: string, input: Readonly<Record<string, unknown>>, mode?: "read" | "write"): Promise<unknown>
}

/** The provider a handler is built with. */
export interface NotionProvider {
  reader(alias: string, call: CallContext): NotionReader
}

type HostTool = Awaited<ReturnType<Plugin.Context["tool"]["list"]>>[number]
type HostResult = Awaited<ReturnType<HostTool["execute"]>>

/** The dependencies of the real provider: OpenCode's tools, its MCP server states, and the aliases' names. */
export interface ProviderOptions {
  readonly tool: Pick<Plugin.Context["tool"], "list">
  readonly mcp: Pick<Plugin.Context["mcp"], "list">
  /** False for an alias whose server is not this plugin's, such as the user's own `notion` at another URL. */
  readonly owned: (alias: string) => boolean
  /** Shared allowance that admits one fresh inner call id for a declared action commit. */
  readonly allowance?: McpActionAllowance | undefined
}

const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)
const oneLine = (value: string) => value.replace(/\s+/g, " ").trim()

/** At most `max` characters, ending in `…` when cut, never splitting a surrogate pair. */
function cut(text: string, max: number): string {
  if (text.length <= max) return text
  let end = Math.max(0, max - 1)
  const code = text.charCodeAt(end - 1)
  if (end > 0 && code >= 0xd800 && code <= 0xdbff) end--
  return `${text.slice(0, end)}…`
}

/**
 * A refusal in the contract's form, raised by the provider and passed on by the register: any error carrying `code`,
 * `what` and `next` is read as itself, so the provider needs no contract class.
 */
class ProviderError extends Error {
  readonly code: string
  readonly what: string
  readonly next: string
  readonly retryAfterSec?: number
  constructor(code: string, what: string, next: string, retryAfterSec?: number) {
    super(`${code}: ${what.replace(/[.\s]+$/, "")}. Next step: ${next}`)
    this.name = "ProviderError"
    this.code = code
    this.what = what
    this.next = next
    if (retryAfterSec !== undefined) this.retryAfterSec = retryAfterSec
  }
}

/** An https link on one of Notion's hosts, without its query or fragment; null for anything else. */
export function notionUrl(value: unknown): string | null {
  if (typeof value !== "string") return null
  try {
    const url = new URL(value)
    return url.protocol === "https:" && URL_HOSTS.includes(url.hostname) ? `${url.origin}${url.pathname}` : null
  } catch {
    return null
  }
}

const failure = (code: string, what: string, next: string, retryAfterSec?: number) => new ProviderError(code, what, next, retryAfterSec)

/** The user's `notion` entry is another server, so no alias may call it. */
const serverConflict = () =>
  failure(
    "UNAVAILABLE",
    "The notion MCP server in this project is not Notion's, so this source does not call it",
    "Point mcp.servers.notion at the Notion MCP server URL or remove it, then call the method again.",
  )

const ownerUnknown = () =>
  failure("UNAVAILABLE", "Notion's notion-get-self did not name the signed-in user", "Run /notion status and sign in to Notion again if it shows a problem.")

/** The plan gate: Notion dropped the sort, the date filter or an author filter, so the listing would be other pages. */
const planMissing = () =>
  failure(
    "UNAVAILABLE",
    "Notion's search did not sort by last edit and filter it by creator or editor: it does that only for workspaces on the Business or Enterprise plan",
    "Use this source with a Business or Enterprise workspace; notion-get-tool-access names what this workspace's plan restricts.",
  )

const unreadable = (what: string) =>
  failure("UNAVAILABLE", `Notion's notion-search ${what}`, "Call events_list again with the same cursor; if it keeps failing, run /notion status.")

const MAX_REASON_SCAN = 4_096
const MAX_RETRY_AFTER_SEC = 86_400
const STRICT_DIGITS = /^\d+$/
const RATE_LIMIT_REASON =
  /rate[_ -]?limit|too many requests|\bhttp(?:\/\d(?:\.\d)?)?\s+429\b|(?:^|[{,;\s"'])(?:status(?:[_ -]?code)?|code|error)["']?\s*[:=]\s*["']?429\b|^(?:status|error)\s+429\b|\b429\s+(?:too\s+many\s+requests|retry[_ -]?after)\b|^429$/i
const RETRY_AFTER_KEY = /\b(?:retry[_ -]?after(?:[_ -]?seconds?|[_ -]?sec)?|retryAfter(?:Sec)?)/gi
const WEEKDAY_PREFIX = /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)$/i
const RETRY_AFTER_DURATION = /^(\d+)(?:\s*(ms|msec|msecs|millisecond|milliseconds|s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours))?$/i
const HTTP_DATE = /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun),\s+(\d{2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+(\d{4})\s+(\d{2}):(\d{2}):(\d{2})\s+GMT$/i
const ISO_DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/i
const MONTHS: Readonly<Record<string, number>> = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  oct: 9,
  nov: 10,
  dec: 11,
}

const clampRetryAfter = (seconds: number): number | undefined => {
  if (!Number.isSafeInteger(seconds) || seconds <= 0) return undefined
  return Math.min(seconds, MAX_RETRY_AFTER_SEC)
}

/** Parses an RFC 7231 HTTP-date strictly, rejecting V8 rollover dates like "31 Feb 2027" or "19:01:99 GMT". */
function parseHttpDate(value: string, now: number): number | undefined {
  const match = HTTP_DATE.exec(value)
  if (match === null) return undefined
  const day = Number(match[1])
  const month = MONTHS[match[2]!.toLowerCase()]
  const year = Number(match[3])
  const hour = Number(match[4])
  const minute = Number(match[5])
  const second = Number(match[6])
  if (month === undefined || hour > 23 || minute > 59 || second > 59 || day < 1 || day > 31) return undefined
  const target = Date.UTC(year, month, day, hour, minute, second)
  const check = new Date(target)
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month ||
    check.getUTCDate() !== day ||
    check.getUTCHours() !== hour ||
    check.getUTCMinutes() !== minute ||
    check.getUTCSeconds() !== second
  ) {
    return undefined
  }
  return clampRetryAfter(Math.ceil((target - now) / 1000))
}

/** Parses an ISO-8601 date-time with explicit timezone strictly, rejecting rolled calendar dates. */
function parseIsoDateTime(value: string, now: number): number | undefined {
  const match = ISO_DATE_TIME.exec(value)
  if (match === null) return undefined
  const year = Number(match[1])
  const month = Number(match[2]) - 1
  const day = Number(match[3])
  const hour = Number(match[4])
  const minute = Number(match[5])
  const second = Number(match[6])
  const zone = match[7]!
  if (month < 0 || month > 11 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) return undefined
  const check = new Date(Date.UTC(year, month, day, hour, minute, second))
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month || check.getUTCDate() !== day) return undefined
  if (zone !== "Z" && zone !== "z") {
    const offsetHour = Number(zone.slice(1, 3))
    const offsetMinute = Number(zone.slice(4, 6))
    if (offsetHour > 23 || offsetMinute > 59) return undefined
  }
  const target = Date.parse(value)
  if (Number.isNaN(target)) return undefined
  return clampRetryAfter(Math.ceil((target - now) / 1000))
}

/** Extracts the trimmed value token following a Retry-After key delimiter in linear time (no backtracking). */
function readRetryAfterValue(text: string, start: number): { readonly value: string; readonly nextIndex: number } | undefined {
  let index = start
  // Optional closing quote around a JSON key like `"retryAfterSec": "30"`.
  if (text[index] === '"' || text[index] === "'") index += 1
  const wsStart = index
  while (index < text.length && (text[index] === " " || text[index] === "\t")) index += 1
  const hasWhitespace = index > wsStart
  const delimiter = text[index]
  if (delimiter === ":" || delimiter === "=") {
    index += 1
    while (index < text.length && (text[index] === " " || text[index] === "\t")) index += 1
  } else if (!hasWhitespace) {
    return undefined
  }
  const quoted = text[index] === '"' || text[index] === "'" ? text[index] : undefined
  if (quoted !== undefined) index += 1
  const valueStart = index
  let sawDateComma = false
  while (index < text.length) {
    const ch = text[index]!
    if (quoted !== undefined) {
      if (ch === quoted) break
    } else if (ch === ",") {
      // Allow the single comma immediately following a 3-letter weekday prefix in an unquoted RFC 7231 HTTP-date.
      if (!sawDateComma && WEEKDAY_PREFIX.test(text.slice(valueStart, index))) {
        sawDateComma = true
        index += 1
        continue
      }
      break
    } else if (ch === ";" || ch === "}" || ch === "]" || ch === "\r" || ch === "\n" || ch === '"' || ch === "'") {
      break
    }
    index += 1
  }
  const nextIndex = quoted !== undefined && text[index] === quoted ? index + 1 : index
  let value = text.slice(valueStart, index).trim()
  // Strip a trailing full stop at sentence end without affecting decimals or version strings.
  if (value.endsWith(".") && !value.endsWith("..")) value = value.slice(0, -1).trim()
  return value.length === 0 ? undefined : { value, nextIndex }
}

/** Positive integer seconds parsed strictly from a bounded scan (4,096 chars), capped at 86,400 seconds. */
function retryAfterFromReason(reason: string, now: number = Date.now()): number | undefined {
  const bounded = reason.slice(0, MAX_REASON_SCAN)
  RETRY_AFTER_KEY.lastIndex = 0
  for (let match = RETRY_AFTER_KEY.exec(bounded); match !== null; match = RETRY_AFTER_KEY.exec(bounded)) {
    const extracted = readRetryAfterValue(bounded, match.index + match[0].length)
    if (extracted === undefined) continue
    // Advance past the scanned value so repeated keys stay linear even inside the bounded slice.
    if (extracted.nextIndex > RETRY_AFTER_KEY.lastIndex) RETRY_AFTER_KEY.lastIndex = extracted.nextIndex
    const { value } = extracted
    const httpDate = parseHttpDate(value, now)
    if (httpDate !== undefined) return httpDate
    if (HTTP_DATE.test(value)) continue
    const isoDate = parseIsoDateTime(value, now)
    if (isoDate !== undefined) return isoDate
    if (ISO_DATE_TIME.test(value)) continue
    const duration = RETRY_AFTER_DURATION.exec(value)
    if (duration === null) continue
    const raw = Number(duration[1])
    if (!Number.isSafeInteger(raw) || raw <= 0) continue
    const unit = duration[2]?.toLowerCase()
    if (unit === undefined || unit === "s" || unit === "sec" || unit === "secs" || unit === "second" || unit === "seconds") {
      return clampRetryAfter(raw)
    }
    if (unit === "ms" || unit === "msec" || unit === "msecs" || unit === "millisecond" || unit === "milliseconds") {
      return clampRetryAfter(Math.ceil(raw / 1000))
    }
    if (unit === "m" || unit === "min" || unit === "mins" || unit === "minute" || unit === "minutes") {
      return raw >= MAX_RETRY_AFTER_SEC / 60 ? MAX_RETRY_AFTER_SEC : clampRetryAfter(raw * 60)
    }
    if (unit === "h" || unit === "hr" || unit === "hrs" || unit === "hour" || unit === "hours") {
      return raw >= MAX_RETRY_AFTER_SEC / 3600 ? MAX_RETRY_AFTER_SEC : clampRetryAfter(raw * 3600)
    }
  }
  return undefined
}

/** Positive integer retry-after seconds attached directly to an upstream error object, capped at 86,400 seconds. */
function retryAfterFromError(error: unknown): number | undefined {
  if (!record(error)) return undefined
  for (const key of ["retryAfterSec", "retryAfter", "retry_after_seconds"] as const) {
    const raw = error[key]
    if (typeof raw === "number") {
      const clamped = clampRetryAfter(raw)
      if (clamped !== undefined) return clamped
    } else if (typeof raw === "string" && STRICT_DIGITS.test(raw)) {
      const clamped = clampRetryAfter(Number(raw))
      if (clamped !== undefined) return clamped
    }
  }
  return undefined
}

function safeJsonText(value: unknown): string | undefined {
  try {
    return JSON.stringify(value)
  } catch {
    return undefined
  }
}

/** Text carried inside an MCP error result payload, capped for linear rate-limit scanning. */
function errorResultText(result: unknown): string {
  if (!record(result)) return ""
  const parts: string[] = []
  let length = 0
  const push = (text: string) => {
    if (length >= MAX_REASON_SCAN || text.length === 0) return
    const separator = parts.length > 0 ? 1 : 0
    const remaining = MAX_REASON_SCAN - length - separator
    if (remaining <= 0) return
    const slice = text.slice(0, remaining)
    parts.push(slice)
    length += separator + slice.length
  }
  if (typeof result["output"] === "string") push(result["output"])
  else if (record(result["output"])) {
    const text = safeJsonText(result["output"])
    if (text !== undefined) push(text)
  }
  if (record(result["structuredContent"])) {
    const text = safeJsonText(result["structuredContent"])
    if (text !== undefined) push(text)
  }
  if (typeof result["content"] === "string") push(result["content"])
  else if (Array.isArray(result["content"])) {
    for (const part of result["content"]) {
      if (record(part) && part["type"] === "text" && typeof part["text"] === "string") push(part["text"])
      if (length >= MAX_REASON_SCAN) break
    }
  }
  return parts.join(" ").slice(0, MAX_REASON_SCAN)
}

/**
 * Notion's own failure, as the contract's code. A read may be retried after waiting; a write that failed after dispatch
 * is an uncertain outcome, so its next step asks the person to inspect Notion before planning another change. A
 * permission refusal is a `Tool.Error` that carries a cause.
 */
function upstreamFailed(tool: string, reason: string, mode: "read" | "write" = "read", explicitRetryAfterSec?: number): ProviderError {
  const limited = RATE_LIMIT_REASON.test(reason.slice(0, MAX_REASON_SCAN)) || explicitRetryAfterSec !== undefined
  if (limited) {
    const retryAfterSec = explicitRetryAfterSec ?? retryAfterFromReason(reason)
    const wait = retryAfterSec !== undefined ? `Wait ${retryAfterSec} seconds` : "Wait"
    return failure(
      "RATE_LIMITED",
      `Notion's ${tool} answered rate_limited`,
      mode === "write"
        ? `${wait}, then check in Notion whether the change was applied before planning another change; do not repeat the write automatically.`
        : `${wait}, then call it again with the same input; make fewer calls at once.`,
      retryAfterSec,
    )
  }
  if (mode === "write") {
    return failure(
      "UNAVAILABLE",
      `Notion's ${tool} failed after the request may have reached Notion: ${redactReason(reason)}`,
      "Check the page, database or event in Notion to see whether the change was applied before planning another change; do not repeat the write automatically, then run /notion status if it keeps failing.",
    )
  }
  return failure("UNAVAILABLE", `Notion's ${tool} failed: ${redactReason(reason)}`, "Call the method again; if it keeps failing, run /notion status.")
}

/** The server's state when a Notion tool is not listed, as the contract's code and a next step. */
function connectionFailure(status: string | undefined, tool: string, alias: string): ProviderError {
  if (status === "needs_auth" || status === "needs_client_registration") {
    const server = accountName("notion", alias)
    return failure("NEEDS_SIGN_IN", `The ${alias} account is not signed in to Notion`, `Open /mcps, choose ${server} and sign in, or run: opencode mcp auth ${server}`)
  }
  if (status === "connected") return failure("UNAVAILABLE", `The Notion server for ${alias} does not list ${tool}`, "Run /notion status; a workspace connection lists only the tools its admin chose.")
  const state = status === undefined ? "is not registered" : status === "pending" ? "is still connecting" : status === "disabled" ? "is disabled" : "could not connect"
  return failure("UNAVAILABLE", `The Notion server for ${alias} ${state}`, "Run /notion status, follow its next step, then call the method again.")
}

/** Structural equality for JSON values: object key order is ignored, array order is not. */
function sameJson(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false
    return left.every((value, index) => sameJson(value, right[index]))
  }
  if (record(left) && record(right)) {
    const leftKeys = Object.keys(left)
    const rightKeys = Object.keys(right)
    if (leftKeys.length !== rightKeys.length) return false
    return leftKeys.every((key) => Object.hasOwn(right, key) && sameJson(left[key], right[key]))
  }
  return false
}

function parsedText(text: string): { readonly ok: true; readonly value: unknown } | { readonly ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) as unknown }
  } catch {
    return { ok: false }
  }
}

/**
 * A tool's answer: its structured output (`output` or MCP `structuredContent`), or the JSON its text holds. When both
 * structured output and text are present they must agree; an empty, error, malformed or inconsistent answer is
 * undefined, so a write becomes an explicit uncertain outcome rather than a claimed success.
 */
export function answerOf(result: unknown): unknown {
  if (!record(result)) return undefined
  if (result["isError"] === true) return undefined
  const output = result["output"]
  const outputStructured = output !== undefined && output !== null && typeof output !== "string" ? output : undefined
  const structuredContent = result["structuredContent"]
  if (outputStructured !== undefined && structuredContent !== undefined && !sameJson(outputStructured, structuredContent)) {
    return undefined
  }
  const payload = structuredContent !== undefined ? structuredContent : outputStructured
  const contentText =
    typeof result["content"] === "string"
      ? result["content"]
      : Array.isArray(result["content"])
        ? result["content"].flatMap((part) => (record(part) && part.type === "text" && typeof part.text === "string" ? [part.text] : [])).join("\n")
        : ""
  const outputText = typeof output === "string" ? output : ""
  if (payload !== undefined) {
    for (const text of [contentText, outputText]) {
      if (text.trim() === "") continue
      const parsed = parsedText(text)
      if (!parsed.ok || !sameJson(parsed.value, payload)) return undefined
    }
    return payload
  }
  const texts = [outputText, contentText].filter((text) => text.trim() !== "")
  if (texts.length === 0) return undefined
  const parsed = texts.map(parsedText)
  const first = parsed[0]!
  if (!first.ok) return undefined
  for (const other of parsed.slice(1)) {
    if (!other.ok || !sameJson(first.value, other.value)) return undefined
  }
  return first.value
}

/**
 * The identity in a notion-get-self answer: `user.id` is the owner, `notion:` and the id; `workspace.id` and its name
 * are the organisation a consumer can check. Undefined when the user id is missing.
 */
function identityOf(answer: unknown): Identity | undefined {
  if (!record(answer) || !record(answer["user"])) return undefined
  const user = answer["user"]
  const id = user["id"]
  if (typeof id !== "string" || !ID.test(id)) return undefined
  const named = typeof user["name"] === "string" ? oneLine(user["name"]) : ""
  const workspace = record(answer["workspace"]) ? answer["workspace"] : undefined
  const workspaceId = workspace !== undefined && typeof workspace["id"] === "string" && ID.test(workspace["id"]) ? workspace["id"] : undefined
  const workspaceName = workspace !== undefined && typeof workspace["name"] === "string" ? oneLine(workspace["name"]) : ""
  return {
    owner: { id: `notion:${id}`, label: cut(named || id, OWNER_LABEL_MAX) },
    ...(workspaceId === undefined ? {} : { workspace: { id: workspaceId, label: cut(workspaceName || workspaceId, OWNER_LABEL_MAX) } }),
  }
}

/**
 * A notion-search answer, read. A notice that the plan dropped the sort, the date filter or an author filter, or that
 * no search ran, is the plan refusal; an answer in another shape, or one not ordered by last edit, is UNAVAILABLE. A
 * result with no id or edit time cannot be placed in time, so it is left out, and still counts toward the 50.
 */
function readSearch(answer: unknown, sorted = true): Searched {
  if (!record(answer)) throw unreadable("answered in a shape this plugin does not read")
  const notices = Array.isArray(answer["notices"]) ? answer["notices"].filter((notice): notice is string => typeof notice === "string") : []
  // A sorted events walk needs the plan's sort and filters; a plain listing asked for neither and must not refuse.
  if (sorted && notices.some((notice) => /\bsort\b|last_edited|created_by|edited_by|\bomitted\b|\bignored\b|no search was run/i.test(notice))) throw planMissing()
  if (answer["type"] !== undefined && answer["type"] !== "workspace_search") throw unreadable(`answered a ${String(answer["type"]).slice(0, 40)} search, not a workspace search`)
  if (!Array.isArray(answer["results"])) throw unreadable("answered no results list")
  const items: Edited[] = []
  let malformed = 0
  for (const result of answer["results"]) {
    if (!record(result)) {
      malformed += 1
      continue
    }
    const { id, timestamp, type, title } = result
    if (typeof id !== "string" || !ID.test(id) || typeof timestamp !== "string" || !ISO_WITH_ZONE.test(timestamp)) {
      malformed += 1
      continue
    }
    const t = Date.parse(timestamp)
    if (Number.isNaN(t) || (type !== "page" && type !== "database")) {
      malformed += 1
      continue
    }
    items.push({ id: id.toLowerCase(), t, type, title: typeof title === "string" ? title : "", url: notionUrl(result["url"]) })
  }
  if (sorted) {
    for (let index = 1; index < items.length; index++) {
      if (items[index]!.t > items[index - 1]!.t) throw unreadable("did not list its results by last edit, newest first")
    }
  }
  return { items, count: answer["results"].length, malformed }
}

/** A Tool.Error from OpenCode's executor with no cause: Notion's own failure, not a permission refusal. */
const upstream = (error: unknown): error is Error => error instanceof Error && (error as { _tag?: unknown })._tag === "Tool.Error" && (error as { error?: unknown }).error === undefined
/** A Tool.Error with a cause: the host's permission check refused the MCP call. */
const permission = (error: unknown): error is Error => error instanceof Error && (error as { _tag?: unknown })._tag === "Tool.Error" && (error as { error?: unknown }).error !== undefined

/**
 * The real provider: every read goes through OpenCode's executor for the alias's MCP tool, so the session's rules, the
 * account's server and its sign-in all apply. The tool list is read once per handler call and shared by every search.
 */
export function createProvider(options: ProviderOptions): NotionProvider {
  return {
    reader(alias, call) {
      let tools: Promise<readonly HostTool[]> | undefined
      const list = () => (tools ??= options.tool.list())
      const server = accountName("notion", alias)

      const run = async (tool: string, input: Record<string, unknown>, mode: "read" | "write" = "read"): Promise<unknown> => {
        call.signal.throwIfAborted()
        if (!options.owned(alias)) throw serverConflict()
        const entries = await list()
        const name = toolAction(server, tool)
        const entry = entries.find((candidate) => candidate.id === name)
        if (entry === undefined) {
          const state = (await options.mcp.list()).data.find((candidate) => candidate.name === server)?.status
          throw connectionFailure(state?.status, tool, alias)
        }
        const innerId = `call_${randomUUID()}`
        const release = options.allowance?.dispatch(innerId, name)
        try {
          const result: HostResult = await entry.execute(input as never, { ...call, id: innerId } as never)
          if (record(result) && result["isError"] === true) {
            const text = errorResultText(result).slice(0, MAX_REASON_SCAN)
            if (RATE_LIMIT_REASON.test(text)) throw upstreamFailed(tool, text, mode)
          }
          const answer = answerOf(result)
          if (mode === "write" && answer === undefined) {
            throw upstreamFailed(tool, "returned an empty, error or unreadable result", "write")
          }
          return answer
        } catch (error) {
          if (!options.owned(alias)) throw serverConflict()
          if (permission(error)) throw failure("PERMISSION_DENIED", `The ${alias} account may not read ${tool}`, "Ask the person to allow this account's Notion tool, then call the method again.")
          if (upstream(error)) {
            const status = record(error) ? error["status"] : undefined
            const retryAfter = retryAfterFromError(error)
            const bounded = error.message.slice(0, MAX_REASON_SCAN)
            const message = status === 429 && !RATE_LIMIT_REASON.test(bounded) ? `HTTP 429 ${bounded}` : error.message
            throw upstreamFailed(tool, message, mode, retryAfter)
          }
          throw error
        } finally {
          release?.()
        }
      }

      return {
        async identity() {
          const answer = await run(SELF_TOOL, {})
          const identity = identityOf(answer)
          if (identity === undefined) throw ownerUnknown()
          return identity
        },
        async search(request) {
          return readSearch(await run(SEARCH_TOOL, request as unknown as Record<string, unknown>), request.sort === "last_edited")
        },
        async call(tool, input, mode) {
          return run(tool, input as Record<string, unknown>, mode)
        },
      }
    },
  }
}
