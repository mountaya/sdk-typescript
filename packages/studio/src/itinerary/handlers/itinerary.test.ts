import { beforeEach, expect, test, vi } from "vite-plus/test";

import type { ItineraryWithDetails } from "@mountaya/client";

import { fakeStudioClient } from "../../../test/clientTestHelpers.js";
import {
  armCtx,
  fakeMapClient,
  makeApiCtx,
  makeCtx,
  makeItinerary,
  openImportDraft,
} from "../../../test/itineraryTestHelpers.js";
import { createUiStore } from "../../chrome/stores/uiStore.js";
import type { StudioCache } from "../../data/rules/cache.js";
import { restStudioPersistence } from "../../data/rules/persistence.js";
import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";
import { fakeStudioCache, fakeViewer, studioToolBus } from "../../testing/studio.js";
import { fakeStudioUrlSeam } from "../../testing/urlSeam.js";
import type { StudioCapability } from "../../viewer/rules/capabilities.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";

// The persisting itinerary tools (rename, delete, openForEdit) bind the REST
// adapter at module load, so stub just those fns: that lets a test
// assert the persisted write AND the cache eviction without a network call.
// vi.hoisted lifts the spy holders above the hoisted mock factory.
const restSpies = vi.hoisted(() => ({
  deleteItinerary: vi.fn(async () => undefined),
  fetchItineraryRecord: vi.fn(),
  updateItinerary: vi.fn(async () => ({})),
}));

vi.mock("./restItineraries.js", async () => {
  const actual =
    await vi.importActual<typeof import("./restItineraries.js")>("./restItineraries.js");

  return {
    ...actual,
    deleteItinerary: restSpies.deleteItinerary,
    updateItinerary: restSpies.updateItinerary,
  };
});

vi.mock("./restItineraryRecord.js", () => ({
  fetchItineraryRecord: restSpies.fetchItineraryRecord,
}));

beforeEach(() => {
  restSpies.updateItinerary.mockClear();
  restSpies.deleteItinerary.mockClear();
  restSpies.fetchItineraryRecord.mockReset();
});

test("studio.itinerary.activate mirrors the cached itinerary into the UI store and clears the selection", async () => {
  const itinerary = { ...makeItinerary(), id: "itin-2" };
  const cache = fakeStudioCache();
  cache.seed({ id: "itin-2", kind: "itinerary" }, itinerary);

  const bus = studioToolBus();
  const ctx: StudioToolContext = {
    api: {
      cache,
      client: fakeStudioClient(),
      persistence: restStudioPersistence(fakeStudioClient()),
    },
    // studio.itinerary.activate is an "embedding"-capable display verb; the real
    // signed-in surface holds "embedding" alongside authenticated, so the ctx grants it.
    capabilities: new Set(["authenticated", "embedding"]),
    map: fakeMapClient(),
    saveFile: inertStudioSaveFile,
    ui: createUiStore(),
    viewer: fakeViewer(),
  };
  // Seed a prior selection that does not resolve against the itinerary being
  // activated (itin-2 has no seg-removed), so the activation drops it: a selection is
  // kept only when its entity still exists in the newly activated itinerary.
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().select({ id: "seg-removed", kind: "segment" });

  const result = await bus.dispatch(ctx, "studio.itinerary.activate", {
    itineraryId: "itin-2",
  });

  expect(result).toMatchObject({ ok: true });
  expect(ctx.ui.getState().activeItinerary?.id).toBe("itin-2");
  expect(ctx.ui.getState().selection).toBeNull();
});

test("studio.itinerary.activate normalizes a wire record the surface's own read cached", async () => {
  // The cache holds whatever the writer put there. A surface reading through the published
  // hooks caches the WIRE record, where a segment's analysis arrays are null for both "not
  // computed" and "not entitled"; a tool's write-through caches the normalized one. A reader of
  // `activeItinerary` should not have to know which of the two filled the entry, so the
  // activation normalizes on the way out.
  const base = makeItinerary();
  const wire = {
    ...base,
    id: "itin-2",
    segments: base.segments.map((segment) => ({
      ...segment,
      slope_info: null,
      surface_info: null,
      way_type_info: null,
    })),
  };
  const cache = fakeStudioCache();
  cache.seed({ id: "itin-2", kind: "itinerary" }, wire);

  const bus = studioToolBus();
  const ctx: StudioToolContext = {
    api: {
      cache,
      client: fakeStudioClient(),
      persistence: restStudioPersistence(fakeStudioClient()),
    },
    capabilities: new Set(["authenticated", "embedding"]),
    map: fakeMapClient(),
    saveFile: inertStudioSaveFile,
    ui: createUiStore(),
    viewer: fakeViewer(),
  };

  const result = await bus.dispatch(ctx, "studio.itinerary.activate", {
    itineraryId: "itin-2",
  });

  expect(result).toMatchObject({ ok: true });
  const activated = ctx.ui.getState().activeItinerary;
  expect(activated?.segments.map((segment) => segment.slope_info)).toEqual(
    wire.segments.map(() => []),
  );
  // The control: the record itself still arrives, so this is a normalization rather than a
  // rejection of a shape the surface legitimately caches.
  expect(activated?.id).toBe("itin-2");
});

test("studio.itinerary.activate keeps a selection that still resolves against the activated itinerary", async () => {
  const itinerary = { ...makeItinerary(), id: "itin-2" };
  const cache = fakeStudioCache();
  cache.seed({ id: "itin-2", kind: "itinerary" }, itinerary);

  const bus = studioToolBus();
  const ctx: StudioToolContext = {
    api: {
      cache,
      client: fakeStudioClient(),
      persistence: restStudioPersistence(fakeStudioClient()),
    },
    capabilities: new Set(["authenticated", "embedding"]),
    map: fakeMapClient(),
    saveFile: inertStudioSaveFile,
    ui: createUiStore(),
    viewer: fakeViewer(),
  };
  // itin-2 carries seg-a (makeItinerary's first segment), so a selection of seg-a still
  // resolves against it and survives the activation. Clearing it unconditionally would
  // snap a just-picked segment back to the whole-itinerary view when the route effect
  // re-dispatches activate on the itinerary query handing back a fresh object.
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().select({ id: "seg-a", kind: "segment" });

  const result = await bus.dispatch(ctx, "studio.itinerary.activate", {
    itineraryId: "itin-2",
  });

  expect(result).toMatchObject({ ok: true });
  expect(ctx.ui.getState().activeItinerary?.id).toBe("itin-2");
  expect(ctx.ui.getState().selection).toEqual({ id: "seg-a", kind: "segment" });
});

test("studio.itinerary.activate with a null id clears the active itinerary", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "embedding"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const result = await bus.dispatch(ctx, "studio.itinerary.activate", {
    itineraryId: null,
  });

  expect(result).toMatchObject({ ok: true });
  expect(ctx.ui.getState().activeItinerary).toBeNull();
  expect(ctx.ui.getState().selection).toBeNull();
});

test("studio.itinerary.activate clears the active slot when the cache has not loaded yet", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "embedding"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  // The cache holds nothing for "itin-loading", so the read answers undefined.
  const result = await bus.dispatch(ctx, "studio.itinerary.activate", {
    itineraryId: "itin-loading",
  });

  expect(result).toMatchObject({ ok: true });
  expect(ctx.ui.getState().activeItinerary).toBeNull();
  expect(ctx.ui.getState().selection).toBeNull();
});

test("studio.itinerary.activate says nothing was loaded for an id the cache does not hold", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "embedding"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const result = await bus.dispatch(ctx, "studio.itinerary.activate", { itineraryId: "itin-9" });

  // The slot is cleared, as for any miss, and the sentence says so: an agent that read
  // "Activated itinerary itin-9." would go on as if it were open.
  expect(ctx.ui.getState().activeItinerary).toBeNull();
  expect(result).toMatchObject({ ok: true });
  expect(result.ok ? result.summary : "").not.toMatch(/^Activated itinerary/);
  expect(result.ok ? result.summary : "").toContain("itin-9");
});

test("studio.itinerary.activate resolves the PUBLISHED entry when that is the only surface the document loaded", async () => {
  // The embed preview reads the publication, so its document holds
  // ["itineraries", id, "published"] and NEVER the bare draft entry. Reading only the
  // draft key leaves the active slot null there: no fit-to-route, no elevation panel,
  // an embed preview that paints a bare basemap while every request succeeds.
  const itinerary = { ...makeItinerary(), id: "itin-2" };
  const cache = fakeStudioCache();
  cache.seed({ id: "itin-2", kind: "itinerary", surface: "published" }, itinerary);

  const bus = studioToolBus();
  const ctx: StudioToolContext = {
    api: {
      cache,
      client: fakeStudioClient(),
      persistence: restStudioPersistence(fakeStudioClient()),
    },
    capabilities: new Set(["embedding"]),
    map: fakeMapClient(),
    saveFile: inertStudioSaveFile,
    ui: createUiStore(),
    viewer: fakeViewer(),
  };

  const result = await bus.dispatch(ctx, "studio.itinerary.activate", {
    itineraryId: "itin-2",
  });

  expect(result).toMatchObject({ ok: true });
  expect(ctx.ui.getState().activeItinerary?.id).toBe("itin-2");
});

test("studio.itinerary.activate prefers the DRAFT entry when a document holds both surfaces", async () => {
  // The studio document holds both: its editor reads the draft while an open video
  // wizard reads the publication. Activation drives the EDITOR's focus, so the draft
  // (the version the user is actually editing) has to win.
  const cache = fakeStudioCache();
  cache.seed(
    { id: "itin-2", kind: "itinerary" },
    { ...makeItinerary(), id: "itin-2", name: "The draft the editor holds" },
  );
  cache.seed(
    { id: "itin-2", kind: "itinerary", surface: "published" },
    { ...makeItinerary(), id: "itin-2", name: "The publication the wizard holds" },
  );

  const bus = studioToolBus();
  const ctx: StudioToolContext = {
    api: {
      cache,
      client: fakeStudioClient(),
      persistence: restStudioPersistence(fakeStudioClient()),
    },
    capabilities: new Set(["authenticated", "embedding"]),
    map: fakeMapClient(),
    saveFile: inertStudioSaveFile,
    ui: createUiStore(),
    viewer: fakeViewer(),
  };

  await bus.dispatch(ctx, "studio.itinerary.activate", { itineraryId: "itin-2" });

  expect(ctx.ui.getState().activeItinerary?.name).toBe("The draft the editor holds");
});

test("studio.itinerary.activate with a null id tears down an in-flight segment edit (the edit is itinerary-scoped, so leaving ends it)", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "embedding"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });

  const result = await bus.dispatch(ctx, "studio.itinerary.activate", { itineraryId: null });

  expect(result.ok).toBe(true);
  expect(ctx.map?.endSegmentEdit).toHaveBeenCalledTimes(1);
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
  expect(ctx.ui.getState().activeItinerary).toBeNull();
});

test("studio.itinerary.activate with the same id leaves an in-flight edit alone (a cache re-hit must not tear the edit down)", async () => {
  // Both the active slot and the cache point at the same id, so the activate
  // dispatch must be a no-op for the edit. This is the path the fresh-create
  // flow follows: create sets the active itinerary + seeds the cache; the
  // form's editBegin opens the session; write fires; activate runs with the
  // same id resolved from the cache.
  const itinerary = makeItinerary();
  const cache = fakeStudioCache();
  cache.seed({ id: "itin-1", kind: "itinerary" }, itinerary);

  const bus = studioToolBus();
  const ctx: StudioToolContext = {
    api: {
      cache,
      client: fakeStudioClient(),
      persistence: restStudioPersistence(fakeStudioClient()),
    },
    capabilities: new Set(["authenticated", "embedding"]),
    map: fakeMapClient(),
    saveFile: inertStudioSaveFile,
    ui: createUiStore(),
    viewer: fakeViewer(),
  };
  ctx.ui.getState().setActiveItinerary(itinerary);
  ctx.ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });

  const result = await bus.dispatch(ctx, "studio.itinerary.activate", { itineraryId: "itin-1" });

  expect(result.ok).toBe(true);
  expect(ctx.map?.endSegmentEdit).not.toHaveBeenCalled();
  expect(ctx.ui.getState().segmentEditSession?.segmentId).toBe("seg-a");
});

test("studio.itinerary.activate with a different id tears down the in-flight edit exactly once, even when the cache resolves on a second fire", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx: StudioToolContext = {
    api: {
      cache,
      client: fakeStudioClient(),
      persistence: restStudioPersistence(fakeStudioClient()),
    },
    capabilities: new Set(["authenticated", "embedding"]),
    map: fakeMapClient(),
    saveFile: inertStudioSaveFile,
    ui: createUiStore(),
    viewer: fakeViewer(),
  };
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });

  // First fire: cache miss for itin-2, resolvedId = null, currentId = itin-1.
  // They differ, so the edit tears down and the active slot clears.
  await bus.dispatch(ctx, "studio.itinerary.activate", { itineraryId: "itin-2" });

  expect(ctx.map?.endSegmentEdit).toHaveBeenCalledTimes(1);
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
  expect(ctx.ui.getState().activeItinerary).toBeNull();

  // The query resolves; the effect re-fires with the same id. Active is now
  // null, the session is already null: no second teardown, just the mirror.
  cache.seed({ id: "itin-2", kind: "itinerary" }, { ...makeItinerary(), id: "itin-2" });
  await bus.dispatch(ctx, "studio.itinerary.activate", { itineraryId: "itin-2" });

  expect(ctx.map?.endSegmentEdit).toHaveBeenCalledTimes(1);
  expect(ctx.ui.getState().activeItinerary?.id).toBe("itin-2");
});

test("studio.itinerary.activate is denied without the embed capability", async () => {
  const bus = studioToolBus();
  // studio.itinerary.activate is "embedding"-capable, so a ctx that holds NO admitting
  // capability is denied at the gate before the handler runs (the active slot stays
  // null). The embed and webapp surfaces both hold "embedding", so they run it; this
  // grant-less ctx proves the tool is still gated, not ungated.
  const ctx: StudioToolContext = {
    capabilities: new Set([]),
    map: fakeMapClient(),
    saveFile: inertStudioSaveFile,
    ui: createUiStore(),
    viewer: fakeViewer(),
  };

  const result = await bus.dispatch(ctx, "studio.itinerary.activate", {
    itineraryId: "itin-1",
  });

  expect(result).toMatchObject({ ok: false });
  expect(result.ok ? null : result.code).toBe("capability-denied");
  expect(ctx.ui.getState().activeItinerary).toBeNull();
});

test("studio.itinerary.emphasis.set forwards the focus target to the map client", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "embedding"]);

  const dimmed = await bus.dispatch(ctx, "studio.itinerary.emphasis.set", { mode: "dimAll" });
  expect(dimmed.ok).toBe(true);
  expect(ctx.map?.setItineraryEmphasis).toHaveBeenCalledWith({ mode: "dimAll" });

  await bus.dispatch(ctx, "studio.itinerary.emphasis.set", { id: "itin-1", mode: "itinerary" });
  expect(ctx.map?.setItineraryEmphasis).toHaveBeenCalledWith({ id: "itin-1", mode: "itinerary" });

  await bus.dispatch(ctx, "studio.itinerary.emphasis.set", { id: "seg-a", mode: "segment" });
  expect(ctx.map?.setItineraryEmphasis).toHaveBeenCalledWith({ id: "seg-a", mode: "segment" });

  await bus.dispatch(ctx, "studio.itinerary.emphasis.set", { id: "wp-a", mode: "waypoint" });
  expect(ctx.map?.setItineraryEmphasis).toHaveBeenCalledWith({ id: "wp-a", mode: "waypoint" });
});

test("studio.itinerary.emphasis.set focuses a whole set of segments at once", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "embedding"]);

  // A row that stands for several chain entries (a collapsed group on the read-only
  // list) resolves them to real ids at its own boundary and asks for all of them, so
  // the map keeps taking segment ids and never learns what made them a set.
  const many = await bus.dispatch(ctx, "studio.itinerary.emphasis.set", {
    ids: ["seg-a", "seg-b"],
    mode: "segments",
  });

  expect(many.ok).toBe(true);
  expect(ctx.map?.setItineraryEmphasis).toHaveBeenCalledWith({
    ids: ["seg-a", "seg-b"],
    mode: "segments",
  });

  // An empty set names nothing to focus, so it is rejected at the boundary rather
  // than dimming the whole itinerary.
  const none = await bus.dispatch(ctx, "studio.itinerary.emphasis.set", {
    ids: [],
    mode: "segments",
  });
  expect(none).toMatchObject({ ok: false });
});

test("studio.itinerary.emphasis.set rejects the waypoint mode without an id", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "embedding"]);

  const missingWaypointId = await bus.dispatch(ctx, "studio.itinerary.emphasis.set", {
    mode: "waypoint",
  });

  expect(missingWaypointId).toMatchObject({ ok: false });
  // The id-less waypoint focus never reached the map.
  expect(ctx.map?.setItineraryEmphasis).not.toHaveBeenCalled();
});

test("studio.itinerary.exclusions.set forwards the suppressed feature ids to the map client", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "embedding"]);

  const result = await bus.dispatch(ctx, "studio.itinerary.exclusions.set", {
    segmentIds: ["seg-a"],
    waypointIds: ["wp-a", "wp-b"],
  });

  expect(result.ok).toBe(true);
  expect(ctx.map?.setItineraryExclusions).toHaveBeenCalledWith({
    segmentIds: ["seg-a"],
    waypointIds: ["wp-a", "wp-b"],
  });
});

test("studio.itinerary.exclusions.set is a no-op (still ok) when no map is mounted", async () => {
  const bus = studioToolBus();
  const ctx: StudioToolContext = {
    capabilities: new Set<StudioCapability>(["authenticated", "embedding"]),
    map: null,
    saveFile: inertStudioSaveFile,
    ui: createUiStore(),
    viewer: fakeViewer(),
  };

  const result = await bus.dispatch(ctx, "studio.itinerary.exclusions.set", {
    segmentIds: [],
    waypointIds: [],
  });

  // The agent receives a structured success even without a map: nothing is
  // suppressed because nothing is drawn.
  expect(result.ok).toBe(true);
});

test("studio.itinerary.emphasis.set is a no-op (still ok) when no map is mounted", async () => {
  const bus = studioToolBus();
  const ctx: StudioToolContext = {
    capabilities: new Set<StudioCapability>(["authenticated", "embedding"]),
    map: null,
    saveFile: inertStudioSaveFile,
    ui: createUiStore(),
    viewer: fakeViewer(),
  };

  const result = await bus.dispatch(ctx, "studio.itinerary.emphasis.set", { mode: "none" });

  // The agent receives a structured success even without a map: the focus is
  // simply not drawn anywhere.
  expect(result.ok).toBe(true);
});

test("studio.itinerary.emphasis.set rejects the itinerary and segment modes without an id", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "embedding"]);

  const missingItineraryId = await bus.dispatch(ctx, "studio.itinerary.emphasis.set", {
    mode: "itinerary",
  });
  expect(missingItineraryId).toMatchObject({ ok: false });

  const missingSegmentId = await bus.dispatch(ctx, "studio.itinerary.emphasis.set", {
    mode: "segment",
  });
  expect(missingSegmentId).toMatchObject({ ok: false });

  // The id-less variants (none/dimAll) are still accepted.
  const dimAll = await bus.dispatch(ctx, "studio.itinerary.emphasis.set", { mode: "dimAll" });
  expect(dimAll.ok).toBe(true);

  // The map never received the rejected calls: only the valid dimAll landed.
  expect(ctx.map?.setItineraryEmphasis).toHaveBeenCalledTimes(1);
});

test("studio.itinerary.rename persists the name, patches the active itinerary, and invalidates the listing", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = makeApiCtx(["authenticated", "editor"], cache);
  ctx.ui.getState().setActiveItinerary(makeItinerary()); // active id is "itin-1"

  const result = await bus.dispatch(ctx, "studio.itinerary.rename", {
    itineraryId: "itin-1",
    name: "Renamed itinerary",
  });
  expect(result.ok).toBe(true);

  // The write persisted with the trimmed name, the open editor's copy updated
  // optimistically, and every itinerary listing was evicted so it refetches.
  expect(restSpies.updateItinerary).toHaveBeenCalledWith(fakeStudioClient(), "itin-1", {
    name: "Renamed itinerary",
  });
  expect(ctx.ui.getState().activeItinerary?.name).toBe("Renamed itinerary");
  expect(cache.invalidated).toEqual([{ kind: "itineraries" }]);
});

test("studio.itinerary.rename leaves the active slot untouched when a different itinerary is renamed", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = makeApiCtx(["authenticated", "editor"], cache);
  ctx.ui.getState().setActiveItinerary(makeItinerary()); // active id is "itin-1"

  await bus.dispatch(ctx, "studio.itinerary.rename", {
    itineraryId: "itin-2",
    name: "Another name",
  });

  // The persisted write still fired, but the open editor (a different itinerary)
  // keeps its name; only the listing refetch reflects the rename.
  expect(restSpies.updateItinerary).toHaveBeenCalledTimes(1);
  expect(ctx.ui.getState().activeItinerary?.name).toBe("Test itinerary");
  expect(cache.invalidated).toEqual([{ kind: "itineraries" }]);
});

test("studio.itinerary.rename rejects an out-of-range name before any write", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = makeApiCtx(["authenticated", "editor"], cache);

  const tooShort = await bus.dispatch(ctx, "studio.itinerary.rename", {
    itineraryId: "itin-1",
    name: " a ", // trims to one character, below the 2-char floor
  });

  expect(tooShort.ok).toBe(false);
  expect(restSpies.updateItinerary).not.toHaveBeenCalled();
});

test("studio.itinerary.rename fails when no persistence seam is wired", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor"]); // no api seam

  const result = await bus.dispatch(ctx, "studio.itinerary.rename", {
    itineraryId: "itin-1",
    name: "Renamed itinerary",
  });

  expect(result.ok).toBe(false);
  expect(restSpies.updateItinerary).not.toHaveBeenCalled();
});

test("studio.itinerary.update rejects a non-boolean privacy flag before any write", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());

  // The isPrivate field is typed boolean; a string is rejected at the Zod boundary
  // before the handler runs, so no request fires.
  const result = await bus.dispatchUnsafe(ctx, "studio.itinerary.update", {
    isPrivate: "yes",
    itineraryId: "itin-1",
  });

  expect(result.ok).toBe(false);
  expect(restSpies.updateItinerary).not.toHaveBeenCalled();
});

test("studio.itinerary.update for an itinerary in neither the store nor the cache sends the privacy alone and answers ok", async () => {
  const bus = studioToolBus();
  // The update is a patch: an omitted field keeps its value, so a list row or an agent
  // naming an id needs nothing loaded.
  const cache = fakeStudioCache();
  const ctx = makeApiCtx(["authenticated", "editor"], cache);
  const refreshed: ItineraryWithDetails = { ...makeItinerary(), id: "itin-7", is_private: false };
  restSpies.updateItinerary.mockResolvedValueOnce(refreshed);

  const result = await bus.dispatch(ctx, "studio.itinerary.update", {
    isPrivate: false,
    itineraryId: "itin-7",
  });

  expect(result.ok).toBe(true);
  expect(restSpies.updateItinerary).toHaveBeenCalledWith(fakeStudioClient(), "itin-7", {
    is_private: false,
  });
  expect(ctx.ui.getState().activeItinerary).toBeNull();
  expect(cache.written).toEqual([{ key: { id: "itin-7", kind: "itinerary" }, value: refreshed }]);
});

test("studio.itinerary.update sends no name for the open itinerary, echoes the result, and invalidates the listing", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = makeApiCtx(["authenticated", "editor"], cache);
  ctx.ui.getState().setActiveItinerary(makeItinerary()); // active id is "itin-1", private

  // The API answers with the refreshed itinerary, flipped public, under the name another
  // member gave it since this session loaded it. The handler writes the WHOLE refreshed value
  // back, so the panel's privacy flag and that name both land.
  const refreshed: ItineraryWithDetails = {
    ...makeItinerary(),
    is_private: false,
    name: "Renamed elsewhere",
  };
  restSpies.updateItinerary.mockResolvedValueOnce(refreshed);

  const result = await bus.dispatch(ctx, "studio.itinerary.update", {
    isPrivate: false,
    itineraryId: "itin-1",
  });
  expect(result.ok).toBe(true);

  // The write carried the new privacy flag and nothing else: the session's copy of the name
  // is not written back over the one another writer set.
  expect(restSpies.updateItinerary).toHaveBeenCalledWith(fakeStudioClient(), "itin-1", {
    is_private: false,
  });
  // The open editor's slot adopts the refreshed itinerary (privacy flipped), the
  // detail cache is seeded to the same value, and every itinerary listing is evicted.
  expect(ctx.ui.getState().activeItinerary?.is_private).toBe(false);
  expect(ctx.ui.getState().activeItinerary?.name).toBe("Renamed elsewhere");
  expect(cache.written).toEqual([{ key: { id: "itin-1", kind: "itinerary" }, value: refreshed }]);
  expect(cache.invalidated).toEqual([{ kind: "itineraries" }]);
});

test("studio.itinerary.update leaves the active slot alone for an itinerary that is not the open one", async () => {
  const bus = studioToolBus();
  const refreshed: ItineraryWithDetails = { ...makeItinerary(), id: "itin-9", is_private: false };
  const cache = fakeStudioCache();
  const ctx = makeApiCtx(["authenticated", "editor"], cache);
  ctx.ui.getState().setActiveItinerary(makeItinerary()); // active is itin-1, NOT the target
  restSpies.updateItinerary.mockResolvedValueOnce(refreshed);

  const result = await bus.dispatch(ctx, "studio.itinerary.update", {
    isPrivate: false,
    itineraryId: "itin-9",
  });
  expect(result.ok).toBe(true);

  expect(restSpies.updateItinerary).toHaveBeenCalledWith(fakeStudioClient(), "itin-9", {
    is_private: false,
  });
  expect(ctx.ui.getState().activeItinerary?.id).toBe("itin-1");
  expect(cache.written).toEqual([{ key: { id: "itin-9", kind: "itinerary" }, value: refreshed }]);
});

test("studio.itinerary.update fails when no persistence seam is wired", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor"]); // no api seam
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const result = await bus.dispatch(ctx, "studio.itinerary.update", {
    isPrivate: false,
    itineraryId: "itin-1",
  });

  expect(result.ok).toBe(false);
  expect(restSpies.updateItinerary).not.toHaveBeenCalled();
});

test("studio.itinerary.delete requires confirmation, deletes, and clears the active slot on a match", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();

  // Without the editor capability the tool is gated before any confirmation.
  const denied = makeApiCtx(["authenticated"], fakeStudioCache());
  denied.ui.getState().setActiveItinerary(makeItinerary());
  const gated = await bus.dispatch(denied, "studio.itinerary.delete", { itineraryId: "itin-1" });
  expect(gated).toMatchObject({ ok: false });
  expect(restSpies.deleteItinerary).not.toHaveBeenCalled();

  // Granted + confirmed: the delete fires, the listing cache is evicted, and the
  // active slot (the deleted itinerary) clears.
  const editor = makeApiCtx(["authenticated", "editor"], cache);
  editor.confirm = async () => true;
  editor.ui.getState().setActiveItinerary(makeItinerary()); // active id is "itin-1"

  const deleted = await bus.dispatch(editor, "studio.itinerary.delete", { itineraryId: "itin-1" });
  expect(deleted.ok).toBe(true);
  expect(restSpies.deleteItinerary).toHaveBeenCalledWith(fakeStudioClient(), "itin-1");
  expect(editor.ui.getState().activeItinerary).toBeNull();
  expect(cache.invalidated).toContainEqual({ kind: "itineraries" });
});

test("studio.itinerary.delete removes the deleted itinerary's own entries from a cache that evicts, once the server has confirmed", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  cache.seed({ id: "itin-1", kind: "itinerary" }, makeItinerary());
  const ctx = makeApiCtx(["authenticated", "editor"], cache);
  ctx.confirm = async () => true;

  restSpies.deleteItinerary.mockRejectedValueOnce(new Error("refused"));
  await expect(
    bus.dispatch(ctx, "studio.itinerary.delete", { itineraryId: "itin-1" }),
  ).resolves.toMatchObject({ ok: false });
  // A refused delete removed nothing: the itinerary still exists.
  expect(cache.evicted).toEqual([]);

  const deleted = await bus.dispatch(ctx, "studio.itinerary.delete", { itineraryId: "itin-1" });

  // A stale entry would go on answering a record the server has deleted, so the draft's and the
  // publication's are removed, where the listing is marked stale to be read again.
  expect(deleted.ok).toBe(true);
  expect(cache.evicted).toEqual([
    { id: "itin-1", kind: "itinerary" },
    { id: "itin-1", kind: "itinerary", surface: "published" },
  ]);
  expect(cache.get({ id: "itin-1", kind: "itinerary" })).toBeUndefined();
  expect(cache.invalidated).toContainEqual({ kind: "itineraries" });
});

test("studio.itinerary.delete refreshes the itinerary tiles after a successful delete", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.confirm = async () => true;
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const deleted = await bus.dispatch(ctx, "studio.itinerary.delete", { itineraryId: "itin-1" });

  expect(deleted.ok).toBe(true);
  // The row is gone server-side, so the combined tile source is busted to drop the
  // deleted route at the current camera without a pan/zoom.
  expect(ctx.map?.refreshItineraryTiles).toHaveBeenCalled();
});

test("studio.itinerary.delete over a map whose tile refresh throws answers ok and still evicts the itinerary's entries and the listing", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = makeApiCtx(["authenticated", "editor"], cache);
  ctx.confirm = async () => true;
  const map = fakeMapClient();
  map.refreshItineraryTiles = () => {
    throw new Error("the map is gone");
  };

  const deleted = await bus.dispatch({ ...ctx, map }, "studio.itinerary.delete", {
    itineraryId: "itin-1",
  });

  expect(deleted).toEqual({ ok: true, summary: "Deleted itinerary itin-1." });
  expect(cache.evicted).toContainEqual({ id: "itin-1", kind: "itinerary" });
  expect(cache.invalidated).toContainEqual({ kind: "itineraries" });
});

test("studio.itinerary.update over a cache whose set throws answers ok and still invalidates the listing", async () => {
  restSpies.updateItinerary.mockResolvedValueOnce({ ...makeItinerary(), is_private: true });
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  cache.set = () => {
    throw new Error("the host's cache is gone");
  };
  const ctx = makeApiCtx(["authenticated", "editor"], cache);

  const result = await bus.dispatch(ctx, "studio.itinerary.update", {
    isPrivate: true,
    itineraryId: "itin-1",
  });

  expect(result.ok).toBe(true);
  expect(cache.invalidated).toContainEqual({ kind: "itineraries" });
});

test("studio.itinerary.delete with no persistence seam refuses no-api without asking", async () => {
  const bus = studioToolBus();
  const ctx = { ...makeApiCtx(["authenticated", "editor"], fakeStudioCache()), api: undefined };
  const confirm = vi.fn(async () => true);
  ctx.confirm = confirm;

  const result = await bus.dispatch(ctx, "studio.itinerary.delete", { itineraryId: "itin-1" });

  expect(result).toMatchObject({ code: "no-api", ok: false });
  expect(confirm).not.toHaveBeenCalled();
});

test("studio.itinerary.delete keeps the active slot when a different itinerary is deleted", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.confirm = async () => true;
  ctx.ui.getState().setActiveItinerary(makeItinerary()); // active id is "itin-1"

  const deleted = await bus.dispatch(ctx, "studio.itinerary.delete", { itineraryId: "itin-2" });
  expect(deleted.ok).toBe(true);

  // The open itinerary is not the deleted one, so the editor stays loaded.
  expect(ctx.ui.getState().activeItinerary?.id).toBe("itin-1");
});

test("studio.itinerary.delete returns to the list when the open itinerary is deleted", async () => {
  const bus = studioToolBus();
  const url = fakeStudioUrlSeam();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.url = url;
  ctx.confirm = async () => true;
  ctx.ui.getState().setActiveItinerary(makeItinerary()); // active id is "itin-1"
  ctx.ui.getState().select({ id: "seg-a", kind: "segment" });

  const deleted = await bus.dispatch(ctx, "studio.itinerary.delete", { itineraryId: "itin-1" });

  expect(deleted.ok).toBe(true);
  // Deleting the open itinerary closes what showed it: the slot, its selection and the URL key
  // of its detail. With no surface over it, the sidenav is back on the list.
  expect(ctx.ui.getState().activeItinerary).toBeNull();
  expect(ctx.ui.getState().selection).toBeNull();
  expect(ctx.ui.getState().openContent).toBeNull();
  expect(url.written).toStrictEqual([{ itinerary_id: undefined }]);
});

test("studio.itinerary.delete of the open itinerary leaves a zone surface opened over it with its reshape", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.confirm = async () => true;
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().setOpenContent("zone");
  ctx.ui
    .getState()
    .beginZoneEdit({ intent: "edit", level: "danger", mode: "polygon", zoneId: "zone-1" });

  const deleted = await bus.dispatch(ctx, "studio.itinerary.delete", { itineraryId: "itin-1" });

  expect(deleted.ok).toBe(true);
  expect(ctx.ui.getState().activeItinerary).toBeNull();
  // The zone still exists, so the reshape armed on it is the reader's to finish.
  expect(ctx.ui.getState().openContent).toBe("zone");
  expect(ctx.ui.getState().zoneEditSession?.zoneId).toBe("zone-1");
  expect(ctx.map?.endZoneEdit).not.toHaveBeenCalled();
});

test("studio.itinerary.delete of the open itinerary leaves a create surface the reader opened over it", async () => {
  const bus = studioToolBus();
  const url = fakeStudioUrlSeam();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.url = url;
  ctx.confirm = async () => true;
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().setOpenContent("create");

  const deleted = await bus.dispatch(ctx, "studio.itinerary.delete", { itineraryId: "itin-1" });

  expect(deleted.ok).toBe(true);
  // The create surface is the reader's own, so it stays, and it lands on the list when it closes.
  expect(ctx.ui.getState().activeItinerary).toBeNull();
  expect(ctx.ui.getState().openContent).toBe("create");
  expect(url.written).toStrictEqual([{ itinerary_id: undefined }]);
});

test("studio.itinerary.delete leaves open what the reader opens while its request is out", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  cache.seed({ id: "itin-2", kind: "itinerary" }, { ...makeItinerary(), id: "itin-2" });
  const ctx = makeApiCtx(["authenticated", "editor", "embedding"], cache);
  ctx.confirm = async () => true;
  ctx.ui.getState().setActiveItinerary(makeItinerary()); // active id is "itin-1"

  let settle: () => void = () => undefined;
  restSpies.deleteItinerary.mockImplementationOnce(
    () =>
      new Promise<undefined>((resolve) => {
        settle = () => resolve(undefined);
      }),
  );

  const deleting = bus.dispatch(ctx, "studio.itinerary.delete", { itineraryId: "itin-1" });
  await vi.waitFor(() => expect(restSpies.deleteItinerary).toHaveBeenCalledTimes(1));

  // The request is out. The reader opens another itinerary, then the create surface over it.
  await bus.dispatch(ctx, "studio.itinerary.activate", { itineraryId: "itin-2" });
  await bus.dispatch(ctx, "studio.itinerary.createOpen", {});

  settle();
  expect((await deleting).ok).toBe(true);

  expect(ctx.ui.getState().activeItinerary?.id).toBe("itin-2");
  expect(ctx.ui.getState().openContent).toBe("create");
});

test("studio.itinerary.delete leaves the open itinerary before it sends the request", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.confirm = async () => true;
  ctx.ui.getState().setActiveItinerary(makeItinerary()); // active id is "itin-1"

  let activeAtRequest: string | null | undefined;
  restSpies.deleteItinerary.mockImplementationOnce(async () => {
    activeAtRequest = ctx.ui.getState().activeItinerary?.id ?? null;

    return undefined;
  });

  await bus.dispatch(ctx, "studio.itinerary.delete", { itineraryId: "itin-1" });

  expect(activeAtRequest).toBeNull();
});

test("studio.itinerary.delete answers a refused delete with the reader on the list and the listing as it was", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = makeApiCtx(["authenticated", "editor"], cache);
  ctx.confirm = async () => true;
  ctx.ui.getState().setActiveItinerary(makeItinerary()); // active id is "itin-1"
  restSpies.deleteItinerary.mockRejectedValueOnce(new Error("deleteItinerary: 409"));

  const result = await bus.dispatch(ctx, "studio.itinerary.delete", { itineraryId: "itin-1" });

  expect(result.ok).toBe(false);
  expect(ctx.ui.getState().activeItinerary).toBeNull();
  expect(cache.invalidated).toEqual([]);
  expect(ctx.map?.refreshItineraryTiles).not.toHaveBeenCalled();
});

test("studio.itinerary.delete drops the detail entries of the itinerary it deleted with the listing", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = makeApiCtx(["authenticated", "editor"], cache);
  ctx.confirm = async () => true;

  await bus.dispatch(ctx, "studio.itinerary.delete", { itineraryId: "itin-1" });

  // Every listing it was in goes with them: the collections that held it count one fewer.
  expect(cache.invalidated).toEqual([
    { kind: "itineraries" },
    { kind: "collections" },
    { kind: "collectionItineraries" },
    { id: "itin-1", kind: "itinerary" },
    { id: "itin-1", kind: "itinerary", surface: "published" },
  ]);
});

test("studio.itinerary.activate of an itinerary this studio deleted clears the slot and says so, whatever the cache still holds", async () => {
  const bus = studioToolBus();
  const held = fakeStudioCache();
  // A cache that states no `evict` marks an entry stale and keeps answering it until a read
  // replaces it.
  const cache: StudioCache = { get: held.get, invalidate: held.invalidate, set: held.set };
  held.seed({ id: "itin-1", kind: "itinerary" }, makeItinerary());
  held.seed({ id: "itin-2", kind: "itinerary" }, { ...makeItinerary(), id: "itin-2" });
  const ctx = makeApiCtx(["authenticated", "editor", "embedding"], cache);
  ctx.confirm = async () => true;
  await bus.dispatch(ctx, "studio.itinerary.activate", { itineraryId: "itin-2" });

  await bus.dispatch(ctx, "studio.itinerary.delete", { itineraryId: "itin-1" });
  const result = await bus.dispatch(ctx, "studio.itinerary.activate", { itineraryId: "itin-1" });

  expect(result).toEqual({
    data: { activated: false },
    ok: true,
    summary: "Cleared the active itinerary: itinerary itin-1 was deleted.",
  });
  expect(ctx.ui.getState().activeItinerary).toBeNull();

  // Another studio's store deleted nothing: the same id activates there.
  const other = makeApiCtx(["authenticated", "editor", "embedding"], cache);
  expect(await bus.dispatch(other, "studio.itinerary.activate", { itineraryId: "itin-1" })).toEqual(
    { data: { activated: true }, ok: true, summary: "Activated itinerary itin-1." },
  );
});

test("studio.itinerary.delete leaves the itinerary it deleted when the reader re-opened it while the request was out", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  cache.seed({ id: "itin-1", kind: "itinerary" }, makeItinerary());
  const url = fakeStudioUrlSeam();
  const ctx = makeApiCtx(["authenticated", "editor", "embedding"], cache);
  ctx.url = url;
  ctx.confirm = async () => true;
  ctx.ui.getState().setActiveItinerary(makeItinerary()); // active id is "itin-1"

  let settle: () => void = () => undefined;
  restSpies.deleteItinerary.mockImplementationOnce(
    () =>
      new Promise<undefined>((resolve) => {
        settle = () => resolve(undefined);
      }),
  );

  const deleting = bus.dispatch(ctx, "studio.itinerary.delete", { itineraryId: "itin-1" });
  await vi.waitFor(() => expect(restSpies.deleteItinerary).toHaveBeenCalledTimes(1));

  // The request is out and the itinerary still exists: the reader opens it again.
  await bus.dispatch(ctx, "studio.itinerary.activate", { itineraryId: "itin-1" });
  expect(ctx.ui.getState().activeItinerary?.id).toBe("itin-1");
  url.written.length = 0;

  settle();
  expect((await deleting).ok).toBe(true);

  // The server has deleted it, so its editor has nothing left to show.
  expect(ctx.ui.getState().activeItinerary).toBeNull();
  expect(url.written).toStrictEqual([{ itinerary_id: undefined }]);
});

test("studio.itinerary.delete answers ok and settles the map and the cache when the url write that leaves a re-opened itinerary throws", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  cache.seed({ id: "itin-1", kind: "itinerary" }, makeItinerary());
  const url = fakeStudioUrlSeam();
  const ctx = makeApiCtx(["authenticated", "editor", "embedding"], cache);
  ctx.url = url;
  ctx.confirm = async () => true;
  const map = fakeMapClient();
  ctx.map = map;
  ctx.ui.getState().setActiveItinerary(makeItinerary()); // active id is "itin-1"

  let settle: () => void = () => undefined;
  restSpies.deleteItinerary.mockImplementationOnce(
    () =>
      new Promise<undefined>((resolve) => {
        settle = () => resolve(undefined);
      }),
  );

  const deleting = bus.dispatch(ctx, "studio.itinerary.delete", { itineraryId: "itin-1" });
  await vi.waitFor(() => expect(restSpies.deleteItinerary).toHaveBeenCalledTimes(1));
  await bus.dispatch(ctx, "studio.itinerary.activate", { itineraryId: "itin-1" });

  // The host's router fails once the server has deleted the itinerary.
  url.write = () => {
    throw new Error("the router is gone");
  };
  settle();

  // The delete has landed: what the host's url does after it fails nothing, and the steps that
  // settle the studio around it still run.
  expect(await deleting).toEqual({ ok: true, summary: "Deleted itinerary itin-1." });
  expect(ctx.ui.getState().activeItinerary).toBeNull();
  expect(map.refreshItineraryTiles).toHaveBeenCalled();
  expect(cache.evicted).toContainEqual({ id: "itin-1", kind: "itinerary" });
  expect(cache.invalidated).toContainEqual({ kind: "itineraries" });
});

test.each(["zone", "create"] as const)(
  "studio.itinerary.delete leaves a %s surface opened over the itinerary the reader re-opened while the request was out",
  async (content) => {
    const bus = studioToolBus();
    const cache = fakeStudioCache();
    cache.seed({ id: "itin-1", kind: "itinerary" }, makeItinerary());
    const ctx = makeApiCtx(["authenticated", "editor", "embedding"], cache);
    ctx.confirm = async () => true;
    ctx.ui.getState().setActiveItinerary(makeItinerary()); // active id is "itin-1"

    let settle: () => void = () => undefined;
    restSpies.deleteItinerary.mockImplementationOnce(
      () =>
        new Promise<undefined>((resolve) => {
          settle = () => resolve(undefined);
        }),
    );

    const deleting = bus.dispatch(ctx, "studio.itinerary.delete", { itineraryId: "itin-1" });
    await vi.waitFor(() => expect(restSpies.deleteItinerary).toHaveBeenCalledTimes(1));

    // The request is out and the itinerary still exists: the reader opens it again, and a
    // surface over it.
    await bus.dispatch(ctx, "studio.itinerary.activate", { itineraryId: "itin-1" });
    ctx.ui.getState().setOpenContent(content);

    settle();
    expect((await deleting).ok).toBe(true);

    // The itinerary's detail is closed, and the surface over it is the reader's to close.
    expect(ctx.ui.getState().activeItinerary).toBeNull();
    expect(ctx.ui.getState().openContent).toBe(content);
  },
);

test("studio.itinerary.openForEdit whose record answers after the itinerary was deleted opens nothing and says it was deleted", async () => {
  const cache = fakeStudioCache();
  const bus = studioToolBus();
  const ctx = armCtx(bus, cache);
  ctx.confirm = async () => true;

  let answer: (itinerary: ItineraryWithDetails) => void = () => undefined;
  restSpies.fetchItineraryRecord.mockImplementation(
    () =>
      new Promise<ItineraryWithDetails>((resolve) => {
        answer = resolve;
      }),
  );

  // The reader asks for the itinerary, and deletes it from the list while its record loads.
  const opening = bus.dispatch(ctx, "studio.itinerary.openForEdit", { itineraryId: "itin-a" });
  await vi.waitFor(() => expect(restSpies.fetchItineraryRecord).toHaveBeenCalledTimes(1));
  expect((await bus.dispatch(ctx, "studio.itinerary.delete", { itineraryId: "itin-a" })).ok).toBe(
    true,
  );

  // The read was served before the delete and answers after it.
  answer({ ...makeItinerary(), id: "itin-a" });

  expect(await opening).toEqual({
    data: { opened: false },
    ok: true,
    summary: "Left the editor as it is: itinerary itin-a was deleted and was not opened.",
  });
  expect(ctx.ui.getState().activeItinerary).toBeNull();
  // The deleted record is not written back to the entry the delete dropped, and nothing is framed.
  expect(cache.get({ id: "itin-a", kind: "itinerary" })).toBeUndefined();
  expect(ctx.map?.fitBounds).not.toHaveBeenCalled();
});

test("a refused studio.itinerary.delete leaves the itinerary activable", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  cache.seed({ id: "itin-1", kind: "itinerary" }, makeItinerary());
  const ctx = makeApiCtx(["authenticated", "editor", "embedding"], cache);
  ctx.confirm = async () => true;
  restSpies.deleteItinerary.mockRejectedValueOnce(new Error("deleteItinerary: 409"));

  expect((await bus.dispatch(ctx, "studio.itinerary.delete", { itineraryId: "itin-1" })).ok).toBe(
    false,
  );

  expect(await bus.dispatch(ctx, "studio.itinerary.activate", { itineraryId: "itin-1" })).toEqual({
    data: { activated: true },
    ok: true,
    summary: "Activated itinerary itin-1.",
  });
});

test("studio.itinerary.delete is denied (and never deletes) when confirmation is refused", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.confirm = async () => false;
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const result = await bus.dispatch(ctx, "studio.itinerary.delete", { itineraryId: "itin-1" });

  expect(result.ok).toBe(false);
  expect(restSpies.deleteItinerary).not.toHaveBeenCalled();
  expect(ctx.ui.getState().activeItinerary?.id).toBe("itin-1");
});

test("studio.itinerary.delete carries its confirmation copy keys into the confirmation request", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());

  // Capture the request the bus builds, so the confirmation policy's path from the
  // tool definition through to ctx.confirm is covered: the acknowledge prompt rides
  // the nested `acknowledge`, and the title/body/confirm keys are flattened onto
  // the request for the confirm surface to resolve.
  const confirm = vi.fn(async () => true);
  ctx.confirm = confirm;

  await bus.dispatch(ctx, "studio.itinerary.delete", { itineraryId: "itin-1" });

  expect(confirm).toHaveBeenCalledWith(
    expect.objectContaining({
      acknowledge: expect.objectContaining({
        acknowledgeLabel: "confirm.deleteItineraryAcknowledge",
      }),
      confirmLabel: "confirm.delete",
      descriptionLabel: "confirm.deleteItinerary.body",
      name: "studio.itinerary.delete",
      titleLabel: "confirm.deleteItinerary.title",
    }),
  );
});

test("studio.itinerary.openForEdit loads the itinerary, sets it active, and frames it on the map", async () => {
  const itinerary = makeItinerary();
  restSpies.fetchItineraryRecord.mockResolvedValueOnce(itinerary);
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  // The orchestrator chains into studio.map.fitBoundsToSegment, an embed-capable
  // display verb, so the ctx carries the signed-in studio grant (authenticated +
  // the additive embed display peer), matching StudioProvider.
  const ctx = makeApiCtx(["authenticated", "embedding"], cache);
  // The orchestrator chains into studio.map.fitBoundsToSegment via the bus, so
  // expose the same bus as ctx.bus.
  ctx.bus = bus;

  const result = await bus.dispatch(ctx, "studio.itinerary.openForEdit", {
    itineraryId: "itin-1",
  });

  expect(result.ok).toBe(true);
  // The third argument is the optional `surface`, forwarded as `undefined` by
  // `restStudioPersistence`'s binding rather than omitted. Same call, spelled out: the seam
  // takes every parameter the function takes and passes each one on.
  expect(restSpies.fetchItineraryRecord).toHaveBeenCalledWith(
    fakeStudioClient(),
    "itin-1",
    undefined,
  );
  expect(ctx.ui.getState().activeItinerary?.id).toBe("itin-1");
  // Framing went through the existing fitBoundsToSegment seam, which read the
  // active itinerary and reached the spied fitBounds on the fake map.
  expect(ctx.map?.fitBounds).toHaveBeenCalled();
});

test("studio.itinerary.openForEdit seeds the detail cache before setting the active itinerary", async () => {
  const itinerary = makeItinerary();
  restSpies.fetchItineraryRecord.mockResolvedValueOnce(itinerary);
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = makeApiCtx(["authenticated"], cache);
  ctx.bus = bus;

  // The cache seed must land before the store mirror so the next activate
  // dispatch (driven by the route effect after navigation) reads the loaded
  // value instead of racing the still-pending fetch.
  const order: string[] = [];
  const seed = vi.spyOn(cache, "set").mockImplementation(() => {
    order.push("seed");
  });
  const setActive = vi.spyOn(ctx.ui.getState(), "setActiveItinerary");
  setActive.mockImplementation(() => {
    order.push("setActiveItinerary");
  });

  await bus.dispatch(ctx, "studio.itinerary.openForEdit", { itineraryId: "itin-1" });

  expect(seed).toHaveBeenCalledWith(
    { id: "itin-1", kind: "itinerary" },
    expect.objectContaining({ id: "itin-1" }),
  );
  expect(order).toEqual(["seed", "setActiveItinerary"]);
  // The slot is handed the record the open loaded, whatever the stubbed cache holds.
  expect(setActive).toHaveBeenCalledWith(expect.objectContaining({ id: "itin-1" }));
});

test("studio.itinerary.openForEdit activates the itinerary it loaded over a cache whose write is not readable at once", async () => {
  const cache = fakeStudioCache();
  const bus = studioToolBus();
  const ctx = armCtx(bus, cache);
  // A host's cache may apply a write later: the seam promises no read of it in the same turn.
  vi.spyOn(cache, "set").mockImplementation(() => undefined);
  restSpies.fetchItineraryRecord.mockResolvedValueOnce({ ...makeItinerary(), id: "itin-2" });

  const result = await bus.dispatch(ctx, "studio.itinerary.openForEdit", { itineraryId: "itin-2" });

  expect(result).toMatchObject({ data: { opened: true }, ok: true });
  expect(ctx.ui.getState().activeItinerary?.id).toBe("itin-2");
});

test("studio.itinerary.openForEdit asks the edit gate again once the itinerary has loaded", async () => {
  const cache = fakeStudioCache();
  const bus = studioToolBus();
  const ctx = armCtx(bus, cache);
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  let answer: (itinerary: ItineraryWithDetails) => void = () => undefined;
  restSpies.fetchItineraryRecord.mockImplementationOnce(
    () =>
      new Promise<ItineraryWithDetails>((resolve) => {
        answer = resolve;
      }),
  );

  const opening = bus.dispatch(ctx, "studio.itinerary.openForEdit", { itineraryId: "itin-2" });
  await vi.waitFor(() => expect(restSpies.fetchItineraryRecord).toHaveBeenCalledTimes(1));

  // An edit is armed on the open itinerary while the other one loads.
  ctx.ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });
  answer({ ...makeItinerary(), id: "itin-2" });
  const result = await opening;

  expect(result).toMatchObject({ code: "edit-in-progress", ok: false });
  expect(ctx.ui.getState().activeItinerary?.id).toBe("itin-1");
  expect(ctx.ui.getState().segmentEditSession?.segmentId).toBe("seg-a");
  // The open that was refused seeded nothing either.
  expect(cache.get({ id: "itin-2", kind: "itinerary" })).toBeUndefined();
});

test("studio.itinerary.openForEdit keeps the itinerary opened last when an earlier open answers after it", async () => {
  const cache = fakeStudioCache();
  const bus = studioToolBus();
  const ctx = armCtx(bus, cache);

  const answers = new Map<string, (itinerary: ItineraryWithDetails) => void>();
  restSpies.fetchItineraryRecord.mockImplementation(
    (_client: unknown, itineraryId: string) =>
      new Promise<ItineraryWithDetails>((resolve) => {
        answers.set(itineraryId, resolve);
      }),
  );

  const first = bus.dispatch(ctx, "studio.itinerary.openForEdit", { itineraryId: "itin-a" });
  const second = bus.dispatch(ctx, "studio.itinerary.openForEdit", { itineraryId: "itin-b" });
  await vi.waitFor(() => expect(answers.size).toBe(2));

  // The later open answers first, then the earlier one lands.
  answers.get("itin-b")?.({ ...makeItinerary(), id: "itin-b" });
  expect((await second).ok).toBe(true);
  answers.get("itin-a")?.({ ...makeItinerary(), id: "itin-a" });
  const superseded = await first;

  expect(ctx.ui.getState().activeItinerary?.id).toBe("itin-b");
  expect(superseded).toMatchObject({ data: { opened: false }, ok: true });
  // The superseded open framed nothing: the map was fitted for the open that stands, once.
  expect(ctx.map?.fitBounds).toHaveBeenCalledTimes(1);
});

test("studio.itinerary.openForEdit leaves the editor on an itinerary the reader activated while it loaded", async () => {
  const cache = fakeStudioCache();
  cache.seed({ id: "itin-b", kind: "itinerary" }, { ...makeItinerary(), id: "itin-b" });
  const bus = studioToolBus();
  const ctx = armCtx(bus, cache);

  let answer: (itinerary: ItineraryWithDetails) => void = () => undefined;
  restSpies.fetchItineraryRecord.mockImplementation(
    () =>
      new Promise<ItineraryWithDetails>((resolve) => {
        answer = resolve;
      }),
  );

  const opening = bus.dispatch(ctx, "studio.itinerary.openForEdit", { itineraryId: "itin-a" });
  await vi.waitFor(() => expect(restSpies.fetchItineraryRecord).toHaveBeenCalledTimes(1));

  // The open is out. The reader goes to another itinerary through the activation seam.
  await bus.dispatch(ctx, "studio.itinerary.activate", { itineraryId: "itin-b" });
  answer({ ...makeItinerary(), id: "itin-a" });
  const superseded = await opening;

  expect(ctx.ui.getState().activeItinerary?.id).toBe("itin-b");
  expect(superseded).toEqual({
    data: { opened: false },
    ok: true,
    summary: "Left the editor on the itinerary activated since: itinerary itin-a was not opened.",
  });
  expect(cache.get({ id: "itin-a", kind: "itinerary" })).toBeUndefined();
  expect(ctx.map?.fitBounds).not.toHaveBeenCalled();
});

test("studio.itinerary.openForEdit lands over an activation of the itinerary that was open, and over one of its own", async () => {
  const cache = fakeStudioCache();
  cache.seed({ id: "itin-b", kind: "itinerary" }, { ...makeItinerary(), id: "itin-b" });
  cache.seed({ id: "itin-a", kind: "itinerary" }, { ...makeItinerary(), id: "itin-a" });
  const bus = studioToolBus();
  const ctx = armCtx(bus, cache);
  await bus.dispatch(ctx, "studio.itinerary.activate", { itineraryId: "itin-b" });

  let answer: (itinerary: ItineraryWithDetails) => void = () => undefined;
  restSpies.fetchItineraryRecord.mockImplementation(
    () =>
      new Promise<ItineraryWithDetails>((resolve) => {
        answer = resolve;
      }),
  );

  const opening = bus.dispatch(ctx, "studio.itinerary.openForEdit", { itineraryId: "itin-a" });
  await vi.waitFor(() => expect(restSpies.fetchItineraryRecord).toHaveBeenCalledTimes(1));

  // A host's route effect fires the activation again for the itinerary that is open, as a
  // refetch makes it, and for the one being opened, as a url that moved first makes it.
  // Neither is the reader going elsewhere.
  await bus.dispatch(ctx, "studio.itinerary.activate", { itineraryId: "itin-b" });
  await bus.dispatch(ctx, "studio.itinerary.activate", { itineraryId: "itin-a" });
  answer({ ...makeItinerary(), id: "itin-a" });

  expect(await opening).toMatchObject({ data: { opened: true }, ok: true });
  expect(ctx.ui.getState().activeItinerary?.id).toBe("itin-a");
});

test("studio.itinerary.openForEdit lands when the reader activated another itinerary and then came back to the one it opens", async () => {
  const cache = fakeStudioCache();
  cache.seed({ id: "itin-b", kind: "itinerary" }, { ...makeItinerary(), id: "itin-b" });
  cache.seed({ id: "itin-a", kind: "itinerary" }, { ...makeItinerary(), id: "itin-a" });
  const bus = studioToolBus();
  const ctx = armCtx(bus, cache);

  let answer: (itinerary: ItineraryWithDetails) => void = () => undefined;
  restSpies.fetchItineraryRecord.mockImplementation(
    () =>
      new Promise<ItineraryWithDetails>((resolve) => {
        answer = resolve;
      }),
  );

  const opening = bus.dispatch(ctx, "studio.itinerary.openForEdit", { itineraryId: "itin-a" });
  await vi.waitFor(() => expect(restSpies.fetchItineraryRecord).toHaveBeenCalledTimes(1));

  // The open is out. The reader goes to another itinerary, then back to the one being opened:
  // the last thing asked of the editor is the itinerary this open loads.
  await bus.dispatch(ctx, "studio.itinerary.activate", { itineraryId: "itin-b" });
  await bus.dispatch(ctx, "studio.itinerary.activate", { itineraryId: "itin-a" });
  const fetched = { ...makeItinerary(), id: "itin-a", name: "Fetched" };
  answer(fetched);

  // The editor is on that itinerary, so the answer says it was opened, and the record the open
  // fetched is the one shown and framed.
  expect(await opening).toEqual({
    data: { opened: true },
    ok: true,
    summary: "Opened itinerary itin-a for edit.",
  });
  expect(ctx.ui.getState().activeItinerary?.name).toBe("Fetched");
  expect(cache.get({ id: "itin-a", kind: "itinerary" })).toBe(fetched);
  expect(ctx.map?.fitBounds).toHaveBeenCalledTimes(1);
});

test.each([
  [
    "an id the cache does not hold",
    "Cleared the active itinerary: itinerary itin-c is not loaded.",
  ],
  [
    "an itinerary this studio deleted",
    "Cleared the active itinerary: itinerary itin-c was deleted.",
  ],
] as const)(
  "studio.itinerary.openForEdit lands over an activation of %s, which activated nothing",
  async (which, cleared) => {
    const cache = fakeStudioCache();
    const bus = studioToolBus();
    const ctx = armCtx(bus, cache);
    ctx.confirm = async () => true;
    if (which === "an itinerary this studio deleted") {
      await bus.dispatch(ctx, "studio.itinerary.delete", { itineraryId: "itin-c" });
    }

    let answer: (itinerary: ItineraryWithDetails) => void = () => undefined;
    restSpies.fetchItineraryRecord.mockImplementation(
      () =>
        new Promise<ItineraryWithDetails>((resolve) => {
          answer = resolve;
        }),
    );

    const opening = bus.dispatch(ctx, "studio.itinerary.openForEdit", { itineraryId: "itin-a" });
    await vi.waitFor(() => expect(restSpies.fetchItineraryRecord).toHaveBeenCalledTimes(1));

    // The activation clears the slot and puts no itinerary in the editor: a leave, and not the
    // reader going to another itinerary.
    expect(await bus.dispatch(ctx, "studio.itinerary.activate", { itineraryId: "itin-c" })).toEqual(
      { data: { activated: false }, ok: true, summary: cleared },
    );
    answer({ ...makeItinerary(), id: "itin-a" });

    expect(await opening).toEqual({
      data: { opened: true },
      ok: true,
      summary: "Opened itinerary itin-a for edit.",
    });
    expect(ctx.ui.getState().activeItinerary?.id).toBe("itin-a");
  },
);

test("studio.itinerary.openForEdit clears a selection that names nothing in the itinerary it opens", async () => {
  const cache = fakeStudioCache();
  const bus = studioToolBus();
  const ctx = armCtx(bus, cache);
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().select({ id: "seg-a", kind: "segment" });
  const other: ItineraryWithDetails = {
    ...makeItinerary(),
    id: "itin-2",
    segments: [],
    waypoints: [],
  };
  restSpies.fetchItineraryRecord.mockResolvedValueOnce(other);

  const result = await bus.dispatch(ctx, "studio.itinerary.openForEdit", { itineraryId: "itin-2" });

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().activeItinerary?.id).toBe("itin-2");
  expect(ctx.ui.getState().selection).toBeNull();
});

test("studio.itinerary.openForEdit fails when no api seam is wired", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "embedding"]);
  ctx.bus = bus;

  const result = await bus.dispatch(ctx, "studio.itinerary.openForEdit", {
    itineraryId: "itin-1",
  });

  expect(result).toMatchObject({ ok: false });
  expect(restSpies.fetchItineraryRecord).not.toHaveBeenCalled();
});

test("studio.itinerary.openForEdit fails when the tool bus is unavailable", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated"], fakeStudioCache());
  // ctx.bus deliberately left unset

  const result = await bus.dispatch(ctx, "studio.itinerary.openForEdit", {
    itineraryId: "itin-1",
  });

  expect(result).toMatchObject({ ok: false });
  expect(restSpies.fetchItineraryRecord).not.toHaveBeenCalled();
});

test("studio.itinerary.openForEdit is refused with edit-in-progress while a different itinerary is being edited", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated"], fakeStudioCache());
  ctx.bus = bus;
  // An itinerary is open with an armed segment edit; opening a DIFFERENT one
  // would tear that edit down via the activate seam.
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });

  const result = await bus.dispatch(ctx, "studio.itinerary.openForEdit", { itineraryId: "itin-2" });

  expect(result.ok).toBe(false);
  if (!result.ok) {
    expect(result.error).toMatch(/edit-in-progress/);
  }
  // No fetch fired, the edit + active itinerary stay intact.
  expect(restSpies.fetchItineraryRecord).not.toHaveBeenCalled();
  expect(ctx.ui.getState().segmentEditSession?.segmentId).toBe("seg-a");
  expect(ctx.ui.getState().activeItinerary?.id).toBe("itin-1");
});

test("studio.itinerary.openForEdit is refused with edit-in-progress while a zone is being created with no itinerary open, and the zone session stands", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated"], fakeStudioCache());
  ctx.bus = bus;
  // The reader creates a zone from the list: no itinerary is open behind it.
  ctx.ui
    .getState()
    .beginZoneEdit({ intent: "create", level: "warning", mode: "polygon", zoneId: "zone-new" });

  const result = await bus.dispatch(ctx, "studio.itinerary.openForEdit", { itineraryId: "itin-2" });

  expect(result).toEqual({ code: "edit-in-progress", error: "edit-in-progress: zone", ok: false });
  expect(restSpies.fetchItineraryRecord).not.toHaveBeenCalled();
  expect(ctx.ui.getState().zoneEditSession).not.toBeNull();
  expect(ctx.ui.getState().activeItinerary).toBeNull();
});

test("studio.itinerary.openForEdit is refused with edit-in-progress over an armed edit of an import draft with no itinerary behind", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated"], fakeStudioCache());
  ctx.bus = bus;
  openImportDraft(ctx);
  ctx.ui.getState().beginSegmentEdit({ mode: "linestring", segmentId: "0" });

  const result = await bus.dispatch(ctx, "studio.itinerary.openForEdit", { itineraryId: "itin-2" });

  expect(result).toMatchObject({ code: "edit-in-progress", ok: false });
  expect(restSpies.fetchItineraryRecord).not.toHaveBeenCalled();
  expect(ctx.ui.getState().segmentEditSession?.segmentId).toBe("0");
});

test("studio.itinerary.openForEdit allows re-opening the SAME active itinerary while an edit is open", async () => {
  const itinerary = makeItinerary();
  restSpies.fetchItineraryRecord.mockResolvedValueOnce(itinerary);
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated"], fakeStudioCache());
  ctx.bus = bus;
  ctx.ui.getState().setActiveItinerary(itinerary);
  ctx.ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });

  const result = await bus.dispatch(ctx, "studio.itinerary.openForEdit", { itineraryId: "itin-1" });

  expect(result.ok).toBe(true);
  // The third argument is the optional `surface`, forwarded as `undefined` by
  // `restStudioPersistence`'s binding rather than omitted. Same call, spelled out: the seam
  // takes every parameter the function takes and passes each one on.
  expect(restSpies.fetchItineraryRecord).toHaveBeenCalledWith(
    fakeStudioClient(),
    "itin-1",
    undefined,
  );
});

test("studio.itinerary.activate tears down an in-flight waypoint authoring session when the active itinerary changes", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor", "embedding"], fakeStudioCache());

  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginWaypointEdit({
    initialColor: "#1971c2",
    initialIcon: "map-pin",
    initialLngLat: null,
    initialName: "",
    intent: "create",
    mode: "point",
    waypointId: "wp-new",
  });
  expect(ctx.ui.getState().waypointEditSession).not.toBeNull();

  // A switch to a different (null here) itinerary fires the teardown; the
  // cache miss makes the resolved id null, distinct from the current itin-1.
  await bus.dispatch(ctx, "studio.itinerary.activate", { itineraryId: null });

  expect(ctx.ui.getState().waypointEditSession).toBeNull();
  expect(ctx.map?.endWaypointEdit).toHaveBeenCalled();
});

test("studio.itinerary.activate keeps an active waypoint session when re-activating the same itinerary", async () => {
  // The cache resolution fires the activate effect a second time after a hit;
  // a same-id re-activate must NOT tear down the in-flight session, the same
  // invariant the segment edit teardown follows.
  const bus = studioToolBus();
  const itinerary = makeItinerary();
  const cache = fakeStudioCache();
  cache.seed({ id: "itin-1", kind: "itinerary" }, itinerary);
  const ctx: StudioToolContext = {
    api: {
      cache,
      client: fakeStudioClient(),
      persistence: restStudioPersistence(fakeStudioClient()),
    },
    capabilities: new Set(["authenticated", "embedding"]),
    map: fakeMapClient(),
    saveFile: inertStudioSaveFile,
    ui: createUiStore(),
    viewer: fakeViewer(),
  };
  ctx.ui.getState().setActiveItinerary(itinerary);
  ctx.ui.getState().beginWaypointEdit({
    initialColor: "#1971c2",
    initialIcon: "map-pin",
    initialLngLat: null,
    initialName: "",
    intent: "create",
    mode: "poi-pick",
    waypointId: "wp-new",
  });
  const sessionBefore = ctx.ui.getState().waypointEditSession;

  await bus.dispatch(ctx, "studio.itinerary.activate", { itineraryId: "itin-1" });

  expect(ctx.ui.getState().waypointEditSession).toBe(sessionBefore);
  expect(ctx.map?.endWaypointEdit).not.toHaveBeenCalled();
});

test("an itinerary write that landed answers ok when the cache fails to mark its listing stale", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  cache.invalidate = async () => {
    throw new Error("the listing could not be read again");
  };
  const ctx = makeApiCtx(["authenticated", "editor"], cache);
  ctx.confirm = async () => true;
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  restSpies.updateItinerary.mockResolvedValueOnce({ ...makeItinerary(), is_private: false });

  // The server has confirmed both by the time the cache is told. Reported as their failure, the
  // cache's fault would send a retry of a delete at an itinerary that is gone.
  const updated = await bus.dispatch(ctx, "studio.itinerary.update", {
    isPrivate: false,
    itineraryId: "itin-1",
  });
  const deleted = await bus.dispatch(ctx, "studio.itinerary.delete", { itineraryId: "itin-1" });

  expect(updated).toEqual({ ok: true, summary: "Set itinerary itin-1 to public." });
  expect(deleted).toEqual({ ok: true, summary: "Deleted itinerary itin-1." });
  expect(ctx.ui.getState().activeItinerary).toBeNull();
});
