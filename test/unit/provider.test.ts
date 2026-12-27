import { describe, expect, test } from "vitest"
import { answerOf, createProvider, notionUrl } from "../../src/provider/notion.ts"
import { methodCall } from "../support/call.ts"
import { WORKSPACES } from "../support/fake-notion.ts"
import { createFakeTools, type FakeWorkspace } from "../support/fake-tools.ts"

const readerFor = (workspaces: Readonly<Record<string, FakeWorkspace>> = WORKSPACES) => {
  const fake = createFakeTools({ workspaces })
  const provider = createProvider({ tool: fake.tool, mcp: fake.mcp, owned: () => true })
  return { fake, reader: provider.reader("work", methodCall("work")) }
}

describe("the provider", () => {
  test("reads the alias's server, not another alias's", async () => {
    const { fake, reader } = readerFor()
    const identity = await reader.identity()
    expect(identity.owner.id).toBe("notion:u-ana")
    expect(identity.workspace).toEqual({ id: "ws-work", label: "Northwind Studio" })
    expect(fake.calls.map((call) => `${call.alias}:${call.tool}`)).toEqual(["work:notion-get-self"])
  })

  test("reads and orders a notion-search answer, with the URL host filter", async () => {
    const { reader } = readerFor()
    const answer = await reader.search({
      query: "",
      sort: "last_edited",
      filters: { last_edited_date_range: { start_date: "2026-11-15" }, edited_by_user_ids: ["me"] },
      page_size: 50,
      max_highlight_length: 0,
    })
    expect(answer.items.map((item) => item.id)).toEqual(["p-work-2", "p-work-4", "p-work-1"])
    expect(answer.items.find((item) => item.id === "p-work-1")?.url).toBe("https://app.notion.com/p/p-work-1")
    expect(answer.items.find((item) => item.id === "p-work-4")?.url).toBeNull()
  })

  test("refuses an alias whose server needs a sign-in", async () => {
    const { reader } = readerFor({ work: { ...WORKSPACES.work, status: "needs_auth" } })
    await expect(reader.identity()).rejects.toMatchObject({ code: "NEEDS_SIGN_IN" })
  })

  test("maps Notion's rate limit with its retry-after", async () => {
    const { reader } = readerFor({ work: { ...WORKSPACES.work, failure: "rate_limited retry_after_seconds 30" } })
    await expect(
      reader.search({
        query: "",
        sort: "last_edited",
        filters: { last_edited_date_range: { start_date: "2026-11-15" }, edited_by_user_ids: ["me"] },
        page_size: 50,
        max_highlight_length: 0,
      }),
    ).rejects.toMatchObject({ code: "RATE_LIMITED", retryAfterSec: 30 })
  })

  test("maps HTTP 429 and Retry-After variants (including MCP isError payloads) and ignores non-rate-limit 429 counts", async () => {
    const searchReq = {
      query: "" as const,
      sort: "last_edited" as const,
      filters: { last_edited_date_range: { start_date: "2026-11-15" }, edited_by_user_ids: ["me"] as const },
      page_size: 50,
      max_highlight_length: 0 as const,
    }
    const http429 = readerFor({ work: { ...WORKSPACES.work, failure: "HTTP 429 Too Many Requests; Retry-After: 18" } })
    await expect(http429.reader.search(searchReq)).rejects.toMatchObject({
      code: "RATE_LIMITED",
      retryAfterSec: 18,
      next: expect.stringContaining("18 seconds"),
    })

    const json429 = readerFor({ work: { ...WORKSPACES.work, failure: '{"code":"rate_limited","retry_after_seconds":25}' } })
    await expect(json429.reader.search(searchReq)).rejects.toMatchObject({
      code: "RATE_LIMITED",
      retryAfterSec: 25,
    })

    const fake = createFakeTools({ workspaces: WORKSPACES })
    const isErrorProvider = createProvider({
      tool: {
        list: async () => [
          {
            id: "notion-work_notion-search",
            name: "notion-search",
            execute: async () => ({ isError: true, content: [{ type: "text", text: "HTTP 429 Too Many Requests; Retry-After: 12" }] }),
          },
        ],
      } as never,
      mcp: fake.mcp,
      owned: () => true,
    })
    await expect(isErrorProvider.reader("work", methodCall("work")).search(searchReq)).rejects.toMatchObject({
      code: "RATE_LIMITED",
      retryAfterSec: 12,
    })

    for (const message of [
      "429 pages exceeded limit",
      "page-429 missing",
      "Found 429 documents matching query",
      "page 429 not found",
      "line 429 syntax error",
      "row 429 invalid",
      "exit code 429",
      "error code 429",
      "page error 429",
      "internal error 429 in parser",
      "found status 429",
    ]) {
      const normal = readerFor({ work: { ...WORKSPACES.work, failure: message } })
      await expect(normal.reader.search(searchReq), message).rejects.toMatchObject({ code: "UNAVAILABLE" })
    }

    const quotedStatus = readerFor({ work: { ...WORKSPACES.work, failure: 'status="429"' } })
    await expect(quotedStatus.reader.search(searchReq)).rejects.toMatchObject({ code: "RATE_LIMITED" })
  })

  test("parses Retry-After units, quoted strings and dates strictly with linear-time bounded scanning", async () => {
    const searchReq = {
      query: "" as const,
      sort: "last_edited" as const,
      filters: { last_edited_date_range: { start_date: "2026-11-15" }, edited_by_user_ids: ["me"] as const },
      page_size: 50,
      max_highlight_length: 0 as const,
    }

    const cases: readonly [string, number | undefined][] = [
      ["429 Retry-After: 5 minutes", 300],
      ["429 Retry-After: 2 hours", 7200],
      ["429 Retry-After: 500 ms", 1],
      ["429 Retry-After: 120s", 120],
      ["429 Retry-After: 120 sec", 120],
      ["429 Retry-After: 120 seconds", 120],
      ['{"code":"rate_limited","retryAfterSec": "30"}', 30],
      ['rate_limited retry_after_seconds:"15"', 15],
      ["429 Retry-After: 999999", 86_400],
      ["429 Retry-After: 9007199254740991 hours", 86_400],
      ["HTTP 429 not_retry_after: 30", undefined],
      ["HTTP 429 myRetryAfter: 30", undefined],
      ["429 Retry-After: 1.5", undefined],
      ["429 Retry-After: 1.2.3", undefined],
      ["429 Retry-After: 2026-12-27T19:01:00Z", undefined],
      ["429 Retry-After: Sun, 31 Feb 2027 19:01:00 GMT", undefined],
      ['429 Retry-After: "Sun, 31 Feb 2027 19:01:00 GMT"', undefined],
      ["429 Retry-After: Sun, 27 Dec 2026 19:01:99 GMT", undefined],
    ]
    for (const [failure, expected] of cases) {
      const { reader } = readerFor({ work: { ...WORKSPACES.work, failure } })
      await expect(reader.search(searchReq), failure).rejects.toSatisfy((error: unknown) => {
        const err = error as { code?: string; retryAfterSec?: number }
        return err.code === "RATE_LIMITED" && err.retryAfterSec === expected
      })
    }

    // Large whitespace and repeated-key inputs complete quickly (< 10 ms).
    const longInput = readerFor({ work: { ...WORKSPACES.work, failure: `rate_limited retry_after${" ".repeat(100_000)}x` } })
    const start = performance.now()
    await expect(longInput.reader.search(searchReq)).rejects.toMatchObject({ code: "RATE_LIMITED" })
    expect(performance.now() - start).toBeLessThan(10)

    const repeatedKeys = readerFor({ work: { ...WORKSPACES.work, failure: `rate_limited ${"retry_after ".repeat(5_000)}10` } })
    const repeatStart = performance.now()
    await expect(repeatedKeys.reader.search(searchReq)).rejects.toMatchObject({ code: "RATE_LIMITED" })
    expect(performance.now() - repeatStart).toBeLessThan(10)

    // Unquoted RFC 7231 HTTP-date parses relative seconds cleanly, including when followed by another comma clause.
    const futureHttpDate = new Date(Math.ceil((Date.now() + 90_000) / 1000) * 1000).toUTCString()
    const httpDateCase = readerFor({ work: { ...WORKSPACES.work, failure: `HTTP 429; Retry-After: ${futureHttpDate}, try later` } })
    await expect(httpDateCase.reader.search(searchReq)).rejects.toSatisfy((error: unknown) => {
      const err = error as { code?: string; retryAfterSec?: number }
      return err.code === "RATE_LIMITED" && err.retryAfterSec !== undefined && err.retryAfterSec > 0 && err.retryAfterSec <= 120
    })

    // Future ISO-8601 date-time with timezone parses relative seconds cleanly, never the year.
    const futureIso = new Date(Date.now() + 90_000).toISOString()
    const isoCase = readerFor({ work: { ...WORKSPACES.work, failure: `429 Retry-After: ${futureIso}` } })
    await expect(isoCase.reader.search(searchReq)).rejects.toSatisfy((error: unknown) => {
      const err = error as { code?: string; retryAfterSec?: number }
      return err.code === "RATE_LIMITED" && err.retryAfterSec !== undefined && err.retryAfterSec > 0 && err.retryAfterSec <= 120
    })

    // status === 429 with rate_limited text past byte 4096 still classifies as RATE_LIMITED.
    const fake = createFakeTools({ workspaces: WORKSPACES })
    const status429Error = Object.assign(new Error(`${"x".repeat(4_200)} rate_limited`), { _tag: "Tool.Error", status: 429 })
    const status429Provider = createProvider({
      tool: {
        list: async () => [
          {
            id: "notion-work_notion-search",
            name: "notion-search",
            execute: async () => {
              throw status429Error
            },
          },
        ],
      } as never,
      mcp: fake.mcp,
      owned: () => true,
    })
    await expect(status429Provider.reader("work", methodCall("work")).search(searchReq)).rejects.toMatchObject({ code: "RATE_LIMITED" })

    // Circular and BigInt output on isError: true must not crash, and structuredContent rate limits are classified.
    const circular: Record<string, unknown> = { ok: false }
    circular["self"] = circular
    for (const output of [circular, { id: 1n }]) {
      const safeProvider = createProvider({
        tool: {
          list: async () => [{ id: "notion-work_notion-search", name: "notion-search", execute: async () => ({ isError: true, output }) }],
        } as never,
        mcp: fake.mcp,
        owned: () => true,
      })
      await expect(safeProvider.reader("work", methodCall("work")).search(searchReq)).rejects.toMatchObject({ code: "UNAVAILABLE" })
    }

    const structuredProvider = createProvider({
      tool: {
        list: async () => [
          {
            id: "notion-work_notion-search",
            name: "notion-search",
            execute: async () => ({ isError: true, structuredContent: { code: "rate_limited", retry_after_seconds: 25 } }),
          },
        ],
      } as never,
      mcp: fake.mcp,
      owned: () => true,
    })
    await expect(structuredProvider.reader("work", methodCall("work")).search(searchReq)).rejects.toMatchObject({
      code: "RATE_LIMITED",
      retryAfterSec: 25,
    })

    // Multi-part isError content respects the 4,096-character join bound consistently between run() and upstreamFailed().
    const manyChunksProvider = createProvider({
      tool: {
        list: async () => [
          {
            id: "notion-work_notion-search",
            name: "notion-search",
            execute: async () => ({
              isError: true,
              content: [...Array.from({ length: 2_048 }, () => ({ type: "text", text: "a" })), { type: "text", text: "rate_limited" }],
            }),
          },
        ],
      } as never,
      mcp: fake.mcp,
      owned: () => true,
    })
    await expect(manyChunksProvider.reader("work", methodCall("work")).search(searchReq)).rejects.toMatchObject({
      code: "UNAVAILABLE",
      what: expect.stringContaining("answered in a shape this plugin does not read"),
    })
  })

  test("keeps only an https URL on a declared host, without its query", () => {
    expect(notionUrl("https://app.notion.com/p/one?pvs=4#top")).toBe("https://app.notion.com/p/one")
    expect(notionUrl("https://www.notion.so/two")).toBe("https://www.notion.so/two")
    expect(notionUrl("https://example.com/three")).toBeNull()
    expect(notionUrl("http://notion.so/four")).toBeNull()
    expect(notionUrl(42)).toBeNull()
  })

  test("reads a tool answer from structured output or its text", () => {
    expect(answerOf({ output: { a: 1 } })).toEqual({ a: 1 })
    expect(answerOf({ content: [{ type: "text", text: '{"b":2}' }] })).toEqual({ b: 2 })
    expect(answerOf({ content: "not json" })).toBeUndefined()
    expect(answerOf({ content: [] })).toBeUndefined()
    expect(answerOf({ content: [{ type: "text", text: "  " }] })).toBeUndefined()
    expect(answerOf({ isError: true, output: { id: "x" } })).toBeUndefined()
    expect(answerOf(undefined)).toBeUndefined()
  })

  test("reads the real MCP structuredContent wrapper and refuses inconsistent structured output or text", () => {
    const payload = { id: "comment-1", object: "comment" }
    expect(answerOf({ structuredContent: payload, content: [{ type: "text", text: JSON.stringify(payload) }] })).toEqual(payload)
    expect(answerOf({ output: payload, content: [{ type: "text", text: JSON.stringify(payload) }] })).toEqual(payload)
    expect(answerOf({ structuredContent: payload, output: payload, content: [{ type: "text", text: JSON.stringify(payload) }] })).toEqual(payload)
    expect(answerOf({ structuredContent: payload, output: { ...payload, id: "other" } })).toBeUndefined()
    expect(answerOf({ structuredContent: payload, content: [{ type: "text", text: JSON.stringify({ ...payload, id: "other" }) }] })).toBeUndefined()
    expect(answerOf({ output: payload, content: [{ type: "text", text: "not JSON" }] })).toBeUndefined()
    expect(answerOf({ structuredContent: payload, content: [{ type: "text", text: "not JSON" }] })).toBeUndefined()
    expect(answerOf({ structuredContent: payload })).toEqual(payload)
    expect(answerOf({ content: [{ type: "text", text: JSON.stringify(payload) }], output: JSON.stringify(payload) })).toEqual(payload)
    expect(answerOf({ content: [{ type: "text", text: '{"id":"one"}' }], output: '{"id":"two"}' })).toBeUndefined()
  })

  test("preserves the exact provider subject and workspace id bytes", async () => {
    const workspace = {
      ...WORKSPACES.work,
      id: "WS-Case",
      user: { ...WORKSPACES.work.user, id: "U-Case" },
    }
    const { reader } = readerFor({ work: workspace })
    const identity = await reader.identity()
    expect(identity.owner.id).toBe("notion:U-Case")
    expect(identity.workspace?.id).toBe("WS-Case")
  })

  test("refuses an empty or malformed write result as an explicit uncertain outcome", async () => {
    const fake = createFakeTools({ workspaces: WORKSPACES })
    const provider = createProvider({
      tool: {
        list: async () => [
          {
            id: "notion-work_notion-create-comment",
            name: "notion-create-comment",
            execute: async () => ({ content: [] }),
          },
        ],
      } as never,
      mcp: fake.mcp,
      owned: () => true,
    })
    const reader = provider.reader("work", methodCall("work"))
    await expect(reader.call("notion-create-comment", {}, "write")).rejects.toMatchObject({
      code: "UNAVAILABLE",
      next: expect.stringContaining("do not repeat the write automatically"),
    })
  })
})
