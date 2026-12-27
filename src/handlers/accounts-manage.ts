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

/** Add a dynamic Notion account alias at runtime without restarting the plugin. */
export function accountsAddHandler(deps: AccountsAddDeps): MethodHandler {
  return {
    description:
      "Add a dynamic Notion account alias at runtime without restarting the plugin. Inputs: optional alias, profile, label, ownerId. Persists to plugin storage, registers the alias's MCP server, and leaves existing accounts untouched.",
    input: ACCOUNTS_ADD_SCHEMA,
    output: ACCOUNTS_ADD_OUTPUT_SCHEMA,
    async run(input) {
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
