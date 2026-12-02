/**
 * What a request the map's transform claims names the SDK that made it as.
 *
 * The contract has every SDK name itself on each request a map makes to the Tile API through the
 * SDK's hook, beside the credential the hook attaches, as
 * `X-Mountaya-Client: mountaya-typescript/<version>`. The version is the SDK package's own and
 * never the contract tag. Every `@mountaya/*` package is published at one version, which
 * `scripts/check/packaging/packaging.test.mjs` holds, so this package's own is
 * `@mountaya/client`'s: the client is a type-only peer here, and nothing of it can be read at run
 * time.
 *
 * The version is read from this package's manifest, the one place a release moves it. The build
 * inlines what it reads: the build bundles the manifest's `version` alone, so `dist` reads no file at
 * run time.
 */

import manifest from "../../../package.json" with { type: "json" };

/**
 * CLIENT_HEADER_VALUE is what a claimed request carries as `X-Mountaya-Client`:
 * `mountaya-typescript/` and the version every `@mountaya/*` package is published at.
 */
export const CLIENT_HEADER_VALUE = `mountaya-typescript/${manifest.version}`;
