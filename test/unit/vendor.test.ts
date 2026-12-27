import { describe, expect, test } from "vitest"
import { effectFor, evaluate, rulesFor, toolAction } from "@we-the-rebel-alliance/plugin-contract/access"
import { checkManifest } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { manifest } from "../../src/manifest.ts"
import { classifyNotionMcpCall } from "../../src/mcp-routes.ts"
import { createProvider } from "../../src/provider/notion.ts"
import { methodCall } from "../support/call.ts"
import { SENSITIVE_READS, VENDOR_TOOLS, createSyntheticVendor } from "../support/vendor-tools.ts"

const vendorDeclared = Object.keys(manifest.methods)
  .filter((name) => name.startsWith("mcp:"))
  .map((name) => name.slice("mcp:".length))

describe("the 79 pass-through vendor methods", () => {
  test("declares exactly the vendor catalogue, with no wildcard and no account selector", () => {
    expect(vendorDeclared).toHaveLength(79)
    expect([...vendorDeclared].sort()).toEqual([...VENDOR_TOOLS].sort())
    expect(new Set(VENDOR_TOOLS).size).toBe(79)
    expect(manifest.methods["mcp:*"]).toBeUndefined()
    for (const tool of VENDOR_TOOLS) {
      const method = manifest.methods[`mcp:${tool}`]
      expect(method, tool).toBeDefined()
      expect(method?.accounts ?? "none", tool).toBe("none")
      expect(method?.description, tool).toBeUndefined()
      expect(method?.input, tool).toBeUndefined()
    }
  })

  test("keeps every alias server action distinct and collision-free", () => {
    const aliases = ["default", "work", "personal"]
    const actions = aliases.flatMap((alias) => {
      const server = alias === "default" ? "notion" : `notion-${alias}`
      return VENDOR_TOOLS.map((tool) => toolAction(server, tool))
    })
    expect(actions).toHaveLength(79 * aliases.length)
    expect(new Set(actions.map((action) => action.toLowerCase())).size).toBe(actions.length)

    // A new row whose OpenCode-normalised action or case-folded name collides is refused at both names.
    const colliding = structuredClone(manifest) as { methods: Record<string, unknown> }
    colliding.methods["mcp:notion.search"] = { class: "read", accounts: "none" }
    colliding.methods["mcp:notion_search"] = { class: "read", accounts: "none" }
    const checked = checkManifest(colliding)
    expect(checked.ok).toBe(false)
    if (!checked.ok) {
      expect(checked.problems.some((problem) => problem.includes("collides with"))).toBe(true)
      expect(checked.problems.filter((problem) => problem.includes("collides with"))).toHaveLength(2)
    }
    const caseCollision = structuredClone(manifest) as { methods: Record<string, unknown> }
    caseCollision.methods["mcp:Notion-Search"] = { class: "read", accounts: "none" }
    expect(checkManifest(caseCollision).ok).toBe(false)
  })

  test("classifies every vendor method individually and keeps sensitive reads asking at every level", () => {
    const counted = { read: 0, write: 0, send: 0, share: 0, delete: 0, export: 0, admin: 0 }
    for (const tool of VENDOR_TOOLS) {
      const method = manifest.methods[`mcp:${tool}`]!
      counted[method.class]++
    }
    expect(counted).toEqual({ read: 38, write: 19, send: 7, share: 1, delete: 5, export: 3, admin: 6 })

    const askClasses = new Set(["send", "share", "delete", "export", "admin"])
    const sensitive = VENDOR_TOOLS.filter(
      (tool) => manifest.methods[`mcp:${tool}`]?.class === "read" && manifest.methods[`mcp:${tool}`]?.effect === "ask",
    )
    expect([...sensitive].sort()).toEqual([...SENSITIVE_READS].sort())
    for (const tool of VENDOR_TOOLS) {
      const method = manifest.methods[`mcp:${tool}`]!
      const expectsAsk =
        askClasses.has(method.class) || (method.class === "read" && (SENSITIVE_READS as readonly string[]).includes(tool))
      expect(method.effect, tool).toBe(expectsAsk ? "ask" : undefined)
      for (const level of ["all", "ask-changes", "read-only"] as const) {
        const expected = effectFor(method, level)
        const rules = rulesFor(manifest, level, ["work", "personal"])
        expect(evaluate(rules, toolAction("notion-work", tool), "*"), `${tool} work ${level}`).toBe(expected)
        expect(evaluate(rules, toolAction("notion-personal", tool), "*"), `${tool} personal ${level}`).toBe(expected)
        // A work-only rule set never allows the personal alias's action.
        const workOnly = rulesFor(manifest, level, ["work"])
        expect(evaluate(workOnly, toolAction("notion-personal", tool), "*"), `${tool} cross ${level}`).not.toBe("allow")
      }
      if ((SENSITIVE_READS as readonly string[]).includes(tool)) {
        expect(effectFor(manifest.methods[`mcp:${tool}`]!, "all"), tool).toBe("ask")
      }
    }
  })

  test("keeps raw pass-through MCP writes denied at read-only and asks at ask-changes", () => {
    const rawWrites = VENDOR_TOOLS.filter((tool) => manifest.methods[`mcp:${tool}`]!.class !== "read")
    expect(rawWrites.length).toBe(41)
    const readOnly = rulesFor(manifest, "read-only", ["work", "personal"])
    for (const tool of rawWrites) {
      const method = manifest.methods[`mcp:${tool}`]!
      expect(effectFor(method, "read-only"), tool).toBe("deny")
      expect(effectFor(method, "ask-changes"), tool).toBe("ask")
      expect(evaluate(readOnly, toolAction("notion-work", tool), "*"), tool).toBe("deny")
    }
  })

  test("every vendor method runs through its alias's synthetic MCP server, and nowhere else", async () => {
    const fake = createSyntheticVendor(["work", "personal"])
    const provider = createProvider({ tool: fake.tool, mcp: fake.mcp, owned: () => true })
    for (const alias of ["work", "personal"]) {
      const reader = provider.reader(alias, methodCall(alias))
      for (const tool of VENDOR_TOOLS) {
        const input = { call: `${alias}:${tool}` }
        const answer = await reader.call(tool, input)
        expect(answer).toEqual({ ok: true, alias, server: `notion-${alias}`, tool, echo: input })
      }
    }
    expect(fake.calls).toHaveLength(158)
    for (const [index, call] of fake.calls.entries()) {
      const expectedAlias = index < 79 ? "work" : "personal"
      const expectedTool = VENDOR_TOOLS[index % 79]!
      expect(call.alias).toBe(expectedAlias)
      expect(call.server).toBe(`notion-${expectedAlias}`)
      expect(call.tool).toBe(expectedTool)
      expect(call.input).toEqual({ call: `${expectedAlias}:${expectedTool}` })
    }
  })

  test("a conflicting user server is refused before any vendor call, and a missing tool names the connection state", async () => {
    const fake = createSyntheticVendor(["default"])
    const conflicted = createProvider({ tool: fake.tool, mcp: fake.mcp, owned: () => false })
    await expect(conflicted.reader("default", methodCall("default")).call("notion-search", {})).rejects.toMatchObject({
      code: "UNAVAILABLE",
      next: expect.stringContaining("Point mcp.servers.notion"),
    })
    expect(fake.calls).toEqual([])

    const signedOut = createSyntheticVendor(["default"], { status: { default: "needs_auth" } })
    const signedOutProvider = createProvider({ tool: signedOut.tool, mcp: signedOut.mcp, owned: () => true })
    await expect(signedOutProvider.reader("default", methodCall("default")).call("notion-search", {})).rejects.toMatchObject({
      code: "NEEDS_SIGN_IN",
    })

    const missing = createSyntheticVendor(["work"], { omit: { work: ["notion-fetch"] } })
    const missingProvider = createProvider({ tool: missing.tool, mcp: missing.mcp, owned: () => true })
    await expect(missingProvider.reader("work", methodCall("work")).call("notion-fetch", {})).rejects.toMatchObject({
      code: "UNAVAILABLE",
      what: expect.stringContaining("does not list notion-fetch"),
    })
  })
})

describe("input-based delete classification for Notion MCP write tools", () => {
  test("classifies database trashing, DROP/ALTER COLUMN, null properties, and remove_files as delete and forced", () => {
    const destructive: readonly [string, Record<string, unknown>][] = [
      ["notion-update-data-source", { data_source_id: "ds-1", in_trash: true }],
      ["notion-update-data-source", { data_source_id: "ds-1", in_trash: "true" }],
      ["notion-update-data-source", { data_source_id: "ds-1", statements: 'DROP COLUMN "Owner"' }],
      ["notion-update-data-source", { data_source_id: "ds-1", statements: 'drop column "Owner"' }],
      ["notion-update-data-source", { data_source_id: "ds-1", statements: ['ALTER COLUMN "Status" TYPE TEXT'] }],
      ["notion-update-data-source", { data_source_id: "ds-1", properties: { Owner: null } }],
      ["notion-update-folder", { folder_id: "f-1", command: "remove_files", file_urls: ["https://example.com/a"] }],
      ["notion-update-folder", { folder_id: "f-1", command: "REMOVE_FILES", file_urls: ["https://example.com/a"] }],
    ]
    for (const [tool, input] of destructive) {
      expect(classifyNotionMcpCall(tool, input), `${tool} ${JSON.stringify(input)}`).toEqual({ class: "delete", forced: true })
    }

    const normal: readonly [string, unknown][] = [
      ["notion-update-data-source", { data_source_id: "ds-1", in_trash: false }],
      ["notion-update-data-source", { data_source_id: "ds-1", statements: 'ADD COLUMN "Notes" TEXT' }],
      ["notion-update-data-source", { data_source_id: "ds-1", properties: { Notes: { rich_text: {} } } }],
      ["notion-update-folder", { folder_id: "f-1", command: "add_files", file_upload_ids: ["u-1"] }],
      ["notion-update-folder", { folder_id: "f-1", command: "add_subfolder", title: "Docs" }],
      ["notion-update-page", { page_id: "p-1", command: "update_properties", properties: { title: "Hi" } }],
      ["notion-update-data-source", "not-an-object"],
    ]
    for (const [tool, input] of normal) {
      expect(classifyNotionMcpCall(tool, input), `${tool} ${JSON.stringify(input)}`).toBeUndefined()
    }
  })
})
