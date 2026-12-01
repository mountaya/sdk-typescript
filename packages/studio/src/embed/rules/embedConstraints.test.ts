import { describe, expect, test } from "vite-plus/test";

import {
  boundsWithPixelPadding,
  effectiveZoomBounds,
  paddedMaxBounds,
} from "@mountaya/elements/geo";
import type { BoundingBox, FitBoundsPadding } from "@mountaya/elements/map-client";
import { embedFitPadding } from "@mountaya/elements/profile";

import {
  type EmbedConstraintsInput,
  embedConstraintsFor,
  measuredCanvas,
} from "./embedConstraints.js";

/**
 * The camera constraints an embed applies for one framing. Each case below has a twin in
 * `useEmbedConstraints.test.tsx` in `@mountaya/studio-react`, which drives the same decision
 * through a map client double: the rule and the binding answer every case the same way.
 */

/** The organization's zoom range every case locks to unless it says otherwise. */
const orgZoomRange = { zoomMax: 14, zoomMin: 9 };

/** The route's extent: a line from [6, 45] to [7, 46]. */
const ROUTE: BoundingBox = [6, 45, 7, 46];

/** The padding a fit with every profile section docked frames the route with. */
const fitPadding: FitBoundsPadding = embedFitPadding({
  showAnalysis: true,
  showCharacteristics: true,
  showElevation: true,
});

/** input builds one framing's input: the route, framed by no camera, on no measured canvas. */
const input = (overrides: Partial<EmbedConstraintsInput> = {}): EmbedConstraintsInput => ({
  bounds: ROUTE,
  canvasSize: null,
  framing: null,
  padding: fitPadding,
  zoomRange: orgZoomRange,
  ...overrides,
});

describe("a measured canvas", () => {
  test("is a size with a width and a height above zero", () => {
    const canvasSize = { height: 480, width: 800 };

    expect(measuredCanvas(canvasSize)).toBe(canvasSize);
  });

  test("is not a missing size, one with no area, or one that is not a number", () => {
    expect(measuredCanvas(null)).toBeNull();
    expect(measuredCanvas({ height: 0, width: 800 })).toBeNull();
    expect(measuredCanvas({ height: 480, width: 0 })).toBeNull();
    expect(measuredCanvas({ height: -1, width: 800 })).toBeNull();
    expect(measuredCanvas({ height: Number.NaN, width: 800 })).toBeNull();
  });
});

describe("the zoom range", () => {
  test("is the organization's effective range", () => {
    expect(embedConstraintsFor(input())).toMatchObject(effectiveZoomBounds(orgZoomRange));
  });

  test("is left alone when the organization states neither end", () => {
    expect(embedConstraintsFor(input({ bounds: null, zoomRange: {} }))).toEqual({});
  });

  test("is left alone when only one end is stated, since the two are read as a pair", () => {
    const constraints = embedConstraintsFor(input({ zoomRange: { zoomMin: 9 } }));

    expect(constraints.minZoom).toBeUndefined();
    expect(constraints.maxZoom).toBeUndefined();
  });

  test("lowers the floor to the framing's zoom so a short viewport is never clamped above it", () => {
    // In a short viewport the route fits at a zoom BELOW the organization's floor; the floor is
    // lowered to it so the fit can zoom out far enough to frame the whole route.
    const constraints = embedConstraintsFor(input({ framing: { center: [6.5, 45.5], zoom: 5 } }));

    expect(constraints.minZoom).toBe(5);
    expect(constraints.maxZoom).toBe(effectiveZoomBounds(orgZoomRange).maxZoom);
  });

  test("keeps the organization's floor when the framing's zoom is already above it", () => {
    const constraints = embedConstraintsFor(input({ framing: { center: [6.5, 45.5], zoom: 12 } }));

    expect(constraints).toMatchObject(effectiveZoomBounds(orgZoomRange));
  });

  test("keeps the organization's floor under a publisher's own view, which runs no fit", () => {
    // No framing camera, so there is no short-viewport fit to protect.
    expect(embedConstraintsFor(input({ framing: null }))).toMatchObject(
      effectiveZoomBounds(orgZoomRange),
    );
  });
});

describe("the pan lock", () => {
  test("is the route grown generously when nothing frames it", () => {
    expect(embedConstraintsFor(input()).maxBounds).toEqual(paddedMaxBounds(ROUTE));
  });

  test("is absent without an extent: a base map alone, or a route with no boundable geometry", () => {
    expect(embedConstraintsFor(input({ bounds: null }))).toEqual(effectiveZoomBounds(orgZoomRange));
    expect(embedConstraintsFor(input({ bounds: null })).maxBounds).toBeUndefined();
  });

  test("is the route grown by the fit's padding at the framing zoom while the canvas is unmeasured", () => {
    const framing = { center: [6.5, 45.5] as [number, number], zoom: 8 };

    expect(embedConstraintsFor(input({ framing })).maxBounds).toEqual(
      paddedMaxBounds(boundsWithPixelPadding(ROUTE, fitPadding, 8, 45.5)),
    );
    // A canvas with no area is one nothing has laid out yet, and measures nothing.
    expect(
      embedConstraintsFor(input({ canvasSize: { height: 0, width: 0 }, framing })).maxBounds,
    ).toEqual(paddedMaxBounds(boundsWithPixelPadding(ROUTE, fitPadding, 8, 45.5)));
  });

  test("holds the whole framed view once the canvas is measured, so the framing is never zoomed past", () => {
    // MapLibre keeps the canvas-sized view around the camera's centre inside the lock, and zooms
    // in while the lock is narrower than that view. A tall, thin route framed in a wide canvas
    // fills it from top to bottom only: grown from the route and the fit's padding, the lock is
    // far narrower than the view, and MapLibre zooms the framing in past the route.
    const route: BoundingBox = [6, 45, 6.02, 46];
    const framing = { center: [6.01, 45.5] as [number, number], zoom: 8 };
    const canvasSize = { height: 500, width: 1000 };
    // The view the framing shows: its centre grown by half the canvas to each side.
    const view = boundsWithPixelPadding(
      [6.01, 45.5, 6.01, 45.5],
      { bottom: 250, left: 500, right: 500, top: 250 },
      8,
      45.5,
    );

    const lock = embedConstraintsFor(input({ bounds: route, canvasSize, framing })).maxBounds;

    expect(lock).toEqual(paddedMaxBounds(view));
    const [west, south, east, north] = lock ?? [0, 0, 0, 0];
    expect([west <= view[0], south <= view[1], east >= view[2], north >= view[3]]).toEqual([
      true,
      true,
      true,
      true,
    ]);
  });

  test("is the bare route under a publisher's own view while the canvas is unmeasured, or with no view to size", () => {
    const view = { center: [6.5, 45.5] as [number, number], zoom: 7 };

    expect(embedConstraintsFor(input({ view })).maxBounds).toEqual(paddedMaxBounds(ROUTE));
    expect(
      embedConstraintsFor(input({ canvasSize: { height: 0, width: 1000 }, view })).maxBounds,
    ).toEqual(paddedMaxBounds(ROUTE));
    expect(
      embedConstraintsFor(input({ canvasSize: { height: 500, width: 1000 } })).maxBounds,
    ).toEqual(paddedMaxBounds(ROUTE));
  });

  test("holds a publisher's own view and the route together, so the lock never zooms that view in", () => {
    // A publisher framed a thin east-west route from further out than the route's own box: the
    // canvas shows more ground than the route grown by its margin, to the north and the south,
    // and a lock narrower than the canvas makes MapLibre zoom in until the canvas fits.
    const route: BoundingBox = [6.7, 45.9, 7.1, 45.92];
    const view = { center: [6.9, 45.91] as [number, number], zoom: 10 };
    const canvasSize = { height: 480, width: 800 };
    // The ground that view shows: its centre grown by half the canvas to each side.
    const shown = boundsWithPixelPadding(
      [6.9, 45.91, 6.9, 45.91],
      { bottom: 240, left: 400, right: 400, top: 240 },
      10,
      45.91,
    );

    const lock = embedConstraintsFor(input({ bounds: route, canvasSize, view })).maxBounds;

    // The control: the view does show more than the route grown by its margin, or the case
    // proves nothing.
    const bare = paddedMaxBounds(route);
    expect(shown[1]).toBeLessThan(bare[1]);
    expect(shown[3]).toBeGreaterThan(bare[3]);

    expect(lock).toEqual(
      paddedMaxBounds([
        Math.min(route[0], shown[0]),
        Math.min(route[1], shown[1]),
        Math.max(route[2], shown[2]),
        Math.max(route[3], shown[3]),
      ]),
    );
    const [west, south, east, north] = lock ?? [0, 0, 0, 0];
    expect([west <= shown[0], south <= shown[1], east >= shown[2], north >= shown[3]]).toEqual([
      true,
      true,
      true,
      true,
    ]);
    // The route stays inside too, so a reader can still pan to all of it.
    expect([west <= route[0], south <= route[1], east >= route[2], north >= route[3]]).toEqual([
      true,
      true,
      true,
      true,
    ]);
  });

  test("holds a view away from the route and the route in one box", () => {
    const view = { center: [9, 47.5] as [number, number], zoom: 12 };
    const canvasSize = { height: 400, width: 400 };
    const shown = boundsWithPixelPadding(
      [9, 47.5, 9, 47.5],
      { bottom: 200, left: 200, right: 200, top: 200 },
      12,
      47.5,
    );

    expect(embedConstraintsFor(input({ canvasSize, view })).maxBounds).toEqual(
      paddedMaxBounds([ROUTE[0], ROUTE[1], shown[2], shown[3]]),
    );
  });

  test("reads a view written a turn away beside a route that runs past the antimeridian", () => {
    // `boundsOf` writes a route across the antimeridian with its east edge past 180, and the
    // renderer states the same camera's longitude within a turn of zero.
    const route: BoundingBox = [179.5, 45, 180.5, 46];
    const view = { center: [-179.8, 45.5] as [number, number], zoom: 8 };
    const canvasSize = { height: 400, width: 400 };
    const shown = boundsWithPixelPadding(
      [180.2, 45.5, 180.2, 45.5],
      { bottom: 200, left: 200, right: 200, top: 200 },
      8,
      45.5,
    );

    // The control: the view reaches east of the route, so a view left a turn away would show.
    expect(shown[2]).toBeGreaterThan(route[2]);

    expect(embedConstraintsFor(input({ bounds: route, canvasSize, view })).maxBounds).toEqual(
      paddedMaxBounds([
        Math.min(route[0], shown[0]),
        Math.min(route[1], shown[1]),
        Math.max(route[2], shown[2]),
        Math.max(route[3], shown[3]),
      ]),
    );
  });

  test("falls back to the bare route for a view that is not a camera", () => {
    const canvasSize = { height: 400, width: 400 };

    expect(
      embedConstraintsFor(input({ canvasSize, view: { center: [Number.NaN, 45.5], zoom: 9 } }))
        .maxBounds,
    ).toEqual(paddedMaxBounds(ROUTE));
  });

  test("reads the view only when no fit frames the route", () => {
    const framing = { center: [6.5, 45.5] as [number, number], zoom: 8 };
    const canvasSize = { height: 500, width: 1000 };

    expect(
      embedConstraintsFor(input({ canvasSize, framing, view: { center: [9, 47.5], zoom: 12 } }))
        .maxBounds,
    ).toEqual(embedConstraintsFor(input({ canvasSize, framing })).maxBounds);
  });
});
