import {
  defaultClientConditions,
  defaultServerConditions,
  defineConfig,
  type UserConfig,
} from "vite";

/**
 * The one Vite shape every browser harness is served with.
 *
 * One answer serves all of them, since every harness resolves the packages of this one
 * workspace, so a second copy would only be somewhere for them to drift apart.
 *
 * **`@mountaya/source` is why a harness proves anything.** It is the condition every package in
 * this repository declares first in its own `exports`, pointing at that package's TypeScript
 * rather than at `dist/`. Without it a harness resolves the last build and reports on bytes
 * nobody rebuilt. It is declared on both `resolve` and `ssr.resolve` because Vite runs the two
 * graphs separately.
 *
 * **It is APPENDED to Vite's defaults rather than stated alone**, and the difference is not
 * cosmetic. A bare `conditions: ["@mountaya/source"]` REPLACES the default list, so `browser`,
 * `module` and `development` stop being asked for, and a dependency that ships a browser entry
 * beside a node one then resolves the wrong half. It shows as one overlay fill layer missing
 * from a style MapLibre otherwise accepts, with no error raised and every other layer present.
 *
 * **Deduping is not tidiness.** `maplibre-gl` registers a worker per instance, so a map built
 * through one copy is deaf to an event fired through another, and `instanceof LngLatBounds`
 * across the boundary is simply false. The symptom has no error attached: the map is built, the
 * edit opens, and a synthetic click reaches nothing.
 */
const HARNESS_DEDUPE = [
  "@maplibre/maplibre-gl-directions",
  "@mountaya/client",
  "@mountaya/elements",
  "maplibre-gl",
  "mediabunny",
  "terra-draw",
  "terra-draw-maplibre-gl-adapter",
  "zod",
  "zustand",
] as const;

/**
 * The variable that turns a harness's live reload on, for a session a person drives by hand:
 * `MOUNTAYA_HARNESS_RELOAD=1 npx vp dev --config vite.edit.config.ts`.
 */
export const HARNESS_RELOAD_VARIABLE = "MOUNTAYA_HARNESS_RELOAD";

export const harnessConfig = (root: string, port: number): UserConfig =>
  defineConfig({
    // One dependency cache per harness, keyed by the directory it serves.
    //
    // Vite's default puts every server's optimized dependencies in the same `node_modules/.vite`,
    // and the harnesses do not share a dependency set: one pulls React, another terra-draw,
    // another neither. Booted together they re-optimize over each other's cache and each reload
    // announces itself to the browser, which lands as a page reloading out from under a spec that
    // had already asked it for its command surface. The symptom is one project's harness
    // reporting that it published nothing, and only when the whole suite runs.
    cacheDir: `node_modules/.vite-${root.split("/").pop() ?? "harness"}`,
    resolve: {
      conditions: [...defaultClientConditions, "@mountaya/source"],
      dedupe: [...HARNESS_DEDUPE],
    },
    // The harness page is the web root, so it loads at "/" with its sibling module entry
    // resolved relative to it.
    root,
    server: {
      // A page is told nothing when a file it was built from is saved. A harness serves the
      // packages' sources, so with the update channel on, a save anywhere under `packages` during
      // a run reloads every open page, and a spec that had already read its command surface then
      // drives a page that is starting again. The watcher stays: a module saved between two page
      // loads is served as it now reads, so a run never tests what a file used to hold.
      hmr: process.env[HARNESS_RELOAD_VARIABLE] === "1",
      // Fixed rather than ephemeral: Playwright's `webServer` waits on a URL, and a harness
      // that chose its own port would have nothing for the config to wait on.
      port,
      strictPort: true,
    },
    ssr: {
      resolve: {
        conditions: [...defaultServerConditions, "@mountaya/source"],
      },
    },
  });

/**
 * The Vite shape of a harness that serves the packages' builds, as an application serves the packages
 * it installed.
 *
 * It differs from the one above in what it resolves and in who reads it first. No
 * `@mountaya/source`, so a package is its `dist/`, and `npm run build` comes first: a harness
 * served over no build publishes nothing, and one served over an old build proves the old one. And
 * the packages are named to the dependency optimizer, which leaves a linked package alone on its
 * own account and pre-bundles an installed one.
 *
 * @param root The directory the harness's page is in.
 * @param port The port it is served on.
 * @param packages The packages the page imports.
 */
export const builtHarnessConfig = (
  root: string,
  port: number,
  packages: readonly string[],
): UserConfig => ({
  ...harnessConfig(root, port),
  optimizeDeps: {
    // The optimizer's cache is keyed by the lockfile and the configuration, and a build moves neither,
    // so a second run would be served the build before.
    force: true,
    include: [...packages],
  },
  resolve: { dedupe: [...HARNESS_DEDUPE] },
  ssr: {},
});
