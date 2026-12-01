import { describe, expect, test, vi } from "vite-plus/test";

import { createMapClientSpy } from "@mountaya/elements/testing";

import { makeApiCtx, makeItinerary } from "../../../test/editorTestHelpers.js";
import { fakeStudioCache, studioToolBus } from "../../testing/studio.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";

/**
 * The handle prompt's verbs on a segment whose end is pinned.
 *
 * A segment that has a successor ends where the successor starts. Its last via is that meeting
 * point: it stays, and it stays last.
 */

/** A routed draft of three vias, start to end. */
const DRAFT: [number, number][] = [
  [6, 45],
  [6.1, 45.1],
  [6.2, 45.2],
];

/** A directions edit armed on `seg-a` over `vias`, with the pins a case states. */
const armed = (
  vias: [number, number][],
  pins: { pinnedEnd?: [number, number]; pinnedStart?: [number, number] },
) => {
  const map = createMapClientSpy(vi.fn, {
    getSegmentDraft: () => vias.map((via) => [...via]),
  });
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache(), { map });
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a", ...pins });

  return { ctx, map };
};

describe("studio.itinerary.segment.via.remove under a pinned end", () => {
  test("refuses the last point, which meets the next segment, and writes nothing", async () => {
    const { ctx, map } = armed(DRAFT, { pinnedEnd: [6.2, 45.2] });

    const result = await studioToolBus().dispatch(ctx, "studio.itinerary.segment.via.remove", {
      index: 2,
    });

    expect(result).toMatchObject({
      code: "invalid-input",
      error: "the last point meets the next segment and cannot be removed",
      ok: false,
    });
    expect(map.applySegmentDraft).not.toHaveBeenCalled();
    expect(ctx.ui.getState().segmentEditSession?.past).toEqual([]);
  });

  test("removes a point between the two ends, and leaves the end where it is", async () => {
    const { ctx, map } = armed(DRAFT, { pinnedEnd: [6.2, 45.2] });

    const result = await studioToolBus().dispatch(ctx, "studio.itinerary.segment.via.remove", {
      index: 1,
    });

    expect(result.ok).toBe(true);
    expect(map.applySegmentDraft).toHaveBeenCalledWith([
      [6, 45],
      [6.2, 45.2],
    ]);
  });

  test("removes the first point when the start is free, with the end pinned", async () => {
    const { ctx, map } = armed(DRAFT, { pinnedEnd: [6.2, 45.2] });

    const result = await studioToolBus().dispatch(ctx, "studio.itinerary.segment.via.remove", {
      index: 0,
    });

    expect(result.ok).toBe(true);
    expect(map.applySegmentDraft).toHaveBeenCalledWith([
      [6.1, 45.1],
      [6.2, 45.2],
    ]);
  });

  test("removes the last point when no end is pinned", async () => {
    const { ctx, map } = armed(DRAFT, {});

    const result = await studioToolBus().dispatch(ctx, "studio.itinerary.segment.via.remove", {
      index: 2,
    });

    expect(result.ok).toBe(true);
    expect(map.applySegmentDraft).toHaveBeenCalledWith([
      [6, 45],
      [6.1, 45.1],
    ]);
  });

  test("names the pin it refuses on, before it counts the points that would be left", async () => {
    const pair: [number, number][] = [
      [6, 45],
      [6.2, 45.2],
    ];
    const { ctx } = armed(pair, { pinnedEnd: [6.2, 45.2], pinnedStart: [6, 45] });
    const bus = studioToolBus();

    const first = await bus.dispatch(ctx, "studio.itinerary.segment.via.remove", { index: 0 });
    const last = await bus.dispatch(ctx, "studio.itinerary.segment.via.remove", { index: 1 });

    expect(first.ok ? "" : first.error).toContain("continues the previous segment");
    expect(last.ok ? "" : last.error).toContain("meets the next segment");
  });
});

describe("studio.itinerary.segment.via.repeat under a pinned end", () => {
  test("splices the repeated point in front of the end, which stays last", async () => {
    const { ctx, map } = armed(DRAFT, { pinnedEnd: [6.2, 45.2] });

    const result = await studioToolBus().dispatch(ctx, "studio.itinerary.segment.via.repeat", {
      index: 0,
    });

    expect(result.ok).toBe(true);
    expect(map.applySegmentDraft).toHaveBeenCalledWith([
      [6, 45],
      [6.1, 45.1],
      [6, 45],
      [6.2, 45.2],
    ]);
    expect(ctx.ui.getState().segmentEditSession?.past).toHaveLength(1);
  });

  test("splices a repeat of the end itself in front of the end", async () => {
    const { ctx, map } = armed(DRAFT, { pinnedEnd: [6.2, 45.2] });

    await studioToolBus().dispatch(ctx, "studio.itinerary.segment.via.repeat", { index: 2 });

    expect(map.applySegmentDraft).toHaveBeenCalledWith([
      [6, 45],
      [6.1, 45.1],
      [6.2, 45.2],
      [6.2, 45.2],
    ]);
  });

  test("hands the map a copy of the point, and not the draft's own position", async () => {
    const { ctx, map } = armed(DRAFT, { pinnedEnd: [6.2, 45.2] });

    await studioToolBus().dispatch(ctx, "studio.itinerary.segment.via.repeat", { index: 0 });

    const [applied] = vi.mocked(map.applySegmentDraft).mock.calls[0] ?? [];
    expect(applied?.[2]).toEqual(applied?.[0]);
    expect(applied?.[2]).not.toBe(applied?.[0]);
  });
});

describe("studio.itinerary.segment.editCommit with no persistence seam", () => {
  test("answers no-api and leaves the edit open", async () => {
    const { ctx } = armed(DRAFT, {});
    const unbound: StudioToolContext = { ...ctx, api: undefined };

    const result = await studioToolBus().dispatch(unbound, "studio.itinerary.segment.editCommit", {
      itineraryId: "itin-1",
      mode: "directions",
      segmentId: "seg-a",
      vias: DRAFT,
    });

    expect(result).toMatchObject({ code: "no-api", ok: false });
    expect(unbound.ui.getState().segmentEditSession?.segmentId).toBe("seg-a");
  });
});
