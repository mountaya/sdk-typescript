// Resolves `typescript` to the compiler API, for the build tools that still call it.
//
//   NODE_OPTIONS='--import=../../scripts/pack/typescriptApi.mjs --max-old-space-size=4096' vp pack
//
// TypeScript 7 is a native compiler: its package carries the `tsc` executable and publishes no
// compiler API, which TypeScript 6 is the last line to ship, as `@typescript/typescript6`. Every
// module of this repository that reads a program, a source file or a checker imports that package
// by name. The declaration bundler `vp pack` runs does not: it imports `typescript`, and refuses a
// manifest that says 7.0 before it looks for the API.
//
// Loaded with `--import`, this hook answers the bare specifier `typescript`, and its manifest, for
// the process and the ones it starts, which inherit the flag. Type-checking stays with the native
// compiler, which `typecheck.mjs` runs.

import { createRequire, registerHooks } from "node:module";
import { pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);

/** The compiler API the declarations are emitted with: the companion, checked before it emits. */
const COMPILER = new URL("./checkedCompiler.cjs", import.meta.url).href;

/** The companion's manifest, whose version the declaration bundler reads. */
const MANIFEST = pathToFileURL(require.resolve("@typescript/typescript6/package.json")).href;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "typescript") {
      return { format: "commonjs", shortCircuit: true, url: COMPILER };
    }

    if (specifier === "typescript/package.json") {
      return { format: "json", shortCircuit: true, url: MANIFEST };
    }

    return nextResolve(specifier, context);
  },
});
