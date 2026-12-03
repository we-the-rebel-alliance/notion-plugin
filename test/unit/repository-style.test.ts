// The repository reads to the organisation's repository style: the README's sections in order, the MkDocs site whose
// nav resolves and holds every page, the docs dependencies pinned, the docs job that the required check needs, the
// Pages workflow held to the default branch, every relative link resolving, and none of the standard's legacy words in
// prose. A published package named as its identifier in code formatting is allowed, so prose() removes inline code
// before the legacy words are matched.
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { dirname, join, relative, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, test } from "vitest"
import { parse as parseYaml } from "yaml"

const root = fileURLToPath(new URL("../..", import.meta.url))
const docs = join(root, "docs")

const read = (path: string) => readFileSync(join(root, path), "utf8")
const exists = (path: string) => existsSync(join(root, path))

/** Every Markdown page under docs/, as a path relative to the repository root. */
function pagesIn(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) return pagesIn(path)
    return entry.name.endsWith(".md") ? [relative(root, path)] : []
  })
}

/** The text outside fenced code blocks, HTML comments and inline code. */
function prose(text: string): string {
  return text
    .replace(/(```|~~~).*?\1/gs, "")
    .replace(/<!--.*?-->/gs, "")
    .replace(/`[^`\n]*`/g, "")
}

const SECTIONS = ["What it does", "Contract", "Highlights", "30-second start", "Documentation", "Development", "Release", "Licence"]
const CONTRACT = ["For", "Not for", "Publishes", "Consumes", "Run by"]

/** The README's contract section, with fences and comments removed but code spans kept. */
function contractSection(text: string): string | undefined {
  const body = text.replace(/(```|~~~).*?\1/gs, "").replace(/<!--.*?-->/gs, "")
  return /^##\s+Contract\s*$([\s\S]*?)(?=^##\s|(?![\s\S]))/m.exec(body)?.[1]
}

// The standard's legacy words that this repository may name, as scripts/repository-check matches them, plus the
// README's own ban on history. The other products' names are left to the organisation's own check, because a plugin is
// host-neutral and the kit refuses an app name in its code.
const LEGACY: readonly (readonly [RegExp, string])[] = [
  [/(?<!@)\bjoe-broadhead\/(?:opencode-[a-z0-9-]+|messaging|heyjelly-deploy|[a-z0-9-]+-plugin)\b/, "an old repository path"],
  [/(?<![\w/@])opencode-mem(?:ory)?\b/, "opencode-mem"],
  [/@joe-broadhead\/[a-z0-9-]+/, "a package name outside code"],
  [/\bParley\b/, "Parley"],
  [/\bMneme\b/, "Mneme"],
  [/\b(?:split from|formerly|moved from|renamed from)\b/i, "history"],
]
const HISTORY: readonly (readonly [RegExp, string])[] = [
  [/\b(?:split from|formerly|moved from|renamed from)\b/i, "history"],
  [/\bD\d{3,4}\b/, "a decision number"],
  [/#\d+\b/, "an issue or pull-request number"],
]
const METADATA = ["README.md", "mkdocs.yml", "AGENTS.md", "CONTRIBUTING.md", "SECURITY.md", "package.json"]

interface Job {
  readonly name?: string
  readonly uses?: string
  readonly with?: Record<string, unknown>
  readonly permissions?: Record<string, string>
  readonly "runs-on"?: string
  readonly needs?: string | readonly string[]
  readonly if?: string
  readonly steps?: readonly unknown[]
}

interface Workflow {
  readonly on?: {
    readonly push?: { readonly branches?: readonly string[]; readonly tags?: readonly string[] }
    readonly pull_request?: unknown
    readonly merge_group?: unknown
    readonly workflow_dispatch?: unknown
  }
  readonly jobs?: Record<string, Job | undefined>
}

/** A job's needs, as a list, for a workflow whose one or several needs is either form. */
function needsOf(job: Job): string[] {
  const needs = job.needs
  if (needs === undefined) return []
  return typeof needs === "string" ? [needs] : [...needs]
}

/** A named job, or a failed test when the workflow does not declare it. */
function job(workflow: Workflow, name: string): Job {
  const found = workflow.jobs?.[name]
  if (found === undefined) throw new Error(`the workflow has a ${name} job`)
  return found
}

/** The reviewed commit of the organisation's reusable workflows. */
const REUSABLE = (file: string) =>
  `we-the-rebel-alliance/.github/.github/workflows/${file}@494b0603415be54b4028b4c33e4f64b1a3d98266`

describe("repository style", () => {
  test("the README has the standard's sections, in order, under a title that is not a package name", () => {
    const text = prose(read("README.md"))
    const heads = [...text.matchAll(/^##\s+(.+)$/gm)].map((match) => match[1]?.trim().toLowerCase() ?? "")
    const found = heads
      .map((head) => SECTIONS.find((section) => head.startsWith(section.toLowerCase())))
      .filter((section): section is string => section !== undefined)
    expect(found).toEqual(SECTIONS)
    const title = /^#\s+(.+)$/m.exec(text)
    expect(title).not.toBeNull()
    expect(title?.[1] ?? "").not.toContain("@")
  })

  test("the contract is five labelled lines in the README and the docs site carries it in full", () => {
    const section = contractSection(read("README.md"))
    expect(section).toBeDefined()
    const lines = [...(section ?? "").matchAll(/^\s*[-*]\s+\*\*(.+?):\*\*(.*)$/gm)].map((match) => ({
      label: match[1]?.trim() ?? "",
      text: match[2]?.trim() ?? "",
    }))
    expect(lines.map((line) => line.label)).toEqual(CONTRACT)
    for (const line of lines) expect(line.text).not.toBe("")

    expect(exists("docs/reference/contract.md")).toBe(true)
    const page = read("docs/reference/contract.md")
    for (const label of CONTRACT) expect(page).toContain(`**${label}:**`)
    expect(read("mkdocs.yml")).toContain("reference/contract.md")
  })

  test("no legacy word appears in the metadata files or in docs/", () => {
    const found: string[] = []
    for (const path of [...METADATA.filter(exists), ...pagesIn(docs)]) {
      const body = prose(read(path))
      for (const [pattern, what] of LEGACY) {
        const match = pattern.exec(body)
        if (match !== null) found.push(`${path}: ${what} (${match[0]})`)
      }
      if (path === "README.md") {
        for (const [pattern, what] of HISTORY) {
          const match = pattern.exec(body)
          if (match !== null) found.push(`${path}: ${what} (${match[0]})`)
        }
      }
    }
    expect(found).toEqual([])
  })

  test("the MkDocs site is Material, with every page in the nav and every requirement pinned", () => {
    expect(exists("mkdocs.yml")).toBe(true)
    expect(exists("docs/index.md")).toBe(true)
    expect(exists("docs/requirements.txt")).toBe(true)
    const mkdocs = read("mkdocs.yml")
    expect(mkdocs).toMatch(/^\s{2}name: material$/m)
    expect(mkdocs).toMatch(/^strict: true$/m)
    for (const section of ["Getting started:", "Guides:", "Reference:", "Development:"]) {
      expect(mkdocs).toContain(section)
    }

    const requirements = read("docs/requirements.txt")
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !line.startsWith("#"))
    expect(requirements.length).toBeGreaterThan(0)
    for (const requirement of requirements) expect(requirement).toContain("==")

    const nav = mkdocs.slice(mkdocs.indexOf("\nnav:"))
    const targets = [...nav.matchAll(/^\s+-\s+[^:\n]+:\s+(\S+\.md)\s*$/gm)].map((match) => match[1] ?? "")
    expect(targets.length).toBeGreaterThan(0)
    for (const target of targets) expect(exists(join("docs", target))).toBe(true)
    for (const page of pagesIn(docs)) {
      const inDocs = relative(docs, join(root, page))
      expect(nav).toContain(`: ${inDocs}`)
    }
    for (const directory of ["getting-started", "guides", "development"]) {
      expect(pagesIn(docs).some((page) => page.startsWith(join("docs", directory)))).toBe(true)
    }
  })

  test("ci calls the reusable plugin CI and keeps the required ci check", () => {
    const workflow = parseYaml(read(".github/workflows/ci.yml")) as Workflow
    const plugin = job(workflow, "plugin")
    expect(plugin.uses).toBe(REUSABLE("reusable-plugin-ci.yml"))
    expect(plugin.with?.runner).toBe("boxd-public")
    expect(plugin.with?.install).toBe(true)

    // The pack suite is the one step of the local gate the reusable does not run.
    const pack = job(workflow, "pack")
    expect(pack["runs-on"]).toBe("boxd-public")
    expect(JSON.stringify(pack.steps)).toContain("npm run test:pack")

    const aggregate = job(workflow, "ci")
    expect(aggregate.name).toBe("ci")
    expect(needsOf(aggregate).sort()).toEqual(["pack", "plugin"])
    // Without this condition a failed needed job skips ci, and a skipped required check passes.
    expect(aggregate.if).toBe("always()")
    expect(aggregate.steps).toBeDefined()
    // The names are not the guard: the step must compare each result with success and exit 1 on anything else.
    const aggregateText = read(".github/workflows/ci.yml")
    expect(aggregateText).toMatch(/"\$PLUGIN_RESULT" != "success"/)
    expect(aggregateText).toMatch(/"\$PACK_RESULT" != "success"/)
    expect(aggregateText).toMatch(/exit 1/)

    expect(workflow.on?.pull_request).toBeDefined()
    expect(workflow.on?.push?.branches).toContain("master")
    expect(workflow.on?.merge_group).toBeDefined()
  })

  test("the docs workflow calls the reusable Pages publish on a push to master", () => {
    const workflow = parseYaml(read(".github/workflows/docs.yml")) as Workflow
    const pages = job(workflow, "pages")
    expect(pages.uses).toBe(REUSABLE("reusable-docs-publish.yml"))
    expect(pages.with?.runner).toBe("boxd-public")
    expect(pages.permissions).toMatchObject({ contents: "read", pages: "write", "id-token": "write" })
    expect(workflow.on?.push?.branches).toContain("master")
    expect(workflow.on?.workflow_dispatch).toBeDefined()
  })

  test("the release workflow calls the reusable plugin release with a write token", () => {
    const workflow = parseYaml(read(".github/workflows/release.yml")) as Workflow
    const release = job(workflow, "release")
    expect(release.uses).toBe(REUSABLE("reusable-plugin-release.yml"))
    expect(release.with?.runner).toBe("boxd-public")
    expect(release.permissions).toMatchObject({ contents: "write" })
    expect(workflow.on?.push?.tags).toContain("v*")
  })

  test("every relative link in the README and in docs/ resolves", () => {
    const broken: string[] = []
    for (const path of ["README.md", ...pagesIn(docs).map((page) => relative(root, page))]) {
      for (const match of prose(read(path)).matchAll(/\]\(([^)\s]+)\)/g)) {
        const target = match[1] ?? ""
        if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith("#")) continue
        const file = target.split("#", 1)[0]?.split("?", 1)[0] ?? ""
        if (file.length === 0) continue
        const resolved = resolve(root, dirname(join(root, path)), file)
        if (!existsSync(resolved)) broken.push(`${path}: ${target}`)
        if (path.startsWith("docs/")) {
          const inside = relative(docs, resolved)
          if (inside.startsWith("..") || inside === "") broken.push(`${path}: ${target} leaves docs/`)
        }
      }
    }
    expect(broken).toEqual([])
  })
})
