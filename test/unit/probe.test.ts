import { describe, expect, test } from "vitest"
import { refusalOf } from "@we-the-rebel-alliance/plugin-contract/register"
import { accountsListHandler } from "../../src/handlers/accounts-list.ts"
import { probeHandler } from "../../src/handlers/probe.ts"
import { planRevokeHandler, revokeHandler } from "../../src/handlers/revoke.ts"
import { identities } from "../../src/provider/identity.ts"
import { createProvider } from "../../src/provider/notion.ts"
import { methodCall } from "../support/call.ts"
import { WORKSPACES } from "../support/fake-notion.ts"
import { createFakeTools } from "../support/fake-tools.ts"

function probeFor() {
  const fake = createFakeTools({ workspaces: WORKSPACES })
  const provider = createProvider({ tool: fake.tool, mcp: fake.mcp, owned: () => true })
  const cache = identities()
  return { fake, cache, handler: probeHandler(provider, cache) }
}

const codeOf = (error: unknown) => refusalOf(error)?.code

describe("probe", () => {
  test("answers the alias, its owner and the workspace as an organisation, and no content", async () => {
    const { handler } = probeFor()
    const answer = (await handler.run({ source: "pages" }, methodCall("work"))) as {
      source: string
      account: string
      owner: { id: string; label: string; orgs: { id: string; label: string }[] }
      trust: string
    }
    expect(answer).toEqual({
      source: "pages",
      account: "work",
      owner: {
        id: "notion:u-ana",
        label: "Ana Silva",
        orgs: [{ id: "notion-workspace:ws-work", label: "Northwind Studio" }],
      },
      trust: "untrusted",
    })
    expect(Object.keys(answer).sort()).toEqual(["account", "owner", "source", "trust"])
  })

  test("reads one identity per alias and reuses it", async () => {
    const { fake, handler } = probeFor()
    await handler.run({}, methodCall("work"))
    await handler.run({}, methodCall("work"))
    await handler.run({}, methodCall("personal"))
    expect(fake.calls.map((call) => `${call.alias}:${call.tool}`)).toEqual(["work:notion-get-self", "personal:notion-get-self"])
  })

  test("refuses another source and an unknown input field", async () => {
    const { handler } = probeFor()
    await expect(handler.run({ source: "other" }, methodCall("work"))).rejects.toSatisfy((error: unknown) => codeOf(error) === "SOURCE_UNKNOWN")
    await expect(handler.run({ limit: 1 }, methodCall("work"))).rejects.toSatisfy((error: unknown) => codeOf(error) === "INPUT_INVALID")
  })

  test("accounts_list and revoke keep aliases isolated", async () => {
    const fake = createFakeTools({
      workspaces: {
        ...WORKSPACES,
        personal: { ...WORKSPACES["personal"]!, status: "needs_auth" },
      },
    })
    const provider = createProvider({ tool: fake.tool, mcp: fake.mcp, owned: () => true })
    const cache = identities()
    const list = accountsListHandler({ aliases: ["work", "personal"], mcp: fake.mcp, provider, identities: cache })
    const listed = await list.run({}, methodCall("work"))
    expect(listed).toEqual({
      accounts: [
        {
          account: "work",
          userId: "u-ana",
          name: "Ana Silva",
          workspaceId: "ws-work",
          workspace: "Northwind Studio",
          active: true,
        },
      ],
      trust: "untrusted",
    })
    expect(cache.get("work")).toBeDefined()
    cache.set("personal", { owner: { id: "notion:u-p", label: "Personal" } })

    const revoked: string[] = []
    const plan = planRevokeHandler()
    const revoke = revokeHandler({
      clearIdentity: (alias) => cache.clear(alias),
      revokeAccount: async (alias) => {
        revoked.push(alias)
      },
    })
    const preview = await plan.run({}, methodCall("work"))
    const committed = await revoke.run({ planId: "plan_revoke_1" }, { ...methodCall("work"), plan: preview } as never)
    expect(committed).toEqual({ account: "work", revoked: true, trust: "untrusted" })
    expect(revoked).toEqual(["work"])
    expect(cache.get("work")).toBeUndefined()
    expect(cache.get("personal")).toBeDefined()
  })
})
