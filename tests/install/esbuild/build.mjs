import { copyFileSync, existsSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

import { build } from "esbuild";

/**
 * Bundles the application with esbuild alone, then serves the tile worker beside the bundle.
 *
 * The second half is the remedy the README of `@mountaya/elements` gives for a bundler that
 * resolves no asset: the worker the package publishes is copied to an address the application
 * serves, and `src/main.ts` passes that address to MapLibre.
 */

const OUTPUT = "dist";
const WORKER = "maplibre-worker.mjs";

await build({
  bundle: true,
  entryPoints: ["src/main.ts"],
  format: "esm",
  logLevel: "warning",
  outdir: OUTPUT,
});

// The published file, found the way a consumer finds it: through the package's own `exports`.
const worker = createRequire(import.meta.url).resolve(`@mountaya/elements/${WORKER}`);
copyFileSync(worker, join(OUTPUT, WORKER));

for (const file of ["main.js", "main.css", WORKER]) {
  const path = join(OUTPUT, file);

  if (!existsSync(path) || statSync(path).size === 0) {
    throw new Error(`esbuild leg: ${path} is missing or empty after the build`);
  }
}

console.log(`esbuild leg: the bundle, its stylesheet and ${WORKER} are in ${OUTPUT}/`);
