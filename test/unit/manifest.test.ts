import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, test } from "vitest"
import { accountsOf, resolveAccount } from "@we-the-rebel-alliance/plugin-contract/accounts"
import { checkManifest, consentHash, consentProjection, hostInRange, manifestHash, sourceCategoryOf } from "@we-the-rebel-alliance/plugin-contract/manifest"
import {
  ISO_TIME_PATTERN,
  MAX_BYTES as CALENDAR_MAX_BYTES,
  OPERATION as CALENDAR_OPERATION,
  TIME_ZONE_PATTERN,
} from "../../src/handlers/calendar.ts"
import {
  DATABASE_PATTERN,
  MAX_BYTES as DATABASES_MAX_BYTES,
  OPERATIONS as DATABASES_OPERATIONS,
} from "../../src/handlers/databases.ts"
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
  test("ships at 0.0.14, stays private and runs every write through Notion's own server", () => {
    expect(pkg.version).toBe("0.0.14")
    expect(pkg.private).toBe(true)
    expect(pkg.publishConfig).toBeUndefined()

    // Fourteen typed actions beside the local revoke, each a preview and a commit that calls one vendor tool. Notion's
    // own server still runs the call, so the plugin holds no credential and speaks no HTTP.
    const ACTION_IDS = [
      "notion.revoke",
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
    ]
    expect(manifest.actions.map((action) => action.id)).toEqual(ACTION_IDS)
    for (const action of manifest.actions) {
      expect(manifest.methods[action.preview]).toMatchObject({ class: "read" })
      expect(manifest.methods[action.preview]?.plans).toBe(true)
      expect(manifest.methods[action.commit]?.commits).toBe(action.preview)
      expect(manifest.methods[action.commit]?.class).not.toBe("read")
    }

    // Every commit declares its identity recheck, any calendar revalidation read, and its one vendor write tool.
    const ownWrites = Object.entries(manifest.methods).filter(([name, method]) => !name.startsWith("mcp:") && method.class !== "read")
    expect(ownWrites.map(([name]) => name).sort()).toEqual(["accounts_add", "accounts_remove", "commit_calendar_cancel", "commit_calendar_create", "commit_calendar_update", "commit_comment", "commit_database_create", "commit_database_update", "commit_meeting_note_create", "commit_page_create", "commit_page_delete", "commit_page_duplicate", "commit_page_move", "commit_page_restore", "commit_page_update", "commit_view_create", "revoke"])
    const expectedCommitOperations: Readonly<Record<string, readonly string[]>> = {
      commit_comment: ["notion-get-self", "notion-create-comment"],
      commit_page_create: ["notion-get-self", "notion-create-pages"],
      commit_page_update: ["notion-get-self", "notion-update-page"],
      commit_page_delete: ["notion-get-self", "notion-delete-pages"],
      commit_page_move: ["notion-get-self", "notion-move-pages"],
      commit_page_duplicate: ["notion-get-self", "notion-duplicate-page"],
      commit_page_restore: ["notion-get-self", "notion-restore-pages"],
      commit_meeting_note_create: ["notion-get-self", "notion-create-meeting-note"],
      commit_database_create: ["notion-get-self", "notion-create-database"],
      commit_database_update: ["notion-get-self", "notion-update-data-source"],
      commit_view_create: ["notion-get-self", "notion-create-view"],
      commit_calendar_create: ["notion-get-self", "notion-calendar-list-calendars", "notion-calendar-create-events"],
      commit_calendar_update: ["notion-get-self", "notion-calendar-list-events", "notion-calendar-update-events"],
      commit_calendar_cancel: ["notion-get-self", "notion-calendar-list-events", "notion-calendar-cancel-events"],
    }
    for (const [name, method] of ownWrites) {
      if (name === "revoke" || name === "accounts_add" || name === "accounts_remove") continue
      expect(method.operations, name).toEqual(expectedCommitOperations[name])
    }
    expect(manifest.methods["plan_comment"]?.operations).toEqual(["notion-get-self"])
    expect(manifest.methods["plan_calendar_create"]?.operations).toEqual(["notion-get-self", "notion-calendar-list-calendars"])
    expect(manifest.methods["plan_calendar_update"]?.operations).toEqual(["notion-get-self", "notion-calendar-list-events"])
    expect(manifest.methods["plan_calendar_cancel"]?.operations).toEqual(["notion-get-self", "notion-calendar-list-events"])
    for (const name of ["plan_page_move", "plan_page_duplicate", "plan_page_restore", "plan_database_create", "plan_database_update", "plan_view_create"]) {
      expect(manifest.methods[name]?.operations, name).toEqual(["notion-get-self"])
    }
  })

  test("validates, with the settled summary and host range", () => {
    expect(checkManifest(manifest)).toMatchObject({ ok: true })
    expect(manifest.plugin.summary.length).toBeLessThanOrEqual(400)
    expect(manifest.plugin.summary).not.toContain("\n")
    expect(manifest.version).toBe(2)
    expect(manifest.plugin.host).toEqual({ opencode: "2.6.7", tested: [] })
    expect(HOST_VERSION).toBe("2.6.7")
    expect(hostInRange(HOST_VERSION)).toBe(true)
    expect(hostInRange("2.6.4")).toBe(false)
    expect(hostInRange("2.5.1")).toBe(false)
    expect(hostInRange("2.7.0")).toBe(false)
    expect(checkManifest({ ...manifest, version: 1 }).ok).toBe(false)
    expect(checkManifest({ ...manifest, version: "2" }).ok).toBe(false)
    expect(manifest.accounts).toEqual({
      via: "mcp",
      profile: { $ref: "#/options/properties/accounts/additionalProperties" },
      owner: "notion",
    })
  })

  test("classifies the 79 pass-through tools and the 40 own methods", () => {
    expect(Object.keys(manifest.methods)).toHaveLength(119)
    expect(Object.keys(manifest.methods).filter((method) => method.startsWith("mcp:"))).toHaveLength(79)
    expect(classCount("read")).toBe(61)
    expect(classCount("write")).toBe(28)
    expect(classCount("send")).toBe(10)
    expect(classCount("share")).toBe(2)
    expect(classCount("delete")).toBe(7)
    expect(classCount("export")).toBe(3)
    expect(classCount("admin")).toBe(8)
    expect(manifest.methods["mcp:notion-move-pages"]).toMatchObject({ class: "share", accounts: "none" })
    expect(manifest.methods["mcp:notion-restore-version"]).toMatchObject({ class: "delete" })
    expect(manifest.methods["mcp:notion-calendar-cancel-events"]).toMatchObject({ class: "delete" })
    expect(manifest.methods["mcp:notion-connector-search"]).toMatchObject({ class: "read" })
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
      "comments_read",
      "users_read",
    ])
    expect(Object.entries(manifest.methods).filter(([, method]) => method.effect === "ask").map(([name]) => name).sort()).toEqual([])
  })

  test("declares one events source, four snapshots, and the two bus events", () => {
    expect(manifest.sources.map((source) => source.id)).toEqual(["notion.pages", "notion.calendar", "notion.databases", "notion.comments", "notion.users"])
    const [pages, calendar, databases] = manifest.sources
    expect(pages).toEqual({
      id: "notion.pages",
      kind: "events",
      reads: "doc",
      method: "events_list",
      input: { source: "pages" },
      service: { id: "notion.pages", label: "Notion pages" },
      category: "document",
      operations: ["notion-get-self", "notion-search"],
      signals: ["bus"],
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
      params: {
        from: {
          type: "string",
          minLength: 1,
          maxLength: 64,
          pattern: ISO_TIME_PATTERN,
          relative: true,
          default: "now",
          describe: "The window's start, as an ISO date-time with an offset, or a relative time. Without it the window starts now.",
        },
        to: {
          type: "string",
          minLength: 1,
          maxLength: 64,
          pattern: ISO_TIME_PATTERN,
          relative: true,
          describe: "The window's end, as an ISO date-time with an offset, or a relative time. Without it the window ends seven days after it starts.",
        },
        time_zone: {
          type: "string",
          minLength: 1,
          maxLength: 64,
          pattern: TIME_ZONE_PATTERN,
          default: "UTC",
          binding: { kind: "authority", capability: "notion.calendar.time_zone" },
          describe: "The IANA time zone the agenda is read in, such as Europe/London. Default UTC.",
        },
      },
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
    expect(databases?.private).toBe(true)
    expect(databases?.signals).toEqual(["bus"])
    expect(databases?.operations).toEqual([DATABASES_OPERATIONS[0], DATABASES_OPERATIONS[1]])
    expect(databases?.maxBytes).toBe(DATABASES_MAX_BYTES)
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
    expect(databases?.params).toMatchObject({
      database: {
        type: "string",
        minLength: 1,
        maxLength: 2048,
        pattern: DATABASE_PATTERN,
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
    expect(calendar?.params).toMatchObject({
      from: { type: "string", pattern: ISO_TIME_PATTERN, relative: true, default: "now" },
      to: { type: "string", pattern: ISO_TIME_PATTERN, relative: true },
      time_zone: {
        type: "string",
        pattern: TIME_ZONE_PATTERN,
        default: "UTC",
        binding: { kind: "authority", capability: "notion.calendar.time_zone" },
      },
    })

    // Every snapshot's category is the one the contract settles for it, declared or derived.
    for (const source of manifest.sources) expect(sourceCategoryOf(source)).toBeDefined()
    expect(sourceCategoryOf(pages!)).toBe("document")
    expect(sourceCategoryOf(calendar!)).toBe("calendar")
    expect(sourceCategoryOf(databases!)).toBe("document")

    const [comments, users] = [manifest.sources[3], manifest.sources[4]]
    expect(comments).toMatchObject({
      id: "notion.comments",
      kind: "snapshot",
      category: "document",
      output: "table",
      method: "comments_read",
      input: { source: "comments" },
      operations: ["notion-get-comments"],
      signals: ["bus"],
      private: true,
      cost: { class: "free" },
      maxBytes: 65536,
    })
    expect(comments?.params).toMatchObject({
      page_id: { type: "string", minLength: 1, maxLength: 2048, pattern: "\\S", binding: { kind: "authority", capability: "notion.comments.page_id" } },
      include_resolved: { type: "boolean", default: false, binding: { kind: "authority", capability: "notion.comments.include_resolved" } },
    })
    expect(users).toMatchObject({
      id: "notion.users",
      kind: "snapshot",
      category: "document",
      output: "table",
      method: "users_read",
      input: { source: "users" },
      operations: ["notion-get-users"],
      signals: ["bus"],
      private: true,
      cost: { class: "free" },
      maxBytes: 65536,
    })
    expect(users?.params).toMatchObject({
      query: { type: "string", minLength: 1, maxLength: 200, binding: { kind: "authority", capability: "notion.users.query" } },
      limit: { type: "integer", minimum: 1, maximum: 100, default: 50, binding: { kind: "authority", capability: "notion.users.limit" } },
    })
    expect(sourceCategoryOf(comments!)).toBe("document")
    expect(sourceCategoryOf(users!)).toBe("document")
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

  test("every action carries its title, description and reversibility, and every rendered form field has a title", () => {
    for (const action of manifest.actions) {
      expect(action.title.trim().length, action.id).toBeGreaterThan(0)
      expect(action.description.trim().length, action.id).toBeGreaterThan(0)
      expect(typeof action.reversible, action.id).toBe("boolean")
      expect(action.effects.length, action.id).toBeGreaterThan(0)
      const walk = (schema: unknown, path: string): void => {
        if (typeof schema !== "object" || schema === null || Array.isArray(schema)) return
        const entry = schema as Record<string, unknown>
        const properties = entry["properties"]
        if (typeof properties === "object" && properties !== null && !Array.isArray(properties)) {
          for (const [key, field] of Object.entries(properties as Record<string, unknown>)) {
            expect((field as { title?: unknown } | null)?.title, `${action.id} ${path}.${key}`).toEqual(expect.any(String))
            walk(field, `${path}.${key}`)
          }
        }
        walk(entry["items"], `${path}[]`)
      }
      walk(action.input, "input")
      expect(typeof action.output, action.id).toBe("object")
    }
  })

  test("separates the full manifest hash from the conservative consent projection", () => {
    const base = manifestHash(manifest)
    const consent = consentHash(manifest)
    expect(base).toMatch(/^sha256:[0-9a-f]{64}$/)
    expect(consent).toMatch(/^sha256:[0-9a-f]{64}$/)
    expect(base).not.toBe(consent)

    interface MutableManifest {
      plugin: { title: string; summary: string; icons: { src: string; type: string }[] }
      sources: { service?: { id: string; label: string }; private: boolean; category: string; signals: string[]; scope: { describe: string } }[]
      actions: { title: string; effects: string[]; reversible: boolean; undo?: string }[]
      methods: Record<string, { effect?: string }>
    }
    const display = structuredClone(manifest) as unknown as MutableManifest
    display.plugin.title = "Notion connector"
    display.plugin.summary = "A different display summary."
    display.plugin.icons[0]!.src = "assets/icon.svg"
    display.sources[0]!.service!.label = "Pages feed"
    expect(manifestHash(display)).not.toBe(base)
    expect(consentHash(display)).toBe(consent)
    expect(JSON.stringify(consentProjection(display))).not.toContain("Notion connector")

    for (const change of [
      (m: MutableManifest) => { m.sources[0]!.private = false },
      (m: MutableManifest) => { m.sources[0]!.category = "web" },
      (m: MutableManifest) => { m.sources[0]!.signals = ["webhook"] },
      (m: MutableManifest) => { m.sources[2]!.scope.describe = "Changed wording." },
      (m: MutableManifest) => { m.actions[1]!.effects = ["irreversible"] },
      (m: MutableManifest) => { m.actions[1]!.title = "Different title" },
      (m: MutableManifest) => { m.methods["mcp:notion-search"]!.effect = "ask" },
      (m: MutableManifest) => { m.actions[0]!.reversible = true; m.actions[0]!.undo = "notion.comment" },
    ]) {
      const candidate = structuredClone(manifest) as unknown as MutableManifest
      change(candidate)
      expect(consentHash(candidate)).not.toBe(consent)
    }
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
