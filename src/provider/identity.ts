import { RegisterError, refusal } from "@we-the-rebel-alliance/plugin-contract/register"
import type { Identity } from "./notion.ts"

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

/**
 * Who each alias is, as `probe` or a listing read it: for the plugin instance, and cleared on a sign-out or a
 * credential change. Concurrent readers of one alias share one `notion-get-self`; a read that crosses a clear is
 * rejected and keeps nothing, so a page never names an identity the sign-in may no longer be.
 */
export class Identities {
  readonly #known = new Map<string, Identity>()
  readonly #reads = new Map<string, PendingIdentity>()
  readonly #revisions = new Map<string, number>()

  get(alias: string): Identity | undefined {
    return this.#known.get(alias)
  }

  /** Replaces an alias's known identity; the revision bump makes old cursors and plans refuse it. */
  set(alias: string, identity: Identity): void {
    this.#known.set(alias, identity)
    this.#revisions.set(alias, this.revision(alias) + 1)
  }

  /** The monotonic instance revision of one alias; an alias replacement or clear bumps it. */
  revision(alias: string): number {
    return this.#revisions.get(alias) ?? 0
  }

  /**
   * Forgets one alias, retires its pending read and rejects any read from before the clear. A late identity is never
   * stored, and old cursor/plan bindings are superseded.
   */
  clear(alias: string): void {
    const pending = this.#reads.get(alias)
    this.#reads.delete(alias)
    this.#known.delete(alias)
    this.#revisions.set(alias, this.revision(alias) + 1)
    pending?.retire()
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

export const identities = (): Identities => new Identities()
