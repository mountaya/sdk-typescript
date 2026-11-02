import { getVersion, getWorkerUrl, setWorkerUrl } from "maplibre-gl";

import { warnOnUnrewrittenWorker } from "./developmentWarnings.js";
import { MAPLIBRE_WORKER_VERSION } from "./maplibreWorkerVersion.gen.js";

/**
 * Whether the answer has already been given, so a page holding several maps asks once.
 *
 * Module scope rather than a field, because what it guards is module-global: MapLibre keeps ONE
 * worker URL for the document, so the second caller would only ever write what the first wrote.
 */
let settled = false;

/**
 * ensureMapLibreWorker points MapLibre at the tile worker this package publishes, unless the
 * consumer has already pointed it somewhere themselves.
 *
 * **What it is for.** MapLibre 6 loads its worker from a URL instead of inlining it, and derives
 * one from its own `import.meta.url` when nobody supplies it. After bundling that is the
 * consumer's emitted chunk rather than the installed package, so it asks for a worker beside
 * their hashed assets and gets a 404. Nothing throws: the canvas mounts, the controls work, and
 * no tile ever loads. Upstream's answer is a one-time `setWorkerUrl()` per application, spelled
 * differently for every bundler: a setup step with a silent failure mode, which is exactly the
 * kind of step this package exists to absorb.
 *
 * **Why a bare self-reference.** `new URL(…, import.meta.url)` is the one asset form every
 * bundler resolves and emits, and it is matched SYNTACTICALLY: the specifier and
 * `import.meta.url` have to sit in the expression literally, which is why neither is lifted into
 * a variable here however much tidier that would read. Naming the package rather than a relative
 * path is what makes it survive the layouts this module is read under: `tsup` may place this
 * code in any chunk at any depth, and the `@mountaya/source` condition resolves it straight out
 * of `src/`, so any `./` is right in one layout and wrong in another. A package name is the same
 * string from all of them.
 *
 * **Why the worker is this package's and not the consumer's copy.** Pointing at
 * `maplibre-gl/dist/maplibre-gl-worker.mjs` is worse than doing nothing: that file imports a far
 * larger sibling by literal filename, bundlers hash asset names, and the emitted result is a stub
 * whose first import 404s. `scripts/build-worker.mjs` inlines the sibling so the published
 * artifact is a plain self-contained asset. The cost is that it is built against the maplibre-gl
 * this package pins while the peer admits any `^6`, which is what the version check below is
 * for.
 *
 * **A consumer who chose always wins.** The URL is only written when nothing holds one, so
 * calling `setWorkerUrl` yourself (the exact-version escape hatch, and the CDN case where
 * MapLibre's own detection is already right) keeps working and is never second-guessed.
 *
 * **A build that resolves nothing is told so.** A bundler with no asset handling, and a module
 * served from a CDN, leave the expression to the browser, which joins the specifier onto the
 * chunk's own address. In development `warnOnUnrewrittenWorker` says so once, naming the address
 * and the `setWorkerUrl` call that replaces it.
 */
export const ensureMapLibreWorker = (): void => {
  if (settled) {
    return;
  }

  settled = true;

  // Somebody already chose. That includes MapLibre's own detection only when the consumer wrote
  // the URL down: the derived fallback is computed at worker-creation time and is not readable
  // here, which is precisely why an empty value cannot be read as "no bundler".
  if (getWorkerUrl()) {
    return;
  }

  let workerUrl: string;

  try {
    workerUrl = new URL("@mountaya/elements/maplibre-worker.mjs", import.meta.url).href;
    setWorkerUrl(workerUrl);
  } catch {
    // The CJS build has no `import.meta.url`, so this throws there and nowhere else. A worker is
    // a browser concern and the browser build is ESM, so the catch is the Node path declining to
    // answer a question Node never asks, and no failure worth reporting.
    return;
  }

  // A bundler that resolves the expression above writes an emitted asset's address in its place.
  // One that leaves it alone hands the browser an address beside the chunk that no server
  // answers, and the map then draws no tile with nothing thrown, so it is said here instead.
  warnOnUnrewrittenWorker(workerUrl);

  // The worker and the main thread talk over a protocol that is MapLibre's private business, so
  // two different versions of it is a real thing to say out loud. Reported rather than refused:
  // a mismatch across a patch release is almost always fine, and refusing would turn a warning
  // into the blank map this whole module exists to prevent.
  const resolved = getVersion();

  if (resolved !== MAPLIBRE_WORKER_VERSION) {
    console.warn(
      `[@mountaya/elements] bundled MapLibre worker is ${MAPLIBRE_WORKER_VERSION} but maplibre-gl ` +
        `resolved to ${resolved}. Tiles should still render; if they do not, either align the ` +
        "versions or call maplibre-gl's setWorkerUrl() yourself to use your own copy.",
    );
  }
};
