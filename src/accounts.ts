import type { Mcp, Plugin } from "@opencode/plugin"
import {
  accountName,
  accountsOf,
  createDynamicAccountsManager,
  type AccountProfile,
  type AccountStorage,
  type DynamicAccountAddInput,
  type DynamicAccountAddOutput,
  type DynamicAccountEntry,
  type DynamicAccountRemoveInput,
  type DynamicAccountRemoveOutput,
  type DynamicAccountResult,
  type DynamicAccountsContext,
} from "@we-the-rebel-alliance/plugin-contract/accounts"
import type { Manifest } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { oauthConfigFrom } from "./oauth.ts"
import { displayUrl, NOTION_MCP_URL, serverConfig } from "./provider/server.ts"

/** Who owns the `notion` server: this plugin, the user's own entry at Notion's URL, or a server at another URL. */
export interface ServerSource {
  readonly type: "plugin" | "adopted" | "conflict"
  /** The address status may show: origin and path only, never a query or a header. */
  readonly url: string
  readonly expected: string
  /** `own` is an adopted entry with `oauth: false`, which signs in with an MCP token its headers carry. */
  readonly signIn?: "oauth" | "own"
}

/** Context required to register and manage static and dynamic Notion MCP accounts. */
export interface NotionAccountsContext {
  readonly mcp: Pick<Plugin.Context["mcp"], "transform"> & { readonly reload?: (() => Promise<unknown>) | undefined }
  readonly integration: Pick<Plugin.Context["integration"], "transform"> & { readonly reload?: (() => Promise<unknown>) | undefined }
  readonly storage: AccountStorage
}

/** Live account registration and runtime dynamic-account management. */
export interface AccountsSetup {
  /** Every active alias (static options plus dynamic storage), read live from the manager. */
  readonly aliases: readonly string[]
  /** Read every active alias synchronously after runtime additions or removals. */
  currentAliases(): readonly string[]
  /** Read active merged account profiles synchronously for `register(..., { getAccounts })`. */
  profiles(): readonly AccountProfile[]
  /** Map each active MCP server name back to its alias, read live from the manager. */
  serverToAlias(): ReadonlyMap<string, string>
  /** True when the given alias's MCP server is owned by this plugin (not a conflicting user entry). */
  owned(alias: string): boolean
  /** The aliases whose MCP server this plugin registered during initial sync. */
  readonly registered: readonly string[]
  readonly problems: readonly string[]
  /** The state of the `notion` server name: registered, adopted, or in conflict with the user's own entry. */
  readonly source?: ServerSource
  add(input?: DynamicAccountAddInput): Promise<DynamicAccountResult<DynamicAccountAddOutput>>
  remove(input: DynamicAccountRemoveInput): Promise<DynamicAccountResult<DynamicAccountRemoveOutput>>
  list(): Promise<readonly DynamicAccountEntry[]>
  sync(): Promise<void>
}

interface RawMcpEditor {
  get?: (name: string) => Mcp.ServerConfig | undefined
  set: (name: string, config: unknown) => void
  remove?: (name: string) => void
}

/** The safe address of a user's conflicting server: another origin hides its path, which can hold a secret. */
function conflictUrl(url: string): string {
  try {
    const parsed = new URL(url)
    return parsed.origin === new URL(NOTION_MCP_URL).origin ? displayUrl(url) : `${parsed.origin}/…`
  } catch {
    return "an invalid URL"
  }
}

function closedSetup(
  initialAliases: readonly string[],
  problems: readonly string[],
  source: ServerSource | undefined,
  owns: (alias: string) => boolean,
  rootServer: string,
  reason: string,
): AccountsSetup {
  const unavailable = () => ({
    ok: false as const,
    code: "ACCOUNT_INVALID" as const,
    what: reason,
    next: "Fix the account configuration or storage problem, then restart OpenCode.",
  })
  return {
    aliases: initialAliases,
    currentAliases: () => initialAliases,
    profiles: () => [],
    serverToAlias: () => new Map(initialAliases.map((alias) => [accountName(rootServer, alias), alias])),
    owned: owns,
    registered: [],
    problems,
    ...(source === undefined ? {} : { source }),
    add: async () => unavailable(),
    remove: async () => unavailable(),
    list: async () => [],
    sync: async () => {},
  }
}

/**
 * Registers static and dynamically managed Notion MCP servers through `createDynamicAccountsManager`.
 *
 * The user's own `mcp.servers.notion` is inspected by server name: an entry at Notion's URL is adopted unchanged, and
 * an entry at another URL or a local command is reported as a conflict and left untouched. Server ownership checks
 * compare against the root server name rather than hardcoding an alias string.
 */
export async function registerNotionAccounts(
  ctx: NotionAccountsContext,
  manifest: Manifest,
  options: Readonly<Record<string, unknown>>,
): Promise<AccountsSetup> {
  const rootServer = manifest.plugin.name
  const isRootServer = (name: string): boolean => name === rootServer
  const plan = accountsOf(manifest, options)
  if (!plan.ok) {
    return closedSetup([], plan.problems, undefined, () => true, rootServer, plan.problems.join("; "))
  }
  const initialAliases = plan.value.accounts.map((account) => account.alias)
  const expected = displayUrl(NOTION_MCP_URL)
  const problems: string[] = []

  let existing: Mcp.ServerConfig | undefined
  let readFailed = false
  try {
    await ctx.mcp.transform((editor) => {
      existing = editor.get(rootServer)
    })
  } catch (error) {
    readFailed = true
    const reason = error instanceof Error ? error.message : String(error)
    problems.push(`UNAVAILABLE: The user's ${rootServer} MCP entry could not be read (${reason}). Next step: Fix or remove mcp.servers.${rootServer}, then restart OpenCode.`)
  }
  // Fail closed: without knowing whether the person's root entry is theirs, registering over it could replace it.
  if (readFailed) {
    return closedSetup(initialAliases, problems, undefined, () => false, rootServer, problems[0] ?? "MCP configuration could not be read")
  }

  let source: ServerSource | undefined
  if (existing !== undefined) {
    if (existing.type !== "remote") {
      source = { type: "conflict", url: "a local command", expected }
    } else {
      const url = displayUrl(existing.url)
      source =
        url === expected
          ? { type: "adopted", url, expected, signIn: existing.oauth === false ? "own" : "oauth" }
          : { type: "conflict", url: conflictUrl(existing.url), expected }
    }
  }

  const skipRoot = source?.type === "adopted" || source?.type === "conflict"
  const owns = (alias: string): boolean => !(isRootServer(accountName(rootServer, alias)) && source?.type === "conflict")

  const oauthByAlias = new Map<string, ReturnType<typeof oauthConfigFrom>>()
  let fallbackOauth: ReturnType<typeof oauthConfigFrom>
  try {
    fallbackOauth = oauthConfigFrom(options)
    for (const alias of initialAliases) {
      if (skipRoot && isRootServer(accountName(rootServer, alias))) continue
      oauthByAlias.set(alias, oauthConfigFrom(options, alias))
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return closedSetup(initialAliases, [message], source, owns, rootServer, message)
  }

  // Wrap mcp.transform so neither static nor dynamic sync ever overwrites or removes an adopted/conflicting root entry.
  const guardedCtx: DynamicAccountsContext = {
    storage: ctx.storage,
    integration: ctx.integration,
    mcp: {
      ...(ctx.mcp.reload === undefined ? {} : { reload: () => ctx.mcp.reload!() }),
      transform: (callback) =>
        ctx.mcp.transform((raw: unknown) => {
          if (!skipRoot) {
            callback(raw)
            return
          }
          const editor = raw as RawMcpEditor
          const wrappedEditor: RawMcpEditor = {
            ...(typeof editor.get === "function" ? { get: (name: string) => editor.get!(name) } : {}),
            set: (name: string, config: unknown) => {
              if (isRootServer(name)) return
              editor.set(name, config)
            },
            ...(typeof editor.remove === "function"
              ? {
                  remove: (name: string) => {
                    if (isRootServer(name)) return
                    editor.remove!(name)
                  },
                }
              : {}),
          }
          callback(wrappedEditor)
        }),
    },
  }

  const manager = createDynamicAccountsManager(guardedCtx, {
    manifest,
    options,
    server: (account, _name) => serverConfig(oauthByAlias.get(account.alias) ?? fallbackOauth),
  })

  const registration = await manager.sync()
  const registered = registration.accounts
    .map((account) => account.alias)
    .filter((alias) => !(skipRoot && isRootServer(accountName(rootServer, alias))))
  problems.push(...registration.problems)

  const currentAliases = () => manager.profiles().map((account) => account.alias)
  return {
    get aliases() {
      return currentAliases()
    },
    currentAliases,
    profiles: () => manager.profiles(),
    serverToAlias: () => new Map(manager.profiles().map((account) => [accountName(rootServer, account.alias), account.alias])),
    owned: owns,
    registered,
    problems,
    ...(source === undefined ? {} : { source }),
    add: (input) => manager.add(input),
    remove: (input) => manager.remove(input),
    list: () => manager.list(),
    sync: async () => {
      await manager.sync()
    },
  }
}
