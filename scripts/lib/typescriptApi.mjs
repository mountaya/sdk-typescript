// Resolves `typescript` to the compiler API, for the build tools that still call it.
//
//   NODE_OPTIONS='--import=../../scripts/lib/typescriptApi.mjs --max-old-space-size=4096' tsup
//
// TypeScript 7 is a native compiler: its package carries the `tsc` executable and publishes no
// compiler API, which TypeScript 6 is the last line to ship, as `@typescript/typescript6`. Every
// module of this repository that reads a program, a source file or a checker imports that package
// by name. tsup does not: it imports `typescript` to parse a configuration before it bundles the
// declarations, and stops on a function the native package does not have.
//
// Loaded with `--import`, this hook answers the bare specifier `typescript` with the companion
// package for the process and the workers it starts, which inherit the flag. The declarations a
// build emits through it are the ones the same build emitted when `typescript` was 6, byte for
// byte; type-checking stays with the native compiler, which `typecheck.mjs` runs.

import { createRequire, registerHooks } from "node:module";
import { pathToFileURL } from "node:url";

/** The compiler-API package, resolved from this repository's own install. */
const COMPANION = pathToFileURL(
  createRequire(import.meta.url).resolve("@typescript/typescript6"),
).href;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "typescript") {
      return { format: "commonjs", shortCircuit: true, url: COMPANION };
    }

    return nextResolve(specifier, context);
  },
});
