import type { Feature, FeatureCollection } from "geojson";
import type { ExpressionSpecification, Map as MapLibreMap } from "maplibre-gl";

import type { LayerPlacement } from "../../editing/rules/placement.js";
import { isGeoJsonSource } from "../../editing/rules/sources.js";
import { waypointIconImageId } from "../../icons/rules/sprites.js";
import { LayerRank } from "../../layers/rules/order.js";
import {
  itineraryCasingSpec,
  itineraryDashedLineSpec,
  itineraryLineSpec,
} from "../../style/rules/itineraryLine.js";
import type { ItineraryPreviewRender } from "../rules/contract.js";

/** The colour a preview feature states for itself, read by both line layers. */
const FEATURE_COLOR: ExpressionSpecification = ["get", "color"];

/** The sprite a preview waypoint states for itself. */
const FEATURE_ICON_IMAGE: ExpressionSpecification = ["get", "iconImage"];

/** The filter that keeps the waypoint symbol layer to Point features. */
const POINT_FEATURES: ExpressionSpecification = ["==", ["geometry-type"], "Point"];

/**
 * PREVIEW_SOURCE is the single GeoJSON source id the itinerary preview overlay
 * stands its lines + waypoints up under. PREVIEW_CASING_LAYER is the white
 * outline, PREVIEW_SOLID_LAYER and PREVIEW_DASHED_LAYER are the two line layers
 * (a solid stroke and a dashed one) and PREVIEW_SYMBOL_LAYER is the waypoint
 * symbol layer. Held as module constants so a future rename cannot drift the ids
 * the add + clear paths reference apart, exactly as DRAFT_SOURCE / DRAFT_LAYER do
 * for the draft marker.
 */
const PREVIEW_SOURCE = "itinerary-preview-source";
const PREVIEW_CASING_LAYER = "itinerary-preview-line-casing";
const PREVIEW_SOLID_LAYER = "itinerary-preview-line-solid";
const PREVIEW_DASHED_LAYER = "itinerary-preview-line-dashed";
const PREVIEW_SYMBOL_LAYER = "itinerary-preview-symbol";

// The waypoint symbol icon-size. Mirrors the draft-marker icon-size so a preview
// waypoint matches the editable draft marker and the tile it becomes on confirm.
const PREVIEW_ICON_SIZE = 0.7;

/**
 * The catalog sprite id a preview waypoint references, re-exported from
 * `@mountaya/elements/icons`.
 *
 * The SAME id the draft marker and the itinerary tile symbol layers reference, so the
 * missing-image resolver rasterizes one sprite shared across all three. It is published because
 * it is the tile contract rather than this renderer's choice: one published id leaves no second
 * copy to drift, and MapLibre logs rather than throws when two ids disagree.
 */
export const draftIconImageId = waypointIconImageId;

/**
 * previewToFeatureCollection projects an ItineraryPreviewRender into the single
 * FeatureCollection the preview source holds: each line becomes a LineString
 * feature carrying its `color` + `dashed` flag (the two line layers filter on
 * `dashed` to pick the solid vs. dashed stroke, and read `color` through a
 * data-driven `line-color`), and each waypoint becomes a Point feature carrying
 * the resolved sprite `iconImage` (read by the symbol layer's data-driven
 * `icon-image`). One source feeds every layer so the overlay is upserted in
 * a single `setData`.
 */
const previewToFeatureCollection = (preview: ItineraryPreviewRender): FeatureCollection => {
  const features: Feature[] = [];

  for (const line of preview.lines) {
    features.push({
      geometry: { coordinates: line.coordinates, type: "LineString" },
      properties: { color: line.color, dashed: line.dashed },
      type: "Feature",
    });
  }

  for (const waypoint of preview.waypoints) {
    features.push({
      geometry: { coordinates: waypoint.lngLat, type: "Point" },
      properties: { iconImage: draftIconImageId(waypoint.icon, waypoint.color) },
      type: "Feature",
    });
  }

  return { features, type: "FeatureCollection" };
};

/**
 * ItineraryPreviewLayer is the read-only renderer for a NON-PERSISTED itinerary draft (an import
 * preview). A persisted itinerary paints through the always-on vector tiles; a draft has no tiles,
 * so this overlay is its only on-map render. It is modeled on DraftWaypointMarker so the two share
 * one lifecycle by construction: it owns ONE GeoJSON source feeding a small fixed set of layers,
 * `apply` upserts via `setData` (lazily adding the source + layers the first time), `clear` removes
 * them idempotently, and `replay` re-adds + re-seeds the last preview onto a freshly-loaded style
 * so a base-map switch mid-preview survives.
 *
 * It carries two line layers (a solid stroke and a dashed one, each filtered on the feature
 * `dashed` property) rather than one dash read from `["get", "dashed"]`, so each layer keeps the
 * constant dash its tiles were parsed with (the reason `OverlayRenderer.drawEditGhost` gives in
 * full): the single source is split across two layers to render the chosen candidate solid and the
 * non-chosen one dashed in one pass. `line-color` IS data-driven, so both line layers and the
 * symbol layer read their per-feature color/icon from the source rather than needing a layer per
 * color. The DTO is policy-free; this class paints exactly the lines it is handed.
 *
 * The three strokes are built by the published spec builders, so they ARE the itinerary treatment
 * rather than a copy of it: the same zoom-interpolated width, the same round caps and joins, the
 * same muted dash for the alternative, and the same white casing under them. A draft is the
 * itinerary it is about to become, one confirm apart, so the two must be indistinguishable in
 * treatment: a preview drawn at its own flat width reads as a debug overlay rather than as a route.
 *
 * ONE divergence from the tiles, deliberately: the casing is filtered to the CHOSEN geometry. The
 * backend casing carries no `dashed` filter because both of its line layers are real geometry; here
 * the dashed layer is the alternative the reader did NOT take, and haloing a ghost would give it
 * the visual weight of the answer.
 */
export class ItineraryPreviewLayer {
  private lastPreview: ItineraryPreviewRender | null = null;

  constructor(
    private readonly map: MapLibreMap,
    private readonly placement: LayerPlacement,
  ) {}

  apply(preview: ItineraryPreviewRender): void {
    this.lastPreview = preview;

    const data = previewToFeatureCollection(preview);

    const existing = this.map.getSource(PREVIEW_SOURCE);
    if (isGeoJsonSource(existing)) {
      // setData on a GeoJSON source replaces the rendered features in place
      // without a remove/re-add, so the overlay updates with no flicker.
      existing.setData(data);

      return;
    }

    // First paint: stand the source + the four layers up. The waypoint sprite ids match the backend
    // tile contract, so the missing-image resolver rasterizes the same sprite a tile-rendered
    // waypoint references; no parallel sprite system lives here.
    this.map.addSource(PREVIEW_SOURCE, { data, type: "geojson" });

    // The white casing goes down FIRST so both line layers paint over it, the
    // same ordering the backend manifest relies on, since same-rank layers stack
    // in add order. It carries the chosen filter: see the class comment for why
    // the alternative goes un-haloed here while the tiles halo both.
    this.placement.addLayerOrdered(
      itineraryCasingSpec({
        filter: this.lineFilter(false),
        id: PREVIEW_CASING_LAYER,
        source: PREVIEW_SOURCE,
      }),
      LayerRank.ITINERARY_LINE,
    );

    // The dashed line layer draws the non-chosen candidates (dashed === true),
    // the "theirs" alternative beside the chosen "ours", muted via a lower
    // opacity and a dashed pattern. The dashed features live on their own layer,
    // with a constant dash, rather than a `dashed` property toggling the pattern
    // on the solid layer.
    //
    // It is added BEFORE the solid layer deliberately. The two share a rank, and
    // same-rank layers stack in add order, so adding the alternative first leaves
    // the chosen geometry painting over it. The reverse reads as the alternative
    // being the answer.
    this.placement.addLayerOrdered(
      itineraryDashedLineSpec({
        color: FEATURE_COLOR,
        filter: this.lineFilter(true),
        id: PREVIEW_DASHED_LAYER,
        source: PREVIEW_SOURCE,
      }),
      LayerRank.ITINERARY_LINE,
    );

    // The solid line layer draws the chosen candidates (dashed === false). A
    // data-driven line-color paints each feature in its own color.
    this.placement.addLayerOrdered(
      itineraryLineSpec({
        color: FEATURE_COLOR,
        filter: this.lineFilter(false),
        id: PREVIEW_SOLID_LAYER,
        source: PREVIEW_SOURCE,
      }),
      LayerRank.ITINERARY_LINE,
    );

    // The waypoint symbol layer reads the per-feature sprite id from the source
    // (icon-image is data-driven), scoped to Point features so it never tries to
    // stamp an icon on a line vertex. It takes the point rank, so it sits above
    // POIs exactly as a tile-rendered itinerary waypoint does.
    this.placement.addLayerOrdered(
      {
        filter: POINT_FEATURES,
        id: PREVIEW_SYMBOL_LAYER,
        layout: {
          "icon-allow-overlap": true,
          "icon-ignore-placement": true,
          "icon-image": FEATURE_ICON_IMAGE,
          "icon-size": PREVIEW_ICON_SIZE,
        },
        source: PREVIEW_SOURCE,
        type: "symbol",
      },
      LayerRank.ITINERARY_POINT,
    );
  }

  clear(): void {
    // Remove the layers before the source: MapLibre rejects removing a source
    // still referenced by a layer. Each removal is guarded so a clear with
    // nothing on screen (a null payload before any apply, a double clear) is a
    // no-op.
    for (const layerId of [
      PREVIEW_CASING_LAYER,
      PREVIEW_SOLID_LAYER,
      PREVIEW_DASHED_LAYER,
      PREVIEW_SYMBOL_LAYER,
    ]) {
      if (this.map.getLayer(layerId)) {
        this.map.removeLayer(layerId);
      }
      // Drop the rank alongside the layer so a removed preview stops anchoring
      // later inserts, the teardown half of adding through the shared registry.
      this.placement.forgetLayerRank(layerId);
    }

    if (this.map.getSource(PREVIEW_SOURCE)) {
      this.map.removeSource(PREVIEW_SOURCE);
    }

    this.lastPreview = null;
  }

  /**
   * replay re-adds the overlay after a base-map switch has wiped the style. The
   * last known preview is re-applied; if no preview is held the call is a no-op
   * (a first apply post-reload still paints via `apply`). It is invoked from the
   * same post-style-load path that replays the draft marker.
   */
  replay(): void {
    if (!this.lastPreview) {
      return;
    }

    // Capture, null out, re-apply: the source guard in `apply` would skip the
    // re-add otherwise, since the style reload tore the source down but the
    // JavaScript field still remembered the last preview. This mirrors
    // DraftWaypointMarker.replay exactly.
    const preview = this.lastPreview;
    this.lastPreview = null;
    this.apply(preview);
  }

  read(): ItineraryPreviewRender | null {
    return this.lastPreview;
  }

  /**
   * lineFilter scopes a line layer to LineString features whose `dashed` property
   * equals the given value, so the solid layer draws the chosen candidates and
   * the dashed layer draws the non-chosen ones. The geometry-type guard keeps the
   * waypoint Points off both line layers.
   */
  private lineFilter(dashed: boolean): ExpressionSpecification {
    const filter: ExpressionSpecification = [
      "all",
      ["==", ["geometry-type"], "LineString"],
      ["==", ["get", "dashed"], dashed],
    ];

    return filter;
  }
}
