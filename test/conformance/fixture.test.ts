import { generateKeyPairSync } from "node:crypto"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, describe, expect, test } from "vitest"
import { accountsOf, resolveAccount } from "@we-the-rebel-alliance/plugin-contract/accounts"
import { signGrant } from "@we-the-rebel-alliance/plugin-contract/grant"
import { refusalOf } from "@we-the-rebel-alliance/plugin-contract/register"
import { ACTIONS } from "../../src/actions.ts"
import { manifest, PACKAGE, version } from "../../src/manifest.ts"
import { manifestHash as hashManifest } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { createStatus } from "../../src/handlers/status.ts"
import { calendarAgendaHandler } from "../../src/handlers/calendar.ts"
import { commentsReadHandler } from "../../src/handlers/comments.ts"
import { databasesReadHandler } from "../../src/handlers/databases.ts"
import { eventsHandler } from "../../src/handlers/events.ts"
import { probeHandler } from "../../src/handlers/probe.ts"
import { usersReadHandler } from "../../src/handlers/users.ts"
import { planRevokeHandler, revokeHandler } from "../../src/handlers/revoke.ts"
import { actionHandlers } from "../../src/actions.ts"
import { identities } from "../../src/provider/identity.ts"
import { createProvider } from "../../src/provider/notion.ts"
import { watchAccountStatus } from "../../src/watch.ts"
import { methodCall } from "../support/call.ts"
import { NOW, WORKSPACES } from "../support/fake-notion.ts"
import { createFakeTools } from "../support/fake-tools.ts"
import { HOST_VERSION } from "../support/host-version.ts"

const root = join(import.meta.dirname, "..", "..")
const fixturePath = join(root, "fixtures", "conformance.json")
const aliases = ["work", "personal"] as const
const dataHome = mkdtempSync(join(tmpdir(), "notion-fixture-"))
const previousDataHome = process.env["XDG_DATA_HOME"]
process.env["XDG_DATA_HOME"] = dataHome

afterAll(() => {
  if (previousDataHome === undefined) delete process.env["XDG_DATA_HOME"]
  else process.env["XDG_DATA_HOME"] = previousDataHome
  rmSync(dataHome, { recursive: true, force: true })
})

/** Every action's preview input, as a person would enter it: the invented workspace's own pages and events. */
const ACTION_INPUT: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  "notion.comment": { page_id: "p-work-1", markdown: "The migration notes read well." },
  "notion.page-create": { title: "Migration retrospective", parent: { page_id: "p-work-1" }, content: "What went well, and what did not." },
  "notion.page-update": { page_id: "p-work-1", command: "update_properties", properties: { title: "Queue migration notes, revised" } },
  "notion.page-delete": { page_ids: ["p-work-1"] },
  "notion.page-move": { page_id: "p-work-2", new_parent: { page_id: "p-work-1" } },
  "notion.page-duplicate": { page_id: "p-work-1" },
  "notion.page-restore": { page_id: "p-work-1" },
  "notion.meeting-note-create": { title: "Queue migration standup", content: "Decisions and owners.", calendar_event: { accountId: "cal-ana", calendarId: "cal-work", eventId: "event-standup" } },
  "notion.database-create": { parent_page_id: "p-work-1", title: "Migration tracker", description: "Tracks the queue migration." },
  "notion.database-update": { data_source_id: "collection://tracker", title: "Queue tracker", description: "Updated tracker." },
  "notion.view-create": { data_source_id: "collection://tracker", name: "Late", type: "table" },
  "notion.calendar-create": {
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
  "notion.calendar-update": {
    time_zone: "Europe/London",
    updates: [{ accountId: "cal-ana", calendarId: "cal-work", eventId: "event-standup", eventSummary: "Queue migration standup", startTime: "2026-11-21T10:00:00.000Z", endTime: "2026-11-21T10:30:00.000Z" }],
  },
  "notion.calendar-cancel": { events: [{ accountId: "cal-ana", calendarId: "cal-work", eventId: "event-review", eventSummary: "Launch review" }] },
}

/** The fields of a preview §8 defines, as the fixture records them. */
function previewOf(answer: unknown): Record<string, unknown> {
  const preview = answer as Readonly<Record<string, unknown>>
  return Object.fromEntries(
    Object.entries({ output: preview["output"], reaches: preview["reaches"], changes: preview["changes"], cost: preview["cost"], trust: preview["trust"] }).filter(([, value]) => value !== undefined),
  )
}

/** A bus stand-in: every commit's `changed` is recorded, so the fixture proves the declaration is emitted. */
function recordingBus(seen: string[]) {
  return {
    name: "notion",
    async emit(event: string) {
      seen.push(event)
      return { ok: true as const }
    },
  }
}

async function recorded() {
  const fake = createFakeTools({ workspaces: WORKSPACES })
  const provider = createProvider({ tool: fake.tool, mcp: fake.mcp, owned: () => true })
  const cache = identities()
  const status = createStatus({ manifest, version, hostVersion: HOST_VERSION, aliases, problems: [], mcp: fake.mcp, identities: cache })
  const handlers = {
    status: status.handler,
    probe: probeHandler(provider, cache),
    events_list: eventsHandler(provider, cache, () => NOW),
    calendar_agenda: calendarAgendaHandler(provider, () => NOW),
    databases_read: databasesReadHandler(provider, () => NOW),
    comments_read: commentsReadHandler(provider, () => NOW),
    users_read: usersReadHandler(provider, () => NOW),
    plan_revoke: planRevokeHandler(),
    revoke: revokeHandler({ clearIdentity: (alias) => cache.clear(alias) }),
    ...actionHandlers(provider, cache, () => NOW),
  }

  const probeWork = await handlers.probe.run({ source: "pages" }, methodCall("work"))
  const probeCalendar = await handlers.probe.run({ source: "calendar" }, methodCall("work"))
  const probeDatabases = await handlers.probe.run({ source: "databases" }, methodCall("work"))
  const probeComments = await handlers.probe.run({ source: "comments" }, methodCall("work"))
  const probeUsers = await handlers.probe.run({ source: "users" }, methodCall("work"))
  const probePersonal = await handlers.probe.run({ source: "pages" }, methodCall("personal"))
  const workPage = await handlers.events_list.run({ source: "pages", since: "2026-11-15" }, methodCall("work"))
  const personalPage = await handlers.events_list.run({ source: "pages", since: "2026-11-15" }, methodCall("personal"))
  const emptyPage = await handlers.events_list.run({ source: "pages", since: "2026-11-20T00:00:00Z" }, methodCall("work"))

  const calendarWork = await handlers.calendar_agenda.run({ source: "calendar", from: "2026-11-20T00:00:00.000Z", to: "2026-11-30T00:00:00.000Z", time_zone: "Europe/London" }, methodCall("work"))
  const calendarPersonal = await handlers.calendar_agenda.run({ source: "calendar", from: "2026-11-20T00:00:00.000Z", to: "2026-11-30T00:00:00.000Z", time_zone: "Europe/London" }, methodCall("personal"))
  const databasesWork = await handlers.databases_read.run({ source: "databases" }, methodCall("work"))
  const databaseRows = await handlers.databases_read.run({ source: "databases", database: "collection://tracker", limit: 1 }, methodCall("work"))
  const commentsWork = await handlers.comments_read.run({ source: "comments", page_id: "p-work-1" }, methodCall("work"))
  const commentsResolved = await handlers.comments_read.run({ source: "comments", page_id: "p-work-1", include_resolved: true }, methodCall("work"))
  const usersWork = await handlers.users_read.run({ source: "users" }, methodCall("work"))
  const usersQuery = await handlers.users_read.run({ source: "users", query: "Ana", limit: 1 }, methodCall("work"))

  const revokePreview = (await handlers.plan_revoke.run({}, methodCall("work"))) as { output: unknown; changes: unknown; cost: unknown; trust: unknown }
  const revokeCommit = await handlers.revoke.run({ planId: "plan_fixture_revoke_1" }, { ...methodCall("work"), plan: revokePreview } as never)

  const committed: string[] = []
  const actions: unknown[] = [
    { id: "notion.revoke", preview: { answer: { output: revokePreview.output, changes: revokePreview.changes, cost: revokePreview.cost, trust: revokePreview.trust } }, commit: { answer: revokeCommit } },
  ]
  const rpcInputs: Record<string, unknown> = {
    accounts_add: { alias: "a0123456789ab" },
    accounts_remove: { alias: "a0123456789ab" },
    plan_revoke: {},
    calendar_agenda: { source: "calendar", from: "2026-11-20T00:00:00.000Z", to: "2026-11-30T00:00:00.000Z", time_zone: "Europe/London" },
    databases_read: { source: "databases" },
    comments_read: { source: "comments", page_id: "p-work-1" },
    users_read: { source: "users" },
  }
  for (const action of ACTIONS) {
    const input = ACTION_INPUT[action.id]
    if (input === undefined) throw new Error(`the fixture records no input for ${action.id}`)
    rpcInputs[action.preview] = input
    const preview = (await handlers[action.preview as keyof typeof handlers]!.run(input, methodCall("work"))) as { output: unknown }
    const commit = await handlers[action.commit as keyof typeof handlers]!.run(
      { planId: `plan_fixture_${action.commit}` },
      { ...methodCall("work"), plan: preview, bus: recordingBus(committed) } as never,
    )
    actions.push({ id: action.id, preview: { answer: previewOf(preview) }, commit: { answer: commit } })
  }

  const cursor = (workPage as { cursor: string }).cursor
  let crossed: string | undefined
  try {
    await handlers.events_list.run({ source: "pages", cursor }, methodCall("personal"))
  } catch (error) {
    crossed = refusalOf(error)?.code
  }

  const workOwner = (workPage as { owner: { id: string } }).owner.id
  const personalOwner = (personalPage as { owner: { id: string } }).owner.id
  const workIds = new Set((workPage as { events: { external_id: string }[] }).events.map((event) => event.external_id))
  const personalIds = (personalPage as { events: { external_id: string }[] }).events.map((event) => event.external_id)
  const isolated = workOwner !== personalOwner && personalIds.every((id) => !workIds.has(id))
  if (!isolated) throw new Error("the two synthetic accounts must remain isolated")

  const nextOwner = "notion:u-third"
  cache.set("work", { owner: { id: nextOwner, label: "Third User" }, workspace: { id: "ws-third", label: "Third Workspace" } })
  let swapped: string | undefined
  try {
    await handlers.events_list.run({ source: "pages", cursor }, methodCall("work"))
  } catch (error) {
    swapped = refusalOf(error)?.code
  }
  cache.set("work", { owner: { id: workOwner, label: "Ana Silva" }, workspace: { id: "ws-work", label: "Northwind Studio" } })

  const plan = accountsOf(manifest, { accounts: { work: {}, personal: {} } })
  if (!plan.ok) throw new Error("the two synthetic aliases must validate")
  const required = resolveAccount(plan.value.accounts, {})
  const unknown = resolveAccount(plan.value.accounts, { account: "nobodyhere" })
  if (required.ok || unknown.ok) throw new Error("two aliases must refuse a missing and an unknown account")

  const statusAnswer = await status.read({ ok: true, agents: [] })

  const emitted: string[] = []
  let first: () => void = () => {}
  const one = new Promise<void>((resolve) => {
    first = resolve
  })
  const stop = watchAccountStatus(
    {
      mcp: { list: async () => ({ data: [{ name: "notion-work", status: { status: "connected" } }] }) },
      event: {
        subscribe: () =>
          (async function* () {
            yield { type: "mcp.status.changed", data: { server: "notion-work" } }
          })(),
      },
    } as never,
    aliases,
    async (event) => {
      emitted.push(event)
      first()
    },
  )
  await one
  await stop()

  const fixture = {
    $comment:
      "Recorded from the plugin's own handlers over a fake OpenCode MCP boundary: two synthetic aliases, invented workspaces, pages, events and people, and no secret. RECORD=1 writes it.",
    plugin: PACKAGE,
    accounts: {
      real: false,
      aliases: [...aliases],
      required: { method: "events_list", code: "ACCOUNT_REQUIRED" },
      unknown: { method: "events_list", account: "nobodyhere", code: "ACCOUNT_UNKNOWN" },
      cursors: [{ method: "events_list", account: "work", other: "personal", code: "CURSOR_INVALID" }],
      ownerSwap: { method: "events_list", account: "work", previousOwner: workOwner, nextOwner, code: "CURSOR_INVALID" },
      isolation: { method: "events_list", first: "work", second: "personal", isolated: true },
    },
    sources: {
      "notion.pages": {
        cases: [
          { case: "the work account", input: { source: "pages", since: "2026-11-15" }, expect: "page", answer: workPage },
          { case: "the personal account", input: { source: "pages", since: "2026-11-15" }, expect: "page", answer: personalPage },
          { case: "an empty window", input: { source: "pages", since: "2026-11-20T00:00:00Z" }, expect: "empty", answer: emptyPage },
        ],
        probe: { answer: probeWork },
      },
      "notion.calendar": {
        snapshot: { input: { source: "calendar", from: "2026-11-20T00:00:00.000Z", to: "2026-11-30T00:00:00.000Z", time_zone: "Europe/London" }, answer: calendarWork },
        cases: [{ case: "the personal account", input: { source: "calendar", from: "2026-11-20T00:00:00.000Z", to: "2026-11-30T00:00:00.000Z" }, answer: calendarPersonal }],
        probe: { answer: probeCalendar },
      },
      "notion.databases": {
        snapshot: { input: { source: "databases" }, answer: databasesWork },
        cases: [{ case: "one data source's first row", input: { source: "databases", database: "collection://tracker", limit: 1 }, answer: databaseRows }],
        probe: { answer: probeDatabases },
      },
      "notion.comments": {
        snapshot: { input: { source: "comments", page_id: "p-work-1" }, answer: commentsWork },
        cases: [{ case: "including resolved threads", input: { source: "comments", page_id: "p-work-1", include_resolved: true }, answer: commentsResolved }],
        probe: { answer: probeComments },
      },
      "notion.users": {
        snapshot: { input: { source: "users" }, answer: usersWork },
        cases: [{ case: "one matching member", input: { source: "users", query: "Ana", limit: 1 }, answer: usersQuery }],
        probe: { answer: probeUsers },
      },
    },
    events: { emitted: [...new Set([...emitted, ...committed])], status: statusAnswer },
    actions,
    grants: heldGrants() ?? recordedGrants(),
    rpc: {
      inputs: rpcInputs,
      calls: Object.entries(manifest.methods)
        .filter(([method, item]) => !method.startsWith("mcp:") && item.class !== "read")
        .map(([method]) => ({ method, ask: "denied", expect: { code: "PERMISSION_DENIED" } })),
    },
    namespace: manifest.plugin.summary,
  }

  return {
    fixture,
    checked: {
      crossAccountCursor: crossed,
      ownerSwapCursor: swapped,
      isolated,
      personalProbe: probePersonal,
      required: required.code,
      unknown: unknown.code,
      emitted,
    },
  }
}

/** The committed fixture's grants, kept as they are when the file is written again. */
function heldGrants(): unknown {
  try {
    const held = (JSON.parse(readFileSync(fixturePath, "utf8")) as { readonly grants?: unknown }).grants
    return held === undefined ? undefined : held
  } catch {
    return undefined
  }
}

/**
 * A host key and the five grant cases #40 names, signed for `notion.comment`: the fixture's own key, never a
 * credential, and one recorded tool input bound into each token. Only a first recording makes it; later ones keep
 * the committed grants.
 */
function recordedGrants(): unknown {
  const { privateKey: key, publicKey } = generateKeyPairSync("ed25519")
  const publicPem = publicKey.export({ type: "spki", format: "pem" }).toString()
  const audience = PACKAGE
  const consumer = "consumer:fixture"
  const installedHash = hashManifest(manifest)
  const now = 1_800_000_000
  const action = "notion.comment"
  const input = ACTION_INPUT[action] as Readonly<Record<string, unknown>>
  const base = { key, kid: "host_2026_12", audience, consumer, capability: "notion.commit_comment", account: "work", act: action, manifest: installedHash, cfm: true as const }
  const token = signGrant({ ...base, input, iat: now - 5, exp: now + 55, jti: "notion_comment_valid_1" })
  const request = { act: action, actions: { [action]: "required" }, audience, consumer, capability: "notion.commit_comment", account: "work", scope: {}, manifest: installedHash, now }
  return {
    publicKey: publicPem,
    cases: [
      { name: "valid", token, input, request, store: { used: [] }, expect: { ok: true } },
      { name: "wrong audience", token: signGrant({ ...base, audience: "@we-the-rebel-alliance/other-plugin", input, iat: now - 5, exp: now + 55, jti: "notion_comment_wrong_aud_1" }), input, request, store: { used: [] }, expect: { ok: false, code: "GRANT_AUDIENCE_MISMATCH" } },
      { name: "replayed", token, input, request, store: { used: ["notion_comment_valid_1"] }, expect: { ok: false, code: "GRANT_REPLAYED" } },
      { name: "expired", token: signGrant({ ...base, input, iat: 1_799_999_000, exp: 1_799_999_060, jti: "notion_comment_expired_1" }), input, request, store: { used: [] }, expect: { ok: false, code: "GRANT_EXPIRED" } },
      { name: "digest mismatch", token: signGrant({ ...base, input: { ...input, markdown: "Another comment." }, iat: now - 5, exp: now + 55, jti: "notion_comment_digest_1" }), input, request, store: { used: [] }, expect: { ok: false, code: "GRANT_DIGEST_MISMATCH" } },
    ],
  }
}

describe("the conformance fixture", () => {
  test("is what the handlers answer for the two synthetic aliases", async () => {
    const { fixture, checked } = await recorded()
    expect(checked.required).toBe("ACCOUNT_REQUIRED")
    expect(checked.unknown).toBe("ACCOUNT_UNKNOWN")
    expect(checked.crossAccountCursor).toBe("CURSOR_INVALID")
    expect(checked.ownerSwapCursor).toBe("CURSOR_INVALID")
    expect(checked.isolated).toBe(true)
    expect(checked.emitted).toEqual(["account"])
    expect((checked.personalProbe as { account: string }).account).toBe("personal")

    if (process.env["RECORD"] === "1") {
      writeFileSync(fixturePath, `${JSON.stringify(fixture, null, 2)}\n`)
      return
    }
    const onDisk = JSON.parse(readFileSync(fixturePath, "utf8")) as unknown
    expect(fixture).toEqual(onDisk)
  })
})
