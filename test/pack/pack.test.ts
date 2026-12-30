import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, relative, sep } from "node:path"
import { afterAll, describe, expect, test } from "vitest"
import { indexPresentation } from "@we-the-rebel-alliance/plugin-contract/kit"
import { consentHash, manifestHash, readInstalledManifest } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { HOST_VERSION } from "../support/host-version.ts"

const root = join(import.meta.dirname, "..", "..")
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
  name: string
  version: string
  files: string[]
  exports: Record<string, string>
  capabilities: unknown
}
const work = realpathSync(mkdtempSync(join(realpathSync(tmpdir()), "notion-pack-")))

afterAll(() => rmSync(work, { recursive: true, force: true }))

const run = (command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv = process.env) => {
  const result = spawnSync(command, args, { cwd, env, encoding: "utf8" })
  if (result.status !== 0) throw new Error(`${command} ${args.join(" ")} failed: ${result.stderr || result.stdout}`)
  return result.stdout
}

/** Every file under `dir`, relative to the repository root, with `/` separators. */
function filesOf(dir: string): string[] {
  const found: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) found.push(...filesOf(path))
    else found.push(relative(root, path).split(sep).join("/"))
  }
  return found.sort()
}

/** The files the `files` whitelist expands to, as the repository holds them now. */
function expectedFiles(): string[] {
  const found = ["package.json"]
  for (const entry of pkg.files) {
    const path = join(root, entry)
    if (statSync(path).isDirectory()) found.push(...filesOf(path))
    else found.push(entry)
  }
  return found.sort()
}

describe("the packed plugin", () => {
  test("holds exactly the whitelist, installs offline, and loads from the installed package", async () => {
    const packed = JSON.parse(run("npm", ["pack", "--json", "--ignore-scripts", "--pack-destination", work], root)) as { filename: string; files: { path: string }[] }[]
    const tarball = join(work, packed[0]!.filename)
    const bytes = readFileSync(tarball)
    expect(bytes.length).toBeGreaterThan(1000)
    expect(createHash("sha256").update(bytes).digest("hex")).toMatch(/^[0-9a-f]{64}$/)
    const paths = packed[0]!.files.map((file) => file.path).sort()
    expect(paths).toEqual(expectedFiles())
    expect(paths).toContain("dist/index.js")
    expect(paths).toContain("presentation.v1.json")
    expect(paths).toContain("skills/notion/SKILL.md")
    expect(paths).toContain("skills/notion-write/SKILL.md")
    expect(paths).toContain("assets/icon.svg")
    expect(paths).toContain("assets/icon-128.png")
    expect(paths).toContain("assets/icon-256.png")
    expect(paths.some((path) => path.startsWith("src/") || path.startsWith("test/") || path.startsWith("fixtures/") || path.startsWith("docs/") || path.startsWith("scripts/"))).toBe(false)

    const source = readFileSync(join(root, "dist", "index.js"), "utf8")
    const imports = [...source.matchAll(/(?:from|import)\s*\(?\s*"([^"]+)"/g)].map((match) => match[1]!)
    expect([...new Set(imports)].filter((name) => !name.startsWith("node:") && name !== "@opencode/plugin")).toEqual([])
    expect(source).not.toContain("plugin-kit:dev-only")
    expect(source).not.toContain("@we-the-rebel-alliance/plugin-contract/kit")

    const project = join(work, "consumer")
    mkdirSync(project)
    writeFileSync(join(project, "package.json"), JSON.stringify({ name: "notion-pack-consumer", private: true, type: "module" }))
    run("npm", ["install", tarball, "--ignore-scripts", "--no-audit", "--no-fund", "--offline"], project)
    const installed = join(project, "node_modules", ...pkg.name.split("/"))

    // The installed package is the manifest source: v2, 0.0.14, exact 2.6.7 host with empty tested.
    const manifest = readInstalledManifest(installed, { version: "0.0.14" })
    expect(manifest.ok, manifest.ok ? "" : manifest.problems.join("; ")).toBe(true)
    if (manifest.ok) {
      expect(manifest.value.version).toBe("0.0.14")
      expect(manifest.value.manifest.version).toBe(2)
      expect(manifest.value.manifest.plugin.host).toEqual({ opencode: "2.6.7", tested: [] })
      expect(manifest.value.hash).toBe(manifestHash(pkg.capabilities))
      expect(consentHash(pkg.capabilities)).toMatch(/^sha256:[0-9a-f]{64}$/)
    }
    const indexed = indexPresentation(installed)
    expect(indexed.version).toBe("0.0.14")
    expect(indexed.presentation.schemaVersion).toBe(1)
    expect(indexed.artwork.map((art) => art.src)).toEqual(["assets/icon.svg", "assets/icon-128.png", "assets/icon-256.png"])

    for (const file of ["assets/icon.svg", "assets/icon-128.png", "assets/icon-256.png", "presentation.v1.json", "skills/notion/SKILL.md", "skills/notion-write/SKILL.md", "dist/index.js"]) {
      expect(readFileSync(join(installed, file)).equals(readFileSync(join(root, file))), file).toBe(true)
    }

    // The installed package loads through the kit's host resolver with the host package linked beside it; no
    // checkout fallback and no `opencode` invocation.
    mkdirSync(join(project, "node_modules"), { recursive: true })
    symlinkSync(join(root, "node_modules", "@opencode"), join(project, "node_modules", "@opencode"), "dir")
    const { createHost } = await import("@we-the-rebel-alliance/plugin-contract/kit")
    const previousStateHome = process.env["XDG_STATE_HOME"]
    const stateHome = mkdtempSync(join(work, "state-"))
    process.env["XDG_STATE_HOME"] = stateHome
    try {
      const runHost = await createHost({ directory: installed, version: HOST_VERSION, pluginId: "notion", options: { accounts: { work: {}, personal: {} } } })
      try {
        expect(runHost.failure).toBeUndefined()
        expect(runHost.refusal).toBeUndefined()
        expect(runHost.definition?.id).toBe("notion")
        expect(runHost.rpc?.events).toEqual(["changed", "account"])
        expect(runHost.tools.map((tool) => tool.name).sort()).toEqual([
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
        ])
        const status = await runHost.call("status", {}, {})
        expect(status.ok).toBe(true)
        if (status.ok) {
          expect(status.output).toMatchObject({ name: "notion", version: "0.0.14", host: { range: "2.6.7", tested: [] } })
        }
      } finally {
        await runHost.close()
      }
    } finally {
      if (previousStateHome === undefined) delete process.env["XDG_STATE_HOME"]
      else process.env["XDG_STATE_HOME"] = previousStateHome
      rmSync(stateHome, { recursive: true, force: true })
    }
  }, 300_000)
})
