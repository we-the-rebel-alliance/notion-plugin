import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, test } from "vitest"
import { accountsOf, resolveAccount } from "@we-the-rebel-alliance/plugin-contract/accounts"
import { checkManifest, hostInRange, sourceCategoryOf } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { MAX_BYTES as CALENDAR_MAX_BYTES, OPERATION as CALENDAR_OPERATION } from "../../src/handlers/calendar.ts"
import { MAX_BYTES as DATABASES_MAX_BYTES, OPERATIONS as DATABASES_OPERATIONS } from "../../src/handlers/databases.ts"
import { MAX_BYTES } from "../../src/handlers/events.ts"
import { URL_HOSTS } from "../../src/provider/notion.ts"
import { manifest } from "../../src/manifest.ts"
import { HOST_VERSION } from "../support/host-version.ts"

const root = join(import.meta.dirname, "..", "..")
const classCount = (name: string) => Object.values(manifest.methods).filter((method) => method.class === name).length
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
  version: string
  private?: boolean
  publishConfig?: unknown
}

describe("the capabilities manifest", () => {
  test("ships at 0.0.12, stays private and runs every write through Notion's own server", () => {
    expect(pkg.version).toBe("0.0.12")
    expect(pkg.private).toBe(true)
    expect(pkg.publishConfig).toBeUndefined()

    // Eight typed actions beside the local revoke, each a preview and a commit that calls one vendor tool. Notion's
    // own server still runs the call, so the plugin holds no credential and speaks no HTTP.
    const ACTION_IDS = [
      "notion.revoke",
      "notion.comment",
      "notion.page-create",
      "notion.page-update",
      "notion.page-delete",
      "notion.meeting-note-create",
      "notion.calendar-create",
      "notion.calendar-update",
      "notion.calendar-cancel",
    ]
    expect(manifest.actions.map((action) => action.id)).toEqual(ACTION_IDS)
    for (const action of manifest.actions) {
      expect(manifest.methods[action.preview]).toMatchObject({ class: "read" })
      expect(manifest.methods[action.preview]?.plans).toBe(true)
      expect(manifest.methods[action.commit]?.commits).toBe(action.preview)
      expect(manifest.methods[action.commit]?.class).not.toBe("read")
    }

    // Every commit's own write is the vendor's tool, named in its operations, and no other method writes by hand.
    const ownWrites = Object.entries(manifest.methods).filter(([name, method]) => !name.startsWith("mcp:") && method.class !== "read")
    expect(ownWrites.map(([name]) => name).sort()).toEqual(["commit_calendar_cancel", "commit_calendar_create", "commit_calendar_update", "commit_comment", "commit_meeting_note_create", "commit_page_create", "commit_page_delete", "commit_page_update", "revoke"])
    for (const [name, method] of ownWrites) {
      if (name === "revoke") continue
      expect(method.operations).toHaveLength(1)
      expect(String(method.operations?.[0]).startsWith("notion-")).toBe(true)
    }
  })

  test("validates, with the settled summary and host range", () => {
    expect(checkManifest(manifest)).toMatchObject({ ok: true })
    expect(manifest.plugin.summary.length).toBeLessThanOrEqual(400)
    expect(manifest.plugin.summary).not.toContain("\n")
    expect(manifest.plugin.host).toEqual({ opencode: ">=2.5.1 <2.7.0", tested: ["2.6.4", "2.5.1"] })
    expect(hostInRange(HOST_VERSION)).toBe(true)
    expect(hostInRange("2.5.1")).toBe(true)
    expect(hostInRange("2.7.0")).toBe(false)
    expect(manifest.accounts).toEqual({
      via: "mcp",
      profile: { $ref: "#/options/properties/accounts/additionalProperties" },
      owner: "notion",
    })
  })

  test("classifies the 79 pass-through tools and the 24 own methods", () => {
    expect(Object.keys(manifest.methods)).toHaveLength(103)
    expect(Object.keys(manifest.methods).filter((method) => method.startsWith("mcp:"))).toHaveLength(79)
    expect(classCount("read")).toBe(53)
    expect(classCount("write")).toBe(23)
    expect(classCount("send")).toBe(10)
    expect(classCount("share")).toBe(1)
    expect(classCount("delete")).toBe(7)
    expect(classCount("export")).toBe(3)
    expect(classCount("admin")).toBe(6)
    expect(manifest.methods["mcp:notion-move-pages"]).toMatchObject({ class: "share", accounts: "none" })
    expect(manifest.methods["mcp:notion-restore-version"]).toMatchObject({ class: "delete" })
    expect(manifest.methods["mcp:notion-calendar-cancel-events"]).toMatchObject({ class: "delete" })
    expect(manifest.methods["mcp:notion-connector-search"]).toMatchObject({ class: "read", effect: "ask" })
    expect(manifest.methods["mcp:notion-ai-search"]).toMatchObject({ class: "read" })
    expect(manifest.methods["mcp:notion-ai-search"]?.effect).toBeUndefined()
    expect(Object.entries(manifest.methods).filter(([, method]) => method.accounts === "optional").map(([name]) => name)).toEqual([
      "probe",
      "events_list",
      "plan_revoke",
      "revoke",
      ...manifest.actions.filter((action) => action.id !== "notion.revoke").flatMap((action) => [action.preview, action.commit]),
      "calendar_agenda",
      "databases_read",
    ])
    expect(Object.entries(manifest.methods).filter(([, method]) => method.effect === "ask").map(([name]) => name).sort()).toEqual([
      "mcp:notion-calendar-list-contacts",
      "mcp:notion-calendar-list-coworkers-events",
      "mcp:notion-connector-search",
      "mcp:notion-get-users",
      "mcp:notion-list-private-pages",
      "mcp:notion-list-session-events",
      "mcp:notion-memory-search",
      "mcp:notion-query-sessions",
      "mcp:notion-read-session-event",
      "mcp:notion-search-sessions",
      "revoke",
    ])
  })

  test("declares one events source, the calendar and databases snapshots, and the two bus events", () => {
    expect(manifest.sources.map((source) => source.id)).toEqual(["notion.pages", "notion.calendar", "notion.databases"])
    const [pages, calendar, databases] = manifest.sources
    expect(pages).toEqual({
      id: "notion.pages",
      kind: "events",
      reads: "doc",
      method: "events_list",
      input: { source: "pages" },
      service: { id: "notion.pages", label: "Notion pages" },
      operations: ["notion-get-self", "notion-search"],
      cadence: { suggestMinutes: 10 },
      private: true,
      cost: { class: "free" },
      maxBytes: 65536,
      urlHosts: ["app.notion.com", "notion.so", "www.notion.so"],
    })
    expect(pages?.urlHosts).toEqual([...URL_HOSTS])
    expect(pages?.maxBytes).toBe(MAX_BYTES)

    expect(calendar).toEqual({
      id: "notion.calendar",
      kind: "snapshot",
      category: "calendar",
      output: "agenda",
      method: "calendar_agenda",
      input: { source: "calendar" },
      service: { id: "notion.calendar", label: "Notion calendar" },
      operations: ["notion-calendar-list-events"],
      signals: ["bus"],
      private: true,
      cost: { class: "free" },
      maxBytes: 65536,
    })
    expect(calendar?.maxBytes).toBe(CALENDAR_MAX_BYTES)
    expect(calendar?.operations).toEqual([CALENDAR_OPERATION])

    // The databases snapshot declares the category the pages source resolves to, so a consumer binds them alike.
    expect(databases?.kind).toBe("snapshot")
    expect(databases?.output).toBe("table")
    expect(databases?.method).toBe("databases_read")
    expect(databases?.input).toEqual({ source: "databases" })
    expect(databases?.category).toBe("document")
    expect(databases?.operations).toEqual([DATABASES_OPERATIONS[0], DATABASES_OPERATIONS[1]])
    expect(databases?.maxBytes).toBe(DATABASES_MAX_BYTES)

    // Every snapshot's category is the one the contract settles for it, declared or derived.
    for (const source of manifest.sources) expect(sourceCategoryOf(source)).toBeDefined()
    expect(sourceCategoryOf(pages!)).toBe("document")
    expect(sourceCategoryOf(calendar!)).toBe("calendar")
    expect(sourceCategoryOf(databases!)).toBe("document")

    expect(manifest.events).toEqual({ changed: {}, account: {} })
  })

  test("takes two empty profiles and refuses a missing or unknown alias", () => {
    const plan = accountsOf(manifest, { accounts: { work: {}, personal: {} } })
    expect(plan.ok).toBe(true)
    if (!plan.ok) return
    expect(plan.value.accounts.map((account) => account.alias)).toEqual(["work", "personal"])
    expect(resolveAccount(plan.value.accounts, {})).toMatchObject({ ok: false, code: "ACCOUNT_REQUIRED" })
    expect(resolveAccount(plan.value.accounts, { account: "nobodyhere" })).toMatchObject({ ok: false, code: "ACCOUNT_UNKNOWN" })
    expect(resolveAccount(plan.value.accounts, { account: "work" })).toEqual({ ok: true, alias: "work" })
  })

  test("has skill descriptions within the fixed-context budget", () => {
    for (const name of ["notion", "notion-write"]) {
      const text = readFileSync(join(root, "skills", name, "SKILL.md"), "utf8")
      const description = /^description:\s*(.+)$/m.exec(text)?.[1] ?? ""
      expect(description.length).toBeGreaterThan(0)
      expect(description.length).toBeLessThanOrEqual(300)
      expect(text).not.toMatch(/\bnotion(?:-[a-z0-9]+)?_[a-z]/)
    }
  })
})
