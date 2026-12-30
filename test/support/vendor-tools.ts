import type { ProviderOptions } from "../../src/provider/notion.ts"

/** The 79 Notion MCP vendor tools the manifest passes through, independent of the manifest copy. */
export const VENDOR_TOOLS = [
  "notion-ai-search",
  "notion-calendar-cancel-events",
  "notion-calendar-create-events",
  "notion-calendar-list-calendar-resources",
  "notion-calendar-list-calendars",
  "notion-calendar-list-contacts",
  "notion-calendar-list-coworkers-events",
  "notion-calendar-list-events",
  "notion-calendar-update-events",
  "notion-complete-mcp-setup",
  "notion-connector-search",
  "notion-convert-page-to-skill",
  "notion-convert-to-meetings-database",
  "notion-create-attachment",
  "notion-create-comment",
  "notion-create-database",
  "notion-create-file-upload",
  "notion-create-folder",
  "notion-create-meeting-note",
  "notion-create-pages",
  "notion-create-suggested-edit",
  "notion-create-view",
  "notion-delete-comment",
  "notion-delete-databases",
  "notion-delete-pages",
  "notion-download-attachment",
  "notion-download-skill",
  "notion-duplicate-page",
  "notion-fetch",
  "notion-get-async-task",
  "notion-get-comments",
  "notion-get-enabled-skills",
  "notion-get-file-download-urls",
  "notion-get-groups",
  "notion-get-self",
  "notion-get-session-status",
  "notion-get-setup-guide",
  "notion-get-sidebar-tabs",
  "notion-get-suggested-edit",
  "notion-get-teams",
  "notion-get-tool-access",
  "notion-get-users",
  "notion-get-version-changes",
  "notion-link-meeting-note-to-calendar-event",
  "notion-list-favorite-pages",
  "notion-list-page-backlinks",
  "notion-list-private-pages",
  "notion-list-recent-pages",
  "notion-list-session-events",
  "notion-list-shared-pages",
  "notion-memory-search",
  "notion-move-pages",
  "notion-query-data-sources",
  "notion-query-meeting-notes",
  "notion-query-multiple-data-sources",
  "notion-query-sessions",
  "notion-read-session-event",
  "notion-resolve-suggested-edit",
  "notion-restore-pages",
  "notion-restore-version",
  "notion-search",
  "notion-search-agents",
  "notion-search-sessions",
  "notion-send-message-to-session",
  "notion-set-comment-reaction",
  "notion-set-discussion-resolved",
  "notion-spawn-session",
  "notion-stop-session",
  "notion-update-comment",
  "notion-update-data-source",
  "notion-update-folder",
  "notion-update-page",
  "notion-update-page-favorites",
  "notion-update-sidebar-tabs",
  "notion-update-skill-settings",
  "notion-update-view",
  "notion-upload-skill",
  "notion-view-version",
  "notion-wait-session",
] as const

/** The vendor reads whose results are most sensitive, classified individually like every other tool. */
export const SENSITIVE_READS = [
  "notion-calendar-list-contacts",
  "notion-calendar-list-coworkers-events",
  "notion-connector-search",
  "notion-get-users",
  "notion-list-private-pages",
  "notion-list-session-events",
  "notion-memory-search",
  "notion-query-sessions",
  "notion-read-session-event",
  "notion-search-sessions",
] as const

interface VendorCall {
  readonly alias: string
  readonly server: string
  readonly tool: string
  readonly input: unknown
}

interface SyntheticVendor {
  readonly tool: ProviderOptions["tool"]
  readonly mcp: ProviderOptions["mcp"]
  readonly calls: VendorCall[]
}

const serverOf = (alias: string) => (alias === "default" ? "notion" : `notion-${alias}`)

/**
 * A synthetic alias-bound MCP boundary: every alias server exposes the same 79 vendor tools by their OpenCode action
 * names, and each executor records the alias server that ran it. No network, no credential and no real account.
 */
export function createSyntheticVendor(
  aliases: readonly string[] = ["work", "personal", "default"],
  options: { readonly status?: Readonly<Record<string, string>>; readonly omit?: Readonly<Record<string, readonly string[]>> } = {},
): SyntheticVendor {
  const calls: VendorCall[] = []
  const entries: { id: string; name: string; execute: (input: unknown) => Promise<unknown> }[] = []
  const statuses: { name: string; status: { status: string } }[] = []
  for (const alias of aliases) {
    const server = serverOf(alias)
    const status = options.status?.[alias] ?? "connected"
    statuses.push({ name: server, status: { status } })
    if (status !== "connected") continue
    const omitted = new Set(options.omit?.[alias] ?? [])
    for (const tool of VENDOR_TOOLS) {
      if (omitted.has(tool)) continue
      entries.push({
        id: `${server}_${tool.replace(/[^A-Za-z0-9_-]/g, "_")}`,
        name: tool,
        execute: async (input) => {
          calls.push({ alias, server, tool, input })
          return { output: { ok: true, alias, server, tool, echo: input } }
        },
      })
    }
  }
  return {
    tool: { list: async () => entries as never } as unknown as ProviderOptions["tool"],
    mcp: { list: async () => ({ data: statuses }) } as unknown as ProviderOptions["mcp"],
    calls,
  }
}
