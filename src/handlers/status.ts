import type { Plugin } from "@opencode/plugin"
import {
  STATUS_SCHEMA,
  accountName,
  accountStatuses,
  createAccountTelemetry,
  redactReason,
  statusAnswer,
  type AccountProfile,
  type AccountSignal,
  type AccountStatus,
  type AccountTelemetryTrace,
  type StatusAnswer,
} from "@we-the-rebel-alliance/plugin-contract/accounts"
import type { JsonSchema, Manifest, Owner } from "@we-the-rebel-alliance/plugin-contract/manifest"
import type { MethodHandler } from "@we-the-rebel-alliance/plugin-contract/register"
import type { UnguardedAgentsResult } from "@we-the-rebel-alliance/plugin-contract/access"
import type { Identities } from "../provider/identity.ts"
import type { Identity } from "../provider/notion.ts"

const STATUS_DESCRIPTION = "Read the Notion plugin's own state: supported OpenCode host range, every account alias and its MCP server, problem lines, and one next step. Takes no account and reads no Notion content."
const EMPTY = { type: "object", properties: {}, additionalProperties: false } as const satisfies JsonSchema

/** One alias's owner as status shows it: the user and the workspace as an organisation, once a probe answered. */
function ownerOf(identity: Identity): Owner {
  const orgs = identity.workspace === undefined ? undefined : [{ id: `notion-workspace:${identity.workspace.id}`, label: identity.workspace.label }]
  return { ...identity.owner, ...(orgs === undefined ? {} : { orgs }) }
}

/** What status is built from: values setup already has, plus the host's current MCP server states. */
interface StatusDeps {
  readonly manifest: Manifest
  readonly version: string
  readonly hostVersion: string
  readonly aliases: readonly string[] | (() => readonly string[])
  readonly problems: readonly string[]
  readonly mcp: Pick<Plugin.Context["mcp"], "list">
  readonly identities: Identities
}

const currentAliasesOf = (aliases: StatusDeps["aliases"]): readonly string[] => (typeof aliases === "function" ? aliases() : aliases)

/** One alias's signal from its MCP server's state, attaching the persisted owner only when the account is ready. */
async function signalsOf(deps: StatusDeps, aliases: readonly string[]): Promise<Readonly<Record<string, AccountSignal | undefined>>> {
  const servers = (await deps.mcp.list()).data
  const signals: Record<string, AccountSignal | undefined> = {}
  for (const alias of aliases) {
    const name = accountName("notion", alias)
    const server = servers.find((candidate) => candidate.name === name)
    const verified = deps.identities.get(alias)
    if (server === undefined) {
      signals[alias] = { state: "needs_sign_in", server: name }
      continue
    }
    const rawStatus = typeof server.status === "object" && server.status !== null ? (server.status as { status?: unknown }).status : undefined
    const status = typeof rawStatus === "string" ? rawStatus : "connected"
    if (status === "connected") {
      const identity = verified ?? deps.identities.known(alias)
      const owner = identity === undefined ? undefined : ownerOf(identity)
      signals[alias] = { state: "ready", server: name, ...(owner === undefined ? {} : { owner }) }
    } else if (status === "needs_auth") {
      deps.identities.forget(alias)
      signals[alias] = { state: "needs_sign_in", server: name }
    } else if (status === "pending") {
      const owner = verified === undefined ? undefined : ownerOf(verified)
      signals[alias] = { state: "error", reason: "the server is still connecting", server: name, ...(owner === undefined ? {} : { owner }) }
    } else {
      const owner = verified === undefined ? undefined : ownerOf(verified)
      const detail = typeof server.status === "object" && server.status !== null && "error" in server.status && typeof (server.status as { error?: unknown }).error === "string" ? (server.status as { error: string }).error : undefined
      const reason = detail === undefined ? `${name} is ${status}` : `${name}: ${detail}`
      signals[alias] = { state: "error", reason, server: name, ...(owner === undefined ? {} : { owner }) }
    }
  }
  return signals
}

/**
 * What the status handler and the `/notion` view share. `read` never keeps state: it asks the host when it runs, and it
 * continues the calling door's trace when there is one.
 */
interface StatusReader {
  readonly handler: MethodHandler
  read(unguardedAgents: UnguardedAgentsResult, trace?: AccountTelemetryTrace): Promise<StatusAnswer>
}

/**
 * The status reader. The handler asks the register for the unguarded agents through `call.unguardedAgents()`; the
 * command view passes the same value, computed from `ctx.agent.list()` and the registration's rules, so both render one
 * answer. A tool or RPC call also passes its `traceparent` and `tracestate`, so an account event continues the host's
 * trace; the command view has no call, and the recorder starts a root trace.
 */
export function createStatus(deps: StatusDeps): StatusReader {
  const telemetry = createAccountTelemetry(deps.manifest, { version: deps.version })
  const read = async (unguardedAgents: UnguardedAgentsResult, trace?: AccountTelemetryTrace): Promise<StatusAnswer> => {
    const aliases = currentAliasesOf(deps.aliases)
    const profiles: readonly AccountProfile[] = aliases.map((alias) => ({ alias }))
    const problems = [...deps.problems]
    let accounts: readonly AccountStatus[]
    try {
      accounts = accountStatuses(profiles, await signalsOf(deps, aliases))
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      problems.push(redactReason(`UNAVAILABLE: the account states could not be read (${reason}). Next step: restart OpenCode and run /notion status again.`))
      accounts = accountStatuses(profiles, {})
    }
    // The one recorder writes a change for each account, and nothing for a state that repeats.
    // A server that is connecting says nothing about the account, so the recorder keeps the state it last saw.
    const isConnecting = (account: AccountStatus): boolean => account.state === "error" && account.reason === "the server is still connecting"
    telemetry.record(accounts.filter((account) => !isConnecting(account)), trace)
    const answer = statusAnswer({
      manifest: deps.manifest,
      version: deps.version,
      hostVersion: deps.hostVersion,
      accounts,
      problems,
      unguardedAgents,
    })
    if (accounts.some(isConnecting) && problems.length === 0 && unguardedAgents.ok) {
      return { ...answer, state: "error", nextStep: "Ask again in a few seconds." }
    }
    return answer
  }
  return {
    handler: {
      description: STATUS_DESCRIPTION,
      input: EMPTY,
      output: STATUS_SCHEMA,
      async run(_input, call) {
        return read(await call.unguardedAgents(), {
          traceparent: call.traceparent,
          ...(call.tracestate === undefined ? {} : { tracestate: call.tracestate }),
        })
      },
    },
    read,
  }
}

/** The one-line state label the command shows. */
const STATE_TEXT = { ready: "ready", needs_sign_in: "sign-in required", error: "error" } as const

/** The `/notion` view: the same answer, as a few plain lines. */
export function formatStatus(answer: StatusAnswer): string {
  const accounts = answer.accounts.length === 0 ? "none" : answer.accounts.map((account) => `${account.alias}: ${STATE_TEXT[account.state]}${account.owner === undefined ? "" : ` (${account.owner.label})`}`).join(", ")
  return [
    `Notion ${answer.version}`,
    `- State: ${STATE_TEXT[answer.state]}`,
    `- Accounts: ${accounts}`,
    `- OpenCode: ${answer.host.version} (supported ${answer.host.range}; tested ${answer.host.tested.join(", ")})`,
    `- Agents without the generated rules: ${answer.unguardedAgents.length === 0 ? "none" : answer.unguardedAgents.join(", ")}`,
    `- Next step: ${answer.nextStep ?? "Nothing to do."}`,
  ].join("\n")
}
