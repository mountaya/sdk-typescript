import {
  boundsWithPixelPadding,
  effectiveZoomBounds,
  paddedMaxBounds,
} from "@mountaya/elements/geo";
import type {
  BoundingBox,
  FitBoundsPadding,
  MapConstraints,
  MapViewport,
} from "@mountaya/elements/map-client";
import { DEGREES_PER_TURN } from "@mountaya/elements/units";

/**
 * EmbedZoomRange is the zoom range an embed locks its camera to: the floor and the ceiling of the
 * organization's `safety_rules`, as a host hands them over.
 *
 * Both ends or neither. The range clamps only when both ends are stated, because
 * `effectiveZoomBounds` reads them as a pair: the ceiling is buffered for pitch and terrain and
 * kept a step above the floor. A range missing either end applies no zoom clamp at all, which is
 * how a surface with no organization behind it states that there is none: `{}`. The contract
 * states both for every organization, so an embed the platform resolves always clamps.
 */
export interface EmbedZoomRange {
  /** The deepest zoom a reader may reach, before the pitch and terrain buffer. */
  zoomMax?: number | undefined;
  /** The widest zoom a reader may reach, raised to the floor every embed keeps. */
  zoomMin?: number | undefined;
}

/** EmbedCanvasSize is the size of the map's canvas, in CSS pixels. */
export interface EmbedCanvasSize {
  /** The canvas's height, in CSS pixels. */
  readonly height: number;
  /** The canvas's width, in CSS pixels. */
  readonly width: number;
}

/**
 * measuredCanvas answers a canvas size that measures something, and null for one that does not:
 * no size at all, or a size with no area, which is a canvas nothing has laid out yet. A width or
 * a height that is not a number measures nothing either.
 *
 * The one statement of what an unmeasured canvas is, read by {@link embedConstraintsFor} and by
 * `EmbedFramingEngine`, which widens the lock of a canvas that outgrew it.
 */
export const measuredCanvas = (canvasSize: EmbedCanvasSize | null): EmbedCanvasSize | null =>
  canvasSize !== null && canvasSize.width > 0 && canvasSize.height > 0 ? canvasSize : null;

/**
 * EmbedConstraintsInput is what an embed's camera constraints are decided from, for one framing
 * of its itinerary or its collection.
 */
export interface EmbedConstraintsInput {
  /**
   * The extent of the itinerary or the collection framed, `[west, south, east, north]`, or null
   * while there is none to lock to.
   */
  readonly bounds: BoundingBox | null;
  /**
   * The map canvas's size, or null while it is unmeasured. With a canvas of some area, the pan
   * lock is grown from the view a camera shows on it: the framing's, or `view`'s when no fit
   * frames the itinerary. Without one it is grown from the itinerary, and the fit's padding when
   * a fit frames it.
   */
  readonly canvasSize: EmbedCanvasSize | null;
  /**
   * The camera the framing fit lands on (`MapClient.cameraForBounds` over the same bounds, padding
   * and zoom ceiling), or null when the embed does not frame: a publisher's own `#view` anchors
   * the camera, the itinerary has no extent, or the renderer resolved no camera for it.
   */
  readonly framing: MapViewport | null;
  /** The padding the fit frames the itinerary with, in CSS pixels. */
  readonly padding: FitBoundsPadding;
  /**
   * The camera the map shows when no fit will move it, as `MapClient.getViewport` answers it: a
   * publisher's own `#view`, or wherever a reader left the camera when the content switched under
   * one. Null when a fit frames the itinerary. Read only while `framing` is null, and it never
   * moves the zoom range.
   *
   * @default null
   */
  readonly view?: MapViewport | null | undefined;
  /** The organization's zoom range. */
  readonly zoomRange: EmbedZoomRange;
}

/**
 * embedConstraintsFor decides the camera constraints an embed applies for one framing of its
 * itinerary, as `MapClient.setConstraints` takes them. A member is present only when it is
 * decided, so a caller applying the answer never clears a constraint it did not mean to.
 *
 * - **The zoom range** is the organization's, through `effectiveZoomBounds`, and only when both
 *   ends are stated (see {@link EmbedZoomRange}). With a framing camera the floor is lowered to
 *   the zoom the fit lands on when that is wider, so a short viewport (a 480-pixel preview with a
 *   docked profile) can frame the whole route rather than being clamped above it. A roomy embed
 *   keeps the organization's floor, and the ceiling never moves.
 * - **The pan lock** is present whenever the itinerary has an extent, grown generously by
 *   `paddedMaxBounds` so a reader can pan around the framing and zoom out from it. MapLibre keeps
 *   the canvas-sized view around the camera's centre inside the lock and zooms in while the lock is
 *   narrower than that view, so a lock that must never clamp the view an embed opens on is grown
 *   from the ground that view shows: the camera's centre grown by half the canvas to each side, at
 *   the camera's zoom. It holds the camera's centre only, so pitch and bearing stay free.
 *
 *   What it is grown from, by what frames the itinerary:
 *
 *   - **A fit.** The view the framing camera shows. The route grown by the fit's padding covers
 *     that view only along the axis that set the fit's zoom, so it is the fallback while the
 *     canvas is unmeasured (or has no area yet).
 *   - **A publisher's own view.** The smallest box holding the itinerary and the view `view`
 *     shows, so the lock never zooms that view in and a reader can still pan to the whole route.
 *     The bare route is the fallback while the canvas is unmeasured, or with no `view`.
 *
 * @example
 * ```ts
 * declare const client: MapClient;
 *
 * const constraints = embedConstraintsFor({
 *   bounds: [6.8, 45.8, 7.1, 46],
 *   canvasSize: { height: 480, width: 800 },
 *   framing: client.cameraForBounds([6.8, 45.8, 7.1, 46], 40, ITINERARY_FIT_MAX_ZOOM),
 *   padding: 40,
 *   zoomRange: { zoomMax: 14, zoomMin: 9 },
 * });
 * client.setConstraints(constraints);
 * ```
 */
export const embedConstraintsFor = (input: EmbedConstraintsInput): MapConstraints => {
  const { bounds, canvasSize, framing, padding, zoomRange } = input;
  const constraints: MapConstraints = {};

  if (zoomRange.zoomMin !== undefined && zoomRange.zoomMax !== undefined) {
    const { maxZoom, minZoom } = effectiveZoomBounds({
      zoomMax: zoomRange.zoomMax,
      zoomMin: zoomRange.zoomMin,
    });
    constraints.maxZoom = maxZoom;
    constraints.minZoom = framing === null ? minZoom : Math.min(minZoom, framing.zoom);
  }

  if (bounds !== null) {
    constraints.maxBounds = paddedMaxBounds(
      framedExtent(bounds, framing, input.view ?? null, canvasSize, padding),
    );
  }

  return constraints;
};

/**
 * framedExtent is the ground a pan lock is grown from. Under a fit: the view the framing shows
 * once the canvas is measured, and the route grown by the fit's padding at the framing zoom before
 * then. Under no fit: the route and the view the map shows together once the canvas is measured,
 * and the route itself before then. See {@link embedConstraintsFor}.
 */
const framedExtent = (
  bounds: BoundingBox,
  framing: MapViewport | null,
  view: MapViewport | null,
  canvasSize: EmbedCanvasSize | null,
  padding: FitBoundsPadding,
): BoundingBox => {
  const measured = measuredCanvas(canvasSize);

  if (framing === null) {
    return view === null || measured === null ? bounds : enclosing(bounds, shownBy(view, measured));
  }

  return measured === null
    ? boundsWithPixelPadding(bounds, padding, framing.zoom, framing.center[1])
    : shownBy(framing, measured);
};

/**
 * shownBy is the ground a camera shows on a canvas: its centre grown by half the canvas's width
 * to each side and half its height up and down, at its zoom.
 */
const shownBy = (camera: MapViewport, canvasSize: EmbedCanvasSize): BoundingBox => {
  const [longitude, latitude] = camera.center;
  const halfWidth = canvasSize.width / 2;
  const halfHeight = canvasSize.height / 2;

  return boundsWithPixelPadding(
    [longitude, latitude, longitude, latitude],
    { bottom: halfHeight, left: halfWidth, right: halfWidth, top: halfHeight },
    camera.zoom,
    latitude,
  );
};

/**
 * enclosing is the smallest box holding an itinerary's extent and the ground a view shows.
 *
 * The view is first moved by whole turns to sit beside the route: `boundsOf` writes a route across
 * the antimeridian with its east edge past 180, while a renderer states the same camera's
 * longitude within a turn of zero, and the two a turn apart would enclose the whole world. A view
 * that is not a box of finite numbers (a camera with no centre or zoom yet) encloses nothing, and
 * the route's extent is returned as it came.
 */
const enclosing = (bounds: BoundingBox, shown: BoundingBox): BoundingBox => {
  if (!shown.every(Number.isFinite)) {
    return bounds;
  }

  const [west, south, east, north] = bounds;
  const turns =
    Math.round((west + east - shown[0] - shown[2]) / 2 / DEGREES_PER_TURN) * DEGREES_PER_TURN;

  return [
    Math.min(west, shown[0] + turns),
    Math.min(south, shown[1]),
    Math.max(east, shown[2] + turns),
    Math.max(north, shown[3]),
  ];
};
