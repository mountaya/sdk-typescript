import type { Position } from "geojson";
import type {
  AddLayerObject,
  AllPaintProperties,
  ExpressionSpecification,
  FilterSpecification,
  LineLayerSpecification,
  Map as MapLibreMap,
  RasterTileSource,
  TransitionSpecification,
  VectorTileSource,
} from "maplibre-gl";

import type { TileSchema } from "@mountaya/client";

import type { MapEventEngine } from "../../compose/engines/events.js";
import type { MountayaMap } from "../../compose/engines/mountayaMap.js";
import { ENRICHMENT_SLOT_PREFIX } from "../../compose/rules/slotNames.js";
import type { MountedSpecification, Overlay } from "../../compose/rules/types.js";
import { errorFrom } from "../../errors/rules/errors.js";
import type { IconProvider } from "../../icons/index.js";
import { waypointIconImageId } from "../../icons/rules/sprites.js";
import {
  ITINERARY_ENDPOINT_ICONS,
  ITINERARY_LINE_SOURCE_LAYER,
  ITINERARY_POINT_SOURCE_LAYER,
  isItineraryCasingLayer,
  roadAccessIconLayerId,
  roadAccessLineLayerOf,
  roadAccessStripeLayerId,
} from "../../layers/rules/itineraries.js";
import { LayerRank } from "../../layers/rules/order.js";
import { ZONE_FILL_SOURCE_LAYER } from "../../layers/rules/zones.js";
import {
  ROAD_ACCESS_STRIPE_OPACITY,
  roadAccessLayersOf,
} from "../../style/rules/roadAccessLine.js";
import { DEGREES_PER_TURN, MILLISECONDS_PER_SECOND } from "../../units/rules/conversions.js";
import type {
  ItineraryEmphasis,
  ItineraryExclusions,
  OverlayZoomRange,
} from "../rules/contract.js";
import {
  loadDirectionArrowIcon,
  loadMissingIcon,
  loadRoadAccessIcons,
  loadWaypointIcon,
  loadZoneClockIcon,
  loadZoneStripeIcons,
  schedulePrebakeMarkerIcons,
} from "../rules/icons.js";
import { bustItineraryTileCache } from "../rules/tilesReload.js";
import {
  ZONE_FILL_OPACITY,
  ZONE_INACTIVE_FILL_OPACITY,
  zoneClockVisibilityFilter,
  zoneStripeFillPattern,
} from "../rules/zoneTimeStyling.js";
import { DIRECTION_CHEVRON_OPACITY, directionChevronLayout } from "./directionArrows.js";
import { ZoneBadgeEngine } from "./zoneBadges.js";

// The opacity an unfocused itinerary geometry dims to under an emphasis; the
// focused entity stays at full opacity. The manifest sets no opacity, so 1 is
// the natural reset. The dim is intentionally pronounced (0.25) so the focused
// segment or waypoint reads as clearly distinct against the de-emphasised
// background: a subtler value (0.5) makes the contrast hard to
// follow at the zoom levels where multiple itineraries overlap on screen.
const ITINERARY_DIM_OPACITY = 0.25;
// The transition every paint write of the renderer's folds is made under: none. A fold writes a
// state (a focus, a dim, an edit's de-emphasis, a tint, a zone's base opacity) that lands at once,
// and the renderer's own default eases it over 300 ms, which the 3D relief never shows. Under the relief MapLibre draws
// the line layers into the terrain's drape and draws the drape again on the frame a style change
// lands, and on no later frame of the ease, so a line eased from full strength stays drawn at the
// strength it had while the points, drawn over the drape, finish the ease. With no transition the
// lines and the points take the new value in the same frame, on a flat map and under the relief.
const noTransition: TransitionSpecification = { delay: 0, duration: 0 };
// The paint properties the renderer's folds write, each beside the name its transition takes.
const transitionOf = {
  "circle-opacity": "circle-opacity-transition",
  "fill-opacity": "fill-opacity-transition",
  "icon-opacity": "icon-opacity-transition",
  "line-color": "line-color-transition",
  "line-opacity": "line-opacity-transition",
  "line-width": "line-width-transition",
} as const;
// The opacity the segment being edited paints at on its ghost layer, so the user sees the saved
// version alongside the editable overlay (TerraDraw or the directions SDK) which renders on top at
// full opacity. Lower would blur it into the emphasis dim, and full opacity would compete with the
// overlay. 0.75 reads as "still there, just secondary".
const ITINERARY_EDIT_OPACITY = 0.75;
// The dash pattern the segment being edited paints on its ghost layer. The pair
// is in line-widths, so [2, 2] yields a 1:1 dash that reads as "this segment is
// being modified" without obscuring the overlay above it.
const ITINERARY_EDIT_DASHARRAY = [2, 2] as const;
// The layer id suffix appended to an itinerary line layer id to name the layer the segment
// under edit is drawn on, dashed, while the edit lasts. Keyed off the line's id so the draw,
// the clear and the source's teardown resolve the same layer.
const ITINERARY_EDIT_GHOST_LAYER_SUFFIX = "__edit-ghost";
// The factor an emphasized itinerary line's width is multiplied by so the focused
// geometry reads thicker than the dimmed rest. It wraps the manifest's
// zoom-interpolated base width, so the line still scales with zoom: only the
// focused feature is scaled up. Unfocused features keep the base width (factor 1).
const HOVER_WIDTH_MULTIPLIER = 1.75;
// The line width used when the manifest layer declares none, so the emphasis
// multiplier always wraps a concrete base rather than an undefined value.
const DEFAULT_LINE_WIDTH = 1;
// Each leg of the zoom jog repaintBustedTiles uses to force MapLibre to fold
// reloaded tiles into a static render. Deliberately shorter than the published
// ZOOM_EASE_MS the facade eases an out-of-range overlay with: that one is a
// camera move the user is meant to follow, where this one is a jog out and back
// that should read as a repaint rather than as motion.
const REPAINT_JOG_MS = 200;

// The fill layer id suffix for a zone's inactive-only diagonal-stripe overlay: a
// SEPARATE layer above the base fill so the base keeps its solid fill-color for
// every zone (a fill-pattern on the base hides active zones in MapLibre). The clock
// badge an out-of-window zone also carries is no layer on the zones' tiles: it is the
// ZoneBadgeEngine's, one point per zone on a source of its own.
const ZONE_STRIPE_LAYER_SUFFIX = "__zone-stripe";
// The layer id suffix appended to an itinerary line layer id to name its synthetic
// direction-indicator layer: the static chevron symbols. The manifest emits no direction
// layer (only lines and points), so the renderer adds one per itinerary line layer, keyed off
// its id so the add, the emphasis, exclusion and edit folds, and the teardown all resolve the
// same companion id. The chevron rides the GPU symbol pipeline with no per-frame cost. The
// tile view draws no animated flow line: that one follows a segment's draft, in the edit view.
const DIRECTION_CHEVRON_LAYER_SUFFIX = "__direction-chevron";

/**
 * editGhostLayerId names the layer the segment under edit is drawn on, beside the itinerary
 * line layer it stands in for.
 *
 * @param lineLayerId The id of the itinerary line layer.
 */
const editGhostLayerId = (lineLayerId: string): string =>
  `${lineLayerId}${ITINERARY_EDIT_GHOST_LAYER_SUFFIX}`;

/**
 * isZoneSourceLayer reports whether a manifest tile layer draws the zone geometry
 * source-layer (`fills`). The single predicate the zone time-styling walk, the
 * edited-zone exclusion and the zone query read, so what counts as a zone layer is
 * decided in one place. A zone is a single polygon, so every layer on that
 * source-layer (the area, and an outline when a manifest styles one) is a zone
 * layer, and a layer on any other source-layer is skipped rather than styled.
 */
const isZoneSourceLayer = (sourceLayer: string): boolean => sourceLayer === ZONE_FILL_SOURCE_LAYER;

/**
 * hasZoneLayer reports whether a tile source carries any zone geometry layer, used
 * to decide whether a freshly-added manifest needs the current zone time reference
 * re-asserted and its stripe overlay attached.
 */
const hasZoneLayer = (source: TileSchema.TileSource): boolean =>
  source.layers.some((layer) => isZoneSourceLayer(layer.source_layer));

/**
 * itineraryOpacityProperty maps an itinerary tile layer's kind to the paint
 * property that controls its opacity: line-opacity for lines, icon-opacity for
 * symbols, circle-opacity for circles (the last for future start/end markers).
 * Any other kind has no opacity to drive and returns null so the caller skips
 * it.
 */
const itineraryOpacityProperty = (
  type: TileSchema.TileLayer["type"],
): "line-opacity" | "icon-opacity" | "circle-opacity" | null => {
  switch (type) {
    case "line":
      return "line-opacity";
    case "symbol":
      return "icon-opacity";
    case "circle":
      return "circle-opacity";
    default:
      return null;
  }
};

/**
 * itineraryOpacity builds the opacity value an itinerary layer paints under the
 * given emphasis. `none` is full opacity, `dimAll` dims everything, and the
 * focused variants keep the matching feature at full opacity while dimming the
 * rest via a per-feature `case` expression. `isLine` selects the property the
 * `itinerary` and `segment` variants compare: lines carry segment_id, so a
 * segment focus targets them; points carry no segment_id, so under a segment
 * focus they simply dim (the focus is the segment's line). The `segments`
 * variant is the same focus over a set, matching with `in` instead of `==`. A
 * waypoint focus is NOT the mirror of that: it dims the other points and keeps the
 * lines at full strength, because the line is what says where the focused point is
 * (see the case below). The return is a MapLibre opacity expression (number or
 * `case` array) handed straight to setPaintProperty.
 */
const itineraryOpacity = (
  emphasis: ItineraryEmphasis,
  isLine: boolean,
): number | ExpressionSpecification => {
  switch (emphasis.mode) {
    case "none":
      return 1;
    case "dimAll":
      return ITINERARY_DIM_OPACITY;
    case "itinerary":
      return ["case", ["==", ["get", "itinerary_id"], emphasis.id], 1, ITINERARY_DIM_OPACITY];
    case "segment":
      // Points carry no segment_id, so a segment focus only highlights the
      // segment's line; the points dim with the rest.
      return isLine
        ? ["case", ["==", ["get", "segment_id"], emphasis.id], 1, ITINERARY_DIM_OPACITY]
        : ITINERARY_DIM_OPACITY;
    case "segments":
      return isLine
        ? [
            "case",
            ["in", ["get", "segment_id"], ["literal", emphasis.ids]],
            1,
            ITINERARY_DIM_OPACITY,
          ]
        : ITINERARY_DIM_OPACITY;
    case "waypoint":
      // A waypoint focus dims the other POINTS and leaves the lines alone. It is not
      // the mirror image of a segment focus, because a waypoint is not the mirror
      // image of a segment: a segment IS a line, so dimming the points around it
      // leaves the thing in focus legible, while a waypoint is a dot ON a line and
      // the line is the only thing that says where the dot is. Dimming it was worst
      // exactly where the focus matters most: dragging a waypoint, where the route
      // is the drop target the magnet snaps onto and the user was aiming at a route
      // drawn at a quarter strength. The focused point still stands out, because
      // every other point still dims.
      return isLine
        ? 1
        : ["case", ["==", ["get", "waypoint_id"], emphasis.id], 1, ITINERARY_DIM_OPACITY];
  }
};

/**
 * scaleLineWidth multiplies a base line-width by a per-feature factor while
 * keeping the result a VALID MapLibre line-width. MapLibre permits a ["zoom"]
 * reference only as the direct input of a top-level "interpolate"/"step", so a
 * zoom-interpolated base must NOT be wrapped in ["*", base, factor]: that buries
 * the zoom below the top level and MapLibre rejects the whole expression. Instead
 * the factor (feature-data only, never zoom) is pushed into each stop OUTPUT,
 * leaving zoom as the interpolation input. A plain numeric base is multiplied
 * directly; an expression that is neither a number nor a recognized zoom curve is
 * returned unchanged rather than risk an invalid wrap.
 */
const scaleLineWidth = (
  base: number | ExpressionSpecification,
  factor: ExpressionSpecification,
): number | ExpressionSpecification => {
  if (typeof base === "number") {
    return ["*", base, factor];
  }

  const [op, ...rest] = base;
  if (op === "interpolate" || op === "interpolate-hcl" || op === "interpolate-lab") {
    // ["interpolate", interpolation, input, z0, out0, z1, out1, …]: scale the
    // outputs (the odd positions after interpolation + input), keep the zoom stops.
    const [interpolation, input, ...stops] = rest;
    const scaled = stops.map((value, index) => (index % 2 === 1 ? ["*", value, factor] : value));

    // Asserted, since a spread of stops is an array of any length to the type-checker, where
    // the expression type lists each curve as a tuple. The curve is the one read above with
    // its outputs scaled, so it is an expression of the same form.
    return [op, interpolation, input, ...scaled] as ExpressionSpecification;
  }

  if (op === "step") {
    // ["step", input, out0, z1, out1, z2, out2, …]: scale out0 and every later
    // output, keep the zoom stops.
    const [input, firstOutput, ...stops] = rest;
    const scaled = stops.map((value, index) => (index % 2 === 1 ? ["*", value, factor] : value));

    // Asserted for the reason the interpolation above gives.
    return [op, input, ["*", firstOutput, factor], ...scaled] as ExpressionSpecification;
  }

  // An unrecognized base could carry zoom in a position we cannot safely wrap;
  // leave it untouched rather than emit an invalid expression.
  return base;
};

/**
 * itineraryLineWidth builds the line-width an itinerary line layer paints under
 * the given emphasis. `none`/`dimAll` return the manifest base untouched, as does
 * `waypoint`: its focus is a point, so the lines keep their base width (and, unlike
 * the others, their full opacity). The line-targeting variants thicken the matching
 * feature by
 * HOVER_WIDTH_MULTIPLIER (others by 1) via the same id `case` the opacity uses,
 * pushed through scaleLineWidth so the manifest's zoom interpolation stays a
 * valid top-level expression.
 */
const itineraryLineWidth = (
  emphasis: ItineraryEmphasis,
  baseWidth: number | ExpressionSpecification,
): number | ExpressionSpecification => {
  switch (emphasis.mode) {
    case "none":
    case "dimAll":
    case "waypoint":
      return baseWidth;
    case "itinerary":
      return scaleLineWidth(baseWidth, [
        "case",
        ["==", ["get", "itinerary_id"], emphasis.id],
        HOVER_WIDTH_MULTIPLIER,
        1,
      ]);
    case "segment":
      return scaleLineWidth(baseWidth, [
        "case",
        ["==", ["get", "segment_id"], emphasis.id],
        HOVER_WIDTH_MULTIPLIER,
        1,
      ]);
    case "segments":
      return scaleLineWidth(baseWidth, [
        "case",
        ["in", ["get", "segment_id"], ["literal", emphasis.ids]],
        HOVER_WIDTH_MULTIPLIER,
        1,
      ]);
  }
};

/**
 * endpointColorIconImage wraps the manifest's own icon-image expression so the two
 * synthetic endpoint rows resolve to the given color's sprite while every other
 * feature falls through to the manifest branch unchanged. The endpoints carry the
 * SEGMENT's color and a true waypoint carries its own, so a single-segment-color
 * override has to recolor the former without touching the latter, and the icon name
 * is the only thing that separates the two in one shared symbol layer.
 *
 * The endpoint ids come from waypointIconImageId, the same builder loadWaypointIcon
 * registers the sprites under, so a referenced id can never drift from a registered
 * one. `match` needs a non-null input, so a feature with no icon coalesces to "" and
 * lands on the fallback branch.
 */
const endpointColorIconImage = (
  color: string,
  base: string | ExpressionSpecification,
): ExpressionSpecification => [
  "match",
  ["coalesce", ["get", "icon"], ""],
  ITINERARY_ENDPOINT_ICONS[0],
  waypointIconImageId(ITINERARY_ENDPOINT_ICONS[0], color),
  ITINERARY_ENDPOINT_ICONS[1],
  waypointIconImageId(ITINERARY_ENDPOINT_ICONS[1], color),
  base,
];

/**
 * hasItineraryLayer reports whether a tile source carries any itinerary
 * geometry layer (line or point), used to decide whether a freshly-added
 * manifest needs the current emphasis re-asserted.
 */
const hasItineraryLayer = (source: TileSchema.TileSource): boolean =>
  source.layers.some(
    (layer) =>
      layer.source_layer === ITINERARY_LINE_SOURCE_LAYER ||
      layer.source_layer === ITINERARY_POINT_SOURCE_LAYER,
  );

/**
 * itineraryExclusionFilter builds the filter an itinerary tile layer paints
 * under the current exclusions: it drops every feature whose `idProp`
 * (segment_id for lines, waypoint_id for points) is in the excluded `ids`,
 * combined with the layer's manifest base filter so any styling predicate the
 * manifest declared still applies. With no ids to exclude it returns the base
 * filter untouched (null when the manifest declared none), restoring the full
 * layer. The base is read fresh from the manifest layer each call, so a repeated
 * exclusion change always wraps the pristine filter rather than a previously-
 * combined one.
 */
const itineraryExclusionFilter = (
  base: FilterSpecification | undefined,
  idProp: string,
  ids: string[],
): FilterSpecification | null => {
  if (ids.length === 0) {
    return base ?? null;
  }

  const exclude: ExpressionSpecification = ["!", ["in", ["get", idProp], ["literal", ids]]];

  // The manifest base filter (a renderer-agnostic expression) and the exclusion
  // combine under a top-level `all`. The combined array is built as an expression
  // and cast to FilterSpecification at the MapLibre boundary (the same posture
  // tileLayerSpec takes when it attaches a manifest filter) because the SDK's
  // FilterSpecification union also admits a legacy form the type-checker cannot
  // narrow this fresh array out of.
  const combined: ExpressionSpecification = base
    ? ["all", base as ExpressionSpecification, exclude]
    : ["all", exclude];

  return combined as FilterSpecification;
};

/**
 * zoneExclusionFilter builds the filter a zone tile layer paints under the
 * current edit: it drops the single feature whose `id` PROPERTY equals the
 * excluded zone id (the zone tile carries the zone UUID as its `id` property, not
 * the tile feature id), combined with the layer's manifest base filter so any
 * styling predicate the manifest declared still applies. With no zone excluded it
 * returns the base filter untouched (null when the manifest declared none),
 * restoring the full layer. The base is read fresh from the manifest layer each
 * call, so a repeated edit change always wraps the pristine filter rather than a
 * previously-combined one, the same posture itineraryExclusionFilter takes, only
 * keyed on a single `["!=", ["get", "id"], excludedId]` rather than a negated `in`
 * over a list.
 */
const zoneExclusionFilter = (
  base: FilterSpecification | undefined,
  excludedId: string | null,
): FilterSpecification | null => {
  if (excludedId === null) {
    return base ?? null;
  }

  const exclude: ExpressionSpecification = ["!=", ["get", "id"], excludedId];

  // The manifest base filter (a renderer-agnostic expression) and the exclusion
  // combine under a top-level `all`. The combined array is built as an expression
  // and cast to FilterSpecification at the MapLibre boundary (the same posture
  // itineraryExclusionFilter + tileLayerSpec take) because the SDK's
  // FilterSpecification union also admits a legacy form the type-checker cannot
  // narrow this fresh array out of.
  const combined: ExpressionSpecification = base
    ? ["all", base as ExpressionSpecification, exclude]
    : ["all", exclude];

  return combined as FilterSpecification;
};

/**
 * CATEGORY_OVERLAY_SLOT names the facade slot this renderer tracks its category overlay's
 * post-mount work under, and {@link ENRICHMENT_SLOT_PREFIX} the slot of each enrichment. They
 * are the facade's own vocabulary, so the two sides describe the same drawing by the same name.
 */
const CATEGORY_OVERLAY_SLOT = "overlay";

/**
 * SlotMount is what one facade slot currently has on the map: the layer ids to
 * re-light or re-style, and the source ids whose pinned tile URLs must be
 * re-applied. Both are read back off the mount rather than derived from the
 * overlay, because those are the ids that actually reached the style.
 */
interface SlotMount {
  readonly layerIds: readonly string[];
  /**
   * Which overlay the slot is holding. The exclusive category slot changes hands without
   * being cleared, and a replay of the same overlay looks identical from the ids alone,
   * so this is what tells "the same drawing, redrawn" from "a different overlay now".
   */
  readonly slug: string;
  readonly sourceIds: readonly string[];
}

/**
 * DepartedPins is what an overlay left a slot with when the slot was cleared: the tile URLs its
 * sources were pinned to, under the slug that says whose they are.
 */
interface DepartedPins {
  readonly slug: string;
  readonly tilesById: ReadonlyMap<string, string[]>;
}

/**
 * ManifestMount is what one `/v1/tile-layers` tile source currently has on the map: the manifest
 * record itself (which every fold reads its pristine paint, filter and source-layer back off)
 * the layer ids the facade drew from it, and the ids of the synthetic companion layers this
 * renderer attached beside them.
 *
 * It is LIVE state, not a desired set. The facade holds the intent and owns the replay, so
 * this is written only from the slot's onMounted (which fires on the mount and again after
 * every style swap) and nothing is ever re-added from it.
 */
interface ManifestMount {
  /**
   * The synthetic layers this renderer added beside the manifest's own: the itinerary
   * direction chevrons, the stripes and icons of its restricted stretches, and a zone source's
   * stripe fill. They are not in the
   * specification, so the facade neither draws nor removes them; recorded here, the teardown
   * takes them off BEFORE the source they bind, which MapLibre requires.
   */
  readonly companionLayerIds: readonly string[];
  readonly layerIds: readonly string[];
  readonly source: TileSchema.TileSource;
}

/**
 * sameManifestValue compares two manifest values structurally.
 *
 * The manifest is plain JSON (objects, arrays, strings, numbers, booleans and nulls) so a
 * recursive walk is total over it. Key ORDER is deliberately not part of the answer: the same
 * source rebuilt by the hook that declares it is the same drawing however its keys landed.
 */
const sameManifestValue = (left: unknown, right: unknown): boolean => {
  if (left === right) {
    return true;
  }

  if (Array.isArray(left) || Array.isArray(right)) {
    return (
      Array.isArray(left) &&
      Array.isArray(right) &&
      left.length === right.length &&
      left.every((value, index) => sameManifestValue(value, right[index]))
    );
  }

  if (typeof left !== "object" || typeof right !== "object" || left === null || right === null) {
    return false;
  }

  // Both are objects and neither is an array or null, which in JSON leaves a keyed record. The
  // narrowing above cannot say so, so each is asserted to be read by key.
  const leftFields = left as Record<string, unknown>;
  const rightFields = right as Record<string, unknown>;
  const keys = Object.keys(leftFields);

  return (
    keys.length === Object.keys(rightFields).length &&
    keys.every(
      (key) =>
        Object.hasOwn(rightFields, key) && sameManifestValue(leftFields[key], rightFields[key]),
    )
  );
};

/**
 * zoneOverlayFilter is the filter the synthetic stripe overlay paints under and the clock
 * badges are read under: the out-of-window predicate (zoneClockVisibilityFilter) composed
 * with the edited-zone exclusion, so an edited zone hides its stripe + clock exactly as
 * setEditedZone hides its base geometry. The stripe layers are not in
 * source.layers, so the applyZoneExclusions manifest walk cannot reach them through
 * their layer record; this composes the time predicate (their "base") with the
 * exclusion and is applied at add time, on the reference tick (applyZoneTimeStyling),
 * and on every setEditedZone change (applyZoneExclusions). The badges take the same
 * filter at the same three moments (drawZoneBadges), so a zone is badged exactly when it
 * is striped. It always returns a non-null FilterSpecification (the time filter alone
 * when nothing is excluded).
 */
const zoneOverlayFilter = (reference: number, excludedId: string | null): FilterSpecification => {
  const inactive = zoneClockVisibilityFilter(reference);

  return zoneExclusionFilter(inactive, excludedId) ?? inactive;
};

/** The greatest illumination direction the renderer takes, in degrees: one short of a turn. */
const HILLSHADE_DIRECTION_MAX_DEG = 359;

/**
 * hillshadeDirection reads a bearing in degrees as the direction the renderer lights a hillshade
 * layer from, which it takes from 0 to {@link HILLSHADE_DIRECTION_MAX_DEG} and refuses outside.
 *
 * The bearing is wrapped into one turn, so 495 and -225 both read 135. What is left between 359
 * and 360 is inside the turn and outside the range, and reads as the nearer of the two ends:
 * 359 below the half degree, 0 from it on.
 */
const hillshadeDirection = (bearing: number): number => {
  const wrapped = ((bearing % DEGREES_PER_TURN) + DEGREES_PER_TURN) % DEGREES_PER_TURN;
  if (wrapped <= HILLSHADE_DIRECTION_MAX_DEG) {
    return wrapped;
  }

  const middle = (HILLSHADE_DIRECTION_MAX_DEG + DEGREES_PER_TURN) / 2;

  return wrapped < middle ? HILLSHADE_DIRECTION_MAX_DEG : 0;
};

/**
 * OverlayRenderer owns the studio's tile-overlay surface and the itinerary
 * render painted on top of it. The two are inseparable: a persisted itinerary
 * is drawn by the always-on vector TILES (the itinerary line/point source-
 * layers), so emphasis, exclusions, and the per-edit de-emphasis are all
 * paint/filter writes on those tile layers: there is no separate itinerary
 * geometry. So this one collaborator holds the itinerary focus/exclusion/edit
 * state and the zone time reference, and exposes the commands that (re-)paint them.
 *
 * What it does NOT hold is a second answer to "what should be on the map". Every
 * drawing (a manifest tile source, the category overlay, an enrichment) is a
 * MountayaMap slot, and the facade owns the intent, the stacking rank, the per-layer
 * visibility and the style-swap replay for all of them. The index below is live state
 * read back off each mount, so a fold knows which ids to write onto; nothing here is
 * ever re-added from.
 *
 * It holds no back-reference to the MapLibreClient: it takes the MountayaMap and
 * the shared MapEventEngine (so its one piece of map-level state, the
 * missing-image sprite resolver, is swept on the shared dispose), mirroring
 * SearchHighlightLayer and CursorEngine. The dependency direction stays
 * one-way; the client delegates the tile/itinerary commands to it and reads back
 * through a handful of seams (the active-itinerary snap geometries, the overlay
 * query layer scope, and the ordered-insert + rank-forget primitives the Street
 * View coverage layer shares).
 */
export class OverlayRenderer {
  // What each manifest tile source currently has on the map, keyed by source id.
  // Written from the slot's onMounted hook, which fires on the mount AND on every
  // style-swap replay, so the ids and the manifest record here are always the ones
  // currently in the style. It is live state and never a desired set: the facade
  // holds the intent for each slot and replays it itself.
  private readonly manifestMounts = new Map<string, ManifestMount>();
  // What the facade has drawn for each overlay slot it owns: the category
  // overlay and one entry per enrichment slug. Written from the same onMounted
  // hook, so the ids here are likewise always the ones currently in the style. It
  // is the reach the hillshade illumination needs: an enrichment's layers belong
  // to a slot of its own, and a later setHillshadeIllumination would otherwise
  // find nothing to light.
  private readonly slotMounts = new Map<string, SlotMount>();
  // The tile URLs a source is currently meant to serve, when they differ from the
  // manifest's own: the `timestamp` param the layers-panel slider writes onto a
  // server-timestamped overlay. Kept per source id because the facade replays the
  // specification it was mounted with (the manifest URLs), so without this a
  // base-map switch would snap a pinned overlay back to "now". The slot's
  // onMounted re-applies it onto the fresh source.
  private readonly tileOverridesById = new Map<string, string[]>();
  // The pins a slot's overlay left with when the slot was cleared, by slot. They wait for one
  // thing: the same overlay mounted in the same slot again, which takes them back. Held apart
  // from the live pins so that nothing else mounted on one of those source ids meanwhile is
  // handed a timestamp chosen for this overlay.
  private readonly departedPins = new Map<string, DepartedPins>();
  // The waits for a category overlay to be on the map, by the slug awaited: one function a
  // wait, which ends it. A wait takes its own out when it ends, so the map holds the waits
  // still open and nothing else.
  private readonly overlayMountWaits = new Map<string, Set<(mounted: boolean) => void>>();
  // Whether the renderer is disposed: a wait asked of it then has no mount to come.
  private disposed = false;
  // Serializes the facade's slot writes. Mounting is asynchronous (it waits out a
  // style swap in flight) while clearing is not, so a clear issued while a mount
  // is still in flight would otherwise be overtaken by it and leave the overlay
  // drawn. Chaining every slot write onto one tail makes the LAST call win, which
  // is what a caller toggling a selection means.
  private slotWrites: Promise<void> = Promise.resolve();
  // How many slot writes are queued or running. It is what tells a tail with work on it from
  // a tail at rest, which the promise alone cannot say.
  private pendingSlotWrites = 0;
  // The layer ids a right-click overlay-feature query is scoped to: the active
  // overlay's vector layers, set by the active-overlay hook. Empty when no
  // overlay (or a raster overlay) is active, so queryOverlayFeaturesAt is then a
  // no-op. Not a per-style set: it is the desired query scope, re-read on the
  // next query, so a style reload does not need to replay it.
  private overlayQueryLayerIds: string[] = [];
  // The last hillshade illumination direction (degrees), re-applied after a style
  // reload so a base-map switch keeps the time-of-day shading (null = none yet).
  private lastHillshadeDirection: number | null = null;
  // The current itinerary emphasis, re-applied after the tile layers are re-added
  // on a base-map switch (the layers are torn down and replayed by setStyle, so
  // the opacity override is lost unless re-asserted). Defaults to no focus.
  private itineraryEmphasis: ItineraryEmphasis = { mode: "none" };
  // The single color every itinerary segment paints in, or null to keep the
  // manifest's own per-segment expression. Re-applied after the tile layers are
  // re-added on a base-map switch (setStyle replays them with the manifest paint, so
  // the override is lost unless re-asserted). Null on every surface but the embed.
  private itinerarySegmentColor: string | null = null;
  // Whether the restricted stretches of the itinerary tiles are drawn: their stripes and their
  // warning icons. Written on the layers when they are created, so a base-map switch keeps it,
  // and true on every surface but an embed that turns them off.
  private accessRestrictionsVisible = true;
  // The features currently suppressed from the itinerary tile render, re-applied
  // after the tile layers are re-added on a base-map switch (setStyle replays the
  // layers with the manifest's own filters, so the exclusion filter is lost unless
  // re-asserted). Defaults to nothing excluded.
  private itineraryExclusions: ItineraryExclusions = { segmentIds: [], waypointIds: [] };
  // The active itinerary's segment geometries: the LineString coordinate
  // arrays the waypoint magnet snaps onto. Held imperatively (not reactive
  // state) because the magnet reads it on every pointer-move frame, and a
  // re-render of `useStudioMapSync` updates it through `setActiveItinerarySegments`
  // when the active itinerary or its segments change. Empty list = no magnet.
  private activeItinerarySegments: readonly Position[][] = [];
  // The segment id whose saved geometry paints de-emphasized (75% opacity + dashed,
  // on a ghost layer) while a segment edit is active. It drives the edit STYLE (not
  // a filter) so the saved geometry stays visible underneath the editable overlay
  // rather than being hidden. Re-asserted after a base-map switch via the same
  // post-style-load replay path as itineraryEmphasis and itineraryExclusions, so
  // the de-emphasis survives a restyle that races past the edit lock. Null when
  // no edit is active.
  private editStyledSegmentId: string | null = null;
  // The epoch (seconds) the zone tile layers evaluate their time-bound styling
  // against: "now", or the pinned slider instant. MapLibre cannot read the wall
  // clock, so the studio drives this (from the layers-panel timestamp when set, or as
  // each clock minute turns when not) and the value is injected as a literal into the
  // filter the stripes paint under and the clock badges are read under (a filter write,
  // never a tile refetch; the base opacity is a uniform constant, time-independent). Re-asserted after a
  // base-map switch replays the zone layers, so the time styling survives a terrain
  // swap. Seeded to the construct-time epoch so a zone manifest that lands before
  // the first setZoneTimeReference still styles against a sane "now" rather than 0
  // (which would mark every bounded-start zone out-of-window).
  private zoneTimeReference: number = Math.floor(Date.now() / MILLISECONDS_PER_SECOND);
  // The zone id whose tile copy is suppressed (filtered out) while a zone edit is
  // armed, so the persisted vector copy does not paint underneath the live
  // TerraDraw editable feature and double-render the zone. It drives a FILTER
  // (not a paint dim like the segment edit) because the editable overlay fully
  // replaces the zone (the user is reshaping it), so the saved copy must vanish
  // entirely rather than ghost behind it. Re-asserted after a base-map switch
  // replays the zone layers via the same addTileSources path as the zone time
  // styling, so the suppression survives a terrain swap mid-edit. Null when no zone
  // edit is active. For a fresh create the id is not in the tile yet, so the filter
  // is a harmless no-op; for an edit/reshape it hides the persisted copy.
  private excludedZoneId: string | null = null;
  // The waypoint id whose committed tile copy is suppressed (filtered out) while a
  // custom-point waypoint edit is armed, so the persisted vector copy does not paint
  // under the live DraftWaypointMarker and double-render the point. Like the zone
  // suppression it composes into a FILTER (the point branch of applyItineraryExclusions
  // drops it alongside the tool-bus waypointIds) because the draft fully stands in for
  // the committed point while the user drags it, so the saved copy must vanish entirely
  // rather than ghost behind it. Re-asserted after a base-map switch replays the point
  // layers via the same addTileSources path, so the suppression survives a terrain swap
  // mid-edit. Null when no waypoint edit is active; kept independent of
  // itineraryExclusions so the tool-bus exclusion set is never mutated by an edit.
  private excludedWaypointId: string | null = null;
  // The resolver that generates the itinerary waypoint + POI marker sprites on demand.
  // It is map-level state that outlives base-map switches (setStyle replaces the style,
  // not the resolver), so it is installed once and lives for the life of the map.
  //
  // A resolver rather than a `styleimagemissing` listener because from MapLibre 6 on that
  // event is notify-only: it fires AFTER the resolver has declined, to report an image
  // that is still missing, and a listener calling `addImage` there does not answer the
  // request that raised it. The event stays the right place to LEARN a sprite was missed
  // and the wrong place to supply it.
  //
  // It returns the load rather than starting it and returning: MapLibre awaits the answer
  // before it lays the symbol out, so a sprite that lands after an early return misses
  // that layout and the marker draws without its icon until a later tile reload.
  private readonly resolveMissingImage = (id: string): Promise<void> =>
    loadMissingIcon(this.map, id, this.icons);

  // The MapLibre map underneath the MountayaMap, held directly because every
  // paint, filter and source write below is native style state MountayaMap does
  // not wrap. Only the ordered insert and its teardown half go through the map
  // itself, because those are the two that touch the shared rank registry.
  //
  // That split is the division between the facade and the renderer, read from this side. The facade
  // owns the ONE rank registry, the shared event engine and the style swap
  // (the seams where a second copy anchors against the wrong set, misses a swap,
  // or wipes what it just added) and this renderer routes all three through it.
  // What stays here is the studio's own cartography on layers this file created:
  // per-layer visibility baked at creation, itinerary emphasis, the exclusion
  // filters, edit re-assertion and hillshade illumination. Those describe the
  // studio's map rather than the published contract, and no other writer exists
  // for them, so there is nothing for a second registry to disagree with.
  private readonly map: MapLibreMap;
  // The glyph set the marker sprites are baked from, taken off the map at construction.
  private readonly icons: IconProvider;
  // Cancels the marker-sprite warm pass scheduled at construction. Held for dispose.
  private readonly cancelMarkerWarm: () => void;
  // Draws the clock badge of every out-of-window zone on screen: one per zone, on a source
  // of its own, read off the zone layers this renderer mounts. It attaches nothing to the
  // map until a zone source is mounted.
  private readonly zoneBadges: ZoneBadgeEngine;

  constructor(
    private readonly mountayaMap: MountayaMap,
    private readonly events: MapEventEngine,
  ) {
    this.map = mountayaMap.raw;
    // The glyph set every sprite this renderer bakes is drawn from. Read off the map
    // rather than taken as a second parameter: the host already chose a set when it
    // constructed the map, and a renderer that asked again could be handed a different
    // one: a marker whose sprite and whose cursor disagree.
    this.icons = mountayaMap.icons;

    // The itinerary + POI tile symbol layers reference their marker sprites by id;
    // MapLibre asks the resolver for any not yet registered, and it rasterizes the
    // matching glyph in the feature color and adds it. It is map-level state, so the
    // manager clears it on dispose.
    this.events.setMissingImageResolver(this.resolveMissingImage);

    // Warm the marker-sprite registry so the first paint of an itinerary or POI overlay finds every
    // bounded-vocabulary id present: without it, the tile worker would request each sprite before
    // the missing-image resolver could answer it, and MapLibre would log `Image "section-icon-…"
    // could not be loaded` for the one-frame gap. Scheduled off the critical path rather than run
    // inline: the vocabulary is a cross product of icons and colors, and its rasterizations would
    // otherwise compete with the map's own first paint. The missing-image resolver is the safety
    // net until it lands, and every subsequent map (or remount) reuses the module-level bitmap
    // cache.
    this.cancelMarkerWarm = schedulePrebakeMarkerIcons(this.map, this.icons);

    // The badge layer is ranked through this renderer's own ordered insert, the one registry
    // every other layer here records into, and the engine calls it only once a zone source
    // is mounted.
    this.zoneBadges = new ZoneBadgeEngine(this.map, this, this.events);
  }

  /**
   * dispose cancels the marker-sprite warm pass the renderer scheduled at construction, when it
   * has not run or is still rasterizing, so no sprite is registered on a map its client let go
   * of, and takes the zone clock badges off: nothing would place them from here on. The
   * missing-image resolver is the event engine's to sweep. Calling it again does nothing.
   */
  dispose(): void {
    this.cancelMarkerWarm();
    this.zoneBadges.dispose();
    this.disposed = true;
    // No mount is coming for an overlay still awaited, so each wait ends unanswered.
    for (const waits of [...this.overlayMountWaits.values()]) {
      for (const end of [...waits]) {
        end(false);
      }
    }
  }

  /**
   * whenCategoryOverlayMounted answers a promise for the category slot holding the overlay of
   * the given slug, drawn, with no slot write queued behind it: `true` once that is so, at once
   * when it already is, and `false` when the signal aborts or the renderer is disposed first.
   *
   * It is what a caller that did not mount the overlay itself waits on. A tool selects an
   * overlay in a store and a binding mounts it in reaction, a turn or more later, so until the
   * binding has called {@link setCategoryOverlay} nothing is queued and nothing is in flight:
   * a wait for the map to settle resolves within a frame, over a map that holds none of the
   * overlay.
   *
   * The slot is read while the queue of slot writes is at rest, and never between two of them.
   * A wait asked while a clear or another overlay is queued over the one drawn is answered by
   * what the slot holds once the queue has run, and a mount with a clear queued behind it tells
   * nobody that the overlay is drawn.
   *
   * The wait ends on that overlay and on no other: another overlay drawn in the slot meanwhile,
   * a clear, and an enrichment of the same slug leave it waiting. It never rejects. It runs no
   * timer of its own, so a caller that cannot wait for ever passes a signal.
   *
   * The slot is what is read, and never the style. A base-map switch in flight keeps the slot
   * and the map draws the overlay again on the style it brings, so a wait asked meanwhile is
   * answered `true` at once, ahead of that draw.
   *
   * @param slug The slug of the overlay awaited, as its manifest entry states it.
   * @param signal Ends the wait unanswered when it aborts.
   */
  whenCategoryOverlayMounted(slug: string, signal?: AbortSignal): Promise<boolean> {
    // Asked first: the slot of a disposed renderer still records the overlay it drew last, on a
    // map that is gone.
    if (this.disposed) {
      return Promise.resolve(false);
    }

    if (this.pendingSlotWrites === 0 && this.slotMounts.get(CATEGORY_OVERLAY_SLOT)?.slug === slug) {
      return Promise.resolve(true);
    }

    if (signal?.aborted === true) {
      return Promise.resolve(false);
    }

    return new Promise<boolean>((resolve) => {
      const waits = this.overlayMountWaits.get(slug) ?? new Set<(mounted: boolean) => void>();
      this.overlayMountWaits.set(slug, waits);

      const end = (mounted: boolean): void => {
        waits.delete(end);
        if (waits.size === 0 && this.overlayMountWaits.get(slug) === waits) {
          this.overlayMountWaits.delete(slug);
        }
        signal?.removeEventListener("abort", onAbort);
        resolve(mounted);
      };
      const onAbort = (): void => {
        end(false);
      };

      waits.add(end);
      signal?.addEventListener("abort", onAbort, { once: true });
    });
  }

  /**
   * answerOverlayMountWaits tells each wait for the overlay the category slot holds that it is
   * drawn, while the queue of slot writes is at rest. With a write queued or running it tells
   * nobody: the slot is then between two states, and the queue calls this again as it empties.
   */
  private answerOverlayMountWaits(): void {
    if (this.pendingSlotWrites > 0) {
      return;
    }

    const slug = this.slotMounts.get(CATEGORY_OVERLAY_SLOT)?.slug;
    if (slug === undefined) {
      return;
    }

    for (const end of [...(this.overlayMountWaits.get(slug) ?? [])]) {
      end(true);
    }
  }

  /**
   * setTileLayerVisibility shows or hides one already-added tile layer by id, the
   * per-layer toggle the POI overlay menu drives.
   *
   * The intent is the facade's: it records the value whether or not the layer is on the map
   * yet, defers the live write past a style swap in flight, and re-applies it on the incoming
   * style, so a category hidden before its overlay arrived mounts hidden, and stays hidden
   * across a base-map switch. Keeping a second copy here would mean two answers to "is this
   * layer meant to be visible", and the one the replay reads decides.
   *
   * What this adds is the order. A slot write runs on the queue, after the call that asked for
   * it, and a removal forgets the visibility of every layer it takes off. A value written while
   * one is still queued therefore waits behind it: written at once, it would be forgotten by a
   * removal the caller asked for first, and an overlay drawn again in the same step would come
   * back with every layer shown. With nothing queued it is written at once.
   */
  setTileLayerVisibility(layerId: string, visible: boolean): void {
    if (this.pendingSlotWrites === 0) {
      this.mountayaMap.setLayerVisibility(layerId, visible);

      return;
    }

    this.queueSlotWrite(async () => {
      this.mountayaMap.setLayerVisibility(layerId, visible);
    });
  }

  /**
   * setCategoryOverlay draws the one active category overlay into the facade's
   * exclusive overlay slot, replacing whichever was drawn before; `null` clears it.
   *
   * The slot is the facade's, and so is everything that follows from it: the layers
   * land at their ranks through the one stacking registry, a hidden layer is born
   * hidden, the camera eases into the sources' zoom window, and a base-map switch
   * replays the whole thing. What stays here is the studio's own post-mount work,
   * carried by {@link adoptSlotMount} so it survives that replay.
   */
  setCategoryOverlay(overlay: Overlay | null): void {
    this.queueSlotWrite(async () => {
      if (overlay === null) {
        this.releaseSlot(CATEGORY_OVERLAY_SLOT);
        this.mountayaMap.clearOverlay();

        return;
      }

      await this.mountayaMap.setOverlaySpecification(overlay, {
        onMounted: (mounted) => {
          this.adoptSlotMount(CATEGORY_OVERLAY_SLOT, overlay.slug, mounted);
        },
      });
    });
  }

  /**
   * addEnrichmentOverlay stacks one enrichment overlay into its own facade slot,
   * keyed on the overlay's slug, leaving the category overlay and every other
   * enrichment drawn.
   */
  addEnrichmentOverlay(overlay: Overlay): void {
    const slot = `${ENRICHMENT_SLOT_PREFIX}${overlay.slug}`;

    this.queueSlotWrite(async () => {
      await this.mountayaMap.addEnrichmentSpecification(overlay, {
        onMounted: (mounted) => {
          this.adoptSlotMount(slot, overlay.slug, mounted);
        },
      });
    });
  }

  /** removeEnrichmentOverlay removes the enrichment drawn for `slug`. */
  removeEnrichmentOverlay(slug: string): void {
    this.queueSlotWrite(async () => {
      this.releaseSlot(`${ENRICHMENT_SLOT_PREFIX}${slug}`);
      this.mountayaMap.removeEnrichment(slug);
    });
  }

  /**
   * queueSlotWrite chains one facade slot write onto the single tail every other
   * one rides.
   *
   * Mounting waits out a style swap in flight and is therefore asynchronous, while
   * clearing is immediate. Left unordered, a clear issued while a mount is still in
   * flight is overtaken by it and the overlay stays drawn, with nothing on the map
   * to blame, because the slot reports exactly what the caller last asked for. One
   * tail makes the LAST call win, which is what a caller toggling a selection means.
   *
   * A rejection goes to the map's error stream rather than out of the tail: nobody
   * is awaiting these, so an unhandled rejection is the alternative, and one refused
   * mount must not stop the writes queued behind it.
   */
  private queueSlotWrite(write: () => Promise<void>): void {
    this.pendingSlotWrites += 1;
    this.slotWrites = this.slotWrites
      .then(write)
      .catch((cause: unknown) => {
        this.map.fire("error", {
          error: errorFrom(
            cause,
            "A write to an overlay slot failed. Check what the overlay's mount rejects with.",
          ),
        });
      })
      .finally(() => {
        this.pendingSlotWrites -= 1;
        // The queue is at rest when its last write lands, and the slot then holds what its
        // caller asked for last: whoever waits for that overlay is told.
        this.answerOverlayMountWaits();
      });
  }

  /**
   * whenSlotWritesLand answers a promise for every slot write queued so far, or `null` when
   * none is queued or running.
   *
   * A mount is drawn when its turn on the tail comes, which is after the call that asked for
   * it returned. So a caller that waits for the map to finish drawing waits for this first:
   * a map with a write still queued is idle and has not been handed what it was asked to draw.
   * The promise never rejects, since a refused write goes to the map's error stream. `null`
   * lets a caller with nothing to wait for go on in the same turn.
   */
  whenSlotWritesLand(): Promise<void> | null {
    return this.pendingSlotWrites === 0 ? null : this.slotWrites;
  }

  /**
   * adoptSlotMount records what a facade slot just drew and re-applies the studio's
   * own state onto it.
   *
   * Called from the slot's onMounted hook, which fires on the mount AND after every
   * style-swap replay with the ids that actually reached the style, so this is the
   * one place both the first draw and the base-map switch are covered. Two pieces of
   * state need it, and only these two: the pinned tile URLs a timestamped overlay
   * serves (the facade replays the manifest's own URLs, so a switch would otherwise
   * snap the overlay back to "now"), and the hillshade illumination (an enrichment
   * holds a slot of its own, so its layers are out of reach of the per-source fold
   * {@link adoptManifestMount} runs). Per-layer visibility needs nothing here: the
   * facade bakes its own hidden set into the layout on both paths.
   */
  private adoptSlotMount(slot: string, slug: string, mounted: MountedSpecification): void {
    // One overlay replacing another in the same slot never passes through releaseSlot, so a
    // pin the departing drawing set is forgotten here instead. A pin describes one drawing,
    // not a source id: an id the manifest reuses would otherwise hand the next overlay a
    // timestamp chosen for the last one, and stale tiles are the only symptom.
    //
    // The slug is what makes that safe to do, because onMounted also fires on every replay,
    // where dropping the pin is exactly the bug this hook exists to prevent. Same overlay is a
    // redraw and keeps what it holds; a different one is a new drawing and keeps nothing.
    //
    // Here rather than at the head of the queued write, which would read more tidily and would
    // drop the wrong pin: `setSourceTiles` records synchronously while the write it belongs to
    // is still queued, so a release up there deletes an override that was just set.
    const departing = this.slotMounts.get(slot);
    if (departing) {
      const replaced = departing.slug !== slug;
      const incoming = new Set(mounted.sourceIds);
      for (const sourceId of departing.sourceIds) {
        if (replaced || !incoming.has(sourceId)) {
          this.tileOverridesById.delete(sourceId);
        }
      }
    }

    // An overlay that was cleared from this slot and is mounted in it again takes back the pins
    // it left with: the instant its reader pinned is still the one they are looking at, and a
    // host that states the same overlay again writes no pin a second time. A pin set since the
    // clear is the newer word and stands. Another overlay takes nothing, and what the first one
    // left is forgotten with it.
    const departed = this.departedPins.get(slot);
    this.departedPins.delete(slot);
    if (departed?.slug === slug) {
      for (const sourceId of mounted.sourceIds) {
        const tiles = departed.tilesById.get(sourceId);
        if (tiles !== undefined && !this.tileOverridesById.has(sourceId)) {
          this.tileOverridesById.set(sourceId, tiles);
        }
      }
    }

    this.slotMounts.set(slot, {
      layerIds: mounted.layerIds,
      slug,
      sourceIds: mounted.sourceIds,
    });

    for (const sourceId of mounted.sourceIds) {
      const tiles = this.tileOverridesById.get(sourceId);
      if (tiles) {
        this.applySourceTiles(sourceId, tiles);
      }
    }

    this.applyHillshadeIllumination();

    // The category overlay is on the map as its reader left it, pins included. A mount drawn
    // outside the queue (a replay, a draw the map held back) tells whoever waits for it here.
    // One drawn by a queued write tells nobody yet: the queue answers as it comes to rest, by
    // what the slot holds then.
    if (slot === CATEGORY_OVERLAY_SLOT) {
      this.answerOverlayMountWaits();
    }
  }

  /**
   * releaseSlot forgets what a facade slot held, so nothing it left behind can be
   * re-applied onto an unrelated layer or source later. Called before the clear
   * rather than after, so the slot is already forgotten if the clear throws.
   *
   * The pins of the overlay that leaves are taken off the live set and kept under the slot and
   * the overlay's slug ({@link departedPins}), for {@link adoptSlotMount} to hand back to that
   * overlay alone. That includes a pin recorded after the clear was asked for and before its
   * turn on the queue came: `setSourceTiles` records at once, and the clear runs later.
   */
  private releaseSlot(slot: string): void {
    const mount = this.slotMounts.get(slot);
    if (!mount) {
      return;
    }

    const tilesById = new Map<string, string[]>();
    for (const sourceId of mount.sourceIds) {
      const tiles = this.tileOverridesById.get(sourceId);
      if (tiles !== undefined) {
        tilesById.set(sourceId, tiles);
      }

      this.tileOverridesById.delete(sourceId);
    }

    if (tilesById.size > 0) {
      this.departedPins.set(slot, { slug: mount.slug, tilesById });
    } else {
      this.departedPins.delete(slot);
    }

    this.slotMounts.delete(slot);
  }

  /**
   * addTileSources draws vector/raster tile sources from the GET /v1/tile-layers manifest,
   * each one into its own facade slot named by its source id.
   *
   * The slot is the facade's, and so is everything that follows from it: the layers land at
   * their ranks through the one stacking registry, a hidden layer is born hidden, the mount
   * waits out a style swap in flight, and a base-map switch replays the whole set. What stays
   * here is the studio's own post-mount work (the synthetic companion layers and the
   * paint/filter folds) carried by {@link adoptManifestMount} so it survives that replay.
   *
   * Restating unchanged content is a no-op: a source structurally identical to the one its
   * slot already holds is skipped rather than re-mounted, so the hook that re-declares the
   * manifest on every render never costs a remove-and-redraw. A source that CHANGED under a
   * live id does re-mount, which is what makes restating it the way to update it.
   */
  addTileSources(sources: TileSchema.TileSource[]): void {
    for (const source of sources) {
      this.queueSlotWrite(async () => {
        // Read the live mount inside the queued write rather than at the call site: the
        // write may be sitting behind a mount or a removal that has not run yet, and the
        // question this answers is whether the source is drawn when its own turn comes.
        const mounted = this.manifestMounts.get(source.id);
        if (mounted) {
          if (sameManifestValue(mounted.source, source)) {
            return;
          }

          // A re-mount takes the manifest layers off and then the source, and the companions
          // bind that same source: MapLibre refuses to remove a source a layer still
          // references. They are rebuilt from the incoming manifest by the hook below.
          this.releaseCompanionLayers(mounted);
        }

        await this.mountayaMap.setSpecification(
          source.id,
          { sources: [source] },
          {
            onMounted: (mount) => {
              this.adoptManifestMount(source, mount);
            },
          },
        );
      });
    }
  }

  /**
   * removeTileSources removes the layers + sources for the given tile-source ids.
   *
   * Queued onto the same tail the mounts ride, because a removal is immediate where a mount
   * is not: issued while a mount is still in flight, an unqueued removal is overtaken by it
   * and the source stays drawn, with the slot reporting exactly what the caller last asked
   * for and nothing on the map to blame.
   */
  removeTileSources(ids: string[]): void {
    this.queueSlotWrite(async () => {
      for (const id of ids) {
        this.releaseManifestMount(id);
      }
    });
  }

  /**
   * adoptManifestMount records what a manifest slot just drew and re-applies the studio's own
   * cartography onto it.
   *
   * Called from the slot's onMounted hook, which fires on the mount AND after every
   * style-swap replay with the ids that actually reached the style, so this is the one place
   * both the first draw and the base-map switch are covered. It attaches the synthetic
   * companion layers the manifest does not carry, re-applies the pinned tile URLs (the facade
   * replays the specification it was mounted with, so a switch would otherwise snap a
   * timestamped source back to "now"), and re-runs the paint/filter folds so the itinerary
   * keeps its color, focus, suppressions and edit de-emphasis and the zones keep their
   * time-bound treatment. Every fold reads its base fresh from the manifest record and writes
   * an absolute value, so running them again is idempotent.
   *
   * Per-layer visibility needs nothing here: the facade bakes its own hidden set into each
   * layer's layout on both paths.
   */
  private adoptManifestMount(source: TileSchema.TileSource, mounted: MountedSpecification): void {
    // The companions come first so the folds below find them present and write their
    // opacity/filter/edit overrides onto them in the same pass.
    const companionLayerIds: string[] = [];
    if (hasItineraryLayer(source)) {
      // Warm the chevron sprite so the indicator's first paint finds its image present;
      // the missing-image resolver remains the net if the warm-load loses the race.
      void loadDirectionArrowIcon(this.map);
      this.addDirectionLayers(source, companionLayerIds);
      this.addRoadAccessLayers(source, companionLayerIds, mounted.layerIds);
    }

    if (hasZoneLayer(source)) {
      // The clock sprite and the per-level diagonal-stripe pattern images are warmed here so
      // the badge layer's first paint and the fill layer's fill-pattern both find their
      // images present.
      void loadZoneClockIcon(this.map, this.icons);
      void loadZoneStripeIcons(this.map);
      // The diagonal-stripe FILL rides LayerRank.ZONE beside the base fill, added after it so
      // it lands on top: beforeIdForRank only anchors an insert beneath a STRICTLY-higher-ranked
      // tracked layer, so of two same-rank layers the one added LAST is placed above. The clock
      // badges are no companion of this source: they stand a rank above the zone band, on one
      // layer every zone source shares (drawZoneBadges below).
      this.addZoneStripeLayer(source, companionLayerIds);
    }

    // Recorded before the folds because they walk this index to find the manifest layers
    // they write onto: a fold running against the previous mount would write onto the ids
    // of a drawing that is no longer there.
    this.manifestMounts.set(source.id, {
      companionLayerIds,
      layerIds: mounted.layerIds,
      source,
    });

    for (const sourceId of mounted.sourceIds) {
      const tiles = this.tileOverridesById.get(sourceId);
      if (tiles) {
        this.applySourceTiles(sourceId, tiles);
      }
    }

    if (hasItineraryLayer(source)) {
      // The tint is the BASE color the folds below layer opacity and width onto, and the
      // color the edit ghost is drawn in, so it is re-asserted first. Gated on a set override so a surface that never tints
      // (the in-app studio, the share view) issues no line-color or icon-image write onto its
      // itinerary layers at all. Edit styling runs last so its per-feature paint override
      // sits on top of the emphasis-derived base it reads.
      if (this.itinerarySegmentColor !== null) {
        this.applyItinerarySegmentColor();
      }

      this.applyItineraryEmphasis();
      this.applyItineraryExclusions();
      this.applyEditStyling();
    }

    if (hasZoneLayer(source)) {
      // The time styling pins every zone to the uniform base opacity and marks its
      // out-of-window zones with the stripe overlay against the current reference,
      // rather than leaving them at the manifest's own (possibly opaque) opacity. The
      // exclusion composes with it rather than replacing it: the opacity is a paint write
      // and the suppression a filter write, so the two ride independent layer properties.
      this.applyZoneTimeStyling();
      this.applyZoneExclusions();
    }

    // The clock badges are read off every zone layer mounted: this source's from here on, or
    // none of its own where the source came back under its id with no zone layer. Stated after
    // every mount because the hook also fires on the style a base-map switch brings in, which
    // holds neither the badge layer nor its source.
    this.drawZoneBadges();

    // Re-light any hillshade layer this source carries with the last illumination direction:
    // this is the point at which the layers exist to receive the time-of-day shading.
    this.applyHillshadeIllumination();
  }

  /**
   * releaseCompanionLayers takes the synthetic layers a manifest mount attached back off the
   * map, the edit ghost of each of its line layers among them.
   *
   * Every one of them is static: the chevrons an overview source carries are drawn once and
   * never animated, which is why nothing here touches the flow animator. Removing a layer also
   * forgets what the facade knows about it, its rank and its visibility intent. Both must go:
   * a future source reusing the id should start at its manifest default rather than inherit a
   * stale hidden state, and a rank left behind would anchor later inserts against a layer
   * nobody is drawing.
   */
  private releaseCompanionLayers(mount: ManifestMount): void {
    for (const layerId of mount.companionLayerIds) {
      this.forgetLayerRank(layerId);
    }

    // A ghost stands only while an edit does, so it is named from the line rather than
    // recorded with the mount; the removal is a no-op for a line drawing none.
    for (const layer of mount.source.layers) {
      if (layer.source_layer === ITINERARY_LINE_SOURCE_LAYER) {
        this.forgetLayerRank(editGhostLayerId(layer.id));
      }
    }
  }

  /**
   * releaseManifestMount tears down everything one manifest source has on the map: its
   * companion layers first (MapLibre rejects removing a source a layer still references),
   * then the pin it was serving, then the slot itself. Idempotent: an id holding nothing is
   * a no-op, which is what lets removeTileSources call it unguarded for a set the caller
   * assembled from its own bookkeeping.
   */
  private releaseManifestMount(id: string): void {
    const mount = this.manifestMounts.get(id);
    if (!mount) {
      return;
    }

    this.releaseCompanionLayers(mount);
    // A pin describes one drawing. Kept past it, a source id the manifest reuses would hand
    // the next drawing a timestamp chosen for this one, and stale tiles are the only symptom.
    this.tileOverridesById.delete(id);
    this.mountayaMap.removeSpecification(id);
    this.manifestMounts.delete(id);
    // The badges are read off the zone layers left, and go with the last of them.
    this.drawZoneBadges();
  }

  /**
   * manifestLayers walks every manifest layer currently drawn, across every mounted source.
   *
   * Each fold keys off the layer's own manifest record (its pristine paint, filter, type and
   * source-layer) so they share this one walk over what is live rather than each holding a
   * copy of the source list.
   */
  private *manifestLayers(): Generator<TileSchema.TileLayer> {
    for (const mount of this.manifestMounts.values()) {
      yield* mount.source.layers;
    }
  }

  /**
   * repaintBustedTiles re-folds freshly-busted tile sources back into the render on a static
   * camera. bustItineraryTileCache (setTiles) evicts and refetches the tiles, but MapLibre only
   * folds the reloaded tiles into the render on a viewport change: a same-camera bust leaves the
   * overlay blank until a manual zoom (the "blank until zoom" bug). A brief zoom jog (out a tenth
   * of a level, then back to the original zoom) drives that reconcile with no lasting viewport
   * change. Skipped when no busted source is on the map, and reduced to a plain repaint while a
   * camera animation is already running (it re-renders on its own). `_removed` is the flag
   * MapLibre raises in `remove()`, read so the deferred restore never eases a map that is gone.
   *
   * The restore waits on the jog's `moveend`, and a gesture landing during the jog fires that
   * too: MapLibre stops an ease for the gesture, and by then the map reports the gesture moving
   * it. Restoring there would ease back over the zoom the user just chose, so the jog leaves the
   * camera to them. The wait is held through the event engine, so a dispose before the jog ends
   * takes it off rather than letting it move a map that may already belong to the next client.
   */
  private repaintBustedTiles(sourceIds: readonly string[]): void {
    const map = this.map;
    if (!sourceIds.some((id) => map.getSource(id))) {
      return;
    }

    // `isMoving()` alone answers it. From MapLibre 6 on, the Map COMPOSES its Camera rather than
    // extending it and forwards no `isEasing`, and `isMoving` is true for the whole of an ease
    // (the camera raises `_moving` before the first frame and lowers it after the last), so it
    // answers everything an `isEasing` term would.
    if (map.isMoving()) {
      map.triggerRepaint();

      return;
    }

    const zoom = map.getZoom();
    // The restore listens before the jog starts. A reader who asks for reduced motion gets an
    // ease applied in one step, with its `moveend` fired before easeTo returns: a listener
    // attached after the call would miss that one and wait for the end of the reader's next
    // move, to ease back over the zoom they chose.
    const detach = this.events.on("moveend", () => {
      detach();

      if (map.isMoving() || map._removed) {
        return;
      }

      map.easeTo({ duration: REPAINT_JOG_MS, zoom });
    });
    map.easeTo({ duration: REPAINT_JOG_MS, zoom: zoom - 0.1 });
  }

  /**
   * bustableSources lists the mounted tile sources a refresh should re-point, picked by the
   * predicate that names the family (itinerary or zone) and paired with the URLs each is
   * currently meant to serve.
   *
   * The URLs are the pinned ones where a pin exists and the manifest's own otherwise, because
   * a bust re-points a live source: rebuilding it from the manifest alone would drop a
   * timestamp the layers panel chose and snap that source silently back to "now".
   */
  private bustableSources(
    matches: (source: TileSchema.TileSource) => boolean,
  ): Array<{ id: string; tiles: readonly string[] }> {
    const sources: Array<{ id: string; tiles: readonly string[] }> = [];
    for (const mount of this.manifestMounts.values()) {
      if (matches(mount.source)) {
        sources.push({
          id: mount.source.id,
          tiles: this.tileOverridesById.get(mount.source.id) ?? mount.source.tiles,
        });
      }
    }

    return sources;
  }

  /**
   * refreshItineraryTiles tells MapLibre to refetch every tile of the currently-
   * mounted itinerary tile sources, the post-commit seam the write-through path
   * drives so a freshly-persisted segment or waypoint shows up at the current
   * camera without a pan or zoom-change to evict the tile cache. It busts each
   * source's URLs (setTiles) then reconciles them via repaintBustedTiles: setTiles evicts +
   * refetches but does not fold the reloaded tiles into a static-camera render, so without the
   * reconcile the itinerary stays blank until the next viewport change. A no-op when no itinerary
   * tile sources are mounted.
   *
   * `bustToken`, when given (a collaborator change frame's stream id), scopes
   * the refetch to a deterministic per-change URL every peer shares; absent, a
   * wall-clock token forces a plain cache-miss: the local post-commit path,
   * which has no change frame to key on.
   */
  refreshItineraryTiles(bustToken?: string): void {
    // The set of itinerary tile sources is derived from what is mounted so a
    // base-terrain replay never sees a stale list; every source that paints an
    // itinerary line or point source-layer rides through. Each source's tile
    // URLs are rewritten with a fresh bust token so MapLibre evicts its
    // in-memory tile cache AND the browser HTTP cache misses on the new URLs:
    // `source.load()` alone re-initialises the TileJSON but leaves cached
    // tile data painting the stale geometry, which the user observed as
    // ghost waypoints / segments lingering at the edit zoom. The layers,
    // paint expressions, emphasis, and exclusions are untouched; only the
    // tile URL templates change.
    const itinerarySources = this.bustableSources(hasItineraryLayer);
    if (itinerarySources.length === 0) {
      return;
    }

    // The bust helper owns the param choice: a supplied change-feed token rides
    // the `revision` param the backend reads (token-scoped immutable caching of
    // the latest content), while an absent one falls back to a monotonic
    // wall-clock `_t` token that only forces a cache-miss on the same tiles.
    bustItineraryTileCache(this.map, itinerarySources, bustToken);

    // setTiles refetches the tiles but MapLibre does not fold them into a static-camera render;
    // repaintBustedTiles jogs the zoom a notch and back to reconcile them in place.
    this.repaintBustedTiles(itinerarySources.map((source) => source.id));
  }

  /**
   * refreshZoneTiles tells MapLibre to refetch every tile of the currently-
   * mounted zone tile sources, the post-mutation seam the zone write paths
   * drive (create / delete / an edit teardown after a reshape commit) so a
   * freshly-persisted or deleted zone shows up at the current camera without a
   * pan or zoom-change to evict the tile cache. It mirrors refreshItineraryTiles
   * exactly: the same setTiles bust-token eviction plus the repaintBustedTiles zoom jog
   * that lands the refetched tiles on a static camera. Only the source predicate
   * differs (hasZoneLayer vs hasItineraryLayer). A no-op when no zone tile sources are
   * mounted.
   *
   * It must run when the map is idle, NOT mid-edit: an edit hides the zone's
   * tile copy and the live draw engine paints the in-flight shape, and a bust
   * fired during that dual-render does not repaint the saved geometry at the
   * current zoom (the same setTiles-mid-edit constraint the itinerary commit
   * path observes). The zone editCommit tool deliberately does NOT refetch (it
   * keeps the edit armed and the live draft covers the in-edit view) so the
   * refetch is owned by the edit TEARDOWN instead: editCancel and the cross-
   * family teardown (which the panel-close / sidenav-back path routes through)
   * call this right AFTER endZoneEdit disposes the engine, so a reshape saved
   * during a still-armed edit lands its current geometry into the tile by the
   * time the suppression filter clears. The create/delete paths run while the
   * map is already idle.
   */
  refreshZoneTiles(): void {
    // Derive the zone tile sources from what is mounted so a base-terrain replay
    // never sees a stale list; every source that paints a zone fill, line, or
    // point source-layer rides through. Only the tile URL templates change (a
    // fresh bust token): the layers, level paint and time-bound styling are
    // untouched, and the clock badges are placed again as the tiles come back.
    const zoneSources = this.bustableSources(hasZoneLayer);
    if (zoneSources.length === 0) {
      return;
    }

    // Zones carry no revision pin, so the bust falls back to the monotonic
    // wall-clock `_t` token the helper picks when no revision is passed: the
    // token always advances across consecutive mutations within a browser
    // session, the same reasoning the itinerary bust relies on.
    bustItineraryTileCache(this.map, zoneSources);

    // Reconcile the busted zone tiles on a static camera, the same zoom jog the itinerary
    // refresh applies (see repaintBustedTiles).
    this.repaintBustedTiles(zoneSources.map((source) => source.id));
  }

  /**
   * setSourceTiles refreshes a tile source's URLs in place (e.g. an overlay
   * timestamp change) without a remove/add, so the tiles refetch with no
   * flicker.
   */
  setSourceTiles(sourceId: string, tiles: string[]): void {
    // Remember the pin so a style reload (a base-map switch) serves the timestamped URLs
    // rather than reverting to the manifest's untimestamped ones. The facade replays the
    // specification the slot was mounted with (the manifest's own URLs) so the pin is
    // re-asserted onto the fresh source from the slot's onMounted rather than riding the
    // replay itself.
    this.tileOverridesById.set(sourceId, tiles);

    this.applySourceTiles(sourceId, tiles);
  }

  /**
   * applySourceTiles writes the tile URLs onto a live source, the write half of
   * {@link setSourceTiles} that a facade slot's onMounted replays after a base-map
   * switch.
   *
   * setTiles refreshes the URLs in place on the already-present source so it
   * refetches without a remove/add (no flicker). The source is updated directly:
   * deferring to a style-load event would drop the refresh while any other source is
   * mid-load (the event has already fired and never re-fires). Only raster/vector
   * tile sources expose setTiles, so narrow on the method before calling rather than
   * on the source kind.
   */
  private applySourceTiles(sourceId: string, tiles: string[]): void {
    const source = this.map.getSource(sourceId);
    if (source && "setTiles" in source) {
      // The guard proves the member and not its signature, so the two kinds of source that
      // declare it are asserted.
      (source as RasterTileSource | VectorTileSource).setTiles(tiles);
    }
  }

  /**
   * setOverlayQueryLayers sets which layer ids a right-click overlay-feature
   * query inspects: the active overlay's vector layers. An empty set makes that
   * query a no-op. The client's queryOverlayFeaturesAt reads the scope back
   * through getOverlayQueryLayerIds.
   */
  setOverlayQueryLayers(layerIds: string[]): void {
    // Store the scope verbatim; queryOverlayFeaturesAt reads it on each query, so
    // there is no map write here and nothing to replay across a style reload.
    this.overlayQueryLayerIds = layerIds;
  }

  /**
   * getOverlayQueryLayerIds returns the layer ids a right-click overlay-feature
   * query is currently scoped to, the read seam the client's
   * queryOverlayFeaturesAt picking method reaches for. The picking lives on the
   * client (it composes with the POI/terrain readouts), so the scope it queries
   * is exposed here rather than the query being moved.
   */
  getOverlayQueryLayerIds(): string[] {
    return this.overlayQueryLayerIds;
  }

  /**
   * getZoneQueryLayerIds returns the layer ids a right-click zone query inspects:
   * every mounted zone geometry layer. Unlike the overlay
   * query scope (a stored, hook-set list) the zone scope is DERIVED fresh from the
   * live tile sources each call: the manifest assigns zone layers unstable
   * per-source ids, so the scope is resolved by matching each tracked source-layer
   * against the stable zone source-layer contract (isZoneSourceLayer) rather than
   * held statically. Empty when no zone tile source is mounted, making the
   * client's zoneAtPoint a clean no-op then. The client's zoneAtPoint picking
   * method reads the scope back through this seam, mirroring how
   * queryOverlayFeaturesAt reads getOverlayQueryLayerIds.
   */
  getZoneQueryLayerIds(): string[] {
    const layerIds: string[] = [];
    for (const layer of this.manifestLayers()) {
      if (isZoneSourceLayer(layer.source_layer)) {
        layerIds.push(layer.id);
      }
    }

    return layerIds;
  }

  /**
   * ensureOverlayInZoomRange eases the camera's zoom into the overlay's
   * `[minzoom, maxzoom]` range when the current zoom falls outside it. A no-op
   * when the current zoom is already in range.
   *
   * The easing itself is the façade's: a layer outside its zoom window renders nothing and
   * reports nothing, which is a trap any consumer of the tile manifest hits, so the answer
   * to it belongs in the published package. This resolves the window (the studio holds an
   * overlay, not a specification) and hands it over.
   */
  ensureOverlayInZoomRange(overlay: OverlayZoomRange): void {
    this.mountayaMap.easeIntoZoomRange({ maxzoom: overlay.maxzoom, minzoom: overlay.minzoom });
  }

  /**
   * prewarmItineraryIcons asks the map to pre-register the waypoint and endpoint
   * sprites the active itinerary's tiles will paint, so the first paint never logs
   * a missing-image warning for a sprite the tiles always reference. Best-effort
   * and render-only: it never throws and an unknown glyph is silently skipped.
   */
  prewarmItineraryIcons(icons: { color: string; icon: string }[]): void {
    // Fire-and-forget the sprite registrations. loadWaypointIcon is idempotent
    // (an already-present id short-circuits before AND after the async raster)
    // so a re-entry from the studio sync hook is a no-op for sprites that
    // already landed. The missing-image resolver stays as the safety net.
    for (const entry of icons) {
      void loadWaypointIcon(this.map, entry.icon, entry.color, this.icons);
    }
  }

  /**
   * setItineraryEmphasis rebuilds the opacity of the itinerary tile geometries to
   * reflect the given focus, dimming the unfocused ones. It only touches the
   * itinerary layers and persists the last emphasis so it is re-asserted after the
   * tile layers are re-added on a base-terrain switch.
   */
  setItineraryEmphasis(target: ItineraryEmphasis): void {
    // Remember the target so the override survives a base-map switch: setStyle
    // tears down and replays the tile layers, and each slot's onMounted re-asserts
    // the paint over what came back.
    this.itineraryEmphasis = target;
    this.applyItineraryEmphasis();
    // The emphasis writes the opacity of every itinerary line, of the casing and of the
    // direction companions, which are the properties a segment edit overrides for the one
    // segment under edit. So the override is laid over the emphasis again, as a slot's
    // onMounted does: the edited segment keeps its ghost and its hidden casing and chevrons
    // whatever emphasis is written while the edit is open.
    if (this.editStyledSegmentId !== null) {
      this.applyEditStyling();
    }
  }

  /**
   * setItinerarySegmentColor paints every itinerary segment in one color instead of
   * each segment's own, or restores the manifest's per-segment expression with null.
   * It rewrites line-color on the solid + dashed line layers and swaps the two
   * synthetic endpoint sprites (flag-start / flag-end, which carry the SEGMENT color)
   * on the points symbol layer, leaving an author's own waypoint pins untouched. The
   * color persists so it is re-asserted after the tile layers are re-added on a
   * base-terrain switch. An unchanged value is a no-op, so a surface that never tints
   * issues no write at all.
   */
  setItinerarySegmentColor(color: string | null): void {
    if (this.itinerarySegmentColor === color) {
      return;
    }

    this.itinerarySegmentColor = color;
    this.applyItinerarySegmentColor();
    // The edit ghost paints the segment under edit in the tint, so it takes the new one.
    if (this.editStyledSegmentId !== null) {
      this.applyEditStyling();
    }
  }

  /**
   * setAccessRestrictionsVisibility shows or hides the restricted stretches of every itinerary
   * source: their stripes and their warning icons. The layers stay in the style while hidden, so
   * showing them again fetches nothing, and the choice is kept for the layers a later mount or a
   * base-map switch creates. An unchanged value is a no-op.
   */
  setAccessRestrictionsVisibility(visible: boolean): void {
    if (this.accessRestrictionsVisible === visible) {
      return;
    }

    this.accessRestrictionsVisible = visible;
    for (const mount of this.manifestMounts.values()) {
      const line = roadAccessLineLayerOf(mount.source);
      if (!line) {
        continue;
      }

      for (const layerId of [roadAccessStripeLayerId(line.id), roadAccessIconLayerId(line.id)]) {
        if (this.map.getLayer(layerId)) {
          this.map.setLayoutProperty(layerId, "visibility", visible ? "visible" : "none");
        }
      }
    }
  }

  /**
   * setZoneTimeReference sets the epoch (seconds) the zone tile layers evaluate their time-bound
   * styling against, then re-applies the styling: every zone keeps the same uniform base opacity,
   * and an out-of-window zone additionally gains the diagonal-stripe overlay fill + a clock badge
   * while an in-window (or unbounded) zone shows neither. The reference is injected as a literal
   * into the filter the stripes paint under and the badges are read under (MapLibre cannot read the clock), so the studio's
   * driver re-issues it (on the slider value, or as each clock minute turns and on a camera move
   * once the minute has turned when no value is pinned) to keep the styling current without a tile
   * refetch. The value is remembered so it is re-asserted after the zone layers are re-added on a
   * base-terrain switch. A no-op-to-paint when no zone layers are mounted (the reference is still
   * recorded for the replay).
   */
  setZoneTimeReference(epochSeconds: number): void {
    // Remember the reference so the styling survives a base-map switch: setStyle
    // tears down and replays the zone layers, and each slot's onMounted re-asserts
    // the opacity + stripe filter over what came back.
    this.zoneTimeReference = epochSeconds;
    this.applyZoneTimeStyling();
    // The set of out-of-window zones moved with the reference: the badges follow it.
    this.drawZoneBadges();
  }

  /**
   * setEditedZone marks (or, with null, clears) the zone whose tile copy is
   * suppressed while a zone edit is armed, then re-applies the zone exclusion
   * filter. It is the seam the client's begin/endZoneEdit drive in place of
   * touching the exclusion state directly: beginZoneEdit sets the edited id so the
   * persisted copy stops painting under the live TerraDraw feature, endZoneEdit
   * clears it so the saved geometry repaints. The id persists so it is re-asserted
   * after the zone layers are re-added on a base-terrain switch. A no-op-to-paint
   * when no zone layers are mounted (the id is still recorded for the replay).
   */
  setEditedZone(zoneId: string | null): void {
    // Remember the id so the suppression survives a base-map switch: setStyle
    // tears down and replays the zone layers with the manifest's own filters, so
    // applyZoneExclusions is run again from the slot's onMounted to re-assert the filter.
    this.excludedZoneId = zoneId;
    this.applyZoneExclusions();
    // The zone under edit carries no badge, and gets it back as the edit ends.
    this.drawZoneBadges();
  }

  /**
   * setEditedWaypoint marks (or, with null, clears) the custom-point waypoint whose
   * committed tile copy is suppressed while a waypoint edit is armed, then re-applies
   * the itinerary exclusion filter. It is the seam the client's begin/endWaypointEdit
   * drive in place of touching the exclusion state directly: beginWaypointEdit sets the
   * edited id so the persisted point stops painting under the live DraftWaypointMarker,
   * endWaypointEdit clears it so the committed point repaints. The id persists so it is
   * re-asserted after the point layers are re-added on a tile re-add / base-terrain
   * switch. A no-op-to-paint when the point layers aren't mounted (the id is still
   * recorded for the replay).
   */
  setEditedWaypoint(waypointId: string | null): void {
    // Remember the id so the suppression survives a base-map switch: setStyle tears
    // down and replays the tile layers with the manifest's own filters, so
    // applyItineraryExclusions is run again from the slot's onMounted to re-assert it.
    this.excludedWaypointId = waypointId;
    this.applyItineraryExclusions();
  }

  /**
   * setItineraryExclusions suppresses the given itinerary features from the tile
   * render by filtering them out of the matching tile layers. It only touches the
   * itinerary layers and persists the last set so it is re-asserted after the tile
   * layers are re-added on a base-terrain switch. Empty lists restore the full
   * itinerary.
   */
  setItineraryExclusions(exclusions: ItineraryExclusions): void {
    // Remember the set so the suppression survives a base-map switch: setStyle
    // tears down and replays the tile layers with the manifest's own filters, so
    // applyItineraryExclusions is run again from the slot's onMounted to re-assert the
    // filter.
    this.itineraryExclusions = exclusions;
    this.applyItineraryExclusions();
    // The edit ghost leaves out an excluded segment as its line does.
    if (this.editStyledSegmentId !== null) {
      this.applyEditStyling();
    }
  }

  /**
   * setActiveItinerarySegments registers the LineString coordinate arrays the
   * waypoint magnet should snap onto, the active itinerary's segment geometries,
   * so a click near one of them lands the draft marker on the line. An empty list
   * disables the magnet.
   */
  setActiveItinerarySegments(lines: readonly Position[][]): void {
    // Hold the geometries imperatively (not reactive): the magnet reads them
    // on every pointer-move frame from the point engine, and the studio
    // re-sets the list whenever the active itinerary's segments change. An
    // empty list disables the magnet (no active itinerary, or none of its
    // segments carries a routed geometry yet).
    this.activeItinerarySegments = lines;
  }

  /**
   * getActiveItinerarySegments is the read seam the waypoint engines reach for
   * inside the map quarantine: the point engine consults it on every placement to
   * project the cursor onto a nearby segment. Exposed off the renderer so a re-arm
   * of the engine after a segment edit picks up the latest geometries without
   * re-injection.
   */
  getActiveItinerarySegments(): readonly Position[][] {
    return this.activeItinerarySegments;
  }

  /**
   * setHillshadeIllumination sets the illumination direction in degrees on the
   * hillshade tile layers (e.g. the sun azimuth at the selected time), so terrain
   * shading tracks the time-of-day the user picks. The direction is remembered so
   * a base-map switch re-lights the replayed hillshade layers.
   *
   * The renderer takes a direction from 0 to 359 and refuses any other, so the direction is
   * written as {@link hillshadeDirection} reads it. A direction that is no finite number
   * has no bearing to read, and leaves the lighting as it is.
   */
  setHillshadeIllumination(direction: number): void {
    if (!Number.isFinite(direction)) {
      return;
    }

    // Remember the direction so a style reload (a base-map switch) re-lights the
    // replayed hillshade layers instead of reverting to MapLibre's default.
    this.lastHillshadeDirection = hillshadeDirection(direction);
    this.applyHillshadeIllumination();
  }

  /**
   * setEditedSegment marks (or, with null, clears) the segment whose tile copy
   * paints de-emphasized while a segment edit is active, then re-applies the edit
   * styling. It is the seam the client's begin/endSegmentEdit drive in place of
   * touching the edit-style state directly: beginSegmentEdit sets the edited id,
   * endSegmentEdit clears it (paired with reapplyItineraryPaint so the rest of the
   * itinerary repaints from a clean base).
   */
  setEditedSegment(segmentId: string | null): void {
    this.editStyledSegmentId = segmentId;
    this.applyEditStyling();
  }

  /**
   * reapplyItineraryPaint re-asserts the itinerary emphasis and exclusions from
   * the current state. It is the seam the client's endSegmentEdit runs before
   * setEditedSegment(null) so the in-edit paint fold on the line/point layers is
   * rebuilt from a clean base and features outside the edit reappear immediately,
   * the same emphasis-then-exclusions order a slot's onMounted uses, with the edit
   * styling layered on last by the paired setEditedSegment call.
   */
  reapplyItineraryPaint(): void {
    this.applyItineraryEmphasis();
    this.applyItineraryExclusions();
  }

  /**
   * addLayerOrdered adds a layer at its deterministic stacking position rather
   * than on top, by handing it to MountayaMap at its rank. Routing every one of
   * our layer adds through this keeps z-order independent of add order (a
   * hillshade added after a route still sinks beneath it, and an overlay added
   * after a route still sits under it) so the ordering self-heals even across a
   * terrain-switch replay. It goes through the map rather than `map.raw.addLayer`
   * because ONE registry is the point: anchoring weighs the ranks of the layers
   * already placed, so two callers ordering against two registries would each
   * place correctly within their own set and wrongly against the other's, and the
   * result is a route drawn under its own overlay: a wrong-looking map rather
   * than an error. Accepts MapLibre's full AddLayerObject union so any native
   * layer spec (raster, hillshade, line, …) inserts at the same rank as another.
   * Public so the Street View coverage layer (owned by the client) shares it.
   */
  addLayerOrdered(spec: AddLayerObject, rank: LayerRank): void {
    this.mountayaMap.addLayer(spec, rank);
  }

  /**
   * forgetLayerRank is the teardown half of addLayerOrdered: it removes the layer if
   * it is still in the style and drops its rank and visibility intent either way, so
   * a layer nobody is drawing stops anchoring later inserts. Idempotent, which is what
   * lets a caller whose layer may or may not be standing (a clear before any paint, a
   * double clear, a style swap that already wiped it) call it unguarded.
   */
  forgetLayerRank(layerId: string): void {
    this.mountayaMap.removeLayer(layerId);
  }

  /**
   * applyEditStyling stacks the per-edit de-emphasis onto the edited segment, leaving the
   * focus/dim treatment of every other feature intact: the segment leaves its line, its casing
   * and its chevrons, and its saved geometry is drawn dashed at 75% on a ghost layer of its own
   * (see {@link drawEditGhost}). With no segment under edit it takes the ghosts off and re-folds
   * the plain emphasis. Walks the tracked tile sources and writes only the itinerary line
   * layers; the getLayer guard skips a layer not yet added or mid-rebuild on a terrain switch.
   */
  private applyEditStyling(): void {
    const editingId = this.editStyledSegmentId;
    if (editingId === null) {
      // Taking the ghosts off and re-folding the emphasis-derived opacity leaves every line,
      // casing and chevron exactly as it was before the edit.
      for (const layer of this.manifestLayers()) {
        if (layer.source_layer === ITINERARY_LINE_SOURCE_LAYER) {
          this.forgetLayerRank(editGhostLayerId(layer.id));
        }
      }

      this.applyItineraryEmphasis();

      return;
    }

    for (const layer of this.manifestLayers()) {
      if (layer.source_layer !== ITINERARY_LINE_SOURCE_LAYER || layer.type !== "line") {
        continue;
      }

      const drawn = this.map.getLayer(layer.id);
      if (!drawn) {
        continue;
      }

      // The edited segment leaves the line, its casing and its direction companion: the live
      // edit overlay (DirectionArrowLayer) renders the chevrons and the flow on the draft
      // geometry, and the ghost below draws the saved one. Every other segment keeps the
      // emphasis-derived opacity, which the clear path (editingId === null) restores through
      // the applyItineraryEmphasis re-fold.
      const editHidden: ExpressionSpecification = [
        "case",
        ["==", ["get", "segment_id"], editingId],
        0,
        itineraryOpacity(this.itineraryEmphasis, true),
      ];
      this.setFoldPaint(layer.id, "line-opacity", editHidden);

      // The casing follows the line above it into the edit, and all the way out: a solid
      // white halo under a dashed ghost reads as a second route. It takes the opacity write
      // and nothing else: no ghost it could not keep in phase, no direction companion.
      if (isItineraryCasingLayer(layer)) {
        continue;
      }

      this.applyDirectionOpacity(layer.id, editHidden);
      this.drawEditGhost(layer, drawn.source, editingId);
    }

    // The edited segment's restricted stretches leave with it: the live edit draws them on the
    // draft route (RoadAccessLineEngine), and saved stripes left under it would mark a line the
    // edit may already have moved off.
    this.applyRoadAccessOpacity([
      "case",
      ["==", ["get", "segment_id"], editingId],
      0,
      itineraryOpacity(this.itineraryEmphasis, true),
    ]);
  }

  /**
   * drawEditGhost draws the saved geometry of the segment under edit, dashed and at 75%, on a
   * layer of its own above the itinerary line it stands in for, so the user sees the saved
   * version beside the editable overlay drawn over it.
   *
   * The dash is the ghost layer's constant paint, never a data expression on the line layer.
   * MapLibre builds a tile's paint buffers for `line-dasharray` from the value the layer holds
   * when the tile is parsed, and a constant one leaves no dash positions behind; a line whose
   * dash then turns into a data expression draws those buffers for every frame until its
   * tiles have been parsed again, and each of those frames throws from the renderer's dash
   * uniforms. A layer added with its dash is parsed with it, so no frame draws a dash its
   * buffers do not hold.
   *
   * The ghost takes what the line paints under the current folds: the tint or the manifest's
   * color, the emphasis width, the manifest's caps, zoom bounds and filter, and the segment
   * exclusions. A ghost already standing is written in place, so an emphasis that changes
   * during the edit reaches it with no re-parse of its tiles.
   *
   * @param layer The manifest record of the itinerary line layer.
   * @param sourceId The source the line layer draws from.
   * @param segmentId The segment under edit.
   */
  private drawEditGhost(layer: TileSchema.TileLayer, sourceId: string, segmentId: string): void {
    const ghostId = editGhostLayerId(layer.id);
    const shown = itineraryExclusionFilter(
      layer.filter as FilterSpecification | undefined,
      "segment_id",
      this.itineraryExclusions.segmentIds,
    );
    const edited: ExpressionSpecification = ["==", ["get", "segment_id"], segmentId];
    // Cast at the MapLibre boundary, as itineraryExclusionFilter casts its own combination.
    const filter = (
      shown === null ? edited : ["all", shown as ExpressionSpecification, edited]
    ) as FilterSpecification;
    // The manifest types a paint value as the contract's own JSON; a line's color and width
    // are values the renderer takes, as the tint and emphasis folds assert them.
    const color =
      this.itinerarySegmentColor ??
      (layer.paint?.["line-color"] as string | ExpressionSpecification | undefined);
    const width = itineraryLineWidth(
      this.itineraryEmphasis,
      (layer.paint?.["line-width"] as number | ExpressionSpecification | undefined) ??
        DEFAULT_LINE_WIDTH,
    );

    if (this.map.getLayer(ghostId)) {
      this.map.setFilter(ghostId, filter);
      this.setFoldPaint(ghostId, "line-color", color);
      this.setFoldPaint(ghostId, "line-width", width);

      return;
    }

    this.addLayerOrdered(
      {
        filter,
        id: ghostId,
        // The manifest's caps and joins, so the dashes end as the line they stand in for. The
        // wire types a layout as an open map the Tile API validated, asserted at this boundary
        // as tileLayerSpec asserts it.
        layout: (layer.layout ?? {}) as LineLayerSpecification["layout"],
        maxzoom: layer.zoom_max,
        minzoom: layer.zoom_min,
        paint: {
          ...(color === undefined ? {} : { "line-color": color }),
          "line-dasharray": [...ITINERARY_EDIT_DASHARRAY],
          "line-opacity": ITINERARY_EDIT_OPACITY,
          "line-width": width,
        },
        source: sourceId,
        "source-layer": layer.source_layer,
        type: "line",
      },
      LayerRank.ITINERARY_LINE,
    );
  }

  /**
   * applyHillshadeIllumination writes the last illumination direction onto every
   * hillshade tile layer, the time-of-day shading re-applied whenever the layers
   * (re-)exist. A no-op until a direction has been set; the getLayer/type check
   * skips a layer not yet added or mid-rebuild on a terrain switch.
   *
   * It walks BOTH halves of what is drawn, because hillshade reaches the map two
   * ways: as a source of the manifest the studio mounts per source id, and as an
   * enrichment holding a slot of its own. Walking only one leaves the shading on
   * the other half stuck at the style's default, which renders as flat relief
   * rather than as an error. The companion layers need no walk: the chevrons
   * and stripe fills this renderer attaches are never hillshade.
   */
  private applyHillshadeIllumination(): void {
    const direction = this.lastHillshadeDirection;
    if (direction === null) {
      return;
    }

    const drawn = [
      ...[...this.manifestMounts.values()].map((mount) => mount.layerIds),
      ...[...this.slotMounts.values()].map((mount) => mount.layerIds),
    ];
    for (const layerIds of drawn) {
      for (const layerId of layerIds) {
        if (this.map.getLayer(layerId)?.type === "hillshade") {
          this.map.setPaintProperty(layerId, "hillshade-illumination-anchor", "map");
          this.map.setPaintProperty(layerId, "hillshade-illumination-direction", direction);
        }
      }
    }
  }

  /**
   * drawZoneBadges states what the clock badges are read off: the layers that draw the zones'
   * polygons across every zone source mounted, the sources they draw from, and the filter that
   * picks the zones to badge, which is the one the stripes paint under.
   *
   * A zone source's fill layers are the ones read: a fill answers a zone wherever the screen is
   * inside it, where an outline answers it only along its edge. A source that styles its zones
   * with no fill is read off whatever it does draw them with.
   *
   * The engine draws one badge per zone inside what the screen shows of it, on a layer and a
   * source of its own, and takes both off when no zone layer is left. Called after every mount
   * and removal, and whenever the reference instant or the zone under edit changes.
   */
  private drawZoneBadges(): void {
    const layerIds: string[] = [];
    const sourceIds = new Set<string>();
    for (const mount of this.manifestMounts.values()) {
      const zoneLayers = mount.source.layers.filter((layer) =>
        isZoneSourceLayer(layer.source_layer),
      );
      const fills = zoneLayers.filter((layer) => layer.type === "fill");
      for (const layer of fills.length > 0 ? fills : zoneLayers) {
        layerIds.push(layer.id);
        sourceIds.add(layer.source ?? mount.source.id);
      }
    }

    this.zoneBadges.draw({
      filter: zoneOverlayFilter(this.zoneTimeReference, this.excludedZoneId),
      layerIds,
      sourceIds: [...sourceIds],
    });
  }

  /**
   * addZoneStripeLayer attaches the inactive-only diagonal-stripe overlay fill
   * layer(s) for a zone source: the distinct out-of-window treatment a zone gets
   * alongside its dimmed base fill and clock badge. One fill layer per zone fill layer, bound
   * to the same vector source + source-layer, FILTERED to the out-of-window zones
   * at the current reference, painting the per-level `zone-stripe-<level>` image as
   * a `fill-pattern` at {@link ZONE_INACTIVE_FILL_OPACITY}. It is a SEPARATE layer
   * above the base fill on purpose: a `fill-pattern` on the base fill makes MapLibre
   * render no fill for an active zone (whose pattern is empty), hiding and
   * un-clicking it, so the pattern lives here while the base fill keeps its solid
   * `fill-color` for every zone. Added at the ZONE rank so it bands with the zone
   * geometry. Idempotent via the getLayer guard; every id it names is appended to
   * `companionLayerIds` so the source's teardown takes them off before the source.
   */
  private addZoneStripeLayer(source: TileSchema.TileSource, companionLayerIds: string[]): void {
    for (const layer of source.layers) {
      if (layer.source_layer !== ZONE_FILL_SOURCE_LAYER) {
        continue;
      }

      const stripeLayerId = `${layer.id}${ZONE_STRIPE_LAYER_SUFFIX}`;
      companionLayerIds.push(stripeLayerId);
      if (this.map.getLayer(stripeLayerId)) {
        continue;
      }

      // The overlay rides the same vector source + source-layer as the base fill,
      // filtered to the out-of-window zones, so the stripe pattern paints only on
      // inactive zones while the base fill underneath keeps every zone's solid
      // color. Inserted at the ZONE rank so it bands with the zone geometry.
      this.addLayerOrdered(
        {
          filter: zoneOverlayFilter(this.zoneTimeReference, this.excludedZoneId),
          id: stripeLayerId,
          maxzoom: layer.zoom_max,
          minzoom: layer.zoom_min,
          paint: {
            "fill-opacity": ZONE_INACTIVE_FILL_OPACITY,
            "fill-pattern": zoneStripeFillPattern(),
          },
          source: layer.source ?? source.id,
          "source-layer": layer.source_layer,
          type: "fill",
        },
        LayerRank.ZONE,
      );
    }
  }

  /**
   * addDirectionLayers attaches the static chevron-symbol direction indicator for
   * every itinerary LINE layer a source carries. The manifest emits no direction
   * layer (only lines and points), so the renderer adds the chevrons per line layer,
   * bound to the same vector source + `itinerary_lines` source-layer so they carry
   * the same `segment_id` / `itinerary_id` the emphasis + exclusion folds key on.
   * Their `[minzoom,maxzoom]` is taken from the source's `itinerary_points` layer so
   * the indicator appears at the SAME zoom as the waypoints (the lines paint from
   * further out, where the map is just undirected strokes and a direction cue would
   * clutter), falling back to the line layer's own zoom bounds when the source
   * carries no point layer.
   *
   * The overview indicator is the chevron symbol layer ALONE: no animated flow line.
   * A symbol layer is a static GPU stamp with no per-frame cost, so an idle overview
   * parks at ~0% GPU; the animated flow (its `line-dasharray` stepped every frame)
   * would force a full-canvas repaint per registered layer for as long as the map is
   * on screen, with no extra direction information over the chevrons. The flow stays
   * for the live segment edit only (DirectionArrowLayer), where it is one transient,
   * user-focused layer. Idempotent via the getLayer guard; every id it names is appended
   * to `companionLayerIds` so the source's teardown takes them off before the source.
   */
  private addDirectionLayers(source: TileSchema.TileSource, companionLayerIds: string[]): void {
    // The waypoint zoom bounds the indicator inherits, so the chevrons appear exactly
    // when the waypoint pins do. Resolved once per source from its point layer; null
    // when the source carries none, in which case each line layer falls back to its
    // own bounds below.
    const waypointZoom = this.waypointZoomBounds(source);

    for (const layer of source.layers) {
      if (layer.source_layer !== ITINERARY_LINE_SOURCE_LAYER) {
        continue;
      }

      // The casing draws the same geometry as the line above it, so generating a
      // companion from it too would lay a second flow and a second set of chevrons
      // over every route: the arrows doubled, at slightly different widths.
      if (isItineraryCasingLayer(layer)) {
        continue;
      }

      const minzoom = waypointZoom?.minzoom ?? layer.zoom_min;
      const maxzoom = waypointZoom?.maxzoom ?? layer.zoom_max;

      const chevronLayerId = `${layer.id}${DIRECTION_CHEVRON_LAYER_SUFFIX}`;
      companionLayerIds.push(chevronLayerId);
      if (this.map.getLayer(chevronLayerId)) {
        continue;
      }

      // The chevron symbols stamp the direction arrows along the line. They share
      // directionChevronLayout with the edit-view layer so the persisted and live
      // indicators are identical, and seed the subtle base icon-opacity so the
      // arrows read as an accent before the emphasis fold (which multiplies this
      // base by the line-keyed opacity) runs.
      this.addLayerOrdered(
        {
          id: chevronLayerId,
          layout: { ...directionChevronLayout() },
          maxzoom,
          minzoom,
          paint: { "icon-opacity": DIRECTION_CHEVRON_OPACITY },
          source: layer.source ?? source.id,
          "source-layer": layer.source_layer,
          type: "symbol",
        },
        LayerRank.ITINERARY_DIRECTION,
      );
    }
  }

  /**
   * addRoadAccessLayers attaches the layers a source's restricted stretches are drawn on: the
   * stripes and the warning icon of each stretch's kind, over the `itinerary_restrictions`
   * source-layer the itinerary tiles carry and no specification declares a layer for
   * ({@link roadAccessLayersOf}). They bind the vector source of the line they mark, so they carry
   * the same `segment_id` and `itinerary_id` the emphasis, exclusion and edit folds key on.
   *
   * A map that draws the source draws its stretches itself, and a pair already in the style takes
   * this renderer's word on whether the stretches are shown, since a base-map switch draws them
   * again before this runs. A layer the map lists among those it drew (`drawnLayerIds`) and the
   * style does not hold is one the style refused, and it is not asked of the style again: the
   * refusal reached `error` once already. Every id it names is appended to `companionLayerIds` so
   * the source's teardown takes them off before the source.
   */
  private addRoadAccessLayers(
    source: TileSchema.TileSource,
    companionLayerIds: string[],
    drawnLayerIds: readonly string[],
  ): void {
    const layers = roadAccessLayersOf(source, { visible: this.accessRestrictionsVisible });
    if (layers.length === 0) {
      return;
    }

    // Warm every kind's stripe and sprite before the layers reference them; the missing-image
    // resolver remains the net for whatever the warm pass has not reached.
    void loadRoadAccessIcons(this.map, this.icons);

    for (const { layer, rank } of layers) {
      companionLayerIds.push(layer.id);
      if (this.map.getLayer(layer.id)) {
        this.map.setLayoutProperty(
          layer.id,
          "visibility",
          this.accessRestrictionsVisible ? "visible" : "none",
        );
      } else if (!drawnLayerIds.includes(layer.id)) {
        this.addLayerOrdered(layer, rank);
      }
    }
  }

  /**
   * applyRoadAccessOpacity writes the opacity of every source's restricted stretches from the
   * line-keyed opacity their segments paint under (the emphasis `case`, or the edit `case` that
   * zeroes the segment under edit), and the stripes' width from the emphasis, so a focused
   * segment's stripes thicken with its line. The stripes multiply the opacity by their own base
   * ({@link ROAD_ACCESS_STRIPE_OPACITY}); the icons take it as it is. Each write is guarded by
   * getLayer because the layers may not be added yet or may be mid-rebuild on a terrain switch.
   */
  private applyRoadAccessOpacity(lineOpacity: number | ExpressionSpecification): void {
    for (const mount of this.manifestMounts.values()) {
      const line = roadAccessLineLayerOf(mount.source);
      if (!line) {
        continue;
      }

      const stripeLayerId = roadAccessStripeLayerId(line.id);
      if (this.map.getLayer(stripeLayerId)) {
        const stripeOpacity: ExpressionSpecification = [
          "*",
          lineOpacity,
          ROAD_ACCESS_STRIPE_OPACITY,
        ];
        this.setFoldPaint(stripeLayerId, "line-opacity", stripeOpacity);
        // Asserted as the emphasis fold asserts the line's own base width.
        const baseWidth =
          (line.paint?.["line-width"] as number | ExpressionSpecification | undefined) ??
          DEFAULT_LINE_WIDTH;
        this.setFoldPaint(
          stripeLayerId,
          "line-width",
          itineraryLineWidth(this.itineraryEmphasis, baseWidth),
        );
      }

      const iconLayerId = roadAccessIconLayerId(line.id);
      if (this.map.getLayer(iconLayerId)) {
        this.setFoldPaint(iconLayerId, "icon-opacity", lineOpacity);
      }
    }
  }

  /**
   * applyRoadAccessExclusion writes the segment exclusion filter onto every source's restricted
   * stretches, so an excluded segment's stripes and icons go with its line. The layers carry no
   * manifest base filter, so the exclusion is built from undefined, and an empty excluded list
   * resets them to no filter.
   */
  private applyRoadAccessExclusion(): void {
    const filter = itineraryExclusionFilter(
      undefined,
      "segment_id",
      this.itineraryExclusions.segmentIds,
    );

    for (const mount of this.manifestMounts.values()) {
      const line = roadAccessLineLayerOf(mount.source);
      if (!line) {
        continue;
      }

      for (const layerId of [roadAccessStripeLayerId(line.id), roadAccessIconLayerId(line.id)]) {
        if (this.map.getLayer(layerId)) {
          this.map.setFilter(layerId, filter);
        }
      }
    }
  }

  /**
   * waypointZoomBounds resolves the `[minzoom,maxzoom]` of a source's
   * `itinerary_points` layer, so the direction indicator can appear at the same zoom
   * as the waypoint pins. Returns null when the source carries no point layer, in
   * which case the caller falls back to the line layer's own bounds.
   */
  private waypointZoomBounds(
    source: TileSchema.TileSource,
  ): { maxzoom?: number | undefined; minzoom?: number | undefined } | null {
    for (const layer of source.layers) {
      if (layer.source_layer === ITINERARY_POINT_SOURCE_LAYER) {
        return { maxzoom: layer.zoom_max, minzoom: layer.zoom_min };
      }
    }

    return null;
  }

  /**
   * applyZoneTimeStyling pins every zone geometry layer to its uniform base opacity and re-applies
   * the out-of-window filter of every synthetic stripe overlay to reflect the current reference
   * epoch. It walks the tracked tile sources, picks
   * out the zone geometry layers, and sets each fill's opacity to the renderer's own constant
   * ({@link ZONE_FILL_OPACITY}), the SAME value for an active and an out-of-window zone, with NO
   * active/inactive case and NO manifest read. That makes the base opacity time-INDEPENDENT and
   * robust: a stale/cached `/v1/tile-layers` (or a backend not carrying the opacity) can never
   * push an active zone to an opaque 1. An outline on the same source-layer keeps its manifest
   * paint. The time distinction is ADDITIVE: the FILL's separate diagonal-stripe layer, FILTERED
   * to the out-of-window zones at this reference, and the clock badges, read under the same
   * filter (drawZoneBadges), so an out-of-window zone gains a striped fill + a
   * clock while an active zone shows neither. The base opacity write does not depend on the
   * reference, but it stays here (run on add, on the reference tick, and on a restyle replay) so a
   * stale manifest opacity is always overridden back to that constant. Each write is guarded by a
   * getLayer check because the layers may not be added yet or may be mid-rebuild on a terrain
   * switch. Non-zone overlays are never touched.
   */
  private applyZoneTimeStyling(): void {
    const reference = this.zoneTimeReference;

    for (const layer of this.manifestLayers()) {
      if (!isZoneSourceLayer(layer.source_layer)) {
        continue;
      }

      if (!this.map.getLayer(layer.id)) {
        continue;
      }

      // Set the uniform base opacity of the area directly: the same for an active and an
      // out-of-window zone, with no time case and no manifest read. It is the renderer's own value
      // (mirroring the backend's zone fill value) and NEVER an opaque 1: an active fill painted at
      // 1 hides the terrain beneath it, and pinning it here overrides any stale/cached manifest
      // opacity. The out-of-window treatment is the additive stripe + clock below, not a dim of
      // this base.
      if (layer.type === "fill") {
        this.setFoldPaint(layer.id, "fill-opacity", ZONE_FILL_OPACITY);
      }

      // Re-assert the out-of-window filter on this layer's synthetic stripe
      // overlay so the diagonal-stripe fill paints on exactly the out-of-window
      // zones at this reference. The stripe is
      // a SEPARATE overlay above the base fill, never the base fill's own
      // `fill-pattern`, which would make MapLibre drop the fill of every active
      // zone (it ignores fill-color once a pattern is set), so the base fill
      // keeps its solid color, visible and clickable, for all zones.
      const stripeLayerId = `${layer.id}${ZONE_STRIPE_LAYER_SUFFIX}`;
      if (this.map.getLayer(stripeLayerId)) {
        this.map.setFilter(stripeLayerId, zoneOverlayFilter(reference, this.excludedZoneId));
      }
    }
  }

  /**
   * applyZoneExclusions rebuilds the filter of every zone geometry tile layer to
   * suppress the zone currently under edit. It walks the tracked tile sources,
   * picks out the zone geometry layers, and writes a filter
   * that drops the feature whose `id` property equals the excluded zone id while
   * preserving the manifest's own filter. The base filter is read fresh from the
   * manifest layer each call so a repeated change always wraps the pristine filter;
   * a null excluded id resets the layer to that base. It composes with
   * applyZoneTimeStyling and never replaces it: the time styling drives the opacity PAINT
   * property and the synthetic stripe layers' filters, while this drives the
   * geometry layers' FILTER, so the two ride independent properties and the
   * out-of-window stripes stay intact for every non-edited zone. The synthetic
   * stripe overlay layers are ALSO re-filtered here (composed with the
   * out-of-window time predicate via zoneOverlayFilter) so the edited zone hides its
   * stripes, not just its base geometry; its clock badge goes the same way, through the
   * filter drawZoneBadges hands the badge engine. Each write is guarded by a getLayer
   * check because the layers may not be added yet or may be mid-rebuild on a
   * terrain switch. Non-zone overlays are never touched.
   */
  private applyZoneExclusions(): void {
    for (const layer of this.manifestLayers()) {
      if (!isZoneSourceLayer(layer.source_layer)) {
        continue;
      }

      if (!this.map.getLayer(layer.id)) {
        continue;
      }

      // The manifest types a layer's filter as the contract's own expression. The Tile API
      // writes it for this renderer, so it is asserted to be the renderer's filter where it
      // is handed over.
      const base = layer.filter as FilterSpecification | undefined;
      this.map.setFilter(layer.id, zoneExclusionFilter(base, this.excludedZoneId));

      // The synthetic stripe overlay layers are NOT in source.layers, so
      // the manifest walk above misses them; re-apply the edited-zone exclusion
      // (composed with the out-of-window time predicate) here too, or an edited
      // out-of-window zone keeps painting its stripes under the live draft.
      const stripeLayerId = `${layer.id}${ZONE_STRIPE_LAYER_SUFFIX}`;
      if (this.map.getLayer(stripeLayerId)) {
        this.map.setFilter(
          stripeLayerId,
          zoneOverlayFilter(this.zoneTimeReference, this.excludedZoneId),
        );
      }
    }
  }

  /**
   * applyItinerarySegmentColor rewrites every itinerary tile layer to paint in the
   * current single segment color, or restores the manifest's own per-segment
   * expression when the color is null. Line layers take a literal line-color; the
   * points symbol layer takes an icon-image expression that swaps ONLY the two
   * synthetic endpoint sprites, so an author's waypoint pins keep the colors they
   * chose. Both bases are read fresh from the stored manifest layer each call, so
   * clearing the tint restores the pristine expression rather than a previously
   * written literal, and a repeated apply is idempotent.
   *
   * It composes with the emphasis / edit-styling / exclusion folds by PROPERTY
   * DISJOINTNESS: those own line-opacity, icon-opacity, circle-opacity, line-width and
   * the layer filter, this one owns line-color and icon-image, and no fold reads a
   * property another writes on the manifest layers. So neither clobbers the other and
   * the order they run in is unconstrained. A future fold that also writes line-color
   * breaks that guarantee and would have to compose through a shared expression, the
   * way applyEditStyling already composes with applyItineraryEmphasis. The edit ghost
   * is the one reader of the tint: {@link setItinerarySegmentColor} draws it again.
   */
  private applyItinerarySegmentColor(): void {
    const color = this.itinerarySegmentColor;

    // Warm the two endpoint sprites in the tint color before the layout write references them.
    // Fire-and-forget and idempotent, exactly as prewarmItineraryIcons does for the per-segment
    // colors; the missing-image resolver stays the net for the one-frame race.
    if (color !== null) {
      for (const icon of ITINERARY_ENDPOINT_ICONS) {
        loadWaypointIcon(this.map, icon, color, this.icons).catch(() => {
          // Rasterization is best-effort: an environment with no canvas simply gets
          // no warm sprite, and the missing-image resolver answers the reference instead. A
          // swallowed failure must never take the tint's paint write down with it.
        });
      }
    }

    for (const layer of this.manifestLayers()) {
      if (!this.map.getLayer(layer.id)) {
        continue;
      }

      if (layer.source_layer === ITINERARY_LINE_SOURCE_LAYER && layer.type === "line") {
        // The casing keeps the manifest's white. Tinting it to the segment color
        // is the one write that would make it disappear: it exists precisely to
        // be the color the route is not.
        if (isItineraryCasingLayer(layer)) {
          continue;
        }

        const baseColor = layer.paint?.["line-color"] as
          | string
          | ExpressionSpecification
          | undefined;
        this.setFoldPaint(layer.id, "line-color", color ?? baseColor);

        continue;
      }

      if (layer.source_layer === ITINERARY_POINT_SOURCE_LAYER && layer.type === "symbol") {
        const baseImage = layer.layout?.["icon-image"] as
          | string
          | ExpressionSpecification
          | undefined;

        // A layer with no manifest icon-image has nothing to branch off, so leave
        // it alone rather than writing a fallback-less expression over it.
        if (baseImage === undefined) {
          continue;
        }

        this.map.setLayoutProperty(
          layer.id,
          "icon-image",
          color === null ? baseImage : endpointColorIconImage(color, baseImage),
        );
      }
    }
  }

  /**
   * applyItineraryEmphasis rebuilds the paint of every itinerary tile layer to
   * reflect the current emphasis. It walks the tracked tile sources, picks out
   * the layers bound to the itinerary source-layers (lines + points), and writes
   * the opacity property that matches each layer kind: line-opacity for line
   * layers, icon-opacity for symbol layers, circle-opacity for circle layers
   * (the last for the start/end markers). Line layers additionally get a
   * line-width override that thickens the focused feature while preserving the
   * manifest's zoom-interpolated base: the base is read fresh from the manifest
   * layer each call, so a repeated emphasis change always wraps the pristine
   * width rather than a previously-multiplied value. Each write is guarded by a
   * getLayer check because the layers may not be added yet or may be mid-rebuild
   * on a terrain switch. Non-itinerary overlays are never touched.
   */
  private applyItineraryEmphasis(): void {
    for (const layer of this.manifestLayers()) {
      const isLine = layer.source_layer === ITINERARY_LINE_SOURCE_LAYER;
      const isPoint = layer.source_layer === ITINERARY_POINT_SOURCE_LAYER;
      if (!isLine && !isPoint) {
        continue;
      }

      const property = itineraryOpacityProperty(layer.type);
      if (!property || !this.map.getLayer(layer.id)) {
        continue;
      }

      const expr = itineraryOpacity(this.itineraryEmphasis, isLine);
      this.setFoldPaint(layer.id, property, expr);

      // Line layers also drive line-width so the focused geometry reads
      // thicker. The base width is the manifest layer's own line-width (a
      // number or a zoom interpolation), defaulting to a literal when absent;
      // reading it fresh keeps the multiplier wrapping the pristine base.
      if (isLine && layer.type === "line") {
        // The manifest types a paint value as the contract's own JSON. A line's width is a
        // number or an expression in it, as the renderer takes one, so it is asserted here.
        const baseWidth =
          (layer.paint?.["line-width"] as number | ExpressionSpecification | undefined) ??
          DEFAULT_LINE_WIDTH;
        this.setFoldPaint(
          layer.id,
          "line-width",
          itineraryLineWidth(this.itineraryEmphasis, baseWidth),
        );

        // Dim the companion direction indicator with its line. The chevrons ride the
        // same itinerary_lines source-layer, so they carry segment_id and itinerary_id
        // and dim under the SAME line-keyed opacity expression: the arrows fade with
        // their route under an emphasis. The write is getLayer-guarded.
        //
        // The casing takes both writes above (it is the same stroke, so it dims
        // and thickens with the line it haloes) but owns no direction companion
        // to dim (addDirectionLayers never made one for it).
        if (!isItineraryCasingLayer(layer)) {
          this.applyDirectionOpacity(layer.id, expr);
        }
      }
    }

    // The restricted stretches dim and thicken with the segments they mark, under the same
    // line-keyed expressions: their features carry the segment_id and itinerary_id a line does.
    this.applyRoadAccessOpacity(itineraryOpacity(this.itineraryEmphasis, true));
  }

  /**
   * applyDirectionOpacity writes the opacity (icon-opacity) of the companion chevron layer
   * of an itinerary line layer, so the indicator dims WITH its route while keeping its own
   * subtle base opacity. The given `lineOpacity` is the line-keyed expression the base line
   * carries (the emphasis `case`, or the edit `case` that zeroes the edited segment). The
   * chevron multiplies it by its base ({@link DIRECTION_CHEVRON_OPACITY}), so a focused
   * route's indicator reads at the subtle base and not at full opacity, an unfocused route's
   * dims proportionally from that base, and the edited segment's zeroes out. The write is
   * guarded by getLayer because the layer may not be added yet or may be mid-rebuild on a
   * terrain switch.
   */
  private applyDirectionOpacity(
    lineLayerId: string,
    lineOpacity: number | ExpressionSpecification,
  ): void {
    const chevronLayerId = `${lineLayerId}${DIRECTION_CHEVRON_LAYER_SUFFIX}`;
    if (this.map.getLayer(chevronLayerId)) {
      const chevronOpacity: ExpressionSpecification = ["*", lineOpacity, DIRECTION_CHEVRON_OPACITY];
      this.setFoldPaint(chevronLayerId, "icon-opacity", chevronOpacity);
    }
  }

  /**
   * setFoldPaint writes one paint property of a layer this renderer folds (an itinerary or zone
   * layer, or one of their companions) with no transition ({@link noTransition}), so a fold's
   * value lands in the frame it is written. Every opacity, width and colour the emphasis, edit,
   * restriction, tint and zone time folds write goes through it: a write made under the
   * renderer's default ease leaves a draped line or fill drawn as it was.
   *
   * @param layerId The layer the property is written on.
   * @param property The paint property.
   * @param value The value the property takes, or undefined for the style's own default.
   */
  private setFoldPaint<Property extends keyof typeof transitionOf>(
    layerId: string,
    property: Property,
    value: AllPaintProperties[Property],
  ): void {
    this.map.setPaintProperty(layerId, transitionOf[property], noTransition);
    this.map.setPaintProperty(layerId, property, value);
  }

  /**
   * applyItineraryExclusions rebuilds the filter of every itinerary tile layer to
   * suppress the currently-excluded features. It walks the tracked tile sources,
   * picks out the layers bound to the itinerary source-layers, and chooses the id
   * property + excluded id list per kind (segment_id + segmentIds for line
   * layers, waypoint_id + waypointIds for point layers) then writes a filter that
   * drops those features while preserving the manifest's own filter. The base
   * filter is read fresh from the manifest layer each call so a repeated change
   * always wraps the pristine filter; an empty id list resets the layer to that
   * base. Each write is guarded by a getLayer check because the layers may not be
   * added yet or may be mid-rebuild on a terrain switch. Non-itinerary overlays
   * are never touched.
   */
  private applyItineraryExclusions(): void {
    for (const layer of this.manifestLayers()) {
      const isLine = layer.source_layer === ITINERARY_LINE_SOURCE_LAYER;
      const isPoint = layer.source_layer === ITINERARY_POINT_SOURCE_LAYER;
      if (!isLine && !isPoint) {
        continue;
      }

      if (!this.map.getLayer(layer.id)) {
        continue;
      }

      // Lines key off segment_id, points off waypoint_id; each draws from its
      // own excluded id list so a segment exclusion never touches the points
      // and a waypoint exclusion never touches the lines. Points are dropped for
      // BOTH the tool-bus exclusions (waypointIds) AND the in-edit waypoint (its
      // committed tile copy is hidden while the live DraftWaypointMarker is on
      // screen); the two sets compose without mutating the tool-bus state.
      const idProp = isLine ? "segment_id" : "waypoint_id";
      const ids = isLine
        ? this.itineraryExclusions.segmentIds
        : this.excludedWaypointId
          ? [...this.itineraryExclusions.waypointIds, this.excludedWaypointId]
          : this.itineraryExclusions.waypointIds;
      // Asserted as the zone fold's base filter is: the manifest's filter is the renderer's.
      const base = layer.filter as FilterSpecification | undefined;
      this.map.setFilter(layer.id, itineraryExclusionFilter(base, idProp, ids));

      // Exclude the companion direction indicator alongside its line. The chevrons
      // carry segment_id (they ride the line source-layer), so a segment exclusion
      // drops the arrows for the same segments. Their base filter is undefined (a
      // fresh layer with no manifest filter), so the exclusion is built from
      // undefined. Only the line companions are filtered: the point
      // walk has no direction layer, and neither does the casing (the filter write
      // above still lands on it, so an excluded segment loses its halo with it).
      if (isLine && !isItineraryCasingLayer(layer)) {
        this.applyDirectionExclusion(layer.id);
      }
    }

    this.applyRoadAccessExclusion();
  }

  /**
   * applyDirectionExclusion writes the segment exclusion filter onto the companion chevron
   * layer of an itinerary line layer, so the arrows vanish for the same excluded segments as
   * their line. The companion carries no manifest base filter, so the exclusion is built from
   * undefined, and an empty excluded list resets it to no filter. The write is guarded by
   * getLayer because the layer may not be added yet or may be mid-rebuild on a terrain switch.
   */
  private applyDirectionExclusion(lineLayerId: string): void {
    const filter = itineraryExclusionFilter(
      undefined,
      "segment_id",
      this.itineraryExclusions.segmentIds,
    );

    const chevronLayerId = `${lineLayerId}${DIRECTION_CHEVRON_LAYER_SUFFIX}`;
    if (this.map.getLayer(chevronLayerId)) {
      this.map.setFilter(chevronLayerId, filter);
    }
  }
}
