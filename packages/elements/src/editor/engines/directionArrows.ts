import type { FeatureCollection, Position } from "geojson";
import type {
  FilterSpecification,
  LineLayerSpecification,
  Map as MapLibreMap,
  SymbolLayerSpecification,
} from "maplibre-gl";

import type { LayerPlacement } from "../../editing/rules/placement.js";
import { isGeoJsonSource } from "../../editing/rules/sources.js";
import { LayerRank } from "../../layers/rules/order.js";
import type { SegmentDraft } from "../rules/contract.js";
import { DIRECTION_ARROW_IMAGE_ID } from "../rules/icons.js";
import { FrameLoopEngine, type FrameScheduler } from "./frameLoop.js";

/**
 * DIRECTION_CHEVRON_SPACING is the gap (pixels) between consecutive chevrons a
 * `symbol-placement:"line"` layer stamps along the route. Wide enough that the
 * arrows read as periodic direction cues rather than a solid dashed line, tight
 * enough that a short segment still carries at least one.
 */
const DIRECTION_CHEVRON_SPACING = 160;

/**
 * DIRECTION_CHEVRON_ICON_SIZE is the icon-size the direction chevron paints at.
 * Below 1 so the 28px sprite reads as a compact arrow over the line without
 * dominating the waypoint markers it shares the zoom band with.
 */
export const DIRECTION_CHEVRON_ICON_SIZE = 0.55;

/**
 * DIRECTION_CHEVRON_OPACITY is the base icon-opacity the direction chevrons paint
 * at. Below full so the arrows read as a refined accent over the route rather than
 * a hard mask: the dark halo on the sprite carries the contrast, not full opacity.
 * The emphasis fold multiplies this base by the line-keyed opacity, so an unfocused
 * route's chevrons dim proportionally from this value rather than from 1.
 */
export const DIRECTION_CHEVRON_OPACITY = 0.8;

/**
 * DIRECTION_FLOW_WIDTH is the line-width (pixels) of the animated flow. Thin so the
 * moving white dashes read as particles streaming along the route rather than a
 * second solid line beside the base itinerary line.
 */
const DIRECTION_FLOW_WIDTH = 2;

/**
 * DIRECTION_FLOW_FPS is the cadence the flow animator steps its dash sequence at.
 * The flow reads as a calm, smooth drift far below 60 fps; capping at 12 keeps the
 * per-frame `setPaintProperty` cost low while the indicator is on screen.
 */
export const DIRECTION_FLOW_FPS = 12;

/**
 * DIRECTION_FLOW_OPACITY is the base line-opacity the flow paints at. Below full so
 * the moving dashes layer over the base itinerary line as an accent rather than
 * obscuring it; the emphasis walk multiplies this down for unfocused itineraries.
 */
const DIRECTION_FLOW_OPACITY = 0.6;

/**
 * DIRECTION_FLOW_STEPS is the number of frames in one loop of the flowing-dash
 * animation. The animator steps through {@link flowDashSequence} at this resolution;
 * a higher count is smoother motion at a higher per-loop cost. 8 reads as
 * continuous flow at {@link DIRECTION_FLOW_FPS}.
 */
const DIRECTION_FLOW_STEPS = 8;

/**
 * DIRECTION_FLOW_DASH and DIRECTION_FLOW_GAP are the lit dash and the dark gap (in
 * line-widths) of one flow segment. A short dash with a much longer gap (here the gap
 * is over 8x the dash) reads as a small, clearly-separated particle drifting forward
 * rather than a marching solid line.
 */
const DIRECTION_FLOW_DASH = 0.6;
const DIRECTION_FLOW_GAP = 5;

/**
 * DIRECTION_SOURCE is the single GeoJSON source id the edit-view direction overlay
 * stands its line up under, and DIRECTION_FLOW_LAYER / DIRECTION_CHEVRON_LAYER are
 * the two layers it feeds: the animated flow line and the static chevron symbols.
 * Held as module constants so the add + clear + replay paths reference one id each
 * and a rename cannot drift them apart, exactly as ItineraryPreviewLayer holds its
 * ids.
 */
const DIRECTION_SOURCE = "itinerary-direction-source";
const DIRECTION_FLOW_LAYER = "itinerary-direction-flow";
const DIRECTION_CHEVRON_LAYER = "itinerary-direction-chevron";

/**
 * LINE_GEOMETRY_FILTER keeps the flow and chevron layers to the source's line, whatever else
 * the source comes to hold.
 */
const LINE_GEOMETRY_FILTER: FilterSpecification = ["==", ["geometry-type"], "LineString"];

/**
 * directionChevronLayout builds the shared symbol `layout` for a direction-chevron
 * layer, used by BOTH the tile-view layer (in overlayRenderer) and the edit-view
 * layer (DirectionArrowLayer) so the two render the identical arrows. The chevrons
 * are placed along the line at a fixed spacing and rotated to the line tangent in
 * vertex order, so they point start→end. `icon-keep-upright:false` lets the +x
 * sprite rotate freely to the tangent (upright would force it to flip on
 * downhill-running segments, breaking the direction read); `icon-allow-overlap`
 * false + `icon-ignore-placement` false let MapLibre's collision detection thin the
 * arrows where routes crowd rather than stamping a solid mass.
 */
export const directionChevronLayout = (): NonNullable<SymbolLayerSpecification["layout"]> => ({
  "icon-allow-overlap": false,
  "icon-ignore-placement": false,
  "icon-image": DIRECTION_ARROW_IMAGE_ID,
  "icon-keep-upright": false,
  "icon-rotation-alignment": "map",
  "icon-size": DIRECTION_CHEVRON_ICON_SIZE,
  "symbol-placement": "line",
  "symbol-spacing": DIRECTION_CHEVRON_SPACING,
});

/**
 * flowDashSequence precomputes the `line-dasharray` patterns the animator steps through to make
 * the flow stream forward: one short lit dash per cycle, starting one equal stride further along
 * the line at each step.
 *
 * MapLibre reads a dasharray as drawn, dark, drawn, dark: the entries at even indexes are lit
 * and the entries at odd indexes are gaps. So every pattern here holds four entries, and its
 * even entries sum to `DIRECTION_FLOW_DASH` while its odd entries sum to `DIRECTION_FLOW_GAP`:
 * the line is lit for the short run and dark for the long one, which is what reads as a
 * particle. The reverse, the short run in an odd position, is a line broken by a notch.
 *
 * Every pattern sums to one cycle (dash plus gap), so the period is stable and only the phase
 * moves. The stride is the cycle over the step count, so the wrap from the last step back to the
 * first is a stride like the others and the loop has no stutter.
 *
 * Pure: derived from the dash, gap and step constants alone.
 *
 * @returns One pattern per step, in the order the animator plays them. Step 0 opens on the lit
 * dash and is the seed a layer paints with before the animator runs.
 */
export const flowDashSequence = (): number[][] => {
  const cycle = DIRECTION_FLOW_DASH + DIRECTION_FLOW_GAP;
  const steps: number[][] = [];

  for (let step = 0; step < DIRECTION_FLOW_STEPS; step += 1) {
    // How far into the cycle the lit dash starts at this step.
    const lead = (cycle * step) / DIRECTION_FLOW_STEPS;

    if (lead <= DIRECTION_FLOW_GAP) {
      // A drawn run of no length, the dark lead, the lit dash, the rest of the gap.
      steps.push([0, lead, DIRECTION_FLOW_DASH, DIRECTION_FLOW_GAP - lead]);

      continue;
    }

    // The dash runs past the end of the cycle: its tail opens the pattern and its head closes
    // it, with the whole gap between them and a dark run of no length after the head.
    steps.push([lead - DIRECTION_FLOW_GAP, DIRECTION_FLOW_GAP, cycle - lead, 0]);
  }

  return steps;
};

/**
 * FLOW_DASH_SEQUENCE is the one precomputed sequence shared by the layer seed paint
 * and the animator, so the layer paints with the same step-0 pattern the animator
 * continues from rather than re-deriving it.
 */
const FLOW_DASH_SEQUENCE = flowDashSequence();

/**
 * FLOW_SEED_DASH is step-0 of the precomputed sequence: the dash pattern a flow
 * layer paints with until the animator steps it. Resolved with a fallback so the
 * value is a concrete `number[]` (the sequence is always non-empty, but the indexed
 * read is narrowed defensively), and copied so the layer never holds a reference into
 * the shared sequence.
 */
const FLOW_SEED_DASH: number[] = [...(FLOW_DASH_SEQUENCE[0] ?? [])];

/**
 * flowLineBasePaint builds the static paint for a direction-flow line layer: the
 * white thin line, its base opacity, and the seed dash pattern (the animator's
 * step-0). Shared by the tile-view and edit-view flow layers so both seed
 * identically before the animator takes over the `line-dasharray`. The return is
 * typed as MapLibre's line paint so the seed dash stays a mutable `number[]` the SDK
 * accepts; each call copies the dash so a layer never aliases the shared seed.
 */
export const flowLineBasePaint = (): NonNullable<LineLayerSpecification["paint"]> => ({
  "line-color": "#ffffff",
  "line-dasharray": [...FLOW_SEED_DASH],
  "line-opacity": DIRECTION_FLOW_OPACITY,
  "line-width": DIRECTION_FLOW_WIDTH,
});

/**
 * lineFromSegmentDraft resolves the coordinate line a segment edit's direction
 * indicator should follow: the routed curve when the directions engine has resolved
 * one (so the chevrons + flow sit on the visible routed line), else the editable
 * handle vias (the freehand linestring vertices, or the directions vias mid-reroute
 * before a route resolves). Returns `[]` when fewer than two coordinates are
 * available, since a single point cannot carry a direction. The caller clears the
 * overlay then. SegmentRoute.geometry is a plain LineString, so its coordinates are
 * read directly (no GeometryCollection unwrap here).
 */
export const lineFromSegmentDraft = (draft: SegmentDraft): Position[] => {
  const coords = draft.route?.geometry.coordinates ?? draft.vias;
  if (coords.length < 2) {
    return [];
  }

  return coords;
};

/**
 * lineFeatureCollection wraps a coordinate line in the single-feature collection the
 * direction source holds. The flow + chevron layers both filter to LineString, so
 * the one source feeds both.
 */
const lineFeatureCollection = (coordinates: Position[]): FeatureCollection => ({
  features: [
    {
      geometry: { coordinates, type: "LineString" },
      properties: {},
      type: "Feature",
    },
  ],
  type: "FeatureCollection",
});

/**
 * DirectionArrowLayer renders the direction indicator for a LIVE segment edit: the
 * animated flow line + the static chevrons following the draft geometry as the user
 * drags vias or vertices. A persisted itinerary draws its indicator through the
 * always-on tiles (overlayRenderer's synthetic layers); an in-edit segment has no
 * tile copy showing (it is hidden under the editable overlay), so this overlay is
 * its only direction render.
 *
 * It is modeled on ItineraryPreviewLayer so the two share one lifecycle by
 * construction: it owns ONE GeoJSON source feeding a fixed set of layers, `apply`
 * upserts via `setData` (lazily adding the source + layers the first time), `clear`
 * removes them idempotently, and `replay` re-adds + re-seeds the last line onto a
 * freshly-loaded style so a base-map switch mid-edit survives. The flow layer is
 * added before the chevron layer so the chevrons sit on top. The animated
 * `line-dasharray` is owned by the shared DirectionFlowAnimator, not this class:
 * `flowLayerId` exposes the flow layer id so the client registers it.
 *
 * Every write lands on the style as it stands, so a caller holds `apply` and `clear` for a style
 * that can take a source: a style a base-map switch or a returning WebGL context brings refuses
 * one until it has loaded. The client holds them behind its events' `afterStyleLoad`.
 *
 * Both layers take the CHROME rank through the shared placement seam. They belong
 * to the edit in progress rather than to the map's content, so a POI overlay
 * toggled on mid-drag must not land over them, which is exactly what an unranked
 * layer invites, since anchoring returns "add on top" when it finds nothing ranked
 * above and the next ranked add therefore lands over it.
 */
export class DirectionArrowLayer {
  private lastLine: Position[] | null = null;

  constructor(
    private readonly map: MapLibreMap,
    private readonly placement: LayerPlacement,
  ) {}

  apply(coordinates: Position[]): void {
    this.lastLine = coordinates;

    const data = lineFeatureCollection(coordinates);

    const existing = this.map.getSource(DIRECTION_SOURCE);
    if (isGeoJsonSource(existing)) {
      // setData on a GeoJSON source replaces the rendered line in place without a
      // remove/re-add, so the indicator follows the drag with no flicker.
      existing.setData(data);

      return;
    }

    // First paint: stand the source + the flow and chevron layers up. The chevron sprite id is the
    // fixed DIRECTION_ARROW_IMAGE_ID the missing-image resolver (and the construct-time prebake)
    // answers, so no parallel sprite system lives here.
    this.map.addSource(DIRECTION_SOURCE, { data, type: "geojson" });

    // The flow line layer is added first so the chevron symbols draw on top of it.
    // Its line-dasharray seeds from the animator's step-0; the animator continues
    // stepping it once the client registers this layer.
    this.placement.addLayerOrdered(
      {
        filter: LINE_GEOMETRY_FILTER,
        id: DIRECTION_FLOW_LAYER,
        paint: { ...flowLineBasePaint() },
        source: DIRECTION_SOURCE,
        type: "line",
      },
      LayerRank.CHROME,
    );

    // The chevron symbol layer stamps the direction arrows along the line. It
    // shares directionChevronLayout with the tile-view layer so the live and
    // persisted indicators are identical, and seeds the subtle base icon-opacity so
    // the arrows read as a refined accent rather than a hard mask.
    this.placement.addLayerOrdered(
      {
        filter: LINE_GEOMETRY_FILTER,
        id: DIRECTION_CHEVRON_LAYER,
        layout: { ...directionChevronLayout() },
        paint: { "icon-opacity": DIRECTION_CHEVRON_OPACITY },
        source: DIRECTION_SOURCE,
        type: "symbol",
      },
      LayerRank.CHROME,
    );
  }

  clear(): void {
    // Remove the layers before the source: MapLibre rejects removing a source still
    // referenced by a layer. Each id goes through the registry, which removes the
    // layer if it is there and drops its rank either way, so a cleared indicator
    // stops anchoring later inserts and a clear with nothing on screen (a clear
    // before any apply, a double clear) is a no-op.
    for (const layerId of [DIRECTION_FLOW_LAYER, DIRECTION_CHEVRON_LAYER]) {
      this.placement.forgetLayerRank(layerId);
    }

    if (this.map.getSource(DIRECTION_SOURCE)) {
      this.map.removeSource(DIRECTION_SOURCE);
    }

    this.lastLine = null;
  }

  /**
   * replay re-adds the overlay after a base-map switch has wiped the style. The last
   * known line is re-applied; a no-op when no line is held. It is invoked from the
   * same post-style-load path that replays the itinerary preview and the edit
   * engines. Capture, null out, re-apply: the source guard in `apply` would skip the
   * re-add otherwise, since the style reload tore the source down but the field still
   * remembers the last line, the same posture ItineraryPreviewLayer.replay takes.
   */
  replay(): void {
    if (!this.lastLine) {
      return;
    }

    const line = this.lastLine;
    this.lastLine = null;
    this.apply(line);
  }

  /**
   * forgetLine drops the line {@link replay} would draw again, and writes nothing to the map. A
   * caller that holds its `clear` for a style still loading forgets the line at once, so the
   * replay on that style draws nothing of an edit that has ended.
   */
  forgetLine(): void {
    this.lastLine = null;
  }

  /**
   * flowLayerId returns the flow line layer's id so the client registers it with the
   * shared DirectionFlowAnimator (and unregisters it on edit teardown). The animated
   * `line-dasharray` is driven by the animator, not this class, so the two stay in
   * sync through this one id.
   */
  flowLayerId(): string {
    return DIRECTION_FLOW_LAYER;
  }
}

/**
 * DirectionFlowAnimator steps every registered direction-flow layer's `line-dasharray` so the
 * dashes stream forward, from one animation-frame loop ({@link FrameLoopEngine}). The live
 * segment edit registers its one transient flow layer here; the always-on tile overview shows
 * direction through static chevron symbols alone and registers no flow, so an idle map induces
 * no per-frame repaint.
 *
 * The loop is throttled to {@link DIRECTION_FLOW_FPS} on the frames' own timestamps, pauses fully
 * whenever no layer is registered or the document is hidden, and never starts for a user who
 * asked for reduced motion, so a registered layer holds its static seed dash. Each step skips a
 * layer that is absent or whose `[minzoom, maxzoom]` excludes the current zoom, so at far zoom
 * it writes nothing and induces no repaint. It only ever writes to registered synthetic flow
 * layers, never the base itinerary line layers, so it cannot conflict with the edit-styling
 * `line-dasharray` the overlay paints on the base lines.
 *
 * The frames and the motion preference are injected so a test drives them, and default to the
 * browser's own.
 */
export class DirectionFlowAnimator {
  private readonly layerIds = new Set<string>();
  private readonly sequence = flowDashSequence();
  private step = 0;
  private readonly loop: FrameLoopEngine;

  constructor(
    private readonly map: MapLibreMap,
    scheduler?: FrameScheduler,
    prefersReducedMotion?: () => boolean,
  ) {
    this.loop = new FrameLoopEngine(
      () => this.advance(),
      () => this.layerIds.size > 0,
      { fps: DIRECTION_FLOW_FPS, prefersReducedMotion, scheduler },
    );
  }

  /**
   * register adds a flow layer id to the animated set and starts the loop if it was
   * idle. Idempotent: registering an already-registered id is a no-op beyond the set
   * insert. A registration while the tab is hidden records the id but leaves the loop
   * paused until the tab returns.
   */
  register(layerId: string): void {
    this.layerIds.add(layerId);
    this.loop.ensure();
  }

  /**
   * unregister drops a flow layer id from the animated set and stops the loop when
   * the set empties, so the animator induces no repaints once nothing is on screen.
   * Idempotent.
   */
  unregister(layerId: string): void {
    this.layerIds.delete(layerId);
    if (this.layerIds.size === 0) {
      this.loop.stop();
    }
  }

  /**
   * dispose stops the loop and detaches the visibility listener, so a map teardown
   * leaves no rAF scheduled and no listener leaked. After dispose the animator
   * accepts no further frames even if a stray register lands.
   */
  dispose(): void {
    this.loop.dispose();
    this.layerIds.clear();
  }

  private advance(): void {
    this.step = (this.step + 1) % this.sequence.length;
    const dash = this.sequence[this.step];

    for (const layerId of this.layerIds) {
      const layer = this.map.getLayer(layerId);
      // Skip a layer that is gone (torn down between register and this tick) or whose
      // zoom range excludes the current zoom: at far zoom the indicator is hidden, so
      // writing its dasharray would force a needless repaint.
      if (!layer) {
        continue;
      }

      const zoom = this.map.getZoom();
      const minzoom = layer.minzoom ?? 0;
      const maxzoom = layer.maxzoom ?? 24;
      if (zoom < minzoom || zoom > maxzoom) {
        continue;
      }

      this.map.setPaintProperty(layerId, "line-dasharray", dash);
    }
  }
}
