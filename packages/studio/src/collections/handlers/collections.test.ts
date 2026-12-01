import { beforeEach, expect, test, vi } from "vite-plus/test";

import {
  MountayaConflictError,
  MountayaForbiddenError,
  MountayaPreconditionFailedError,
  type ResourceRef,
} from "@mountaya/client";

import { fakeStudioClient } from "../../../test/clientTestHelpers.js";
import { hostWriteScope, LAPSED_ORGANIZATION_ID } from "../../../test/editorTestHelpers.js";
import { createUiStore } from "../../chrome/stores/uiStore.js";
import type { StudioCache } from "../../data/rules/cache.js";
import { restStudioPersistence } from "../../data/rules/persistence.js";
import { failedCollectionIdsOf } from "../../data/rules/toolResultData.js";
import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";
import { fakeStudioCache, fakeViewer, studioToolBus } from "../../testing/studio.js";
import type { StudioCapability } from "../../viewer/rules/capabilities.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";

// The collection tools bind the REST adapter at module load, so that module is stubbed: a test
// asserts the persisted write AND the cache eviction without a network call. createCollection
// echoes the new collection so the create-then-add flow has an id to add into.
const restSpies = vi.hoisted(() => ({
  addItineraryToCollection: vi.fn(async () => undefined),
  createCollection: vi.fn(
    async (): Promise<{ id: string; organization_id: string | null } | null> => ({
      id: "col-new",
      organization_id: "org-1",
    }),
  ),
  deleteCollection: vi.fn(async () => undefined),
  // The record as the API holds it after the write, at the version the write left.
  readCollection: vi.fn(async () => ({ etag: '"d8"', id: "col-1", name: "Alpine" })),
  removeItineraryFromCollection: vi.fn(async () => undefined),
  setItineraryPositionInCollection: vi.fn(async () => undefined),
  updateCollection: vi.fn(
    async (_client: unknown, _collectionId: string, _params: unknown, _ifMatch?: string) => ({
      id: "col-1",
      organization_id: "org-1",
    }),
  ),
}));

vi.mock("./restCollections.js", async () => {
  const actual =
    await vi.importActual<typeof import("./restCollections.js")>("./restCollections.js");

  return {
    ...actual,
    addItineraryToCollection: restSpies.addItineraryToCollection,
    createCollection: restSpies.createCollection,
    deleteCollection: restSpies.deleteCollection,
    readCollection: restSpies.readCollection,
    removeItineraryFromCollection: restSpies.removeItineraryFromCollection,
    setItineraryPositionInCollection: restSpies.setItineraryPositionInCollection,
    updateCollection: restSpies.updateCollection,
  };
});

/**
 * makeApiCtx is a ctx wired with the persistence seam and a signed-in user, so
 * the collection tools run their write-then-invalidate path. The config's baseUrl is unused because
 * the REST fns are stubbed.
 *
 * Every eviction assertion below reads the recorder's EXACT ordered list rather than a
 * handful of containment checks: an extra eviction nobody looked for would otherwise pass
 * silently, which is how a re-widened invalidation gets in.
 */
const makeApiCtx = (capabilities: StudioCapability[], cache: StudioCache): StudioToolContext => {
  const viewer = fakeViewer();
  viewer.setUserId("user-1");

  return {
    api: {
      cache,
      client: fakeStudioClient(),
      persistence: restStudioPersistence(fakeStudioClient()),
    },
    capabilities: new Set(capabilities),
    map: null,
    saveFile: inertStudioSaveFile,
    ui: createUiStore(),
    viewer,
  };
};

beforeEach(() => {
  restSpies.addItineraryToCollection.mockClear();
  restSpies.removeItineraryFromCollection.mockClear();
  restSpies.setItineraryPositionInCollection.mockClear();
  restSpies.createCollection.mockClear();
  restSpies.updateCollection.mockClear();
  restSpies.deleteCollection.mockClear();
});

test("studio.collection.manage.open and .close move the entity-typed collections target through the store", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated"], fakeStudioCache());

  const opened = await bus.dispatch(ctx, "studio.collection.manage.open", {
    entity: "itinerary",
    entityId: "itin-1",
  });
  expect(opened.ok).toBe(true);
  expect(ctx.ui.getState().collectionsTarget).toEqual({ entity: "itinerary", entityId: "itin-1" });

  const closed = await bus.dispatch(ctx, "studio.collection.manage.close", {});
  expect(closed.ok).toBe(true);
  expect(ctx.ui.getState().collectionsTarget).toBeNull();
});

test("studio.collection.manage.open accepts a zone target so the shared modal serves both families", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated"], fakeStudioCache());

  const opened = await bus.dispatch(ctx, "studio.collection.manage.open", {
    entity: "zone",
    entityId: "zone-1",
  });
  expect(opened.ok).toBe(true);
  expect(ctx.ui.getState().collectionsTarget).toEqual({ entity: "zone", entityId: "zone-1" });
});

test("studio.collection.addItinerary adds the itinerary and evicts the listings and the collection's record, contents and specification", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = makeApiCtx(["authenticated", "editor"], cache);

  const result = await bus.dispatch(ctx, "studio.collection.addItinerary", {
    collectionId: "col-1",
    itineraryId: "itin-1",
  });
  expect(result.ok).toBe(true);

  // The add sends a single-itinerary batch, then evicts exactly what a membership change
  // reshapes: every collection listing (each serves the collection's counts, and the picker of
  // where the itinerary is filed is one of them), the collection's own record and contents,
  // every itinerary listing (one filtered by `in_collection` moves with it), and the
  // collection's render-layer set, which the new content changes.
  expect(restSpies.addItineraryToCollection).toHaveBeenCalledWith(fakeStudioClient(), "col-1", [
    "itin-1",
  ]);
  expect(cache.invalidated).toEqual([
    { kind: "collections" },
    { id: "col-1", kind: "collection" },
    { id: "col-1", kind: "collectionItineraries" },
    { kind: "itineraries" },
    { id: "col-1", kind: "collectionSpecification" },
  ]);
});

test("studio.collection.removeItinerary removes the itinerary by its own id and evicts the same caches", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = makeApiCtx(["authenticated", "editor"], cache);

  const result = await bus.dispatch(ctx, "studio.collection.removeItinerary", {
    collectionId: "col-1",
    itineraryId: "itin-1",
  });
  expect(result.ok).toBe(true);

  // A removal names one itinerary: the path is the itinerary's own, with no body.
  expect(restSpies.removeItineraryFromCollection).toHaveBeenCalledWith(
    fakeStudioClient(),
    "col-1",
    "itin-1",
  );
  expect(cache.invalidated).toEqual([
    { kind: "collections" },
    { id: "col-1", kind: "collection" },
    { id: "col-1", kind: "collectionItineraries" },
    { kind: "itineraries" },
    { id: "col-1", kind: "collectionSpecification" },
  ]);
});

test("studio.collection.addItinerary is gated without the editor capability", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated"], fakeStudioCache());

  const result = await bus.dispatch(ctx, "studio.collection.addItinerary", {
    collectionId: "col-1",
    itineraryId: "itin-1",
  });

  expect(result.ok).toBe(false);
  expect(restSpies.addItineraryToCollection).not.toHaveBeenCalled();
});

test("studio.collection.reorderItinerary moves the itinerary and invalidates only the collection's contents", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = makeApiCtx(["authenticated", "editor"], cache);

  const result = await bus.dispatch(ctx, "studio.collection.reorderItinerary", {
    collectionId: "col-1",
    itineraryId: "itin-1",
    position: 2,
  });
  expect(result.ok).toBe(true);

  // The reorder PATCHes the new position, then marks stale the collection's contents and its
  // record, whose version the reorder moved: a reorder leaves the membership and every listing
  // intact.
  expect(restSpies.setItineraryPositionInCollection).toHaveBeenCalledWith(
    fakeStudioClient(),
    "col-1",
    "itin-1",
    2,
  );
  expect(cache.invalidated).toEqual([
    { id: "col-1", kind: "collectionItineraries" },
    { id: "col-1", kind: "collection" },
  ]);
  // The studio held no record of the collection, so nothing is read again.
  expect(restSpies.readCollection).not.toHaveBeenCalled();
});

test("studio.collection.reorderItinerary reads a held record again, so the next update names the version the reorder left", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  cache.seed({ id: "col-1", kind: "collection" }, { etag: '"d7"', id: "col-1", name: "Alps" });
  const ctx = makeApiCtx(["authenticated", "editor"], cache);

  await bus.dispatch(ctx, "studio.collection.reorderItinerary", {
    collectionId: "col-1",
    itineraryId: "itin-1",
    position: 2,
  });
  await bus.dispatch(ctx, "studio.collection.update", { collectionId: "col-1", name: "Alpine" });

  expect(restSpies.readCollection).toHaveBeenCalledWith(ctx.api?.client, "col-1");
  expect(restSpies.updateCollection).toHaveBeenCalledWith(
    ctx.api?.client,
    "col-1",
    { description: undefined, is_private: undefined, name: "Alpine" },
    '"d8"',
  );
});

test("studio.collection.reorderItinerary rejects a negative position before any write", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());

  const result = await bus.dispatch(ctx, "studio.collection.reorderItinerary", {
    collectionId: "col-1",
    itineraryId: "itin-1",
    position: -1,
  });

  expect(result).toMatchObject({ ok: false });
  expect(restSpies.setItineraryPositionInCollection).not.toHaveBeenCalled();
});

test("studio.collection.reorderItinerary is gated without the editor capability", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated"], fakeStudioCache());

  const result = await bus.dispatch(ctx, "studio.collection.reorderItinerary", {
    collectionId: "col-1",
    itineraryId: "itin-1",
    position: 0,
  });

  expect(result.ok).toBe(false);
  expect(restSpies.setItineraryPositionInCollection).not.toHaveBeenCalled();
});

test("studio.collection.create creates the collection, adds the itinerary, and invalidates every affected cache", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = makeApiCtx(["authenticated", "editor"], cache);

  const result = await bus.dispatch(ctx, "studio.collection.create", {
    description: "  weekend rides  ",
    isPrivate: true,
    itineraryId: "itin-1",
    name: "  Weekend  ",
  });
  expect(result.ok).toBe(true);

  // The create trims the name/description, forwards the scope it was given (here
  // none, meaning the caller's personal scope), then drops the itinerary into the
  // echoed new collection.
  expect(restSpies.createCollection).toHaveBeenCalledWith(fakeStudioClient(), {
    description: "weekend rides",
    is_private: true,
    name: "Weekend",
  });
  expect(restSpies.addItineraryToCollection).toHaveBeenCalledWith(fakeStudioClient(), "col-new", [
    "itin-1",
  ]);
  // The listing eviction runs first, then the membership set for the itinerary that went in
  // with it, keyed on the collection the create just echoed, which is where its render layers
  // now live.
  expect(cache.invalidated).toEqual([
    { kind: "collections" },
    { kind: "itineraries" },
    { kind: "collections" },
    { id: "col-new", kind: "collection" },
    { id: "col-new", kind: "collectionItineraries" },
    { kind: "itineraries" },
    { id: "col-new", kind: "collectionSpecification" },
  ]);
});

test("studio.collection.create refuses an organization whose agreement does not include Map Studio, and sends nothing", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx: StudioToolContext = {
    ...makeApiCtx(["authenticated", "editor"], cache),
    scope: hostWriteScope,
  };
  const before = ctx.ui.getState();

  const result = await bus.dispatch(ctx, "studio.collection.create", {
    isPrivate: true,
    itineraryId: "itin-1",
    name: "Weekend",
    organizationId: LAPSED_ORGANIZATION_ID,
  });

  expect(result).toMatchObject({ code: "upgrade-required", ok: false });
  expect(restSpies.createCollection).not.toHaveBeenCalled();
  expect(restSpies.addItineraryToCollection).not.toHaveBeenCalled();
  expect(cache.invalidated).toEqual([]);
  expect(ctx.ui.getState()).toBe(before);
});

test("studio.collection.create in the personal space is not refused by a scope that keeps collections there", async () => {
  const bus = studioToolBus();
  const ctx: StudioToolContext = {
    ...makeApiCtx(["authenticated", "editor"], fakeStudioCache()),
    scope: hostWriteScope,
  };

  const result = await bus.dispatch(ctx, "studio.collection.create", {
    isPrivate: true,
    name: "Weekend",
  });

  expect(result.ok).toBe(true);
  expect(restSpies.createCollection).toHaveBeenCalled();
});

test("studio.collection.create evicts every collection listing even with no itinerary to add", async () => {
  // An empty collection (the standalone new-collection modal, and the zone path, which adds
  // its zone in a second call) is only visible once the collection listings are evicted.
  // Without this the collection is created server-side and simply does not appear until a
  // reload.
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = makeApiCtx(["authenticated", "editor"], cache);

  const result = await bus.dispatch(ctx, "studio.collection.create", {
    description: "",
    isPrivate: true,
    name: "Empty folder",
    organizationId: "org-1",
  });
  expect(result.ok).toBe(true);

  expect(restSpies.addItineraryToCollection).not.toHaveBeenCalled();
  // Every collection listing, by its family: a listing covers the key's organization whatever
  // it was filtered by, so each may hold the new collection. Every itinerary listing goes with
  // it, since one filtered by `in_collection` reads the collections that exist.
  expect(cache.invalidated).toEqual([{ kind: "collections" }, { kind: "itineraries" }]);
});

test("studio.collection.create evicts the same listings for a PERSONAL collection", async () => {
  // A personal collection is owned by no organization, and its echo says so with a null. The
  // listings are named by their family, so where the collection lives changes nothing here.
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = makeApiCtx(["authenticated", "editor"], cache);
  restSpies.createCollection.mockResolvedValueOnce({ id: "col-mine", organization_id: null });

  const result = await bus.dispatch(ctx, "studio.collection.create", {
    isPrivate: true,
    name: "My tours",
  });

  expect(result.ok).toBe(true);
  expect(cache.invalidated).toEqual([{ kind: "collections" }, { kind: "itineraries" }]);
});

test("studio.collection.create names no organization in its eviction, whatever the echo names", async () => {
  // A create with no organization_id lands in the caller's personal scope, which the backend
  // resolves to the root organization and echoes back. No listing is narrowed by organization:
  // each covers the key's organization, so the families are what a create makes stale.
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = makeApiCtx(["authenticated", "editor"], cache);
  restSpies.createCollection.mockResolvedValueOnce({
    id: "col-new",
    organization_id: "org-root",
  });

  await bus.dispatch(ctx, "studio.collection.create", {
    description: "",
    isPrivate: true,
    name: "Personal folder",
  });

  expect(cache.invalidated).toEqual([{ kind: "collections" }, { kind: "itineraries" }]);
});

test("studio.collection.create files the collection in the organization it was given", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());

  await bus.dispatch(ctx, "studio.collection.create", {
    description: "",
    isPrivate: true,
    name: "Alpine",
    organizationId: "org-1",
  });

  // Without this every collection lands in the caller's personal scope: the backend defaults an
  // absent organization_id to the auth org, which for the web app is always the root (personal)
  // organization. The empty description is left out, which is how a create says the collection
  // has none.
  expect(restSpies.createCollection).toHaveBeenCalledWith(fakeStudioClient(), {
    is_private: true,
    name: "Alpine",
    organization_id: "org-1",
  });
});

test("studio.collection.create surfaces a duplicate-name 409 as a conflict code", async () => {
  // A duplicate name makes the backend reject the create with a 409, which the
  // REST layer raises as a MountayaConflictError. The bus boundary converts that
  // throw into a structured failure carrying the `conflict` code, so the
  // manage-collections modal can pin the error on the name field instead of
  // facing an unhandled rejection.
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  restSpies.createCollection.mockRejectedValueOnce(
    new MountayaConflictError("postCollection: 409", 409, [
      { message: "a collection with this name already exists" },
    ]),
  );

  const result = await bus.dispatch(ctx, "studio.collection.create", {
    description: "",
    isPrivate: true,
    name: "Weekend",
  });

  expect(result.ok).toBe(false);
  expect(result.ok ? null : result.code).toBe("conflict");
  // The itinerary add never runs once the create fails.
  expect(restSpies.addItineraryToCollection).not.toHaveBeenCalled();
});

test("studio.collection.create without an itinerary id creates only the collection", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = makeApiCtx(["authenticated", "editor"], cache);

  const result = await bus.dispatch(ctx, "studio.collection.create", {
    description: "",
    isPrivate: false,
    name: "Standalone",
  });
  expect(result.ok).toBe(true);

  // No itinerary id means nothing is added and the membership picker stays intact;
  // only the listings are refreshed so the new entry appears.
  expect(restSpies.addItineraryToCollection).not.toHaveBeenCalled();
  expect(cache.invalidated).toEqual([{ kind: "collections" }, { kind: "itineraries" }]);
});

test("studio.collection.create rejects an out-of-range name before any write", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());

  const result = await bus.dispatch(ctx, "studio.collection.create", {
    description: "",
    isPrivate: true,
    name: " a ", // trims to one character, below the 2-char floor
  });

  expect(result.ok).toBe(false);
  expect(restSpies.createCollection).not.toHaveBeenCalled();
});

test("studio.collection.openForEdit points the active collection at the given id", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated"], fakeStudioCache());

  const result = await bus.dispatch(ctx, "studio.collection.openForEdit", {
    collectionId: "col-42",
  });

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().activeCollectionId).toBe("col-42");
});

test("studio.collection.openForEdit rejects a missing id at the boundary", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated"], fakeStudioCache());

  const result = await bus.dispatch(ctx, "studio.collection.openForEdit", {});

  expect(result).toMatchObject({ ok: false });
});

test("studio.collection.update persists the metadata and evicts the listings and the collection's own entry", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = makeApiCtx(["authenticated", "editor"], cache);

  const result = await bus.dispatch(ctx, "studio.collection.update", {
    collectionId: "col-1",
    description: "Updated",
    isPrivate: false,
    name: "Renamed",
  });

  expect(result.ok).toBe(true);
  // Nothing of the collection is held, so the update names no version and is unconditional.
  expect(restSpies.updateCollection).toHaveBeenCalledWith(
    ctx.api?.client,
    "col-1",
    { description: "Updated", is_private: false, name: "Renamed" },
    undefined,
  );
  // Every collection listing serves the renamed record, and every itinerary listing goes with
  // it. The by-id entry is evicted alongside them because no listing eviction reaches it: each
  // resource keys on its OWN operation, so the detail entry is a sibling of the listing
  // entries rather than a child and a prefix match never touches it. Without the explicit
  // eviction a surface holding only an id would keep rendering the replaced name.
  expect(cache.invalidated).toEqual([
    { kind: "collections" },
    { kind: "itineraries" },
    { id: "col-1", kind: "collection" },
  ]);
});

test("studio.collection.update is conditional on the etag of the collection the studio holds", async () => {
  // A modal submits the whole form, so an update made over a version somebody has since
  // changed would overwrite their change: it names the version it was read under.
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  cache.seed({ id: "col-1", kind: "collection" }, { etag: '"d7"', id: "col-1", name: "Alps" });
  const ctx = makeApiCtx(["authenticated", "editor"], cache);

  const result = await bus.dispatch(ctx, "studio.collection.update", {
    collectionId: "col-1",
    name: "Alpine",
  });

  expect(result.ok).toBe(true);
  expect(restSpies.updateCollection).toHaveBeenCalledWith(
    ctx.api?.client,
    "col-1",
    { description: undefined, is_private: undefined, name: "Alpine" },
    '"d7"',
  );
  // The update moved the version, and the echo names none: the held record is read again.
  expect(cache.get({ id: "col-1", kind: "collection" })?.etag).toBe('"d8"');
});

test("a second rename is conditional on the version the first left, not the one first read", async () => {
  // The entry nothing observes is the one that went stale: a rename that only marked it would
  // send "d7" again and be refused for a change nobody else made.
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  cache.seed({ id: "col-1", kind: "collection" }, { etag: '"d7"', id: "col-1", name: "Alps" });
  const ctx = makeApiCtx(["authenticated", "editor"], cache);

  await bus.dispatch(ctx, "studio.collection.update", { collectionId: "col-1", name: "Alpine" });
  restSpies.readCollection.mockResolvedValueOnce({ etag: '"d9"', id: "col-1", name: "Alpes" });
  const second = await bus.dispatch(ctx, "studio.collection.update", {
    collectionId: "col-1",
    name: "Alpes",
  });

  expect(second.ok).toBe(true);
  expect(restSpies.updateCollection.mock.calls.map((call) => call[3])).toEqual(['"d7"', '"d8"']);
  expect(cache.get({ id: "col-1", kind: "collection" })?.etag).toBe('"d9"');
});

test("an update of a collection the studio holds no record of reads nothing and stays unconditional", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = makeApiCtx(["authenticated", "editor"], cache);

  const result = await bus.dispatch(ctx, "studio.collection.update", {
    collectionId: "col-1",
    name: "Alpine",
  });

  expect(result.ok).toBe(true);
  expect(restSpies.updateCollection.mock.calls[0]?.[3]).toBeUndefined();
  expect(restSpies.readCollection).not.toHaveBeenCalled();
});

test("an update whose record cannot be read again still answers its saved write", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  cache.seed({ id: "col-1", kind: "collection" }, { etag: '"d7"', id: "col-1", name: "Alps" });
  const ctx = makeApiCtx(["authenticated", "editor"], cache);
  restSpies.readCollection.mockRejectedValueOnce(new Error("network down"));

  const result = await bus.dispatch(ctx, "studio.collection.update", {
    collectionId: "col-1",
    name: "Alpine",
  });

  // The rename landed. The entry stays as the invalidation marked it, and a later update meets
  // the 412 and reads it then.
  expect(result.ok).toBe(true);
  expect(cache.get({ id: "col-1", kind: "collection" })?.etag).toBe('"d7"');
});

test("studio.collection.addItinerary reads a held record again, as a membership change moves the version", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  cache.seed({ id: "col-1", kind: "collection" }, { etag: '"d7"', id: "col-1", name: "Alps" });
  const ctx = makeApiCtx(["authenticated", "editor"], cache);

  await bus.dispatch(ctx, "studio.collection.addItinerary", {
    collectionId: "col-1",
    itineraryId: "itin-1",
  });

  expect(restSpies.readCollection).toHaveBeenCalledWith(ctx.api?.client, "col-1");
  expect(cache.get({ id: "col-1", kind: "collection" })?.etag).toBe('"d8"');
});

test("studio.collection.update answers a 412 as a conflict and reads the collection again", async () => {
  // The version the studio held is not the collection's any more. The conflict is the answer,
  // and the record is read again so a retry is made over what it would replace.
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  cache.seed({ id: "col-1", kind: "collection" }, { etag: '"d7"', id: "col-1", name: "Alps" });
  const ctx = makeApiCtx(["authenticated", "editor"], cache);
  restSpies.updateCollection.mockRejectedValueOnce(
    new MountayaPreconditionFailedError("patchCollection: 412", 412, [
      { extensions: { code: "PRECONDITION_FAILED" }, message: "The collection changed." },
    ]),
  );

  const result = await bus.dispatch(ctx, "studio.collection.update", {
    collectionId: "col-1",
    name: "Alpine",
  });

  expect(result).toMatchObject({ code: "conflict", ok: false });
  // Tagged as a moved version, so a form never reads it as a taken name.
  expect(result.ok ? "" : result.error).toMatch(/^version moved: /);
  expect(cache.invalidated).toEqual([{ id: "col-1", kind: "collection" }]);
  expect(cache.get({ id: "col-1", kind: "collection" })?.etag).toBe('"d8"');

  // The retry is conditional on the version the API holds now.
  await bus.dispatch(ctx, "studio.collection.update", { collectionId: "col-1", name: "Alpine" });
  expect(restSpies.updateCollection.mock.calls.map((call) => call[3])).toEqual(['"d7"', '"d8"']);
});

test("studio.collection.update leaves the collection's entry alone when another refusal answers", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = makeApiCtx(["authenticated", "editor"], cache);
  restSpies.updateCollection.mockRejectedValueOnce(
    new MountayaConflictError("patchCollection: 409", 409, [
      { message: "a collection with this name already exists" },
    ]),
  );

  const result = await bus.dispatch(ctx, "studio.collection.update", {
    collectionId: "col-1",
    name: "Alpine",
  });

  expect(result).toMatchObject({ code: "conflict", ok: false });
  expect(cache.invalidated).toEqual([]);
});

test("studio.collection.update rejects an out-of-range name before any write", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());

  const result = await bus.dispatch(ctx, "studio.collection.update", {
    collectionId: "col-1",
    description: "",
    isPrivate: true,
    name: "x",
  });

  expect(result).toMatchObject({ ok: false });
  expect(restSpies.updateCollection).not.toHaveBeenCalled();
});

test("studio.collection.update is gated without the editor capability", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated"], fakeStudioCache());

  const result = await bus.dispatch(ctx, "studio.collection.update", {
    collectionId: "col-1",
    description: "",
    isPrivate: true,
    name: "Renamed",
  });

  expect(result).toMatchObject({ ok: false });
  expect(restSpies.updateCollection).not.toHaveBeenCalled();
});

test("studio.collection.delete removes the collection, clears the active slot, and invalidates the caches", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = makeApiCtx(["authenticated", "editor"], cache);
  // The bus runs the confirm gate before the handler; an auto-approve confirm
  // lets the destructive delete run.
  ctx.confirm = vi.fn(async () => true);
  ctx.ui.getState().setActiveCollectionId("col-1");

  const result = await bus.dispatch(ctx, "studio.collection.delete", { collectionId: "col-1" });

  expect(result.ok).toBe(true);
  expect(restSpies.deleteCollection).toHaveBeenCalledWith(ctx.api?.client, "col-1");
  expect(ctx.ui.getState().activeCollectionId).toBeNull();
  // The listings by their families, and the by-id entry with them: no listing key reaches
  // it, so a surface holding only the id would keep serving a collection that no longer
  // exists.
  expect(cache.invalidated).toEqual([
    { kind: "collections" },
    { kind: "itineraries" },
    { id: "col-1", kind: "collection" },
  ]);
});

test("studio.collection.delete removes the collection's own entry where the cache evicts, so a read of the id answers nothing", async () => {
  // A cache marks an invalidated entry stale and may go on answering it, and a surface that
  // holds the id alone (the share dialog reads the collection's organization off this entry)
  // would go on reading a collection that no longer exists.
  const base = fakeStudioCache();
  const evicted: ResourceRef[] = [];
  const cache: StudioCache = {
    ...base,
    evict: (key) => {
      evicted.push(key);
      base.seed(key, undefined);
    },
  };
  base.seed({ id: "col-1", kind: "collection" }, { id: "col-1", organization_id: "org-1" });
  const ctx = makeApiCtx(["authenticated", "editor"], cache);
  ctx.confirm = vi.fn(async () => true);

  const result = await studioToolBus().dispatch(ctx, "studio.collection.delete", {
    collectionId: "col-1",
  });

  expect(result.ok).toBe(true);
  expect(evicted).toEqual([{ id: "col-1", kind: "collection" }]);
  expect(cache.get({ id: "col-1", kind: "collection" })).toBeUndefined();
  // Beside the eviction, never in its place: the listings still hold a truth to read again.
  expect(base.invalidated).toEqual([
    { kind: "collections" },
    { kind: "itineraries" },
    { id: "col-1", kind: "collection" },
  ]);
});

test("studio.collection.delete evicts nothing when the server refuses the delete", async () => {
  const base = fakeStudioCache();
  const evict = vi.fn();
  const ctx = makeApiCtx(["authenticated", "editor"], { ...base, evict });
  ctx.confirm = vi.fn(async () => true);
  restSpies.deleteCollection.mockRejectedValueOnce(
    new MountayaForbiddenError("deleteCollection: 403", 403, [
      { message: "Only the owner deletes a collection." },
    ]),
  );

  const result = await studioToolBus().dispatch(ctx, "studio.collection.delete", {
    collectionId: "col-1",
  });

  expect(result).toMatchObject({ code: "forbidden", ok: false });
  expect(evict).not.toHaveBeenCalled();
});

test("studio.collection.delete over a cache with no evict marks the entry stale, as it does", async () => {
  const base = fakeStudioCache();
  const ctx = makeApiCtx(["authenticated", "editor"], {
    get: base.get,
    invalidate: base.invalidate,
    set: base.set,
  });
  ctx.confirm = vi.fn(async () => true);

  const result = await studioToolBus().dispatch(ctx, "studio.collection.delete", {
    collectionId: "col-1",
  });

  expect(result.ok).toBe(true);
  expect(base.invalidated).toContainEqual({ id: "col-1", kind: "collection" });
});

test("studio.collection.delete requires confirmation and aborts when it is declined", async () => {
  const bus = studioToolBus();
  const ctx: StudioToolContext = {
    ...makeApiCtx(["authenticated", "editor"], fakeStudioCache()),
    confirm: vi.fn(async () => false),
  };

  const result = await bus.dispatch(ctx, "studio.collection.delete", { collectionId: "col-1" });

  expect(ctx.confirm).toHaveBeenCalledTimes(1);
  expect(result).toMatchObject({ ok: false });
  expect(restSpies.deleteCollection).not.toHaveBeenCalled();
});

test("studio.collection.editOpen and .editClose move the edit-collection slot through the store", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated"], fakeStudioCache());

  await bus.dispatch(ctx, "studio.collection.editOpen", {
    description: "Some classics",
    id: "col-1",
    isPrivate: true,
    name: "Alpine Classics",
  });
  expect(ctx.ui.getState().collectionToEdit).toMatchObject({
    id: "col-1",
    name: "Alpine Classics",
  });

  await bus.dispatch(ctx, "studio.collection.editClose", {});
  expect(ctx.ui.getState().collectionToEdit).toBeNull();
});

test("a collection's share sheet opens and closes through studio.share alone", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated"], fakeStudioCache());
  const names = bus.registered().map((tool) => tool.name);

  // One verb opens the sheet for an itinerary and for a collection, and the collection topic
  // holds none of its own.
  expect(names.filter((name) => name.startsWith("studio.collection.share"))).toEqual([]);
  expect(
    await bus.dispatchUnsafe(ctx, "studio.collection.shareOpen", { id: "col-1" }),
  ).toMatchObject({ code: "unknown-tool", ok: false });

  const opened = await bus.dispatch(ctx, "studio.share.open", { id: "col-1", kind: "collection" });
  expect(opened.ok).toBe(true);
  expect(ctx.ui.getState().share).toEqual({ id: "col-1", kind: "collection" });
  expect("collectionToShare" in ctx.ui.getState()).toBe(false);

  await bus.dispatch(ctx, "studio.share.close", {});
  expect(ctx.ui.getState().share).toBeNull();
});

test("studio.collection.create reports the collection it created when the itinerary could not be added to it", async () => {
  // The create and the add are separate requests, and the add can be refused on its own: a
  // personal collection takes no organization's itinerary. The collection exists by then, so
  // the result says so. A failure here would hide it from every listing and send a retry into
  // the name conflict of the collection the first attempt left.
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = makeApiCtx(["authenticated", "editor"], cache);
  restSpies.createCollection.mockResolvedValueOnce({ id: "col-mine", organization_id: null });
  restSpies.addItineraryToCollection.mockRejectedValueOnce(
    new MountayaForbiddenError("postCollectionItineraries: 403", 403, [
      { message: "A personal collection takes no organization's itinerary." },
    ]),
  );

  const result = await bus.dispatch(ctx, "studio.collection.create", {
    isPrivate: true,
    itineraryId: "itin-1",
    name: "Alps",
  });

  expect(result).toMatchObject({
    ok: true,
    summary:
      "Created collection “Alps” (col-mine). Itinerary itin-1 was not added to it: forbidden.",
  });
  // The id a retry adds into, and the collection the add failed for, under the member every
  // create flow reports a failed attach by.
  expect(result.ok ? result.data.collectionId : null).toBe("col-mine");
  expect(failedCollectionIdsOf(result)).toEqual(["col-mine"]);
  // The collection is in the listings. The membership caches are left warm: nothing joined.
  expect(cache.invalidated).toEqual([{ kind: "collections" }, { kind: "itineraries" }]);
});

test("studio.collection.create reports no failed attach when the itinerary went in", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());

  const result = await bus.dispatch(ctx, "studio.collection.create", {
    isPrivate: true,
    itineraryId: "itin-1",
    name: "Alps",
  });

  expect(result).toMatchObject({ ok: true, summary: "Created collection “Alps”." });
  expect(failedCollectionIdsOf(result)).toEqual([]);
});

test("studio.collection.update names the collection by its id when the update carries no name", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());

  const flipped = await bus.dispatch(ctx, "studio.collection.update", {
    collectionId: "col-1",
    isPrivate: true,
  });
  const renamed = await bus.dispatch(ctx, "studio.collection.update", {
    collectionId: "col-1",
    name: "Winter tours",
  });

  expect(flipped).toMatchObject({ ok: true, summary: "Updated collection col-1." });
  expect(renamed).toMatchObject({ ok: true, summary: "Updated collection “Winter tours”." });
});

/** heldDelete is a delete request a case settles by hand, so a second dispatch lands while it is out. */
const heldDelete = (): { readonly promise: Promise<undefined>; readonly settle: () => void } => {
  let settle: () => void = () => {};
  const promise = new Promise<undefined>((resolve) => {
    settle = () => resolve(undefined);
  });

  return { promise, settle };
};

test("studio.collection.delete of a collection that is not the active one leaves the active slot", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.confirm = vi.fn(async () => true);
  ctx.ui.getState().setActiveCollectionId("col-2");

  const result = await bus.dispatch(ctx, "studio.collection.delete", { collectionId: "col-1" });

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().activeCollectionId).toBe("col-2");
});

test("studio.collection.delete leaves the slot on a collection the reader opens while its request is out", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.confirm = vi.fn(async () => true);
  ctx.ui.getState().setActiveCollectionId("col-1");
  const held = heldDelete();
  restSpies.deleteCollection.mockImplementationOnce(() => held.promise);

  const deleting = bus.dispatch(ctx, "studio.collection.delete", { collectionId: "col-1" });
  await vi.waitFor(() => expect(restSpies.deleteCollection).toHaveBeenCalledTimes(1));
  // The slot is read once the server has answered, so the collection the reader moved to stands.
  const opened = await bus.dispatch(ctx, "studio.collection.openForEdit", {
    collectionId: "col-2",
  });
  held.settle();
  const result = await deleting;

  expect(opened.ok).toBe(true);
  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().activeCollectionId).toBe("col-2");
});

test("two studio.collection.delete dispatches that overlap each sweep their own collection, in the order the server answers", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = makeApiCtx(["authenticated", "editor"], cache);
  ctx.confirm = vi.fn(async () => true);
  ctx.ui.getState().setActiveCollectionId("col-2");
  const first = heldDelete();
  const second = heldDelete();
  restSpies.deleteCollection
    .mockImplementationOnce(() => first.promise)
    .mockImplementationOnce(() => second.promise);

  const deletingFirst = bus.dispatch(ctx, "studio.collection.delete", { collectionId: "col-1" });
  const deletingSecond = bus.dispatch(ctx, "studio.collection.delete", { collectionId: "col-2" });
  await vi.waitFor(() => expect(restSpies.deleteCollection).toHaveBeenCalledTimes(2));

  // The second request answers first. Its collection is the active one, so the slot empties,
  // and nothing of the first collection is swept before its own answer.
  second.settle();
  expect((await deletingSecond).ok).toBe(true);
  expect(ctx.ui.getState().activeCollectionId).toBeNull();
  expect(cache.invalidated).toEqual([
    { kind: "collections" },
    { kind: "itineraries" },
    { id: "col-2", kind: "collection" },
  ]);

  first.settle();
  expect((await deletingFirst).ok).toBe(true);
  expect(cache.invalidated.slice(3)).toEqual([
    { kind: "collections" },
    { kind: "itineraries" },
    { id: "col-1", kind: "collection" },
  ]);
});

test("a collection write reads no identity: a session with no user id sweeps the same listings", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx: StudioToolContext = {
    ...makeApiCtx(["authenticated", "editor"], cache),
    viewer: fakeViewer(),
  };

  const result = await bus.dispatch(ctx, "studio.collection.update", {
    collectionId: "col-1",
    name: "Renamed",
  });

  expect(result.ok).toBe(true);
  expect(cache.invalidated).toEqual([
    { kind: "collections" },
    { kind: "itineraries" },
    { id: "col-1", kind: "collection" },
  ]);
});

/** A cache whose invalidation rejects, as one that refetches and fails does. */
const staleMarkFails = (): StudioCache => {
  const cache = fakeStudioCache();
  cache.invalidate = async () => {
    throw new Error("the listing could not be read again");
  };

  return cache;
};

test("a collection write that landed answers ok when the cache fails to mark its listings stale", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], staleMarkFails());
  ctx.confirm = vi.fn(async () => true);
  ctx.ui.getState().setActiveCollectionId("col-1");

  // The server has confirmed each of these by the time the cache is told. A cache that fails
  // says nothing about the write, and reported as its failure it would send a retry of a create
  // into a name conflict, and of a delete into a collection that is gone.
  const added = await bus.dispatch(ctx, "studio.collection.addItinerary", {
    collectionId: "col-1",
    itineraryId: "itin-1",
  });
  const moved = await bus.dispatch(ctx, "studio.collection.reorderItinerary", {
    collectionId: "col-1",
    itineraryId: "itin-1",
    position: 2,
  });
  const removed = await bus.dispatch(ctx, "studio.collection.removeItinerary", {
    collectionId: "col-1",
    itineraryId: "itin-1",
  });
  const created = await bus.dispatch(ctx, "studio.collection.create", {
    isPrivate: true,
    itineraryId: "itin-1",
    name: "Alps",
  });
  const updated = await bus.dispatch(ctx, "studio.collection.update", {
    collectionId: "col-1",
    name: "Dolomites",
  });
  const deleted = await bus.dispatch(ctx, "studio.collection.delete", { collectionId: "col-1" });

  expect(added).toMatchObject({ ok: true });
  expect(moved).toMatchObject({ ok: true });
  expect(removed).toMatchObject({ ok: true });
  expect(created).toEqual({
    data: { collectionId: "col-new", failedCollectionIds: [] },
    ok: true,
    summary: "Created collection “Alps”.",
  });
  expect(updated).toMatchObject({ ok: true });
  expect(deleted).toEqual({ ok: true, summary: "Deleted collection col-1." });
  expect(ctx.ui.getState().activeCollectionId).toBeNull();
});

test("studio.collection.create of a collection the API made and nothing names is saved, and never a taken name", async () => {
  // The create's answer could not be given again and named no Location: the collection exists,
  // so a failure would send a retry into the name it already carries, or make it twice.
  restSpies.createCollection.mockResolvedValueOnce(null);
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = makeApiCtx(["authenticated", "editor"], cache);

  const result = await bus.dispatch(ctx, "studio.collection.create", {
    isPrivate: false,
    itineraryId: "itin-1",
    name: "Weekend rides",
    organizationId: "org-1",
  });

  // The empty id is the answer every surface already reads as a collection it cannot act on.
  expect(result).toMatchObject({ data: { collectionId: "", failedCollectionIds: [] }, ok: true });
  expect(restSpies.createCollection).toHaveBeenCalledTimes(1);
  expect(restSpies.addItineraryToCollection).not.toHaveBeenCalled();
  expect(cache.invalidated).toEqual([{ kind: "collections" }, { kind: "itineraries" }]);
});
