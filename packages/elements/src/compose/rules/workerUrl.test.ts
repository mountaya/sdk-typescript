import { expect, test, vi } from "vite-plus/test";

import { MAPLIBRE_WORKER_VERSION } from "./maplibreWorkerVersion.gen.js";

/** The package, spelled apart from the paths below, which are no entry point of it. */
const PACKAGE = "@mountaya/elements";

/**
 * The module holds a module-scoped "already answered" flag, so every case below re-imports it
 * through `vi.resetModules()` rather than sharing one. A suite that did not would be asserting
 * on whichever test ran first.
 */
const load = async (maplibre: {
  getVersion: () => string;
  getWorkerUrl: () => string;
  setWorkerUrl: (url: string | null) => void;
}) => {
  vi.resetModules();
  vi.doMock("maplibre-gl", () => maplibre);

  return (await import("./workerUrl.js")).ensureMapLibreWorker;
};

/** The address rule alone, which reads no renderer. */
const loadAddressRule = async () => {
  vi.resetModules();
  vi.doMock("maplibre-gl", () => fakeMapLibre());

  return (await import("./workerUrl.js")).workerBesideBuild;
};

/** A MapLibre stand-in holding one worker URL, the way the real module does. */
const fakeMapLibre = (options: { url?: string; version?: string } = {}) => {
  let url = options.url ?? "";
  const setWorkerUrl = vi.fn((next: string | null) => {
    url = next ?? "";
  });

  return {
    getVersion: () => options.version ?? MAPLIBRE_WORKER_VERSION,
    getWorkerUrl: () => url,
    setWorkerUrl,
    written: () => url,
  };
};

test("points MapLibre at the worker this package publishes when nothing holds one", async () => {
  // The whole point of the module. Left alone, MapLibre derives a worker URL from its own module
  // location, which after bundling is the CONSUMER's chunk, so it asks for a file their build
  // never emitted and the map draws no tiles with nothing thrown. This is what makes that a
  // question a consumer never has to answer.
  //
  // What this asserts is the DECISION: that a URL is written at all. It does not assert the
  // resolved value, and must not be read as doing so: under Node the bare specifier resolves
  // against a `file:` base rather than through the package's `exports`, so the string here is
  // right by coincidence. What proves the real one is the examples' build, where the specifier
  // has to survive a bundler: `npm run build:examples` emits the worker as an asset and the
  // app chunk carries its hashed URL.
  const maplibre = fakeMapLibre();
  const ensure = await load(maplibre);

  ensure();

  expect(maplibre.setWorkerUrl).toHaveBeenCalledTimes(1);
  expect(maplibre.written()).toContain("maplibre-worker");
});

test("leaves a URL the consumer chose alone", async () => {
  // The escape hatch, and the CDN case in one. A consumer running their own copy at an exact
  // version calls `setWorkerUrl` themselves, and a package that overwrote it would take that
  // choice back at the moment the first map is constructed, silently, since both URLs load.
  const maplibre = fakeMapLibre({ url: "https://cdn.example.test/my-worker.mjs" });
  const ensure = await load(maplibre);

  ensure();

  expect(maplibre.setWorkerUrl).not.toHaveBeenCalled();
  expect(maplibre.written()).toBe("https://cdn.example.test/my-worker.mjs");
});

test("answers once, however many maps are built", async () => {
  // MapLibre keeps ONE worker URL for the document, so the second caller could only write what
  // the first wrote. Asserted because the guard is also what keeps the version warning below
  // from repeating per map on a page that mounts several.
  const maplibre = fakeMapLibre();
  const ensure = await load(maplibre);

  ensure();
  ensure();
  ensure();

  expect(maplibre.setWorkerUrl).toHaveBeenCalledTimes(1);
});

test("warns when the resolved maplibre-gl is not the one the worker was built from", async () => {
  // The cost of publishing the worker, made audible. The peer range admits any `^6` while the
  // worker is built against the pinned version, and the two talk over a protocol that is
  // MapLibre's private business, so a mismatch is worth saying out loud.
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const maplibre = fakeMapLibre({ version: "6.99.0" });
  const ensure = await load(maplibre);

  ensure();

  expect(warn).toHaveBeenCalledTimes(1);
  expect(warn.mock.calls[0]?.[0]).toContain("6.99.0");
  expect(warn.mock.calls[0]?.[0]).toContain(MAPLIBRE_WORKER_VERSION);
});

test("says nothing when the versions agree", async () => {
  // The control for the warning above: one that fired on every startup would be noise a
  // consumer learns to ignore, which is the same as not having it.
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const ensure = await load(fakeMapLibre());

  ensure();

  expect(warn).not.toHaveBeenCalled();
});

test("does not warn about a version when it declined to set anything", async () => {
  // A consumer who chose their own worker has already opted out of the version this package
  // bundled, so reporting a mismatch to them would be reporting a decision back at them.
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const ensure = await load(
    fakeMapLibre({ url: "https://cdn.example.test/w.mjs", version: "6.99.0" }),
  );

  ensure();

  expect(warn).not.toHaveBeenCalled();
});

test("says, in a browser, that no bundler rewrote the address it wrote", async () => {
  // Under Node the specifier joins onto this module's own `file:` address as it is written, which
  // is what a browser is handed by a build that leaves the expression alone: an address beside
  // the chunk that no server answers. The recognition is held to the specifier here, so the two
  // cannot drift apart.
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.stubGlobal("document", {});
  const maplibre = fakeMapLibre();
  const ensure = await load(maplibre);

  ensure();
  ensure();

  expect(warn).toHaveBeenCalledOnce();
  expect(warn).toHaveBeenCalledWith(expect.stringContaining(maplibre.written()));
});

test.each([
  [
    "Vite 8's development server, over an installed package",
    `http://localhost:5173/node_modules/${PACKAGE}/dist/`,
  ],
  [
    "Vite 8's development server, over a package pnpm stored",
    `http://localhost:5173/node_modules/.pnpm/@mountaya+elements@0.2.0_zod@4.6.7/node_modules/${PACKAGE}/dist/`,
  ],
  [
    "Vite 8's development server, over a package above the application",
    `http://localhost:5173/@fs/work/node_modules/${PACKAGE}/dist/`,
  ],
  [
    "Vite 8's development server, over a linked package",
    "http://localhost:5173/@fs/work/packages/elements/dist/",
  ],
  ["the published files, from a CDN", "https://cdn.example/npm/@mountaya/elements@0.2.0/dist/"],
])("names the worker beside the package's own build: %s", async (_label, directory) => {
  // Both leave the specifier joined onto a directory that holds the worker, and no server answers
  // that address. What proves the first in a browser is `tests/browser/specs/built-map`.
  const workerBesideBuild = await loadAddressRule();

  expect(workerBesideBuild(`${directory}@mountaya/elements/maplibre-worker.mjs`)).toBe(
    `${directory}maplibre-worker.mjs`,
  );
});

test.each([
  ["an emitted asset", "https://app.example/assets/maplibre-worker-B1x9.mjs"],
  [
    "the package's own file, as a development server resolves the specifier",
    `http://localhost:5173/node_modules/${PACKAGE}/dist/maplibre-worker.mjs`,
  ],
  [
    "the specifier beside a bundle of the consumer's own",
    "https://app.example/assets/@mountaya/elements/maplibre-worker.mjs",
  ],
  [
    "the specifier beside a bundle a CDN built of the package",
    "https://cdn.example/@mountaya/elements@0.2.0/es2022/@mountaya/elements/maplibre-worker.mjs",
  ],
  [
    "the specifier beside a build that is another package's",
    "https://app.example/node_modules/@acme/map-elements/dist/@mountaya/elements/maplibre-worker.mjs",
  ],
])(
  "answers the address it is given where no file of the build names it: %s",
  async (_label, href) => {
    // An address with no worker of ours beside it stays as it is, so the development warning still
    // recognises it and names it.
    const workerBesideBuild = await loadAddressRule();

    expect(workerBesideBuild(href)).toBe(href);
  },
);

test("says nothing about the address where no browser is", async () => {
  // A worker is a browser's concern, and a server render or a test under Node starts none.
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const ensure = await load(fakeMapLibre());

  ensure();

  expect(warn).not.toHaveBeenCalled();
});
