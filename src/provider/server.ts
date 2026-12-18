import type { Mcp } from "@opencode/plugin"
import type { OAuthRedirect } from "../oauth.ts"

/**
 * Notion's one MCP endpoint. This module is the only place the URL is written; `src/accounts.ts` passes the config to
 * `registerAccounts`, whose `server` factory is the only place a server is registered.
 */
export const NOTION_MCP_URL = "https://mcp.notion.com/mcp"

/**
 * The one OAuth scope a sign-in asks for. Pinned: Notion's protected-resource metadata also advertises
 * `ema_issuer:manage`, its enterprise-managed authorisation scope, and OpenCode falls back to every advertised scope
 * when a challenge names none.
 */
const OAUTH_SCOPE = "default"

/**
 * The remote MCP server config. No `client_id`: it would stop OpenCode signing in with its client ID metadata document.
 *
 * `redirect_uri` and `callback_port` are forwarded only when the person set them. A sign-in with neither keeps OpenCode's
 * own loopback callback and Notion's client ID metadata document available, so a managed deployment signs in with no
 * redirect written anywhere.
 */
export function serverConfig(oauth?: OAuthRedirect): Mcp.ServerConfig {
  return {
    type: "remote",
    url: NOTION_MCP_URL,
    oauth: {
      scope: OAUTH_SCOPE,
      ...(oauth === undefined ? {} : { redirect_uri: oauth.redirectUri, callback_port: oauth.callbackPort }),
    },
  }
}

/** Origin and path only, so a token in a query string never reaches status. */
export function displayUrl(url: string): string {
  try {
    const parsed = new URL(url)
    return `${parsed.origin}${parsed.pathname.replace(/\/+$/, "")}`
  } catch {
    return "an invalid URL"
  }
}
