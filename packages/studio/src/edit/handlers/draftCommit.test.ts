import { beforeEach, expect, test, vi } from "vite-plus/test";

import type { ItineraryWithDetails } from "@mountaya/client";
import { createMapClientSpy } from "@mountaya/elements/testing";

import { fakeStudioClient } from "../../../test/clientTestHelpers.js";
import { createUiStore } from "../../chrome/stores/uiStore.js";
import { restStudioPersistence } from "../../data/rules/persistence.js";
import type { ItineraryDraft } from "../../itinerary/rules/import.js";
import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";
import { fakeStudioCache, fakeViewer } from "../../testing/studio.js";
import { fakeStudioUrlSeam } from "../../testing/urlSeam.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import { persistItineraryDraft } from "./draftCommit.js";
import { editInProgressError, guardEditBegin, guardEditorTaken } from "./editLock.js";

// persistItineraryDraft posts through confirmItineraryImport and (best-effort)
// attaches via addItineraryToCollection, both adapter fns bound at module
// load. Stub just those while keeping the real resources the
// helper invalidates/seeds against, so a test asserts the persisted write and the
// cache moves without a network call. vi.hoisted lifts the spies above the mock.
const restSpies = vi.hoisted(() => ({
  addItineraryToCollection: vi.fn(
    async (
      _config: { baseUrl: string },
      _collectionId: string,
      _itineraryIds: string[],
    ): Promise<void> => undefined,
  ),
  confirmItineraryImport: vi.fn(),
}));

vi.mock("../../collections/handlers/restCollections.js", async () => {
  const actual = await vi.importActual<typeof import("../../collections/handlers/collections.js")>(
    "../../collections/handlers/restCollections.js",
  );

  return { ...actual, addItineraryToCollection: restSpies.addItineraryToCollection };
});

vi.mock("../../itinerary/handlers/restItineraryImport.js", async () => {
  const actual = await vi.importActual<
    typeof import("../../itinerary/handlers/itineraryImport.js")
  >("../../itinerary/handlers/restItineraryImport.js");

  return { ...actual, confirmItineraryImport: restSpies.confirmItineraryImport };
});

/**
 * emptyDraft is a schema-valid draft with no segments or waypoints: enough for
 * the commit, which only forwards it to draftToConfirmParams; the segment/waypoint
 * projection is exercised by the import tool's own tests.
 */
const emptyDraft = (): ItineraryDraft => ({
  activityId: "act-1",
  segments: [],
  waypoints: [],
});

/** createdItinerary is the fully-shaped itinerary the confirm endpoint echoes back. */
const createdItinerary = (): ItineraryWithDetails => ({
  activity_id: "act-1",
  ascent: 420,
  count: { groups: 0, segments: 0, waypoints: 0 },
  created_at: new Date("2024-01-01T00:00:00Z"),
  created_by: { id: "user-1" },
  description: null,
  distance: 12500,
  groups: [],
  has_unpublished_changes: false,
  id: "itin-created",
  is_private: false,
  is_verified: false,
  name: "Imported loop",
  organization_id: "org-1",
  published_at: null,
  revision: 1,
  etag: '"d1"',
  segments: [],
  status: "draft",
  updated_at: new Date("2024-01-01T00:00:00Z"),
  waypoints: [],
});

/**
 * setup wires a ctx with the persistence seam, a signed-in user, a map spy, and a
 * recording URL seam. The caller opens whichever draft session it wants before invoking
 * persist, so the close path under test targets the right slot.
 */
const setup = () => {
  const cache = fakeStudioCache();
  const map = createMapClientSpy(vi.fn);
  const url = fakeStudioUrlSeam();
  const ui = createUiStore();
  const viewer = fakeViewer();
  viewer.setUserId("user-1");

  const ctx: StudioToolContext = {
    api: {
      cache,
      client: fakeStudioClient(),
      persistence: restStudioPersistence(fakeStudioClient()),
    },
    capabilities: new Set(["authenticated", "editor"]),
    map,
    saveFile: inertStudioSaveFile,
    ui,
    url,
    viewer,
  };

  return { cache, ctx, map, ui, url };
};

beforeEach(() => {
  restSpies.confirmItineraryImport.mockReset();
  restSpies.confirmItineraryImport.mockResolvedValue(createdItinerary());
  restSpies.addItineraryToCollection.mockReset();
  restSpies.addItineraryToCollection.mockResolvedValue(undefined);
});

test("persistItineraryDraft throws when no persistence seam is wired", async () => {
  const ctx: StudioToolContext = {
    capabilities: new Set(["authenticated"]),
    map: null,
    saveFile: inertStudioSaveFile,
    ui: createUiStore(),
    viewer: fakeViewer(),
  };

  await expect(
    persistItineraryDraft(ctx, {
      activityId: "act-1",
      collectionIds: [],
      draft: emptyDraft(),
      isPrivate: true,
      name: "My loop",
      organizationId: null,
      session: "import",
    }),
  ).rejects.toThrow("persist draft: no persistence seam");
});

test("persistItineraryDraft posts the projected confirm params and returns the created id", async () => {
  const { ctx } = setup();
  ctx.ui.getState().openImport("gpx");

  const result = await persistItineraryDraft(ctx, {
    activityId: "act-1",
    collectionIds: [],
    draft: emptyDraft(),
    isPrivate: true,
    name: "My loop",
    organizationId: null,
    session: "import",
  });

  expect(result).toEqual({ failedCollectionIds: [], itineraryId: "itin-created" });
  // The draft is projected to the wire confirm params (name/activity/privacy fold
  // in) and posted against the wired config.
  expect(restSpies.confirmItineraryImport).toHaveBeenCalledWith(
    fakeStudioClient(),
    expect.objectContaining({
      activity_id: "act-1",
      is_private: true,
      name: "My loop",
    }),
  );
});

test("persistItineraryDraft omits organization_id when none is chosen so the backend defaults to the auth org", async () => {
  const { ctx } = setup();
  ctx.ui.getState().openImport("gpx");

  await persistItineraryDraft(ctx, {
    activityId: "act-1",
    collectionIds: [],
    draft: emptyDraft(),
    isPrivate: true,
    name: "My loop",
    organizationId: null,
    session: "import",
  });

  // The spy is untyped, so what it was handed is read as it arrived and asserted on as a value.
  const params: unknown = restSpies.confirmItineraryImport.mock.calls[0]?.[1];
  expect(params).toMatchObject({ name: "My loop" });
  expect(params).not.toHaveProperty("organization_id");
});

test("persistItineraryDraft sends the chosen organization_id when one is supplied", async () => {
  const { ctx } = setup();
  ctx.ui.getState().openImport("gpx");

  await persistItineraryDraft(ctx, {
    activityId: "act-1",
    collectionIds: [],
    draft: emptyDraft(),
    isPrivate: true,
    name: "My loop",
    organizationId: "org-7",
    session: "import",
  });

  expect(restSpies.confirmItineraryImport).toHaveBeenCalledWith(
    fakeStudioClient(),
    expect.objectContaining({ organization_id: "org-7" }),
  );
});

test("persistItineraryDraft activates the created itinerary, clears the selection, and seeds its detail cache", async () => {
  const { cache, ctx } = setup();
  ctx.ui.getState().openImport("gpx");
  ctx.ui.getState().select({ id: "seg-prior", kind: "segment" });

  await persistItineraryDraft(ctx, {
    activityId: "act-1",
    collectionIds: [],
    draft: emptyDraft(),
    isPrivate: true,
    name: "My loop",
    organizationId: null,
    session: "import",
  });

  // The created itinerary becomes active and the prior selection is cleared so the
  // editor opens itinerary-wide on the new entry.
  expect(ctx.ui.getState().activeItinerary?.id).toBe("itin-created");
  expect(ctx.ui.getState().selection).toBeNull();
  // The grouped sidenav listing is refreshed and the detail cache is seeded with
  // the same value the store already holds, so the activation effect does not race
  // the resolving query.
  expect(cache.invalidated).toEqual([{ kind: "itineraries" }]);
  expect(cache.written).toEqual([
    {
      key: { id: "itin-created", kind: "itinerary" },
      value: expect.objectContaining({ id: "itin-created" }),
    },
  ]);
});

test("persistItineraryDraft tears down the map preview, busts the tile source, and navigates to the new itinerary", async () => {
  const { ctx, map, url } = setup();
  ctx.ui.getState().openImport("gpx");

  await persistItineraryDraft(ctx, {
    activityId: "act-1",
    collectionIds: [],
    draft: emptyDraft(),
    isPrivate: true,
    name: "My loop",
    organizationId: null,
    session: "import",
  });

  // The non-persisted preview is cleared and the combined tile source is busted so
  // the new route paints at the current camera without a pan/zoom.
  expect(map.setItineraryPreview).toHaveBeenCalledWith(null);
  expect(map.refreshItineraryTiles).toHaveBeenCalled();
  // The editor opens on the created itinerary, clearing the create flag.
  expect(url.written).toContainEqual({ creating: undefined, itinerary_id: "itin-created" });
});

test("persistItineraryDraft closes the import session when an import is committed", async () => {
  const { ctx } = setup();
  ctx.ui.getState().openImport("gpx");
  ctx.ui.getState().setImportDraft(emptyDraft());

  await persistItineraryDraft(ctx, {
    activityId: "act-1",
    collectionIds: [],
    draft: emptyDraft(),
    isPrivate: true,
    name: "My loop",
    organizationId: null,
    session: "import",
  });

  expect(ctx.ui.getState().importSession).toBeNull();
});

test("persistItineraryDraft closes the suggest session when a suggestion is committed", async () => {
  const { ctx } = setup();
  ctx.ui.getState().openSuggest();

  await persistItineraryDraft(ctx, {
    activityId: "act-1",
    collectionIds: [],
    draft: emptyDraft(),
    isPrivate: true,
    name: "My loop",
    organizationId: null,
    session: "suggest",
  });

  expect(ctx.ui.getState().suggestSession).toBeNull();
});

test("persistItineraryDraft attaches the chosen collections and reports none failed on success", async () => {
  const { ctx } = setup();
  ctx.ui.getState().openImport("gpx");

  const result = await persistItineraryDraft(ctx, {
    activityId: "act-1",
    collectionIds: ["col-1", "col-2"],
    draft: emptyDraft(),
    isPrivate: true,
    name: "My loop",
    organizationId: null,
    session: "import",
  });

  expect(result.failedCollectionIds).toEqual([]);
  expect(restSpies.addItineraryToCollection).toHaveBeenCalledWith(fakeStudioClient(), "col-1", [
    "itin-created",
  ]);
  expect(restSpies.addItineraryToCollection).toHaveBeenCalledWith(fakeStudioClient(), "col-2", [
    "itin-created",
  ]);
});

test("persistItineraryDraft rides a failed collection attach back in the result without failing the commit", async () => {
  const { ctx } = setup();
  ctx.ui.getState().openImport("gpx");
  // The second collection rejects; the commit still succeeds and the failure rides
  // back in failedCollectionIds rather than throwing.
  restSpies.addItineraryToCollection.mockImplementation(async (_config, collectionId: string) => {
    if (collectionId === "col-2") {
      throw new Error("forbidden");
    }
  });

  const result = await persistItineraryDraft(ctx, {
    activityId: "act-1",
    collectionIds: ["col-1", "col-2"],
    draft: emptyDraft(),
    isPrivate: true,
    name: "My loop",
    organizationId: null,
    session: "import",
  });

  expect(result.itineraryId).toBe("itin-created");
  expect(result.failedCollectionIds).toEqual(["col-2"]);
});

test("persistItineraryDraft propagates a confirm failure to the caller's catch", async () => {
  const { ctx } = setup();
  ctx.ui.getState().openImport("gpx");
  restSpies.confirmItineraryImport.mockRejectedValue(new Error("server rejected"));

  await expect(
    persistItineraryDraft(ctx, {
      activityId: "act-1",
      collectionIds: [],
      draft: emptyDraft(),
      isPrivate: true,
      name: "My loop",
      organizationId: null,
      session: "import",
    }),
  ).rejects.toThrow("server rejected");
});

test("persistItineraryDraft leaves the body slot to a surface that is not the committed session's", async () => {
  const { ctx } = setup();
  // The co-pilot's suggest session takes no surface, and a zone surface shows.
  ctx.ui.getState().openSuggest();
  ctx.ui.getState().stageSuggestDraft(emptyDraft());
  ctx.ui.getState().setOpenContent("zone");

  await persistItineraryDraft(ctx, {
    activityId: "act-1",
    collectionIds: [],
    draft: emptyDraft(),
    isPrivate: true,
    name: "My loop",
    organizationId: null,
    session: "suggest",
  });

  expect(ctx.ui.getState().suggestSession).toBeNull();
  expect(ctx.ui.getState().openContent).toBe("zone");
});

test("persistItineraryDraft ends the edit armed while the committed session's surface shows, and no other", async () => {
  const shown = setup().ctx;
  shown.ui.getState().openImport("gpx");
  shown.ui.getState().stageImportDraft(emptyDraft());
  shown.ui.getState().setOpenContent("import");
  shown.ui.getState().beginSegmentEdit({ mode: "linestring", segmentId: "0" });
  const kept = setup().ctx;
  kept.ui.getState().openImport("gpx");
  kept.ui.getState().stageImportDraft(emptyDraft());
  kept.ui.getState().setOpenContent("zone");
  kept.ui.getState().beginZoneEdit({
    intent: "edit",
    level: "info",
    mode: "polygon",
    zoneId: "zone-a",
  });

  for (const ctx of [shown, kept]) {
    await persistItineraryDraft(ctx, {
      activityId: "act-1",
      collectionIds: [],
      draft: emptyDraft(),
      isPrivate: true,
      name: "My loop",
      organizationId: null,
      session: "import",
    });
  }

  // The edit of the draft ends with the draft. The zone's session belongs to the surface that
  // shows, which the commit leaves as it is.
  expect(shown.ui.getState().segmentEditSession).toBeNull();
  expect(kept.ui.getState().zoneEditSession?.zoneId).toBe("zone-a");
});

test("persistItineraryDraft answers the created itinerary and closes the draft when the listing's eviction fails", async () => {
  const { cache, ctx } = setup();
  ctx.ui.getState().openImport("gpx");
  ctx.ui.getState().stageImportDraft(emptyDraft());
  ctx.ui.getState().setOpenContent("import");
  // The create has landed by the time the cache is told, and a cache that fails to evict says
  // nothing about it.
  cache.invalidate = async () => {
    throw new Error("the listing could not be read again");
  };

  const result = await persistItineraryDraft(ctx, {
    activityId: "act-1",
    collectionIds: [],
    draft: emptyDraft(),
    isPrivate: true,
    name: "My loop",
    organizationId: null,
    session: "import",
  });

  // Reported as a failure, the draft would stay open and a retry would create it twice.
  expect(result).toEqual({ failedCollectionIds: [], itineraryId: "itin-created" });
  expect(restSpies.confirmItineraryImport).toHaveBeenCalledTimes(1);
  expect(ctx.ui.getState().importSession).toBeNull();
  expect(ctx.ui.getState().activeItinerary?.id).toBe("itin-created");
  expect(cache.get({ id: "itin-created", kind: "itinerary" })).toBeDefined();
});

test("persistItineraryDraft refuses a begin on the surface the reader moved to while the create was out, and leaves that surface", async () => {
  const { ctx } = setup();
  let land: (created: ItineraryWithDetails) => void = () => undefined;
  restSpies.confirmItineraryImport.mockReturnValue(
    new Promise<ItineraryWithDetails>((resolve) => {
      land = resolve;
    }),
  );
  ctx.ui.getState().openImport("gpx");
  ctx.ui.getState().stageImportDraft(emptyDraft());
  ctx.ui.getState().setOpenContent("import");

  const committed = persistItineraryDraft(ctx, {
    activityId: "act-1",
    collectionIds: [],
    draft: emptyDraft(),
    isPrivate: true,
    name: "My loop",
    organizationId: null,
    session: "import",
  });
  // The request is out. The reader opens a zone and reaches to reshape it: the commit holds the
  // editor, so the begin every zone verb reads is refused.
  ctx.ui.getState().setOpenContent("zone");
  expect(guardEditBegin(ctx.ui.getState(), { kind: "zone", zoneId: "zone-a" })).toEqual(
    editInProgressError("create"),
  );
  land(createdItinerary());

  await expect(committed).resolves.toEqual({
    failedCollectionIds: [],
    itineraryId: "itin-created",
  });
  // The commit closes the session it committed and the created itinerary takes the editor. The
  // slot shows another surface by now, which is not the commit's to free.
  expect(ctx.ui.getState().importSession).toBeNull();
  expect(ctx.ui.getState().openContent).toBe("zone");
  expect(ctx.ui.getState().activeItinerary?.id).toBe("itin-created");
  expect(ctx.ui.getState().editorReservation).toBeNull();
});

test("persistItineraryDraft posts the draft it was handed, whatever the session staged while the create was out", async () => {
  const { ctx } = setup();
  let land: (created: ItineraryWithDetails) => void = () => undefined;
  restSpies.confirmItineraryImport.mockReturnValue(
    new Promise<ItineraryWithDetails>((resolve) => {
      land = resolve;
    }),
  );
  ctx.ui.getState().openImport("gpx");
  ctx.ui.getState().stageImportDraft(emptyDraft());
  ctx.ui.getState().setOpenContent("import");

  const committed = persistItineraryDraft(ctx, {
    activityId: "act-1",
    collectionIds: [],
    draft: emptyDraft(),
    isPrivate: true,
    name: "My loop",
    organizationId: null,
    session: "import",
  });
  // The form goes on being typed in while the request is out: none of it reaches the wire.
  ctx.ui.getState().setImportName("Renamed since");
  ctx.ui.getState().setImportPrivate(false);
  land(createdItinerary());
  await committed;

  expect(restSpies.confirmItineraryImport).toHaveBeenCalledTimes(1);
  expect(restSpies.confirmItineraryImport).toHaveBeenCalledWith(
    fakeStudioClient(),
    expect.objectContaining({ is_private: true, name: "My loop" }),
  );
});

/**
 * heldDraftCreate answers the create with a promise the case lands by hand, so the case acts while
 * the request is out.
 */
const heldDraftCreate = (): ((created: ItineraryWithDetails) => void) => {
  let land: (created: ItineraryWithDetails) => void = () => undefined;
  restSpies.confirmItineraryImport.mockReturnValue(
    new Promise<ItineraryWithDetails>((resolve) => {
      land = resolve;
    }),
  );

  return (created) => land(created);
};

test.each([["import"], ["suggest"]] as const)(
  "persistItineraryDraft holds the %s session while its create is out, and releases it as the create lands",
  async (session) => {
    const { ctx } = setup();
    const land = heldDraftCreate();
    if (session === "import") {
      ctx.ui.getState().openImport("gpx");
      ctx.ui.getState().stageImportDraft(emptyDraft());
    } else {
      ctx.ui.getState().openSuggest();
      ctx.ui.getState().stageSuggestDraft(emptyDraft());
    }
    ctx.ui.getState().setOpenContent(session);

    const committed = persistItineraryDraft(ctx, {
      activityId: "act-1",
      collectionIds: [],
      draft: emptyDraft(),
      isPrivate: true,
      name: "First",
      organizationId: null,
      session,
    });

    expect(ctx.ui.getState().editorReservation).toEqual({ kind: "create", session });

    land(createdItinerary());
    await committed;

    expect(ctx.ui.getState().editorReservation).toBeNull();
    expect(ctx.ui.getState().activeItinerary?.id).toBe("itin-created");
    expect(ctx.ui.getState().openContent).toBeNull();
  },
);

test("a begin while a draft's commit is out is refused with edit-in-progress: create, and the created itinerary takes the editor", async () => {
  const { cache, ctx, url } = setup();
  const land = heldDraftCreate();
  const behind = { ...createdItinerary(), id: "itin-behind" };
  ctx.ui.getState().setActiveItinerary(behind);
  ctx.ui.getState().openImport("gpx");
  ctx.ui.getState().stageImportDraft(emptyDraft());
  ctx.ui.getState().setOpenContent("import");

  const committed = persistItineraryDraft(ctx, {
    activityId: "act-1",
    collectionIds: [],
    draft: emptyDraft(),
    isPrivate: true,
    name: "My loop",
    organizationId: null,
    session: "import",
  });
  // The slot stops showing the surface while the session stands, and the reader reaches for a
  // segment of the itinerary behind it: the commit holds the editor, so the begin and every
  // switch are refused.
  ctx.ui.getState().setOpenContent(null);
  expect(guardEditBegin(ctx.ui.getState(), { kind: "linestring", segmentId: "seg-a" })).toEqual(
    editInProgressError("create"),
  );
  expect(guardEditorTaken(ctx.ui.getState())).toEqual(editInProgressError("create"));
  land(createdItinerary());

  const answer = await committed;

  // The itinerary is created, the commit's own session closes, and the created itinerary takes
  // the editor.
  expect(answer).toEqual({ failedCollectionIds: [], itineraryId: "itin-created" });
  expect(ctx.ui.getState().importSession).toBeNull();
  expect(ctx.ui.getState().activeItinerary?.id).toBe("itin-created");
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
  expect(url.written).toEqual([{ creating: undefined, itinerary_id: "itin-created" }]);
  expect(cache.invalidated).toEqual([{ kind: "itineraries" }]);
  // The hold ends with the request.
  expect(guardEditorTaken(ctx.ui.getState())).toBeNull();
});

test("persistItineraryDraft releases the editor when its POST fails", async () => {
  const { ctx } = setup();
  restSpies.confirmItineraryImport.mockRejectedValueOnce(new Error("the server is down"));
  ctx.ui.getState().openImport("gpx");
  ctx.ui.getState().stageImportDraft(emptyDraft());

  await expect(
    persistItineraryDraft(ctx, {
      activityId: "act-1",
      collectionIds: [],
      draft: emptyDraft(),
      isPrivate: true,
      name: "My loop",
      organizationId: null,
      session: "import",
    }),
  ).rejects.toThrow("the server is down");
  expect(ctx.ui.getState().editorReservation).toBeNull();
});

test("a seam that answers a rejected promise as the create lands leaves none unhandled", async () => {
  const seams = setup();
  const { ctx } = seams;
  ctx.ui.getState().openImport("gpx");
  ctx.ui.getState().stageImportDraft(emptyDraft());
  ctx.ui.getState().setOpenContent("import");
  const unhandled: string[] = [];
  // Node hands a rejection's reason on as it was thrown, so it is read as text at once.
  const onUnhandled = (reason: unknown): void => {
    unhandled.push(String(reason));
  };
  process.on("unhandledRejection", onUnhandled);
  // A host's cache whose set is asynchronous, which the seam's member lets through.
  seams.cache.set = () => Promise.reject(new Error("the entry could not be written"));

  const result = await persistItineraryDraft(ctx, {
    activityId: "act-1",
    collectionIds: ["col-1"],
    draft: emptyDraft(),
    isPrivate: true,
    name: "My loop",
    organizationId: null,
    session: "import",
  });
  // An unhandled rejection is reported on a later turn of the event loop.
  await new Promise((resolve) => setTimeout(resolve, 20));
  process.off("unhandledRejection", onUnhandled);

  expect(result).toEqual({ failedCollectionIds: [], itineraryId: "itin-created" });
  expect(unhandled).toEqual([]);
});
