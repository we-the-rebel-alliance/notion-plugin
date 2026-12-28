/**
 * `accounts_add` and `accounts_remove`: runtime management of dynamic Notion accounts through the contract's
 * `createDynamicAccountsManager`, registered directly on the primary `notion` RPC door.
 */
import {
  ACCOUNTS_ADD_SCHEMA,
  ACCOUNTS_REMOVE_SCHEMA,
  type DynamicAccountAddInput,
  type DynamicAccountAddOutput,
  type DynamicAccountErrorCode,
  type DynamicAccountRemoveInput,
  type DynamicAccountRemoveOutput,
  type DynamicAccountResult,
} from "@we-the-rebel-alliance/plugin-contract/accounts"
import type { ErrorCode } from "@we-the-rebel-alliance/plugin-contract/events"
import type { JsonSchema } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { RegisterError, refusal, type MethodHandler } from "@we-the-rebel-alliance/plugin-contract/register"

export const ACCOUNTS_ADD_OUTPUT_SCHEMA: JsonSchema = {
  type: "object",
  properties: {
    alias: { type: "string", minLength: 1 },
    name: { type: "string", minLength: 1 },
    addedAt: { type: "string", minLength: 1 },
    label: { type: "string", minLength: 1 },
    ownerId: { type: "string", minLength: 1 },
    problems: { type: "array", items: { type: "string" } },
  },
  required: ["alias", "name", "addedAt", "problems"],
  additionalProperties: false,
}

export const ACCOUNTS_REMOVE_OUTPUT_SCHEMA: JsonSchema = {
  type: "object",
  properties: {
    alias: { type: "string", minLength: 1 },
    name: { type: "string", minLength: 1 },
    removed: { type: "boolean", const: true },
    problems: { type: "array", items: { type: "string" } },
  },
  required: ["alias", "name", "removed", "problems"],
  additionalProperties: false,
}

function errorCodeFor(code: DynamicAccountErrorCode): ErrorCode {
  if (code === "ACCOUNT_UNKNOWN") return "ACCOUNT_UNKNOWN"
  if (code === "UNSUPPORTED") return "UNAVAILABLE"
  return "INPUT_INVALID"
}

export interface AccountsAddDeps {
  add(input?: DynamicAccountAddInput): Promise<DynamicAccountResult<DynamicAccountAddOutput>>
  onAdded?: (output: DynamicAccountAddOutput) => Promise<void> | void
}

export interface AccountsRemoveDeps {
  remove(input: DynamicAccountRemoveInput): Promise<DynamicAccountResult<DynamicAccountRemoveOutput>>
  onRemoved?: (output: DynamicAccountRemoveOutput) => Promise<void> | void
}

/** Closed `accounts_add` input schema: added accounts accept no profile fields. */
export const ACCOUNTS_ADD_CLOSED_SCHEMA: JsonSchema = {
  ...ACCOUNTS_ADD_SCHEMA,
  properties: {
    ...(ACCOUNTS_ADD_SCHEMA["properties"] as Record<string, JsonSchema>),
    profile: {
      type: "object",
      properties: {},
      additionalProperties: false,
      description: "Optional empty account profile; added accounts accept no profile fields.",
    },
  },
}

const SAFE_PROFILE_KEY = /^[A-Za-z0-9_.-]{1,64}$/u

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

function firstProfileKey(profile: Readonly<Record<string, unknown>>): string {
  const key = Object.getOwnPropertyNames(profile)[0]
  if (key === undefined) return "profile"
  const safeKey = SAFE_PROFILE_KEY.test(key) ? key : "unsupported"
  const nested = profile[key]
  if (isPlainObject(nested)) {
    const subKey = Object.getOwnPropertyNames(nested)[0]
    if (subKey !== undefined && SAFE_PROFILE_KEY.test(subKey)) return `${safeKey}.${subKey}`
  }
  return safeKey
}

/** Reject any non-empty or non-object `profile` passed to `accounts_add`. */
function assertClosedProfile(input: unknown): void {
  if (!isPlainObject(input) || !Object.hasOwn(input, "profile") || input["profile"] === undefined) return
  const profile = input["profile"]
  if (!isPlainObject(profile)) {
    throw new RegisterError(refusal("INPUT_INVALID", "profile must be an empty object.", "Omit profile or pass an empty object {} to accounts_add."))
  }
  if (Object.getOwnPropertyNames(profile).length > 0) {
    const field = firstProfileKey(profile)
    throw new RegisterError(
      refusal(
        "INPUT_INVALID",
        `profile field "${field}" is not accepted for added accounts.`,
        "Omit profile or pass an empty object {}. Configure OAuth client options at the top-level oauth setting instead.",
      ),
    )
  }
}

/** Add a dynamic Notion account alias at runtime without restarting the plugin. */
export function accountsAddHandler(deps: AccountsAddDeps): MethodHandler {
  return {
    description:
      "Add a dynamic Notion account alias at runtime without restarting the plugin. Inputs: optional alias, empty profile, label, ownerId. Persists to plugin storage, registers the alias's MCP server, and leaves existing accounts untouched.",
    input: ACCOUNTS_ADD_CLOSED_SCHEMA,
    output: ACCOUNTS_ADD_OUTPUT_SCHEMA,
    async run(input) {
      assertClosedProfile(input)
      const result = await deps.add((input ?? {}) as DynamicAccountAddInput)
      if (!result.ok) {
        throw new RegisterError(refusal(errorCodeFor(result.code), result.what, result.next))
      }
      await deps.onAdded?.(result.value)
      return result.value
    },
  }
}

/** Remove one dynamic Notion account alias at runtime without disturbing sibling accounts. */
export function accountsRemoveHandler(deps: AccountsRemoveDeps): MethodHandler {
  return {
    description:
      "Remove one dynamic Notion account alias at runtime without disturbing other accounts. Input: alias. Static accounts from opencode.json cannot be removed here. Credentials remain owned by OpenCode and are removed separately.",
    input: ACCOUNTS_REMOVE_SCHEMA,
    output: ACCOUNTS_REMOVE_OUTPUT_SCHEMA,
    async run(input) {
      const result = await deps.remove(input as unknown as DynamicAccountRemoveInput)
      if (!result.ok) {
        throw new RegisterError(refusal(errorCodeFor(result.code), result.what, result.next))
      }
      await deps.onRemoved?.(result.value)
      return result.value
    },
  }
}
