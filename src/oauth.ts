/**
 * The OAuth redirect an install may supply: `accounts.<alias>.oauth` first, then top-level `oauth`, then the
 * `NOTION_OAUTH_REDIRECT_URI` and `NOTION_OAUTH_CALLBACK_PORT` environment pair.
 *
 * Notion's authorization server publishes a client ID metadata document and a registration endpoint, so a sign-in with
 * no redirect of its own keeps the host's own callback and discovery. Each value a person sets is forwarded to
 * `Mcp.RemoteConfig.oauth` as `redirect_uri` and `callback_port`, and nothing is forwarded unless it was set.
 */

/** Hosts that may be reached over plain http, because they are this machine. */
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(["localhost", "127.0.0.1", "[::1]"])

/** The environment variables a host sets instead of writing `oauth.redirectUri` and `oauth.callbackPort` in a file. */
export const OAUTH_REDIRECT_ENV = "NOTION_OAUTH_REDIRECT_URI"
export const OAUTH_PORT_ENV = "NOTION_OAUTH_CALLBACK_PORT"

/** The keys `oauth` may carry. */
const OAUTH_KEYS: readonly string[] = ["redirectUri", "callbackPort"]

/** One sign-in's redirect settings, as the host takes them. */
export interface OAuthRedirect {
  readonly redirectUri: string
  readonly callbackPort: number
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)

const isPort = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 65_535

const absent = (value: unknown): boolean => value === undefined || value === null || value === ""

/** A refusal in the contract's form; setup throws it, so a bad option registers no server. */
function invalid(where: string, message: string, next: string): Error {
  return new Error(`OPTIONS_INVALID: ${where} ${message}. Next step: ${next}`)
}

/** Why a redirect URI is unusable, or undefined when it is fine. Never echoes the value. */
export function redirectProblem(value: string): string | undefined {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return "must be an absolute URL"
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return "must use https: or http:"
  if (url.protocol === "http:" && !LOOPBACK_HOSTS.has(url.hostname)) return "must use https: unless it points at localhost, 127.0.0.1 or [::1]"
  if (url.username !== "" || url.password !== "") return "must not carry a user name or password"
  // A bare trailing `?` or `#` carries no query and no fragment to `URL`, but it is still a query or fragment marker
  // the authorization server would match against a registered redirect, so it is refused rather than trimmed away.
  if (value.includes("?") || value.includes("#")) return "must not carry a query or a fragment"
  return undefined
}

/**
 * One `oauth` block as a checked pair, or undefined when it sets neither value. Both values travel together: a
 * `redirectUri` without the local port, or a port without the address a proxy forwards, is half a redirect.
 */
function redirectOf(block: unknown, where: string): OAuthRedirect | undefined {
  if (block === undefined) return undefined
  if (!isRecord(block)) {
    throw invalid(where, "must be an object with redirectUri and callbackPort", `Set ${where} to { "redirectUri": "https://host/callback", "callbackPort": 8765 }, or remove it.`)
  }
  const unknown = Object.keys(block).find((key) => !OAUTH_KEYS.includes(key))
  if (unknown !== undefined) {
    throw invalid(`${where}.${unknown}`, "is not an oauth redirect option", `Remove it: ${where} accepts redirectUri and callbackPort.`)
  }
  const rawUri = block["redirectUri"]
  const rawPort = block["callbackPort"]
  if (absent(rawUri) && absent(rawPort)) return undefined
  const next = `Set both redirectUri and callbackPort in ${where}, or neither.`
  // Each refusal names the value that is wrong, so a wrong type or a blank value is never reported as a missing pair.
  if (rawUri !== undefined && typeof rawUri !== "string") {
    throw invalid(`${where}.redirectUri`, "must be an absolute URL string", next)
  }
  if (typeof rawUri === "string" && rawUri.trim() === "") {
    throw invalid(`${where}.redirectUri`, "is empty, so it names no address", next)
  }
  if (typeof rawUri !== "string") {
    throw invalid(where, "sets callbackPort without redirectUri", next)
  }
  const uri = rawUri.trim()
  const problem = redirectProblem(uri)
  if (problem !== undefined) throw invalid(`${where}.redirectUri`, problem, next)
  if (!isPort(rawPort)) {
    throw invalid(`${where}.callbackPort`, "must be a whole number from 1 to 65535, set beside redirectUri", next)
  }
  return { redirectUri: uri, callbackPort: rawPort }
}

/** The pair the environment names, or undefined when neither variable is set. */
function redirectFromEnv(env: Readonly<Record<string, string | undefined>>): OAuthRedirect | undefined {
  const uri = env[OAUTH_REDIRECT_ENV]?.trim() ?? ""
  const portText = env[OAUTH_PORT_ENV]?.trim() ?? ""
  if (uri === "" && portText === "") return undefined
  const next = `Set both ${OAUTH_REDIRECT_ENV} and ${OAUTH_PORT_ENV}, or unset both.`
  if (uri === "") throw invalid("options", `reads ${OAUTH_PORT_ENV} without ${OAUTH_REDIRECT_ENV}`, next)
  if (portText === "") throw invalid("options", `reads ${OAUTH_REDIRECT_ENV} without ${OAUTH_PORT_ENV}`, next)
  const problem = redirectProblem(uri)
  if (problem !== undefined) throw invalid(`the ${OAUTH_REDIRECT_ENV} value`, problem, next)
  const port = /^\d{1,5}$/u.test(portText) ? Number(portText) : undefined
  if (port === undefined || !isPort(port)) throw invalid(`the ${OAUTH_PORT_ENV} value`, "must be a whole number from 1 to 65535", next)
  return { redirectUri: uri, callbackPort: port }
}

/** One alias's profile, when the options declare `accounts` and it holds an object for that alias. */
function profileOf(options: Readonly<Record<string, unknown>>, alias: string | undefined): Readonly<Record<string, unknown>> | undefined {
  if (alias === undefined) return undefined
  const accounts = options["accounts"]
  if (!isRecord(accounts)) return undefined
  const profile = accounts[alias]
  return isRecord(profile) ? profile : undefined
}

/**
 * The redirect one alias's sign-in carries, in precedence order: the alias's `accounts.<alias>.oauth`, the top-level
 * `oauth`, then the environment pair. Undefined when none is set, which is what keeps the host's own discovery and a
 * client ID metadata document available.
 */
export function oauthRedirectFrom(
  options: Readonly<Record<string, unknown>>,
  alias?: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
): OAuthRedirect | undefined {
  const profile = profileOf(options, alias)
  const fromAlias = profile === undefined ? undefined : redirectOf(profile["oauth"], `accounts.${alias}.oauth`)
  if (fromAlias !== undefined) return fromAlias
  const fromTop = redirectOf(options["oauth"], "oauth")
  if (fromTop !== undefined) return fromTop
  return redirectFromEnv(env)
}
