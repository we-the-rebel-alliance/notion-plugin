import { PROBE_SCHEMA, parseProbeInput, probeResult } from "@we-the-rebel-alliance/plugin-contract/events"
import type { JsonSchema } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { RegisterError, refusal, type MethodCall, type MethodHandler } from "@we-the-rebel-alliance/plugin-contract/register"
import type { Identity, NotionReader } from "../provider/notion.ts"
import { SOURCE as CALENDAR } from "./calendar.ts"
import { SOURCE as COMMENTS } from "./comments.ts"
import { SOURCE as DATABASES } from "./databases.ts"
import { SOURCE as PAGES } from "./events.ts"
import { SOURCE as USERS } from "./users.ts"

/** Every source this plugin declares, in the manifest's order; a probe names one of them and answers it. */
const SOURCES: readonly string[] = [PAGES, CALENDAR, DATABASES, COMMENTS, USERS]

const PROBE_DESCRIPTION =
  "For a consumer binding one of Notion's sources, not for answering questions: read the signed-in owner and workspace for one alias from one notion-get-self call and no content. " +
  "Inputs: source (pages, calendar, databases, comments or users; default pages), account when several aliases are set."

const PROBE_INPUT = {
  type: "object",
  additionalProperties: false,
  properties: {
    source: { type: "string", enum: [...SOURCES], description: "The source to probe: pages, calendar, databases, comments or users." },
  },
} as const satisfies JsonSchema

const invalidInput = (problems: readonly string[]) =>
  new RegisterError(
    refusal("INPUT_INVALID", `The probe input is invalid: ${problems.join("; ")}`, "Pass only source, as the method's schema describes."),
  )

const sourceUnknown = () =>
  new RegisterError(refusal("SOURCE_UNKNOWN", `This plugin declares ${SOURCES.join(", ")}, and no other source`, `Leave source out for ${PAGES}, or pass one of ${SOURCES.join(", ")}.`))

/** The `probe` handler: one identity read for the alias, no content, and the workspace as an organisation. */
export function probeHandler(
  provider: { reader: (alias: string, call: MethodCall) => NotionReader },
  identities: { resolve: (alias: string, read: () => Promise<Identity>) => Promise<Identity> },
): MethodHandler {
  return {
    description: PROBE_DESCRIPTION,
    input: PROBE_INPUT,
    output: PROBE_SCHEMA,
    async run(input, call) {
      const parsed = parseProbeInput(input)
      if (!parsed.ok) throw invalidInput(parsed.problems)
      const asked = parsed.value.source ?? PAGES
      if (!SOURCES.includes(asked)) throw sourceUnknown()
      const reader = provider.reader(call.account, call)
      const identity = await identities.resolve(call.account, () => reader.identity())
      const orgs = identity.workspace === undefined ? undefined : [{ id: `notion-workspace:${identity.workspace.id}`, label: identity.workspace.label }]
      return probeResult({
        source: asked,
        account: call.account,
        owner: { ...identity.owner, ...(orgs === undefined ? {} : { orgs }) },
      })
    },
  }
}
