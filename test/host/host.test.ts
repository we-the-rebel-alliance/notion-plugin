import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, afterEach, beforeEach, describe, expect, test } from "vitest"
import { createHost } from "@we-the-rebel-alliance/plugin-contract/kit"
import { HOST_VERSION } from "../support/host-version.ts"

const root = join(import.meta.dirname, "..", "..")
const version = (JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { version: string }).version
const dataHome = mkdtempSync(join(tmpdir(), "notion-host-"))
const previousDataHome = process.env["XDG_DATA_HOME"]
process.env["XDG_DATA_HOME"] = dataHome

let stateHome: string | undefined
let previousStateHome: string | undefined

beforeEach(() => {
  previousStateHome = process.env["XDG_STATE_HOME"]
  stateHome = mkdtempSync(join(tmpdir(), "notion-host-state-"))
  process.env["XDG_STATE_HOME"] = stateHome
})

afterEach(() => {
  if (previousStateHome === undefined) delete process.env["XDG_STATE_HOME"]
  else process.env["XDG_STATE_HOME"] = previousStateHome
  if (stateHome !== undefined) rmSync(stateHome, { recursive: true, force: true })
  stateHome = undefined
  previousStateHome = undefined
})

afterAll(() => {
  if (previousDataHome === undefined) delete process.env["XDG_DATA_HOME"]
  else process.env["XDG_DATA_HOME"] = previousDataHome
  rmSync(dataHome, { recursive: true, force: true })
})

describe("the built plugin on the real OpenCode host", () => {
  test("registers two aliases, refuses a missing and an unknown account, and answers status", async () => {
    expect(existsSync(join(root, "dist", "index.js")), "run npm run bundle before the host test").toBe(true)
    const run = await createHost({
      directory: root,
      version: HOST_VERSION,
      pluginId: "notion",
      options: { access: "all", accounts: { work: {}, personal: {} } },
    })
    try {
      expect(run.failure).toBeUndefined()
      expect(run.refusal).toBeUndefined()
      expect(run.definition?.id).toBe("notion")
      expect(run.namespace?.name).toBe("notion")
      expect(run.rpc?.id).toBe("notion")
      expect(run.rpc?.events).toEqual(["changed", "account"])
      const expected = [
        "accounts_add",
        "accounts_list",
        "accounts_remove",
        "calendar_agenda",
        "comments_read",
        "commit_calendar_cancel",
        "commit_calendar_create",
        "commit_calendar_update",
        "commit_comment",
        "commit_database_create",
        "commit_database_update",
        "commit_meeting_note_create",
        "commit_page_create",
        "commit_page_delete",
        "commit_page_duplicate",
        "commit_page_move",
        "commit_page_restore",
        "commit_page_update",
        "commit_view_create",
        "databases_read",
        "events_list",
        "plan_calendar_cancel",
        "plan_calendar_create",
        "plan_calendar_update",
        "plan_comment",
        "plan_database_create",
        "plan_database_update",
        "plan_meeting_note_create",
        "plan_page_create",
        "plan_page_delete",
        "plan_page_duplicate",
        "plan_page_move",
        "plan_page_restore",
        "plan_page_update",
        "plan_revoke",
        "plan_view_create",
        "probe",
        "revoke",
        "status",
        "users_read",
      ]
      expect(run.tools.map((tool) => tool.name).sort()).toEqual(expected)

      const missing = await run.call("events_list", {}, {})
      expect(missing).toMatchObject({ ok: false, code: "ACCOUNT_REQUIRED" })

      const unknown = await run.call("events_list", { account: "nobodyhere" }, {})
      expect(unknown).toMatchObject({ ok: false, code: "ACCOUNT_UNKNOWN" })

      const status = await run.call("status", {}, {})
      expect(status.ok).toBe(true)
      if (!status.ok) return
      const answer = status.output as { name: string; version: string; host: { version: string; range: string; tested: string[] }; accounts: { alias: string; server?: string }[]; state: string }
      expect(answer.name).toBe("notion")
      expect(answer.version).toBe(version)
      expect(answer.host).toMatchObject({ version: HOST_VERSION, range: "2.6.7", tested: [] })
      expect(answer.accounts.map((account) => [account.alias, account.server])).toEqual([["work", "notion-work"], ["personal", "notion-personal"]])
    } finally {
      await run.close()
    }
  }, 120_000)

  test("starts on any other host and reports it as untested in status", async () => {
    expect(existsSync(join(root, "dist", "index.js")), "run npm run bundle before the host test").toBe(true)
    for (const version of ["2.6.4", "2.7.0"]) {
      const run = await createHost({ directory: root, version, pluginId: "notion", options: { access: "all", accounts: { work: {}, personal: {} } } })
      try {
        expect(run.failure).toBeUndefined()
        expect(run.refusal).toBeUndefined()
        const status = await run.call("status", {}, {})
        expect(status.ok).toBe(true)
        if (status.ok) {
          const answer = status.output as { host: { version: string; range: string; tested: string[]; note?: string } }
          expect(answer.host.version).toBe(version)
          expect(answer.host.range).toBe("2.6.7")
          expect(answer.host.tested).toEqual([])
          expect(answer.host.note).toContain(`OpenCode ${version} is untested with notion`)
        }
      } finally {
        await run.close()
      }
    }
    const ignored = await createHost({ directory: root, version: "2.7.0", pluginId: "notion", options: { access: "all", accounts: { work: {}, personal: {} }, allowUntestedHost: true } })
    try {
      expect(ignored.failure).toBeUndefined()
      expect(ignored.refusal).toBeUndefined()
    } finally {
      await ignored.close()
    }
  }, 120_000)
})
