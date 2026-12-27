/**
 * OAuth client options for Notion's remote MCP server.
 *
 * When `options.oauth` configures `redirectUri`, the validated value (including optional `clientId`) is forwarded
 * through `plugin-contract`'s `openCodeOAuthConfig(checked.value)` as `redirect_uri` and optional `client_id`. Leave
 * `clientId` out to use dynamic client registration. Client secrets (`clientSecret` / `client_secret`) are always
 * refused.
 *
 * For backwards compatibility with existing installs on ordinary OpenCode, legacy `callbackPort` (top-level or under
 * `accounts.<alias>.oauth`), loopback `http:` redirect URIs, and the `NOTION_OAUTH_REDIRECT_URI` /
 * `NOTION_OAUTH_CALLBACK_PORT` environment variables remain accepted for Notion's own MCP config mapping without
 * passing `callbackPort` to `plugin-contract`.
 */
import { oauthClientOptions, openCodeOAuthConfig } from "@we-the-rebel-alliance/plugin-contract/accounts"

/** Environment variables supported for backwards compatibility with existing deployments. */
export const OAUTH_REDIRECT_ENV = "NOTION_OAUTH_REDIRECT_URI"
export const OAUTH_PORT_ENV = "NOTION_OAUTH_CALLBACK_PORT"

/** Hosts that may be reached over plain http for legacy loopback redirects. */
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(["localhost", "127.0.0.1", "[::1]"])
const ALLOWED_KEYS: ReadonlySet<string> = new Set(["clientId", "redirectUri", "callbackPort"])
const FORBIDDEN_SECRET_KEYS: ReadonlySet<string> = new Set(["clientSecret", "client_secret"])

/** OpenCode MCP `oauth` fields produced for Notion (never carries `client_secret`). */
export interface NotionOAuthConfig {
  readonly client_id?: string
  readonly redirect_uri?: string
  readonly callback_port?: number
}

interface ParsedOAuthBlock {
  readonly clientId?: string
  readonly redirectUri?: string
  readonly callbackPort?: number
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)
const isPort = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 65_535
const absent = (value: unknown): boolean => value === undefined || value === null || value === ""

function invalid(where: string, message: string, next: string): Error {
  return new Error(`OPTIONS_INVALID: ${where} ${message}. Next step: ${next}`)
}

function isLegacyLoopbackHttp(value: string): boolean {
  try {
    const parsed = new URL(value)
    return (
      parsed.protocol === "http:" &&
      LOOPBACK_HOSTS.has(parsed.hostname) &&
      parsed.username === "" &&
      parsed.password === "" &&
      !value.includes("?") &&
      !value.includes("#")
    )
  } catch {
    return false
  }
}

function validateClientId(clientId: string, where: string): string {
  const checked = oauthClientOptions({ oauth: { redirectUri: "https://example.invalid/callback", clientId } })
  if (!checked.ok || checked.value?.clientId === undefined) {
    const detail = checked.ok ? "must be a valid HTTPS Client ID Metadata Document URL" : checked.problems.join("; ")
    throw invalid(where, detail, `Fix ${where}.clientId in the plugin configuration.`)
  }
  const forwarded = openCodeOAuthConfig(checked.value)
  return forwarded.client_id ?? checked.value.clientId
}

/** Validate `redirectUri` and optional `clientId` using `plugin-contract` (for HTTPS URIs) or the legacy loopback rule. */
function validateOAuthPair(raw: string, where: string, clientId?: string): { readonly redirectUri: string; readonly clientId?: string } {
  const uri = raw.trim()
  if (uri === "") {
    throw invalid(`${where}.redirectUri`, "is empty, so it names no address", `Set ${where}.redirectUri to a valid URL or remove it.`)
  }
  if (isLegacyLoopbackHttp(uri)) {
    if (clientId === undefined) return { redirectUri: uri }
    return { redirectUri: uri, clientId: validateClientId(clientId, where) }
  }
  // Hand { redirectUri, optional clientId } to plugin-contract (never callbackPort).
  const checked = oauthClientOptions({ oauth: { redirectUri: uri, ...(clientId === undefined ? {} : { clientId }) } })
  if (!checked.ok || checked.value === undefined) {
    const detail = checked.ok ? "must be a valid HTTPS URL" : checked.problems.join("; ")
    throw invalid(where, detail, `Fix ${where} in the plugin configuration.`)
  }
  const forwarded = openCodeOAuthConfig(checked.value)
  return {
    redirectUri: forwarded.redirect_uri,
    ...(forwarded.client_id === undefined ? {} : { clientId: forwarded.client_id }),
  }
}

function parseBlock(block: unknown, where: string): ParsedOAuthBlock {
  if (block === undefined) return {}
  if (!isRecord(block)) {
    throw invalid(where, "must be an object", `Set ${where} to an object with redirectUri and/or callbackPort, or remove it.`)
  }
  for (const key of Object.keys(block)) {
    if (FORBIDDEN_SECRET_KEYS.has(key)) {
      // Delegate secret refusal wording to plugin-contract so it matches the contract exactly.
      const checked = oauthClientOptions({ oauth: { redirectUri: "https://example.invalid/callback", [key]: block[key] } })
      const problems = checked.ok ? [`${where}.${key}: client secrets are not supported`] : checked.problems
      throw new Error(`OPTIONS_INVALID: ${problems.join("; ")}. Next step: remove ${key} from ${where}.`)
    }
    if (!ALLOWED_KEYS.has(key)) {
      throw invalid(`${where}.${key}`, "is not a supported oauth option", `Remove ${key} from ${where}.`)
    }
  }

  const rawClientId = block["clientId"]
  let clientId: string | undefined
  if (rawClientId !== undefined) {
    if (typeof rawClientId !== "string") {
      throw invalid(`${where}.clientId`, "must be a string if provided", `Remove ${where}.clientId or set it to a URL string.`)
    }
    clientId = rawClientId
  }

  let redirectUri: string | undefined
  const rawUri = block["redirectUri"]
  if (rawUri !== undefined && rawUri !== null) {
    if (typeof rawUri !== "string") {
      throw invalid(`${where}.redirectUri`, "must be an absolute URL string", `Set ${where}.redirectUri to an HTTPS URL or remove it.`)
    }
    if (rawUri !== "") {
      const validated = validateOAuthPair(rawUri, where, clientId)
      redirectUri = validated.redirectUri
      clientId = validated.clientId
    }
  }

  if (clientId !== undefined && redirectUri === undefined) {
    clientId = validateClientId(clientId, where)
  }

  let callbackPort: number | undefined
  const rawPort = block["callbackPort"]
  if (!absent(rawPort)) {
    if (!isPort(rawPort)) {
      throw invalid(`${where}.callbackPort`, "must be a whole number from 1 to 65535", `Set ${where}.callbackPort to a port from 1 to 65535, or remove it.`)
    }
    callbackPort = rawPort
  }

  return {
    ...(clientId === undefined ? {} : { clientId }),
    ...(redirectUri === undefined ? {} : { redirectUri }),
    ...(callbackPort === undefined ? {} : { callbackPort }),
  }
}

function parseEnv(env: Readonly<Record<string, string | undefined>>): ParsedOAuthBlock {
  const rawUri = env[OAUTH_REDIRECT_ENV]?.trim() ?? ""
  const rawPort = env[OAUTH_PORT_ENV]?.trim() ?? ""
  let redirectUri: string | undefined
  if (rawUri !== "") {
    redirectUri = validateOAuthPair(rawUri, OAUTH_REDIRECT_ENV).redirectUri
  }
  let callbackPort: number | undefined
  if (rawPort !== "") {
    const port = /^\d{1,5}$/u.test(rawPort) ? Number(rawPort) : undefined
    if (port === undefined || !isPort(port)) {
      throw invalid(OAUTH_PORT_ENV, "must be a whole number from 1 to 65535", `Set ${OAUTH_PORT_ENV} to a port from 1 to 65535, or unset it.`)
    }
    callbackPort = port
  }
  return {
    ...(redirectUri === undefined ? {} : { redirectUri }),
    ...(callbackPort === undefined ? {} : { callbackPort }),
  }
}

function profileOf(options: Readonly<Record<string, unknown>> | undefined, alias: string | undefined): Readonly<Record<string, unknown>> | undefined {
  if (options === undefined || alias === undefined) return undefined
  const accounts = options["accounts"]
  if (!isRecord(accounts)) return undefined
  const profile = accounts[alias]
  return isRecord(profile) ? profile : undefined
}

/**
 * Resolve OpenCode's MCP `oauth` configuration for one alias (or top-level options).
 *
 * Precedence per field: `accounts.<alias>.oauth` -> top-level `options.oauth` -> legacy env vars.
 * `clientId` is forwarded as `client_id` when configured; `clientSecret` / `client_secret` are always refused.
 * Legacy `callbackPort` is preserved locally without being passed to `plugin-contract`'s `oauthClientOptions` or
 * `openCodeOAuthConfig`.
 */
export function oauthConfigFrom(
  options: Readonly<Record<string, unknown>> | undefined,
  alias?: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
): NotionOAuthConfig | undefined {
  const profile = profileOf(options, alias)
  const fromAlias = profile === undefined ? {} : parseBlock(profile["oauth"], `accounts.${alias}.oauth`)
  const fromTop = options === undefined ? {} : parseBlock(options["oauth"], "oauth")
  const fromEnv = parseEnv(env)

  const clientId = fromAlias.clientId ?? fromTop.clientId
  const redirectUri = fromAlias.redirectUri ?? fromTop.redirectUri ?? fromEnv.redirectUri
  const callbackPort = fromAlias.callbackPort ?? fromTop.callbackPort ?? fromEnv.callbackPort
  if (clientId === undefined && redirectUri === undefined && callbackPort === undefined) return undefined

  return {
    ...(clientId === undefined ? {} : { client_id: clientId }),
    ...(redirectUri === undefined ? {} : { redirect_uri: redirectUri }),
    ...(callbackPort === undefined ? {} : { callback_port: callbackPort }),
  }
}
