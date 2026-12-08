import { manifest } from "../../src/manifest.ts"

/**
 * The OpenCode release the plugin is tested on, from the manifest's `tested` list. The host tests run the embedded
 * host at this version, so a bump of the tested release moves every test with it and none can keep a stale one.
 */
export const HOST_VERSION = manifest.plugin.host.tested[0] ?? ""
