import { describe, expect, test } from "vitest"
import { checkManifest } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { compileReadPolicySource, resolveReadPolicyParams, resolveSelection, type ReadPolicySource } from "@we-the-rebel-alliance/plugin-contract/read-policy"
import { manifest } from "../../src/manifest.ts"
import { ISO_TIME_PATTERN, TIME_ZONE_PATTERN } from "../../src/handlers/calendar.ts"
import { DATABASE_PATTERN } from "../../src/handlers/databases.ts"

const NOW = Date.parse("2026-11-20T12:00:00.000Z")
const context = { now: NOW, timeZone: "Europe/London" }
const whole = { kind: "whole" as const }
const restricted = (databases: readonly string[]) => ({ kind: "restricted" as const, values: { databases: [...databases] } })

function sourceOf(id: string) {
  const source = manifest.sources.find((item) => item.id === id)
  if (source === undefined) throw new Error(`the manifest declares no source ${id}`)
  return source
}

function compiledOf(id: string): ReadPolicySource {
  const compiled = compileReadPolicySource(sourceOf(id))
  expect(compiled.ok, compiled.ok ? "" : compiled.failure.message).toBe(true)
  if (!compiled.ok) throw new Error(compiled.failure.message)
  return compiled.value
}

describe("the installed manifest as a frozen read-policy source", () => {
  test("validates and compiles every source with the manifest's own scope and param semantics", () => {
    expect(checkManifest(manifest)).toMatchObject({ ok: true })
    for (const source of manifest.sources) {
      const compiled = compileReadPolicySource(source)
      expect(compiled.ok, compiled.ok ? "" : `${source.id}: ${compiled.failure.message}`).toBe(true)
      if (!compiled.ok) continue
      expect(compiled.value.id).toBe(source.id)
      expect(compiled.value.kind).toBe(source.kind)
      expect(compiled.value.private).toBe(true)
      expect(compiled.value.operations).toEqual(source.operations)
    }
  })

  test("the calendar snapshot binds relative windows as trusted and time_zone as an explicit host capability", () => {
    const calendar = compiledOf("notion.calendar")
    expect(calendar.scope).toBeUndefined()
    expect(calendar.params?.["from"]).toMatchObject({
      relative: true,
      default: "now",
      binding: { kind: "trusted" },
      schema: { type: "string", minLength: 1, maxLength: 64, pattern: ISO_TIME_PATTERN },
    })
    expect(calendar.params?.["to"]).toMatchObject({
      relative: true,
      binding: { kind: "trusted" },
      schema: { type: "string", minLength: 1, maxLength: 64, pattern: ISO_TIME_PATTERN },
    })
    expect(calendar.params?.["time_zone"]).toMatchObject({
      default: "UTC",
      binding: { kind: "authority", capability: "notion.calendar.time_zone" },
      schema: { type: "string", minLength: 1, maxLength: 64, pattern: TIME_ZONE_PATTERN },
    })
  })

  test("the databases snapshot publishes an opaque array scope, database capability and limit capability", () => {
    const databases = compiledOf("notion.databases")
    expect(databases.scope).toEqual({
      describe: "The databases to read, by data source id or URL. Reading every database requires whole-source consent.",
      keys: [
        {
          key: "databases",
          kind: "opaque",
          cardinality: { min: 1, max: 64 },
          describe:
            "The confirmed data source ids or URLs, as a 1 to 64 item array of exact strings, including URLs over 200 characters. A rows read must name one; a listing shows only matching ids or URLs.",
        },
      ],
    })
    expect(databases.params?.["database"]).toMatchObject({
      binding: { kind: "authority", capability: "notion.databases.database" },
      schema: { type: "string", minLength: 1, maxLength: 2048, pattern: DATABASE_PATTERN },
    })
    expect(databases.params?.["limit"]).toMatchObject({
      default: 50,
      binding: { kind: "authority", capability: "notion.databases.limit" },
      schema: { type: "integer", minimum: 1, maximum: 100 },
    })
  })
})

describe("calendar read policy and relative windows", () => {
  const calendar = compiledOf("notion.calendar")

  test("resolves relative from/to in the host time zone and returns the exact ISO values the handler accepts", () => {
    const resolved = resolveReadPolicyParams(
      calendar,
      whole,
      { from: "-7d", to: "+7d", time_zone: "Europe/London" },
      context,
      ["notion.calendar.time_zone"],
      { time_zone: "Europe/London" },
    )
    expect(resolved).toEqual({
      ok: true,
      value: { from: "2026-11-13T12:00:00.000Z", to: "2026-11-27T12:00:00.000Z", time_zone: "Europe/London" },
    })
  })

  test("keeps local wall time across a clock change in a relative calendar window", () => {
    const atDst = { now: Date.parse("2026-03-29T11:30:00.000Z"), timeZone: "Europe/London" }
    const resolved = resolveReadPolicyParams(
      calendar,
      whole,
      { from: "-1d", to: "+1d", time_zone: "Europe/London" },
      atDst,
      ["notion.calendar.time_zone"],
      { time_zone: "Europe/London" },
    )
    expect(resolved).toEqual({
      ok: true,
      value: { from: "2026-03-28T12:30:00.000Z", to: "2026-03-30T11:30:00.000Z", time_zone: "Europe/London" },
    })
  })

  test("applies the documented defaults when the request omits params", () => {
    const resolved = resolveReadPolicyParams(calendar, whole, undefined, context, ["notion.calendar.time_zone"], { time_zone: "UTC" })
    expect(resolved).toEqual({ ok: true, value: { from: "2026-11-20T12:00:00.000Z", time_zone: "UTC" } })
  })

  test("requires the time_zone capability for a supplied or default time zone", () => {
    expect(resolveReadPolicyParams(calendar, whole, { from: "-7d", to: "+7d", time_zone: "Europe/London" }, context, [])).toMatchObject({
      ok: false,
      failure: { code: "PERMISSION_DENIED" },
    })
    expect(resolveReadPolicyParams(calendar, whole, { time_zone: "UTC" }, context, [])).toMatchObject({
      ok: false,
      failure: { code: "PERMISSION_DENIED" },
    })
    expect(resolveReadPolicyParams(calendar, whole, undefined, context, [])).toMatchObject({
      ok: false,
      failure: { code: "PERMISSION_DENIED" },
    })
  })

  test("refuses whole-only grants, restricted requests and window forms or formats the handler does not accept", () => {
    expect(resolveSelection(calendar.scope, whole, undefined)).toEqual({ ok: true, value: whole })
    expect(resolveSelection(calendar.scope, { kind: "restricted", values: { calendars: ["cal-work"] } }, undefined)).toMatchObject({
      ok: false,
      failure: { code: "PERMISSION_DENIED" },
    })
    expect(resolveSelection(calendar.scope, whole, { kind: "restricted", values: { calendars: ["cal-work"] } })).toMatchObject({
      ok: false,
      failure: { code: "PERMISSION_DENIED" },
    })
    const authorities = ["notion.calendar.time_zone"]
    for (const params of [
      { from: "today" },
      { from: "2026-11-20" },
      { from: "2026-11-20T12:00Z" },
      { from: "2026-11-20T12:00:00+0100" },
      { from: "-367d" },
      { bogus: "x" },
      { source: "calendar" },
      { account: "work" },
      { time_zone: "Europe/London " },
    ]) {
      expect(resolveReadPolicyParams(calendar, whole, params, context, authorities), JSON.stringify(params)).toMatchObject({
        ok: false,
        failure: { code: "SCHEMA_VIOLATION" },
      })
    }
  })
})

describe("databases read policy, whole consent and long selectors", () => {
  const databases = compiledOf("notion.databases")
  const longUrl = `https://www.notion.so/workspace/${"Queue-migration-notes-".repeat(10)}0123456789abcdef0123456789abcdef`
  const capabilities = ["notion.databases.database", "notion.databases.limit"]

  test("whole-source consent is explicit, restricted grants are exact opaque arrays and a selected owner keeps ordering", () => {
    expect(resolveSelection(databases.scope, whole, undefined)).toEqual({ ok: true, value: whole })
    expect(resolveSelection(databases.scope, whole, restricted(["p-work-3"]))).toMatchObject({
      ok: false,
      failure: { code: "PERMISSION_DENIED" },
    })
    expect(resolveSelection(databases.scope, restricted(["p-work-3"]), undefined)).toEqual({
      ok: true,
      value: restricted(["p-work-3"]),
    })
    expect(resolveSelection(databases.scope, restricted(["b", "a"]), restricted(["b", "a"]))).toEqual({
      ok: true,
      value: restricted(["b", "a"]),
    })
    expect(resolveSelection(databases.scope, restricted(["b", "a"]), restricted(["a", "b"]))).toMatchObject({
      ok: false,
      failure: { code: "PERMISSION_DENIED" },
    })
    expect(resolveSelection(databases.scope, restricted(["p-work-3"]), restricted(["p-work-3", "p-work-4"]))).toMatchObject({
      ok: false,
      failure: { code: "PERMISSION_DENIED" },
    })
    expect(resolveSelection(databases.scope, restricted(["p-work-3", "p-work-4"]), restricted(["p-work-3"]))).toMatchObject({
      ok: false,
      failure: { code: "PERMISSION_DENIED" },
    })
    expect(resolveSelection(databases.scope, restricted([longUrl]), restricted([longUrl]))).toEqual({
      ok: true,
      value: restricted([longUrl]),
    })
    expect(longUrl.length).toBeGreaterThan(200)
  })

  test("refuses empty, unknown, malformed and over-cardinality grants or selections", () => {
    for (const selection of [
      { kind: "restricted", values: {} },
      { kind: "restricted", values: { other: ["x"] } },
      restricted([]),
      restricted(Array.from({ length: 65 }, (_value, index) => `d-${index}`)),
    ]) {
      expect(resolveSelection(databases.scope, selection, undefined), JSON.stringify(selection)).toMatchObject({
        ok: false,
        failure: { code: "SCHEMA_VIOLATION" },
      })
    }
    expect(resolveSelection(databases.scope, restricted(["p-work-3"]), { kind: "restricted", values: {} })).toMatchObject({
      ok: false,
      failure: { code: "SCHEMA_VIOLATION" },
    })
  })

  test("publishes limit 50 as the default and requires host capabilities for resolved database and limit values", () => {
    expect(resolveReadPolicyParams(databases, whole, undefined, context, ["notion.databases.limit"], { limit: 50 })).toEqual({
      ok: true,
      value: { limit: 50 },
    })
    expect(resolveReadPolicyParams(databases, whole, undefined, context, [])).toMatchObject({
      ok: false,
      failure: { code: "PERMISSION_DENIED" },
    })
    expect(resolveReadPolicyParams(databases, restricted(["p-work-3"]), undefined, context, ["notion.databases.limit"], { limit: 50 })).toEqual({
      ok: true,
      value: { limit: 50 },
    })
    expect(resolveReadPolicyParams(databases, restricted(["p-work-3"]), { database: "p-work-3" }, context, ["notion.databases.limit"])).toMatchObject({
      ok: false,
      failure: { code: "PERMISSION_DENIED" },
    })
    expect(resolveReadPolicyParams(databases, restricted(["p-work-3"]), { database: "p-work-3" }, context, ["notion.databases.database"])).toMatchObject({
      ok: false,
      failure: { code: "PERMISSION_DENIED" },
    })
    expect(resolveReadPolicyParams(databases, restricted(["p-work-3"]), { database: "p-work-3", limit: 1 }, context, capabilities, { database: "p-work-3", limit: 1 })).toEqual({
      ok: true,
      value: { database: "p-work-3", limit: 1 },
    })
    expect(resolveReadPolicyParams(databases, restricted(["p-work-3"]), { database: "p-work-4" }, context, capabilities, { database: "p-work-4", limit: 50 })).toEqual({
      ok: true,
      value: { database: "p-work-4", limit: 50 },
    })
    expect(resolveReadPolicyParams(databases, restricted([longUrl]), { database: longUrl, limit: 100 }, context, capabilities, { database: longUrl, limit: 100 })).toEqual({
      ok: true,
      value: { database: longUrl, limit: 100 },
    })
  })

  test("refuses malformed selectors, limits and fixed-input collisions before any provider call", () => {
    for (const params of [
      { database: "" },
      { database: "   " },
      { database: "x".repeat(2_049) },
      { limit: 0 },
      { limit: 101 },
      { limit: 1.5 },
      { limit: "10" },
      { source: "databases" },
      { account: "work" },
      { database: { value: "collection://tracker" } },
      { unknown: "x" },
    ]) {
      expect(resolveReadPolicyParams(databases, whole, params, context, capabilities), JSON.stringify(params)).toMatchObject({
        ok: false,
        failure: { code: "SCHEMA_VIOLATION" },
      })
    }
  })
})
