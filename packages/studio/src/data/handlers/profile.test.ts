import { expect, test, vi } from "vite-plus/test";

import type { MapClient } from "@mountaya/elements/editor";
import { createMapClientSpy } from "@mountaya/elements/testing";

import { makeItinerary } from "../../../test/itineraryTestHelpers.js";
import { createUiStore, selectProfilePaceKmh } from "../../chrome/stores/uiStore.js";
import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";
import { type FakeViewer, fakeViewer, studioToolBus } from "../../testing/studio.js";
import type { StudioCapability } from "../../viewer/rules/capabilities.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import { studioEntitlementSchema } from "../../viewer/rules/viewer.js";

/**
 * makeCtx assembles a tool context over a spied map and a fresh viewer. The
 * follow-marker tool gates on no entitlement, so the default unentitled viewer is
 * also the path under test for "every viewer can place a marker".
 */
const makeCtx = (map: MapClient | null): { ctx: StudioToolContext; viewer: FakeViewer } => {
  const viewer = fakeViewer();

  return {
    ctx: {
      // The follow-marker is an embed-capable display verb, so the ctx carries
      // the signed-in studio's grant (authenticated + the additive embed display
      // peer), matching the real StudioProvider surface.
      capabilities: new Set<StudioCapability>(["authenticated", "embedding"]),
      map,
      saveFile: inertStudioSaveFile,
      ui: createUiStore(),
      viewer,
    },
    viewer,
  };
};

test("studio.itinerary.profileMarker.set places the marker for an entitled viewer", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn);
  const { ctx, viewer } = makeCtx(map);
  // Holding everything is one half of the rule this tool states; the viewer holding nothing
  // below is the other. Neither changes the answer, which is what "no gate at this seam" means.
  viewer.setEntitlements(...studioEntitlementSchema.options);

  const result = await bus.dispatch(ctx, "studio.itinerary.profileMarker.set", {
    lngLat: [6.88, 45.85],
  });

  expect(result.ok).toBe(true);
  expect(map.setProfileMarker).toHaveBeenCalledWith([6.88, 45.85], null);
});

test("studio.itinerary.profileMarker.set forwards the activity pin descriptor to the map", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn);
  const { ctx } = makeCtx(map);

  const icon = {
    background: "rgba(0, 0, 0, 0.04)",
    color: "rgb(100, 116, 139)",
    url: "/glyph.svg",
  };
  const result = await bus.dispatch(ctx, "studio.itinerary.profileMarker.set", {
    icon,
    lngLat: [6.88, 45.85],
  });

  expect(result.ok).toBe(true);
  expect(map.setProfileMarker).toHaveBeenCalledWith([6.88, 45.85], icon);
});

test("studio.itinerary.profileMarker.set forwards null to clear the marker", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn);
  const { ctx } = makeCtx(map);

  const result = await bus.dispatch(ctx, "studio.itinerary.profileMarker.set", { lngLat: null });

  expect(result.ok).toBe(true);
  expect(map.setProfileMarker).toHaveBeenCalledWith(null, null);
});

test("studio.itinerary.profileMarker.set places the marker for an unentitled viewer", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn);
  // The default identity holds nothing; the follow-marker is open to every viewer.
  const { ctx } = makeCtx(map);

  const result = await bus.dispatch(ctx, "studio.itinerary.profileMarker.set", {
    lngLat: [6.88, 45.85],
  });

  expect(result.ok).toBe(true);
  expect(map.setProfileMarker).toHaveBeenCalledWith([6.88, 45.85], null);
});

test("studio.itinerary.profileMarker.set fails when no map is mounted", async () => {
  const bus = studioToolBus();
  const { ctx } = makeCtx(null);

  const result = await bus.dispatch(ctx, "studio.itinerary.profileMarker.set", {
    lngLat: [6.88, 45.85],
  });

  expect(result).toMatchObject({ ok: false });
});

test("studio.itinerary.profileMarker.set rejects a malformed coordinate at the bus boundary", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn);
  const { ctx } = makeCtx(map);

  const result = await bus.dispatch(ctx, "studio.itinerary.profileMarker.set", {
    lngLat: [6.88],
  });

  expect(result).toMatchObject({ ok: false });
  expect(map.setProfileMarker).not.toHaveBeenCalled();
});

test("studio.itinerary.profile.sheet.set opens the compact sheet to a snap point", async () => {
  const bus = studioToolBus();
  const { ctx } = makeCtx(createMapClientSpy(vi.fn));

  const result = await bus.dispatch(ctx, "studio.itinerary.profile.sheet.set", { snap: "full" });

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().profileSheetSnap).toBe("full");
});

test("the sheet tool is embed-capable, so the embed and share surfaces size their own profile", async () => {
  const bus = studioToolBus();
  // A read-only embed holds "embedding" alone. Without the grant a visitor could not
  // reach the analysis at all on a phone: the desktop reveal is hover-only.
  const ctx = {
    ...makeCtx(createMapClientSpy(vi.fn)).ctx,
    capabilities: new Set<StudioCapability>(["embedding"]),
  };

  const result = await bus.dispatch(ctx, "studio.itinerary.profile.sheet.set", { snap: "peek" });

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().profileSheetSnap).toBe("peek");
});

test("an unknown snap is refused at the boundary", async () => {
  const bus = studioToolBus();
  const { ctx } = makeCtx(createMapClientSpy(vi.fn));

  const result = await bus.dispatchUnsafe(ctx, "studio.itinerary.profile.sheet.set", {
    snap: "tall",
  });

  expect(result.ok).toBe(false);
  expect(ctx.ui.getState().profileSheetSnap).toBe("half");
});

test("studio.itinerary.profile.pace.set keys the reader's pace to the itinerary that is open", async () => {
  const bus = studioToolBus();
  const { ctx } = makeCtx(null);
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const result = await bus.dispatch(ctx, "studio.itinerary.profile.pace.set", { speedKmh: 4.5 });

  expect(result).toEqual({ ok: true, summary: "Reading the itinerary at 4.5 km/h." });
  expect(ctx.ui.getState().profilePace).toEqual({ itineraryId: "itin-1", speedKmh: 4.5 });
  expect(selectProfilePaceKmh("itin-1")(ctx.ui.getState())).toBe(4.5);
  // Keyed, so another itinerary reads its author's pace with nothing cleared.
  expect(selectProfilePaceKmh("itin-2")(ctx.ui.getState())).toBeNull();
});

test("the pace tool writes the store and no itinerary: the committed speeds stay as they are", async () => {
  const bus = studioToolBus();
  const { ctx } = makeCtx(null);
  const itinerary = makeItinerary();
  ctx.ui.getState().setActiveItinerary(itinerary);

  await bus.dispatch(ctx, "studio.itinerary.profile.pace.set", { speedKmh: 12 });

  expect(ctx.ui.getState().activeItinerary).toBe(itinerary);
});

test("studio.itinerary.profile.pace.set refuses a pace with no itinerary open, and stores none", async () => {
  // An ordering mistake and no fault: there is nothing to key the override to.
  const bus = studioToolBus();
  const { ctx } = makeCtx(null);

  const result = await bus.dispatch(ctx, "studio.itinerary.profile.pace.set", { speedKmh: 4.5 });

  expect(result).toEqual({
    code: "no-session",
    error: "no itinerary is currently open",
    ok: false,
  });
  expect(ctx.ui.getState().profilePace).toBeNull();
});

test("studio.itinerary.profile.pace.set clears the override on null, with an itinerary open or with none", async () => {
  const bus = studioToolBus();
  const { ctx } = makeCtx(null);
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  await bus.dispatch(ctx, "studio.itinerary.profile.pace.set", { speedKmh: 4.5 });

  const cleared = await bus.dispatch(ctx, "studio.itinerary.profile.pace.set", { speedKmh: null });

  expect(cleared).toEqual({
    ok: true,
    summary: "Cleared the reader's pace; showing the author's figures.",
  });
  expect(ctx.ui.getState().profilePace).toBeNull();

  // A surface unmounting after its itinerary closed clears without checking first.
  await bus.dispatch(ctx, "studio.itinerary.profile.pace.set", { speedKmh: 6 });
  ctx.ui.getState().setActiveItinerary(null);
  const afterClose = await bus.dispatch(ctx, "studio.itinerary.profile.pace.set", {
    speedKmh: null,
  });

  expect(afterClose.ok).toBe(true);
  expect(ctx.ui.getState().profilePace).toBeNull();
});

test("the pace tool is embed-capable, so a visitor of a read-only embed reads at a pace of their own", async () => {
  const bus = studioToolBus();
  const ctx = { ...makeCtx(null).ctx, capabilities: new Set<StudioCapability>(["embedding"]) };
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const result = await bus.dispatch(ctx, "studio.itinerary.profile.pace.set", { speedKmh: 3 });

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().profilePace).toEqual({ itineraryId: "itin-1", speedKmh: 3 });
});

test.each([
  ["zero", 0],
  ["a negative speed", -4],
  ["text", "4.5"],
  ["no speed at all", undefined],
])("a pace of %s is refused at the boundary, and the override stands", async (_title, speedKmh) => {
  const bus = studioToolBus();
  const { ctx } = makeCtx(null);
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  await bus.dispatch(ctx, "studio.itinerary.profile.pace.set", { speedKmh: 4.5 });

  const result = await bus.dispatchUnsafe(ctx, "studio.itinerary.profile.pace.set", { speedKmh });

  expect(result).toMatchObject({ code: "invalid-input", ok: false });
  expect(ctx.ui.getState().profilePace).toEqual({ itineraryId: "itin-1", speedKmh: 4.5 });
});
