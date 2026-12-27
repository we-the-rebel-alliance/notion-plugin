import type { Mcp } from "@opencode/plugin"
import type { NotionOAuthConfig } from "../oauth.ts"

/**
 * Notion's one MCP endpoint. This module is the only place the URL is written; `src/accounts.ts` passes the config to
 * `createDynamicAccountsManager`, whose `server` factory is the only place a server is registered.
 */
export const NOTION_MCP_URL = "https://mcp.notion.com/mcp"

/**
 * The one OAuth scope a sign-in asks for. Pinned: Notion's protected-resource metadata also advertises
 * `ema_issuer:manage`, its enterprise-managed authorisation scope, and OpenCode falls back to every advertised scope
 * when a challenge names none.
 */
const OAUTH_SCOPE = "default"

/**
 * The remote MCP server config. `client_id`, `redirect_uri` and legacy `callback_port` are included only when
 * configured; `client_secret` is never forwarded.
 */
export function serverConfig(oauth?: NotionOAuthConfig): Mcp.ServerConfig {
  return {
    type: "remote",
    url: NOTION_MCP_URL,
    oauth: {
      scope: OAUTH_SCOPE,
      ...(oauth?.client_id === undefined ? {} : { client_id: oauth.client_id }),
      ...(oauth?.redirect_uri === undefined ? {} : { redirect_uri: oauth.redirect_uri }),
      ...(oauth?.callback_port === undefined ? {} : { callback_port: oauth.callback_port }),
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
