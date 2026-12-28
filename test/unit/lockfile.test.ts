// Supply chain: no copy of cross-spawn in the lockfile sits inside GHSA-ghv9-86vm-4v8m (>=7.0.0 <7.1.0), the critical
// command injection on Windows fixed in 7.1.0. The host's own package pins 7.0.6 exactly, so package.json's override
// sets every copy to 7.1.2; the test fails when a lockfile regeneration brings a copy back below the fix.
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, test } from "vitest"

const root = fileURLToPath(new URL("../../", import.meta.url))
const read = (path: string): unknown => JSON.parse(readFileSync(join(root, path), "utf8"))

const PACKAGE = "cross-spawn"
const FIXED = "7.1.2"

/** The advisory covers >=7.0.0 <7.1.0, so 7.1's minor and every later major are past it. */
function pastAdvisory(version: string): boolean {
  const [major = 0, minor = 0] = version.split(".").map(Number)
  return major > 7 || (major === 7 && minor >= 1)
}

interface Manifest {
  overrides?: Record<string, string>
  devDependencies?: Record<string, string>
}

interface Lockfile {
  packages: Record<string, { version?: string; resolved?: string; devDependencies?: Record<string, string> }>
}

describe("the lockfile's plugin-contract", () => {
  test("resolves the manifest's pinned commit over git+https without ssh", () => {
    const manifest = read("package.json") as Manifest
    const spec = manifest.devDependencies?.["@we-the-rebel-alliance/plugin-contract"] ?? ""
    expect(spec).toMatch(/^git\+https:\/\/github\.com\/we-the-rebel-alliance\/plugin-contract\.git#(?:v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?|[0-9a-f]{40})$/)
    const ref = spec.split("#")[1] ?? ""
    const lockfile = read("package-lock.json") as Lockfile
    expect(lockfile.packages[""]?.devDependencies?.["@we-the-rebel-alliance/plugin-contract"]).toBe(spec)
    const entry = lockfile.packages["node_modules/@we-the-rebel-alliance/plugin-contract"]
    if (ref.startsWith("v")) {
      expect(entry?.version).toBe(ref.replace(/^v/, ""))
    } else {
      expect(entry?.version).toBe("0.0.0-beta.7")
      expect(entry?.resolved).toBe(`git+https://github.com/we-the-rebel-alliance/plugin-contract.git#${ref}`)
    }
    expect(entry?.resolved).toMatch(/^git\+https:\/\/github\.com\/we-the-rebel-alliance\/plugin-contract\.git#[0-9a-f]{40}$/)
    expect(entry?.resolved).not.toContain("ssh://")
  })
})

describe("the lockfile's cross-spawn", () => {
  test("the override pins the copy past the advisory", () => {
    const manifest = read("package.json") as Manifest
    expect(manifest.overrides).toEqual({ [PACKAGE]: FIXED })
    expect(pastAdvisory(FIXED)).toBe(true)
  })

  test("every copy in the lockfile is past the advisory", () => {
    const lockfile = read("package-lock.json") as Lockfile
    const copies = Object.entries(lockfile.packages)
      .filter(([path]) => path === `node_modules/${PACKAGE}` || path.endsWith(`/node_modules/${PACKAGE}`))
      .map(([path, entry]) => ({ path, version: entry.version ?? "" }))
    // The override exists to move this copy, so a lockfile that lost it has also lost the reason for the override.
    expect(copies.length).toBeGreaterThan(0)
    const below = copies.filter((copy) => !pastAdvisory(copy.version)).map((copy) => `${copy.path} ${copy.version}`)
    expect(below).toEqual([])
  })
})
