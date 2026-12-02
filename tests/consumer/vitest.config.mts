import { defineConfig } from "vite-plus";

// The suites that read this family from OUTSIDE it.
//
// Every package suite tests a package against fixtures its own author wrote. These test the
// published surface the way a consumer reaches it (by specifier, through `exports`, with no
// relative path into a src tree), which is the one reader a package's own suite cannot be.
// Each one imports `@mountaya/*`, `geojson` and `vitest`, and nothing else, so no application
// is needed to hold them.
//
// They sit here rather than beside their subjects because a suite inside `packages/studio`
// that imports `@mountaya/studio` resolves its OWN dist, and then proves whatever the last
// build happened to hold. Placing them outside every package, under the condition below, is
// what makes the specifier mean `src/`.
//
// The sibling is `tests/browser`, and the line between them is dependency weight rather than
// subject: that one is an npm workspace installing Playwright, Vite and a browser, so it runs
// once in `npm run ci`, on the ceiling Node, and stays out of `verify`. Nothing here needs
// more than the root already has, so it runs on every Node version alongside the package
// suites.
//
// `.mts` rather than `.ts` for the reason the root config gives: the workspace declares
// `"type": "module"` but Vite still resolves a plain `.ts` config through the nearest package
// boundary, and naming the extension removes the question.

// The resolution every project here shares. A factory rather than a shared object, because the
// two projects differ in their ENVIRONMENT and must not differ in anything else: a condition or
// a dedupe entry present on one and missing from the other is two different module graphs under
// one directory, which is the failure both settings exist to prevent. Each call hands back its
// own arrays, so a project cannot edit another's list.
const resolve = () => ({
  // The condition every package here declares first in its own `exports`, pointing at
  // `src/`. Without it a `@mountaya/*` specifier resolves through the `import` condition to
  // `dist/`, and a suite that passes against bytes nobody rebuilt proves nothing. The root
  // config declares the same condition for `conformance.test.mjs`, for the same reason.
  conditions: ["@mountaya/source"],
  // One copy of each, for the reason every package config states: a suite resolving two
  // copies of zod reports `instanceof ZodError` false, and two of zustand gives the test its
  // own store while the code under test writes another. Neither fails with an error message.
  //
  // `react` and `react-dom` are here for the DOM project and cost the node one nothing. Two
  // Reacts throw about an invalid hook call at best and resolve a context to the other copy's
  // default at worst, which renders as a studio where every seam is absent and every dispatch
  // is a no-op, with nothing thrown. `@mountaya/elements-react` and `@mountaya/studio-react`
  // are the same rule applied to the packages that PRODUCE those contexts.
  dedupe: [
    "@mountaya/client",
    "@mountaya/elements",
    "@mountaya/elements-react",
    "@mountaya/studio",
    "@mountaya/studio-react",
    "react",
    "react-dom",
    "zod",
    "zustand",
  ],
});

/** The same conditions, for the SSR graph. See the note on `ssr` below. */
const sourceConditions = () => ["@mountaya/source"];

/**
 * The test hygiene each project states: the flags and the module every vitest config in the
 * repository loads, for the reasons `scripts/check/vitest-hygiene.mjs` gives. A spy, a stubbed
 * global or a stubbed variable lasts one test, output on `console.error` or `console.warn` that a
 * test did not declare fails it, and so does a request that would leave the machine. The scripted
 * origin in `client/server.ts` listens on 127.0.0.1, which the module does not count as the
 * network.
 *
 * `--no-experimental-webstorage` as in the package configs that set it: Node 25 and later define a
 * `localStorage` of their own, which vitest leaves in place of the document's, so under happy-dom
 * it reads as undefined and the worker prints an ExperimentalWarning. Switching Node's off hands
 * the composition project the Storage a browser has, and Node 22 and 24, where it is off already,
 * accept the flag as a no-op.
 *
 * A factory for the reason `resolve` is one. An inline project inherits nothing from the root
 * `test` block, so each project states these itself, and the two must not differ.
 */
const hygiene = () => ({
  execArgv: ["--no-experimental-webstorage"],
  restoreMocks: true,
  setupFiles: ["../../scripts/check/vitest-hygiene.mjs"],
  unstubEnvs: true,
  unstubGlobals: true,
});

export default defineConfig({
  resolve: resolve(),
  // Vitest resolves a test file's imports through the SSR pipeline, so the condition has to be
  // declared on both sides: `resolve` alone is the client graph and leaves a node suite reading
  // `dist/` exactly as before.
  ssr: {
    resolve: { conditions: sourceConditions() },
  },
  test: {
    globals: false,
    // Two projects rather than one environment, because the two halves want opposite defaults
    // and a single `happy-dom` would hand a document to every suite that must not want one.
    //
    // The node half is stores, projections and measurements: the suites that would silently
    // start passing for the wrong reason if a DOM appeared under them, since `typeof window`
    // is how several of the packages decide what runtime they are in. The DOM half is one
    // thing only: a composition no package can hold, mounted and read.
    projects: [
      {
        resolve: resolve(),
        ssr: { resolve: { conditions: sourceConditions() } },
        test: {
          environment: "node",
          exclude: ["**/node_modules/**", "composition/**"],
          include: ["**/*.test.ts"],
          name: "node",
          ...hygiene(),
        },
      },
      {
        resolve: resolve(),
        ssr: { resolve: { conditions: sourceConditions() } },
        test: {
          // happy-dom rather than jsdom, matching every React package here, so a difference
          // between this suite and a package's own is never the environment.
          environment: "happy-dom",
          // A document loads nothing by itself here, as in every React package's config: an
          // iframe's page, a stylesheet, a script and a popup each stay unfetched, and a load the
          // settings refuse fires `load` and no error the console guard would fail on.
          environmentOptions: {
            happyDOM: {
              settings: {
                disableJavaScriptFileLoading: true,
                enableCSSFileLoading: false,
                enableIframePageLoading: false,
                handleDisabledFileLoadingAsSuccess: true,
                navigation: { disableChildFrameNavigation: true, disableChildPageNavigation: true },
              },
            },
          },
          // Both extensions, so that every suite under `composition/` is this project's: the
          // node project excludes the directory whole, and `collection.test.ts` fails a suite
          // neither project collects.
          include: ["composition/**/*.test.ts", "composition/**/*.test.tsx"],
          name: "composition",
          ...hygiene(),
        },
      },
    ],
  },
});
