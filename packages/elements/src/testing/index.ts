/**
 * `@mountaya/elements/testing`: the fixtures a consumer's suite stands its own surfaces on.
 *
 * It holds the `MountayaMap` double (`createMountayaMapDouble`, over a raw map or a fake of one),
 * the map-client stub and spy (`createMapClientStub`, `createMapClientSpy`), and the activity
 * catalog builder (`activityCatalog`). The package's own suites stand on the same fixtures.
 *
 * **Opt-in, and off every other barrel.** A consumer who never writes a test against this package
 * never resolves any of it: the root does not reach it.
 *
 * **It names no test runner.** `createMapClientSpy` takes a `SpyFactory`, which `vi.fn` and
 * `jest.fn` both satisfy, so the entry is speakable from any runner and adds nothing to a
 * consumer's dependency graph.
 *
 * **It needs `maplibre-gl` installed.** The map double draws its markers on the renderer's own
 * class, and the entry loads it for every fixture it holds.
 *
 * These are fixtures for testing a surface, not a mocking framework and not a scripted
 * transport: `@mountaya/elements/collab` and `./agent` publish their own scripted transports
 * beside the sessions they drive, because a fake wire belongs with the protocol it imitates.
 */

export { type ActivityCatalogEntry, activityCatalog, emptyLocales } from "./catalogs.js";
export {
  createMapClientSpy,
  createMapClientStub,
  type MapFeatureHit,
  type SpyFactory,
} from "./mapClient.js";
export { createMountayaMapDouble, type MountayaMapDoubleOptions } from "./mountayaMap.js";
