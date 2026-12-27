import { join } from "node:path"
import { describe, expect, test } from "vitest"
import type { Grant, PermissionRule } from "@we-the-rebel-alliance/plugin-contract/access"
import { consentHash, readInstalledManifest } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { read, type ReadHost } from "@we-the-rebel-alliance/plugin-contract/read"
import type { ReadAuthorityBinding, ReadPolicySelection } from "@we-the-rebel-alliance/plugin-contract/read-policy"
import { PACKAGE } from "../../src/manifest.ts"
import { calendarAgendaHandler } from "../../src/handlers/calendar.ts"
import { databasesReadHandler } from "../../src/handlers/databases.ts"
import { eventsHandler } from "../../src/handlers/events.ts"
import { identities } from "../../src/provider/identity.ts"
import { createProvider } from "../../src/provider/notion.ts"
import { methodCall } from "../support/call.ts"
import { NOW, WORKSPACES } from "../support/fake-notion.ts"
import { createFakeTools, type FakeWorkspace } from "../support/fake-tools.ts"

const root = join(import.meta.dirname, "..", "..")
const installed = readInstalledManifest(root)
if (!installed.ok) throw new Error(`the package manifest does not validate: ${installed.problems.join("; ")}`)
const installedManifest = installed.value

const whole: ReadPolicySelection = { kind: "whole" }
const restricted = (databases: readonly string[]): ReadPolicySelection => ({ kind: "restricted", values: { databases: [...databases] } })

interface HostState {
  readonly selection: ReadPolicySelection
  readonly authorities: readonly string[]
  readonly authorisedParams: Readonly<Record<string, unknown>>
}

function harness(
  options: {
    readonly workspaces?: Readonly<Record<string, FakeWorkspace>>
    readonly state?: Partial<HostState>
  } = {},
) {
  const fake = createFakeTools({ workspaces: options.workspaces ?? WORKSPACES })
  const provider = createProvider({ tool: fake.tool, mcp: fake.mcp, owned: () => true })
  const cache = identities()
  const table = {
    events_list: eventsHandler(provider, cache, () => NOW),
    calendar_agenda: calendarAgendaHandler(provider, () => NOW),
    databases_read: databasesReadHandler(provider, () => NOW),
  }
  const seen: { method: string; input: Record<string, unknown> }[] = []
  const sessions: { rules: readonly PermissionRule[]; closed: boolean; title: string }[] = []
  let session = 0
  const state: HostState = { selection: whole, authorities: [], authorisedParams: {}, ...options.state }
  const evidence = (query: { readonly source: string; readonly account: string; readonly consumer: string; readonly grantId: string }): ReadAuthorityBinding => ({
    principal: "prn_test",
    consumer: query.consumer,
    tenant: "tenant-test",
    destination: { id: "personal-test", kind: "personal", authorized: true },
    bindingId: "bnd_test",
    plugin: "notion",
    package: PACKAGE,
    version: installedManifest.version,
    source: query.source,
    account: query.account,
    credentialId: "cred_test",
    identity: { issuer: "https://id.example.test/tenant-test", subject: "notion:u-ana" },
    manifestHash: installedManifest.hash,
    consentHash: consentHash(installedManifest.manifest),
    packageHash: `sha256:${"c".repeat(64)}`,
    grantId: query.grantId,
    grantRevision: 1,
    selection: state.selection,
    expiresAt: "2027-01-01T00:00:00Z",
    authorities: [...state.authorities],
    authorisedParams: { ...state.authorisedParams },
  })
  const host: ReadHost = {
    policy: {
      authority: {
        now: () => NOW,
        resolve: async (query) => ({ ok: true, evidence: evidence(query) }),
      },
    },
    openSession: async ({ rules, title }) => {
      const record = { rules, closed: false, title }
      sessions.push(record)
      const id = `ses_read_${session++}`
      return {
        sessionID: id,
        close: async () => {
          record.closed = true
        },
      }
    },
    status: async () => ({ name: "notion", accounts: [{ alias: "work" }, { alias: "personal" }] }),
    call: async (request) => {
      const method = request.method as keyof typeof table
      const { account, ...input } = request.input
      seen.push({ method, input })
      return table[method]!.run(input, methodCall(typeof account === "string" ? account : "work"))
    },
  }
  return { fake, host, seen, sessions }
}

const grant = (source: string, overrides: Partial<Grant> = {}): Grant => ({
  consumer: "consumer:test",
  source,
  account: "work",
  manifestHash: installedManifest.hash,
  ...overrides,
})
const policy = (grantId: string, extra: { readonly selection?: unknown } = {}) => ({ grantId, ...extra })
const context = { now: NOW, timeZone: "Europe/London" }

const workWithTwoDatabases = (): Readonly<Record<string, FakeWorkspace>> => ({
  ...WORKSPACES,
  work: {
    ...WORKSPACES.work,
    pages: [
      ...WORKSPACES.work.pages,
      {
        id: "p-work-9",
        type: "database",
        title: "Second tracker",
        edited_at: "2026-11-16T16:00:00.000Z",
        edited_by: "u-other",
        created_by: "u-other",
        url: "https://app.notion.com/p/p-work-9",
      },
    ],
  },
})

describe("sources under a v2 read grant", () => {
  test("reads a calendar snapshot in the grant's fenced session, resolving relative snapshot params", async () => {
    const { fake, host, seen, sessions } = harness({ state: { selection: whole, authorities: ["notion.calendar.time_zone"], authorisedParams: { time_zone: "Europe/London" } } })
    const outcome = await read(host, {
      installed: installedManifest,
      source: "notion.calendar",
      grant: grant("notion.calendar"),
      consumer: "consumer:test",
      policy: policy("grn_calendar_1"),
      params: { from: "-7d", to: "+7d", time_zone: "Europe/London" },
      context,
    })
    expect(outcome.ok, outcome.ok ? "" : outcome.failure.message).toBe(true)
    if (!outcome.ok || outcome.kind !== "snapshot") return
    expect(outcome.snapshot.trust).toBe("untrusted")
    const data = outcome.snapshot.data as { items: { id: string }[] }
    expect(data.items.map((item) => item.id)).toContain("event-standup")
    expect(seen).toHaveLength(1)
    const handlerInput = seen[0]!.input
    expect(handlerInput["source"]).toBe("calendar")
    expect(handlerInput["from"]).toBe("2026-11-13T12:00:00.000Z")
    expect(handlerInput["to"]).toBe("2026-11-27T12:00:00.000Z")
    expect(handlerInput["time_zone"]).toBe("Europe/London")
    const vendor = fake.calls.find((call) => call.tool === "notion-calendar-list-events")
    expect(vendor?.input).toEqual({ timeMin: "2026-11-13T12:00:00.000Z", timeMax: "2026-11-27T12:00:00.000Z", timeZone: "Europe/London" })
    expect(sessions).toHaveLength(1)
    expect(sessions[0]?.closed).toBe(true)
    expect(sessions[0]?.rules[0]).toEqual({ action: "*", resource: "*", effect: "deny" })
    expect(sessions[0]?.rules.some((rule) => rule.action === "notion.calendar_agenda" && rule.resource === "*" && rule.effect === "allow")).toBe(true)
    expect(sessions[0]?.rules.some((rule) => rule.action === "notion-work_notion-calendar-list-events" && rule.effect === "allow")).toBe(true)
    expect(sessions[0]?.rules.some((rule) => rule.action === "notion-personal_notion-calendar-list-events")).toBe(false)
    expect(sessions[0]?.rules.some((rule) => rule.action === "notion.commit_calendar_cancel")).toBe(false)
  })

  test("applies the documented calendar and databases defaults through their host capabilities", async () => {
    const calendar = harness({ state: { selection: whole, authorities: ["notion.calendar.time_zone"], authorisedParams: { time_zone: "UTC" } } })
    const agenda = await read(calendar.host, {
      installed: installedManifest,
      source: "notion.calendar",
      grant: grant("notion.calendar"),
      consumer: "consumer:test",
      policy: policy("grn_calendar_default"),
      context,
    })
    expect(agenda.ok, agenda.ok ? "" : agenda.failure.message).toBe(true)
    expect(calendar.seen[0]?.input).toMatchObject({
      source: "calendar",
      from: "2026-11-20T12:00:00.000Z",
      time_zone: "UTC",
    })
    expect(calendar.fake.calls.find((call) => call.tool === "notion-calendar-list-events")?.input).toEqual({
      timeMin: "2026-11-20T12:00:00.000Z",
      timeMax: "2026-11-27T12:00:00.000Z",
      timeZone: "UTC",
    })

    const databases = harness({ state: { selection: whole, authorities: ["notion.databases.limit"], authorisedParams: { limit: 50 } } })
    const listing = await read(databases.host, {
      installed: installedManifest,
      source: "notion.databases",
      grant: grant("notion.databases"),
      consumer: "consumer:test",
      policy: policy("grn_databases_default"),
      context,
    })
    expect(listing.ok, listing.ok ? "" : listing.failure.message).toBe(true)
    expect(databases.seen[0]?.input).toMatchObject({ source: "databases", limit: 50 })
    const rows = (listing.ok && listing.kind === "snapshot" ? (listing.snapshot.data as { rows: { id: string }[] }) : { rows: [] }).rows
    expect(rows.map((row) => row.id)).toEqual(["p-work-3"])
  })

  test("requires the declared time_zone capability and refuses an invalid IANA zone or undeclared params before provider calls", async () => {
    const missing = harness({ state: { selection: whole, authorities: [] } })
    const refused = await read(missing.host, {
      installed: installedManifest,
      source: "notion.calendar",
      grant: grant("notion.calendar"),
      consumer: "consumer:test",
      policy: policy("grn_calendar_1"),
      params: { time_zone: "Europe/London" },
      context,
    })
    expect(refused).toMatchObject({ ok: false, failure: { code: "PERMISSION_DENIED" } })
    expect(missing.seen).toEqual([])
    expect(missing.sessions).toEqual([])

    const badZone = harness({ state: { selection: whole, authorities: ["notion.calendar.time_zone"], authorisedParams: { time_zone: "Not/AZone" } } })
    const invalid = await read(badZone.host, {
      installed: installedManifest,
      source: "notion.calendar",
      grant: grant("notion.calendar"),
      consumer: "consumer:test",
      policy: policy("grn_calendar_1"),
      params: { time_zone: "Not/AZone" },
      context,
    })
    expect(invalid).toMatchObject({ ok: false, failure: { code: "INPUT_INVALID" } })
    expect(badZone.fake.calls).toEqual([])

    const badParams = harness({ state: { selection: whole, authorities: ["notion.calendar.time_zone"], authorisedParams: { time_zone: "UTC" } } })
    for (const params of [{ bogus: "x" }, { from: "today" }, { from: "2026-11-20" }, { from: "2026-11-20T12:00Z" }]) {
      const outcome = await read(badParams.host, {
        installed: installedManifest,
        source: "notion.calendar",
        grant: grant("notion.calendar"),
        consumer: "consumer:test",
        policy: policy("grn_calendar_1"),
        params,
        context,
      })
      expect(outcome, JSON.stringify(params)).toMatchObject({ ok: false, failure: { code: "SCHEMA_VIOLATION" } })
    }
    expect(badParams.seen).toEqual([])
    expect(badParams.sessions).toEqual([])
  })

  test("refuses an absent trusted policy attachment, a cursor on a snapshot and an invalid window before any call", async () => {
    const { host, seen, sessions } = harness({ state: { selection: whole, authorities: ["notion.calendar.time_zone"], authorisedParams: { time_zone: "UTC" } } })
    const absent = await read(host, {
      installed: installedManifest,
      source: "notion.calendar",
      grant: grant("notion.calendar"),
      consumer: "consumer:test",
      context,
    } as never)
    expect(absent).toMatchObject({ ok: false, failure: { code: "PERMISSION_DENIED" } })
    const cursor = await read(host, {
      installed: installedManifest,
      source: "notion.calendar",
      grant: grant("notion.calendar"),
      consumer: "consumer:test",
      policy: policy("grn_calendar_1"),
      cursor: "cursor-one",
      context,
    })
    expect(cursor).toMatchObject({ ok: false, failure: { code: "SCHEMA_VIOLATION" } })
    const reversed = await read(host, {
      installed: installedManifest,
      source: "notion.calendar",
      grant: grant("notion.calendar"),
      consumer: "consumer:test",
      policy: policy("grn_calendar_2"),
      params: { from: "2026-11-30T00:00:00.000Z", to: "2026-11-20T00:00:00.000Z" },
      context,
    })
    expect(reversed).toMatchObject({ ok: false, failure: { code: "INPUT_INVALID" } })
    expect(seen).toHaveLength(1)
    expect(sessions.every((entry) => entry.closed)).toBe(true)
    expect(JSON.stringify(seen[0]?.input)).not.toContain("cursor-one")
  })

  test("reads pages with a relative since and enforces the grant, consumer, manifest hash and disabled state", async () => {
    const { host, seen, sessions } = harness()
    const outcome = await read(host, {
      installed: installedManifest,
      source: "notion.pages",
      grant: grant("notion.pages"),
      consumer: "consumer:test",
      policy: policy("grn_pages_1"),
      since: "-7d",
      limit: 2,
      context,
    })
    expect(outcome.ok, outcome.ok ? "" : outcome.failure.message).toBe(true)
    if (!outcome.ok || outcome.kind !== "events") return
    expect(outcome.page.events.length).toBeLessThanOrEqual(2)
    expect(outcome.page.trust).toBe("untrusted")
    expect(seen[0]?.method).toBe("events_list")
    expect(seen[0]?.input["since"]).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
    expect(seen[0]?.input["account"]).toBeUndefined()
    expect(sessions[0]?.rules.some((rule) => rule.action === "notion-work_notion-search" && rule.effect === "allow")).toBe(true)
    expect(sessions[0]?.rules.some((rule) => rule.action === "notion-personal_notion-search")).toBe(false)

    const wrongConsumer = await read(host, {
      installed: installedManifest,
      source: "notion.pages",
      grant: grant("notion.pages"),
      consumer: "consumer:other",
      policy: policy("grn_pages_1"),
      context,
    })
    expect(wrongConsumer).toMatchObject({ ok: false, failure: { code: "PERMISSION_DENIED" } })
    const changedManifest = await read(host, {
      installed: installedManifest,
      source: "notion.pages",
      grant: grant("notion.pages", { manifestHash: `sha256:${"0".repeat(64)}` }),
      consumer: "consumer:test",
      policy: policy("grn_pages_1"),
      context,
    })
    expect(changedManifest).toMatchObject({ ok: false, failure: { code: "PERMISSION_DENIED" } })
    const disabled = await read(host, {
      installed: installedManifest,
      source: "notion.pages",
      grant: grant("notion.pages", { disabled: true }),
      consumer: "consumer:test",
      policy: policy("grn_pages_1"),
      context,
    })
    expect(disabled).toMatchObject({ ok: false, failure: { code: "SOURCE_DISABLED" } })
    expect(seen).toHaveLength(1)
    expect(sessions.every((entry) => entry.closed)).toBe(true)
  })

  test("keeps whole-source database listing on explicit whole consent and filters a restricted listing", async () => {
    const workspaces = workWithTwoDatabases()
    const wholeHarness = harness({ workspaces, state: { selection: whole, authorities: ["notion.databases.limit"], authorisedParams: { limit: 50 } } })
    const wholeListing = await read(wholeHarness.host, {
      installed: installedManifest,
      source: "notion.databases",
      grant: grant("notion.databases"),
      consumer: "consumer:test",
      policy: policy("grn_db_whole"),
      context,
    })
    expect(wholeListing.ok, wholeListing.ok ? "" : wholeListing.failure.message).toBe(true)
    const wholeRows = wholeListing.ok && wholeListing.kind === "snapshot" ? (wholeListing.snapshot.data as { rows: { id: string }[] }).rows : []
    expect(wholeRows.map((row) => row.id)).toEqual(["p-work-3", "p-work-9"])
    expect(wholeHarness.seen[0]?.input["scope"]).toBeUndefined()

    const restrictedHarness = harness({ workspaces, state: { selection: restricted(["p-work-3"]), authorities: ["notion.databases.limit"], authorisedParams: { limit: 50 } } })
    const filtered = await read(restrictedHarness.host, {
      installed: installedManifest,
      source: "notion.databases",
      grant: grant("notion.databases"),
      consumer: "consumer:test",
      policy: policy("grn_db_restricted"),
      context,
    })
    expect(filtered.ok, filtered.ok ? "" : filtered.failure.message).toBe(true)
    const filteredRows = filtered.ok && filtered.kind === "snapshot" ? (filtered.snapshot.data as { rows: { id: string }[] }).rows : []
    expect(filteredRows.map((row) => row.id)).toEqual(["p-work-3"])
    expect(restrictedHarness.seen[0]?.input["scope"]).toEqual({ databases: ["p-work-3"] })

    const askWhole = await read(restrictedHarness.host, {
      installed: installedManifest,
      source: "notion.databases",
      grant: grant("notion.databases"),
      consumer: "consumer:test",
      policy: policy("grn_db_restricted", { selection: { kind: "whole" } }),
      context,
    })
    expect(askWhole).toMatchObject({ ok: false, failure: { code: "PERMISSION_DENIED" } })
    expect(restrictedHarness.seen).toHaveLength(1)
  })

  test("refuses wider, narrower, changed, empty and unknown selections before any call", async () => {
    const base = harness({ state: { selection: restricted(["p-work-3"]), authorities: ["notion.databases.limit"] } })
    const cases: { readonly selection: unknown; readonly code: string }[] = [
      { selection: { kind: "restricted", values: { databases: ["p-work-3", "p-other"] } }, code: "PERMISSION_DENIED" },
      { selection: { kind: "restricted", values: { databases: ["p-work-4"] } }, code: "PERMISSION_DENIED" },
      { selection: { kind: "restricted", values: { databases: ["p-work-3", "p-work-3"] } }, code: "PERMISSION_DENIED" },
      { selection: { kind: "restricted", values: {} }, code: "SCHEMA_VIOLATION" },
      { selection: { kind: "restricted", values: { other: ["x"] } }, code: "SCHEMA_VIOLATION" },
    ]
    for (const { selection, code } of cases) {
      const outcome = await read(base.host, {
        installed: installedManifest,
        source: "notion.databases",
        grant: grant("notion.databases"),
        consumer: "consumer:test",
        policy: policy("grn_db_restricted", { selection }),
        context,
      })
      expect(outcome, JSON.stringify(selection)).toMatchObject({ ok: false, failure: { code } })
    }
    expect(base.seen).toEqual([])
    expect(base.sessions).toEqual([])

    const two = harness({ state: { selection: restricted(["p-work-3", "p-work-4"]), authorities: ["notion.databases.limit"] } })
    const narrower = await read(two.host, {
      installed: installedManifest,
      source: "notion.databases",
      grant: grant("notion.databases"),
      consumer: "consumer:test",
      policy: policy("grn_db_two", { selection: restricted(["p-work-3"]) }),
      context,
    })
    expect(narrower).toMatchObject({ ok: false, failure: { code: "PERMISSION_DENIED" } })
    expect(two.seen).toEqual([])

    const wholeHarness = harness({ state: { selection: whole, authorities: ["notion.databases.limit"] } })
    const wider = await read(wholeHarness.host, {
      installed: installedManifest,
      source: "notion.databases",
      grant: grant("notion.databases"),
      consumer: "consumer:test",
      policy: policy("grn_db_whole", { selection: restricted(["p-work-3"]) }),
      context,
    })
    expect(wider).toMatchObject({ ok: false, failure: { code: "PERMISSION_DENIED" } })
    expect(wholeHarness.seen).toEqual([])
  })

  test("queries a granted database and refuses a changed or out-of-scope selector locally before the provider", async () => {
    const allowed = harness({ state: { selection: restricted(["collection://tracker"]), authorities: ["notion.databases.database", "notion.databases.limit"], authorisedParams: { database: "collection://tracker", limit: 1 } } })
    const outcome = await read(allowed.host, {
      installed: installedManifest,
      source: "notion.databases",
      grant: grant("notion.databases"),
      consumer: "consumer:test",
      policy: policy("grn_db_query"),
      params: { database: "collection://tracker", limit: 1 },
      context,
    })
    expect(outcome.ok, outcome.ok ? "" : outcome.failure.message).toBe(true)
    if (outcome.ok && outcome.kind === "snapshot") {
      expect((outcome.snapshot.data as { rows: unknown[] }).rows).toHaveLength(1)
    }
    expect(allowed.fake.calls.find((call) => call.tool === "notion-query-data-sources")?.input).toEqual({
      data: { mode: "rows", data_source_url: "collection://tracker", limit: 1 },
    })

    const missingCapability = harness({ state: { selection: restricted(["collection://tracker"]), authorities: ["notion.databases.limit"] } })
    const noProof = await read(missingCapability.host, {
      installed: installedManifest,
      source: "notion.databases",
      grant: grant("notion.databases"),
      consumer: "consumer:test",
      policy: policy("grn_db_query"),
      params: { database: "collection://tracker" },
      context,
    })
    expect(noProof).toMatchObject({ ok: false, failure: { code: "PERMISSION_DENIED" } })
    expect(missingCapability.seen).toEqual([])

    const changed = harness({ state: { selection: restricted(["p-work-3"]), authorities: ["notion.databases.database", "notion.databases.limit"], authorisedParams: { database: "collection://tracker", limit: 50 } } })
    const outOfScope = await read(changed.host, {
      installed: installedManifest,
      source: "notion.databases",
      grant: grant("notion.databases"),
      consumer: "consumer:test",
      policy: policy("grn_db_query"),
      params: { database: "collection://tracker" },
      context,
    })
    expect(outOfScope).toMatchObject({ ok: false, failure: { code: "PERMISSION_DENIED" } })
    expect(changed.fake.calls).toEqual([])
  })

  test("accepts a long data source URL over 200 characters as an exact selector", async () => {
    const longId = "0123456789abcdef0123456789abcdef"
    const longUrl = `https://www.notion.so/workspace/${"Queue-migration-notes-".repeat(10)}${longId}`
    expect(longUrl.length).toBeGreaterThan(200)
    const workspaces = {
      work: {
        ...WORKSPACES.work,
        rows: { ...WORKSPACES.work.rows, [longUrl]: [{ id: "row-long", properties: { Name: { title: [{ plain_text: "Long source" }] } } }] },
      },
    }
    const { fake, host, seen } = harness({ workspaces, state: { selection: restricted([longUrl]), authorities: ["notion.databases.database", "notion.databases.limit"], authorisedParams: { database: longUrl, limit: 1 } } })
    const outcome = await read(host, {
      installed: installedManifest,
      source: "notion.databases",
      grant: grant("notion.databases"),
      consumer: "consumer:test",
      policy: policy("grn_db_long"),
      params: { database: longUrl, limit: 1 },
      context,
    })
    expect(outcome.ok, outcome.ok ? "" : outcome.failure.message).toBe(true)
    expect(seen[0]?.input["scope"]).toEqual({ databases: [longUrl] })
    expect(fake.calls.find((call) => call.tool === "notion-query-data-sources")?.input).toEqual({
      data: { mode: "rows", data_source_url: longUrl, limit: 1 },
    })
  })

  test("picks snapshot paths only after the answer is checked, and refuses a pick of an unknown path", async () => {
    const { host, seen } = harness({ state: { selection: whole, authorities: ["notion.databases.limit"], authorisedParams: { limit: 50 } } })
    const picked = await read(host, {
      installed: installedManifest,
      source: "notion.databases",
      grant: grant("notion.databases"),
      consumer: "consumer:test",
      policy: policy("grn_db_pick"),
      pick: ["rows"],
      context,
    })
    expect(picked.ok, picked.ok ? "" : picked.failure.message).toBe(true)
    if (picked.ok && picked.kind === "snapshot") {
      expect(picked.snapshot.data).toHaveProperty("rows")
      expect(picked.snapshot.data).not.toHaveProperty("columns")
    }
    const before = seen.length
    const badPick = await read(host, {
      installed: installedManifest,
      source: "notion.databases",
      grant: grant("notion.databases"),
      consumer: "consumer:test",
      policy: policy("grn_db_pick"),
      pick: ["no.such.path"],
      context,
    })
    expect(badPick).toMatchObject({ ok: false, failure: { code: "SCHEMA_VIOLATION" } })
    expect(seen.length).toBe(before)
  })

  test("refuses an account the plugin does not declare and a restricted selection on a source with no scope", async () => {
    const { host, seen } = harness({ state: { selection: whole, authorities: ["notion.calendar.time_zone"], authorisedParams: { time_zone: "Europe/London" } } })
    const unknownAccount = await read(host, {
      installed: installedManifest,
      source: "notion.pages",
      grant: grant("notion.pages", { account: "nobodyhere" }),
      consumer: "consumer:test",
      policy: policy("grn_pages_1"),
      context,
    })
    expect(unknownAccount).toMatchObject({ ok: false, failure: { code: "PERMISSION_DENIED" } })
    expect(seen).toEqual([])

    const scoped = await read(host, {
      installed: installedManifest,
      source: "notion.calendar",
      grant: grant("notion.calendar"),
      consumer: "consumer:test",
      policy: policy("grn_calendar_1", { selection: { kind: "restricted", values: { calendars: ["cal-work"] } } }),
      context,
    })
    expect(scoped).toMatchObject({ ok: false, failure: { code: "PERMISSION_DENIED" } })
    expect(seen).toEqual([])
  })
})
