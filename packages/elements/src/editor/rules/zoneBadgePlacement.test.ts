import type { MultiPolygon, Polygon, Position } from "geojson";
import { describe, expect, test } from "vite-plus/test";

import {
  clipPolygonToRectangle,
  type InteriorSearchBudget,
  interiorPoint,
  type PlanePoint,
  type PlanePolygon,
  placeZoneBadges,
  placeZoneBadgesStepwise,
  planeProjection,
  polygonContains,
  sameZoneBadges,
  ZONE_BADGE_KEEP_MARGIN_PX,
  ZONE_BADGE_PLACE_MARGIN_PX,
  ZONE_BADGE_PROJECT_VISITS,
  ZONE_BADGE_ROOM_PX,
  ZONE_BADGE_SEARCH_VISITS,
  ZONE_BADGE_UNPROJECT_VISITS,
  type ZoneBadge,
  type ZoneBadgeSurface,
  type ZoneBadgeViewport,
  type ZoneFeature,
  zoneBadgeCollection,
} from "./zoneBadgePlacement.js";

// The projection is written out again here, on purpose: a suite that built its viewports with the
// module's own conversion would agree with whatever that conversion did.
const TILE_PX = 512;
const worldX = (lng: number): number => lng / 360 + 0.5;
const worldY = (lat: number): number =>
  0.5 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / (2 * Math.PI);
const lngOf = (x: number): number => (x - 0.5) * 360;
const latOf = (y: number): number =>
  (360 / Math.PI) * Math.atan(Math.exp((0.5 - y) * 2 * Math.PI)) - 90;

/** A camera a test places zones under: its viewport, and both directions of its projection. */
interface TestCamera {
  readonly height: number;
  readonly project: (lngLat: readonly number[]) => [number, number];
  readonly unproject: (point: readonly [number, number]) => [number, number];
  readonly viewport: ZoneBadgeViewport;
  readonly width: number;
}

interface CameraOptions {
  readonly bearing?: number;
  readonly center: readonly [number, number];
  readonly height?: number;
  readonly pitch?: number;
  readonly width?: number;
  readonly zoom: number;
}

/**
 * camera stands a pinhole over the ground: looking straight down by default, turned by `bearing`
 * and tilted by `pitch`, both in degrees, at MapLibre's field of view. Longitudes are counted on
 * from the centre, as a renderer counts them across the antimeridian.
 */
const camera = ({
  bearing = 0,
  center,
  height = 600,
  pitch = 0,
  width = 800,
  zoom,
}: CameraOptions): TestCamera => {
  const scale = TILE_PX * 2 ** zoom;
  const targetX = worldX(center[0]) * scale;
  const targetY = worldY(center[1]) * scale;
  const tilt = (pitch * Math.PI) / 180;
  const turn = (bearing * Math.PI) / 180;
  // The distance at which one ground pixel under the centre is one screen pixel.
  const distance = (0.5 * height) / Math.tan((36.87 * Math.PI) / 360);
  // The eye, in pixels of the ground plane around the target: behind it and above it.
  const eye = { y: distance * Math.sin(tilt), z: distance * Math.cos(tilt) };

  const unproject = ([px, py]: readonly [number, number]): [number, number] => {
    const right = px - width / 2;
    const down = py - height / 2;
    // The ray through the pixel, in the camera's own frame turned onto the ground's.
    const rayY = -distance * Math.sin(tilt) + down * Math.cos(tilt);
    const rayZ = -distance * Math.cos(tilt) - down * Math.sin(tilt);
    const reach = -eye.z / rayZ;
    const groundRight = right * reach;
    const groundDown = eye.y + rayY * reach;
    const x = targetX + groundRight * Math.cos(turn) - groundDown * Math.sin(turn);
    const y = targetY + groundRight * Math.sin(turn) + groundDown * Math.cos(turn);

    return [lngOf(x / scale), latOf(y / scale)];
  };

  const project = ([lng = 0, lat = 0]: readonly number[]): [number, number] => {
    // The copy of the world nearest the centre, as the renderer draws it.
    const turns = Math.round((center[0] - lng) / 360);
    const dx = worldX(lng + turns * 360) * scale - targetX;
    const dy = worldY(lat) * scale - targetY;
    const groundRight = dx * Math.cos(turn) + dy * Math.sin(turn);
    const groundDown = -dx * Math.sin(turn) + dy * Math.cos(turn);
    const fromEyeY = groundDown - eye.y;
    const depth = fromEyeY * -Math.sin(tilt) + eye.z * Math.cos(tilt);
    const down = fromEyeY * Math.cos(tilt) + eye.z * Math.sin(tilt);

    return [width / 2 + (distance * groundRight) / depth, height / 2 + (distance * down) / depth];
  };

  return {
    height,
    project,
    unproject,
    viewport: {
      corners: [
        unproject([0, 0]),
        unproject([width, 0]),
        unproject([width, height]),
        unproject([0, height]),
      ],
      height,
      width,
    },
    width,
  };
};

/** ringOn writes the ring a list of screen pixels encloses, closed as GeoJSON closes one. */
const ringOn = (view: TestCamera, pixels: readonly (readonly [number, number])[]): Position[] => {
  const ring = pixels.map((pixel) => view.unproject(pixel));
  const [first] = ring;

  return first ? [...ring, first] : ring;
};

/** boxOn writes the corners of a screen rectangle, clockwise from its top left. */
const boxOn = (left: number, top: number, right: number, bottom: number): [number, number][] => [
  [left, top],
  [right, top],
  [right, bottom],
  [left, bottom],
];

/** zone builds one tile piece of a zone, as the renderer hands it over. */
const zone = (
  id: string,
  geometry: Polygon | MultiPolygon,
  properties: Record<string, unknown> = {},
): ZoneFeature => ({ geometry, properties: { id, ...properties } });

/** polygonOn builds the polygon a list of screen rings encloses: an outline, then its holes. */
const polygonOn = (
  view: TestCamera,
  rings: readonly (readonly (readonly [number, number])[])[],
): Polygon => ({ coordinates: rings.map((ring) => ringOn(view, ring)), type: "Polygon" });

/** screenPolygon reads a polygon back as the screen pixels its rings pass through. */
const screenPolygon = (view: TestCamera, polygon: Polygon): PlanePolygon =>
  polygon.coordinates.map((ring) => ring.slice(0, -1).map((position) => view.project(position)));

const noBadges: ReadonlyMap<string, ZoneBadge> = new Map();

/** The one badge a placement holds for a zone, or a failure naming the zone that has none. */
const badgeOf = (badges: ReadonlyMap<string, ZoneBadge> | null, id: string): ZoneBadge => {
  const badge = badges?.get(id);
  if (!badge) {
    throw new Error(`zone ${id} has no badge`);
  }

  return badge;
};

/**
 * comb writes the outline a review measured placement against: `teeth` upright teeth a thousand
 * pixels tall over a spine a pixel thick, filling a 1900 px wide screen. Every tooth's midline is
 * as far inside as any other point, so a search for the single furthest point finds a ridge as
 * long as the screen is tall in every tooth.
 */
const comb = (teeth: number): PlanePoint[] => {
  const pitch = 1894.4 / teeth;
  const outline: PlanePoint[] = [];
  for (let tooth = 0; tooth < teeth; tooth += 1) {
    const x = tooth * pitch;
    outline.push([x, 0], [x, 1000], [x + pitch / 2, 1000], [x + pitch / 2, 1]);
  }
  outline.push([1894.4, 1], [1894.4, 0]);

  return outline;
};

/** The edges a polygon has, one per position of each of its rings. */
const edgesOf = (polygon: PlanePolygon): number =>
  polygon.reduce((count, ring) => count + ring.length, 0);

/** searched runs a search under a fresh budget, and answers its point and the visits it spent. */
const searched = (
  polygon: PlanePolygon,
  visits = ZONE_BADGE_SEARCH_VISITS,
): { point: PlanePoint | null; spent: number } => {
  const budget: InteriorSearchBudget = { visits };
  const point = interiorPoint(polygon, budget);

  return { point, spent: visits - budget.visits };
};

const square: PlanePolygon = [
  [
    [0, 0],
    [100, 0],
    [100, 100],
    [0, 100],
  ],
];

describe("interiorPoint", () => {
  test("answers the middle of a square", () => {
    const point = interiorPoint(square);

    expect(point?.[0]).toBeCloseTo(50, 0);
    expect(point?.[1]).toBeCloseTo(50, 0);
  });

  test("answers the middle of a rectangle, whichever way the last digit of a corner leans", () => {
    // Every point along the middle of a wide rectangle is as far inside as it gets. The answer
    // is the middle one, and a corner a rounding moved by a billionth does not change it.
    for (const lean of [0, 1e-9, -1e-9]) {
      // The top edge leans by a hair, which leaves a hair more room left of the middle or right
      // of it.
      const point = interiorPoint([
        [
          [48, 48],
          [752, 48 + lean],
          [752, 552],
          [48, 552],
        ],
      ]);

      expect(point?.[0]).toBeCloseTo(400, 0);
      expect(point?.[1]).toBeCloseTo(300, 0);
    }
  });

  test("answers a point inside a shape whose centroid lies outside it", () => {
    // A C open to the east: its centroid falls in the opening.
    const hook: PlanePolygon = [
      [
        [0, 0],
        [100, 0],
        [100, 20],
        [20, 20],
        [20, 80],
        [100, 80],
        [100, 100],
        [0, 100],
      ],
    ];
    const point = interiorPoint(hook);

    expect(point).not.toBeNull();
    expect(polygonContains(hook, point ?? [50, 50])).toBe(true);
    // The opening is no part of the shape.
    expect(polygonContains(hook, [60, 50])).toBe(false);
  });

  test("answers a point in the band of a ring, never in its hole", () => {
    const ring: PlanePolygon = [
      ...square,
      [
        [10, 10],
        [90, 10],
        [90, 90],
        [10, 90],
      ],
    ];
    const point = interiorPoint(ring);

    expect(point).not.toBeNull();
    expect(polygonContains(ring, point ?? [50, 50])).toBe(true);
    expect(polygonContains(ring, [50, 50])).toBe(false);
  });

  test("answers a point inside a sliver far thinner than a pixel", () => {
    const sliver: PlanePolygon = [
      [
        [0, 0],
        [900, 0.05],
        [0, 0.1],
      ],
    ];
    const point = interiorPoint(sliver);

    expect(point).not.toBeNull();
    expect(polygonContains(sliver, point ?? [0, 0])).toBe(true);
  });

  test("answers nothing for a ring that encloses no area", () => {
    expect(
      interiorPoint([
        [
          [0, 0],
          [100, 100],
          [200, 200],
        ],
      ]),
    ).toBeNull();
  });

  test("answers nothing for a shape its own hole covers", () => {
    expect(interiorPoint([...square, ...square])).toBeNull();
  });

  test("answers a point inside a comb of 256 teeth on a 1920x1080 screen, within its budget of edge visits", () => {
    const polygon: PlanePolygon = [comb(256)];
    const { point, spent } = searched(polygon);

    expect(point).not.toBeNull();
    expect(polygonContains(polygon, point ?? [0, 0])).toBe(true);
    // The search reads every edge of the shape once a cell, and stops before a cell it cannot pay.
    expect(spent).toBeGreaterThan(0);
    expect(spent).toBeLessThanOrEqual(ZONE_BADGE_SEARCH_VISITS);
    expect(spent % edgesOf(polygon)).toBe(0);
  });

  test("answers a point inside a comb of 10,000 positions, within the same budget", () => {
    const polygon: PlanePolygon = [comb(2_500)];
    const { point, spent } = searched(polygon);

    expect(edgesOf(polygon)).toBeGreaterThanOrEqual(10_000);
    expect(point).not.toBeNull();
    expect(polygonContains(polygon, point ?? [0, 0])).toBe(true);
    expect(spent).toBeLessThanOrEqual(ZONE_BADGE_SEARCH_VISITS);
  });

  test("answers a point inside a street block of 240 holes and a winding corridor 8 px wide, within the budget", () => {
    const block: PlanePoint[][] = [
      [
        [60, 40],
        [1860, 40],
        [1860, 1040],
        [60, 1040],
      ],
    ];
    for (let column = 0; column < 20; column += 1) {
      for (let row = 0; row < 12; row += 1) {
        const x = 70 + column * 89.5;
        const y = 50 + row * 82.5;
        block.push([
          [x, y],
          [x, y + 72.5],
          [x + 79.5, y + 72.5],
          [x + 79.5, y],
        ]);
      }
    }

    const left: PlanePoint[] = [];
    const right: PlanePoint[] = [];
    for (let step = 0; step < 300; step += 1) {
      const x = 30 + (step / 299) * 1860;
      const y = 540 + 400 * Math.sin(step / 12);
      const slope = (400 / 12) * Math.cos(step / 12);
      const run = 1860 / 299;
      const length = Math.hypot(run, slope);
      left.push([x - (slope / length) * 4, y + (run / length) * 4]);
      right.push([x + (slope / length) * 4, y - (run / length) * 4]);
    }
    const corridor: PlanePolygon = [[...left, ...right.reverse()]];

    for (const polygon of [block, corridor]) {
      const { point, spent } = searched(polygon);

      expect(point).not.toBeNull();
      expect(polygonContains(polygon, point ?? [0, 0])).toBe(true);
      expect(spent).toBeLessThanOrEqual(ZONE_BADGE_SEARCH_VISITS);
    }
  });

  test("answers a point inside with no budget left at all, from a scanline across the shape", () => {
    const polygon: PlanePolygon = [comb(256)];
    const { point, spent } = searched(polygon, 0);

    expect(spent).toBe(0);
    expect(point).not.toBeNull();
    expect(polygonContains(polygon, point ?? [0, 0])).toBe(true);
  });

  test("answers a point inside with no budget left, where every scanline meets the shape on a seam alone", () => {
    // Two slivers a pixel thick, joined down the left side by a seam that encloses nothing, as a
    // cut along the screen's edge joins the parts of a zone. Every scanline between them crosses
    // the seam twice at one x, and finds nothing of any width.
    const polygon: PlanePolygon = [
      [
        [0, 0],
        [1000, 0],
        [1000, 1],
        [0, 1],
        [0, 999],
        [1000, 999],
        [1000, 1000],
        [0, 1000],
      ],
    ];
    const { point } = searched(polygon, 0);

    expect(point).not.toBeNull();
    expect(polygonContains(polygon, point ?? [0, 0])).toBe(true);
  });

  test("answers a point outside the room of other badges where the shape has some, and inside the shape where it has none", () => {
    const taken: PlanePoint[] = [[50, 50]];
    const roomy = interiorPoint(square, { visits: ZONE_BADGE_SEARCH_VISITS }, taken, 20);

    expect(roomy).not.toBeNull();
    expect(polygonContains(square, roomy ?? [0, 0])).toBe(true);
    expect(Math.hypot((roomy?.[0] ?? 50) - 50, (roomy?.[1] ?? 50) - 50)).toBeGreaterThanOrEqual(20);

    // A badge's room covers the whole square: the point is inside the square all the same.
    const crowded = interiorPoint(square, { visits: ZONE_BADGE_SEARCH_VISITS }, taken, 200);
    expect(crowded).not.toBeNull();
    expect(polygonContains(square, crowded ?? [0, 0])).toBe(true);
  });
});

describe("clipPolygonToRectangle", () => {
  const rectangle = { maxX: 100, maxY: 100, minX: 0, minY: 0 };

  test("keeps the part of a polygon the rectangle holds", () => {
    const clipped = clipPolygonToRectangle(
      [
        [
          [50, 50],
          [150, 50],
          [150, 150],
          [50, 150],
        ],
      ],
      rectangle,
    );

    expect(clipped).not.toBeNull();
    expect(polygonContains(clipped ?? [], [75, 75])).toBe(true);
    expect(polygonContains(clipped ?? [], [125, 75])).toBe(false);
    for (const [x, y] of clipped?.[0] ?? []) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(100);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(100);
    }
  });

  test("answers nothing for a polygon outside the rectangle", () => {
    expect(
      clipPolygonToRectangle(
        [
          [
            [200, 200],
            [300, 200],
            [300, 300],
          ],
        ],
        rectangle,
      ),
    ).toBeNull();
  });

  test("cuts a hole with the polygon it is in", () => {
    const clipped = clipPolygonToRectangle(
      [
        [
          [-50, -50],
          [150, -50],
          [150, 150],
          [-50, 150],
        ],
        [
          [40, 40],
          [160, 40],
          [160, 60],
          [40, 60],
        ],
      ],
      rectangle,
    );

    expect(polygonContains(clipped ?? [], [20, 50])).toBe(true);
    expect(polygonContains(clipped ?? [], [70, 50])).toBe(false);
  });
});

describe("planeProjection", () => {
  const screen: [PlanePoint, PlanePoint, PlanePoint, PlanePoint] = [
    [0, 0],
    [800, 0],
    [800, 600],
    [0, 600],
  ];

  test("carries each corner of the ground a tilted camera sees onto its corner of the screen, and back", () => {
    // A trapezoid: the far edge of a tilted view is wider than the near one.
    const ground: [PlanePoint, PlanePoint, PlanePoint, PlanePoint] = [
      [-3, -9],
      [3, -9],
      [1, 1],
      [-1, 1],
    ];
    const projection = planeProjection(ground, screen);

    expect(projection).not.toBeNull();
    for (const [index, corner] of ground.entries()) {
      const onScreen = projection?.toScreen(corner);
      expect(onScreen?.[0]).toBeCloseTo(screen[index]?.[0] ?? Number.NaN, 6);
      expect(onScreen?.[1]).toBeCloseTo(screen[index]?.[1] ?? Number.NaN, 6);

      const back = projection?.toGround(screen[index] ?? [0, 0]);
      expect(back?.[0]).toBeCloseTo(corner[0], 9);
      expect(back?.[1]).toBeCloseTo(corner[1], 9);
    }
  });

  test("gives no screen position to ground behind the viewer", () => {
    const projection = planeProjection(
      [
        [-3, -9],
        [3, -9],
        [1, 1],
        [-1, 1],
      ],
      screen,
    );

    // The sides of the trapezoid meet at y = 6: the ground from there on is behind the eye.
    expect(projection?.toScreen([0, 7])).toBeNull();
    expect(projection?.toScreen([0, 0])).not.toBeNull();
  });

  test("refuses four corners that outline no view: a quad that crosses itself, or one with no area", () => {
    expect(
      planeProjection(
        [
          [0, 0],
          [1, 1],
          [1, 0],
          [0, 1],
        ],
        screen,
      ),
    ).toBeNull();
    expect(
      planeProjection(
        [
          [0, 0],
          [1, 0],
          [2, 0],
          [3, 0],
        ],
        screen,
      ),
    ).toBeNull();
  });
});

describe("placeZoneBadges", () => {
  const view = camera({ center: [7.008, 46.003], zoom: 13.3 });

  test("badges a zone that covers the whole viewport once, in the middle of the screen", () => {
    const whole = polygonOn(view, [boxOn(-2000, -2000, 2800, 2600)]);
    const badges = placeZoneBadges([zone("a", whole)], noBadges, view.viewport);

    expect(badges?.size).toBe(1);
    const [x, y] = view.project(badgeOf(badges, "a").lngLat);
    expect(Math.abs(x - 400)).toBeLessThan(8);
    expect(Math.abs(y - 300)).toBeLessThan(8);
  });

  test("badges a zone the renderer hands over in several tile pieces once, inside the largest piece on screen", () => {
    // The zone covers the screen and arrives cut along a tile edge at x = 250: the right piece
    // shows more of itself.
    const left = polygonOn(view, [boxOn(-2000, -2000, 250, 2600)]);
    const right = polygonOn(view, [boxOn(250, -2000, 2800, 2600)]);
    const badges = placeZoneBadges([zone("a", left), zone("a", right)], noBadges, view.viewport);

    expect(badges?.size).toBe(1);
    const [x, y] = view.project(badgeOf(badges, "a").lngLat);
    // The middle of what the right piece shows, between the cut and the margin a badge is
    // placed inside the screen's right edge by.
    expect(x).toBeGreaterThan(250);
    expect(Math.abs(x - (250 + 800 - ZONE_BADGE_PLACE_MARGIN_PX) / 2)).toBeLessThan(8);
    expect(Math.abs(y - 300)).toBeLessThan(8);
  });

  test("badges a zone once when its pieces overlap, as tiles cut at a window around them do", () => {
    const one = polygonOn(view, [boxOn(-2000, -2000, 600, 2600)]);
    const other = polygonOn(view, [boxOn(200, -2000, 2800, 2600)]);
    const pieces: MultiPolygon = {
      coordinates: [one.coordinates, other.coordinates],
      type: "MultiPolygon",
    };

    expect(placeZoneBadges([zone("a", pieces)], noBadges, view.viewport)?.size).toBe(1);
  });

  test("badges a sliver at the edge of the screen, inside the sliver", () => {
    // Six pixels of the zone show along the right edge: less than the margin a badge keeps.
    const sliver = polygonOn(view, [boxOn(794, 100, 3000, 500)]);
    const badges = placeZoneBadges([zone("a", sliver)], noBadges, view.viewport);

    expect(badges?.size).toBe(1);
    const [x, y] = view.project(badgeOf(badges, "a").lngLat);
    expect(x).toBeGreaterThan(794);
    expect(x).toBeLessThan(800);
    expect(y).toBeGreaterThan(100);
    expect(y).toBeLessThan(500);
  });

  test("badges no ring-shaped zone whose hole fills the viewport", () => {
    const ring = polygonOn(view, [boxOn(-4000, -4000, 4800, 4600), boxOn(-100, -100, 900, 700)]);

    expect(placeZoneBadges([zone("a", ring)], noBadges, view.viewport)?.size).toBe(0);
  });

  test("badges a ring-shaped zone in its band when the hole shows beside it", () => {
    const ring = polygonOn(view, [boxOn(-4000, -4000, 4800, 4600), boxOn(150, -100, 900, 700)]);
    const badges = placeZoneBadges([zone("a", ring)], noBadges, view.viewport);

    expect(badges?.size).toBe(1);
    const point = view.project(badgeOf(badges, "a").lngLat);
    expect(polygonContains(screenPolygon(view, ring), point)).toBe(true);
    expect(point[0]).toBeLessThan(150);
  });

  test("badges a concave zone inside itself, where its centroid is not", () => {
    const hook = polygonOn(view, [
      [
        [100, 100],
        [700, 100],
        [700, 160],
        [160, 160],
        [160, 440],
        [700, 440],
        [700, 500],
        [100, 500],
      ],
    ]);
    const badges = placeZoneBadges([zone("a", hook)], noBadges, view.viewport);

    expect(
      polygonContains(screenPolygon(view, hook), view.project(badgeOf(badges, "a").lngLat)),
    ).toBe(true);
  });

  test("badges two overlapping zones once each, each inside itself", () => {
    const one = polygonOn(view, [boxOn(100, 100, 500, 400)]);
    const other = polygonOn(view, [boxOn(300, 200, 700, 500)]);
    const badges = placeZoneBadges([zone("a", one), zone("b", other)], noBadges, view.viewport);

    expect(badges?.size).toBe(2);
    expect(
      polygonContains(screenPolygon(view, one), view.project(badgeOf(badges, "a").lngLat)),
    ).toBe(true);
    expect(
      polygonContains(screenPolygon(view, other), view.project(badgeOf(badges, "b").lngLat)),
    ).toBe(true);
  });

  test("badges one zone two sources draw once", () => {
    const area = polygonOn(view, [boxOn(100, 100, 500, 400)]);
    const badges = placeZoneBadges(
      [zone("a", area, { source: "zones" }), zone("a", area, { source: "collection" })],
      noBadges,
      view.viewport,
    );

    expect(badges?.size).toBe(1);
  });

  test("badges a zone across the antimeridian once, handed over split along it", () => {
    const across = camera({ center: [180, 10], zoom: 9 });
    // West of the line the tiles write longitudes up to 180, east of it from -180 on.
    const west: Polygon = {
      coordinates: [
        [
          [179.7, 9.9],
          [180, 9.9],
          [180, 10.1],
          [179.7, 10.1],
          [179.7, 9.9],
        ],
      ],
      type: "Polygon",
    };
    const east: Polygon = {
      coordinates: [
        [
          [-180, 9.9],
          [-179.9, 9.9],
          [-179.9, 10.1],
          [-180, 10.1],
          [-180, 9.9],
        ],
      ],
      type: "Polygon",
    };
    const badges = placeZoneBadges([zone("a", west), zone("a", east)], noBadges, across.viewport);

    expect(badges?.size).toBe(1);
    const [lng, lat] = badgeOf(badges, "a").lngLat;
    // In the wider piece, written in the range the wire writes a longitude in.
    expect(lng).toBeGreaterThan(179.7);
    expect(lng).toBeLessThan(180);
    expect(lat).toBeGreaterThan(9.9);
    expect(lat).toBeLessThan(10.1);
    const [x] = across.project([lng, lat]);
    expect(x).toBeGreaterThan(0);
    expect(x).toBeLessThan(across.width);
  });

  test("badges a zone east of the antimeridian under a camera that counts on past 180", () => {
    const across = camera({ center: [180, 10], zoom: 9 });
    const east: Polygon = {
      coordinates: [
        [
          [-179.95, 9.9],
          [-179.8, 9.9],
          [-179.8, 10.1],
          [-179.95, 10.1],
          [-179.95, 9.9],
        ],
      ],
      type: "Polygon",
    };
    const badges = placeZoneBadges([zone("a", east)], noBadges, across.viewport);

    expect(badges?.size).toBe(1);
    const [lng] = badgeOf(badges, "a").lngLat;
    expect(lng).toBeGreaterThan(-179.95);
    expect(lng).toBeLessThan(-179.8);
  });

  test("keeps a badge where it is while the map pans and it stays on the visible part of its zone", () => {
    const area = polygonOn(view, [boxOn(100, 100, 700, 500)]);
    const first = placeZoneBadges([zone("a", area)], noBadges, view.viewport);
    // The same ground, a hundred and fifty pixels further on.
    const panned = camera({ center: view.unproject([550, 380]), zoom: 13.3 });
    const second = placeZoneBadges([zone("a", area)], first ?? noBadges, panned.viewport);

    expect(badgeOf(second, "a").lngLat).toBe(badgeOf(first, "a").lngLat);
  });

  test("places a badge again once the pan carries it within the margin of the screen's edge", () => {
    const area = polygonOn(view, [boxOn(-3000, -3000, 3800, 3600)]);
    const first = placeZoneBadges([zone("a", area)], noBadges, view.viewport);
    // The badge stood mid-screen: this pan leaves it ten pixels inside the left edge.
    const panned = camera({ center: view.unproject([790, 300]), zoom: 13.3 });
    expect(panned.project(badgeOf(first, "a").lngLat)[0]).toBeLessThan(ZONE_BADGE_KEEP_MARGIN_PX);

    const second = placeZoneBadges([zone("a", area)], first ?? noBadges, panned.viewport);
    const [x, y] = panned.project(badgeOf(second, "a").lngLat);

    expect(Math.abs(x - 400)).toBeLessThan(8);
    expect(Math.abs(y - 300)).toBeLessThan(8);
  });

  test("places a badge again when its zone no longer covers it", () => {
    const before = polygonOn(view, [boxOn(100, 100, 400, 500)]);
    const after = polygonOn(view, [boxOn(450, 100, 700, 500)]);
    const first = placeZoneBadges([zone("a", before)], noBadges, view.viewport);
    const second = placeZoneBadges([zone("a", after)], first ?? noBadges, view.viewport);

    expect(view.project(badgeOf(second, "a").lngLat)[0]).toBeGreaterThan(450);
  });

  test("drops the badge of a zone that left the screen, and of one the renderer no longer hands over", () => {
    const area = polygonOn(view, [boxOn(100, 100, 400, 500)]);
    const first = placeZoneBadges([zone("a", area)], noBadges, view.viewport);
    const away = camera({ center: view.unproject([5000, 5000]), zoom: 13.3 });

    expect(placeZoneBadges([zone("a", area)], first ?? noBadges, away.viewport)?.size).toBe(0);
    expect(placeZoneBadges([], first ?? noBadges, view.viewport)?.size).toBe(0);
  });

  test("keeps a badge placed from the first tile to arrive while the rest of its zone arrives, as long as it stays inside the zone and on screen", () => {
    // The first tile to answer holds a corner of the zone; the rest of it comes with the next ones.
    const corner = polygonOn(view, [boxOn(0, 0, 200, 150)]);
    const rest = polygonOn(view, [boxOn(200, 0, 800, 600)]);
    const more = polygonOn(view, [boxOn(0, 150, 200, 600)]);

    const first = placeZoneBadges([zone("a", corner)], noBadges, view.viewport);
    const stood = badgeOf(first, "a").lngLat;
    expect(view.project(stood)[0]).toBeLessThan(200);

    // Each piece more leaves the badge where it is: placing it again at every tile is what held
    // the main thread on a zone whose search is long.
    const second = placeZoneBadges(
      [zone("a", corner), zone("a", rest)],
      first ?? noBadges,
      view.viewport,
    );
    expect(badgeOf(second, "a").lngLat).toBe(stood);

    const third = placeZoneBadges(
      [zone("a", corner), zone("a", rest), zone("a", more)],
      second ?? noBadges,
      view.viewport,
    );
    expect(badgeOf(third, "a").lngLat).toBe(stood);
  });

  test("carries the zone's properties on its badge, and the newest ones on a badge it keeps", () => {
    const area = polygonOn(view, [boxOn(100, 100, 700, 500)]);
    const first = placeZoneBadges([zone("a", area, { name: "Old" })], noBadges, view.viewport);
    const second = placeZoneBadges(
      [zone("a", area, { name: "New" })],
      first ?? noBadges,
      view.viewport,
    );

    expect(badgeOf(first, "a").properties).toEqual({ id: "a", name: "Old" });
    expect(badgeOf(second, "a").properties).toEqual({ id: "a", name: "New" });
    expect(badgeOf(second, "a").lngLat).toBe(badgeOf(first, "a").lngLat);
  });

  test("badges nothing it cannot name: a piece with no id", () => {
    const area = polygonOn(view, [boxOn(100, 100, 700, 500)]);

    expect(
      placeZoneBadges(
        [
          { geometry: area, properties: {} },
          { geometry: area, properties: null },
        ],
        noBadges,
        view.viewport,
      )?.size,
    ).toBe(0);
  });

  test("badges a zone inside the screen under a camera turned from north", () => {
    const turned = camera({ bearing: 40, center: [7.008, 46.003], zoom: 13.3 });
    const area = polygonOn(turned, [boxOn(500, 50, 3000, 250)]);
    const badges = placeZoneBadges([zone("a", area)], noBadges, turned.viewport);
    const [x, y] = turned.project(badgeOf(badges, "a").lngLat);

    expect(Math.abs(x - 650)).toBeLessThan(60);
    expect(Math.abs(y - 150)).toBeLessThan(8);
  });

  test("badges a zone that reaches behind a tilted camera mid-screen, not where the ground is widest", () => {
    const tilted = camera({ center: [7.008, 46.003], pitch: 60, zoom: 13.3 });
    // The zone is the whole region: its corners lie far behind the eye and past the far edge.
    const whole: Polygon = {
      coordinates: [
        [
          [5, 44],
          [9, 44],
          [9, 48],
          [5, 48],
          [5, 44],
        ],
      ],
      type: "Polygon",
    };
    const badges = placeZoneBadges([zone("a", whole)], noBadges, tilted.viewport);
    const [x, y] = tilted.project(badgeOf(badges, "a").lngLat);

    expect(Math.abs(x - 400)).toBeLessThan(8);
    expect(Math.abs(y - 300)).toBeLessThan(8);
  });

  test("places the badges of concentric zones apart, each inside its own zone", () => {
    // A sensor's range rings: three discs about one middle, whose poles are one point.
    const disc = (radius: number): Polygon => {
      const ring: [number, number][] = [];
      for (let step = 0; step < 64; step += 1) {
        const turn = (step / 64) * 2 * Math.PI;
        ring.push([400 + radius * Math.cos(turn), 300 + radius * Math.sin(turn)]);
      }

      return polygonOn(view, [ring]);
    };
    const discs = { inner: disc(100), middle: disc(180), outer: disc(260) };
    const badges = placeZoneBadges(
      Object.entries(discs).map(([id, polygon]) => zone(id, polygon)),
      noBadges,
      view.viewport,
    );

    const places = Object.keys(discs).map((id) => view.project(badgeOf(badges, id).lngLat));
    for (const [index, [x, y]] of places.entries()) {
      for (const [other, [ox, oy]] of places.entries()) {
        if (other > index) {
          expect(Math.hypot(x - ox, y - oy)).toBeGreaterThanOrEqual(ZONE_BADGE_ROOM_PX - 1);
        }
      }
    }
    for (const [id, polygon] of Object.entries(discs)) {
      expect(
        polygonContains(screenPolygon(view, polygon), view.project(badgeOf(badges, id).lngLat)),
      ).toBe(true);
    }
  });

  test("badges a zone with no room beside another badge on top of it, rather than not at all", () => {
    const large = polygonOn(view, [boxOn(100, 100, 700, 500)]);
    // As small as a badge, about the middle the large zone's badge takes.
    const small = polygonOn(view, [boxOn(390, 290, 410, 310)]);
    const badges = placeZoneBadges([zone("a", large), zone("b", small)], noBadges, view.viewport);

    expect(badges?.size).toBe(2);
    expect(
      polygonContains(screenPolygon(view, small), view.project(badgeOf(badges, "b").lngLat)),
    ).toBe(true);
  });

  test("places a kept badge again once another kept badge covers it, where its zone has room", () => {
    // Placed while the zones were small on screen, both badges stand on one point; the camera has
    // since come closer and each zone has room.
    const one = polygonOn(view, [boxOn(100, 100, 500, 500)]);
    const other = polygonOn(view, [boxOn(300, 100, 700, 500)]);
    const shared = view.unproject([400, 300]);
    const stacked = new Map<string, ZoneBadge>([
      ["a", { lngLat: shared, properties: { id: "a" } }],
      ["b", { lngLat: shared, properties: { id: "b" } }],
    ]);

    const badges = placeZoneBadges([zone("a", one), zone("b", other)], stacked, view.viewport);
    const [ax, ay] = view.project(badgeOf(badges, "a").lngLat);
    const [bx, by] = view.project(badgeOf(badges, "b").lngLat);

    expect(badgeOf(badges, "a").lngLat).toBe(shared);
    expect(Math.hypot(ax - bx, ay - by)).toBeGreaterThanOrEqual(ZONE_BADGE_ROOM_PX - 1);
    expect(polygonContains(screenPolygon(view, other), [bx, by])).toBe(true);
  });

  test("places the comb of 256 teeth a review measured, on a 1920x1080 screen, inside it", () => {
    const wide = camera({ center: [6, 45], height: 1080, width: 1920, zoom: 12 });
    const teeth = polygonOn(wide, [
      comb(256).map(([x, y]) => [x + 12, y + 40] as [number, number]),
    ]);
    const pieces = Array.from({ length: 12 }, () => zone("comb", teeth));
    const badges = placeZoneBadges(pieces, noBadges, wide.viewport);

    expect(badges?.size).toBe(1);
    expect(
      polygonContains(screenPolygon(wide, teeth), wide.project(badgeOf(badges, "comb").lngLat)),
    ).toBe(true);
  });

  /**
   * lifted stands in for relief under the camera: every place is drawn `lift` pixels higher on
   * the screen than flat ground would put it, and a pixel shows the place flat ground puts that
   * many pixels lower. With `hidden`, a pixel inside that box of the screen shows a place far
   * from everything in the scene, as a ridge in front of the zones would.
   */
  const lifted = (
    view: TestCamera,
    lift: number,
    hidden?: { bottom: number; left: number; right: number; top: number },
  ): ZoneBadgeSurface => ({
    project: (lngLat) => {
      const [x, y] = view.project(lngLat);

      return [x, y - lift];
    },
    unproject: ([x, y]) =>
      hidden !== undefined &&
      x >= hidden.left &&
      x <= hidden.right &&
      y >= hidden.top &&
      y <= hidden.bottom
        ? [0, 0]
        : view.unproject([x, y + lift]),
  });

  test("places a badge again where relief draws the place it stood off the screen", () => {
    const whole = polygonOn(view, [boxOn(-2000, -2000, 2800, 2600)]);
    const flat = placeZoneBadges([zone("a", whole)], noBadges, view.viewport);
    const stood = badgeOf(flat, "a").lngLat;

    // The camera tilts over a hill: the place the badge stood is drawn 400 px higher, off the top.
    const surface = lifted(view, 400);
    expect(surface.project(stood)[1]).toBeLessThan(0);

    const badges = placeZoneBadges([zone("a", whole)], flat ?? noBadges, {
      ...view.viewport,
      surface,
    });
    const [x, y] = surface.project(badgeOf(badges, "a").lngLat);

    expect(badgeOf(badges, "a").lngLat).not.toBe(stood);
    expect(x).toBeGreaterThanOrEqual(ZONE_BADGE_PLACE_MARGIN_PX);
    expect(x).toBeLessThanOrEqual(800 - ZONE_BADGE_PLACE_MARGIN_PX);
    expect(y).toBeGreaterThanOrEqual(ZONE_BADGE_PLACE_MARGIN_PX);
    expect(y).toBeLessThanOrEqual(600 - ZONE_BADGE_PLACE_MARGIN_PX);
  });

  test("places a badge where relief draws it inside the screen, not where flat ground would", () => {
    // The zone shows across the screen's lower half on flat ground; relief lifts it 250 px.
    const lower = polygonOn(view, [boxOn(100, 300, 700, 2600)]);
    const surface = lifted(view, 250);
    const badges = placeZoneBadges([zone("a", lower)], noBadges, { ...view.viewport, surface });
    const [x, y] = surface.project(badgeOf(badges, "a").lngLat);

    // Where relief draws the zone: from 50 px down to the bottom of the screen, between 100 and 700.
    expect(x).toBeGreaterThan(100);
    expect(x).toBeLessThan(700);
    expect(y).toBeGreaterThan(50);
    expect(y).toBeLessThanOrEqual(600 - ZONE_BADGE_PLACE_MARGIN_PX);
    expect(Math.abs(y - (50 + 600 - ZONE_BADGE_PLACE_MARGIN_PX) / 2)).toBeLessThan(16);
  });

  test("places a badge where its zone shows rather than where relief in front hides it, and moves a kept one relief now hides", () => {
    const whole = polygonOn(view, [boxOn(-2000, -2000, 2800, 2600)]);
    // A ridge in front hides the top half of the screen.
    const surface = lifted(view, 0, { bottom: 300, left: 0, right: 800, top: 0 });
    const badges = placeZoneBadges([zone("a", whole)], noBadges, { ...view.viewport, surface });
    const [, y] = surface.project(badgeOf(badges, "a").lngLat);
    expect(y).toBeGreaterThan(300);

    const hiddenThere = new Map<string, ZoneBadge>([
      ["a", { lngLat: view.unproject([400, 150]), properties: { id: "a" } }],
    ]);
    const moved = placeZoneBadges([zone("a", whole)], hiddenThere, { ...view.viewport, surface });
    expect(surface.project(badgeOf(moved, "a").lngLat)[1]).toBeGreaterThan(300);
  });

  test("places a badge where its zone shows through a gap relief leaves, away from the search's point", () => {
    const whole = polygonOn(view, [boxOn(-2000, -2000, 2800, 2600)]);
    // A ridge hides the screen but for a gap off to its right, which no scanline's widest stretch
    // reaches: the zone is seen through it alone.
    const ridge: ZoneBadgeSurface = {
      project: (lngLat) => view.project(lngLat),
      unproject: ([x, y]) =>
        x >= 600 && x <= 700 && y >= 60 && y <= 140 ? view.unproject([x, y]) : [0, 0],
    };
    const badges = placeZoneBadges([zone("a", whole)], noBadges, {
      ...view.viewport,
      surface: ridge,
    });
    const [x, y] = ridge.project(badgeOf(badges, "a").lngLat);

    expect(x).toBeGreaterThanOrEqual(600);
    expect(x).toBeLessThanOrEqual(700);
    expect(y).toBeGreaterThanOrEqual(60);
    expect(y).toBeLessThanOrEqual(140);
  });

  test("answers null for a viewport it cannot read, so the badges drawn stand", () => {
    expect(
      placeZoneBadges([], noBadges, {
        corners: [
          [7, 46],
          [7, 46],
          [7, 46],
          [7, 46],
        ],
        height: 600,
        width: 800,
      }),
    ).toBeNull();
    expect(placeZoneBadges([], noBadges, { ...view.viewport, width: 0 })).toBeNull();
  });
});

describe("placeZoneBadgesStepwise", () => {
  const view = camera({ center: [7.008, 46.003], zoom: 13.3 });
  const zones = [
    zone("a", polygonOn(view, [boxOn(50, 50, 250, 250)])),
    zone("b", polygonOn(view, [boxOn(300, 50, 500, 250)])),
    zone("c", polygonOn(view, [boxOn(550, 50, 750, 250)])),
  ];

  test("places one zone a step, and answers the whole placement as it ends", () => {
    const steps = placeZoneBadgesStepwise(zones, noBadges, view.viewport);
    const sizes: number[] = [];
    let step = steps.next();
    while (!step.done) {
      sizes.push(step.value.size);
      step = steps.next();
    }

    expect(sizes).toEqual([1, 2]);
    expect(step.value?.size).toBe(3);
    expect(step.value).toEqual(placeZoneBadges(zones, noBadges, view.viewport));
  });

  test("takes no step for zones whose badges stand: the first call answers the whole placement", () => {
    const placed = placeZoneBadges(zones, noBadges, view.viewport) ?? noBadges;
    const step = placeZoneBadgesStepwise(zones, placed, view.viewport).next();

    expect(step.done).toBe(true);
    expect(step.value?.get("b")?.lngLat).toBe(placed.get("b")?.lngLat);
  });

  test("takes a step for each polygon of a zone it tries, where the one covering most of the screen shows nothing", () => {
    // A ring whose hole fills the screen covers it all and shows none of itself; the zone's other
    // piece is a small square on screen.
    const ring = polygonOn(view, [boxOn(-4000, -4000, 4800, 4600), boxOn(-100, -100, 900, 700)]);
    const square = polygonOn(view, [boxOn(100, 100, 200, 200)]);
    const steps = placeZoneBadgesStepwise(
      [zone("a", ring), zone("a", square)],
      noBadges,
      view.viewport,
    );

    const first = steps.next();
    expect(first.done).toBe(false);
    expect(first.value?.has("a")).toBe(false);

    const second = steps.next();
    expect(second.done).toBe(true);
    expect(
      polygonContains(
        screenPolygon(view, square),
        view.project(badgeOf(second.value ?? null, "a").lngLat),
      ),
    ).toBe(true);
  });

  test("lets a badge stand where it was while its zone waits for its step, and places zones with none first", () => {
    // Zone c had a badge, off its zone now: it waits behind a and b, which had none.
    const gone = new Map<string, ZoneBadge>([
      ["c", { lngLat: view.unproject([100, 500]), properties: { id: "c" } }],
    ]);
    const steps = placeZoneBadgesStepwise(zones, gone, view.viewport);
    const first = steps.next();

    expect(first.done).toBe(false);
    expect([...(first.value ?? new Map()).keys()].sort()).toEqual(["a", "c"]);
    expect(first.value?.get("c")?.lngLat).toBe(gone.get("c")?.lngLat);
  });
});

describe("placeZoneBadgesStepwise over relief: the renderer's projection paid for", () => {
  const wide = camera({ center: [6.5, 45.5], height: 1080, width: 1920, zoom: 13 });

  /** Calls made of a surface, counted. */
  interface Calls {
    project: number;
    unproject: number;
  }

  /**
   * counting answers flat ground through a surface that counts its calls. With `hide`, every
   * pixel shows a place far from everything in the scene, as relief in front would.
   */
  const counting = (calls: Calls, hide = false): ZoneBadgeSurface => ({
    project: (lngLat) => {
      calls.project += 1;

      return wide.project(lngLat);
    },
    unproject: (point) => {
      calls.unproject += 1;

      return hide ? [100, 0] : wide.unproject(point);
    },
  });

  /**
   * The work each step of a placement asks of its surface, in visits, and the pixels each step
   * reads through it.
   */
  const stepsOf = (
    features: readonly ZoneFeature[],
    previous: ReadonlyMap<string, ZoneBadge>,
    hide = false,
  ) => {
    const calls: Calls = { project: 0, unproject: 0 };
    const steps = placeZoneBadgesStepwise(features, previous, {
      ...wide.viewport,
      surface: counting(calls, hide),
    });
    const reads: number[] = [];
    const spent: number[] = [];
    for (;;) {
      const before =
        calls.project * ZONE_BADGE_PROJECT_VISITS + calls.unproject * ZONE_BADGE_UNPROJECT_VISITS;
      const readBefore = calls.unproject;
      const step = steps.next();
      spent.push(
        calls.project * ZONE_BADGE_PROJECT_VISITS +
          calls.unproject * ZONE_BADGE_UNPROJECT_VISITS -
          before,
      );
      reads.push(calls.unproject - readBefore);
      if (step.done === true) {
        return { badges: step.value, reads, spent };
      }
    }
  };

  /**
   * serpentine writes the zone a review measured: 256 teeth across three screens each way, the
   * most crossings a line of the server's bound admits, 1,027 positions.
   */
  const serpentine = (): ZoneFeature => {
    const [x0, x1, y0, y1] = [-1900, 3820, -1060, 2140];
    const pitch = (x1 - x0) / 256;
    const ring: [number, number][] = [];
    for (let tooth = 0; tooth < 256; tooth += 1) {
      const x = x0 + tooth * pitch;
      ring.push([x, y1], [x, y0], [x + pitch / 2, y0], [x + pitch / 2, y1 - 1]);
    }
    ring.push([x1, y1 - 1], [x1, y1]);

    return zone("serpentine", polygonOn(wide, [ring]));
  };

  test("draws a serpentine of 1,027 positions over relief within one step's budget, and badges it inside", () => {
    for (const hide of [false, true]) {
      const { badges, spent } = stepsOf([serpentine()], noBadges, hide);

      expect(Math.max(...spent)).toBeLessThanOrEqual(ZONE_BADGE_SEARCH_VISITS);
      expect(badges?.size).toBe(1);
      const [x, y] = wide.project(badgeOf(badges ?? null, "serpentine").lngLat);
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(1920);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(1080);
    }
  });

  test("finds the points of a zone of 10,000 positions relief hides a step's budget at a time, and badges it on the zone", () => {
    // A coastline: a wavy disc of 10,000 positions, which a line crosses a handful of times.
    const outline: [number, number][] = [];
    for (let index = 0; index < 10_000; index += 1) {
      const turn = (index / 10_000) * 2 * Math.PI;
      const radius = 400 + 30 * Math.sin(17 * turn);
      outline.push([960 + radius * Math.cos(turn), 540 + radius * Math.sin(turn)]);
    }
    const { badges, reads } = stepsOf([zone("coast", polygonOn(wide, [outline]))], noBadges, true);

    // Each point read back through the renderer was found by a walk of the zone's edges at least
    // (a square of the search, a scanline, a point of the grid tested), all out of the step's budget.
    for (const count of reads) {
      expect(count * (outline.length + ZONE_BADGE_UNPROJECT_VISITS)).toBeLessThanOrEqual(
        ZONE_BADGE_SEARCH_VISITS,
      );
    }
    expect(polygonContains([outline], wide.project(badgeOf(badges ?? null, "coast").lngLat))).toBe(
      true,
    );
  });

  test("reads the badges that stand over relief a step's budget at a time", () => {
    const crowd: ZoneFeature[] = [];
    for (let index = 0; index < 2_000; index += 1) {
      const left = 30 + (index % 60) * 31;
      const top = 30 + Math.floor(index / 60) * 31;
      crowd.push(
        zone(
          `z${String(index).padStart(4, "0")}`,
          polygonOn(wide, [boxOn(left, top, left + 20, top + 20)]),
        ),
      );
    }
    const placed = placeZoneBadges(crowd, noBadges, wide.viewport) ?? noBadges;
    const { badges, spent } = stepsOf(crowd, placed);

    expect(Math.max(...spent)).toBeLessThanOrEqual(ZONE_BADGE_SEARCH_VISITS);
    expect(badges?.size).toBe(2_000);
  });
});

describe("sameZoneBadges", () => {
  const badge = (lng: number, name: string): ZoneBadge => ({
    lngLat: [lng, 46],
    properties: { id: "a", name },
  });

  test("holds two placements equal when each zone stands at the same place with the same properties", () => {
    expect(
      sameZoneBadges(new Map([["a", badge(7, "Zone")]]), new Map([["a", badge(7, "Zone")]])),
    ).toBe(true);
  });

  test("tells a moved badge, a renamed zone, a zone more and a zone less apart", () => {
    const one = new Map([["a", badge(7, "Zone")]]);

    expect(sameZoneBadges(one, new Map([["a", badge(7.1, "Zone")]]))).toBe(false);
    expect(sameZoneBadges(one, new Map([["a", badge(7, "Renamed")]]))).toBe(false);
    expect(sameZoneBadges(one, new Map())).toBe(false);
    expect(
      sameZoneBadges(
        one,
        new Map([
          ["a", badge(7, "Zone")],
          ["b", badge(8, "Other")],
        ]),
      ),
    ).toBe(false);
  });
});

describe("zoneBadgeCollection", () => {
  test("writes one point per zone, in the order of the zones' ids", () => {
    const collection = zoneBadgeCollection(
      new Map([
        ["b", { lngLat: [8, 47], properties: { id: "b" } }],
        ["a", { lngLat: [7, 46], properties: { id: "a", level: "danger" } }],
      ]),
    );

    expect(collection).toEqual({
      features: [
        {
          geometry: { coordinates: [7, 46], type: "Point" },
          properties: { id: "a", level: "danger" },
          type: "Feature",
        },
        {
          geometry: { coordinates: [8, 47], type: "Point" },
          properties: { id: "b" },
          type: "Feature",
        },
      ],
      type: "FeatureCollection",
    });
  });
});
