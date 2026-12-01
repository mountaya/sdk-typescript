import { describe, expect, test, vi } from "vite-plus/test";

import type { MapViewport } from "@mountaya/elements/editor";
import { createMapClientSpy } from "@mountaya/elements/testing";

import { makeCtx, makeItinerary } from "../../../test/itineraryTestHelpers.js";
import { studioToolBus } from "../../testing/studio.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";

/**
 * The readers an agent run starts from, each dispatched for what it answers and for what it
 * refuses: the view, the selection, the active overlay, the open itinerary and the whole state.
 *
 * They read the store and the map and write neither, so every case states the state it reads.
 */

/** readerCtx is a signed-in context with no map and no persistence seam. */
const readerCtx = (): StudioToolContext => ({ ...makeCtx(["authenticated"]), map: null });

describe("studio.map.getView", () => {
  test("with no map mounted, answers no-map and no data", async () => {
    const result = await studioToolBus().dispatch(readerCtx(), "studio.map.getView", {});

    expect(result).toEqual({ code: "no-map", error: "no map is currently mounted", ok: false });
  });

  test("answers the center, the zoom and the bearing the map states, and says where it looks", async () => {
    const map = createMapClientSpy(vi.fn, {
      getBearing: () => 135,
      getViewport: (): MapViewport => ({ center: [6.88, 45.85], zoom: 11.5 }),
    });
    const ctx: StudioToolContext = { ...readerCtx(), map };

    const result = await studioToolBus().dispatch(ctx, "studio.map.getView", {});

    expect(result).toEqual({
      data: { bearing: 135, center: [6.88, 45.85], zoom: 11.5 },
      ok: true,
      summary: "View centered at [6.88, 45.85], zoom 11.5.",
    });
  });
});

describe("studio.selection.get", () => {
  test("answers a null selection while nothing is selected, and says so", async () => {
    const result = await studioToolBus().dispatch(readerCtx(), "studio.selection.get", {});

    expect(result).toEqual({
      data: { selection: null },
      ok: true,
      summary: "Nothing is selected.",
    });
  });

  test("answers the kind and the id of what is selected, and nothing else of the slot", async () => {
    const ctx = readerCtx();
    ctx.ui.getState().setActiveItinerary(makeItinerary());
    ctx.ui.getState().select({ id: "seg-b", kind: "segment" });

    const result = await studioToolBus().dispatch(ctx, "studio.selection.get", {});

    expect(result).toEqual({
      data: { selection: { id: "seg-b", kind: "segment" } },
      ok: true,
      summary: "Selected segment: seg-b.",
    });
  });
});

describe("studio.overlay.getActive", () => {
  test("answers no overlay, the terrain and the enrichments of a store nothing wrote", async () => {
    const ctx = readerCtx();
    const { activeEnrichments, terrain } = ctx.ui.getState();

    const result = await studioToolBus().dispatch(ctx, "studio.overlay.getActive", {});

    expect(result).toEqual({
      data: { active: null, enrichments: activeEnrichments, terrain, timestamp: null },
      ok: true,
      summary: "No active overlay.",
    });
  });

  test("answers the overlay, its timestamp, the terrain and the enrichments the store holds", async () => {
    const ctx = readerCtx();
    ctx.ui.getState().setActiveOverlay("snow-depth");
    ctx.ui.getState().setOverlayTimestamp("2026-01-10T06:00:00Z");
    ctx.ui.getState().setTerrain("satellite");
    ctx.ui.getState().setEnrichment("webcams", true);

    const result = await studioToolBus().dispatch(ctx, "studio.overlay.getActive", {});

    expect(result).toEqual({
      data: {
        active: "snow-depth",
        enrichments: ctx.ui.getState().activeEnrichments,
        terrain: "satellite",
        timestamp: "2026-01-10T06:00:00Z",
      },
      ok: true,
      summary: "Active overlay: snow-depth.",
    });
    expect(ctx.ui.getState().activeEnrichments).toContain("webcams");
  });

  test("answers its own list of enrichments, so a caller that edits it leaves the store's alone", async () => {
    const ctx = readerCtx();
    const held = ctx.ui.getState().activeEnrichments;

    const result = await studioToolBus().dispatch(ctx, "studio.overlay.getActive", {});

    expect(result.ok && result.data.enrichments).not.toBe(held);
    expect(result.ok && result.data.enrichments).toEqual(held);
  });
});

describe("studio.itinerary.getActive", () => {
  test("answers a null itinerary while none is open, and says so", async () => {
    const result = await studioToolBus().dispatch(readerCtx(), "studio.itinerary.getActive", {});

    expect(result).toEqual({
      data: { itinerary: null },
      ok: true,
      summary: "No itinerary is open.",
    });
  });

  test("counts the segments and the waypoints of the open itinerary in its summary", async () => {
    const ctx = readerCtx();
    ctx.ui.getState().setActiveItinerary(makeItinerary());

    const result = await studioToolBus().dispatch(ctx, "studio.itinerary.getActive", {});

    expect(result.ok && result.summary).toBe(
      "Itinerary “Test itinerary”: 2 segment(s), 2 waypoint(s).",
    );
    expect(result.ok && result.data.itinerary?.id).toBe("itin-1");
  });
});

describe("studio.state.get", () => {
  test("with no itinerary open, says so and answers a state that holds none", async () => {
    const result = await studioToolBus().dispatch(readerCtx(), "studio.state.get", {});

    expect(result.ok && result.summary).toBe("Studio state: no itinerary open.");
    expect(result.ok && result.data.itinerary).toBeNull();
    expect(result.ok && result.data.view).toBeNull();
    expect(result.ok && result.data.selection).toBeNull();
  });

  test("names the open itinerary and counts its segments, and answers the selection beside it", async () => {
    const ctx = readerCtx();
    ctx.ui.getState().setActiveItinerary(makeItinerary());
    ctx.ui.getState().select({ id: "wp-a", kind: "waypoint" });

    const result = await studioToolBus().dispatch(ctx, "studio.state.get", {});

    expect(result.ok && result.summary).toBe(
      "Studio state: itinerary “Test itinerary” with 2 segment(s).",
    );
    expect(result.ok && result.data.itinerary?.name).toBe("Test itinerary");
    expect(result.ok && result.data.selection).toEqual({ id: "wp-a", kind: "waypoint" });
    expect(result.ok && result.data.capabilities).toEqual(["authenticated"]);
  });
});

describe("studio.overlay.listAvailable", () => {
  test("with no persistence seam, answers no-api and reads no manifest", async () => {
    const result = await studioToolBus().dispatch(readerCtx(), "studio.overlay.listAvailable", {});

    expect(result).toEqual({ code: "no-api", error: "no data-api seam", ok: false });
  });
});

describe("the readers and a viewer who is not signed in", () => {
  test.each([
    "studio.map.getView",
    "studio.selection.get",
    "studio.overlay.getActive",
    "studio.itinerary.getActive",
    "studio.state.get",
    "studio.overlay.listAvailable",
  ] as const)(
    "%s is refused to an embed's capability set, before it reads anything",
    async (name) => {
      const getViewport = vi.fn((): MapViewport => ({ center: [0, 0], zoom: 0 }));
      const ctx: StudioToolContext = {
        ...makeCtx(["embedding"]),
        map: createMapClientSpy(vi.fn, { getViewport }),
      };

      const result = await studioToolBus().dispatch(ctx, name, {});

      expect(result).toMatchObject({ code: "capability-denied", ok: false });
      expect(getViewport).not.toHaveBeenCalled();
    },
  );
});
