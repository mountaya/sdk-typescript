import { beforeEach, expect, test, vi } from "vite-plus/test";

import { fakeStudioClient } from "../../../test/clientTestHelpers.js";
import { createUiStore } from "../../chrome/stores/uiStore.js";
import type { StudioCache } from "../../data/rules/cache.js";
import { restStudioPersistence } from "../../data/rules/persistence.js";
import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";
import { fakeStudioCache, fakeViewer } from "../../testing/studio.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import { attachItineraryToCollections, attachZoneToCollections } from "./collectionAttach.js";

// The attach helpers call the REST adapter directly, so those modules are stubbed: a test
// asserts the per-collection write AND the cache eviction without a network call. Each spy
// resolves so the best-effort loop counts a success; a test that needs a failure makes the spy
// reject per-id.
const restSpies = vi.hoisted(() => ({
  addItineraryToCollection: vi.fn(
    async (
      _config: { baseUrl: string },
      _collectionId: string,
      _itineraryIds: string[],
    ): Promise<void> => undefined,
  ),
  addZoneToCollection: vi.fn(
    async (
      _config: { baseUrl: string },
      _collectionId: string,
      _zoneIds: string[],
    ): Promise<void> => undefined,
  ),
  // The record as the API holds it once the attach moved its version.
  readCollection: vi.fn(async (_client: unknown, collectionId: string) => ({
    etag: '"after"',
    id: collectionId,
  })),
}));

vi.mock("./restCollections.js", async () => {
  const actual = await vi.importActual<typeof import("./collections.js")>("./restCollections.js");

  return {
    ...actual,
    addItineraryToCollection: restSpies.addItineraryToCollection,
    readCollection: restSpies.readCollection,
  };
});

vi.mock("../../zones/handlers/restZones.js", async () => {
  const actual = await vi.importActual<typeof import("../../zones/handlers/zones.js")>(
    "../../zones/handlers/restZones.js",
  );

  return { ...actual, addZoneToCollection: restSpies.addZoneToCollection };
});

/**
 * makeCtx wires a ctx with the persistence seam and, by default, a signed-in user, so a
 * test can prove the eviction set is the same either way. Passing userId null models the
 * signed-out edge.
 */
const makeCtx = (cache: StudioCache, userId: string | null = "user-1"): StudioToolContext => {
  const viewer = fakeViewer();
  if (userId) {
    viewer.setUserId(userId);
  }

  return {
    api: {
      cache,
      client: fakeStudioClient(),
      persistence: restStudioPersistence(fakeStudioClient()),
    },
    capabilities: new Set(["authenticated", "editor"]),
    map: null,
    saveFile: inertStudioSaveFile,
    ui: createUiStore(),
    viewer,
  };
};

beforeEach(() => {
  restSpies.addItineraryToCollection.mockClear();
  restSpies.addZoneToCollection.mockClear();
  restSpies.addItineraryToCollection.mockResolvedValue(undefined);
  restSpies.addZoneToCollection.mockResolvedValue(undefined);
});

test("attachItineraryToCollections is a no-op with no api seam and returns an empty failed list", async () => {
  const ctx: StudioToolContext = {
    capabilities: new Set(["authenticated"]),
    map: null,
    saveFile: inertStudioSaveFile,
    ui: createUiStore(),
    viewer: fakeViewer(),
  };

  const failed = await attachItineraryToCollections(ctx, "itin-1", ["col-1"]);

  expect(failed).toEqual([]);
  expect(restSpies.addItineraryToCollection).not.toHaveBeenCalled();
});

test("attachItineraryToCollections is a no-op for an empty collection list and evicts nothing", async () => {
  const cache = fakeStudioCache();
  const ctx = makeCtx(cache);

  const failed = await attachItineraryToCollections(ctx, "itin-1", []);

  expect(failed).toEqual([]);
  expect(restSpies.addItineraryToCollection).not.toHaveBeenCalled();
  expect(cache.invalidated).toEqual([]);
});

test("attachItineraryToCollections attaches each collection and evicts the listings and each collection's record, contents and specification", async () => {
  const cache = fakeStudioCache();
  const ctx = makeCtx(cache);

  const failed = await attachItineraryToCollections(ctx, "itin-1", ["col-1", "col-2"]);

  expect(failed).toEqual([]);
  // Each chosen collection gets a single-itinerary batch.
  expect(restSpies.addItineraryToCollection).toHaveBeenCalledTimes(2);
  expect(restSpies.addItineraryToCollection).toHaveBeenCalledWith(fakeStudioClient(), "col-1", [
    "itin-1",
  ]);
  expect(restSpies.addItineraryToCollection).toHaveBeenCalledWith(fakeStudioClient(), "col-2", [
    "itin-1",
  ]);
  // On a successful attach every collection listing (each serves the collections' counts, and
  // the picker of where the itinerary is filed is one of them), every itinerary listing (a
  // listing filtered by `in_collection` moves with it), and every accepting collection's
  // record, contents and tile specification are evicted once after the loop, and nothing else.
  // A specification is the collection's render-layer set, so the itinerary entering the folder
  // changes what the embed and share surfaces draw.
  expect(cache.invalidated).toEqual([
    { kind: "collections" },
    { kind: "itineraries" },
    { id: "col-1", kind: "collection" },
    { id: "col-1", kind: "collectionItineraries" },
    { id: "col-1", kind: "collectionSpecification" },
    { id: "col-2", kind: "collection" },
    { id: "col-2", kind: "collectionItineraries" },
    { id: "col-2", kind: "collectionSpecification" },
  ]);
});

test("attachItineraryToCollections collects a failed id and still attaches the rest", async () => {
  const cache = fakeStudioCache();
  const ctx = makeCtx(cache);
  // The middle collection rejects; the others must still land and the failure
  // rides back rather than aborting the loop.
  restSpies.addItineraryToCollection.mockImplementation(async (_config, collectionId: string) => {
    if (collectionId === "col-2") {
      throw new Error("forbidden");
    }
  });

  const failed = await attachItineraryToCollections(ctx, "itin-1", ["col-1", "col-2", "col-3"]);

  expect(failed).toEqual(["col-2"]);
  expect(restSpies.addItineraryToCollection).toHaveBeenCalledTimes(3);
  // At least one attach succeeded, so the caches are still invalidated, and only the two
  // collections that ACCEPTED get their own entries evicted; the refused one changed nothing.
  expect(cache.invalidated).toEqual([
    { kind: "collections" },
    { kind: "itineraries" },
    { id: "col-1", kind: "collection" },
    { id: "col-1", kind: "collectionItineraries" },
    { id: "col-1", kind: "collectionSpecification" },
    { id: "col-3", kind: "collection" },
    { id: "col-3", kind: "collectionItineraries" },
    { id: "col-3", kind: "collectionSpecification" },
  ]);
});

test("attachItineraryToCollections skips every eviction when no attach succeeds", async () => {
  const cache = fakeStudioCache();
  const ctx = makeCtx(cache);
  restSpies.addItineraryToCollection.mockRejectedValue(new Error("forbidden"));

  const failed = await attachItineraryToCollections(ctx, "itin-1", ["col-1", "col-2"]);

  // Both ids failed, so nothing attached and the invalidation block is skipped.
  expect(failed).toEqual(["col-1", "col-2"]);
  expect(cache.invalidated).toEqual([]);
});

test("attachItineraryToCollections evicts the same keys when signed out", async () => {
  const cache = fakeStudioCache();
  const ctx = makeCtx(cache, null);

  await attachItineraryToCollections(ctx, "itin-1", ["col-1"]);

  // The eviction set reads no identity: no resource here is user-scoped, so a signed-out edge
  // evicts exactly what a signed-in one does.
  expect(cache.invalidated).toEqual([
    { kind: "collections" },
    { kind: "itineraries" },
    { id: "col-1", kind: "collection" },
    { id: "col-1", kind: "collectionItineraries" },
    { id: "col-1", kind: "collectionSpecification" },
  ]);
});

test("attachZoneToCollections attaches each collection and evicts the collection listings plus each accepting collection's entries", async () => {
  const cache = fakeStudioCache();
  const ctx = makeCtx(cache);

  const failed = await attachZoneToCollections(ctx, "zone-1", ["col-1", "col-2"]);

  expect(failed).toEqual([]);
  expect(restSpies.addZoneToCollection).toHaveBeenCalledTimes(2);
  expect(restSpies.addZoneToCollection).toHaveBeenCalledWith(fakeStudioClient(), "col-1", [
    "zone-1",
  ]);
  // Every collection listing, the picker of where the zone is filed among them, plus each
  // accepting collection's record, zones and render-layer set: a zone entering a folder
  // changes its counts and what that folder's tiles draw. No itinerary listing moves.
  expect(cache.invalidated).toEqual([
    { kind: "collections" },
    { id: "col-1", kind: "collection" },
    { id: "col-1", kind: "collectionZones" },
    { id: "col-1", kind: "collectionSpecification" },
    { id: "col-2", kind: "collection" },
    { id: "col-2", kind: "collectionZones" },
    { id: "col-2", kind: "collectionSpecification" },
  ]);
  expect(cache.invalidated).not.toContainEqual({ kind: "itineraries" });
});

test("attachZoneToCollections collects a failed id and still attaches the rest", async () => {
  const cache = fakeStudioCache();
  const ctx = makeCtx(cache);
  restSpies.addZoneToCollection.mockImplementation(async (_config, collectionId: string) => {
    if (collectionId === "col-1") {
      throw new Error("forbidden");
    }
  });

  const failed = await attachZoneToCollections(ctx, "zone-1", ["col-1", "col-2"]);

  expect(failed).toEqual(["col-1"]);
  expect(restSpies.addZoneToCollection).toHaveBeenCalledTimes(2);
});

test("attachZoneToCollections is a no-op with no api seam", async () => {
  const ctx: StudioToolContext = {
    capabilities: new Set(["authenticated"]),
    map: null,
    saveFile: inertStudioSaveFile,
    ui: createUiStore(),
    viewer: fakeViewer(),
  };

  const failed = await attachZoneToCollections(ctx, "zone-1", ["col-1"]);

  expect(failed).toEqual([]);
  expect(restSpies.addZoneToCollection).not.toHaveBeenCalled();
});

/** A cache whose invalidation rejects, as one that refetches and fails does. */
const failingCache = (): StudioCache => {
  const cache = fakeStudioCache();
  cache.invalidate = async () => {
    throw new Error("the listing could not be read again");
  };

  return cache;
};

test("attachItineraryToCollections answers which attaches failed when the cache fails to mark the membership stale", async () => {
  restSpies.addItineraryToCollection.mockImplementation(async (_config, collectionId) => {
    if (collectionId === "col-2") {
      throw new Error("forbidden");
    }
  });

  // The attaches have landed by the time the cache is told. Thrown from here, the cache's fault
  // would fail the create the attach follows, over an itinerary that exists.
  await expect(
    attachItineraryToCollections(makeCtx(failingCache()), "itin-1", ["col-1", "col-2"]),
  ).resolves.toEqual(["col-2"]);
});

test("attachZoneToCollections answers which attaches failed when the cache fails to mark the membership stale", async () => {
  await expect(
    attachZoneToCollections(makeCtx(failingCache()), "zone-1", ["col-1"]),
  ).resolves.toEqual([]);
});

test("an attach reads again the record the studio holds of each collection it landed in, and no other", async () => {
  // An attach moves each accepting collection's version, which a later update of it is made
  // conditional on.
  const cache = fakeStudioCache();
  cache.seed({ id: "col-a", kind: "collection" }, { etag: '"before"', id: "col-a" });
  cache.seed({ id: "col-c", kind: "collection" }, { etag: '"before"', id: "col-c" });
  restSpies.addItineraryToCollection.mockImplementation(async (_config, collectionId) => {
    if (collectionId === "col-c") {
      throw new Error("collection 403");
    }
  });

  const failed = await attachItineraryToCollections(makeCtx(cache), "itin-1", [
    "col-a",
    "col-b",
    "col-c",
  ]);

  expect(failed).toEqual(["col-c"]);
  // col-a was held and landed; col-b landed but was not held; col-c was held and refused.
  expect(restSpies.readCollection.mock.calls.map((call) => call[1])).toEqual(["col-a"]);
  expect(cache.get({ id: "col-a", kind: "collection" })?.etag).toBe('"after"');
  expect(cache.get({ id: "col-c", kind: "collection" })?.etag).toBe('"before"');
});
