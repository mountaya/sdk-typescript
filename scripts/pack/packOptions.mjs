// What every package here is built with, stated once: `packConfig` answers the `pack` block of a
// package's `vite.config.ts`, which `vp pack` (tsdown over Rolldown) builds `dist/` from.
//
// Each property below is one a consumer sees, so each is written rather than left to a default
// that a release of the tool may move.

import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * The packages a manifest lets the built files import: what it depends on and what it peers, and
 * for a types package the module its types are of, which declarations import by that name.
 */
const importable = (directory) => {
  const { dependencies = {}, peerDependencies = {} } = JSON.parse(
    readFileSync(join(directory, "package.json"), "utf8"),
  );
  const declared = [...Object.keys(dependencies), ...Object.keys(peerDependencies)];

  return [...declared, ...declared.map((name) => name.replace(/^@types\//, ""))];
};

/**
 * The name of a chunk the entries share: a hash, and nothing of the module it starts with.
 *
 * Rolldown names a chunk after a module it holds, so one would be called `maplibreWorker-….js`, and
 * the gates that hold a renderer-free entry to its boundary read the specifiers a file imports. A
 * specifier that names a module of ours reads there as the library it is named after.
 */
const chunkName = (extension) => (chunk) =>
  chunk.name.endsWith(".d")
    ? `chunk-[hash].d${extension.replace("js", "ts")}`
    : `chunk-[hash]${extension}`;

/**
 * Reads a CommonJS default import the way a bundler does, whichever module system it came from.
 *
 * A package here says `"type": "module"`, so Rolldown reads `import Markdown from "react-markdown"`
 * as Node would from such a package: the default is whatever `require` answers. Every package
 * imported by default here is ESM, whose `require` answers a namespace, so the component would be
 * an object holding it. Without the marker the helper reads `__esModule`, which Node sets on the
 * namespace of a module with a default, and answers the namespace's own default.
 */
const namespaceInterop = {
  name: "namespace-interop",
  renderChunk: (code, _chunk, { format }) =>
    format === "cjs"
      ? // What is taken out is within a line, so the map stays the one it was.
        { code: code.replace(/(__toESM\([\w$.]+), 1\)/g, "$1)"), map: null }
      : null,
};

/**
 * Drops the load of an external that a CommonJS file reads nothing from, where the package says that
 * no external has effects (`inertExternals` below). The ES module half loses the statement in the bundler;
 * the CommonJS half keeps `require("x");` on a line of its own, for the consumer to pay.
 *
 * The line stays, empty, so every line after it is where the map says.
 */
const unreadExternals = {
  name: "unread-externals",
  // Once the bundle is whole: what reads nothing is known only after the unread bindings are gone.
  generateBundle: ({ format }, bundle) => {
    if (format !== "cjs") {
      return;
    }

    for (const file of Object.values(bundle)) {
      if (file.type === "chunk") {
        file.code = file.code.replace(/^require\("[^."][^"]*"\);$/gm, "");
      }
    }
  },
};

/**
 * Drops the import of an external that a declaration reads nothing from.
 *
 * A declaration has no effect to import for, and such a line still asks a consumer's compiler for the
 * package it names: an optional peer nobody installed would fail the type-check of an application
 * that never reaches it.
 */
const unreadTypes = {
  name: "unread-types",
  generateBundle: (_options, bundle) => {
    for (const file of Object.values(bundle)) {
      if (file.type === "chunk" && /\.d\.c?ts$/.test(file.fileName)) {
        file.code = file.code.replace(/^import "[^."][^"]*";\n/gm, "");
      }
    }
  },
};

const extensionOf = (format) => (format === "cjs" ? ".cjs" : ".js");

/** What every configuration of a package shares. */
const shared = ({ directory, inertExternals }) => ({
  // The declarations are proven by this repository's own gates (`publint`, `attw`,
  // `scripts/check/packaging/tarball.test.mjs`), and `exports` is written by hand:
  // `scripts/check/packaging/packaging.test.mjs` holds the entries to it.
  attw: false,
  // A default export beside named ones stays `exports.default`, which is how a consumer reads it.
  cjsDefault: false,
  deps: {
    // Every import of a package is left as it is written. A module that must exist once in a
    // consumer's tree is then never bundled by accident: two copies of React throw on a hook, two
    // of maplibre-gl answer no event, two of zod fail `instanceof ZodError`.
    neverBundle: true,
    // And the build refuses a file that inlined a package all the same, or that imports one the
    // manifest does not name.
    onlyBundle: [],
    onlyImport: importable(directory),
  },
  exports: false,
  // `.js` for ESM and `.cjs` for CommonJS, as `exports` names them.
  fixedExtension: false,
  inputOptions: (options, format) => {
    options.experimental = {
      ...options.experimental,
      attachDebugInfo: "none",
      // What two entries share is a chunk of its own, and never moves into one of them: an entry that
      // loaded another would load what that one alone reaches.
      chunkOptimization: false,
    };
    if (format === "cjs") {
      // CommonJS has no `import.meta.url`. Rolldown would write a polyfill that requires Node's
      // `url`, which a browser bundler of the CommonJS entry cannot resolve. Left undefined, the one
      // reader here (`compose/rules/workerUrl.ts`) throws and catches, which is its contract.
      options.transform = {
        ...options.transform,
        define: { ...options.transform?.define, "import.meta.url": "undefined" },
      };
    }

    return options;
  },
  outputOptions: (options, format, { cjsDts }) => ({
    ...options,
    chunkFileNames: chunkName(extensionOf(cjsDts ? "cjs" : format)),
    // Licences and the annotations a bundler reads stay. A doc comment is for the editor, which
    // reads the declarations, and would be most of the JavaScript.
    comments: { annotation: true, jsdoc: false, legal: true },
    // On the output and not beside the others: the pass that writes the CommonJS declarations runs no
    // other plugin of ours.
    plugins: [options.plugins ?? [], unreadTypes].flat(),
    // The maps carry the mapping and not a copy of the source: every package ships `src/` in its
    // own tarball (`scripts/check/packaging/packaging.test.mjs` asserts it), so a debugger resolves
    // them against files that are already installed.
    sourcemapExcludeSources: true,
    // `"use strict"` in every CommonJS file, which the ESM half is by definition.
    ...(format === "cjs" && !cjsDts ? { esModule: true, strict: true } : {}),
  }),
  // Not `browser`, which would replace `process.env.NODE_ENV` a consumer's bundler reads, and not
  // `node`: these run in both.
  platform: "neutral",
  plugins: [namespaceInterop, ...(inertExternals ? [unreadExternals] : [])],
  publint: false,
  report: false,
  sourcemap: true,
  target: "es2023",
  treeshake: inertExternals
    ? { moduleSideEffects: [{ external: true, sideEffects: false }] }
    : true,
});

/** The declarations, emitted by the compiler API (`scripts/pack/typescriptApi.mjs` says which). */
const DECLARATIONS = { generator: "tsc" };

/**
 * packConfig answers a package's `pack` block.
 *
 * A package whose entries share chunks is one configuration built in both formats: one context,
 * one store, one class for `instanceof`, whichever entry a consumer loads it from. A format named
 * in `selfContained` is built as one configuration per entry instead, because code splitting cannot
 * be switched off across entries, and its declarations are emitted once, over all of them: built
 * per entry, the same class would be two types.
 *
 * @param {object} options
 * @param {string} options.directory The package's directory.
 * @param {Record<string, string>} options.entry Each entry's output path and its source.
 * @param {Array<"esm" | "cjs">} [options.selfContained] The formats whose entries share no chunk.
 * @param {boolean} [options.inertExternals] Whether no external has effects when it loads, so that a
 * file loads only the externals it reads.
 */
export const packConfig = ({ directory, entry, inertExternals = false, selfContained = [] }) => {
  const base = shared({ directory, inertExternals });
  const formats = ["esm", "cjs"];
  const together = formats.filter((format) => !selfContained.includes(format));

  if (selfContained.length === 0) {
    return { ...base, dts: DECLARATIONS, entry, format: formats };
  }

  const alone = selfContained.flatMap((format) =>
    Object.entries(entry).map(([name, source]) => ({
      ...base,
      dts: false,
      entry: { [name]: source },
      format,
      outputOptions: (options, ...rest) => ({
        ...base.outputOptions(options, ...rest),
        codeSplitting: false,
      }),
    })),
  );
  const split = together.map((format) => ({ ...base, dts: false, entry, format }));
  const declarations = [
    { extension: ".d.ts", js: ".js" },
    { extension: ".d.cts", js: ".cjs" },
  ].map(({ extension, js }) => ({
    ...base,
    dts: { ...DECLARATIONS, emitDtsOnly: true },
    entry,
    format: "esm",
    outExtensions: () => ({ dts: extension, js }),
    outputOptions: (options, ...rest) => ({
      ...base.outputOptions(options, ...rest),
      chunkFileNames: chunkName(js),
    }),
    sourcemap: false,
  }));

  return [...split, ...alone, ...declarations];
};
