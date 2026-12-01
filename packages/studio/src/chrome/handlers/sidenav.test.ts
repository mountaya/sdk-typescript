import { expect, test, vi } from "vite-plus/test";

import type { ItineraryWithDetails, Zone } from "@mountaya/client";
import { createMapClientStub } from "@mountaya/elements/testing";

import { isConfirmationWithheld } from "../../bus/rules/confirmation.js";
import type { ConfirmationRequest } from "../../bus/rules/types.js";
import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";
import { failureAlertFor } from "../../strings/rules/failureAlert.js";
import { studioStrings } from "../../strings/rules/studioCopy.js";
import { fakeViewer, studioToolBus } from "../../testing/studio.js";
import { fakeStudioUrlSeam } from "../../testing/urlSeam.js";
import type { StudioCapability } from "../../viewer/rules/capabilities.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import type { StudioUrlSeam } from "../../viewer/rules/url.js";
import { sidenavToolContracts } from "../contracts/sidenav.js";
import { createUiStore } from "../stores/uiStore.js";

/**
 * touchArmed changes whatever edit is armed, as a reader's gesture would: a leave asks about a
 * change, never about an editor that is merely open.
 */
const touchArmed = (ctx: StudioToolContext): void => {
  const state = ctx.ui.getState();
  if (state.segmentEditSession !== null) {
    state.pushSegmentDraft({
      geometries: [
        {
          coordinates: [
            [6.4, 45.4],
            [6.41, 45.41],
          ],
          type: "LineString",
        },
      ],
      type: "GeometryCollection",
    });
  }
  if (state.waypointEditSession !== null) {
    state.pushWaypointDraft({ ...state.waypointEditSession.draft, lngLat: [6.4, 45.4] });
  }
  if (state.zoneEditSession !== null) {
    state.pushZoneDraft({
      coordinates: [
        [
          [6.4, 45.4],
          [6.6, 45.4],
          [6.6, 45.6],
          [6.4, 45.4],
        ],
      ],
      type: "Polygon",
    });
  }
};

const makeCtx = (
  capabilities: StudioCapability[] = ["authenticated"],
  url?: StudioUrlSeam,
  confirm?: StudioToolContext["confirm"],
): StudioToolContext => ({
  capabilities: new Set(capabilities),
  confirm,
  map: null,
  saveFile: inertStudioSaveFile,
  ui: createUiStore(),
  url,
  viewer: fakeViewer(),
});

const makeItinerary = (): ItineraryWithDetails => ({
  activity_id: "activity-1",
  ascent: null,
  count: { groups: 0, segments: 0, waypoints: 0 },
  created_at: new Date("2024-01-01T00:00:00Z"),
  created_by: { id: "user-1" },
  description: null,
  distance: null,
  groups: [],
  has_unpublished_changes: false,
  id: "it-1",
  is_private: true,
  is_verified: false,
  name: "Test itinerary",
  organization_id: "org-1",
  published_at: null,
  revision: 1,
  etag: '"d1"',
  segments: [],
  status: "draft",
  updated_at: new Date("2024-01-01T00:00:00Z"),
  waypoints: [],
});

const makeZone = (): Zone => ({
  created_at: new Date("2024-01-01T00:00:00Z"),
  created_by: { id: "user-1" },
  description: "Test zone",
  end_at: null,
  etag: '"d1"',
  geojson: {
    geometry: { coordinates: [[]], type: "Polygon" },
    properties: {},
    type: "Feature",
  },
  has_unpublished_changes: false,
  id: "zone-1",
  is_private: true,
  level: "danger",
  mode: "polygon",
  name: "Test zone",
  organization_id: "org-1",
  published_at: null,
  revision: 1,
  source: null,
  start_at: null,
  status: "draft",
  updated_at: new Date("2024-01-01T00:00:00Z"),
});

test("studio.sidenav.back describes a back from what the sidenav shows, and the ask over a staged draft", () => {
  const { description } = sidenavToolContracts["studio.sidenav.back"];

  // The verb is on an agent surface. From a surface it goes back one step and no further, and
  // only from the open itinerary does it land on the list.
  expect(description).toContain("Go back from what the studio sidenav shows");
  expect(description).toContain(
    "From an import or a suggestion that stages a draft it asks first, and a yes discards the draft",
  );
  expect(description).toContain("or leave the open itinerary for the list");
});

test("studio.sidenav.back navigates to /studio and clears the open content + active itinerary", async () => {
  const bus = studioToolBus();
  const url = fakeStudioUrlSeam();
  const ctx = makeCtx(["authenticated"], url);

  // The itinerary's own detail: no surface is opened over it, so the back leaves the editor.
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const result = await bus.dispatch(ctx, "studio.sidenav.back", {});

  expect(result.ok).toBe(true);
  expect(url.written).toContainEqual({ creating: undefined, itinerary_id: undefined });
  expect(ctx.ui.getState().openContent).toBeNull();
  expect(ctx.ui.getState().activeItinerary).toBeNull();
  expect(ctx.ui.getState().selection).toBeNull();
});

test("studio.sidenav.back clears the zone the panel was bound to", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated"], fakeStudioUrlSeam());

  // Leaving the zone surface must drop the bound zone, so reopening "create
  // zone" starts fresh rather than showing this zone's data.
  ctx.ui.getState().setActiveZone(makeZone());
  ctx.ui.getState().setOpenContent("zone");

  const result = await bus.dispatch(ctx, "studio.sidenav.back", {});

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().openContent).toBeNull();
  expect(ctx.ui.getState().activeZone).toBeNull();
});

test("studio.sidenav.back from the zone surface reveals the itinerary that was open behind it", async () => {
  const bus = studioToolBus();
  const url = fakeStudioUrlSeam();
  const ctx = makeCtx(["authenticated"], url);

  // A zone opened while an itinerary was being edited: the zone panel renders
  // over the itinerary detail rather than replacing it.
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().setActiveZone(makeZone());
  ctx.ui.getState().setOpenContent("zone");

  const result = await bus.dispatch(ctx, "studio.sidenav.back", {});

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().openContent).toBeNull();
  expect(ctx.ui.getState().activeZone).toBeNull();
  // Closing a panel opened BESIDE the route must not throw the route away: the
  // itinerary stays bound and the url keeps its detail keys, so the sidenav
  // cascade lands back on the itinerary editor.
  expect(ctx.ui.getState().activeItinerary).not.toBeNull();
  expect(url.written).toEqual([]);
});

test("studio.sidenav.back navigates before clearing the store so the URL is the source of truth", async () => {
  const bus = studioToolBus();

  const order: string[] = [];
  // The URL holds the detail key the back removes, so its write changes the slice and the
  // subscriber is told in the turn of the write.
  const url = fakeStudioUrlSeam({ itinerary_id: "itin-1" });
  url.subscribe(() => {
    order.push("write");
  });
  const ctx = makeCtx(["authenticated"], url);

  // The itinerary's own detail takes the full path, where the ordering invariant applies. A
  // surface opened over the editor (a zone, a create, an import, a suggestion) is closed alone
  // and never navigates.
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.subscribe((state, prev) => {
    if (state.activeItinerary === null && prev.activeItinerary !== null) {
      order.push("clear");
    }
  });

  await bus.dispatch(ctx, "studio.sidenav.back", {});

  expect(order).toEqual(["write", "clear"]);
});

test("studio.sidenav.back falls back to a store-only clear when no router is wired", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const result = await bus.dispatch(ctx, "studio.sidenav.back", {});

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().openContent).toBeNull();
  expect(ctx.ui.getState().activeItinerary).toBeNull();
});

/** stageDraftSurface opens the import or the suggest surface with a draft staged on its session. */
const stageDraftSurface = (ctx: StudioToolContext, content: "import" | "suggest"): void => {
  if (content === "import") {
    ctx.ui.getState().openImport("gpx");
    ctx.ui.getState().stageImportDraft({ activityId: null, segments: [], waypoints: [] });
  } else {
    ctx.ui.getState().openSuggest();
    ctx.ui.getState().stageSuggestDraft({ activityId: null, segments: [], waypoints: [] });
  }
  ctx.ui.getState().setOpenContent(content);
};

/** sessionOf reads the import or the suggest session the store holds. */
const sessionOf = (ctx: StudioToolContext, content: "import" | "suggest") =>
  content === "import" ? ctx.ui.getState().importSession : ctx.ui.getState().suggestSession;

test.each([["import"], ["suggest"]] as const)(
  "studio.sidenav.back from a staged %s asks with the shared discard prompt, and a decline keeps the surface, the session and its draft",
  async (content) => {
    const bus = studioToolBus();
    const url = fakeStudioUrlSeam();
    const confirm = vi.fn((_request: ConfirmationRequest) => Promise.resolve(false));
    const ctx = makeCtx(["authenticated"], url, confirm);
    ctx.ui.getState().setActiveItinerary(makeItinerary());
    stageDraftSurface(ctx, content);

    const result = await bus.dispatch(ctx, "studio.sidenav.back", {});

    expect(result).toMatchObject({ code: "confirmation-denied", ok: false });
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm.mock.calls[0]?.[0]).toMatchObject({
      cancelLabel: "editor.unsavedEdits.continue",
      confirmLabel: "editor.unsavedEdits.discard",
      descriptionLabel: "editor.unsavedEdits.body",
      name: "studio.sidenav.back",
      titleLabel: "editor.unsavedEdits.title",
    });
    expect(ctx.ui.getState().openContent).toBe(content);
    expect(sessionOf(ctx, content)?.draft).toEqual({
      activityId: null,
      segments: [],
      waypoints: [],
    });
    expect(url.written).toEqual([]);
  },
);

test.each([
  ["import", "Discarded the import surface and its draft."],
  ["suggest", "Discarded the suggest-itineraries surface and its draft."],
] as const)(
  "studio.sidenav.back from a staged %s ends the session and drops its draft on a yes, and shows the itinerary behind",
  async (content, summary) => {
    const bus = studioToolBus();
    const url = fakeStudioUrlSeam();
    const confirm = vi.fn(async () => true);
    const ctx = makeCtx(["authenticated"], url, confirm);
    ctx.ui.getState().setActiveItinerary(makeItinerary());
    stageDraftSurface(ctx, content);

    const result = await bus.dispatch(ctx, "studio.sidenav.back", {});

    expect(result).toEqual({ ok: true, summary });
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(sessionOf(ctx, content)).toBeNull();
    expect(ctx.ui.getState().openContent).toBeNull();
    expect(ctx.ui.getState().activeItinerary?.id).toBe("it-1");
    expect(url.written).toEqual([]);
  },
);

test.each([["import"], ["suggest"]] as const)(
  "studio.sidenav.back from a staged %s with no confirm seam discards the draft, as every leave path goes on where nobody can answer",
  async (content) => {
    const bus = studioToolBus();
    const ctx = makeCtx();
    stageDraftSurface(ctx, content);

    const result = await bus.dispatch(ctx, "studio.sidenav.back", {});

    expect(result.ok).toBe(true);
    expect(sessionOf(ctx, content)).toBeNull();
    expect(ctx.ui.getState().openContent).toBeNull();
  },
);

test.each([
  ["import", "Closed the import surface."],
  ["suggest", "Closed the suggest-itineraries surface."],
] as const)(
  "studio.sidenav.back from the %s surface with no staged draft closes it unasked and ends its session",
  async (content, summary) => {
    const bus = studioToolBus();
    const confirm = vi.fn(async () => true);
    const ctx = makeCtx(["authenticated"], undefined, confirm);
    if (content === "import") {
      ctx.ui.getState().openImport("gpx");
    } else {
      ctx.ui.getState().openSuggest();
    }
    ctx.ui.getState().setOpenContent(content);

    const result = await bus.dispatch(ctx, "studio.sidenav.back", {});

    expect(result).toEqual({ ok: true, summary });
    expect(confirm).not.toHaveBeenCalled();
    expect(sessionOf(ctx, content)).toBeNull();
    expect(ctx.ui.getState().openContent).toBeNull();
  },
);

test.each([["import"], ["suggest"]] as const)(
  "studio.sidenav.back from the %s surface whose draft is being committed is refused with conflict and asks nothing",
  async (content) => {
    const bus = studioToolBus();
    const confirm = vi.fn(async () => true);
    const ctx = makeCtx(["authenticated"], undefined, confirm);
    stageDraftSurface(ctx, content);
    ctx.ui.getState().reserveEditor({ kind: "create", session: content });

    const result = await bus.dispatch(ctx, "studio.sidenav.back", {});

    expect(result).toMatchObject({ code: "conflict", ok: false });
    expect(confirm).not.toHaveBeenCalled();
    expect(sessionOf(ctx, content)?.draft).not.toBeNull();
    expect(ctx.ui.getState().openContent).toBe(content);
  },
);

test.each([["import"], ["suggest"]] as const)(
  "studio.sidenav.back from the %s surface opened from the list lands on the list",
  async (content) => {
    const bus = studioToolBus();
    const url = fakeStudioUrlSeam();
    const ctx = makeCtx(["authenticated"], url);
    if (content === "import") {
      ctx.ui.getState().openImport("gpx");
    } else {
      ctx.ui.getState().openSuggest();
    }
    ctx.ui.getState().setOpenContent(content);

    const result = await bus.dispatch(ctx, "studio.sidenav.back", {});

    expect(result.ok).toBe(true);
    expect(ctx.ui.getState().openContent).toBeNull();
    expect(ctx.ui.getState().activeItinerary).toBeNull();
    expect(url.written).toEqual([]);
  },
);

/** heldPrompt is a confirm seam whose answer the case gives once it has changed the store. */
const heldPrompt = () => {
  let answer: (approved: boolean) => void = () => undefined;
  const confirm = vi.fn(
    (_request: ConfirmationRequest) =>
      new Promise<boolean>((resolve) => {
        answer = resolve;
      }),
  );

  return { answer: (approved: boolean) => answer(approved), confirm };
};

test("studio.sidenav.back from an import whose draft is cleared while the prompt stands closes the surface and ends the session", async () => {
  const bus = studioToolBus();
  const prompt = heldPrompt();
  const ctx = makeCtx(["authenticated"], undefined, prompt.confirm);
  stageDraftSurface(ctx, "import");

  const pending = bus.dispatch(ctx, "studio.sidenav.back", {});
  await vi.waitFor(() => expect(prompt.confirm).toHaveBeenCalledTimes(1));
  ctx.ui.getState().setImportDraft(null);
  prompt.answer(true);
  const result = await pending;

  expect(result).toEqual({ ok: true, summary: "Closed the import surface." });
  expect(ctx.ui.getState().importSession).toBeNull();
  expect(ctx.ui.getState().openContent).toBeNull();
});

test("studio.sidenav.back from an import whose draft is staged while the prompt stands discards that draft on a yes", async () => {
  const bus = studioToolBus();
  const prompt = heldPrompt();
  const ctx = makeCtx(["authenticated"], undefined, prompt.confirm);
  ctx.ui.getState().openImport("gpx");
  ctx.ui.getState().setOpenContent("import");
  ctx.ui.getState().beginSegmentEdit({ mode: "linestring", segmentId: "seg-1" });
  touchArmed(ctx);

  const pending = bus.dispatch(ctx, "studio.sidenav.back", {});
  await vi.waitFor(() => expect(prompt.confirm).toHaveBeenCalledTimes(1));
  ctx.ui.getState().stageImportDraft({ activityId: null, segments: [], waypoints: [] });
  prompt.answer(true);
  const result = await pending;

  expect(result).toEqual({ ok: true, summary: "Discarded the import surface and its draft." });
  expect(ctx.ui.getState().importSession).toBeNull();
  expect(ctx.ui.getState().openContent).toBeNull();
});

test("studio.sidenav.back from the suggest surface ends its map pick with the session, which would lock the cursor behind a closed surface", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();
  ctx.ui.getState().openSuggest();
  ctx.ui.getState().setOpenContent("suggest");
  expect(ctx.ui.getState().suggestSession?.picking).toBe("start");

  await bus.dispatch(ctx, "studio.sidenav.back", {});

  expect(ctx.ui.getState().suggestSession).toBeNull();
});

test("studio.sidenav.back from a staged import drops the map preview and a selection of the draft it stops showing", async () => {
  const bus = studioToolBus();
  const setItineraryPreview = vi.fn();
  const ctx: StudioToolContext = {
    ...makeCtx(),
    map: createMapClientStub({ setItineraryPreview }),
  };
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().openImport("gpx");
  ctx.ui.getState().stageImportDraft({
    activityId: null,
    segments: [],
    waypoints: [
      {
        geojson: { coordinates: [6, 45], type: "Point" },
        icon: "map-pin",
        id: "0",
        mode: "point",
        name: "Start",
      },
    ],
  });
  ctx.ui.getState().setOpenContent("import");
  ctx.ui.getState().select({ id: "0", kind: "waypoint" });

  await bus.dispatch(ctx, "studio.sidenav.back", {});

  // The map's emphasis follows the selection, and one that names an entity of a draft nobody
  // sees would dim every line of the itinerary behind.
  expect(ctx.ui.getState().selection).toBeNull();
  expect(setItineraryPreview).toHaveBeenCalledWith(null);
});

test("studio.sidenav.back from a staged import with an edit of the draft armed asks once, and a yes ends the edit and the draft", async () => {
  const bus = studioToolBus();
  const endSegmentEdit = vi.fn();
  const confirm = vi.fn((_request: ConfirmationRequest) => Promise.resolve(true));
  const ctx: StudioToolContext = {
    ...makeCtx(["authenticated"], undefined, confirm),
    map: createMapClientStub({ endSegmentEdit }),
  };
  ctx.ui.getState().openImport("gpx");
  ctx.ui.getState().stageImportDraft({ activityId: null, segments: [], waypoints: [] });
  ctx.ui.getState().setOpenContent("import");
  ctx.ui.getState().beginSegmentEdit({ mode: "linestring", segmentId: "0" });

  const result = await bus.dispatch(ctx, "studio.sidenav.back", {});

  expect(result.ok).toBe(true);
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(confirm.mock.calls[0]?.[0]).toMatchObject({
    name: "studio.sidenav.back",
    titleLabel: "editor.unsavedEdits.title",
  });
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
  expect(endSegmentEdit).toHaveBeenCalledTimes(1);
  expect(ctx.ui.getState().importSession).toBeNull();
  expect(ctx.ui.getState().openContent).toBeNull();
});

test("studio.sidenav.back with an open edit and a confirm gate that throws keeps the edit and answers confirmation-denied", async () => {
  // A question nobody answered is not consent, as the bus reads its own gate: the reader is
  // told nothing went wrong, and the edit stays.
  const bus = studioToolBus();
  const confirm = vi.fn((_request: ConfirmationRequest) =>
    Promise.reject(new Error("the dialog host is gone")),
  );
  const ctx = makeCtx(["authenticated"], undefined, confirm);
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginSegmentEdit({ mode: "linestring", segmentId: "seg-1" });
  touchArmed(ctx);

  const result = await bus.dispatch(ctx, "studio.sidenav.back", {});

  expect(result).toMatchObject({ code: "confirmation-denied", ok: false });
  expect(ctx.ui.getState().segmentEditSession).not.toBeNull();
  expect(ctx.ui.getState().activeItinerary?.id).toBe("it-1");
});

test("studio.sidenav.back closes the surface that shows once the prompt is answered, not the one that showed when it was raised", async () => {
  // The create surface opens while the prompt stands: the yes closes it and reveals the
  // itinerary behind it, as a back pressed after the open would.
  const bus = studioToolBus();
  const url = fakeStudioUrlSeam();
  let answer: (approved: boolean) => void = () => undefined;
  const confirm = vi.fn(
    (_request: ConfirmationRequest) =>
      new Promise<boolean>((resolve) => {
        answer = resolve;
      }),
  );
  const ctx = makeCtx(["authenticated"], url, confirm);
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginSegmentEdit({ mode: "linestring", segmentId: "seg-1" });
  touchArmed(ctx);

  const pending = bus.dispatch(ctx, "studio.sidenav.back", {});
  await vi.waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
  ctx.ui.getState().setOpenContent("create");
  answer(true);
  const result = await pending;

  expect(result).toMatchObject({ ok: true, summary: "Closed the create surface." });
  expect(ctx.ui.getState().openContent).toBeNull();
  expect(ctx.ui.getState().activeItinerary?.id).toBe("it-1");
  expect(url.written).toEqual([{ creating: undefined }]);
});

test("studio.sidenav.back with an open edit and a confirm gate that throws synchronously keeps the edit and answers confirmation-denied", async () => {
  // A gate written as a plain function may throw before it hands back a promise: that is a
  // question nobody answered too.
  const bus = studioToolBus();
  const confirm = vi.fn((_request: ConfirmationRequest): Promise<boolean> => {
    throw new Error("the dialog host is gone");
  });
  const ctx = makeCtx(["authenticated"], undefined, confirm);
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginSegmentEdit({ mode: "linestring", segmentId: "seg-1" });
  touchArmed(ctx);

  const result = await bus.dispatch(ctx, "studio.sidenav.back", {});

  expect(result).toMatchObject({ code: "confirmation-denied", ok: false });
  expect(ctx.ui.getState().segmentEditSession).not.toBeNull();
  expect(ctx.ui.getState().activeItinerary?.id).toBe("it-1");
});

test("studio.sidenav.back strips unknown extra properties at the boundary", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  const result = await bus.dispatch(ctx, "studio.sidenav.back", { surprise: true });

  expect(result.ok).toBe(true);
});

test("studio.sidenav.back rejects a non-object payload at the boundary", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  const result = await bus.dispatch(ctx, "studio.sidenav.back", "not an object");

  expect(result).toMatchObject({ ok: false });
});

test("studio.sidenav.back is filtered out of the manifest when authenticated is not granted", () => {
  const bus = studioToolBus();

  const embedOnly = bus.manifest(new Set<StudioCapability>(["embedding"]));
  expect(embedOnly.find((entry) => entry.name === "studio.sidenav.back")).toBeUndefined();

  const empty = bus.manifest(new Set<StudioCapability>());
  expect(empty.find((entry) => entry.name === "studio.sidenav.back")).toBeUndefined();
});

test("studio.sidenav.back dispatch is denied without the authenticated capability", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx([]);

  ctx.ui.getState().setOpenContent("import");

  const result = await bus.dispatch(ctx, "studio.sidenav.back", {});

  expect(result).toMatchObject({ ok: false });
  // The store is untouched when the capability gate denies the dispatch.
  expect(ctx.ui.getState().openContent).toBe("import");
});

test("studio.sidenav.back tears an open segment edit down when no confirm seam is wired (the embed / render-free fallback)", async () => {
  const bus = studioToolBus();
  const endSegmentEdit = vi.fn();
  const ctx: StudioToolContext = {
    ...makeCtx(),
    map: createMapClientStub({ endSegmentEdit }),
  };

  ctx.ui.getState().beginSegmentEdit({
    draftColor: "#fa5252",
    mode: "directions",
    segmentId: "phantom-seg",
  });
  expect(ctx.ui.getState().segmentEditSession).not.toBeNull();

  const result = await bus.dispatch(ctx, "studio.sidenav.back", {});

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
  // endSegmentEdit releases the map locks the edit held internally.
  expect(endSegmentEdit).toHaveBeenCalledTimes(1);
});

test("studio.sidenav.back tears an open waypoint session down when no confirm seam is wired (the embed / render-free fallback)", async () => {
  const bus = studioToolBus();
  const endWaypointEdit = vi.fn();
  const ctx: StudioToolContext = {
    ...makeCtx(),
    map: createMapClientStub({ endWaypointEdit }),
  };

  ctx.ui.getState().beginWaypointEdit({
    initialColor: "#1971c2",
    initialIcon: "map-pin",
    initialLngLat: null,
    initialName: "",
    intent: "create",
    mode: "poi-pick",
    waypointId: "wp-new",
  });
  expect(ctx.ui.getState().waypointEditSession).not.toBeNull();

  const result = await bus.dispatch(ctx, "studio.sidenav.back", {});

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().waypointEditSession).toBeNull();
  expect(endWaypointEdit).toHaveBeenCalledTimes(1);
});

test("studio.sidenav.back over an edit nobody changed closes it unasked", async () => {
  const bus = studioToolBus();
  const endSegmentEdit = vi.fn();
  const confirm = vi.fn((_request: ConfirmationRequest) => Promise.resolve(true));
  const ctx: StudioToolContext = {
    ...makeCtx(["authenticated"], fakeStudioUrlSeam(), confirm),
    map: createMapClientStub({ endSegmentEdit }),
  };
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "phantom-seg" });

  const result = await bus.dispatch(ctx, "studio.sidenav.back", {});

  // An open editor is no unsaved work: the back asks nothing and closes it.
  expect(result.ok).toBe(true);
  expect(confirm).not.toHaveBeenCalled();
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
});

test("studio.sidenav.back with an open segment edit prompts the confirm seam, then tears down + clears on approve", async () => {
  const bus = studioToolBus();
  const endSegmentEdit = vi.fn();
  const url = fakeStudioUrlSeam();
  const confirm = vi.fn((_request: ConfirmationRequest) => Promise.resolve(true));
  const ctx: StudioToolContext = {
    ...makeCtx(["authenticated"], url, confirm),
    map: createMapClientStub({ endSegmentEdit }),
  };

  // The itinerary's own detail: no surface is opened over it, so the back leaves the editor.
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "phantom-seg" });
  touchArmed(ctx);

  const result = await bus.dispatch(ctx, "studio.sidenav.back", {});

  expect(result.ok).toBe(true);
  // The shared unsaved-changes copy rides into the confirm seam: the same keys
  // the router blocker and the cross-entity switch render.
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(confirm.mock.calls[0]?.[0]).toMatchObject({
    cancelLabel: "editor.unsavedEdits.continue",
    confirmLabel: "editor.unsavedEdits.discard",
    descriptionLabel: "editor.unsavedEdits.body",
    name: "studio.sidenav.back",
    titleLabel: "editor.unsavedEdits.title",
  });
  // Approve → the edit tears down and the surface clears. endSegmentEdit
  // releases the map locks the edit held internally.
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
  expect(endSegmentEdit).toHaveBeenCalledTimes(1);
  expect(ctx.ui.getState().activeItinerary).toBeNull();
  expect(ctx.ui.getState().openContent).toBeNull();
  expect(url.written).toHaveLength(1);
});

test("studio.sidenav.back with an open waypoint session leaves everything intact when the confirm seam declines", async () => {
  const bus = studioToolBus();
  const endWaypointEdit = vi.fn();
  const url = fakeStudioUrlSeam();
  const confirm = vi.fn(async () => false);
  const ctx: StudioToolContext = {
    ...makeCtx(["authenticated"], url, confirm),
    map: createMapClientStub({ endWaypointEdit }),
  };

  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().setOpenContent("create");
  ctx.ui.getState().beginWaypointEdit({
    initialColor: "#1971c2",
    initialIcon: "map-pin",
    initialLngLat: null,
    initialName: "",
    intent: "create",
    mode: "poi-pick",
    waypointId: "wp-new",
  });
  touchArmed(ctx);

  const result = await bus.dispatch(ctx, "studio.sidenav.back", {});

  // Decline → nothing torn down, no navigation, the editor stays open.
  expect(result.ok).toBe(false);
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(ctx.ui.getState().waypointEditSession).not.toBeNull();
  expect(endWaypointEdit).not.toHaveBeenCalled();
  expect(ctx.ui.getState().activeItinerary).not.toBeNull();
  expect(ctx.ui.getState().openContent).toBe("create");
  expect(url.written).toEqual([]);
});

test("a declined studio.sidenav.back is the reader's own choice: withheld, and no alert is raised for it", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated"], undefined, async () => false);
  ctx.ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });
  touchArmed(ctx);

  const result = await bus.dispatch(ctx, "studio.sidenav.back", {});

  // The code is what a surface reads: the readers every refusal goes through answer for a
  // decline as they do for a destructive tool the reader refused.
  expect(result).toMatchObject({ code: "confirmation-denied", ok: false });
  expect(isConfirmationWithheld(result)).toBe(true);
  expect(
    failureAlertFor(result, "The editor could not be closed.", studioStrings.en.failure),
  ).toBeNull();
  expect(ctx.ui.getState().segmentEditSession).not.toBeNull();
});

test("studio.sidenav.back with NO edit open never prompts the confirm seam and clears as usual", async () => {
  const bus = studioToolBus();
  const url = fakeStudioUrlSeam();
  const confirm = vi.fn(async () => true);
  const ctx = makeCtx(["authenticated"], url, confirm);

  // The itinerary's own detail: no surface is opened over it, so the back leaves the editor.
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const result = await bus.dispatch(ctx, "studio.sidenav.back", {});

  expect(result.ok).toBe(true);
  // No edit was open, so the confirm seam is never consulted.
  expect(confirm).not.toHaveBeenCalled();
  expect(ctx.ui.getState().activeItinerary).toBeNull();
  expect(ctx.ui.getState().openContent).toBeNull();
  expect(url.written).toHaveLength(1);
});

test("studio.sidenav.back with an open zone reshape prompts the confirm seam, then closes the surface on approve", async () => {
  const bus = studioToolBus();
  const endZoneEdit = vi.fn();
  const refreshZoneTiles = vi.fn();
  const url = fakeStudioUrlSeam();
  const confirm = vi.fn((_request: ConfirmationRequest) => Promise.resolve(true));
  const ctx: StudioToolContext = {
    ...makeCtx(["authenticated"], url, confirm),
    map: createMapClientStub({ endZoneEdit, refreshZoneTiles }),
  };

  // Arm a zone session: the back tool's editOpen check reads the zone session, so the
  // geometry is never torn down unasked. Bind a saved zone + open the zone surface
  // alongside it.
  ctx.ui.getState().beginZoneEdit({
    intent: "create",
    level: "warning",
    mode: "circle",
    zoneId: "draft-1",
  });
  touchArmed(ctx);
  ctx.ui.getState().setActiveZone(makeZone());
  ctx.ui.getState().setOpenContent("zone");
  expect(ctx.ui.getState().zoneEditSession).not.toBeNull();

  const result = await bus.dispatch(ctx, "studio.sidenav.back", {});

  expect(result.ok).toBe(true);
  // The shared unsaved-changes copy rides into the confirm seam, family-neutral,
  // so the zone reshape sees the same prompt as a segment or waypoint edit.
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(confirm.mock.calls[0]?.[0]).toMatchObject({
    cancelLabel: "editor.unsavedEdits.continue",
    confirmLabel: "editor.unsavedEdits.discard",
    descriptionLabel: "editor.unsavedEdits.body",
    name: "studio.sidenav.back",
    titleLabel: "editor.unsavedEdits.title",
  });
  // Approve → the reshape tears down and the zone surface closes, revealing
  // whatever was behind it. The url is untouched: the zone panel was layered over
  // the sidenav, so closing it is not a navigation.
  expect(ctx.ui.getState().zoneEditSession).toBeNull();
  expect(endZoneEdit).toHaveBeenCalledTimes(1);
  expect(ctx.ui.getState().activeZone).toBeNull();
  expect(ctx.ui.getState().openContent).toBeNull();
  expect(url.written).toEqual([]);
});

test("studio.sidenav.back with an open zone reshape leaves everything intact when the confirm declines", async () => {
  const bus = studioToolBus();
  const endZoneEdit = vi.fn();
  const url = fakeStudioUrlSeam();
  const confirm = vi.fn(async () => false);
  const ctx: StudioToolContext = {
    ...makeCtx(["authenticated"], url, confirm),
    map: createMapClientStub({ endZoneEdit }),
  };

  ctx.ui.getState().beginZoneEdit({
    intent: "create",
    level: "warning",
    mode: "circle",
    zoneId: "draft-1",
  });
  touchArmed(ctx);
  ctx.ui.getState().setActiveZone(makeZone());
  ctx.ui.getState().setOpenContent("zone");

  const result = await bus.dispatch(ctx, "studio.sidenav.back", {});

  // Decline → nothing torn down, no navigation, the zone panel stays open so
  // "Continue editing" keeps the geometry the user was reshaping.
  expect(result.ok).toBe(false);
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(ctx.ui.getState().zoneEditSession).not.toBeNull();
  expect(endZoneEdit).not.toHaveBeenCalled();
  expect(ctx.ui.getState().activeZone).not.toBeNull();
  expect(ctx.ui.getState().openContent).toBe("zone");
  expect(url.written).toEqual([]);
});

test("studio.sidenav.back from the zone surface asks nothing about a segment edit armed on the itinerary behind, and leaves it armed", async () => {
  const bus = studioToolBus();
  const endSegmentEdit = vi.fn();
  const url = fakeStudioUrlSeam();
  const confirm = vi.fn((_request: ConfirmationRequest) => Promise.resolve(true));
  const ctx: StudioToolContext = {
    ...makeCtx(["authenticated"], url, confirm),
    map: createMapClientStub({ endSegmentEdit }),
  };

  // The reader opened a zone over the itinerary, then began an edit of one of its segments.
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().setActiveZone(makeZone());
  ctx.ui.getState().setOpenContent("zone");
  ctx.ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-behind" });

  const result = await bus.dispatch(ctx, "studio.sidenav.back", {});

  // The back closes the zone surface alone. The edit is of the itinerary it shows again, so
  // nothing of it is discarded and there is nothing to ask.
  expect(result).toEqual({ ok: true, summary: "Closed the zone surface." });
  expect(confirm).not.toHaveBeenCalled();
  expect(ctx.ui.getState().openContent).toBeNull();
  expect(ctx.ui.getState().activeZone).toBeNull();
  expect(ctx.ui.getState().segmentEditSession?.segmentId).toBe("seg-behind");
  expect(endSegmentEdit).not.toHaveBeenCalled();
  expect(ctx.ui.getState().activeItinerary?.id).toBe("it-1");
  expect(url.written).toEqual([]);
});
