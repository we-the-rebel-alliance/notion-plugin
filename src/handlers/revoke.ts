import { TRUST } from "@we-the-rebel-alliance/plugin-contract/events"
import type { JsonSchema } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { COMMIT_INPUT, RegisterError, refusal, type MethodHandler } from "@we-the-rebel-alliance/plugin-contract/register"

const EMPTY = { type: "object", properties: {}, additionalProperties: false } as const satisfies JsonSchema

const REVOKE_RESULT = {
  type: "object",
  properties: {
    account: { type: "string", minLength: 1 },
    revoked: { type: "boolean" },
  },
  required: ["account", "revoked"],
  additionalProperties: false,
} as const satisfies JsonSchema

const REVOKE_OUTPUT = {
  type: "object",
  properties: {
    output: REVOKE_RESULT,
    trust: { type: "string", enum: [TRUST] },
  },
  required: ["output", "trust"],
  additionalProperties: false,
} as const satisfies JsonSchema

const PLAN_REVOKE_OUTPUT = {
  type: "object",
  properties: {
    method: { type: "string", enum: ["revoke"] },
    output: REVOKE_RESULT,
    changes: { type: "array", maxItems: 20, items: { type: "string", minLength: 1, maxLength: 500 } },
    cost: { type: "string" },
    trust: { type: "string", enum: [TRUST] },
  },
  required: ["method", "output", "changes", "cost", "trust"],
  additionalProperties: false,
} as const satisfies JsonSchema

/** Preview revoking one Notion account alias. */
export function planRevokeHandler(): MethodHandler {
  return {
    description: "Preview revoking the Notion sign-in state for one account alias: writes nothing and reads no Notion content. Input: account when several aliases are set. Not for other aliases or for Notion content.",
    input: EMPTY,
    output: PLAN_REVOKE_OUTPUT,
    async run(_input, call) {
      return {
        method: "revoke",
        output: { account: call.account, revoked: true },
        changes: [`Revoke the Notion sign-in state for account "${call.account}" only.`],
        cost: "Revoking local sign-in state is free.",
        trust: TRUST,
      }
    },
  }
}

/** Commit revoking one Notion account alias: clears cached identity and resets only that alias's connection. */
export function revokeHandler(deps: {
  readonly clearIdentity: (alias: string) => void
  readonly revokeAccount?: (alias: string, signal: AbortSignal) => Promise<void>
}): MethodHandler {
  return {
    description: "Commit plan_revoke by planId: clear one alias's cached identity and reset its Notion MCP connection to needs_auth, leaving other aliases untouched. Input: planId only; reads no Notion content.",
    input: COMMIT_INPUT,
    output: REVOKE_OUTPUT,
    async run(_input, call) {
      const plan = typeof call.plan === "object" && call.plan !== null && !Array.isArray(call.plan) ? (call.plan as Record<string, unknown>) : {}
      const output = typeof plan["output"] === "object" && plan["output"] !== null && !Array.isArray(plan["output"]) ? (plan["output"] as Record<string, unknown>) : {}
      if (plan["method"] !== "revoke" || output["account"] !== call.account) {
        throw new RegisterError(refusal("PLAN_INVALID", "The stored plan is not the preview plan_revoke answered", "Plan the revoke again, then commit the new planId."))
      }
      deps.clearIdentity(call.account)
      await deps.revokeAccount?.(call.account, call.signal)
      return { output: { account: call.account, revoked: true }, trust: TRUST }
    },
  }
}
