// Runs the cursor read in a fresh Node process against the real SDK host, used by test/host/sweep.test.ts.
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { freshEnv, startSweepHost } from "./sweep.ts"

const [outputPath, cursor] = process.argv.slice(2)
if (outputPath === undefined || cursor === undefined) throw new Error("usage: sweep-cursor-child.ts <output> <cursor>")
const project = await mkdtemp(join(tmpdir(), "notion-sweep-child-"))
const env = freshEnv()
const started = await startSweepHost(project, env)
try {
  const result = await started.rpc("events_list", started.session.id, { account: "work", cursor })
  const calls = env.calls.map((call) => `${call.alias}:${call.tool}:${call.kind}`)
  await writeFile(outputPath, JSON.stringify({ result, reads: env.reads, mutations: env.mutations, calls }))
} catch (error) {
  await writeFile(
    outputPath,
    JSON.stringify({
      error: {
        message: error instanceof Error ? error.message : String(error),
        code: (error as { readonly data?: { readonly code?: string } }).data?.code,
      },
    }),
  )
  process.exitCode = 1
} finally {
  await started.host.close()
  await rm(project, { recursive: true, force: true })
}
