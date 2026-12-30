/**
 * Routes for the raw Notion write tools that duplicate declared actions.
 *
 * Each raw tool name maps to its declared action id. The shared allowance resolves that id to the action's preview and
 * commit through the manifest, so a commit dispatches only its own fresh inner call id and direct raw calls follow the
 * same access rules as every other vendor tool.
 */
import type { McpActionRouteInput, McpCallClassification } from "@we-the-rebel-alliance/plugin-contract/register"
import { ACTIONS } from "./actions.ts"

/** Every raw Notion write a declared action also makes, mapped to that action's id. */
export const RAW_WRITE_ROUTES: Readonly<Record<string, McpActionRouteInput>> = Object.fromEntries(
  ACTIONS.map((action) => [action.tool, action.id]),
)

const DELETE_CALL: McpCallClassification = { class: "delete" }
const UPLOAD_WRITE_CALL: McpCallClassification = { class: "write" }
const UPLOAD_WRITE_TOOLS: ReadonlySet<string> = new Set([
  "notion-create-file-upload",
  "notion-create-attachment",
])
const DESTRUCTIVE_SCHEMA_SQL = /\b(?:DROP|ALTER)\b/i

const isPlain = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

function hasDestructiveSql(value: unknown): boolean {
  if (typeof value === "string") return DESTRUCTIVE_SCHEMA_SQL.test(value)
  if (Array.isArray(value)) return value.some((entry) => hasDestructiveSql(entry))
  return false
}

function dropsProperty(properties: unknown): boolean {
  return isPlain(properties) && Object.values(properties).some((value) => value === null)
}

/**
 * Per-call classification for Notion write tools that upload or attach external content or can also delete data:
 * `notion-create-file-upload` and `notion-create-attachment` stay `write`, while trashing a data source, dropping or
 * altering a column, removing a property, or removing files from a folder classify as `delete`.
 */
export function classifyNotionMcpCall(toolName: string, input: unknown): McpCallClassification | undefined {
  if (UPLOAD_WRITE_TOOLS.has(toolName)) return UPLOAD_WRITE_CALL
  if (!isPlain(input)) return undefined
  if (toolName === "notion-update-data-source") {
    if ((input["in_trash"] !== undefined && input["in_trash"] !== false) || hasDestructiveSql(input["statements"]) || dropsProperty(input["properties"])) {
      return DELETE_CALL
    }
    return undefined
  }
  if (toolName === "notion-update-folder") {
    if (typeof input["command"] === "string" && input["command"].trim().toLowerCase() === "remove_files") {
      return DELETE_CALL
    }
    return undefined
  }
  return undefined
}
