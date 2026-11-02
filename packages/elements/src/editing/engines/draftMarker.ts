import type { Map as MapLibreMap } from "maplibre-gl";

import { waypointIconImageId } from "../../icons/rules/sprites.js";
import { LayerRank } from "../../layers/rules/order.js";
import type { LayerPlacement } from "../rules/placement.js";
import { isGeoJsonSource } from "../rules/sources.js";
import type { WaypointDraftSnapshot } from "../rules/types.js";

/**
 * DRAFT_SOURCE and DRAFT_LAYER are the source + symbol layer ids the draft
 * marker stands the editable waypoint up under. Held as module constants so
 * the two waypoint engines reference the same byte and a future rename
 * cannot drift one from the other.
 */
const DRAFT_SOURCE = "td-waypoint-draft-source";
const DRAFT_LAYER = "td-waypoint-draft-layer";

/**
 * DraftWaypointMarker is the shared renderer for the active waypoint draft.
 * Both `TerraDrawPointWaypointEngine` and `PoiPickWaypointEngine` instantiate
 * one and forward their style/apply/replay/dispose calls to it, so the
 * marker behavior (icon glyph, color hex, position update, style-reload
 * survival) is identical across the two engine families by construction.
 *
 * The marker owns ONE GeoJSON source + ONE symbol layer. `apply` upserts the
 * source data to the latest snapshot, lazily adding the source/layer the
 * first time a draft lands; `setStyle` updates the layer's `icon-image`
 * expression live so a side-panel attribute change re-paints the existing
 * marker without a re-apply round-trip; `replay` re-adds source + layer onto
 * a freshly-loaded style and re-seeds the last draft so a base-map switch
 * mid-session survives; `clear` removes layer + source idempotently.
 *
 * The symbol layer takes the CHROME rank through the shared placement seam.
 * The marker is the thing the user is dragging, so nothing arriving during the
 * edit may bury it, which is exactly what an unranked layer invites, since
 * anchoring returns "add on top" when it finds nothing ranked above and the
 * next ranked add therefore lands over it.
 */
export class DraftWaypointMarker {
  private lastSnapshot: WaypointDraftSnapshot | null = null;

  constructor(
    private readonly map: MapLibreMap,
    private readonly placement: LayerPlacement,
  ) {}

  apply(snapshot: WaypointDraftSnapshot): void {
    this.lastSnapshot = snapshot;

    const data = {
      geometry: { coordinates: snapshot.lngLat, type: "Point" as const },
      properties: {},
      type: "Feature" as const,
    };

    const existing = this.map.getSource(DRAFT_SOURCE);
    if (isGeoJsonSource(existing)) {
      // setData on a GeoJSON source updates the rendered feature in place
      // without a remove/re-add, so the icon stays painted across the update
      // and no flicker bridges the new coordinate.
      existing.setData(data);
      this.ensureLayerIcon(snapshot);

      return;
    }

    // First placement: stand the source + symbol layer up. The image id matches the backend tile
    // contract so the missing-image resolver rasterizes the same sprite a tile-rendered waypoint
    // would reference; no parallel sprite system lives here.
    this.map.addSource(DRAFT_SOURCE, { data, type: "geojson" });
    this.placement.addLayerOrdered(
      {
        id: DRAFT_LAYER,
        layout: {
          "icon-allow-overlap": true,
          "icon-ignore-placement": true,
          "icon-image": waypointIconImageId(snapshot.icon, snapshot.color),
          "icon-size": 0.7,
        },
        source: DRAFT_SOURCE,
        type: "symbol",
      },
      LayerRank.CHROME,
    );
  }

  setStyle(style: { color: string; icon: string }): void {
    if (!this.lastSnapshot) {
      return;
    }

    this.lastSnapshot = { ...this.lastSnapshot, ...style };
    this.ensureLayerIcon(this.lastSnapshot);
  }

  clear(): void {
    // Removes the layer if it is there and drops its rank either way, so a
    // cleared marker stops anchoring later inserts. A clear with nothing on
    // screen is a no-op rather than a throw.
    this.placement.forgetLayerRank(DRAFT_LAYER);

    if (this.map.getSource(DRAFT_SOURCE)) {
      this.map.removeSource(DRAFT_SOURCE);
    }

    this.lastSnapshot = null;
  }

  /**
   * replay re-adds the marker after a base-map switch has wiped the style.
   * The last known draft is re-applied; if no draft ever landed the call is
   * a no-op (a first placement post-reload still drops a fresh marker via
   * `apply`).
   */
  replay(): void {
    if (!this.lastSnapshot) {
      return;
    }

    // Capture, null out, re-apply: the source + layer guards in `apply`
    // would skip the re-add otherwise, since the style reload tore them
    // down but the JavaScript field still remembered they existed.
    const snapshot = this.lastSnapshot;
    this.lastSnapshot = null;
    this.apply(snapshot);
  }

  read(): WaypointDraftSnapshot | null {
    return this.lastSnapshot;
  }

  /**
   * ensureLayerIcon writes the current snapshot's icon-image onto the symbol
   * layer, guarded by `getLayer` because the layer may not exist (a first
   * `setStyle` before any `apply`) or may be mid-rebuild on a terrain
   * switch.
   */
  private ensureLayerIcon(snapshot: WaypointDraftSnapshot): void {
    if (!this.map.getLayer(DRAFT_LAYER)) {
      return;
    }

    this.map.setLayoutProperty(
      DRAFT_LAYER,
      "icon-image",
      waypointIconImageId(snapshot.icon, snapshot.color),
    );
  }
}
