import { defineConfig } from "tsup";

// Two entry points, not one with a conditional export. `browser.ts` deliberately does
// not re-export the secret-key constructor, so a bundler resolving the browser entry
// cannot reach it at all. The runtime guard in core/rules/auth.ts is the second line of
// defence, for the case where a bundler resolves the Node entry into a browser build.
//
// The `@mountaya/source` export condition in package.json points at src/, and `files` ships
// src beside dist (minus the suite) so it resolves for a real install.
// scripts/packaging.test.mjs asserts both halves. It is what spares a consuming checkout a
// rebuild per edit (the loop where a change appears not to have landed), and every
// @mountaya package carries it for that reason.
//
// The condition is namespaced rather than named `development` for the reason a published
// condition has to be: `development` is one Vite sets for every consumer by default, so
// every application bundling this package in dev mode would be served raw TypeScript and need
// a toolchain that transpiles node_modules, a dev build that breaks where the production
// build (resolving `import`/`require` into dist) is fine. `@mountaya/source` is set by no
// toolchain on its own, so it reaches src only for a workspace that asks in so many words.
export default defineConfig({
  clean: true,
  // tsup emits BOTH .d.ts and .d.cts, which is the whole reason its dts step is used
  // rather than a plain `tsc --emitDeclarationOnly`. Under "type": "module" a single
  // .d.ts is read as ESM even when resolving the `require` condition, so a CJS consumer
  // gets types that masquerade as ESM: are-the-types-wrong reports it as
  // "Masquerading as ESM" and it is a real breakage, not a warning.
  //
  // It needs `ignoreDeprecations: "6.0"` in tsconfig.json: tsup injects its own
  // `baseUrl`, which TypeScript 6 rejects as deprecated. That entry exists for this and
  // nothing else.
  //
  // The declarations come out as one shared chunk, and every consumer's editor loads all of
  // it to type `new Mountaya(...)`. Splitting it by surface does not help: the `Mountaya`
  // class names all three surfaces and the root re-exports every schema namespace beside it,
  // so the root's type graph is the whole graph however the bytes are arranged, and an entry
  // split moves bytes without saving any. The one arrangement that shrinks it is a single
  // entry point, by the re-export lines the chunk indirection costs, and it would take
  // `./browser` away, which is a credential boundary rather than a convenience. Measure it
  // with `npm pack --dry-run` and the size of the chunk under `dist/`.
  //
  // Most of it is the generated `rest/` schema, then `data/` and `tiles/`, with the transport
  // and the entry glue a small remainder. All three are generated from the contract, so the
  // size tracks the contract's, which is why there is no assertion on it anywhere: a byte
  // threshold over generated output goes red on the day the contract adds an endpoint, and
  // that is not a regression. Less doc text per schema entry is what moves it, which is the
  // generator's to write.
  dts: true,
  // A map and never a list, so that two builds of one tree write the same chunks:
  // `scripts/packaging.test.mjs` holds it, and says what a list costs.
  entry: {
    index: "src/index.ts",
    "admin/index": "src/admin/index.ts",
    browser: "src/browser.ts",
    "events/index": "src/events/index.ts",
  },
  format: ["esm", "cjs"],
  // `splitting` is unset, which is not the same as off: tsup splits ESM by default, so the
  // entry points share their common core under `import` rather than each carrying a copy.
  // Setting it true would split the CommonJS half too, as the elements, the React elements,
  // the studio and the assembled studio do. Unset, each CommonJS entry bundles its own copy, so
  // under `require` the root and `./browser` publish separate error classes and an error a
  // client of one entry throws is no `instanceof` the class the other publishes.
  // `COMMONJS_COPIES` in `scripts/consumer-install.mjs` states that copy, and the install
  // matrix fails the statement once the two entries share their classes under `require`.
  //
  // Either way it governs the JavaScript alone: the dts step chunks on its own, so this is
  // not the lever for the declaration size discussed above.
  //
  // `sourcemap` covers the JavaScript and there is no declaration-map equivalent, in any
  // package here. tsup bundles declarations through rollup-plugin-dts, which rewrites
  // the whole graph into one chunk and emits no `.d.ts.map`, so "go to definition" on a
  // published type lands in that chunk rather than on the line that declares it. Getting
  // maps would mean emitting declarations with `tsc` instead, and the dual `.d.ts`/`.d.cts`
  // pair that keeps a CJS consumer's types from masquerading as ESM is exactly what the tsup
  // step is here for.
  //
  // What closes most of the gap is already in place: the `@mountaya/source` condition resolves
  // this package to `src`, so an editor in a Vite or Vitest project navigates to the real
  // source with the real comments. A consumer whose toolchain resolves `dist` lands in the
  // chunk, and that is the accepted cost.
  sourcemap: true,

  // The maps carry the mapping and not a copy of the source.
  //
  // Every package here ships `src/` in its own tarball (`scripts/packaging.test.mjs` asserts
  // it), and a map's `sources` are `../src/…` relative to `dist`, so a debugger resolves them
  // against files that are already installed. Embedding the source a second time would make the
  // maps most of what a consumer downloads: three quarters of every `.map`, and the maps in turn
  // most of the unpacked size of the largest package.
  //
  // What it costs is a consumer who publishes `dist` without `src` somewhere a debugger cannot
  // reach the package: a CDN bundle stripped of everything but the JavaScript. That is a
  // build they control, and the map still names the file it came from.
  esbuildOptions: (options) => {
    options.sourcesContent = false;
  },
  target: "es2023",
  treeshake: true,
});
