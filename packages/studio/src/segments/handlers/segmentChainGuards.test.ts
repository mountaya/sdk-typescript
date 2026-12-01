import { beforeEach, describe, expect, test, vi } from "vite-plus/test";

import { fakeStudioClient } from "../../../test/clientTestHelpers.js";
import { makeApiCtx, makeItinerary, makeSegment } from "../../../test/itineraryTestHelpers.js";
import { fakeStudioCache, fakeViewer, studioToolBus } from "../../testing/studio.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";

/**
 * What the chain-shaping verbs answer when the chain is not what they were asked about: a pick
 * whose segment left, a draw anchored on a row that is gone, a draw on an empty chain, and an
 * engine change of a segment a collaborator holds.
 */

const restSpies = vi.hoisted(() => ({
  convertSegment: vi.fn(),
  createSegment: vi.fn(),
  mergeSegment: vi.fn(),
  splitSegment: vi.fn(),
  updateSegment: vi.fn(),
}));

vi.mock("../../itinerary/handlers/restItineraries.js", async () => {
  const actual = await vi.importActual<
    typeof import("../../itinerary/handlers/restItineraries.js")
  >("../../itinerary/handlers/restItineraries.js");

  return {
    ...actual,
    convertSegment: restSpies.convertSegment,
    createSegment: restSpies.createSegment,
    mergeSegment: restSpies.mergeSegment,
    splitSegment: restSpies.splitSegment,
    updateSegment: restSpies.updateSegment,
  };
});

beforeEach(() => {
  restSpies.createSegment.mockReset();
  restSpies.updateSegment.mockReset();
  restSpies.mergeSegment.mockReset();
  restSpies.convertSegment.mockReset();
  restSpies.splitSegment.mockReset();
});

/**
 * An editor over the fixture itinerary, with its own bus and a prompt that records what it is
 * asked and accepts, unless a case hands it another answer.
 */
const editor = (answer: () => Promise<boolean> = async () => true) => {
  const bus = studioToolBus();
  const confirm = vi.fn(answer);
  const ctx: StudioToolContext = {
    ...makeApiCtx(["editor"], fakeStudioCache()),
    bus,
    confirm,
  };
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  return { bus, confirm, ctx };
};

describe("studio.itinerary.segment.splitPickSet", () => {
  test("disarms the pick and answers not-found when its segment has left the chain", async () => {
    const { bus, ctx } = editor();
    await bus.dispatch(ctx, "studio.itinerary.segment.splitPickBegin", {
      itineraryId: "itin-1",
      segmentId: "seg-a",
    });
    // A collaborator's delete lands while the pick is armed.
    ctx.ui.getState().setActiveItinerary({ ...makeItinerary(), segments: [makeSegment("seg-b")] });

    const result = await bus.dispatch(ctx, "studio.itinerary.segment.splitPickSet", {
      lngLat: [6.005, 45],
    });

    expect(result).toMatchObject({ code: "not-found", ok: false });
    expect(result.ok ? "" : result.error).toContain("seg-a");
    // A pick that stayed armed would refuse every click after it with the same sentence.
    expect(ctx.ui.getState().segmentSplitPick).toBeNull();
    expect(restSpies.splitSegment).not.toHaveBeenCalled();
  });

  test("disarms the pick and answers not-found when another itinerary is open by then", async () => {
    const { bus, ctx } = editor();
    await bus.dispatch(ctx, "studio.itinerary.segment.splitPickBegin", {
      itineraryId: "itin-1",
      segmentId: "seg-a",
    });
    ctx.ui.getState().setActiveItinerary({ ...makeItinerary(), id: "itin-2" });

    const result = await bus.dispatch(ctx, "studio.itinerary.segment.splitPickSet", {
      lngLat: [6.005, 45],
    });

    expect(result).toMatchObject({ code: "not-found", ok: false });
    expect(ctx.ui.getState().segmentSplitPick).toBeNull();
  });

  test("keeps the pick armed on a click it refuses, so the next click is judged", async () => {
    const { bus, ctx } = editor();
    await bus.dispatch(ctx, "studio.itinerary.segment.splitPickBegin", {
      itineraryId: "itin-1",
      segmentId: "seg-a",
    });

    // The fixture segment starts at [6, 45]: a click on its start is on an end.
    const result = await bus.dispatch(ctx, "studio.itinerary.segment.splitPickSet", {
      lngLat: [6, 45],
    });

    expect(result).toMatchObject({ code: "split-on-end", ok: false });
    expect(ctx.ui.getState().segmentSplitPick).toEqual({
      itineraryId: "itin-1",
      segmentId: "seg-a",
    });
  });
});

describe("studio.itinerary.segment.splitPickBegin", () => {
  test("answers not-found for an itinerary that is not the one open, and arms nothing", async () => {
    const { bus, ctx } = editor();

    const result = await bus.dispatch(ctx, "studio.itinerary.segment.splitPickBegin", {
      itineraryId: "itin-2",
      segmentId: "seg-a",
    });

    expect(result).toMatchObject({ code: "not-found", ok: false });
    expect(result.ok ? "" : result.error).toContain("itin-2");
    expect(ctx.ui.getState().segmentSplitPick).toBeNull();
  });

  test("answers not-found for a segment the open chain does not hold, and arms nothing", async () => {
    const { bus, ctx } = editor();

    const result = await bus.dispatch(ctx, "studio.itinerary.segment.splitPickBegin", {
      itineraryId: "itin-1",
      segmentId: "seg-gone",
    });

    expect(result).toMatchObject({ code: "not-found", ok: false });
    expect(result.ok ? "" : result.error).toContain("seg-gone");
    expect(ctx.ui.getState().segmentSplitPick).toBeNull();
  });

  test("is refused while a create's request holds the editor, and arms nothing", async () => {
    const { bus, ctx } = editor();
    ctx.ui.getState().reserveEditor({ kind: "create" });

    const result = await bus.dispatch(ctx, "studio.itinerary.segment.splitPickBegin", {
      itineraryId: "itin-1",
      segmentId: "seg-a",
    });

    expect(result).toEqual({
      code: "edit-in-progress",
      error: "edit-in-progress: create",
      ok: false,
    });
    expect(ctx.ui.getState().segmentSplitPick).toBeNull();
  });
});

describe("studio.itinerary.segment.insertBegin", () => {
  test("answers not-found for an anchor the chain does not hold, and arms nothing", async () => {
    const { bus, ctx } = editor();

    const result = await bus.dispatch(ctx, "studio.itinerary.segment.insertBegin", {
      afterSegmentId: "seg-gone",
      itineraryId: "itin-1",
      mode: "linestring",
    });

    expect(result).toMatchObject({ code: "not-found", ok: false });
    expect(result.ok ? "" : result.error).toContain("seg-gone");
    expect(ctx.ui.getState().segmentEditSession).toBeNull();
  });

  test("on an empty chain, arms a draw at the head with neither end pinned and nothing seeded", async () => {
    const { bus, ctx } = editor();
    ctx.ui.getState().setActiveItinerary({ ...makeItinerary(), segments: [] });

    const result = await bus.dispatch(ctx, "studio.itinerary.segment.insertBegin", {
      afterSegmentId: null,
      itineraryId: "itin-1",
      mode: "linestring",
    });

    expect(result.ok).toBe(true);
    expect(ctx.ui.getState().segmentEditSession).toMatchObject({
      insertAnchor: { afterSegmentId: null },
      pinnedEnd: null,
      pinnedStart: null,
      seedVias: [],
    });
  });

  test("on an empty chain, derives the first segment's default name, a colour and an id", async () => {
    const { bus, ctx } = editor();
    ctx.ui.getState().setActiveItinerary({ ...makeItinerary(), segments: [] });
    ctx.ids = { next: () => "seg-minted" };

    await bus.dispatch(ctx, "studio.itinerary.segment.insertBegin", {
      afterSegmentId: null,
      itineraryId: "itin-1",
      mode: "linestring",
    });

    // What a control that opens an append needs, so it assembles none of it.
    expect(ctx.ui.getState().segmentEditSession).toMatchObject({
      draftColor: expect.stringMatching(/^#[0-9a-f]{6}$/),
      draftName: "Segment #1",
      segmentId: "seg-minted",
    });
  });

  test("answers not-found for an itinerary that is not the one open", async () => {
    const { bus, ctx } = editor();

    const result = await bus.dispatch(ctx, "studio.itinerary.segment.insertBegin", {
      afterSegmentId: null,
      itineraryId: "itin-9",
      mode: "linestring",
    });

    expect(result).toMatchObject({ code: "not-found", ok: false });
    expect(ctx.ui.getState().segmentEditSession).toBeNull();
  });
});

describe("studio.itinerary.segment.setMode", () => {
  test("is refused on a segment a collaborator holds, naming the holder, and writes nothing", async () => {
    const { bus, ctx } = editor();
    ctx.ui
      .getState()
      .collabSetLock({ id: "itin-1", kind: "itineraries" }, "segment", "seg-a", "peer-1");

    const result = await bus.dispatch(ctx, "studio.itinerary.segment.setMode", {
      itineraryId: "itin-1",
      mode: "directions",
      segmentId: "seg-a",
    });

    expect(result).toEqual({ code: "collab-locked", error: "collab-locked: peer-1", ok: false });
    expect(restSpies.convertSegment).not.toHaveBeenCalled();
  });

  test("goes through on a segment whose neighbour a collaborator holds: the engine of one segment is its own", async () => {
    restSpies.convertSegment.mockResolvedValue(makeItinerary());
    const { bus, ctx } = editor();
    ctx.ui
      .getState()
      .collabSetLock({ id: "itin-1", kind: "itineraries" }, "segment", "seg-b", "peer-1");

    const result = await bus.dispatch(ctx, "studio.itinerary.segment.setMode", {
      itineraryId: "itin-1",
      mode: "directions",
      segmentId: "seg-a",
    });

    expect(result.ok).toBe(true);
    expect(restSpies.convertSegment).toHaveBeenCalledWith(fakeStudioClient(), "itin-1", "seg-a", {
      mode: "directions",
    });
  });

  test("goes through on a segment the reader holds the lock of", async () => {
    restSpies.convertSegment.mockResolvedValue(makeItinerary());
    const viewer = fakeViewer();
    viewer.setUserId("user-1");
    const ctx: StudioToolContext = {
      ...makeApiCtx(["editor"], fakeStudioCache(), { viewer }),
      confirm: async () => true,
    };
    ctx.ui.getState().setActiveItinerary(makeItinerary());
    ctx.ui
      .getState()
      .collabSetLock({ id: "itin-1", kind: "itineraries" }, "segment", "seg-a", "user-1");

    const result = await studioToolBus().dispatch(ctx, "studio.itinerary.segment.setMode", {
      itineraryId: "itin-1",
      mode: "directions",
      segmentId: "seg-a",
    });

    expect(result.ok).toBe(true);
    expect(restSpies.convertSegment).toHaveBeenCalledTimes(1);
  });
});

/** The verbs that reshape the chain behind a prompt, each asked of `seg-a`. */
const CHAIN_VERBS = [
  ["studio.itinerary.segment.merge", { itineraryId: "itin-1", segmentId: "seg-a" }, "mergeSegment"],
  [
    "studio.itinerary.segment.split",
    { fraction: 0.5, itineraryId: "itin-1", segmentId: "seg-a" },
    "splitSegment",
  ],
  [
    "studio.itinerary.segment.setMode",
    { itineraryId: "itin-1", mode: "directions", segmentId: "seg-a" },
    "convertSegment",
  ],
] as const;

describe("a chain verb while a segment's geometry edit is armed", () => {
  test.each(CHAIN_VERBS)(
    "%s is refused on the segment under edit before the reader is asked",
    async (name, input, write) => {
      restSpies[write].mockResolvedValue(makeItinerary());
      const { bus, confirm, ctx } = editor();
      await bus.dispatch(ctx, "studio.itinerary.segment.editBegin", {
        activitySlug: "hiking-and-trail",
        color: "#1971c2",
        mode: "linestring",
        segmentId: "seg-a",
      });

      const result = await bus.dispatchUnsafe(ctx, name, input);

      expect(result).toEqual({
        code: "edit-in-progress",
        error: "edit-in-progress: linestring",
        ok: false,
      });
      expect(confirm).not.toHaveBeenCalled();
      expect(restSpies[write]).not.toHaveBeenCalled();
      // The session the reader armed is theirs to end.
      expect(ctx.ui.getState().segmentEditSession?.segmentId).toBe("seg-a");
    },
  );

  test.each(CHAIN_VERBS)(
    "%s is refused while another segment of the chain is under edit",
    async (name, input, write) => {
      restSpies[write].mockResolvedValue(makeItinerary());
      const { bus, confirm, ctx } = editor();
      await bus.dispatch(ctx, "studio.itinerary.segment.editBegin", {
        activitySlug: "hiking-and-trail",
        color: "#1971c2",
        mode: "linestring",
        segmentId: "seg-b",
      });

      const result = await bus.dispatchUnsafe(ctx, name, input);

      // Each answers with the whole chain, which the armed session reads.
      expect(result).toMatchObject({ code: "edit-in-progress", ok: false });
      expect(confirm).not.toHaveBeenCalled();
      expect(restSpies[write]).not.toHaveBeenCalled();
      expect(ctx.ui.getState().segmentEditSession?.segmentId).toBe("seg-b");
    },
  );

  test.each(CHAIN_VERBS)(
    "%s is refused while a new segment is drawn into the chain",
    async (name, input, write) => {
      restSpies[write].mockResolvedValue(makeItinerary());
      const { bus, confirm, ctx } = editor();
      await bus.dispatch(ctx, "studio.itinerary.segment.insertBegin", {
        afterSegmentId: "seg-a",
        itineraryId: "itin-1",
        mode: "linestring",
      });
      expect(ctx.ui.getState().segmentEditSession?.insertAnchor).toEqual({
        afterSegmentId: "seg-a",
      });

      const result = await bus.dispatchUnsafe(ctx, name, input);

      // The draw is anchored on a row of the chain and pinned to its end.
      expect(result).toMatchObject({ code: "edit-in-progress", ok: false });
      expect(confirm).not.toHaveBeenCalled();
      expect(restSpies[write]).not.toHaveBeenCalled();
    },
  );

  test.each(CHAIN_VERBS)(
    "%s approved after an edit armed is refused, and nothing is written",
    async (name, input, write) => {
      restSpies[write].mockResolvedValue(makeItinerary());
      const { bus, confirm, ctx } = editor(async () => {
        // The reader arms an edit while the prompt is on screen.
        ctx.ui.getState().beginSegmentEdit({ mode: "linestring", segmentId: "seg-b" });

        return true;
      });

      const result = await bus.dispatchUnsafe(ctx, name, input);

      expect(confirm).toHaveBeenCalledOnce();
      expect(result).toMatchObject({ code: "edit-in-progress", ok: false });
      expect(restSpies[write]).not.toHaveBeenCalled();
    },
  );

  test.each(CHAIN_VERBS)(
    "%s goes through while a waypoint is under edit: a place reads no chain",
    async (name, input, write) => {
      restSpies[write].mockResolvedValue(makeItinerary());
      const { bus, confirm, ctx } = editor();
      ctx.ui.getState().beginWaypointEdit({
        initialColor: "#1971c2",
        initialIcon: "map-pin",
        initialLngLat: [6, 45],
        initialName: "Trailhead",
        intent: "update",
        mode: "point",
        waypointId: "wp-a",
      });

      const result = await bus.dispatchUnsafe(ctx, name, input);

      expect(result.ok).toBe(true);
      expect(confirm).toHaveBeenCalledOnce();
      expect(restSpies[write]).toHaveBeenCalledOnce();
    },
  );
});

describe("studio.itinerary.segment.split of what the open chain does not hold", () => {
  test("refuses a segment the open chain does not hold before the reader is asked, as a merge does", async () => {
    const { bus, confirm, ctx } = editor();

    const split = await bus.dispatch(ctx, "studio.itinerary.segment.split", {
      fraction: 0.5,
      itineraryId: "itin-1",
      segmentId: "seg-gone",
    });
    const merge = await bus.dispatch(ctx, "studio.itinerary.segment.merge", {
      itineraryId: "itin-1",
      segmentId: "seg-gone",
    });

    // One code for one fact: an insert, a draw's begin and a pick answer `not-found` for it too.
    expect(split).toEqual({
      code: "not-found",
      error: "split segment: segment seg-gone is not in the open itinerary",
      ok: false,
    });
    expect(merge).toEqual({
      code: "not-found",
      error: "merge segment: segment seg-gone is not in the open itinerary",
      ok: false,
    });
    // A prompt for it would name no segment and state no length: the chain holds neither.
    expect(confirm).not.toHaveBeenCalled();
    expect(restSpies.splitSegment).not.toHaveBeenCalled();
  });

  test("refuses an itinerary that is not the one open before the reader is asked, as a merge does", async () => {
    const { bus, confirm, ctx } = editor();

    const split = await bus.dispatch(ctx, "studio.itinerary.segment.split", {
      fraction: 0.5,
      itineraryId: "itin-9",
      segmentId: "seg-a",
    });
    const merge = await bus.dispatch(ctx, "studio.itinerary.segment.merge", {
      itineraryId: "itin-9",
      segmentId: "seg-a",
    });

    expect(split).toEqual({
      code: "not-found",
      error: "split segment: itinerary itin-9 is not open in the editor",
      ok: false,
    });
    expect(merge).toMatchObject({ code: "not-found", ok: false });
    expect(confirm).not.toHaveBeenCalled();
    expect(restSpies.splitSegment).not.toHaveBeenCalled();
  });

  test("refuses a segment that left the chain while the reader was asked, and writes nothing", async () => {
    const { bus, confirm, ctx } = editor(async () => {
      // A collaborator's delete lands while the prompt is on screen.
      ctx.ui
        .getState()
        .setActiveItinerary({ ...makeItinerary(), segments: [makeSegment("seg-b")] });

      return true;
    });

    const result = await bus.dispatch(ctx, "studio.itinerary.segment.split", {
      fraction: 0.5,
      itineraryId: "itin-1",
      segmentId: "seg-a",
    });

    expect(confirm).toHaveBeenCalledOnce();
    // The chain does not hold it any more, which is the one fact `not-found` states.
    expect(result).toMatchObject({ code: "not-found", ok: false });
    expect(restSpies.splitSegment).not.toHaveBeenCalled();
  });
});

describe("studio.itinerary.segment.setMode of what the open chain does not hold", () => {
  test.each([
    [
      "an itinerary that is not the one open",
      { itineraryId: "itin-elsewhere", mode: "linestring", segmentId: "seg-a" },
      "set segment mode: itinerary itin-elsewhere is not open in the editor",
    ],
    [
      "a segment the open chain does not hold",
      { itineraryId: "itin-1", mode: "linestring", segmentId: "seg-gone" },
      "set segment mode: segment seg-gone is not in the open itinerary",
    ],
  ] as const)(
    "refuses %s before the reader is asked, as a merge and a split do",
    async (_title, input, error) => {
      restSpies.convertSegment.mockResolvedValue(makeItinerary());
      const { bus, confirm, ctx } = editor();

      const result = await bus.dispatch(ctx, "studio.itinerary.segment.setMode", input);

      expect(result).toEqual({ code: "not-found", error, ok: false });
      // A prompt for it would be about a segment the editor does not show.
      expect(confirm).not.toHaveBeenCalled();
      expect(restSpies.convertSegment).not.toHaveBeenCalled();
    },
  );

  test("refuses a segment that left the chain while the reader was asked, and writes nothing", async () => {
    restSpies.convertSegment.mockResolvedValue(makeItinerary());
    const { bus, confirm, ctx } = editor(async () => {
      // A collaborator's delete lands while the prompt is on screen.
      ctx.ui
        .getState()
        .setActiveItinerary({ ...makeItinerary(), segments: [makeSegment("seg-b")] });

      return true;
    });

    const result = await bus.dispatch(ctx, "studio.itinerary.segment.setMode", {
      itineraryId: "itin-1",
      mode: "directions",
      segmentId: "seg-a",
    });

    expect(confirm).toHaveBeenCalledOnce();
    expect(result).toMatchObject({ code: "not-found", ok: false });
    expect(restSpies.convertSegment).not.toHaveBeenCalled();
  });
});

/** The input of an insert into the gap after `seg-a`, whose successor is `seg-b`. */
const insertAfterA = {
  afterSegmentId: "seg-a",
  itineraryId: "itin-1",
  mode: "directions",
  name: "Inserted",
  vias: [
    [6, 45],
    [6.005, 45.005],
  ],
} as const;

/** The input of a geometry replacement of `seg-a`. */
const geometryOfA = {
  itineraryId: "itin-1",
  mode: "directions",
  segmentId: "seg-a",
  vias: [
    [6, 45],
    [6.005, 45.005],
  ],
} as const;

describe("studio.itinerary.segment.insert", () => {
  test("is refused while a segment's geometry edit is armed, and writes nothing", async () => {
    restSpies.createSegment.mockResolvedValue(makeSegment("seg-new"));
    const { bus, ctx } = editor();
    ctx.ui.getState().beginSegmentEdit({ mode: "linestring", segmentId: "seg-b" });

    // The insert re-seats the successor, which the armed edit reads.
    const result = await bus.dispatch(ctx, "studio.itinerary.segment.insert", insertAfterA);

    expect(result).toEqual({
      code: "edit-in-progress",
      error: "edit-in-progress: linestring",
      ok: false,
    });
    expect(restSpies.createSegment).not.toHaveBeenCalled();
  });

  test.each(["seg-a", "seg-b"])(
    "is refused while a collaborator holds %s, either side of the gap, and writes nothing",
    async (held) => {
      restSpies.createSegment.mockResolvedValue(makeSegment("seg-new"));
      const { bus, ctx } = editor();
      ctx.ui
        .getState()
        .collabSetLock({ id: "itin-1", kind: "itineraries" }, "segment", held, "peer-1");

      const result = await bus.dispatch(ctx, "studio.itinerary.segment.insert", insertAfterA);

      expect(result).toEqual({ code: "collab-locked", error: "collab-locked: peer-1", ok: false });
      expect(restSpies.createSegment).not.toHaveBeenCalled();
    },
  );
});

describe("studio.itinerary.segment.updateGeometry", () => {
  test("is refused while another segment's geometry edit is armed, and writes nothing", async () => {
    const { bus, ctx } = editor();
    ctx.ui.getState().beginSegmentEdit({ mode: "linestring", segmentId: "seg-b" });

    const result = await bus.dispatch(ctx, "studio.itinerary.segment.updateGeometry", geometryOfA);

    expect(result).toEqual({
      code: "edit-in-progress",
      error: "edit-in-progress: linestring",
      ok: false,
    });
    expect(restSpies.updateSegment).not.toHaveBeenCalled();
  });

  test("is refused while a collaborator holds a neighbour it re-routes, and writes nothing", async () => {
    const { bus, ctx } = editor();
    ctx.ui
      .getState()
      .collabSetLock({ id: "itin-1", kind: "itineraries" }, "segment", "seg-b", "peer-1");

    const result = await bus.dispatch(ctx, "studio.itinerary.segment.updateGeometry", geometryOfA);

    expect(result).toEqual({ code: "collab-locked", error: "collab-locked: peer-1", ok: false });
    expect(restSpies.updateSegment).not.toHaveBeenCalled();
  });

  test("answers not-found for an itinerary that is not the one open, and writes nothing", async () => {
    const { bus, ctx } = editor();

    const result = await bus.dispatch(ctx, "studio.itinerary.segment.updateGeometry", {
      ...geometryOfA,
      itineraryId: "itin-2",
    });

    expect(result).toMatchObject({ code: "not-found", ok: false });
    expect(restSpies.updateSegment).not.toHaveBeenCalled();
  });

  test("goes through while the edit armed is this segment's own", async () => {
    restSpies.updateSegment.mockResolvedValue(makeSegment("seg-a"));
    const { bus, ctx } = editor();
    ctx.ui.getState().beginSegmentEdit({ mode: "linestring", segmentId: "seg-a" });

    const result = await bus.dispatch(ctx, "studio.itinerary.segment.updateGeometry", geometryOfA);

    expect(result.ok).toBe(true);
    expect(restSpies.updateSegment).toHaveBeenCalledOnce();
  });
});
