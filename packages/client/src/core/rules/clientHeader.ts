/**
 * What every request names the SDK that made it as.
 *
 * The contract has every SDK name itself on each request it makes, as
 * `X-Mountaya-Client: mountaya-<language>/<version>`: the language is `typescript` here, and the
 * version is this package's own, never the contract tag it speaks, which `SCHEMA_VERSION`
 * states. It is a header of Mountaya's own rather than `User-Agent`, which a browser page cannot
 * set.
 *
 * It is the client's, as `Accept-Language` is: no option and no method takes it, and the
 * transport writes it beside the credential on every request, a stream's open included.
 *
 * The version is read from this package's manifest, the one place a release moves it. The build
 * inlines what it reads: the build bundles the manifest's `version` alone into the entry points, so
 * `dist` carries it as a literal and reads no file at run time, and a toolchain that resolves the
 * `@mountaya/source` condition reads the manifest that ships beside `src`.
 */

import manifest from "../../../package.json" with { type: "json" };

/** CLIENT_VERSION is this package's own version, as its manifest states it. */
export const CLIENT_VERSION: string = manifest.version;

/**
 * CLIENT_HEADER_VALUE is what every request carries as `X-Mountaya-Client`:
 * `mountaya-typescript/` and {@link CLIENT_VERSION}.
 */
export const CLIENT_HEADER_VALUE = `mountaya-typescript/${CLIENT_VERSION}`;
