import type { Feature, FeatureCollection, Geometry, Point, Position } from "geojson";

import { MARKER_SPRITE_PX } from "../../compose/rules/markerSprite.js";
import { WEB_MERCATOR_MAX_LAT } from "../../geo/rules/camera.js";
import { wrapLongitude } from "../../geo/rules/longitude.js";
import type { LngLat } from "../../geo/rules/types.js";
import { DEGREES_PER_TURN, DEGREES_TO_RADIANS } from "../../units/rules/conversions.js";

/**
 * Where the clock badge of each out-of-window zone stands: one point per zone on screen, inside
 * the part of the zone the screen shows.
 *
 * A zone reaches the renderer in pieces, one per tile, and a tile carries each polygon as far as
 * a window around itself: neighbouring tiles hold overlapping pieces of one zone, and a tile
 * wholly inside a zone holds the window's square. A symbol laid out per piece is therefore drawn
 * once per tile, or not at all where the piece's own middle lies outside its tile. So the badge
 * is not laid out per piece. The pieces on screen are grouped by the zone they belong to, and one
 * point is taken inside the piece that covers most of the screen, cut to it.
 *
 * The point is a true interior one: the place inside the visible part that is furthest from its
 * outline (the pole of inaccessibility), since a zone can be concave or ring-shaped and its
 * centroid can fall in a bay or a hole. It is measured on the screen, so the badge stands
 * mid-screen in a zone that fills a tilted view, where the same measure on the ground would push
 * it to the far edge.
 *
 * A badge that has a place keeps it: while the point still lies on its zone and inside the
 * screen less a margin, a pan, a zoom or a tile more moves nothing. It is placed again only once
 * it leaves, or once another badge covers it. A badge is placed where no other badge stands when
 * its zone leaves the room, so concentric zones do not stack theirs on one point.
 *
 * No input holds the main thread. The search for one zone's point does a bounded amount of work
 * ({@link ZONE_BADGE_SEARCH_VISITS}) and keeps the best point it found, and a placement goes one
 * zone at a time ({@link placeZoneBadgesStepwise}) so a caller spreads many zones over frames.
 *
 * Everything here is arithmetic over polygons, four corners and a size. The renderer supplies the
 * pieces it has on screen and the ground its four corners show, and is asked nothing else.
 */

/** A position on a plane: screen pixels, or the unit square Web Mercator lays the world on. */
export type PlanePoint = readonly [x: number, y: number];

/**
 * A polygon on a plane: its outline, then its holes. A ring is written once round, without
 * repeating its first point, and a point is inside the polygon when it is inside an odd number
 * of its rings.
 */
export type PlanePolygon = readonly (readonly PlanePoint[])[];

/** The four corners of a view, clockwise from the top left as the screen shows them. */
type PlaneQuad = readonly [PlanePoint, PlanePoint, PlanePoint, PlanePoint];

/** A rectangle on a plane, by its edges. */
interface PlaneRectangle {
  readonly maxX: number;
  readonly maxY: number;
  readonly minX: number;
  readonly minY: number;
}

/**
 * ZONE_BADGE_KEEP_MARGIN_PX is how far inside the screen's edge a badge has to stand to keep its
 * place, in CSS pixels: half the badge and a little more, so a badge that stays is drawn whole.
 */
export const ZONE_BADGE_KEEP_MARGIN_PX = 24;

/**
 * ZONE_BADGE_PLACE_MARGIN_PX is how far inside the screen's edge a badge is placed where its zone
 * leaves the room, in CSS pixels. It is wider than {@link ZONE_BADGE_KEEP_MARGIN_PX}, so a badge
 * just placed is not placed again by the next few pixels of a pan.
 */
export const ZONE_BADGE_PLACE_MARGIN_PX = 48;

/** ZONE_BADGE_ICON_SIZE is the scale the badge layer draws the marker sprite at. */
export const ZONE_BADGE_ICON_SIZE = 0.9;

/**
 * ZONE_BADGE_ROOM_PX is how far apart two badges stand for neither to cover the other, in CSS
 * pixels: the badge's width on screen and a pixel between.
 */
export const ZONE_BADGE_ROOM_PX = MARKER_SPRITE_PX * ZONE_BADGE_ICON_SIZE + 1;

/**
 * ZONE_BADGE_SEARCH_VISITS is the most work the search for one zone's point does, in edge visits:
 * reading how far one point stands inside a polygon visits each of its edges once, and each badge
 * it keeps clear of once. Measured on a laptop core it is a couple of milliseconds, whatever the
 * outline: a comb of a thousand teeth searched to the last pixel takes seconds instead.
 */
export const ZONE_BADGE_SEARCH_VISITS = 200_000;

/**
 * ZONE_BADGE_PROJECT_VISITS is what drawing one place through the renderer's projection over
 * relief costs, in edge visits: MapLibre reads the place's height off its elevation tiles, about
 * 0.6 us, where a visit is about 10 ns.
 */
export const ZONE_BADGE_PROJECT_VISITS = 64;

/**
 * ZONE_BADGE_UNPROJECT_VISITS is what reading the place a pixel shows over relief costs, in edge
 * visits: about 2 us.
 */
export const ZONE_BADGE_UNPROJECT_VISITS = 256;

/**
 * FRONT_DEPTH is the depth below which ground counts as behind the viewer, as a share of the
 * depth of the middle of the view. Ground the screen shows is many times deeper, at any tilt a
 * map takes.
 */
const FRONT_DEPTH = 1e-3;

/** The smallest area a cut polygon has to keep to be a part of its zone, in square pixels. */
const VISIBLE_AREA_MIN = 1e-9;

/** How finely the search for an interior point resolves, as a share of the shape's shorter side. */
const INTERIOR_PRECISION_SHARE = 0.01;

/** The coarsest the search for an interior point resolves, in the plane's units. */
const INTERIOR_PRECISION_MAX = 1;

/** How many cells the search for an interior point lays along the longer side of a thin shape. */
const INTERIOR_CELLS_ALONG = 64;

/** The heights a scanline is drawn at across a shape whose pole no cell found, top to bottom. */
const SCANLINE_HEIGHTS = [0.5, 0.25, 0.75, 0.125, 0.375, 0.625, 0.875] as const;

/** How many of a shape's longest edges are tried for a point beside one, as the last resort. */
const EDGE_POINT_TRIES = 16;

/**
 * How close one badge has to stand to another to count as covering it, short of the room: the
 * slack a position read back from a longitude and a latitude needs.
 */
const COVER_SLACK_PX = 1;

/**
 * How long a stretch of an outline is drawn as one straight edge over relief, in pixels of flat
 * ground: an edge draped over a hill bends, and is followed in steps of this length at most.
 */
const DRAPE_STEP_PX = 32;

/**
 * How far, in pixels of flat ground, the place a pixel shows may stand from a badge's own for
 * the badge to count as shown there rather than hidden by relief in front of it: the slack the
 * renderer's reading of a pixel's place needs.
 */
const SHOWN_SLACK_PX = 12;

/**
 * How many points of a zone's part on the screen are tried, beyond the search's own, for one the
 * zone shows at where relief hides the others: a grid over the part, the nearest the search's
 * point first. Each costs a walk of the part's edges to find, then a reading of the pixel's place
 * and a walk of the zone's edges.
 */
const SHOWN_CANDIDATES = 128;

/** The closest the grid of {@link SHOWN_CANDIDATES} lays its points, in pixels. */
const SHOWN_SPACING_MIN_PX = 4;

/**
 * gridOver lays a grid of about {@link SHOWN_CANDIDATES} points over a box, no closer together
 * than {@link SHOWN_SPACING_MIN_PX}, and answers them nearest a point first.
 */
const gridOver = (bounds: PlaneRectangle, from: PlanePoint): PlanePoint[] => {
  const width = bounds.maxX - bounds.minX;
  const height = bounds.maxY - bounds.minY;
  const spacing = Math.max(SHOWN_SPACING_MIN_PX, Math.sqrt((width * height) / SHOWN_CANDIDATES));
  const points: { readonly distance: number; readonly point: PlanePoint }[] = [];
  for (let x = bounds.minX + spacing / 2; x < bounds.maxX; x += spacing) {
    for (let y = bounds.minY + spacing / 2; y < bounds.maxY; y += spacing) {
      points.push({ distance: Math.hypot(x - from[0], y - from[1]), point: [x, y] });
    }
  }

  return points.sort((left, right) => left.distance - right.distance).map(({ point }) => point);
};

/**
 * clipRing keeps the part of a ring on the side of a line where `a * x + b * y + c` is zero or
 * more, by Sutherland and Hodgman's walk: each edge that crosses the line gives the point it
 * crosses at.
 *
 * A concave ring cut in two comes back as one ring whose parts are joined along the line. The
 * join encloses no area, so the even-odd test and the areas below read the ring as its parts.
 */
const clipRing = (ring: readonly PlanePoint[], a: number, b: number, c: number): PlanePoint[] => {
  const kept: PlanePoint[] = [];
  let previous = ring[ring.length - 1];
  if (previous === undefined) {
    return kept;
  }

  let previousSide = a * previous[0] + b * previous[1] + c;
  for (const current of ring) {
    const side = a * current[0] + b * current[1] + c;
    if (side >= 0 !== previousSide >= 0) {
      const along = previousSide / (previousSide - side);
      kept.push([
        previous[0] + (current[0] - previous[0]) * along,
        previous[1] + (current[1] - previous[1]) * along,
      ]);
    }

    if (side >= 0) {
      kept.push(current);
    }

    previous = current;
    previousSide = side;
  }

  return kept;
};

/** ringArea is the area a ring encloses, signed by the way it turns. */
const ringArea = (ring: readonly PlanePoint[]): number => {
  let doubled = 0;
  let previous = ring[ring.length - 1];
  for (const current of ring) {
    if (previous !== undefined) {
      doubled += previous[0] * current[1] - current[0] * previous[1];
    }

    previous = current;
  }

  return doubled / 2;
};

/** polygonArea is the area of a polygon: its outline's, less its holes'. */
const polygonArea = (polygon: PlanePolygon): number =>
  polygon.reduce(
    (area, ring, index) => area + (index === 0 ? 1 : -1) * Math.abs(ringArea(ring)),
    0,
  );

/**
 * clipPolygon keeps the part of a polygon on the kept side of every line given, each written as
 * the `[a, b, c]` of `a * x + b * y + c >= 0`.
 *
 * @returns The polygon cut, or null when nothing of its outline is left.
 */
const clipPolygon = (
  polygon: PlanePolygon,
  lines: readonly (readonly [a: number, b: number, c: number])[],
): PlanePolygon | null => {
  const rings: PlanePoint[][] = [];
  for (const [index, ring] of polygon.entries()) {
    let kept: readonly PlanePoint[] = ring;
    for (const [a, b, c] of lines) {
      kept = clipRing(kept, a, b, c);
    }

    if (kept.length >= 3) {
      rings.push([...kept]);
    } else if (index === 0) {
      return null;
    }
  }

  return rings.length > 0 ? rings : null;
};

/**
 * clipPolygonToRectangle keeps the part of a polygon a rectangle holds: its outline and each of
 * its holes, cut along the rectangle's four edges.
 *
 * @param polygon The polygon, outline first.
 * @param rectangle The rectangle to cut it to.
 * @returns The part inside, or null when the rectangle holds none of the polygon's area.
 */
export const clipPolygonToRectangle = (
  polygon: PlanePolygon,
  rectangle: PlaneRectangle,
): PlanePolygon | null => {
  const clipped = clipPolygon(polygon, [
    [1, 0, -rectangle.minX],
    [-1, 0, rectangle.maxX],
    [0, 1, -rectangle.minY],
    [0, -1, rectangle.maxY],
  ]);

  return clipped !== null && polygonArea(clipped) > VISIBLE_AREA_MIN ? clipped : null;
};

/**
 * polygonContains reports whether a point is inside a polygon, by the even-odd rule: inside an
 * odd number of its rings. A point in a hole is inside two, and is not inside the polygon.
 *
 * @param polygon The polygon, outline first.
 * @param point The point asked about.
 */
export const polygonContains = (polygon: PlanePolygon, [x, y]: PlanePoint): boolean => {
  let inside = false;
  for (const ring of polygon) {
    let previous = ring[ring.length - 1];
    for (const current of ring) {
      if (
        previous !== undefined &&
        current[1] > y !== previous[1] > y &&
        x <
          ((previous[0] - current[0]) * (y - current[1])) / (previous[1] - current[1]) + current[0]
      ) {
        inside = !inside;
      }

      previous = current;
    }
  }

  return inside;
};

/** The square of the distance from a point to a segment. */
const segmentDistanceSquared = (x: number, y: number, a: PlanePoint, b: PlanePoint): number => {
  let nearestX = a[0];
  let nearestY = a[1];
  const alongX = b[0] - nearestX;
  const alongY = b[1] - nearestY;
  if (alongX !== 0 || alongY !== 0) {
    const share = ((x - nearestX) * alongX + (y - nearestY) * alongY) / (alongX ** 2 + alongY ** 2);
    if (share > 1) {
      nearestX = b[0];
      nearestY = b[1];
    } else if (share > 0) {
      nearestX += alongX * share;
      nearestY += alongY * share;
    }
  }

  return (x - nearestX) ** 2 + (y - nearestY) ** 2;
};

/**
 * clearanceAt is how far a point stands from a polygon's nearest edge: positive inside the
 * polygon, negative outside it. One walk of the edges reads both the distance and the even-odd
 * parity {@link polygonContains} reads.
 */
const clearanceAt = (polygon: PlanePolygon, x: number, y: number): number => {
  let nearest = Number.POSITIVE_INFINITY;
  let inside = false;
  // Indexed rather than iterated: this loop is the whole cost of the search.
  for (let ringIndex = 0; ringIndex < polygon.length; ringIndex += 1) {
    const ring = polygon[ringIndex] ?? [];
    let previous = ring[ring.length - 1];
    for (let index = 0; index < ring.length; index += 1) {
      const current = ring[index];
      if (previous !== undefined && current !== undefined) {
        nearest = Math.min(nearest, segmentDistanceSquared(x, y, previous, current));
        if (
          current[1] > y !== previous[1] > y &&
          x <
            ((previous[0] - current[0]) * (y - current[1])) / (previous[1] - current[1]) +
              current[0]
        ) {
          inside = !inside;
        }
      }

      previous = current;
    }
  }

  return (inside ? 1 : -1) * Math.sqrt(nearest);
};

/** The edges a polygon has: one per position of each of its rings. */
const edgeCount = (polygon: PlanePolygon): number =>
  polygon.reduce((count, ring) => count + ring.length, 0);

/** One square of the search for an interior point: its middle, half its side and what it promises. */
interface SearchCell {
  /**
   * The clearance at the cell's middle: from the polygon's edges, and from the room of every
   * badge kept clear of. Positive where a badge fits inside the polygon and beside the others.
   */
  readonly clearance: number;
  /** The clearance at the cell's middle from the polygon's edges alone: positive inside it. */
  readonly edge: number;
  readonly half: number;
  /** The most clearance any point of the cell can have. */
  readonly reach: number;
  readonly x: number;
  readonly y: number;
}

/**
 * SearchChoice is what a search holds on to: the best square it read, and the one furthest inside
 * the polygon whatever the badges, which is the answer where the polygon leaves no room beside
 * them.
 */
interface SearchChoice {
  best: SearchCell | null;
  inside: SearchCell | null;
}

/**
 * searchCell reads one square of the search. The clearance is the least of the distance to the
 * polygon's outline and the distance to each badge less its room: a distance less a constant, so
 * no point of the square clears more than its middle does by more than half its diagonal.
 */
const searchCell = (
  polygon: PlanePolygon,
  x: number,
  y: number,
  half: number,
  avoid: readonly PlanePoint[],
  room: number,
): SearchCell => {
  const edge = clearanceAt(polygon, x, y);
  let clearance = edge;
  for (const [avoidX, avoidY] of avoid) {
    clearance = Math.min(clearance, Math.hypot(x - avoidX, y - avoidY) - room);
  }

  return { clearance, edge, half, reach: clearance + half * Math.SQRT2, x, y };
};

/** pushCell adds a cell to a heap kept with the cell of greatest reach first. */
const pushCell = (heap: SearchCell[], cell: SearchCell): void => {
  let index = heap.push(cell) - 1;
  while (index > 0) {
    const parentIndex = (index - 1) >> 1;
    const parent = heap[parentIndex];
    if (parent === undefined || parent.reach >= cell.reach) {
      break;
    }

    heap[index] = parent;
    index = parentIndex;
  }

  heap[index] = cell;
};

/** popCell takes the cell of greatest reach off the heap. */
const popCell = (heap: SearchCell[]): SearchCell | undefined => {
  const [top] = heap;
  const last = heap.pop();
  if (top === undefined || last === undefined || heap.length === 0) {
    return top;
  }

  let index = 0;
  for (;;) {
    let childIndex = index * 2 + 1;
    const left = heap[childIndex];
    const right = heap[childIndex + 1];
    let child = left;
    if (left !== undefined && right !== undefined && right.reach > left.reach) {
      child = right;
      childIndex += 1;
    }

    if (child === undefined || child.reach <= last.reach) {
      break;
    }

    heap[index] = child;
    index = childIndex;
  }

  heap[index] = last;

  return top;
};

/** The box around a polygon's outline. */
const boundsOf = (polygon: PlanePolygon): PlaneRectangle | null => {
  const [outline] = polygon;
  if (outline === undefined || outline.length === 0) {
    return null;
  }

  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const [x, y] of outline) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }

  return { maxX, maxY, minX, minY };
};

/**
 * scanlinePoint is the middle of the widest stretch of a polygon along a horizontal line, tried
 * at a handful of heights: an interior point of any polygon one of those lines crosses over a
 * stretch of some width, however thin the polygon is.
 */
const scanlinePoint = (polygon: PlanePolygon, bounds: PlaneRectangle): PlanePoint | null => {
  for (const share of SCANLINE_HEIGHTS) {
    const point = scanlineAt(polygon, bounds.minY + (bounds.maxY - bounds.minY) * share);
    if (point !== null) {
      return point;
    }
  }

  return null;
};

/**
 * scanlineAt answers the middle of the widest stretch of a polygon along the horizontal line at
 * `y`, or null where the line crosses it over no width: two walks of its edges.
 */
const scanlineAt = (polygon: PlanePolygon, y: number): PlanePoint | null => {
  const crossings: number[] = [];
  for (const ring of polygon) {
    let previous = ring[ring.length - 1];
    for (const current of ring) {
      if (previous !== undefined && current[1] > y !== previous[1] > y) {
        crossings.push(
          ((previous[0] - current[0]) * (y - current[1])) / (previous[1] - current[1]) + current[0],
        );
      }

      previous = current;
    }
  }

  crossings.sort((left, right) => left - right);
  let widest = 0;
  let middle: number | null = null;
  for (let index = 0; index + 1 < crossings.length; index += 2) {
    const enter = crossings[index];
    const leave = crossings[index + 1];
    if (enter !== undefined && leave !== undefined && leave - enter > widest) {
      widest = leave - enter;
      middle = (enter + leave) / 2;
    }
  }

  return middle !== null && polygonContains(polygon, [middle, y]) ? [middle, y] : null;
};

/**
 * shownCandidates yields the points of a zone's part on the screen tried, past the search's own,
 * for one the zone shows at where relief hides it: the middles of scanlines across the part, then
 * the points of a grid over it that the part holds, the nearest `from` first, up to
 * {@link SHOWN_CANDIDATES} of them.
 *
 * Finding each is paid for out of `budget`: a walk of the part's edges for its box, two for each
 * scanline, one for each point of the grid tested. A point is looked for only while the budget
 * leaves `reserve` beyond its finding, what reading it back costs, so the points stop where the
 * budget does.
 */
function* shownCandidates(
  part: PlanePolygon,
  from: PlanePoint,
  budget: InteriorSearchBudget,
  reserve: number,
): Generator<PlanePoint, void, unknown> {
  const walk = edgeCount(part);
  const pays = (cost: number): boolean => {
    if (budget.visits < cost + reserve) {
      return false;
    }

    budget.visits -= cost;

    return true;
  };

  const bounds = pays(walk) ? boundsOf(part) : null;
  if (bounds === null) {
    return;
  }

  for (const share of SCANLINE_HEIGHTS) {
    if (!pays(walk * 2)) {
      return;
    }

    const point = scanlineAt(part, bounds.minY + (bounds.maxY - bounds.minY) * share);
    if (point !== null) {
      yield point;
    }
  }

  let held = 0;
  for (const point of gridOver(bounds, from)) {
    if (held >= SHOWN_CANDIDATES || !pays(walk)) {
      return;
    }

    if (polygonContains(part, point)) {
      held += 1;
      yield point;
    }
  }
}

/**
 * edgePoint answers a point beside one of a polygon's longest edges, on its inner side: the last
 * resort, which answers wherever the polygon has an inside, with no search.
 *
 * Within half the distance from an edge's middle to every other edge, the edge is the only part
 * of the outline, so of the two points that far from the middle on either side of it, exactly
 * one is inside by the even-odd rule. An edge another lies along, or crosses at its middle, has
 * no such distance and is passed over. Linear in the edges for each edge tried, and a handful are.
 */
const edgePoint = (polygon: PlanePolygon): PlanePoint | null => {
  const edges: { readonly from: PlanePoint; readonly length: number; readonly to: PlanePoint }[] =
    [];
  for (const ring of polygon) {
    let previous = ring[ring.length - 1];
    for (const current of ring) {
      if (previous !== undefined) {
        const length = Math.hypot(current[0] - previous[0], current[1] - previous[1]);
        if (length > 0) {
          edges.push({ from: previous, length, to: current });
        }
      }

      previous = current;
    }
  }

  edges.sort((left, right) => right.length - left.length);
  for (const edge of edges.slice(0, EDGE_POINT_TRIES)) {
    const middleX = (edge.from[0] + edge.to[0]) / 2;
    const middleY = (edge.from[1] + edge.to[1]) / 2;
    let nearest = Number.POSITIVE_INFINITY;
    for (const other of edges) {
      if (other !== edge) {
        nearest = Math.min(nearest, segmentDistanceSquared(middleX, middleY, other.from, other.to));
      }
    }

    const offset = Math.sqrt(nearest) / 2;
    if (!(offset > 0) || !Number.isFinite(offset)) {
      continue;
    }

    const normalX = (-(edge.to[1] - edge.from[1]) / edge.length) * offset;
    const normalY = ((edge.to[0] - edge.from[0]) / edge.length) * offset;
    for (const side of [1, -1]) {
      const point: PlanePoint = [middleX + side * normalX, middleY + side * normalY];
      if (polygonContains(polygon, point)) {
        return point;
      }
    }
  }

  return null;
};

/**
 * InteriorSearchBudget is how much work a search for an interior point may still do, in edge
 * visits. A search takes from it as it reads each square, so one budget handed to several
 * searches bounds them together.
 */
export interface InteriorSearchBudget {
  visits: number;
}

/**
 * interiorPoint answers a point inside a polygon: the one furthest from its outline and its
 * holes, the pole of inaccessibility, as near as its budget lets the search come. Among points
 * as far inside as one another it answers the middle of the polygon's box where that is one.
 *
 * The search is the one MapLibre lays a polygon's label out with, which it does not publish: the
 * polygon's box is covered with squares, the square whose middle is furthest inside is kept, and
 * a square is split in four while some point of it could still beat the best by more than the
 * precision, a hundredth of the polygon's shorter side and never coarser than one unit. A
 * centroid would not do: it lies in the bay of a concave zone and in the hole of a ring-shaped
 * one.
 *
 * Its cost has no bound of its own: a shape whose furthest points run along long ridges (a comb,
 * a corridor, a block of streets) keeps every square along them in play. So each square is paid
 * for out of `budget`, at one visit an edge and one a badge to keep clear of, and the search
 * stops at the first square it cannot pay for, with the best point it found. A point inside is
 * all a badge needs; the furthest one is a nicety.
 *
 * Where no square it could pay for had its middle inside, the answer is the middle of the widest
 * stretch of the polygon along a scanline, and failing that a point beside one of its longest
 * edges. Neither is searched, and each costs a few walks of the edges, so the answer is null only
 * for a polygon with no inside at all: one that encloses no area, or one its own holes cover.
 *
 * With `avoid`, the search prefers points at least `room` away from each of them: where badges
 * already stand. Where the polygon leaves no such room it answers the point furthest inside it
 * among those it read, and a badge then stands on another rather than not at all.
 *
 * @param polygon The polygon, outline first.
 * @param budget The work the search may do, which it takes from. Left out, a zone's worth.
 * @param avoid Points to keep `room` away from where the polygon has space for it.
 * @param room How far from each point of `avoid` to keep.
 * @returns A point strictly inside the polygon, or null when it has no inside.
 */
export const interiorPoint = (
  polygon: PlanePolygon,
  budget: InteriorSearchBudget = { visits: ZONE_BADGE_SEARCH_VISITS },
  avoid: readonly PlanePoint[] = [],
  room = 0,
): PlanePoint | null => {
  const bounds = boundsOf(polygon);
  if (bounds === null) {
    return null;
  }

  const width = bounds.maxX - bounds.minX;
  const height = bounds.maxY - bounds.minY;
  const shorter = Math.min(width, height);
  const longer = Math.max(width, height);
  if (!(longer > 0) || !Number.isFinite(longer)) {
    return null;
  }

  const precision = Math.min(INTERIOR_PRECISION_MAX, shorter * INTERIOR_PRECISION_SHARE);
  const cost = edgeCount(polygon) + avoid.length;
  const read = (x: number, y: number, half: number): SearchCell | null => {
    if (budget.visits < cost) {
      return null;
    }

    budget.visits -= cost;

    return searchCell(polygon, x, y, half, avoid, room);
  };

  const chosen: SearchChoice = { best: null, inside: null };
  const consider = (cell: SearchCell): void => {
    // The middle of the box is read first, and a square takes the place of the best only by
    // clearing it by more than half the precision. Where the furthest point is no single point
    // (a rectangle holds a run of them along its longer side) the answer is then the one nearest
    // the middle, whatever the last digit of a coordinate says.
    const { best, inside } = chosen;
    if (
      best === null ||
      (!(best.clearance > 0) && cell.clearance > best.clearance) ||
      cell.clearance > best.clearance + precision / 2
    ) {
      chosen.best = cell;
    }

    if (cell.edge > 0 && (inside === null || cell.edge > inside.edge)) {
      chosen.inside = cell;
    }
  };

  const middle = read(bounds.minX + width / 2, bounds.minY + height / 2, 0);
  if (middle !== null) {
    consider(middle);
  }

  // A middle outside the polygon is a poor first best: a point on a scanline across it starts
  // the search from inside instead.
  let scanned: PlanePoint | null | undefined;
  if (chosen.inside === null) {
    scanned = scanlinePoint(polygon, bounds);
    const seed = scanned === null ? null : read(scanned[0], scanned[1], 0);
    if (seed !== null) {
      consider(seed);
    }
  }

  // A thin shape is covered along its longer side by a bounded row of squares rather than by
  // one square per width of its shorter side, which would be a row with no end to it.
  const size = Math.max(shorter, longer / INTERIOR_CELLS_ALONG);
  const heap: SearchCell[] = [];
  let paid = true;
  for (let x = bounds.minX; paid && x < bounds.maxX; x += size) {
    for (let y = bounds.minY; paid && y < bounds.maxY; y += size) {
      const cell = read(x + size / 2, y + size / 2, size / 2);
      if (cell === null) {
        paid = false;
      } else {
        consider(cell);
        pushCell(heap, cell);
      }
    }
  }

  for (let cell = popCell(heap); paid && cell !== undefined; cell = popCell(heap)) {
    // No point of this square beats the best by more than the precision, and no square left on
    // the heap reaches further than this one.
    if (chosen.best !== null && cell.reach - chosen.best.clearance <= precision) {
      break;
    }

    const half = cell.half / 2;
    for (const [dx, dy] of QUARTERS) {
      const quarter = read(cell.x + dx * half, cell.y + dy * half, half);
      if (quarter === null) {
        paid = false;
        break;
      }

      consider(quarter);
      pushCell(heap, quarter);
    }
  }

  if (chosen.best !== null && chosen.best.clearance > 0) {
    return [chosen.best.x, chosen.best.y];
  }

  if (chosen.inside !== null) {
    return [chosen.inside.x, chosen.inside.y];
  }

  if (scanned === undefined) {
    scanned = scanlinePoint(polygon, bounds);
  }

  return scanned ?? edgePoint(polygon);
};

/** The four quarters a square of the search splits into, as signs of the offset from its middle. */
const QUARTERS = [
  [-1, -1],
  [1, -1],
  [-1, 1],
  [1, 1],
] as const;

/**
 * solveLinear solves a square system of linear equations by Gaussian elimination, taking the
 * largest pivot of each column.
 *
 * @param rows The system, each row its coefficients followed by its right-hand side.
 * @returns The unknowns, or null when the equations do not determine them.
 */
const solveLinear = (rows: number[][]): number[] | null => {
  const size = rows.length;
  for (let column = 0; column < size; column += 1) {
    let pivot = column;
    for (let row = column + 1; row < size; row += 1) {
      if (Math.abs(rows[row]?.[column] ?? 0) > Math.abs(rows[pivot]?.[column] ?? 0)) {
        pivot = row;
      }
    }

    const pivotRow = rows[pivot];
    const displaced = rows[column];
    if (pivotRow === undefined || displaced === undefined) {
      return null;
    }

    const lead = pivotRow[column] ?? 0;
    if (Math.abs(lead) < 1e-12) {
      return null;
    }

    rows[pivot] = displaced;
    rows[column] = pivotRow;
    for (let row = column + 1; row < size; row += 1) {
      const target = rows[row];
      if (target === undefined) {
        continue;
      }

      const factor = (target[column] ?? 0) / lead;
      for (let index = column; index <= size; index += 1) {
        target[index] = (target[index] ?? 0) - factor * (pivotRow[index] ?? 0);
      }
    }
  }

  const solution = new Array<number>(size).fill(0);
  for (let row = size - 1; row >= 0; row -= 1) {
    const current = rows[row];
    if (current === undefined) {
      return null;
    }

    let rest = current[size] ?? 0;
    for (let index = row + 1; index < size; index += 1) {
      rest -= (current[index] ?? 0) * (solution[index] ?? 0);
    }

    solution[row] = rest / (current[row] ?? 1);
  }

  return solution;
};

/** A quad written about its own middle, at its own size, which keeps the solve well conditioned. */
interface Frame {
  readonly centerX: number;
  readonly centerY: number;
  readonly scale: number;
}

const frameOf = (quad: PlaneQuad): Frame | null => {
  const centerX = (quad[0][0] + quad[1][0] + quad[2][0] + quad[3][0]) / 4;
  const centerY = (quad[0][1] + quad[1][1] + quad[2][1] + quad[3][1]) / 4;
  const spread =
    quad.reduce((sum, [x, y]) => sum + Math.hypot(x - centerX, y - centerY), 0) / quad.length;

  return spread > 0 && Number.isFinite(spread) ? { centerX, centerY, scale: 1 / spread } : null;
};

/**
 * PlaneProjection carries positions between the ground and the screen that shows it, for a view
 * read off its four corners.
 */
interface PlaneProjection {
  /**
   * ahead cuts off the part of a ground polygon behind the viewer, and answers the rest still on
   * the ground, or null when all of it is behind.
   */
  readonly ahead: (polygon: PlanePolygon) => PlanePolygon | null;
  /**
   * project draws a ground polygon on the screen. The part of it behind the viewer is cut off
   * first: ground there has no place on the screen, and a corner carried across anyway lands
   * mirrored on the far side of it.
   *
   * @returns The polygon in screen pixels, or null when all of it is behind the viewer.
   */
  readonly project: (polygon: PlanePolygon) => PlanePolygon | null;
  /** toGround answers the ground a screen position shows. */
  readonly toGround: (screen: PlanePoint) => PlanePoint;
  /** toScreen answers where a ground position is drawn, or null for ground behind the viewer. */
  readonly toScreen: (ground: PlanePoint) => PlanePoint | null;
}

/**
 * planeProjection reads the projection between flat ground and a screen off four corners of the
 * screen and the ground each one shows.
 *
 * A camera over flat ground draws it through a homography: straight lines stay straight, and
 * four points and their images determine it whatever the camera's turn, tilt, field of view and
 * padding are. So the renderer is asked for four corners and for nothing about its camera, and
 * every other position is carried across by arithmetic.
 *
 * @param ground The ground the four corners show, clockwise from the top left of the screen.
 * @param screen The four corners on the screen, in the same order.
 * @returns The projection, or null when the corners outline no view: a quad with no area, or one
 * that crosses itself or folds back, which is what corners read above the horizon give.
 */
export const planeProjection = (ground: PlaneQuad, screen: PlaneQuad): PlaneProjection | null => {
  const from = frameOf(ground);
  const to = frameOf(screen);
  if (from === null || to === null) {
    return null;
  }

  const rows: number[][] = [];
  for (const [index, [groundX, groundY]] of ground.entries()) {
    const [screenX, screenY] = screen[index] ?? [0, 0];
    const x = (groundX - from.centerX) * from.scale;
    const y = (groundY - from.centerY) * from.scale;
    const u = (screenX - to.centerX) * to.scale;
    const v = (screenY - to.centerY) * to.scale;
    rows.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u], [0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  }

  const solved = solveLinear(rows);
  if (solved === null) {
    return null;
  }

  const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, g = 0, h = 0] = solved;
  // The depth of a ground position: one at the middle of the ground quad, zero on the line the
  // viewer stands over, negative behind it. A view has every corner in front of the viewer.
  const depthAt = (x: number, y: number): number => g * x + h * y + 1;
  for (const [groundX, groundY] of ground) {
    const depth = depthAt(
      (groundX - from.centerX) * from.scale,
      (groundY - from.centerY) * from.scale,
    );
    if (!(depth > FRONT_DEPTH)) {
      return null;
    }
  }

  const determinant = a * (e - f * h) - b * (d - f * g) + c * (d * h - e * g);
  if (!(Math.abs(determinant) > 1e-12) || !Number.isFinite(determinant)) {
    return null;
  }

  // The inverse, up to a factor the division below cancels.
  const inverse = [
    e - f * h,
    c * h - b,
    b * f - c * e,
    f * g - d,
    a - c * g,
    c * d - a * f,
    d * h - e * g,
    b * g - a * h,
    a * e - b * d,
  ] as const;

  // Where a ground position is drawn, given the depth to draw it at.
  const drawAt = (x: number, y: number, depth: number): PlanePoint => [
    (a * x + b * y + c) / depth / to.scale + to.centerX,
    (d * x + e * y + f) / depth / to.scale + to.centerY,
  ];

  const toScreen = ([groundX, groundY]: PlanePoint): PlanePoint | null => {
    const x = (groundX - from.centerX) * from.scale;
    const y = (groundY - from.centerY) * from.scale;
    const depth = depthAt(x, y);

    return depth >= FRONT_DEPTH ? drawAt(x, y, depth) : null;
  };

  const toGround = ([screenX, screenY]: PlanePoint): PlanePoint => {
    const u = (screenX - to.centerX) * to.scale;
    const v = (screenY - to.centerY) * to.scale;
    const weight = inverse[6] * u + inverse[7] * v + inverse[8];

    return [
      (inverse[0] * u + inverse[1] * v + inverse[2]) / weight / from.scale + from.centerX,
      (inverse[3] * u + inverse[4] * v + inverse[5]) / weight / from.scale + from.centerY,
    ];
  };

  // The ground in front of the viewer, as a line in the ground's own coordinates.
  const front: readonly [number, number, number] = [
    g * from.scale,
    h * from.scale,
    1 - FRONT_DEPTH - (g * from.centerX + h * from.centerY) * from.scale,
  ];

  const ahead = (polygon: PlanePolygon): PlanePolygon | null => clipPolygon(polygon, [front]);

  const project = (polygon: PlanePolygon): PlanePolygon | null => {
    const kept = ahead(polygon);
    if (kept === null) {
      return null;
    }

    // A point the cut made lies on the line itself, where rounding can read its depth a hair
    // short of the line's: it is drawn at the line's depth, never dropped.
    return kept.map((ring) =>
      ring.map(([groundX, groundY]) => {
        const x = (groundX - from.centerX) * from.scale;
        const y = (groundY - from.centerY) * from.scale;

        return drawAt(x, y, Math.max(depthAt(x, y), FRONT_DEPTH));
      }),
    );
  };

  return { ahead, project, toGround, toScreen };
};

/**
 * groundOf places a longitude and latitude on the unit square Web Mercator lays the world on:
 * 0 to 1 eastward from the antimeridian, 0 to 1 southward from the projection's northern edge.
 * A longitude counted on past the antimeridian lands past the square, on the next copy of the
 * world, which is where a renderer panned across the line draws it.
 *
 * The ordinate is the projection's own, in the form that reads the latitude's sine:
 * `ln((1 + sin φ) / (1 - sin φ)) / 2` is the Mercator northing of a latitude φ.
 */
const groundOf = ([lng = 0, lat = 0]: readonly number[]): PlanePoint => {
  const latitude = Math.max(-WEB_MERCATOR_MAX_LAT, Math.min(WEB_MERCATOR_MAX_LAT, lat));
  const sine = Math.sin(latitude * DEGREES_TO_RADIANS);

  return [lng / DEGREES_PER_TURN + 0.5, 0.5 - Math.log((1 + sine) / (1 - sine)) / (4 * Math.PI)];
};

/**
 * lngLatOf reads a ground position back as a longitude within the wire's range and a latitude:
 * the inverse of {@link groundOf}, whose northing a latitude's sine is the hyperbolic tangent of.
 */
const lngLatOf = ([x, y]: PlanePoint): LngLat => [
  wrapLongitude((x - 0.5) * DEGREES_PER_TURN),
  Math.asin(Math.tanh((0.5 - y) * 2 * Math.PI)) / DEGREES_TO_RADIANS,
];

/**
 * groundRing writes a GeoJSON ring on the ground, a whole number of worlds across from where it
 * is written, and without the closing position GeoJSON repeats.
 */
const groundRing = (ring: readonly Position[], worlds: number): PlanePoint[] => {
  const points: PlanePoint[] = [];
  for (const position of ring) {
    const [x, y] = groundOf(position);
    points.push([x + worlds, y]);
  }

  const first = points[0];
  const last = points[points.length - 1];
  if (points.length > 1 && first !== undefined && last !== undefined) {
    if (first[0] === last[0] && first[1] === last[1]) {
      points.pop();
    }
  }

  return points;
};

/**
 * ZonePolygon is one polygon of a piece of a zone, located on the ground before it is written
 * there: the box its outline spans on the ground, and the polygon itself, written once and only
 * when something reads it. Writing a polygon is a sine and a logarithm a position, so a zone of
 * ten thousand positions in a dozen pieces is written only where a placement needs it.
 */
interface ZonePolygon {
  readonly box: PlaneRectangle;
  /** How many edges its rings hold: what a walk of them costs, in visits. */
  readonly edges: number;
  readonly written: () => PlanePolygon;
}

/**
 * zonePolygons locates a zone geometry's polygons on the ground, each on the copy of the world
 * nearest a longitude: the middle of the view.
 *
 * A tile writes its longitudes within one turn, and a view across the antimeridian counts on
 * past it, so the two halves of a zone the line splits are written a whole world apart. Each
 * polygon is moved by the number of worlds that brings its middle nearest the view's.
 */
const zonePolygons = (geometry: Geometry, aroundX: number): ZonePolygon[] => {
  const written =
    geometry.type === "Polygon"
      ? [geometry.coordinates]
      : geometry.type === "MultiPolygon"
        ? geometry.coordinates
        : [];

  const polygons: ZonePolygon[] = [];
  for (const rings of written) {
    const [outline] = rings;
    if (outline === undefined || outline.length < 3) {
      continue;
    }

    let west = Number.POSITIVE_INFINITY;
    let east = Number.NEGATIVE_INFINITY;
    let south = Number.POSITIVE_INFINITY;
    let north = Number.NEGATIVE_INFINITY;
    for (const [lng = 0, lat = 0] of outline) {
      west = Math.min(west, lng);
      east = Math.max(east, lng);
      south = Math.min(south, lat);
      north = Math.max(north, lat);
    }

    const worlds = Math.round(aroundX - ((west + east) / 2 / DEGREES_PER_TURN + 0.5));
    const [minX, minY] = groundOf([west, north]);
    const [maxX, maxY] = groundOf([east, south]);
    let ground: PlanePolygon | null = null;
    polygons.push({
      box: { maxX: maxX + worlds, maxY, minX: minX + worlds, minY },
      edges: rings.reduce((count, ring) => count + ring.length, 0),
      written: () => {
        ground ??= rings.map((ring) => groundRing(ring, worlds));

        return ground;
      },
    });
  }

  return polygons;
};

/**
 * ZoneFeature is one piece of a zone as the renderer hands it over: the geometry a tile carries
 * for it, in longitudes and latitudes, and the zone's properties, its `id` among them.
 *
 * A feature MapLibre answers a query with is one. Its geometry is read only where a placement
 * needs it, which matters for a renderer that decodes it on the first read.
 */
export interface ZoneFeature {
  readonly geometry: Geometry;
  readonly properties: Readonly<Record<string, unknown>> | null;
}

/**
 * ZoneBadgeSurface is the renderer's own projection of the ground it draws, relief included, for
 * a view drawn over relief. Flat ground is a projection four corners determine; ground over relief
 * is not, and a place on a hill is drawn higher on the screen than flat ground puts it.
 */
export interface ZoneBadgeSurface {
  /** Where a place is drawn on the screen, at its height, in CSS pixels. */
  readonly project: (lngLat: LngLat) => PlanePoint;
  /**
   * The place a pixel of the screen shows: on the surface nearest the viewer, so never one that
   * relief in front of it hides.
   */
  readonly unproject: (point: PlanePoint) => LngLat;
}

/** ZoneBadgeViewport is the view badges are placed in: the screen's size and the ground it shows. */
export interface ZoneBadgeViewport {
  /**
   * The longitude and latitude each corner of the screen shows, clockwise from the top left, as
   * the renderer unprojects them: counted on past the antimeridian where the view crosses it.
   */
  readonly corners: readonly [
    readonly [number, number],
    readonly [number, number],
    readonly [number, number],
    readonly [number, number],
  ];
  /** The screen's height, in CSS pixels. */
  readonly height: number;
  /**
   * The renderer's projection over relief, where the view is drawn over relief. Left out, the
   * ground is flat and the four corners say where all of it is drawn.
   */
  readonly surface?: ZoneBadgeSurface | undefined;
  /** The screen's width, in CSS pixels. */
  readonly width: number;
}

/** ZoneBadge is the badge of one zone: where it stands, and the zone's properties. */
export interface ZoneBadge {
  readonly lngLat: LngLat;
  readonly properties: Readonly<Record<string, unknown>>;
}

/** The zone a piece belongs to: its `id` property, or null for a piece that states none. */
const zoneIdOf = (feature: ZoneFeature): string | null => {
  const id = feature.properties?.id;

  return typeof id === "string" || typeof id === "number" ? String(id) : null;
};

/** insetOf is the screen less a margin along each edge, or null when the margin leaves nothing. */
const insetOf = (viewport: ZoneBadgeViewport, margin: number): PlaneRectangle | null =>
  viewport.width > margin * 2 && viewport.height > margin * 2
    ? {
        maxX: viewport.width - margin,
        maxY: viewport.height - margin,
        minX: margin,
        minY: margin,
      }
    : null;

/**
 * TakenRoom is where the badges decided so far stand on the screen, filed by squares as wide as a
 * badge's room, so a zone asks for the few near it rather than for all of them.
 */
interface TakenRoom {
  /** add files a badge standing at a point of the screen. */
  readonly add: (point: PlanePoint) => void;
  /** covers reports whether a badge already stands closer to a point than its room, less a slack. */
  readonly covers: (point: PlanePoint) => boolean;
  /** near answers the badges standing within a room of a rectangle. */
  readonly near: (rectangle: PlaneRectangle) => PlanePoint[];
}

const takenRoom = (room: number): TakenRoom => {
  const squares = new Map<string, PlanePoint[]>();
  const square = (value: number): number => Math.floor(value / room);
  const within = (rectangle: PlaneRectangle): PlanePoint[] => {
    const found: PlanePoint[] = [];
    for (let x = square(rectangle.minX - room); x <= square(rectangle.maxX + room); x += 1) {
      for (let y = square(rectangle.minY - room); y <= square(rectangle.maxY + room); y += 1) {
        found.push(...(squares.get(`${x},${y}`) ?? []));
      }
    }

    return found;
  };

  return {
    add: (point) => {
      const key = `${square(point[0])},${square(point[1])}`;
      squares.set(key, [...(squares.get(key) ?? []), point]);
    },
    covers: ([x, y]) =>
      within({ maxX: x, maxY: y, minX: x, minY: y }).some(
        ([otherX, otherY]) => Math.hypot(x - otherX, y - otherY) < room - COVER_SLACK_PX,
      ),
    near: within,
  };
};

/** A point a placement found, and the part of the zone on screen it found it in. */
interface PlacedPoint {
  readonly part: PlanePolygon;
  readonly point: PlanePoint;
}

/** Where a badge is placed: its place, and the pixel it is drawn at. */
interface PlacedSpot {
  readonly lngLat: LngLat;
  readonly point: PlanePoint;
}

/**
 * placeOn answers a point inside the largest part of a zone a rectangle of the screen holds, as
 * far from the badges taken as the part leaves room for, with that part, or null when the
 * rectangle holds none of the zone. Every search it runs takes from the one budget.
 */
const placeOn = (
  drawn: readonly PlanePolygon[],
  rectangle: PlaneRectangle | null,
  budget: InteriorSearchBudget,
  taken: TakenRoom,
): PlacedPoint | null => {
  if (rectangle === null) {
    return null;
  }

  const parts: { readonly area: number; readonly polygon: PlanePolygon }[] = [];
  for (const polygon of drawn) {
    const part = clipPolygonToRectangle(polygon, rectangle);
    if (part !== null) {
      parts.push({ area: polygonArea(part), polygon: part });
    }
  }

  parts.sort((left, right) => right.area - left.area);
  for (const { polygon } of parts) {
    const bounds = boundsOf(polygon);
    const avoid = bounds === null ? [] : taken.near(bounds);
    const point = interiorPoint(polygon, budget, avoid, ZONE_BADGE_ROOM_PX);
    if (point !== null) {
      return { part: polygon, point };
    }
  }

  return null;
};

/** One zone a placement holds: its id, its polygons on the ground, and its properties. */
interface PlacedZone {
  readonly id: string;
  /** The polygons of every piece of the zone, located on the ground, written when read. */
  readonly polygons: readonly ZonePolygon[];
  readonly properties: Readonly<Record<string, unknown>>;
}

/** boxContains reports whether a box holds a point, its edges included. */
const boxContains = (box: PlaneRectangle, [x, y]: PlanePoint): boolean =>
  x >= box.minX && x <= box.maxX && y >= box.minY && y <= box.maxY;

/**
 * placeZoneBadgesStepwise answers where the badge of each zone on screen stands, one zone at a
 * time: one badge per zone, at a point inside the part of the zone the screen shows.
 *
 * The pieces are grouped by the zone's `id`, whichever tile or source handed each over, so a zone
 * in a dozen tiles, or drawn by two sources, has one badge. A piece that states no `id` belongs
 * to no zone and is passed over. Zones are taken in the order of their ids, so the same pieces
 * give the same badges whatever order the renderer answered them in.
 *
 * The first step keeps every badge that stands: a zone that had one keeps it, the same `lngLat`
 * by identity, while that point is still on one of the zone's pieces, inside the screen less
 * {@link ZONE_BADGE_KEEP_MARGIN_PX}, and not covered by a badge kept before it. A tile more or
 * less of the zone moves nothing.
 *
 * Every other zone is then placed, one a step: those with no badge first, then those whose badge
 * left. A badge is placed at the interior point of the zone's polygon whose box covers most of
 * the screen, looked for first where it has room on every side and, for a zone that shows only
 * along an edge, on the whole screen, and away from every badge already decided where the zone
 * leaves room for that. The next polygon is tried only where that one shows nothing, and the
 * others are never written on the ground at all. A zone with no part on screen has no badge, and
 * neither has a ring-shaped one whose hole covers the screen. A zone waiting for its step keeps
 * the badge it had meanwhile.
 *
 * Each step is bounded by {@link ZONE_BADGE_SEARCH_VISITS}. The badges that stand are read that
 * much at a time. A zone's placement reads one polygon a step, a few walks of its edges, and pays
 * its search, and over relief every place drawn and every pixel read through the renderer (at
 * {@link ZONE_BADGE_PROJECT_VISITS} and {@link ZONE_BADGE_UNPROJECT_VISITS}), out of that budget.
 * A zone whose polygons show nothing takes a step for each it tries. The steps yield the
 * placement so far, the one map every step writes to: copy it to keep it.
 *
 * @param features The pieces the renderer has on screen, of out-of-window zones alone.
 * @param previous The badges the last placement answered, by zone id.
 * @param viewport The screen's size and the ground its corners show.
 * @returns The badges by zone id once every zone is placed, or null at once when the viewport has
 * no size or its corners outline no view, in which case the badges drawn stand as they are.
 */
export function* placeZoneBadgesStepwise(
  features: readonly ZoneFeature[],
  previous: ReadonlyMap<string, ZoneBadge>,
  viewport: ZoneBadgeViewport,
): Generator<ReadonlyMap<string, ZoneBadge>, Map<string, ZoneBadge> | null, unknown> {
  if (!(viewport.width > 0) || !(viewport.height > 0)) {
    return null;
  }

  const [topLeft, topRight, bottomRight, bottomLeft] = viewport.corners;
  const ground: PlaneQuad = [
    groundOf(topLeft),
    groundOf(topRight),
    groundOf(bottomRight),
    groundOf(bottomLeft),
  ];
  const projection = planeProjection(ground, [
    [0, 0],
    [viewport.width, 0],
    [viewport.width, viewport.height],
    [0, viewport.height],
  ]);
  if (projection === null) {
    return null;
  }

  const aroundX = (ground[0][0] + ground[1][0] + ground[2][0] + ground[3][0]) / 4;
  const keepWithin = insetOf(viewport, ZONE_BADGE_KEEP_MARGIN_PX);
  const placeWithin = [
    insetOf(viewport, ZONE_BADGE_PLACE_MARGIN_PX),
    keepWithin,
    insetOf(viewport, 0),
  ];

  const surface = viewport.surface;
  // A ground position written as a longitude counted from the view's world, as a renderer draws
  // it across the antimeridian, and a place moved onto that world.
  const counted = ([x, y]: PlanePoint): LngLat => [
    (x - 0.5) * DEGREES_PER_TURN,
    lngLatOf([x, y])[1],
  ];
  const nearView = (lngLat: LngLat): PlanePoint => {
    const [x, y] = groundOf(lngLat);

    return [x + Math.round(aroundX - x), y];
  };
  // How much of the view a zone drawn over relief is followed in: the screen and a screen's width
  // and height around it, where relief can carry ground onto the screen. A zone a continent wide
  // is not draped edge by edge beyond it.
  const around: PlaneRectangle = {
    maxX: viewport.width * 2,
    maxY: viewport.height * 2,
    minX: -viewport.width,
    minY: -viewport.height,
  };

  /**
   * draw answers where a ground polygon is drawn on the screen: by the four corners' projection
   * over flat ground, or, over relief, by the renderer's, every edge followed in steps so that one
   * draped over a hill is read where it bends.
   *
   * Over relief each place drawn is paid for out of `budget`, at {@link ZONE_BADGE_PROJECT_VISITS},
   * and the drawing may take half of what is left. A polygon whose drape would cost more is drawn
   * over flat ground instead: its search runs there, and the points it finds are read back
   * through the renderer all the same, so a badge still stands where the zone shows.
   */
  const draw = (polygon: PlanePolygon, budget: InteriorSearchBudget): PlanePolygon | null => {
    const flat = projection.project(polygon);
    if (surface === undefined || flat === null) {
      return flat;
    }

    const near = clipPolygonToRectangle(flat, around);
    if (near === null) {
      return null;
    }

    const stepsOf = (from: PlanePoint, to: PlanePoint): number =>
      Math.max(1, Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1]) / DRAPE_STEP_PX));
    let places = 0;
    for (const ring of near) {
      for (const [index, current] of ring.entries()) {
        places += stepsOf(current, ring[(index + 1) % ring.length] ?? current);
      }
    }

    const cost = places * ZONE_BADGE_PROJECT_VISITS;
    if (cost > budget.visits / 2) {
      return flat;
    }

    budget.visits -= cost;

    return near.map((ring) =>
      ring.flatMap((current, index) => {
        const next = ring[(index + 1) % ring.length] ?? current;
        const steps = stepsOf(current, next);

        return Array.from({ length: steps }, (_, step): PlanePoint => {
          const share = step / steps;

          return surface.project(
            counted(
              projection.toGround([
                current[0] + (next[0] - current[0]) * share,
                current[1] + (next[1] - current[1]) * share,
              ]),
            ),
          );
        });
      }),
    );
  };

  /**
   * holds reports whether a zone's polygons hold a place, on the view's world, paying out of
   * `budget` a visit for each edge of each polygon it walks.
   */
  const holds = (zone: PlacedZone, lngLat: LngLat, budget: InteriorSearchBudget): boolean => {
    const at = nearView(lngLat);

    return zone.polygons.some((polygon) => {
      if (!boxContains(polygon.box, at)) {
        return false;
      }

      budget.visits -= polygon.edges;

      return polygonContains(polygon.written(), at);
    });
  };

  /** The most a walk of a zone's polygons costs, in visits. */
  const edgesOf = (zone: PlacedZone): number =>
    zone.polygons.reduce((count, polygon) => count + polygon.edges, 0);

  /**
   * The most reading back one point over relief costs, in visits: the pixel's place, then a walk
   * of the zone's polygons for it.
   */
  const readingOf = (zone: PlacedZone): number => ZONE_BADGE_UNPROJECT_VISITS + edgesOf(zone);

  /**
   * shows reports whether the screen shows a place at the pixel it is drawn at, rather than
   * relief in front of it: the place the pixel shows stands within a slack of it.
   */
  const shows = (lngLat: LngLat, drawnAt: PlanePoint, budget: InteriorSearchBudget): boolean => {
    if (surface === undefined) {
      return true;
    }

    budget.visits -= ZONE_BADGE_UNPROJECT_VISITS;
    const seen = projection.toScreen(nearView(surface.unproject(drawnAt)));
    const own = projection.toScreen(nearView(lngLat));

    return (
      seen !== null &&
      own !== null &&
      Math.hypot(seen[0] - own[0], seen[1] - own[1]) <= SHOWN_SLACK_PX
    );
  };

  /**
   * placeAt answers the place a badge stands at for a point a search found on the screen. Over
   * flat ground it is the ground the point shows. Over relief it is the place the renderer shows
   * at that pixel, which relief cannot hide, where that place is on the zone; where relief in
   * front hides the zone there, other points of the part are tried: along scanlines across it,
   * then on a grid over it, the nearest the search's point first. Each is paid for out of
   * `budget`: finding it, then reading its pixel's place and walking the zone's edges for it.
   * Null where none of those it could pay for shows the zone.
   */
  const placeAt = (
    zone: PlacedZone,
    found: PlacedPoint,
    budget: InteriorSearchBudget,
  ): PlacedSpot | null => {
    if (surface === undefined) {
      return { lngLat: lngLatOf(projection.toGround(found.point)), point: found.point };
    }

    const reading = readingOf(zone);
    const shown = (candidate: PlanePoint): PlacedSpot | null => {
      budget.visits -= ZONE_BADGE_UNPROJECT_VISITS;
      const seen = surface.unproject(candidate);

      return holds(zone, seen, budget)
        ? { lngLat: [wrapLongitude(seen[0]), seen[1]], point: candidate }
        : null;
    };

    if (budget.visits < reading) {
      return null;
    }

    const own = shown(found.point);
    if (own !== null) {
      return own;
    }

    for (const candidate of shownCandidates(found.part, found.point, budget, reading)) {
      const spot = shown(candidate);
      if (spot !== null) {
        return spot;
      }
    }

    return null;
  };

  const grouped = new Map<string, ZoneFeature[]>();
  for (const feature of features) {
    const id = zoneIdOf(feature);
    if (id === null) {
      continue;
    }

    const pieces = grouped.get(id);
    if (pieces) {
      pieces.push(feature);
    } else {
      grouped.set(id, [feature]);
    }
  }

  const badges = new Map<string, ZoneBadge>();
  const taken = takenRoom(ZONE_BADGE_ROOM_PX);
  const unbadged: PlacedZone[] = [];
  const standingZones: { readonly kept: ZoneBadge; readonly zone: PlacedZone }[] = [];
  for (const id of [...grouped.keys()].sort()) {
    const pieces = grouped.get(id) ?? [];
    const zone: PlacedZone = {
      id,
      polygons: pieces.flatMap((piece) => zonePolygons(piece.geometry, aroundX)),
      properties: pieces[0]?.properties ?? {},
    };

    const kept = previous.get(id);
    if (kept === undefined) {
      unbadged.push(zone);
    } else {
      // It stands where it was until it is read, kept or placed again.
      badges.set(id, { lngLat: kept.lngLat, properties: zone.properties });
      standingZones.push({ kept, zone });
    }
  }

  // The badges that stand are read a step's budget at a time: over relief each costs a drawing
  // and a reading through the renderer, and a crowd of them is no step of its own.
  const moved: PlacedZone[] = [];
  let step: InteriorSearchBudget = { visits: ZONE_BADGE_SEARCH_VISITS };
  for (const { kept, zone } of standingZones) {
    const most =
      edgesOf(zone) +
      (surface === undefined ? 0 : ZONE_BADGE_PROJECT_VISITS + ZONE_BADGE_UNPROJECT_VISITS);
    if (step.visits < ZONE_BADGE_SEARCH_VISITS && step.visits < most) {
      yield badges;
      step = { visits: ZONE_BADGE_SEARCH_VISITS };
    }

    const standing = nearView(kept.lngLat);
    if (surface !== undefined) {
      step.visits -= ZONE_BADGE_PROJECT_VISITS;
    }
    const onScreen =
      surface === undefined ? projection.toScreen(standing) : surface.project(counted(standing));
    if (
      keepWithin !== null &&
      onScreen !== null &&
      onScreen[0] >= keepWithin.minX &&
      onScreen[0] <= keepWithin.maxX &&
      onScreen[1] >= keepWithin.minY &&
      onScreen[1] <= keepWithin.maxY &&
      !taken.covers(onScreen) &&
      holds(zone, kept.lngLat, step) &&
      shows(kept.lngLat, onScreen, step)
    ) {
      taken.add(onScreen);
    } else {
      moved.push(zone);
    }
  }

  // How much of the screen a polygon's box covers: where its badge is looked for first.
  const screen = insetOf(viewport, 0);
  const cover = (box: PlaneRectangle): number => {
    const drawn = projection.project([
      [
        [box.minX, box.minY],
        [box.maxX, box.minY],
        [box.maxX, box.maxY],
        [box.minX, box.maxY],
      ],
    ]);
    const shown = drawn === null || screen === null ? null : clipPolygonToRectangle(drawn, screen);

    return shown === null ? 0 : polygonArea(shown);
  };

  const queue = [...unbadged, ...moved];
  // The reading of the badges that stand took a step of its own where it cost anything, so the
  // first zone placed starts a step with its whole budget.
  if (queue.length > 0 && step.visits < ZONE_BADGE_SEARCH_VISITS) {
    yield badges;
  }

  for (const [index, zone] of queue.entries()) {
    // The polygon whose box covers most of the screen is written, drawn and searched first, and
    // the next only where it shows nothing: the others are never written at all. Pieces of one
    // zone overlap, so the one that covers most of the screen holds most of what shows of it.
    const ranked = zone.polygons
      .map((polygon) => ({ cover: cover(polygon.box), polygon }))
      .filter((entry) => entry.cover > 0)
      .sort((left, right) => right.cover - left.cover);
    const budget: InteriorSearchBudget = { visits: ZONE_BADGE_SEARCH_VISITS };
    let placed: PlacedSpot | null = null;
    for (const [tried, { polygon }] of ranked.entries()) {
      const drawn = draw(polygon.written(), budget);
      if (drawn !== null) {
        for (const rectangle of placeWithin) {
          // Over relief a point the budget could not read back is not looked for.
          if (surface !== undefined && budget.visits < readingOf(zone)) {
            break;
          }

          // Over relief the search takes half of what is left, so the points it finds can be
          // read back through the renderer with the rest.
          const search: InteriorSearchBudget =
            surface === undefined ? budget : { visits: Math.floor(budget.visits / 2) };
          const allotted = search.visits;
          const found = placeOn([drawn], rectangle, search, taken);
          if (search !== budget) {
            budget.visits -= allotted - search.visits;
          }

          placed = found === null ? null : placeAt(zone, found, budget);
          if (placed !== null) {
            break;
          }
        }
      }

      if (placed === null && surface !== undefined) {
        // Relief in front hides every point tried: the badge stands on the zone all the same,
        // where flat ground would put it, rather than on the relief that hides it.
        const flat = projection.project(polygon.written());
        const found = flat === null ? null : placeOn([flat], placeWithin[2] ?? null, budget, taken);
        if (found !== null) {
          placed = { lngLat: lngLatOf(projection.toGround(found.point)), point: found.point };
        }
      }

      if (placed !== null) {
        break;
      }

      // A polygon tried is a step of its own: a zone of many pieces that show nothing spreads
      // over frames like many zones do.
      if (tried < ranked.length - 1) {
        yield badges;
      }
    }

    if (placed === null) {
      badges.delete(zone.id);
    } else {
      badges.set(zone.id, { lngLat: placed.lngLat, properties: zone.properties });
      taken.add(placed.point);
    }

    if (index < queue.length - 1) {
      yield badges;
    }
  }

  return badges;
}

/**
 * placeZoneBadges answers where the badge of each zone on screen stands, every zone in one go:
 * {@link placeZoneBadgesStepwise} run to its end.
 *
 * @param features The pieces the renderer has on screen, of out-of-window zones alone.
 * @param previous The badges the last placement answered, by zone id.
 * @param viewport The screen's size and the ground its corners show.
 * @returns The badges by zone id, or null when the viewport has no size or its corners outline no
 * view, in which case the badges drawn stand as they are.
 */
export const placeZoneBadges = (
  features: readonly ZoneFeature[],
  previous: ReadonlyMap<string, ZoneBadge>,
  viewport: ZoneBadgeViewport,
): Map<string, ZoneBadge> | null => {
  const steps = placeZoneBadgesStepwise(features, previous, viewport);
  let step = steps.next();
  while (step.done !== true) {
    step = steps.next();
  }

  return step.value;
};

/** sameProperties reports whether two zones' properties hold the same values under the same names. */
const sameProperties = (
  left: Readonly<Record<string, unknown>>,
  right: Readonly<Record<string, unknown>>,
): boolean => {
  const names = Object.keys(left);

  return (
    names.length === Object.keys(right).length &&
    names.every((name) => Object.hasOwn(right, name) && left[name] === right[name])
  );
};

/**
 * sameZoneBadges reports whether two placements draw the same: the same zones, each at the same
 * place with the same properties. It is what spares the renderer a write of badges that did not
 * move, and what ends the round of placements a write would otherwise start again.
 *
 * @param left One placement, by zone id.
 * @param right The other.
 */
export const sameZoneBadges = (
  left: ReadonlyMap<string, ZoneBadge>,
  right: ReadonlyMap<string, ZoneBadge>,
): boolean => {
  if (left.size !== right.size) {
    return false;
  }

  for (const [id, badge] of left) {
    const other = right.get(id);
    if (
      other === undefined ||
      other.lngLat[0] !== badge.lngLat[0] ||
      other.lngLat[1] !== badge.lngLat[1] ||
      !sameProperties(badge.properties, other.properties)
    ) {
      return false;
    }
  }

  return true;
};

/**
 * zoneBadgeCollection writes a placement as the GeoJSON the badge layer draws: one point per
 * zone, carrying the zone's properties, in the order of the zones' ids so the same placement is
 * always the same document.
 *
 * @param badges The placement, by zone id.
 */
export const zoneBadgeCollection = (
  badges: ReadonlyMap<string, ZoneBadge>,
): FeatureCollection<Point> => {
  const features: Feature<Point>[] = [];
  for (const id of [...badges.keys()].sort()) {
    const badge = badges.get(id);
    if (badge !== undefined) {
      features.push({
        geometry: { coordinates: [badge.lngLat[0], badge.lngLat[1]], type: "Point" },
        properties: { ...badge.properties },
        type: "Feature",
      });
    }
  }

  return { features, type: "FeatureCollection" };
};
