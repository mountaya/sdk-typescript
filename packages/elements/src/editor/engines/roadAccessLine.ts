import type { Feature, FeatureCollection, LineString } from "geojson";
import type { Map as MapLibreMap } from "maplibre-gl";

import type { RoadAccessKind } from "../../data/rules/roadAccess.js";
import type { LayerPlacement } from "../../editing/rules/placement.js";
import { isGeoJsonSource } from "../../editing/rules/sources.js";
import type { IconProvider } from "../../icons/index.js";
import { LayerRank } from "../../layers/rules/order.js";
import { roadAccessIconSpec, roadAccessStripeSpec } from "../../style/rules/roadAccessLine.js";
import { loadRoadAccessIcons } from "../rules/icons.js";

/**
 * ROAD_ACCESS_LIVE_SOURCE is the one GeoJSON source the live restricted stretches stand on, and
 * ROAD_ACCESS_LIVE_STRIPE_LAYER / ROAD_ACCESS_LIVE_ICON_LAYER the two layers it feeds. Held as
 * module constants so the add, the clear and the replay reference one id each.
 */
const ROAD_ACCESS_LIVE_SOURCE = "itinerary-road-access-source";
const ROAD_ACCESS_LIVE_STRIPE_LAYER = "itinerary-road-access-stripe";
const ROAD_ACCESS_LIVE_ICON_LAYER = "itinerary-road-access-icon";

/** One restricted stretch the live line draws: its line, and the kind it is shown as. */
type RoadAccessFeature = Feature<LineString, { readonly kind: RoadAccessKind }>;

/**
 * RoadAccessLineEngine draws the restricted stretches of a LIVE segment edit: the stripes and
 * the warning icon of each kind over the route the edit has just routed. A saved itinerary draws
 * its stretches through its tiles (the overlay renderer's companion layers over the
 * `itinerary_restrictions` source-layer); the segment under edit has its tile copy hidden, so
 * this is its only render of them while the edit is open.
 *
 * It shares the lifecycle of `DirectionArrowLayer`, the live direction indicator: one GeoJSON
 * source feeding a fixed pair of layers, `apply` upserting through `setData` (adding the source
 * and the layers the first time), `clear` removing them idempotently, and `replay` drawing the
 * last stretches again on a style a base-map switch brought. The stripe layer is added before
 * the icon layer, so the icons sit on the stripes. Applying no stretch takes the layers down,
 * so a route that crosses none leaves nothing on the map.
 *
 * Every write lands on the style as it stands, so a caller holds `apply` and `clear` for a style
 * that can take a source, as it holds the direction indicator's.
 *
 * Both layers take the CHROME rank through the shared placement seam, as the direction indicator
 * does: they belong to the edit in progress, so an overlay toggled on mid-edit must not land over
 * them.
 */
export class RoadAccessLineEngine {
  private lastFeatures: readonly RoadAccessFeature[] | null = null;

  /**
   * @param map The map the source and the layers are added to.
   * @param placement The stacking registry the layers are ranked through.
   * @param icons The glyph set each kind's warning icon is drawn from.
   */
  constructor(
    private readonly map: MapLibreMap,
    private readonly placement: LayerPlacement,
    private readonly icons: IconProvider,
  ) {}

  /**
   * apply draws the given stretches, replacing the ones drawn before. No stretch takes the
   * layers down.
   *
   * @param features The restricted stretches of the live route, as `roadAccessFeatures` of
   *   `@mountaya/elements/data` cuts them.
   */
  apply(features: readonly RoadAccessFeature[]): void {
    if (features.length === 0) {
      this.clear();

      return;
    }

    this.lastFeatures = features;
    const data: FeatureCollection = { features: [...features], type: "FeatureCollection" };

    const existing = this.map.getSource(ROAD_ACCESS_LIVE_SOURCE);
    if (isGeoJsonSource(existing)) {
      // setData replaces the stretches in place, with no remove and re-add, so a re-route
      // moves them with no flicker.
      existing.setData(data);

      return;
    }

    // Warm every kind's stripe and sprite before the layers reference them. Not awaited: it
    // never rejects, and the missing-image resolver answers whatever it has not reached.
    void loadRoadAccessIcons(this.map, this.icons);

    this.map.addSource(ROAD_ACCESS_LIVE_SOURCE, { data, type: "geojson" });
    this.placement.addLayerOrdered(
      roadAccessStripeSpec({ id: ROAD_ACCESS_LIVE_STRIPE_LAYER, source: ROAD_ACCESS_LIVE_SOURCE }),
      LayerRank.CHROME,
    );
    this.placement.addLayerOrdered(
      roadAccessIconSpec({ id: ROAD_ACCESS_LIVE_ICON_LAYER, source: ROAD_ACCESS_LIVE_SOURCE }),
      LayerRank.CHROME,
    );
  }

  /**
   * clear takes the stretches off the map: the layers before the source, which MapLibre
   * requires, each through the registry so it stops anchoring later inserts. A clear with
   * nothing on screen is a no-op.
   */
  clear(): void {
    for (const layerId of [ROAD_ACCESS_LIVE_STRIPE_LAYER, ROAD_ACCESS_LIVE_ICON_LAYER]) {
      this.placement.forgetLayerRank(layerId);
    }

    if (this.map.getSource(ROAD_ACCESS_LIVE_SOURCE)) {
      this.map.removeSource(ROAD_ACCESS_LIVE_SOURCE);
    }

    this.lastFeatures = null;
  }

  /**
   * replay draws the last stretches again after a base-map switch has wiped the style, and does
   * nothing when none is held. The last stretches are taken and applied afresh, since the switch
   * tore the source down while this still remembers them.
   */
  replay(): void {
    const features = this.lastFeatures;
    if (features === null) {
      return;
    }

    this.lastFeatures = null;
    this.apply(features);
  }

  /**
   * forgetFeatures drops the stretches {@link replay} would draw again, and writes nothing to the
   * map. A caller that holds its `clear` for a style still loading forgets them at once, so the
   * replay on that style draws nothing of an edit that has ended.
   */
  forgetFeatures(): void {
    this.lastFeatures = null;
  }
}
