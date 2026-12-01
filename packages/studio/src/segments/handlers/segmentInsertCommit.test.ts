import { beforeEach, describe, expect, test, vi } from "vite-plus/test";

import type { ItineraryWithDetails } from "@mountaya/client";

import { dataStub, makeApiCtx, makeItinerary } from "../../../test/editorTestHelpers.js";
import { fakeStudioCache, studioToolBus } from "../../testing/studio.js";
import type { SegmentInsertAnchor } from "../stores/segmentEdit.js";

/**
 * Where a segment drawn from a gutter lands in the chain.
 *
 * A session holds the gap it was opened on as "after this row", which is what the gutter has in
 * hand. The wire names the row BELOW the gap, as the create's `before_segment_id`. The commit
 * resolves one to the other against the chain as it is when the save is asked, and a gap with no
 * row below it is an append: a create that names no row.
 */

const apiSpies = vi.hoisted(() => ({
  createSegment: vi.fn(async () => ({ id: "seg-new", name: "Detour" })),
  updateSegment: vi.fn(async () => ({ id: "seg-a", name: "seg-a" })),
}));

vi.mock("../../itinerary/handlers/restItineraries.js", async () => {
  const actual = await vi.importActual<
    typeof import("../../itinerary/handlers/restItineraries.js")
  >("../../itinerary/handlers/restItineraries.js");

  return {
    ...actual,
    createSegment: apiSpies.createSegment,
    updateSegment: apiSpies.updateSegment,
  };
});

beforeEach(() => {
  apiSpies.createSegment.mockClear();
  apiSpies.updateSegment.mockClear();
});

/** The vias the draw below is saved with. */
const VIAS: [number, number][] = [
  [6, 45],
  [6.2, 45.2],
];

/**
 * Saves a segment drawn on `itinerary` from the gap `anchor` names, or from no gap when it is
 * left out, and answers the commit's result.
 */
const saveDrawn = async (
  itinerary: ItineraryWithDetails,
  anchor: SegmentInsertAnchor | undefined,
) => {
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(itinerary);
  ctx.ui.getState().beginSegmentEdit({
    draftName: "Detour",
    insertAnchor: anchor,
    mode: "directions",
    segmentId: "seg-new",
  });

  return studioToolBus().dispatch(ctx, "studio.itinerary.segment.editCommit", {
    color: "#1971c2",
    itineraryId: itinerary.id,
    mode: "directions",
    name: "Detour",
    vias: VIAS,
  });
};

describe("a segment drawn from a gap between two rows", () => {
  test("is inserted before the row below the gap, with its name, its mode, its colour and its vias", async () => {
    const result = await saveDrawn(makeItinerary(), { afterSegmentId: "seg-a" });

    expect(result.ok).toBe(true);
    expect(apiSpies.createSegment).toHaveBeenCalledTimes(1);
    expect(apiSpies.createSegment).toHaveBeenCalledWith(dataStub, "itin-1", {
      before_segment_id: "seg-b",
      color: "#1971c2",
      // A routed segment travels as its vias, in the collection the wire takes a geometry in.
      geojson: {
        geometries: [{ coordinates: VIAS, type: "MultiPoint" }],
        type: "GeometryCollection",
      },
      mode: "directions",
      name: "Detour",
    });
  });

  test("reads the row below the gap off the chain as it is when the save is asked", async () => {
    const reordered = makeItinerary();
    const [first, second] = reordered.segments;

    await saveDrawn(
      { ...reordered, segments: first && second ? [second, first] : [] },
      { afterSegmentId: "seg-b" },
    );

    expect(apiSpies.createSegment).toHaveBeenCalledWith(
      dataStub,
      "itin-1",
      expect.objectContaining({ before_segment_id: "seg-a" }),
    );
  });
});

describe("a segment drawn from the gap above the first row", () => {
  test("is inserted before the head of the chain", async () => {
    await saveDrawn(makeItinerary(), { afterSegmentId: null });

    expect(apiSpies.createSegment).toHaveBeenCalledTimes(1);
    expect(apiSpies.createSegment).toHaveBeenCalledWith(
      dataStub,
      "itin-1",
      expect.objectContaining({ before_segment_id: "seg-a" }),
    );
  });

  test("is appended when the chain is empty: with no row to land before, the gap is the tail", async () => {
    const result = await saveDrawn({ ...makeItinerary(), segments: [] }, { afterSegmentId: null });

    // A create that names no row is the append; one that names a row is an insert.
    expect(result.ok).toBe(true);
    expect(apiSpies.createSegment).toHaveBeenCalledTimes(1);
    expect(apiSpies.createSegment).toHaveBeenCalledWith(dataStub, "itin-1", {
      color: "#1971c2",
      geojson: {
        geometries: [{ coordinates: VIAS, type: "MultiPoint" }],
        type: "GeometryCollection",
      },
      mode: "directions",
      name: "Detour",
    });
  });

  test("is inserted before a row that joined an empty chain while it was drawn", async () => {
    const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
    ctx.ui.getState().setActiveItinerary({ ...makeItinerary(), segments: [] });
    ctx.ui.getState().beginSegmentEdit({
      draftName: "Detour",
      insertAnchor: { afterSegmentId: null },
      mode: "directions",
      segmentId: "seg-new",
    });
    // A collaborator's segment lands while the draw is open.
    ctx.ui.getState().setActiveItinerary(makeItinerary());

    await studioToolBus().dispatch(ctx, "studio.itinerary.segment.editCommit", {
      itineraryId: "itin-1",
      mode: "directions",
      name: "Detour",
      vias: VIAS,
    });

    expect(apiSpies.createSegment).toHaveBeenCalledTimes(1);
    expect(apiSpies.createSegment).toHaveBeenCalledWith(
      dataStub,
      "itin-1",
      expect.objectContaining({ before_segment_id: "seg-a" }),
    );
  });
});

describe("a segment drawn with no row below it", () => {
  test("is appended when its gap follows the last row", async () => {
    const result = await saveDrawn(makeItinerary(), { afterSegmentId: "seg-b" });

    expect(result.ok).toBe(true);
    expect(apiSpies.createSegment).toHaveBeenCalledTimes(1);
    expect(apiSpies.createSegment).toHaveBeenCalledWith(
      dataStub,
      "itin-1",
      expect.objectContaining({ mode: "directions", name: "Detour" }),
    );
    expect(apiSpies.createSegment).toHaveBeenCalledWith(
      dataStub,
      "itin-1",
      expect.not.objectContaining({ before_segment_id: expect.anything() }),
    );
  });

  test("is appended when it was drawn from no gap at all", async () => {
    await saveDrawn(makeItinerary(), undefined);

    expect(apiSpies.createSegment).toHaveBeenCalledTimes(1);
    expect(apiSpies.createSegment).toHaveBeenCalledWith(
      dataStub,
      "itin-1",
      expect.not.objectContaining({ before_segment_id: expect.anything() }),
    );
  });
});

describe("an insert the API refuses", () => {
  test("keeps the edit open on the draw, and answers the refusal", async () => {
    apiSpies.createSegment.mockRejectedValueOnce(new Error("the chain moved"));
    const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
    ctx.ui.getState().setActiveItinerary(makeItinerary());
    ctx.ui.getState().beginSegmentEdit({
      draftName: "Detour",
      insertAnchor: { afterSegmentId: "seg-a" },
      mode: "directions",
      segmentId: "seg-new",
    });

    const result = await studioToolBus().dispatch(ctx, "studio.itinerary.segment.editCommit", {
      itineraryId: "itin-1",
      mode: "directions",
      name: "Detour",
      vias: VIAS,
    });

    expect(result.ok).toBe(false);
    expect(ctx.ui.getState().segmentEditSession?.segmentId).toBe("seg-new");
    expect(ctx.ui.getState().segmentEditSession?.insertAnchor).toEqual({ afterSegmentId: "seg-a" });
  });
});
