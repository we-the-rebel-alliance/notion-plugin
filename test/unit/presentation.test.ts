import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, test } from "vitest"
import { indexPresentation } from "@we-the-rebel-alliance/plugin-contract/kit"
import { manifestHash } from "@we-the-rebel-alliance/plugin-contract/manifest"
import {
  connectionCard,
  connectionPage,
  connectionView,
  parsePresentation,
  type ConnectionInput,
  type ConnectionTarget,
} from "@we-the-rebel-alliance/plugin-contract/presentation"
import { manifest } from "../../src/manifest.ts"

const root = join(import.meta.dirname, "..", "..")
const rawPresentation = JSON.parse(readFileSync(join(root, "presentation.v1.json"), "utf8")) as unknown
const presentation = parsePresentation(rawPresentation, manifest)
const scenarios = JSON.parse(readFileSync(join(root, "fixtures", "presentation.json"), "utf8")) as {
  readonly neutral: ConnectionInput
  readonly alternateBrand: ConnectionInput
  readonly requestedScopes: readonly string[]
  readonly verifiedScopes: readonly string[]
  readonly target: ConnectionTarget
  readonly observation: { readonly state: "ready"; readonly grantedScopes: readonly string[] }
  readonly wrongAccountObservation: { readonly state: "ready"; readonly grantedScopes: readonly string[]; readonly target: ConnectionTarget }
  readonly wrongAliasObservation: { readonly state: "ready"; readonly grantedScopes: readonly string[]; readonly target: ConnectionTarget }
}
const providerIcon = `data:image/png;base64,${readFileSync(join(root, "assets", "icon-128.png")).toString("base64")}`

const base = (): ConnectionInput => ({ presentation, providerIcon, stage: "review" })

describe("host-owned connection presentation", () => {
  test("indexes the sidecar and artwork with the installed manifest hash", () => {
    expect(presentation.schemaVersion).toBe(1)
    expect(presentation.provider).toEqual({ id: manifest.plugin.name, label: manifest.plugin.title })
    expect(presentation.connection?.accountLabel).toBe("Notion workspace")
    expect(presentation.connection?.scopeDescriptions?.["default"]).toContain("Use Notion tools")
    const indexed = indexPresentation(root)
    expect(indexed.presentation).toEqual(presentation)
    expect(indexed.manifestHash).toBe(manifestHash(manifest))
    expect(indexed.presentationHash).toMatch(/^sha256:[0-9a-f]{64}$/)
    expect(indexed.artwork.map((art) => [art.type, art.size])).toEqual([
      ["image/svg+xml", undefined],
      ["image/png", 128],
      ["image/png", 256],
    ])
  })

  test("renders a neutral and an alternate-brand review screen from the same provider copy and artwork", () => {
    const neutral = connectionPage({ ...base(), ...scenarios.neutral })
    expect(neutral).toContain(providerIcon)
    expect(neutral).toContain("Connect Notion")
    expect(neutral).toContain("default")
    expect(neutral).toContain("Use Notion tools with your workspace permissions")
    expect(neutral).not.toContain("Sample Studio")
    expect(neutral).toMatch(/default-src 'none'/)
    expect(neutral).not.toMatch(/<script|<form|<a |<iframe/)

    const alternate = connectionPage({ ...base(), ...scenarios.alternateBrand })
    expect(alternate).toContain(providerIcon)
    expect(alternate).toContain("Sample Studio")
    expect(alternate).toContain("Connect Notion · Sample Studio")
    expect(alternate).toContain("data-theme=\"dark\"")
    expect(alternate).toMatch(/--accent:#3454bc/i)
    expect(alternate).not.toMatch(/<script|<form|<a |<iframe/)

    const card = connectionCard({ ...base(), ...scenarios.alternateBrand }, "Review access")
    expect(card).toContain("Sample Studio")
    expect(card).toContain("Use Notion tools")
    expect(card).toMatch(/<button type="button"[^>]*>Review access<\/button>/)
  })

  test("shows requested scopes at review and only verified scopes after connection", () => {
    const review = connectionView({
      ...base(),
      stage: "review",
      account: "work",
      scopes: [...scenarios.requestedScopes, "unknown:scope", "constructor"],
    })
    expect(review.stage).toBe("review")
    expect(review.accountLabel).toBe("Notion workspace")
    expect(review.account).toBe("work")
    expect(review.access).toEqual([
      { scope: "default", description: presentation.connection!.scopeDescriptions!["default"] },
      { scope: "notion:example", description: "notion:example" },
      { scope: "unknown:scope", description: "unknown:scope" },
      { scope: "constructor", description: "constructor" },
    ])

    const connected = connectionView({
      ...base(),
      stage: "connected",
      account: "work",
      target: scenarios.target,
      observation: { ...scenarios.observation, target: scenarios.target },
    })
    expect(connected.stage).toBe("connected")
    expect(connected.account).toBe("work")
    expect(connected.access).toEqual([{ scope: "default", description: presentation.connection!.scopeDescriptions!["default"] }])
    // A requested scope that was not granted is absent from the connected screen; the host reports it as limited access.
    expect(connected.access.some((entry) => entry.scope === "notion:example")).toBe(false)

    const limited = connectionView({
      ...base(),
      stage: "connected",
      account: "work",
      scopes: ["default", "notion:example"],
      target: scenarios.target,
      observation: { state: "ready", target: scenarios.target, grantedScopes: scenarios.verifiedScopes },
    })
    expect(limited.stage).toBe("connected")
    expect(limited.access.map((entry) => entry.scope)).toEqual(["default"])
  })

  test("a callback alone stays verifying, and a wrong account or alias fails without showing access", () => {
    const received = connectionView({ ...base(), stage: "received", account: "work", scopes: ["default"] })
    expect(received.stage).toBe("received")
    expect(received.access).toEqual([])
    const verifying = connectionView({
      ...base(),
      stage: "connected",
      account: "work",
      target: scenarios.target,
      observation: { ...scenarios.observation, state: "needs_sign_in", target: scenarios.target },
    })
    expect(verifying.stage).toBe("failed")
    expect(verifying.access).toEqual([])

    for (const observation of [scenarios.wrongAccountObservation, scenarios.wrongAliasObservation]) {
      const input: ConnectionInput = {
        ...base(),
        stage: "connected",
        account: "work",
        title: "Connected",
        body: "The selected account is ready.",
        scopes: ["default"],
        target: scenarios.target,
        observation,
      }
      const view = connectionView(input)
      expect(view.stage).toBe("failed")
      expect(view.account).toBeUndefined()
      expect(view.access).toEqual([])
      expect(view.title).not.toContain("Connected")
      const page = connectionPage(input)
      expect(page).not.toContain("The selected account is ready.")
      expect(page).not.toContain("ws-personal")
      expect(page).not.toContain("person-personal")
      const card = connectionCard(input, "Continue")
      expect(card).not.toContain("<button")
      expect(card).not.toContain("Continue")
    }
  })

  test("untrusted scope and copy stay escaped text", () => {
    const hostile = '</style><script>alert("x")</script>'
    const view = connectionView({
      ...base(),
      stage: "review",
      account: hostile,
      scopes: ["default", hostile],
      title: hostile,
      body: hostile,
    })
    expect(view.access.find((entry) => entry.scope === hostile)?.description).toBe(hostile)
    const card = connectionCard({ ...base(), stage: "review", account: hostile, scopes: ["default", hostile], title: hostile, body: hostile }, hostile)
    expect(card).toContain("&lt;script&gt;")
    expect(card).not.toContain("<script>")
    const page = connectionPage({ ...base(), stage: "review", account: hostile, scopes: [hostile], title: hostile, body: hostile })
    expect(page).toContain("&lt;script&gt;")
    expect(page).not.toContain("<script>")
  })
})
