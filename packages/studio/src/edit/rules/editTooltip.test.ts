import { describe, expect, test } from "vite-plus/test";

import {
  type SegmentEditTooltipTexts,
  segmentEditTooltipContent,
  type WaypointEditTooltipTexts,
  waypointEditTooltipText,
  type ZoneEditTooltipTexts,
  zoneEditTooltipText,
} from "./editTooltip.js";

/**
 * The three tooltip text choices, with no DOM in sight.
 *
 * That is the property the split gives and the reason this file has no environment comment at
 * the top: every case here is a state in, a sentence out. The controller that writes the
 * sentence into an element is tested separately, against happy-dom, in `@mountaya/studio-react`,
 * and it never asserts on wording, because it is handed a closure rather than a bundle.
 */

const segmentTexts: SegmentEditTooltipTexts = {
  addPoint: "click to add the next point",
  finishHint: "Press Enter to save, Esc to cancel",
  reshape: "click to add points, drag to reshape",
  viaCapCounter: (count) => `${count} / 45 points`,
  viaCapReached: "maximum of 45 points reached",
};

const waypointTexts: WaypointEditTooltipTexts = {
  clickAPoi: "click a POI to capture it",
  clickToCapture: "click to capture this POI",
  clickToDrop: "click to drop the waypoint",
  clickToMove: "click to move the waypoint",
};

const zoneTexts: ZoneEditTooltipTexts = {
  draw: "click to draw the zone",
  finishHint: "Press Enter to finish, Esc to cancel",
  reshape: "drag the handles to reshape the zone",
};

describe("segmentEditTooltipContent", () => {
  test("returns the reshape text once the draft has at least two vias", () => {
    expect(segmentEditTooltipContent(segmentTexts, 2, "directions").primary).toBe(
      segmentTexts.reshape,
    );
    expect(segmentEditTooltipContent(segmentTexts, 5, "directions").primary).toBe(
      segmentTexts.reshape,
    );
  });

  test("returns the add-point text while the draft has fewer than two vias", () => {
    expect(segmentEditTooltipContent(segmentTexts, 0, "directions").primary).toBe(
      segmentTexts.addPoint,
    );
    expect(segmentEditTooltipContent(segmentTexts, 1, "directions").primary).toBe(
      segmentTexts.addPoint,
    );
  });

  test("teaches the gesture in blue, with the finish hint, up to the counter threshold", () => {
    const below = segmentEditTooltipContent(segmentTexts, 29, "directions");

    expect(below.primary).toBe(segmentTexts.reshape);
    expect(below.tone).toBe("info");
    expect(below.hint).toBe(segmentTexts.finishHint);
  });

  test("swaps the instructions for an orange counter at the threshold", () => {
    // Thirty points in, the gesture is not what the user needs told; the headroom
    // left before the router stops accepting clicks is. The hint goes with the
    // instructions so the readout stays one glanceable line.
    const at = segmentEditTooltipContent(segmentTexts, 30, "directions");

    expect(at.primary).toBe("30 / 45 points");
    expect(at.tone).toBe("warning");
    expect(at.hint).toBeNull();

    expect(segmentEditTooltipContent(segmentTexts, 44, "directions").primary).toBe(
      "44 / 45 points",
    );
  });

  test("turns red and names the ceiling at the cap", () => {
    const capped = segmentEditTooltipContent(segmentTexts, 45, "directions");

    expect(capped.primary).toBe(segmentTexts.viaCapReached);
    expect(capped.tone).toBe("limit");
    expect(capped.hint).toBeNull();
  });

  test("a freehand draft has no cap and never leaves the instructional register", () => {
    // Only a routed segment is bounded by the router's via window; a drawn line can
    // carry as many vertices as the user places, so a counter there would invent a
    // limit that does not exist.
    const many = segmentEditTooltipContent(segmentTexts, 120, "linestring");

    expect(many.primary).toBe(segmentTexts.reshape);
    expect(many.tone).toBe("info");
    expect(many.hint).toBe(segmentTexts.finishHint);
  });
});

describe("waypointEditTooltipText", () => {
  test("point mode without a draft returns the drop hint", () => {
    expect(waypointEditTooltipText(waypointTexts, "point", false, false)).toBe(
      waypointTexts.clickToDrop,
    );
  });

  test("point mode with a draft returns the move hint (a second click moves the same draft)", () => {
    expect(waypointEditTooltipText(waypointTexts, "point", true, false)).toBe(
      waypointTexts.clickToMove,
    );
  });

  test("poi-pick mode with no POI under the cursor returns the find-a-POI hint", () => {
    expect(waypointEditTooltipText(waypointTexts, "poi-pick", false, false)).toBe(
      waypointTexts.clickAPoi,
    );
  });

  test("poi-pick mode with a POI under the cursor returns the capture hint", () => {
    expect(waypointEditTooltipText(waypointTexts, "poi-pick", false, true)).toBe(
      waypointTexts.clickToCapture,
    );
  });

  test("poi-pick mode ignores hasDraft: the engine is the seam, and the draft does not change the cursor copy", () => {
    expect(waypointEditTooltipText(waypointTexts, "poi-pick", true, false)).toBe(
      waypointTexts.clickAPoi,
    );
    expect(waypointEditTooltipText(waypointTexts, "poi-pick", true, true)).toBe(
      waypointTexts.clickToCapture,
    );
  });
});

describe("zoneEditTooltipText", () => {
  test("returns the draw hint while no shape exists yet", () => {
    expect(zoneEditTooltipText(zoneTexts, false)).toBe(zoneTexts.draw);
  });

  test("returns the reshape hint once a shape is on the map", () => {
    expect(zoneEditTooltipText(zoneTexts, true)).toBe(zoneTexts.reshape);
  });
});
