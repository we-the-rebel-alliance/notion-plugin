import { manifest } from "../../src/manifest.ts"

/**
 * The OpenCode release the plugin targets, from the manifest's exact host declaration. The host tests run the embedded
 * host at this version, so a change to the declared host moves every test with it and none can keep a stale one.
 */
export const HOST_VERSION = manifest.plugin.host.opencode
