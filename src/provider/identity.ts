import { randomBytes } from "node:crypto"
import { chmodSync, lstatSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, isAbsolute, join, resolve } from "node:path"
import { isAlias } from "@we-the-rebel-alliance/plugin-contract/accounts"
import { RegisterError, refusal } from "@we-the-rebel-alliance/plugin-contract/register"
import type { Identity } from "./notion.ts"

const MAX_OWNER_FILE_BYTES = 4_096
const MAX_FIELD_LEN = 320
const WORKSPACE_ID = /^[\w-]{1,128}$/

/** Default state folder for persisted alias owners: `$XDG_STATE_HOME/notion/owners`, or `~/.local/state/notion/owners`. */
export function defaultOwnersDir(): string {
  const raw = process.env["XDG_STATE_HOME"]
  const base = raw !== undefined && isAbsolute(raw) ? raw : join(homedir(), ".local", "state")
  return join(base, "notion", "owners")
}

function ownerFile(dir: string, alias: string): string | undefined {
  if (!isAlias(alias)) return undefined
  const root = resolve(dir)
  const file = resolve(root, `${alias}.json`)
  return dirname(file) === root ? file : undefined
}

const isNonEmptyText = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= MAX_FIELD_LEN

function parsePersistedIdentity(raw: unknown): Identity | undefined {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return undefined
  const record = raw as Record<string, unknown>
  const ownerRaw = record["owner"]
  if (typeof ownerRaw !== "object" || ownerRaw === null || Array.isArray(ownerRaw)) return undefined
  const owner = ownerRaw as Record<string, unknown>
  if (!isNonEmptyText(owner["id"]) || !isNonEmptyText(owner["label"])) return undefined
  const workspaceRaw = record["workspace"]
  if (workspaceRaw === undefined) {
    return { owner: { id: owner["id"], label: owner["label"] } }
  }
  if (typeof workspaceRaw !== "object" || workspaceRaw === null || Array.isArray(workspaceRaw)) return undefined
  const workspace = workspaceRaw as Record<string, unknown>
  if (typeof workspace["id"] !== "string" || !WORKSPACE_ID.test(workspace["id"]) || !isNonEmptyText(workspace["label"])) {
    return undefined
  }
  return {
    owner: { id: owner["id"], label: owner["label"] },
    workspace: { id: workspace["id"], label: workspace["label"] },
  }
}

function readPersisted(dir: string, alias: string): Identity | undefined {
  const file = ownerFile(dir, alias)
  if (file === undefined) return undefined
  try {
    const stat = lstatSync(file)
    if (!stat.isFile() || stat.size === 0 || stat.size > MAX_OWNER_FILE_BYTES) return undefined
    const parsed = JSON.parse(readFileSync(file, "utf8")) as unknown
    return parsePersistedIdentity(parsed)
  } catch {
    return undefined
  }
}

function writePersisted(dir: string, alias: string, identity: Identity): void {
  const file = ownerFile(dir, alias)
  if (file === undefined) return
  const clean = parsePersistedIdentity(identity)
  if (clean === undefined) return
  const parent = dirname(file)
  const tmp = join(parent, `.${alias}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`)
  try {
    mkdirSync(parent, { recursive: true, mode: 0o700 })
    chmodSync(parent, 0o700)
    writeFileSync(tmp, `${JSON.stringify(clean)}\n`, { encoding: "utf8", mode: 0o600, flag: "wx" })
    chmodSync(tmp, 0o600)
    renameSync(tmp, file)
  } catch {
    try {
      unlinkSync(tmp)
    } catch {
      // Best-effort temp cleanup.
    }
  }
}

function deletePersisted(dir: string, alias: string): void {
  const file = ownerFile(dir, alias)
  if (file === undefined) return
  try {
    unlinkSync(file)
  } catch {
    // Already absent or unreadable.
  }
}

/** A read in flight when its alias was cleared or replaced: it must not answer with the superseded identity. */
const staleIdentity = () =>
  new RegisterError(
    refusal(
      "UNAVAILABLE",
      "The Notion alias identity changed while it was being read",
      "Call the method again to read the current identity.",
    ),
  )

interface PendingIdentity {
  readonly promise: Promise<Identity>
  readonly retire: () => void
}

/** Optional persistence configuration for `Identities`. */
export interface IdentitiesOptions {
  /** Directory holding per-alias owner cache files (no secrets, mode 0600). */
  readonly ownersDir?: string
}

/**
 * Who each alias is, as `probe` or a listing read it: verified in memory for this plugin instance, with owner metadata
 * optionally persisted per alias for `status` across restarts. Concurrent readers of one alias share one
 * `notion-get-self`; a read that crosses a clear is rejected and keeps nothing, so a page never names an identity the
 * sign-in may no longer be.
 */
export class Identities {
  readonly #known = new Map<string, Identity>()
  readonly #reads = new Map<string, PendingIdentity>()
  readonly #revisions = new Map<string, number>()
  readonly #ownersDir: string | undefined

  constructor(options: IdentitiesOptions = {}) {
    this.#ownersDir = options.ownersDir
  }

  /** The verified in-process identity for `alias`, read during this instance's lifetime. */
  get(alias: string): Identity | undefined {
    return this.#known.get(alias)
  }

  /**
   * The known owner for `status`: the verified in-process identity when present, otherwise the last persisted owner
   * from disk. Never populates the verified cache, so reads and writes still verify the live identity after a restart.
   */
  known(alias: string): Identity | undefined {
    const verified = this.#known.get(alias)
    if (verified !== undefined) return verified
    return this.#ownersDir === undefined ? undefined : readPersisted(this.#ownersDir, alias)
  }

  /** Replaces an alias's known identity and persists its owner metadata; the revision bump makes old plans refuse it. */
  set(alias: string, identity: Identity): void {
    this.#known.set(alias, identity)
    this.#revisions.set(alias, this.revision(alias) + 1)
    if (this.#ownersDir !== undefined) writePersisted(this.#ownersDir, alias, identity)
  }

  /** The monotonic instance revision of one alias; an alias replacement or clear bumps it. */
  revision(alias: string): number {
    return this.#revisions.get(alias) ?? 0
  }

  /**
   * Forgets one alias's verified in-process identity, retires its pending read and rejects any read from before the
   * clear. Persisted owner metadata stays on disk across transient MCP reconnects.
   */
  clear(alias: string): void {
    const pending = this.#reads.get(alias)
    this.#reads.delete(alias)
    this.#known.delete(alias)
    this.#revisions.set(alias, this.revision(alias) + 1)
    pending?.retire()
  }

  /**
   * Forgets one alias both in memory and on disk, for real sign-out, revoke, `needs_sign_in`, account removal or
   * detected identity drift.
   */
  forget(alias: string): void {
    this.clear(alias)
    if (this.#ownersDir !== undefined) deletePersisted(this.#ownersDir, alias)
  }

  /** The identity kept for `alias`, else one read now. A failed, cleared or replaced read is kept by nobody. */
  async resolve(alias: string, read: () => Promise<Identity>): Promise<Identity> {
    const known = this.#known.get(alias)
    if (known !== undefined) return known
    const running = this.#reads.get(alias)
    if (running !== undefined) return running.promise
    const revision = this.revision(alias)
    let rejectRetired!: (error: Error) => void
    const retired = new Promise<never>((_, reject) => {
      rejectRetired = reject
    })
    const raw = read()
    const promise = Promise.race([raw, retired]).then((identity) => {
      if (this.revision(alias) !== revision || this.#reads.get(alias)?.promise !== promise) throw staleIdentity()
      this.#known.set(alias, identity)
      if (this.#ownersDir !== undefined) writePersisted(this.#ownersDir, alias, identity)
      return identity
    })
    this.#reads.set(alias, {
      promise,
      retire: () => rejectRetired(staleIdentity()),
    })
    try {
      return await promise
    } finally {
      if (this.#reads.get(alias)?.promise === promise) this.#reads.delete(alias)
    }
  }
}

export const identities = (options?: IdentitiesOptions): Identities => new Identities(options)
