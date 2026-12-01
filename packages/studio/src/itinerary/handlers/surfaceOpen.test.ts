import { expect, test, vi } from "vite-plus/test";

import type { Zone } from "@mountaya/client";

import { makeCtx, makeItinerary, openImportDraft } from "../../../test/itineraryTestHelpers.js";
import { studioToolBus } from "../../testing/studio.js";
import { fakeStudioUrlSeam } from "../../testing/urlSeam.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";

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

// Typed as the wire's own polygon, where a position is at least two numbers: GeoJSON's type
// takes any list, so a ring written under the wire's type is a ring both read.
const square: Zone["geojson"]["geometry"] = {
  coordinates: [
    [
      [6, 45],
      [6.1, 45],
      [6.1, 45.1],
      [6, 45.1],
      [6, 45],
    ],
  ],
  type: "Polygon",
};

/**
 * openZone leaves the store as an open zone surface does: the slot bound, a band preview painted.
 */
const openZone = (ctx: StudioToolContext): void => {
  const ui = ctx.ui.getState();

  ui.setActiveZone({
    created_at: new Date("2026-01-01T00:00:00Z"),
    created_by: { id: "user-1" },
    description: null,
    end_at: null,
    etag: '"d1"',
    geojson: { geometry: square, properties: {}, type: "Feature" },
    has_unpublished_changes: false,
    id: "zone-1",
    is_private: true,
    level: "warning",
    mode: "polygon",
    name: "Col closure",
    organization_id: "org-root",
    published_at: null,
    revision: 1,
    source: null,
    start_at: null,
    status: "draft",
    updated_at: new Date("2026-01-01T00:00:00Z"),
  });
  ui.setZonePreview({
    activity: "hiking-and-trail",
    bands: [{ geometry: square, value: 600 }],
    level: "info",
    origin: [6, 45],
    queryKey: "zone-1",
  });
  ui.setOpenContent("zone");
};

/**
 * armZone opens a zone surface, arms a reshape of its zone on the store and on the map, and moves
 * its shape, so leaving it would lose the change.
 */
const armZone = (ctx: StudioToolContext): void => {
  openZone(ctx);
  ctx.ui.getState().beginZoneEdit({
    intent: "edit",
    level: "warning",
    mode: "polygon",
    seedGeometry: square,
    zoneId: "zone-1",
  });
  touchArmed(ctx);
};

test.each([
  ["studio.itinerary.import.open", "import", { itinerary_id: "itin-1" }],
  ["studio.itinerary.createOpen", "create", { creating: true, itinerary_id: "itin-1" }],
  ["studio.itinerary.suggestOpen", "suggest", { itinerary_id: "itin-1" }],
] as const)(
  "%s over an open itinerary keeps its slot and its id behind the surface",
  async (name, content, search) => {
    const bus = studioToolBus();
    const url = fakeStudioUrlSeam({ itinerary_id: "itin-1" });
    const ctx: StudioToolContext = { ...makeCtx(["authenticated"]), url };
    ctx.ui.getState().setActiveItinerary(makeItinerary());

    const result = await bus.dispatch(ctx, name, {});

    expect(result.ok).toBe(true);
    expect(ctx.ui.getState().openContent).toBe(content);
    expect(ctx.ui.getState().activeItinerary?.id).toBe("itin-1");
    expect(url.read()).toEqual(search);
  },
);

test.each([
  ["studio.itinerary.import.open", "studio.itinerary.import.discard"],
  ["studio.itinerary.suggestOpen", "studio.itinerary.suggest.discard"],
] as const)(
  "a cancel of the surface %s opened over an itinerary shows that itinerary again",
  async (open, discard) => {
    const bus = studioToolBus();
    const url = fakeStudioUrlSeam({ itinerary_id: "itin-1" });
    const ctx: StudioToolContext = { ...makeCtx(["authenticated"]), url };
    ctx.ui.getState().setActiveItinerary(makeItinerary());
    await bus.dispatch(ctx, open, {});

    const result = await bus.dispatch(ctx, discard, {});

    // The body slot is free and the detail key still names the itinerary, so the sidenav falls
    // through to it with no click.
    expect(result.ok).toBe(true);
    expect(ctx.ui.getState().openContent).toBeNull();
    expect(ctx.ui.getState().activeItinerary?.id).toBe("itin-1");
    expect(url.read()).toEqual({ itinerary_id: "itin-1" });
  },
);

test.each([
  ["studio.itinerary.import.open", "import"],
  ["studio.itinerary.createOpen", "create"],
  ["studio.itinerary.suggestOpen", "suggest"],
] as const)(
  "%s over an armed zone session asks before it drops the session, and a refusal keeps the zone",
  async (name, _content) => {
    const bus = studioToolBus();
    const ctx = makeCtx(["authenticated"]);
    armZone(ctx);
    const confirm = vi.fn(async () => false);
    ctx.confirm = confirm;

    const result = await bus.dispatch(ctx, name, {});

    expect(result).toMatchObject({ code: "confirmation-denied", ok: false });
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledWith(
      expect.objectContaining({
        cancelLabel: "editor.unsavedEdits.continue",
        confirmLabel: "editor.unsavedEdits.discard",
        descriptionLabel: "editor.unsavedEdits.body",
        name,
        titleLabel: "editor.unsavedEdits.title",
      }),
    );
    // Nothing moved: the zone surface, its slot, its preview and its session all stand.
    expect(ctx.ui.getState().openContent).toBe("zone");
    expect(ctx.ui.getState().activeZone?.id).toBe("zone-1");
    expect(ctx.ui.getState().zonePreview).not.toBeNull();
    expect(ctx.ui.getState().zoneEditSession?.zoneId).toBe("zone-1");
    expect(ctx.ui.getState().importSession).toBeNull();
    expect(ctx.ui.getState().suggestSession).toBeNull();
    expect(ctx.map?.endZoneEdit).not.toHaveBeenCalled();
  },
);

test.each([
  ["studio.itinerary.import.open", "import"],
  ["studio.itinerary.createOpen", "create"],
  ["studio.itinerary.suggestOpen", "suggest"],
] as const)(
  "%s over an armed zone session ends the map's edit when the reader agrees",
  async (name, content) => {
    const bus = studioToolBus();
    const ctx = makeCtx(["authenticated"]);
    armZone(ctx);
    const confirm = vi.fn(async () => true);
    ctx.confirm = confirm;

    const result = await bus.dispatch(ctx, name, {});

    expect(result.ok).toBe(true);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(ctx.ui.getState().zoneEditSession).toBeNull();
    expect(ctx.map?.endZoneEdit).toHaveBeenCalledTimes(1);
    expect(ctx.ui.getState().openContent).toBe(content);
    expect(ctx.ui.getState().activeZone).toBeNull();
  },
);

test.each([
  ["studio.itinerary.import.open", "import"],
  ["studio.itinerary.createOpen", "create"],
  ["studio.itinerary.suggestOpen", "suggest"],
] as const)(
  "%s with no confirm seam drops an armed zone session and ends the map's edit",
  async (name, content) => {
    const bus = studioToolBus();
    const ctx = makeCtx(["authenticated"]);
    armZone(ctx);

    const result = await bus.dispatch(ctx, name, {});

    expect(result.ok).toBe(true);
    expect(ctx.ui.getState().zoneEditSession).toBeNull();
    expect(ctx.map?.endZoneEdit).toHaveBeenCalledTimes(1);
    expect(ctx.ui.getState().openContent).toBe(content);
  },
);

test.each([
  ["studio.itinerary.import.open", "import"],
  ["studio.itinerary.createOpen", "create"],
  ["studio.itinerary.suggestOpen", "suggest"],
] as const)(
  "%s over an edit armed on the itinerary behind it asks before it drops that edit",
  async (name, content) => {
    const bus = studioToolBus();
    const ctx = makeCtx(["authenticated"]);
    ctx.ui.getState().setActiveItinerary(makeItinerary());
    ctx.ui.getState().beginSegmentEdit({ mode: "linestring", segmentId: "seg-a" });
    touchArmed(ctx);
    const confirm = vi.fn(async () => false);
    ctx.confirm = confirm;

    expect(await bus.dispatch(ctx, name, {})).toMatchObject({
      code: "confirmation-denied",
      ok: false,
    });
    expect(ctx.ui.getState().segmentEditSession?.segmentId).toBe("seg-a");
    expect(ctx.ui.getState().openContent).toBeNull();

    confirm.mockResolvedValue(true);

    expect((await bus.dispatch(ctx, name, {})).ok).toBe(true);
    expect(ctx.ui.getState().segmentEditSession).toBeNull();
    expect(ctx.map?.endSegmentEdit).toHaveBeenCalledTimes(1);
    expect(ctx.ui.getState().openContent).toBe(content);
    expect(ctx.ui.getState().activeItinerary?.id).toBe("itin-1");
  },
);

test.each([
  ["studio.itinerary.import.open", "import"],
  ["studio.itinerary.createOpen", "create"],
  ["studio.itinerary.suggestOpen", "suggest"],
] as const)(
  "%s over its own showing surface keeps an armed edit and asks nothing",
  async (name, content) => {
    const bus = studioToolBus();
    const ctx = makeCtx(["authenticated"]);
    await bus.dispatch(ctx, name, {});
    // An edit of the surface's own draft, armed since it opened.
    ctx.ui.getState().beginSegmentEdit({ mode: "linestring", segmentId: "draft-seg-0" });
    touchArmed(ctx);
    const confirm = vi.fn(async () => false);
    ctx.confirm = confirm;

    const result = await bus.dispatch(ctx, name, {});

    expect(result.ok).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
    expect(ctx.ui.getState().segmentEditSession?.segmentId).toBe("draft-seg-0");
    expect(ctx.ui.getState().openContent).toBe(content);
  },
);

test("studio.sidenav.back from the create surface opened over an itinerary shows that itinerary again", async () => {
  const bus = studioToolBus();
  const url = fakeStudioUrlSeam({ itinerary_id: "itin-1" });
  const ctx: StudioToolContext = { ...makeCtx(["authenticated"]), url };
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().select({ id: "seg-a", kind: "segment" });
  await bus.dispatch(ctx, "studio.itinerary.createOpen", {});

  const result = await bus.dispatch(ctx, "studio.sidenav.back", {});

  // The back is the create surface's only close. The body slot is free and the detail key
  // still names the itinerary, so the sidenav falls through to it with no click.
  expect(result).toMatchObject({ ok: true, summary: "Closed the create surface." });
  expect(ctx.ui.getState().openContent).toBeNull();
  expect(ctx.ui.getState().activeItinerary?.id).toBe("itin-1");
  expect(ctx.ui.getState().selection).toEqual({ id: "seg-a", kind: "segment" });
  expect(url.read()).toEqual({ itinerary_id: "itin-1" });
});

test("studio.sidenav.back from the create surface opened from the list lands on the list", async () => {
  const bus = studioToolBus();
  const url = fakeStudioUrlSeam();
  const ctx: StudioToolContext = { ...makeCtx(["authenticated"]), url };
  await bus.dispatch(ctx, "studio.itinerary.createOpen", {});

  const result = await bus.dispatch(ctx, "studio.sidenav.back", {});

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().openContent).toBeNull();
  expect(ctx.ui.getState().activeItinerary).toBeNull();
  expect(url.read()).toEqual({});
});

test.each([
  ["studio.itinerary.import.open", "import", "studio.itinerary.import.discard"],
  ["studio.itinerary.suggestOpen", "suggest", "studio.itinerary.suggest.discard"],
] as const)(
  "%s over the create surface takes the url's creating key with the surface it replaces",
  async (open, content, discard) => {
    const bus = studioToolBus();
    const url = fakeStudioUrlSeam({ itinerary_id: "itin-1" });
    const ctx: StudioToolContext = { ...makeCtx(["authenticated"]), url };
    ctx.ui.getState().setActiveItinerary(makeItinerary());
    await bus.dispatch(ctx, "studio.itinerary.createOpen", {});
    expect(url.read()).toEqual({ creating: true, itinerary_id: "itin-1" });

    await bus.dispatch(ctx, open, {});

    // The key mirrors the create surface alone, so it leaves with it: a host that resolves the
    // create surface from the url shows the surface the store shows.
    expect(ctx.ui.getState().openContent).toBe(content);
    expect(url.read()).toEqual({ itinerary_id: "itin-1" });

    await bus.dispatch(ctx, discard, {});

    expect(ctx.ui.getState().openContent).toBeNull();
    expect(url.read()).toEqual({ itinerary_id: "itin-1" });
  },
);

test.each([
  ["studio.itinerary.import.open"],
  ["studio.itinerary.createOpen"],
  ["studio.itinerary.suggestOpen"],
] as const)(
  "%s supersedes a reachability preview that is out over an empty preview slot",
  async (name) => {
    const bus = studioToolBus();
    const ctx = makeCtx(["authenticated"]);
    ctx.ui.getState().setOpenContent("zone");
    const asked = ctx.ui.getState().beginZonePreviewRequest();

    await bus.dispatch(ctx, name, {});

    // The preview's handler writes its bands only while the store reads the serial it asked
    // under, so a serial that moved is a preview that paints nothing over this surface.
    expect(ctx.ui.getState().zonePreviewSerial).not.toBe(asked);
  },
);

test.each([
  ["studio.itinerary.import.open", "import"],
  ["studio.itinerary.createOpen", "create"],
  ["studio.itinerary.suggestOpen", "suggest"],
] as const)("%s over an open zone leaves no zone slot set", async (name, content) => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated"]);
  openZone(ctx);

  const result = await bus.dispatch(ctx, name, {});

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().openContent).toBe(content);
  expect(ctx.ui.getState().activeZone).toBeNull();
  expect(ctx.ui.getState().zonePreview).toBeNull();
});

test("studio.itinerary.suggestOpen over an open zone clears the zone slot when it shows a session a run seeded", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated"]);

  // The co-pilot's open seeds the session with no panel.
  await bus.dispatch({ ...ctx, origin: "agent" }, "studio.itinerary.suggestOpen", {});
  openZone(ctx);

  await bus.dispatch(ctx, "studio.itinerary.suggestOpen", {});

  expect(ctx.ui.getState().openContent).toBe("suggest");
  expect(ctx.ui.getState().activeZone).toBeNull();
  expect(ctx.ui.getState().zonePreview).toBeNull();
});

test("studio.itinerary.import.open over an open zone clears the zone slot and seeds an import", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated"]);
  openZone(ctx);

  const result = await bus.dispatch(ctx, "studio.itinerary.import.open", { provider: "fit" });

  expect(result).toMatchObject({ data: { seeded: true, shown: true }, ok: true });
  expect(ctx.ui.getState().openContent).toBe("import");
  expect(ctx.ui.getState().activeZone).toBeNull();
  expect(ctx.ui.getState().zonePreview).toBeNull();
  expect(ctx.ui.getState().importSession?.provider).toBe("fit");
});

test("the co-pilot's studio.itinerary.suggestOpen mounts no surface and leaves an open zone bound", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated"]);
  openZone(ctx);

  await bus.dispatch({ ...ctx, origin: "agent" }, "studio.itinerary.suggestOpen", {});

  expect(ctx.ui.getState().openContent).toBe("zone");
  expect(ctx.ui.getState().activeZone?.id).toBe("zone-1");
  expect(ctx.ui.getState().zonePreview).not.toBeNull();
});

test("the co-pilot's studio.itinerary.suggestOpen leaves an armed zone session armed and asks nothing", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated"]);
  armZone(ctx);
  const confirm = vi.fn(async () => false);
  ctx.confirm = confirm;

  const result = await bus.dispatch(
    { ...ctx, origin: "agent" },
    "studio.itinerary.suggestOpen",
    {},
  );

  // The headless open takes no surface, so it has nothing to drop.
  expect(result.ok).toBe(true);
  expect(confirm).not.toHaveBeenCalled();
  expect(ctx.ui.getState().zoneEditSession?.zoneId).toBe("zone-1");
  expect(ctx.map?.endZoneEdit).not.toHaveBeenCalled();
});

test.each([["studio.itinerary.import.open"], ["studio.itinerary.suggestOpen"]] as const)(
  "%s answers whether it seeded a session and whether it put the surface on screen",
  async (name) => {
    const bus = studioToolBus();
    const ctx = makeCtx(["authenticated"]);

    const fresh = await bus.dispatch(ctx, name, {});
    const standing = await bus.dispatch(ctx, name, {});
    await bus.dispatch(ctx, "studio.sidenav.back", {});
    const again = await bus.dispatch(ctx, name, {});

    // The back ended the session, so the open after it seeds a fresh one.
    expect(
      [fresh, standing, again].map((result) => (result.ok ? result.data : result.code)),
    ).toEqual([
      { seeded: true, shown: true },
      { seeded: false, shown: false },
      { seeded: true, shown: true },
    ]);
  },
);

test("a human studio.itinerary.suggestOpen over the session a run seeded shows the surface over it and keeps it", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated"]);
  await bus.dispatch({ ...ctx, origin: "agent" }, "studio.itinerary.suggestOpen", {});
  const session = ctx.ui.getState().suggestSession;

  const result = await bus.dispatch(ctx, "studio.itinerary.suggestOpen", {});

  expect(result).toEqual({
    data: { seeded: false, shown: true },
    ok: true,
    summary: "Showed the suggest-itineraries surface over the session the co-pilot prepared.",
  });
  expect(ctx.ui.getState().suggestSession).toBe(session);
  expect(ctx.ui.getState().openContent).toBe("suggest");
});

test("the co-pilot's studio.itinerary.suggestOpen seeds a session and shows no surface, on a first open and on the next", async () => {
  const bus = studioToolBus();
  const ctx: StudioToolContext = { ...makeCtx(["authenticated"]), origin: "agent" };

  const fresh = await bus.dispatch(ctx, "studio.itinerary.suggestOpen", {});
  const standing = await bus.dispatch(ctx, "studio.itinerary.suggestOpen", {});

  expect(fresh).toMatchObject({ data: { seeded: true, shown: false }, ok: true });
  expect(standing).toMatchObject({ data: { seeded: false, shown: false }, ok: true });
});

test.each([
  ["studio.itinerary.createOpen", "create"],
  ["studio.itinerary.suggestOpen", "suggest"],
] as const)(
  "%s over a staged import asks the shared prompt and ends the import session on a yes",
  async (name, content) => {
    const bus = studioToolBus();
    const confirm = vi.fn(async () => true);
    const ctx: StudioToolContext = { ...makeCtx(["authenticated"]), confirm };
    openImportDraft(ctx);

    const result = await bus.dispatch(ctx, name, {});

    expect(result.ok).toBe(true);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledWith(
      expect.objectContaining({ confirmLabel: "editor.unsavedEdits.discard", name }),
    );
    expect(ctx.ui.getState().importSession).toBeNull();
    expect(ctx.ui.getState().openContent).toBe(content);
  },
);

test("studio.itinerary.import.open over a staged suggestion that the reader keeps leaves the suggestion and its surface", async () => {
  const bus = studioToolBus();
  const confirm = vi.fn(async () => false);
  const ctx: StudioToolContext = { ...makeCtx(["authenticated"]), confirm };
  await bus.dispatch(ctx, "studio.itinerary.suggestOpen", {});
  ctx.ui.getState().setSuggestDraft({ activityId: null, segments: [], waypoints: [] });
  const session = ctx.ui.getState().suggestSession;

  const result = await bus.dispatch(ctx, "studio.itinerary.import.open", {});

  expect(result).toMatchObject({ code: "confirmation-denied", ok: false });
  expect(ctx.ui.getState().suggestSession).toBe(session);
  expect(ctx.ui.getState().importSession).toBeNull();
  expect(ctx.ui.getState().openContent).toBe("suggest");
});

test("studio.itinerary.createOpen over an import that stages nothing ends the import session and asks nothing", async () => {
  const bus = studioToolBus();
  const confirm = vi.fn(async () => true);
  const ctx: StudioToolContext = { ...makeCtx(["authenticated"]), confirm };
  await bus.dispatch(ctx, "studio.itinerary.import.open", { provider: "fit" });

  await bus.dispatch(ctx, "studio.itinerary.createOpen", {});

  expect(confirm).not.toHaveBeenCalled();
  expect(ctx.ui.getState().importSession).toBeNull();
  expect(ctx.ui.getState().openContent).toBe("create");
});

test("studio.sidenav.back from an import that stages nothing ends the session, and the next open seeds a fresh one", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated"]);
  await bus.dispatch(ctx, "studio.itinerary.import.open", { provider: "fit" });

  const back = await bus.dispatch(ctx, "studio.sidenav.back", {});
  const reopened = await bus.dispatch(ctx, "studio.itinerary.import.open", {});

  expect(back).toEqual({ ok: true, summary: "Closed the import surface." });
  expect(reopened).toMatchObject({ data: { seeded: true, shown: true }, ok: true });
  expect(ctx.ui.getState().importSession?.provider).toBe("gpx");
});
