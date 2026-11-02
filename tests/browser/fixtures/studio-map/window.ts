import type { OverlayFeature } from "@mountaya/elements/editor";

/**
 * The serializable command surface the studio-map harness exposes on window. Every
 * method runs a behaviour in the page against the real MapLibreClient and returns a
 * structured-clonable result the Playwright spec reads through page.evaluate: no
 * renderer object crosses the boundary, only plain data. This module is the single
 * contract shared by the in-page harness (which implements it) and the spec (which
 * reads it).
 */

/**
 * ErrorReport is one renderer error the harness recorded. `isTileFetch` marks the
 * AJAX failures the deliberately-unreachable fixture tile URLs raise (the offline
 * scene never serves real tiles) so a paint-expression assertion can ignore them
 * and fail only on a style/expression error the renderer actually rejected.
 */
export interface ErrorReport {
  isTileFetch: boolean;
  message: string;
}

/**
 * PaintSampleReport is a single sampled canvas pixel: its RGBA tuple and whether
 * it is non-blank (a set colour channel with non-zero alpha). It is the proof a
 * real GL frame rasterized, the assertion FakeMap cannot make.
 */
export interface PaintSampleReport {
  painted: boolean;
  pixel: [number, number, number, number];
}

/**
 * TerrainSwitchReport is the readout after a setBaseTerrain style reload: whether
 * an inline fixture re-added onto the new style still paints, whether the relief
 * was baked into the reloaded style, the sampled pixel, and any errors recorded.
 */
export interface TerrainSwitchReport {
  errors: ErrorReport[];
  painted: boolean;
  pixel: [number, number, number, number];
  terrainBaked: boolean;
}

/**
 * LayerSpecReport is the readout after loading the real itinerary + overlay layer
 * specs and forcing the emphasis line-width rewrite: whether the renderer accepted
 * each expression-bearing layer (present in the live style), the rewritten
 * line-width expression (the ["zoom"] curve kept top-level), and any errors.
 */
export interface LayerSpecReport {
  errors: ErrorReport[];
  itineraryLinePresent: boolean;
  lineWidthExpression: unknown;
  overlayFillPresent: boolean;
}

/**
 * The base `line-width` a manifest can carry, by the shape `scaleLineWidth` branches on.
 *
 * Named rather than handed over as an expression, because the harness is what has to build the
 * manifest and a spec passing a raw expression across the page boundary would be a spec writing
 * the fixture for a transform it then asserts about. `case` stands for the branch the rewrite
 * does NOT recognise: the one it must return untouched rather than risk wrapping.
 */
export type LineWidthBaseKind =
  | "case"
  | "interpolate"
  | "interpolateHcl"
  | "interpolateLab"
  | "number"
  | "step";

/**
 * EmphasisRewriteReport is what MapLibre itself did with one rewritten line-width.
 *
 * `rewritten` is read back off the live layer rather than returned by the transform, and that
 * is the whole reading. `setPaintProperty` VALIDATES: an expression MapLibre refuses leaves the
 * property on its previous value and raises on the error stream, so a `rewritten` that still
 * equals `base` is the renderer saying no, and it says it the same way for a rewrite that
 * buried `["zoom"]` below the top level as for one that was never applied.
 *
 * That is why this needs a browser. The transform's own output is an array, and an array that
 * is the wrong shape is still an array; only the renderer knows which shapes are legal in which
 * positions.
 */
export interface EmphasisRewriteReport {
  /** The manifest's own line-width, echoed so the spec can compare the two ends. */
  base: unknown;
  errors: ErrorReport[];
  /** Whether the line layer reached the live style at all. */
  linePresent: boolean;
  rewritten: unknown;
}

/**
 * QueryScopingReport is the readout from the overlay query-layer scoping behaviour:
 * the feature count a scoped query returned, the count an unscoped (cleared) query
 * returned (which must be zero), the scoped features themselves, and the count an
 * independent unscoped POI query returned.
 */
export interface QueryScopingReport {
  poiCount: number;
  scopedFeatureCount: number;
  scopedFeatures: OverlayFeature[];
  unscopedFeatureCount: number;
}

/**
 * ZoneWindowFixture is one zone the time-bound behaviour seeds, expressed in OFFSETS from the
 * reference rather than in absolute epochs.
 *
 * Offsets because the spec decides the boundary table and the page decides the reference: an
 * absolute epoch chosen in the spec and a reference read in the page are two clocks, and the
 * `now == start` case is exactly the one where a millisecond between them changes the answer.
 * `undefined` on either side is the UNBOUNDED zone: the property is omitted from the feature
 * entirely, so `["get", …]` yields null and the builder's coalesce is what has to save it.
 */
export interface ZoneWindowFixture {
  endOffsetSeconds?: number;
  id: string;
  level: string;
  startOffsetSeconds?: number;
}

/**
 * ZoneTimeReport is what MapLibre itself decided about the zone time expressions.
 *
 * `activeIds` and `inactiveIds` are read back from `queryRenderedFeatures` against two layers
 * whose only difference is the filter, so each list is the renderer's own evaluation of
 * `zoneActiveExpression` and of its negation rather than a restatement of them. That is the
 * whole point of this readout: the unit test's oracle is a hand-written interpreter over the
 * node kinds the builders emit, and a node MapLibre rejects (or evaluates differently) is
 * invisible to an interpreter that agrees with itself.
 *
 * `stripePainted` is the second half. A `fill-pattern` whose id does not resolve renders
 * NOTHING and raises no error, so the concatenated `zone-stripe-<level>` id is provable only by
 * a pixel.
 */
export interface ZoneTimeReport {
  activeIds: string[];
  errors: ErrorReport[];
  inactiveIds: string[];
  /** The image ids the harness registered, so the spec can pin the id grammar itself. */
  registeredStripeIds: string[];
  stripePainted: boolean;
  stripePixel: [number, number, number, number];
}

/**
 * The sprites the editor names as CONSTANTS rather than composing per feature.
 *
 * Both are ids a layer's layout carries verbatim, and both are answered by the shipped
 * `styleimagemissing` resolver rather than by a prewarm: the zone clock badge on an
 * out-of-window zone, the chevron the direction indicator repeats along a line. A constant on
 * one side and a matcher on the other is the same two-strings problem the composed ids have,
 * with nothing per-feature to make it visible.
 */
export type FixedSpriteName = "directionArrow" | "zoneClock";

/**
 * FixedSpriteReport is whether the resolver answered one fixed id, and whether it drew.
 *
 * `hasImage` alone is not enough: `addImage` accepts a bitmap with nothing in it, so a
 * rasterization that produced an empty buffer registers under the right id, reports present,
 * and paints nothing. The pixel is what separates the two.
 */
export interface FixedSpriteReport {
  hasImage: boolean;
  imageId: string;
  painted: boolean;
  pixel: [number, number, number, number];
}

/**
 * FramingOptions is what one `fitBounds` call states, or null for a call that states nothing.
 *
 * Plain data, because it crosses `page.evaluate`. A member left out here is left out of the
 * call, which is the case under test.
 */
export type FramingOptions = { duration?: number; maxZoom?: number; padding?: number } | null;

/**
 * FramingReport is what framing one box did to a real camera.
 *
 * `thrown` holds, per call and in order, the message the call threw, or null where it returned.
 * `center` and `zoom` are the camera once the last call came to rest. A member the facade hands
 * MapLibre as `undefined` replaces the renderer's own default, and the camera MapLibre then
 * computes is not a number: the call throws, or a later render frame does, which the spec reads
 * off the page's own error event.
 */
export interface FramingReport {
  center: [number, number];
  thrown: Array<string | null>;
  zoom: number;
}

/**
 * TileBustReport is the SEQUENCE of tile-URL templates an itinerary source took, and when.
 *
 * A sequence rather than a before and an after, because "exactly once" is the whole claim and
 * two readings cannot carry it. `refreshItineraryTilesWhenSettled` races two settle signals
 * against each other (MapLibre's `idle`, and a double-`requestAnimationFrame` fallback for the
 * map that is already settled and will never fire `idle` again), and the guard between them is
 * what stops the source being rewritten twice. In a unit test with a fake map the order is
 * decided by hand and the race does not exist; here both signals are real and whichever arrives
 * first is whichever arrives first.
 *
 * Recorded per frame over a bounded window, so a second bust arriving after the first has
 * somewhere to show up. A report with one transition is the pass; two is the guard failing, and
 * none is the bust that never landed.
 */
export interface TileBustReport {
  /** Every distinct tile-URL template the source held, in the order it held them. */
  templates: string[];
}

/**
 * StudioMapHarness is the window contract the in-page harness implements. The
 * specs await init() once, then drive one behaviour per assertion.
 */
export interface StudioMapHarness {
  errorsSoFar(): ErrorReport[];
  /** Rewrites one manifest line-width through the emphasis override. */
  proveEmphasisRewrite(kind: LineWidthBaseKind): Promise<EmphasisRewriteReport>;
  /** Drives the styleimagemissing resolver for one sprite the editor names as a constant. */
  proveFixedSprite(which: FixedSpriteName): Promise<FixedSpriteReport>;
  /** Frames one box through the facade, once per entry, and reads where the camera rests. */
  proveFraming(calls: FramingOptions[]): Promise<FramingReport>;
  /** Busts the itinerary tiles on a settled frame and records every URL the source took. */
  proveSettledTileBust(bustToken: string | null): Promise<TileBustReport>;
  generateWaypointSprite(
    icon: string,
    hex: string,
  ): Promise<PaintSampleReport & { imageId: string; hasImage: boolean }>;
  init(): Promise<void>;
  loadRealLayerSpecs(): Promise<LayerSpecReport>;
  proveZoneTimeStyling(zones: ZoneWindowFixture[]): Promise<ZoneTimeReport>;
  queryScoping(): Promise<QueryScopingReport>;
  renderInlineGeoJson(): Promise<PaintSampleReport & { errors: ErrorReport[] }>;
  switchTerrain(): Promise<TerrainSwitchReport>;
}

declare global {
  interface Window {
    studioMapHarness: StudioMapHarness;
  }
}
