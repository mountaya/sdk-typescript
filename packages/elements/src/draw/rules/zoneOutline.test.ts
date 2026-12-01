import type { Position } from "geojson";
import type { GeoJSONStoreFeatures } from "terra-draw";
import { describe, expect, test } from "vite-plus/test";

import {
  drawnOutlineVerdict,
  OUTLINE_POSITIONS_JUDGED_MAX,
  reshapedOutlineVerdict,
} from "./zoneOutline.js";

/** polygonOf is the feature TerraDraw hands a validation for a ring. */
const polygonOf = (ring: Position[]): GeoJSONStoreFeatures => ({
  geometry: { coordinates: [ring], type: "Polygon" },
  properties: { mode: "polygon" },
  type: "Feature",
});

/** closed repeats a ring's first position at its end. */
const closed = (corners: Position[]): Position[] => [...corners, ...corners.slice(0, 1)];

const crossing = { reason: "Feature intersects itself", valid: false };

// A U drawn from an inner corner: its path crosses nothing, and the edge from its last corner
// back to its first cuts the edge at longitude 7.
const openU: Position[] = [
  [8, 46],
  [7, 46],
  [7, 48],
  [6, 48],
];

// A crown, and the same outline with its corner at [10, 45] removed, which crosses itself.
const crown = closed([
  [6, 45],
  [10, 45],
  [10, 49],
  [8, 46],
  [6, 49],
]);
const crownCut = closed([
  [6, 45],
  [10, 49],
  [8, 46],
  [6, 49],
]);

// A bow, whose first edge and third cross, and the same outline with one corner fewer.
const bow = closed([
  [6, 45],
  [8, 47],
  [8, 45],
  [6, 47],
  [5, 46],
]);
const bowCut = closed([
  [6, 45],
  [8, 47],
  [8, 45],
  [6, 47],
]);

/** sawtooth is a closed outline of `positions` positions that crosses itself nowhere. */
const sawtooth = (positions: number): Position[] => {
  const teeth: Position[] = [];
  for (let index = 0; index < positions - 3; index += 1) {
    teeth.push([index / 1000, index % 2 === 0 ? 1 : 1.5]);
  }

  return closed([[0, 0], ...teeth, [(positions - 4) / 1000, 0]]);
};

describe("an outline under the pointer that draws it", () => {
  test("a path that crosses nothing is admitted, whatever its closing edge would cross", () => {
    // The ring a draw holds ends on the edge back to its start, which the next corner replaces.
    expect(drawnOutlineVerdict(polygonOf(closed(openU)), "commit")).toEqual({ valid: true });
    expect(drawnOutlineVerdict(polygonOf(closed(openU)), "provisional")).toEqual({ valid: true });
  });

  test("a path whose newest edge crosses an earlier one is refused, as a corner and as a frame", () => {
    const crossed = closed([
      [6, 45],
      [7, 45],
      [7, 46],
      [6.5, 44],
    ]);

    expect(drawnOutlineVerdict(polygonOf(crossed), "commit")).toEqual(crossing);
    expect(drawnOutlineVerdict(polygonOf(crossed), "provisional")).toEqual(crossing);
  });

  test("a finished outline is judged whole, its closing edge with it", () => {
    expect(drawnOutlineVerdict(polygonOf(closed(openU)), "finish")).toEqual(crossing);
    expect(drawnOutlineVerdict(polygonOf(crown), "finish")).toEqual({ valid: true });
  });

  test("a shape that is no polygon is admitted", () => {
    const point: GeoJSONStoreFeatures = {
      geometry: { coordinates: [6, 45], type: "Point" },
      properties: {},
      type: "Feature",
    };

    expect(drawnOutlineVerdict(point, "finish")).toEqual({ valid: true });
  });
});

describe("an outline a reshape leaves", () => {
  test("a removal that leaves an outline crossing itself is refused", () => {
    expect(reshapedOutlineVerdict(polygonOf(crownCut), crown, "commit")).toEqual(crossing);
  });

  test("a removal that leaves an outline crossing nothing is admitted", () => {
    const rectangle = closed([
      [6, 45],
      [10, 45],
      [10, 49],
      [6, 49],
    ]);

    expect(reshapedOutlineVerdict(polygonOf(rectangle), crown, "commit")).toEqual({ valid: true });
  });

  test("a removal from an outline that already crosses itself is admitted, crossing or not", () => {
    expect(reshapedOutlineVerdict(polygonOf(bowCut), bow, "commit")).toEqual({ valid: true });
  });

  test("a corner added is admitted without being judged", () => {
    // The select mode throws from its click handler when an insert is refused, and a corner
    // added at the middle of an edge moves nothing.
    expect(reshapedOutlineVerdict(polygonOf(bow), bowCut, "commit")).toEqual({ valid: true });
  });

  test("a drag's frame that crosses in degrees alone is left to the select mode", () => {
    // The select mode refuses that frame itself. This verdict reads the map alone, where this
    // outline crosses nothing: the edge up to [6.5, 45.501] stops short of the first edge, which
    // the map draws through longitude 6.5 at latitude 45.5022.
    const crossesInDegrees = closed([
      [6, 45],
      [7, 46],
      [7, 45],
      [6.5, 45.45],
      [6.5, 45.501],
    ]);

    expect(reshapedOutlineVerdict(polygonOf(crossesInDegrees), crown, "provisional")).toEqual({
      valid: true,
    });
  });

  test("an edit that holds no outline yet refuses nothing", () => {
    expect(reshapedOutlineVerdict(polygonOf(crownCut), null, "commit")).toEqual({ valid: true });
  });
});

describe("an outline past the positions a gesture is judged over", () => {
  // TerraDraw compares every edge with every other. Past the bound a gesture is admitted
  // unjudged, and the API answers for the outline when it is saved.
  const withinBound = sawtooth(OUTLINE_POSITIONS_JUDGED_MAX);
  const pastBound = sawtooth(OUTLINE_POSITIONS_JUDGED_MAX + 1);

  /** twisted swaps two neighbours of a ring, which makes their edges cross. */
  const twisted = (ring: Position[]): Position[] => {
    const [first, second, third, ...rest] = ring;
    if (first === undefined || second === undefined || third === undefined) {
      return ring;
    }

    return [first, third, second, ...rest];
  };

  test("the sawtooth crosses nothing until two of its neighbours are swapped", () => {
    expect(drawnOutlineVerdict(polygonOf(withinBound), "finish")).toEqual({ valid: true });
    expect(drawnOutlineVerdict(polygonOf(twisted(withinBound)), "finish")).toEqual(crossing);
  });

  test("a finished outline past the bound is admitted unjudged", () => {
    expect(pastBound).toHaveLength(OUTLINE_POSITIONS_JUDGED_MAX + 1);
    expect(drawnOutlineVerdict(polygonOf(twisted(pastBound)), "finish")).toEqual({ valid: true });
  });

  test("a removal that leaves an outline past the bound is admitted unjudged", () => {
    const standing = sawtooth(OUTLINE_POSITIONS_JUDGED_MAX + 2);

    expect(reshapedOutlineVerdict(polygonOf(twisted(pastBound)), standing, "commit")).toEqual({
      valid: true,
    });
  });
});

describe("an outline judged as it is stored and as the map draws it", () => {
  // A straight edge between two positions is one line in degrees, where a zone is stored, and
  // another on the map, which draws it in Web Mercator: the further from the equator and the
  // longer the edge, the wider the band between the two. The API refuses an outline that crosses
  // itself in either, so the editor does too.

  // Valid in degrees. On the map, the edge from [6.5, 45.52] down to [6.5, 45.501] cuts the
  // first edge, which meets longitude 6.5 at latitude 45.5 in degrees and 45.5022 on the map.
  const crossesOnTheMap = closed([
    [6, 45],
    [7, 46],
    [6.5, 45.52],
    [6.5, 45.501],
  ]);

  // Valid on the map. In degrees, the edge from [6.5, 45.45] up to [6.5, 45.501] cuts the first
  // edge at [6.5, 45.5], short of where the map draws it.
  const crossesInDegrees = closed([
    [6, 45],
    [7, 46],
    [7, 45],
    [6.5, 45.45],
    [6.5, 45.501],
  ]);

  test("an outline that crosses itself on the map alone is refused when it is finished", () => {
    expect(drawnOutlineVerdict(polygonOf(crossesOnTheMap), "finish")).toEqual(crossing);
  });

  test("an outline that crosses itself in degrees alone is refused when it is finished", () => {
    expect(drawnOutlineVerdict(polygonOf(crossesInDegrees), "finish")).toEqual(crossing);
  });

  test("a corner whose edge crosses the path on the map alone is not placed", () => {
    expect(drawnOutlineVerdict(polygonOf(crossesOnTheMap), "commit")).toEqual(crossing);
    expect(drawnOutlineVerdict(polygonOf(crossesOnTheMap), "provisional")).toEqual(crossing);
  });

  test("a corner whose edge crosses the path in degrees alone is not placed", () => {
    expect(drawnOutlineVerdict(polygonOf(crossesInDegrees), "commit")).toEqual(crossing);
  });

  test("a removal that leaves an outline crossing itself on the map alone is refused", () => {
    // Without the corner at [6.5, 44], the edge from [5, 45] to [8, 47] meets longitude 6.5 at
    // latitude 46 in degrees, under the corner at [6.5, 46.002], and at 46.009 on the map, over
    // it: the edge down to that corner cuts it there.
    const standing = closed([
      [5, 45],
      [6.5, 44],
      [8, 47],
      [6.5, 46.5],
      [6.5, 46.002],
    ]);
    const cut = closed([
      [5, 45],
      [8, 47],
      [6.5, 46.5],
      [6.5, 46.002],
    ]);

    expect(reshapedOutlineVerdict(polygonOf(cut), standing, "commit")).toEqual(crossing);
  });

  test("a corner dragged across an edge on the map alone is held, frame by frame", () => {
    // The select mode refuses a frame that crosses in degrees itself. One that crosses on the
    // map alone is this verdict's to refuse.
    const standing = closed([
      [6, 45],
      [7, 46],
      [6.5, 45.52],
      [6.5, 45.51],
    ]);

    expect(reshapedOutlineVerdict(polygonOf(crossesOnTheMap), standing, "provisional")).toEqual(
      crossing,
    );
    expect(reshapedOutlineVerdict(polygonOf(standing), standing, "provisional")).toEqual({
      valid: true,
    });
  });

  test("a frame of an outline that already crossed itself on the map is let through, toward its repair", () => {
    expect(
      reshapedOutlineVerdict(polygonOf(crossesOnTheMap), crossesOnTheMap, "provisional"),
    ).toEqual({ valid: true });
  });

  test("an outline that holds a pole is judged in degrees alone, since no map draws a pole", () => {
    const toThePole = closed([
      [0, 80],
      [10, 80],
      [5, 90],
    ]);

    expect(drawnOutlineVerdict(polygonOf(toThePole), "finish")).toEqual({ valid: true });
  });
});
