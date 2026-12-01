/**
 * A map bundled by esbuild alone, with the tile worker served from the application's own address.
 *
 * esbuild resolves no asset, so the address `@mountaya/elements` derives for MapLibre's worker
 * names a file this build never writes. The package's README gives the remedy this module
 * follows: serve `@mountaya/elements/maplibre-worker.mjs` from an address of your own and pass
 * that address to MapLibre's `setWorkerUrl` before the first map is built. `build.mjs` copies
 * the file beside the bundle.
 *
 * `oxc.config.mjs` excuses it from the undeclared-dependency rule: the manifest beside this module is
 * the application before the SDK is installed. The install line of the package's README brings
 * every package named here, which is what the leg proves.
 */

import { setWorkerUrl } from "maplibre-gl";

import { Mountaya } from "@mountaya/client";
import { MountayaMap } from "@mountaya/elements";
import "@mountaya/elements/styles.css";

// Before the first map: the package points MapLibre at its own worker only where no address is
// set, so the one named here is left alone.
setWorkerUrl(new URL("./maplibre-worker.mjs", import.meta.url).href);

const client = new Mountaya({ credential: { publishableKey: "pk_example" } });

/** The map this page mounts, on the element whose id is `map`. */
export const map = new MountayaMap({ client, container: "map" });
