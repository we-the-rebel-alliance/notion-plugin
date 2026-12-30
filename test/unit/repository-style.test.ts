// The repository reads to the organisation's repository style: the README's sections in order, the MkDocs site whose
// nav resolves and holds every page, the docs dependencies pinned, the docs job that the required check needs, the
// Pages workflow held to the default branch, every relative link resolving, and none of the standard's legacy words in
// prose. A published package named as its identifier in code formatting is allowed, so prose() removes inline code
// before the legacy words are matched.
import { createHash } from "node:crypto"
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { dirname, join, relative, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, test } from "vitest"
import { parse as parseYaml } from "yaml"

const root = fileURLToPath(new URL("../..", import.meta.url))
const docs = join(root, "docs")

const read = (path: string) => readFileSync(join(root, path), "utf8")
const exists = (path: string) => existsSync(join(root, path))
const sha256 = (path: string) => createHash("sha256").update(readFileSync(join(root, path))).digest("hex")

/** The self-hosted faces and the SHA-256 each attribution pins (decision 0040). */
const OPENMONO: readonly (readonly [string, string])[] = [
  ["Regular", "ad22946d643f79cd1e25e2df49f69b129ea9f720bdb9fb8019c1fa6a42894aa1"],
  ["Italic", "d990e6fe61dcd5778e145165e3c2e8c413b4bcb042762ccaab85a150b26bf25d"],
  ["SemiBold", "a1cd79ec9f6224e1bf867b9fb4af90360556ed81b35a60e73e4550a35c7efbfb"],
  ["Bold", "7d1023ccfa1a01bf78d41198f9b34eccb872a89811812bbbfb9b63a67c9ad575"],
]
const INTER: readonly (readonly [string, string])[] = [
  ["InterVariable", "693b77d4f32ee9b8bfc995589b5fad5e99adf2832738661f5402f9978429a8e3"],
  ["InterVariable-Italic", "e564f652916db6c139570fefb9524a77c4d48f30c92928de9db19b6b5c7a262a"],
]

/** Every Markdown page under docs/, as a path relative to the repository root. The font directories hold licences and
 * attribution, not site pages, so they are not in the nav. */
function pagesIn(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) return entry.name === "fonts" ? [] : pagesIn(path)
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

/** The prose without link targets, so an anchor such as `#30-second-start` is not read as an issue number. */
function narrative(text: string): string {
  return prose(text).replace(/\]\([^)\s]*\)/g, "]")
}

const SECTIONS = ["What it does", "Contract", "Highlights", "30-second start", "Documentation", "Development", "Release", "Licence"]
const CONTRACT = ["For", "Not for", "Publishes", "Consumes", "Run by"]

/**
 * The text with comments removed but fences and code spans kept, so a version inside a fenced block or backticks still
 * reads. A stale host version hides in an install snippet, so the version guard cannot strip fences.
 */
const unfenced = (text: string): string => text.replace(/<!--.*?-->/gs, "")

/** The text with fences and comments removed but code spans kept, so a version in backticks still reads. */
const whole = (text: string): string => unfenced(text).replace(/(```|~~~).*?\1/gs, "")

/** The README's contract section, with fences and comments removed but code spans kept. */
function contractSection(text: string): string | undefined {
  return /^##\s+Contract\s*$([\s\S]*?)(?=^##\s|(?![\s\S]))/m.exec(whole(text))?.[1]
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

/** The reviewed commit of the organisation's reusable plugin CI, which is pinned by full SHA. */
const PLUGIN_CI = "we-the-rebel-alliance/.github/.github/workflows/reusable-plugin-ci.yml@b05dc2ef3d171ecce412b4bae157f82f879744ac"

/** A CI-class reusable workflow, called at `master` so a standards fix inherits (decision 0058). */
const REUSABLE = (file: string) => `we-the-rebel-alliance/.github/.github/workflows/${file}@master`

/** The reviewed commit of the organisation's release workflow, which is always pinned by full SHA. */
const RELEASE = "we-the-rebel-alliance/.github/.github/workflows/reusable-plugin-release.yml@676c58ee37ae4d3661ffca68150f37bfe84adabc"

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

  test("the docs repeat the contract tag and commit the manifests pin", () => {
    const pkg = JSON.parse(read("package.json")) as { devDependencies?: Record<string, string> }
    const spec = pkg.devDependencies?.["@we-the-rebel-alliance/plugin-contract"] ?? ""
    const ref = /#(v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?|[0-9a-f]{40})$/.exec(spec)?.[1]
    expect(ref).toBeDefined()
    const lock = JSON.parse(read("package-lock.json")) as {
      packages: Record<string, { version?: string; resolved?: string }>
    }
    const entry = lock.packages["node_modules/@we-the-rebel-alliance/plugin-contract"]
    const commit = /#([0-9a-f]{40})$/.exec(entry?.resolved ?? "")?.[1]
    expect(commit).toBeDefined()
    const tag = ref?.startsWith("v") ? ref : `v${entry?.version ?? ""}`
    if (ref?.startsWith("v")) expect(entry?.version).toBe(ref.replace(/^v/, ""))

    for (const path of ["README.md", "docs/reference/contract.md"]) {
      const text = read(path)
      expect(text).toContain(tag)
      expect(text).toContain(commit ?? "")
    }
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
        const story = narrative(read(path))
        for (const [pattern, what] of HISTORY) {
          const match = pattern.exec(story)
          if (match !== null) found.push(`${path}: ${what} (${match[0]})`)
        }
      }
    }
    expect(found).toEqual([])
  })

  test("the site sets code in OpenMono and text in Inter, both self-hosted and pinned", () => {
    expect(read("mkdocs.yml")).toMatch(/^\s{2}font: false$/m)

    for (const [directory, faces] of [
      ["openmono", OPENMONO],
      ["inter", INTER],
    ] as const) {
      for (const [face, sum] of faces) {
        const path = `docs/fonts/${directory}/${directory === "openmono" ? `OpenMono-${face}` : face}.woff2`
        expect(exists(path)).toBe(true)
        expect(sha256(path)).toBe(sum)
      }
      expect(exists(`docs/fonts/${directory}/OFL.txt`)).toBe(true)
      expect(exists(`docs/fonts/${directory}/ATTRIBUTION.md`)).toBe(true)
    }

    const css = read("docs/stylesheets/extra.css")
    expect(css).toContain('--md-code-font: "OpenMono"')
    expect(css).toContain('--md-text-font: "Inter"')
    for (const [face] of OPENMONO) expect(css).toContain(`url("../fonts/openmono/OpenMono-${face}.woff2")`)
    for (const [face] of INTER) expect(css).toContain(`url("../fonts/inter/${face}.woff2")`)

    expect(read("docs/fonts/openmono/ATTRIBUTION.md")).toContain("anomalyco/openmono")
    expect(read("docs/fonts/inter/ATTRIBUTION.md")).toContain("rsms/inter")
    expect(read("docs/fonts/openmono/OFL.txt")).toContain("SIL OPEN FONT LICENSE")
    expect(read("docs/fonts/inter/OFL.txt")).toContain("SIL OPEN FONT LICENSE")

    // No page, stylesheet or theme asks another host for a font.
    const host = /fonts\.googleapis\.com|fonts\.gstatic\.com|use\.typekit\.net|fonts\.bunny\.net|fontsource/
    for (const path of ["mkdocs.yml", "docs/stylesheets/extra.css", ...pagesIn(docs)]) {
      expect(host.test(read(path))).toBe(false)
    }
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
    expect(plugin.uses).toBe(PLUGIN_CI)
    expect(plugin.with?.runner).toBe("boxd-public")
    expect(plugin.with?.install).toBe(true)
    expect(plugin.with?.["opencode-version"]).toBe("2.6.7") // workflow is not edited in this bump

    // The pack suite is the one step of the local gate the reusable does not run.
    const pack = job(workflow, "pack")
    expect(pack["runs-on"]).toBe("boxd-public")
    expect(JSON.stringify(pack.steps)).toContain("npm run test:pack")

    // The organisation's repository check reads the caller, so the docs build and the brand guard are their own jobs.
    const docs = job(workflow, "docs")
    expect(docs["runs-on"]).toBe("boxd-public")
    expect(JSON.stringify(docs.steps)).toContain("mkdocs build --strict")
    const brand = job(workflow, "brand")
    expect(brand["runs-on"]).toBe("boxd-public")
    expect(JSON.stringify(brand.steps)).toContain("brand-check")
    expect(JSON.stringify(brand.steps)).toContain("scripts/check-brand.sh")

    // The organisation's repository standards check reads the caller, so it is its own job (decision 0058).
    const standards = job(workflow, "repo-check")
    expect(standards.uses).toBe(REUSABLE("reusable-repository-check.yml"))
    expect(standards.with).toEqual({ runner: "boxd-public", kind: "plugin" })

    const aggregate = job(workflow, "ci")
    expect(aggregate.name).toBe("ci")
    expect(needsOf(aggregate).sort()).toEqual(["brand", "docs", "pack", "plugin", "repo-check"])
    // Without this condition a failed needed job skips ci, and a skipped required check passes.
    expect(aggregate.if).toBe("always()")
    expect(aggregate.steps).toBeDefined()
    // The names are not the guard: the step must compare each result with success and exit 1 on anything else.
    const aggregateText = read(".github/workflows/ci.yml")
    for (const result of ["PLUGIN_RESULT", "DOCS_RESULT", "BRAND_RESULT", "PACK_RESULT", "REPO_CHECK_RESULT"]) {
      expect(aggregateText).toMatch(new RegExp(`"\\$${result}" != "success"`))
    }
    expect(aggregateText).toMatch(/exit 1/)

    expect(workflow.on?.pull_request).toBeDefined()
    expect(workflow.on?.push?.branches).toContain("master")
    expect(workflow.on?.merge_group).toBeDefined()
  })

  test("the docs workflow builds the site and deploys it on a push to master", () => {
    const workflow = parseYaml(read(".github/workflows/docs.yml")) as Workflow
    const build = job(workflow, "build")
    expect(build["runs-on"]).toBe("boxd-public")
    const built = JSON.stringify(build.steps)
    expect(built).toContain("mkdocs build --strict")
    expect(built).toContain("actions/configure-pages@")
    expect(built).toContain("actions/upload-pages-artifact@")

    const deploy = job(workflow, "deploy")
    expect(needsOf(deploy)).toEqual(["build"])
    expect(deploy.if).toBe("github.event_name == 'push' && github.ref == 'refs/heads/master'")
    expect(deploy.permissions).toMatchObject({ pages: "write", "id-token": "write" })
    expect(JSON.stringify(deploy.steps)).toContain("actions/deploy-pages@")

    expect(workflow.on?.push?.branches).toContain("master")
    expect(workflow.on?.workflow_dispatch).toBeDefined()
  })

  test("the release workflow calls the reusable plugin release with a write token", () => {
    const workflow = parseYaml(read(".github/workflows/release.yml")) as Workflow
    const release = job(workflow, "release")
    expect(release.uses).toBe(RELEASE)
    expect(release.with?.runner).toBe("boxd-public")
    expect(release.permissions).toMatchObject({ contents: "write" })
    expect(workflow.on?.push?.tags).toContain("v*")
  })

  test("no document names an OpenCode release other than the exact supported one", () => {
    // The beta supports one exact host. Every other mention of an OpenCode release must name it, so a bump of the
    // host cannot leave prose behind.
    const pkg = JSON.parse(read("package.json")) as {
      capabilities: { plugin: { host: { opencode: string; tested: string[] } } }
      devDependencies?: Record<string, string>
    }
    const host = pkg.capabilities.plugin.host
    expect(host.opencode).toBe("2.6.7")
    expect(host.tested).toEqual([])
    for (const name of ["@opencode/plugin", "@opencode/sdk", "@opencode/client"]) {
      expect(pkg.devDependencies?.[name]).toBe(host.opencode)
    }

    const found: string[] = []
    for (const path of [...METADATA.filter(exists).filter((entry) => entry !== "package.json"), ...pagesIn(docs)]) {
      const body = unfenced(read(path)).split(host.opencode).join("")
      for (const match of body.matchAll(/\b2\.\d+\.\d+\b/g)) {
        const version = match[0]
        if (version !== host.opencode) found.push(`${path}: ${version}, not ${host.opencode}`)
      }
    }
    expect(found).toEqual([])
  })

  test("the repository names the release it carries: the package, the contract and the host it runs on", () => {
    const pkg = JSON.parse(read("package.json")) as {
      version: string
      devDependencies?: Record<string, string>
      capabilities: { plugin: { host: { opencode: string; tested: string[] } } }
    }
    expect(pkg.version).toBe("0.0.15")
    expect(pkg.devDependencies?.["@we-the-rebel-alliance/plugin-contract"]).toBe(
      "git+https://github.com/we-the-rebel-alliance/plugin-contract.git#v0.8.3",
    )
    for (const name of ["@opencode/plugin", "@opencode/sdk", "@opencode/client"]) {
      expect(pkg.devDependencies?.[name]).toBe("2.6.7")
    }
    expect(pkg.capabilities.plugin.host).toEqual({ opencode: "2.6.7", tested: [] })

    const lock = JSON.parse(read("package-lock.json")) as {
      packages: Record<string, { version?: string; resolved?: string }>
    }
    const entry = lock.packages["node_modules/@we-the-rebel-alliance/plugin-contract"]
    expect(entry?.version).toBe("0.8.3")
    expect(entry?.resolved).toBe(
      "git+https://github.com/we-the-rebel-alliance/plugin-contract.git#cccf84a31421717b335bde9f7d06bf86e5a863ec",
    )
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
