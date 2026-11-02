import type { Feature, FeatureCollection, Geometry, Position } from "geojson";
import type {
  AddLayerObject,
  ExpressionSpecification,
  FilterSpecification,
  GeoJSONSource,
  Map as MapLibreMap,
} from "maplibre-gl";

import type { MapEventEngine } from "../../compose/engines/events.js";
import type { LayerPlacement } from "../../editing/rules/placement.js";
import { LayerRank } from "../../layers/rules/order.js";
import type { PeerDraftEntity, PeerDraftKind } from "../rules/contract.js";
import { FrameLoopEngine, type FrameScheduler } from "./frameLoop.js";

// The source/layer id namespace for peer-draft ghosts. Each entity owns one
// geojson source and a small set of type-specific layers under this prefix, so a
// ghost is added, updated, and cleared in isolation and never collides with the
// tile overlays or another peer's ghost.
const PEER_DRAFT_PREFIX = "peer-draft";

// The segment/zone ghost reads as a LIVE, owned, in-progress edit: a soft blurred
// halo beneath a solid core in the peer's color, so a collaborator's in-flight line
// looks energized. A dashed stroke is deliberately avoided: a dash reads as
// inactive/planned/deleted, breaks up at low zoom, and fights the direction arrows
// on itinerary lines. The halo width sits well outside the core so the aura shows;
// the core carries the crisp stroke.
const PEER_DRAFT_CORE_WIDTH = 4;
const PEER_DRAFT_CORE_OPACITY = 0.95;
const PEER_DRAFT_HALO_WIDTH = PEER_DRAFT_CORE_WIDTH + 8;
const PEER_DRAFT_HALO_BLUR = 4;

// The halo breathes between these opacities on the shared pulse loop so the line
// visibly lives while the peer drags. The mid is the static value held under reduced
// motion, and the seed the layer paints with before the loop's first tick.
const PEER_DRAFT_HALO_OPACITY_MIN = 0.14;
const PEER_DRAFT_HALO_OPACITY_MAX = 0.34;
const PEER_DRAFT_HALO_OPACITY_MID = (PEER_DRAFT_HALO_OPACITY_MIN + PEER_DRAFT_HALO_OPACITY_MAX) / 2;

// The endpoint puck marks the draft's LEADING vertex (the last coordinate) so the
// eye tracks where the peer is pulling. Peer-color fill with a white ring keeps it
// legible over any base map.
const PEER_DRAFT_PUCK_RADIUS = 5;
const PEER_DRAFT_PUCK_STROKE_WIDTH = 2;
const PEER_DRAFT_STROKE_COLOR = "#ffffff";

// The peer's name label rides above the puck when the active style exposes glyphs
// (white text in a peer-color halo). Without glyphs there is no label layer: the
// puck stands alone rather than shipping empty glyph boxes. The offset is in ems and
// negative-y so the bottom-anchored label floats over the puck. The text reads from
// the endpoint feature's `label` property so an in-place setData refreshes the name.
const PEER_DRAFT_LABEL_TEXT_COLOR = "#ffffff";
const PEER_DRAFT_LABEL_TEXT_SIZE = 12;
const PEER_DRAFT_LABEL_HALO_WIDTH = 1.5;
const PEER_DRAFT_LABEL_PROPERTY = "label";
const PEER_DRAFT_LABEL_OFFSET: [number, number] = [0, -0.9];
const PEER_DRAFT_LABEL_TEXT_FIELD: ExpressionSpecification = ["get", PEER_DRAFT_LABEL_PROPERTY];

// The zone ghost tints its area faintly so the terrain stays legible through it,
// under the same glow outline the segment carries.
const PEER_DRAFT_ZONE_FILL_OPACITY = 0.12;

// The waypoint ghost is a solid peer-color ring (white stroke) under a concentric
// halo whose radius grows and opacity fades on the shared pulse, a gentle sonar so
// the point reads as a live drop. The mids are the wave=0.5 values held static under
// reduced motion.
const PEER_DRAFT_RING_RADIUS = 6;
const PEER_DRAFT_RING_OPACITY = 0.95;
const PEER_DRAFT_RING_STROKE_WIDTH = 2;
const PEER_DRAFT_RING_HALO_RADIUS_MIN = 8;
const PEER_DRAFT_RING_HALO_RADIUS_MAX = 16;
const PEER_DRAFT_RING_HALO_RADIUS_MID =
  (PEER_DRAFT_RING_HALO_RADIUS_MIN + PEER_DRAFT_RING_HALO_RADIUS_MAX) / 2;
const PEER_DRAFT_RING_HALO_OPACITY_MIN = 0.1;
const PEER_DRAFT_RING_HALO_OPACITY_MAX = 0.35;
const PEER_DRAFT_RING_HALO_OPACITY_MID =
  (PEER_DRAFT_RING_HALO_OPACITY_MIN + PEER_DRAFT_RING_HALO_OPACITY_MAX) / 2;
const PEER_DRAFT_RING_HALO_BLUR = 0.4;

// The pulse period and its write cadence. One full breathe every ~1.4s reads as calm
// and alive; 30fps is smooth for an opacity/radius ramp while keeping the per-frame
// setPaintProperty cost low. The loop only runs while a ghost is on screen, the tab
// is visible, and reduced-motion is off.
const PEER_DRAFT_PULSE_PERIOD_MS = 1400;
const PEER_DRAFT_PULSE_FPS = 30;

// The layer suffixes a ghost of any family can carry, so teardown removes whatever a
// prior render added without tracking the exact subset a given kind stood up.
const PEER_DRAFT_LAYER_SUFFIXES = ["-halo", "-core", "-fill", "-puck", "-label"] as const;

// The endpoint puck + label ride a geometry-type filter so they paint only on the
// source's endpoint Point feature, not on every vertex of the line the same source
// carries (a circle/symbol layer would otherwise stamp one per vertex), as the direction
// overlay's own geometry-type filter does.
const PEER_DRAFT_POINT_FILTER: FilterSpecification = ["==", ["geometry-type"], "Point"];

/**
 * GhostGeometry is the render family a peer draft's geometry falls into: a `line`
 * (segment), a `polygon` (zone), or a `point` (waypoint), each with its own layer
 * stack. An unsupported geometry (a bare GeometryCollection) maps to null and renders
 * nothing.
 */
type GhostGeometry = "line" | "polygon" | "point";

/**
 * PeerDraftState is the geometry + color + label one peer ghost currently renders,
 * held so a base-map / terrain switch (which wipes the style) can replay every ghost
 * onto the fresh style the way the tile overlays replay.
 */
interface PeerDraftState {
  color: string;
  geometry: Geometry;
  /** The kind of the entity the ghost stands for, which fixes the family it is drawn in. */
  kind: PeerDraftKind;
  label: string | undefined;
}

/**
 * ghostFamilies is the render family each entity kind is drawn in: a segment is a line, a
 * waypoint a point and a zone a polygon. A geometry of another family does not fit its entity
 * and is skipped, which is also what keeps a ghost's layers of one family for its whole life.
 */
const ghostFamilies: Readonly<Record<PeerDraftKind, GhostGeometry>> = {
  segment: "line",
  waypoint: "point",
  zone: "polygon",
};

/**
 * ghostGeometryOf classifies a geometry into its render family, or null when the kind
 * carries no ghost shape.
 */
const ghostGeometryOf = (type: Geometry["type"]): GhostGeometry | null => {
  switch (type) {
    case "LineString":
    case "MultiLineString":
      return "line";

    case "Polygon":
    case "MultiPolygon":
      return "polygon";

    case "Point":
    case "MultiPoint":
      return "point";

    default:
      return null;
  }
};

/**
 * drawnFamilyOf answers the render family a held draft is drawn in, or null when it is skipped:
 * its geometry carries no ghost shape, or is of another family than its entity's kind takes.
 *
 * It is the one reading of the rule the render, the pulse and its loop share, so a ghost that
 * is not on screen is never one the loop runs for.
 */
const drawnFamilyOf = (state: PeerDraftState): GhostGeometry | null => {
  const family = ghostGeometryOf(state.geometry.type);

  return family === ghostFamilies[state.kind] ? family : null;
};

/**
 * leadingVertex is the draft's last coordinate: the vertex a segment's endpoint puck
 * + label track as the peer pulls the line. Only a line carries one; a polygon or
 * point returns null (no puck). MultiLineString reads the last vertex of its last
 * line.
 */
const leadingVertex = (geometry: Geometry): Position | null => {
  if (geometry.type === "LineString") {
    return geometry.coordinates.at(-1) ?? null;
  }

  if (geometry.type === "MultiLineString") {
    return geometry.coordinates.at(-1)?.at(-1) ?? null;
  }

  return null;
};

/**
 * ghostFeatureCollection wraps a ghost's geometry (plus, for a line, an endpoint
 * Point at its leading vertex carrying the peer label) in the one FeatureCollection
 * the ghost's source holds. Bundling the endpoint into the same source lets the puck +
 * label ride a geometry-type filter rather than a second source, so an in-place
 * setData moves the line AND its tip together with no source churn.
 */
const ghostFeatureCollection = (
  geometry: Geometry,
  label: string | undefined,
): FeatureCollection => {
  const features: Feature[] = [{ geometry, properties: {}, type: "Feature" }];

  const tip = leadingVertex(geometry);
  if (tip) {
    features.push({
      geometry: { coordinates: tip, type: "Point" },
      properties: { [PEER_DRAFT_LABEL_PROPERTY]: label ?? "" },
      type: "Feature",
    });
  }

  return { features, type: "FeatureCollection" };
};

/**
 * peerDraftPulseWave maps a timestamp to the [0, 1] breathe phase the ghosts pulse on:
 * a raised cosine over {@link PEER_DRAFT_PULSE_PERIOD_MS} that eases in and out at
 * both extremes (0 at the trough, 1 at the crest). PURE and time-absolute (no start
 * offset): the loop is periodic, so any phase is a valid start, and it is unit-tested
 * directly the way the direction flow sequence is. The double modulo keeps the phase
 * non-negative for a defensive negative input.
 */
export const peerDraftPulseWave = (timeMs: number): number => {
  const phase =
    (((timeMs % PEER_DRAFT_PULSE_PERIOD_MS) + PEER_DRAFT_PULSE_PERIOD_MS) %
      PEER_DRAFT_PULSE_PERIOD_MS) /
    PEER_DRAFT_PULSE_PERIOD_MS;

  return 0.5 - 0.5 * Math.cos(2 * Math.PI * phase);
};

/** haloLineOpacity is the segment/zone halo opacity at a breathe phase. */
const haloLineOpacity = (wave: number): number =>
  PEER_DRAFT_HALO_OPACITY_MIN + (PEER_DRAFT_HALO_OPACITY_MAX - PEER_DRAFT_HALO_OPACITY_MIN) * wave;

/** ringHaloRadius is the waypoint halo radius at a breathe phase (grows with the wave). */
const ringHaloRadius = (wave: number): number =>
  PEER_DRAFT_RING_HALO_RADIUS_MIN +
  (PEER_DRAFT_RING_HALO_RADIUS_MAX - PEER_DRAFT_RING_HALO_RADIUS_MIN) * wave;

/** ringHaloOpacity is the waypoint halo opacity at a breathe phase (fades as it expands). */
const ringHaloOpacity = (wave: number): number =>
  PEER_DRAFT_RING_HALO_OPACITY_MAX -
  (PEER_DRAFT_RING_HALO_OPACITY_MAX - PEER_DRAFT_RING_HALO_OPACITY_MIN) * wave;

/**
 * entityKey composes the `"{kind}/{id}"` a peer ghost is tracked under, mirroring the
 * collaboration slice's lock/draft key so a segment ghost and a segment lock share one
 * vocabulary.
 */
const entityKey = (entity: PeerDraftEntity): string => `${entity.kind}/${entity.id}`;

/** sourceId is the geojson source id for one ghost key. */
const sourceId = (key: string): string => `${PEER_DRAFT_PREFIX}-${key}`;

/** candidateLayerIds is every layer id a ghost of any geometry family could carry for one key. */
const candidateLayerIds = (key: string): string[] =>
  PEER_DRAFT_LAYER_SUFFIXES.map((suffix) => `${PEER_DRAFT_PREFIX}-${key}${suffix}`);

/**
 * colorPairs is the (layer id, color property) pairs a ghost of a given family carries,
 * so a holder change recolors exactly the layers that exist in place. The halo, core,
 * puck, fill, and label each keep the ghost hue on the property their layer type reads.
 */
const colorPairs = (
  geometry: GhostGeometry,
  base: string,
): [string, "line-color" | "circle-color" | "fill-color" | "text-halo-color"][] => {
  switch (geometry) {
    case "line":
      return [
        [`${base}-halo`, "line-color"],
        [`${base}-core`, "line-color"],
        [`${base}-puck`, "circle-color"],
        [`${base}-label`, "text-halo-color"],
      ];

    case "polygon":
      return [
        [`${base}-fill`, "fill-color"],
        [`${base}-halo`, "line-color"],
        [`${base}-core`, "line-color"],
      ];

    case "point":
      return [
        [`${base}-halo`, "circle-color"],
        [`${base}-core`, "circle-color"],
      ];
  }
};

/**
 * layerSpecs builds the layer stack for a ghost geometry family, bottom-to-top so the
 * array order IS the draw order:
 * - line (segment): a blurred halo, a solid core above it, an endpoint puck at the
 *   leading vertex. The peer-name label rides on top, added separately by
 *   reconcileLabel when the style exposes glyphs.
 * - polygon (zone): a tinted fill, then the same halo + core outline over it.
 * - point (waypoint): a pulsing halo ring under a solid ring with a white stroke.
 * The halo's animated property is seeded to its static mid so the first paint is
 * correct before the pulse loop's first tick (and stays correct under reduced motion).
 * NO layer carries a line-dasharray: the glow, not a dash, signals a live edit.
 */
const layerSpecs = (
  geometry: GhostGeometry,
  base: string,
  source: string,
  color: string,
): AddLayerObject[] => {
  switch (geometry) {
    case "line":
      return [
        {
          id: `${base}-halo`,
          layout: { "line-cap": "round", "line-join": "round" },
          paint: {
            "line-blur": PEER_DRAFT_HALO_BLUR,
            "line-color": color,
            "line-opacity": PEER_DRAFT_HALO_OPACITY_MID,
            "line-width": PEER_DRAFT_HALO_WIDTH,
          },
          source,
          type: "line",
        },
        {
          id: `${base}-core`,
          layout: { "line-cap": "round", "line-join": "round" },
          paint: {
            "line-color": color,
            "line-opacity": PEER_DRAFT_CORE_OPACITY,
            "line-width": PEER_DRAFT_CORE_WIDTH,
          },
          source,
          type: "line",
        },
        {
          filter: PEER_DRAFT_POINT_FILTER,
          id: `${base}-puck`,
          paint: {
            "circle-color": color,
            "circle-radius": PEER_DRAFT_PUCK_RADIUS,
            "circle-stroke-color": PEER_DRAFT_STROKE_COLOR,
            "circle-stroke-width": PEER_DRAFT_PUCK_STROKE_WIDTH,
          },
          source,
          type: "circle",
        },
      ];

    case "polygon":
      return [
        {
          id: `${base}-fill`,
          paint: { "fill-color": color, "fill-opacity": PEER_DRAFT_ZONE_FILL_OPACITY },
          source,
          type: "fill",
        },
        {
          id: `${base}-halo`,
          layout: { "line-cap": "round", "line-join": "round" },
          paint: {
            "line-blur": PEER_DRAFT_HALO_BLUR,
            "line-color": color,
            "line-opacity": PEER_DRAFT_HALO_OPACITY_MID,
            "line-width": PEER_DRAFT_HALO_WIDTH,
          },
          source,
          type: "line",
        },
        {
          id: `${base}-core`,
          layout: { "line-cap": "round", "line-join": "round" },
          paint: {
            "line-color": color,
            "line-opacity": PEER_DRAFT_CORE_OPACITY,
            "line-width": PEER_DRAFT_CORE_WIDTH,
          },
          source,
          type: "line",
        },
      ];

    case "point":
      return [
        {
          id: `${base}-halo`,
          paint: {
            "circle-blur": PEER_DRAFT_RING_HALO_BLUR,
            "circle-color": color,
            "circle-opacity": PEER_DRAFT_RING_HALO_OPACITY_MID,
            "circle-radius": PEER_DRAFT_RING_HALO_RADIUS_MID,
          },
          source,
          type: "circle",
        },
        {
          id: `${base}-core`,
          paint: {
            "circle-color": color,
            "circle-opacity": PEER_DRAFT_RING_OPACITY,
            "circle-radius": PEER_DRAFT_RING_RADIUS,
            "circle-stroke-color": PEER_DRAFT_STROKE_COLOR,
            "circle-stroke-width": PEER_DRAFT_RING_STROKE_WIDTH,
          },
          source,
          type: "circle",
        },
      ];
  }
};

/**
 * labelLayerSpec is the symbol layer that stamps the peer's name above the endpoint
 * puck: white text in a peer-color halo, offset up and anchored at its bottom so it
 * floats over the puck. It reads its text from the endpoint feature's `label` property
 * (so an in-place setData updates the name), scoped by the same point filter as the
 * puck, and is added only when the active style exposes glyphs.
 */
const labelLayerSpec = (base: string, source: string, color: string): AddLayerObject => ({
  filter: PEER_DRAFT_POINT_FILTER,
  id: `${base}-label`,
  layout: {
    "text-allow-overlap": true,
    "text-anchor": "bottom",
    "text-field": PEER_DRAFT_LABEL_TEXT_FIELD,
    "text-ignore-placement": true,
    "text-offset": PEER_DRAFT_LABEL_OFFSET,
    "text-size": PEER_DRAFT_LABEL_TEXT_SIZE,
  },
  paint: {
    "text-color": PEER_DRAFT_LABEL_TEXT_COLOR,
    "text-halo-color": color,
    "text-halo-width": PEER_DRAFT_LABEL_HALO_WIDTH,
  },
  source,
  type: "symbol",
});

/**
 * PeerDraftLayer owns the read-only render of collaborators' in-flight edits: the
 * ghost each peer's drag paints on every OTHER viewer's map. It is a plain GeoJSON
 * overlay that NEVER arms TerraDraw: the local user cannot grab a peer's ghost, it only
 * shows what the peer is drawing. Unlike the single-slot SearchHighlightLayer it
 * manages MANY ghosts at once (one per entity, keyed `"{kind}/{id}"`), each on its own
 * source + type-appropriate layers so a segment's glow line, a waypoint's ring, and a
 * zone's outline coexist without interfering.
 *
 * Each ghost renders as a live, owned edit rather than a dashed line: a segment is a
 * blurred halo under a solid core with an endpoint puck (and, when the style exposes
 * glyphs, a name label) tracking the leading vertex; a zone tints its fill under the
 * same glow outline; a waypoint is a solid ring under a pulsing halo. One animation-frame
 * loop ({@link FrameLoopEngine}) breathes every ghost's halo: it starts when the first ghost
 * mounts, pauses fully when the last is removed or the tab hides, never starts for a user who
 * prefers reduced motion (the halo holds its static mid), and cancels on dispose so nothing
 * leaks.
 *
 * It holds the requested ghosts in a map so a base-map / terrain switch (which wipes
 * the style) can replay them onto the fresh style, the same durability the tile
 * overlays get through their own replay. Every write is gated on afterStyleLoad so a
 * set landing mid style-swap attaches to the style that survives.
 *
 * Every ghost layer takes the CHROME rank through the shared placement seam. A ghost is
 * somebody's live edit, so a POI overlay or an itinerary mounting during the drag must
 * not land over it, which is exactly what an unranked layer invites, since anchoring
 * returns "add on top" when it finds nothing ranked above and the next ranked add
 * therefore lands over it.
 */
export class PeerDraftLayer {
  // The ghosts currently requested, keyed "{kind}/{id}" → geometry + color + label. The
  // source of truth a style-reload replay re-renders from, and the set the pulse loop
  // breathes.
  private readonly drafts = new Map<string, PeerDraftState>();
  // The breathe loop, running while a held draft is drawn, the document shows and the user
  // allows motion.
  private readonly pulse: FrameLoopEngine;

  constructor(
    private readonly map: MapLibreMap,
    private readonly placement: LayerPlacement,
    private readonly events: MapEventEngine,
    scheduler?: FrameScheduler,
    prefersReducedMotion?: () => boolean,
  ) {
    this.pulse = new FrameLoopEngine(
      (timeMs) => this.applyPulse(peerDraftPulseWave(timeMs)),
      () => this.hasDrawnDraft(),
      { fps: PEER_DRAFT_PULSE_FPS, prefersReducedMotion, scheduler },
    );
  }

  /**
   * set renders (or updates in place) the ghost for one entity in the peer's color,
   * with an optional name `label` painted at the leading vertex when the style exposes
   * glyphs. Calling it again for the same entity moves the ghost without tearing its
   * layers down (a dragging ghost never thrashes frame to frame). Gated on
   * afterStyleLoad so it lands on the live style, and it starts the shared pulse loop
   * if this is the first ghost on screen.
   *
   * A ghost is drawn in the family its entity's kind takes: a segment as a line (a LineString
   * or MultiLineString), a waypoint as a point (a Point or MultiPoint), a zone as a polygon (a
   * Polygon or MultiPolygon). A geometry of another family, or one with no ghost shape (a
   * GeometryCollection), is skipped: nothing is drawn for it, the ghost the entity had on
   * screen is removed, and the pulse loop stops when no other ghost is on screen. The entity
   * is drawn again by the next call that hands it a geometry of its kind.
   *
   * @param entity The entity the ghost stands for. Its `kind` fixes the family of geometry
   * the ghost is drawn from.
   * @param geometry The peer's draft, in GeoJSON.
   * @param color The peer's colour, which every layer of the ghost is painted in.
   * @param label The peer's name, drawn at the leading vertex of a segment's ghost.
   */
  set(entity: PeerDraftEntity, geometry: Geometry, color: string, label?: string): void {
    const key = entityKey(entity);
    const state: PeerDraftState = { color, geometry, kind: entity.kind, label };
    this.drafts.set(key, state);
    this.events.afterStyleLoad(() => this.render(key));
    if (drawnFamilyOf(state) !== null) {
      this.pulse.ensure();

      return;
    }

    // The entity's ghost leaves the screen with this call. If it was the last one there, the
    // loop has nothing left to breathe.
    this.stopPulseIfNothingIsDrawn();
  }

  /**
   * clear removes the ghost for one entity (the collaborator committed, cancelled, or
   * left). Idempotent: clearing an untracked entity is a no-op. Stops the pulse loop
   * when the last ghost on screen leaves, so no rAF is left scheduled.
   */
  clear(entity: PeerDraftEntity): void {
    const key = entityKey(entity);
    if (!this.drafts.delete(key)) {
      return;
    }

    this.events.afterStyleLoad(() => this.teardownKey(key));
    this.stopPulseIfNothingIsDrawn();
  }

  /**
   * clearAll removes every ghost: the reset a collaboration teardown (an itinerary
   * switch, the session's disposal) drives so no peer's ghost lingers into the next
   * document. Stops the pulse loop with them.
   */
  clearAll(): void {
    const keys = [...this.drafts.keys()];
    this.drafts.clear();
    this.pulse.stop();
    this.events.afterStyleLoad(() => {
      for (const key of keys) {
        this.teardownKey(key);
      }
    });
  }

  /**
   * replay re-renders every tracked ghost onto the current style, the seam the client
   * drives inside its style-reload afterStyleLoad block so a base-map / terrain switch
   * does not drop a peer's live ghost. It re-arms the pulse (idempotent) so the breathe
   * resumes on the freshly-added halos.
   */
  replay(): void {
    const keys = [...this.drafts.keys()];
    this.events.afterStyleLoad(() => {
      for (const key of keys) {
        this.render(key);
      }
    });
    this.pulse.ensure();
  }

  /**
   * dispose sweeps every ghost synchronously (not through afterStyleLoad, which may
   * never fire on a torn-down map), stops the pulse loop, and detaches the visibility
   * listener, so a client dispose leaves no orphaned source, layer, scheduled frame, or
   * leaked listener. Idempotent.
   */
  dispose(): void {
    this.pulse.dispose();

    for (const key of this.drafts.keys()) {
      this.teardownKey(key);
    }

    this.drafts.clear();
  }

  private render(key: string): void {
    const state = this.drafts.get(key);
    if (!state) {
      // A set() then clear() coalesced in one tick: the clear won, so tear down.
      this.teardownKey(key);

      return;
    }

    const geometry = drawnFamilyOf(state);
    if (!geometry) {
      // A geometry with no ghost shape (a bare GeometryCollection), or one of another family
      // than its entity's kind (a polygon for a segment), is skipped: neither source nor layer
      // is added, and what a prior render left is cleared.
      this.teardownKey(key);

      return;
    }

    const base = `${PEER_DRAFT_PREFIX}-${key}`;
    const source = sourceId(key);
    const data = ghostFeatureCollection(state.geometry, state.label);

    // Update in place when the source already exists: the geometry FAMILY is stable per
    // entity (the key carries the kind), so the existing layers still match: reset the
    // data, re-assert the color in case the entity changed holder, and reconcile the
    // label layer for a name that resolved after the first frame.
    // The source under a ghost's id is the GeoJSON one this layer added, which is what the
    // type argument states: the registry itself answers any kind of source.
    const existing = this.map.getSource<GeoJSONSource>(source);
    if (existing) {
      existing.setData(data);
      this.applyColor(base, geometry, state.color);
      this.reconcileLabel(base, source, geometry, state.color, state.label);

      return;
    }

    // Fresh add: drop any partial residue, then add the source + its family layers, and
    // the label layer when glyphs + a name are both present.
    this.teardownKey(key);
    this.map.addSource(source, { data, type: "geojson" });
    for (const spec of layerSpecs(geometry, base, source, state.color)) {
      this.placement.addLayerOrdered(spec, LayerRank.CHROME);
    }

    this.reconcileLabel(base, source, geometry, state.color, state.label);
  }

  /**
   * reconcileLabel adds or removes the peer-name label layer to match what the active
   * style + the draft can show: it exists only for a line ghost when the style exposes
   * glyphs AND a non-empty label is set. Owning it here (rather than in layerSpecs) lets
   * a name that resolves a frame after the first draft add the label without rebuilding
   * the source, and a style that carries no glyphs (or a set with no label) drop it,
   * both on the in-place update path, so the render degrades gracefully to the puck
   * alone rather than shipping broken glyph boxes.
   */
  private reconcileLabel(
    base: string,
    source: string,
    geometry: GhostGeometry,
    color: string,
    label: string | undefined,
  ): void {
    const labelId = `${base}-label`;
    const shouldExist = geometry === "line" && this.styleHasGlyphs() && Boolean(label);
    const exists = Boolean(this.map.getLayer(labelId));
    if (shouldExist && !exists) {
      this.placement.addLayerOrdered(labelLayerSpec(base, source, color), LayerRank.CHROME);

      return;
    }

    if (!shouldExist && exists) {
      this.placement.forgetLayerRank(labelId);
    }
  }

  /**
   * styleHasGlyphs reports whether the active style declares a glyphs URL, the precondition for
   * a text label.
   *
   * It reads the address alone through `getGlyphs()`. `getStyle()` writes out every layer and
   * source of the style to answer, and this runs on each update of a ghost, which a dragging
   * peer sends per frame. A map with no style left (a call racing a teardown) answers no
   * glyphs, so the ghost keeps its puck alone and nothing is thrown.
   */
  private styleHasGlyphs(): boolean {
    try {
      const glyphs = this.map.getGlyphs();

      return typeof glyphs === "string" && glyphs.length > 0;
    } catch {
      // A removed map holds no style to read the address from.
      return false;
    }
  }

  /**
   * applyColor re-asserts the ghost's color on whichever of its family layers exist, so
   * an entity whose draft passed from one peer to another (a lock handed over) recolors
   * in place on the next update rather than keeping the old hue.
   */
  private applyColor(base: string, geometry: GhostGeometry, color: string): void {
    for (const [layerId, property] of colorPairs(geometry, base)) {
      if (this.map.getLayer(layerId)) {
        this.map.setPaintProperty(layerId, property, color);
      }
    }
  }

  private teardownKey(key: string): void {
    // Each candidate goes through the registry, which removes the layer if it is there
    // and drops its rank either way, so a ghost that left stops anchoring later
    // inserts, and a teardown for an entity that never rendered is a no-op.
    for (const layerId of candidateLayerIds(key)) {
      this.placement.forgetLayerRank(layerId);
    }

    if (this.map.getSource(sourceId(key))) {
      this.map.removeSource(sourceId(key));
    }
  }

  /**
   * hasDrawnDraft reports whether a held draft is one the layer draws. A draft skipped for its
   * geometry is held, so that a later geometry of its kind is drawn, and is nothing to animate.
   */
  private hasDrawnDraft(): boolean {
    for (const state of this.drafts.values()) {
      if (drawnFamilyOf(state) !== null) {
        return true;
      }
    }

    return false;
  }

  /** stopPulseIfNothingIsDrawn stops the loop once no held draft is on screen. */
  private stopPulseIfNothingIsDrawn(): void {
    if (!this.hasDrawnDraft()) {
      this.pulse.stop();
    }
  }

  /**
   * applyPulse writes the current breathe phase onto every ghost's halo: a line/zone
   * halo animates its line-opacity, a waypoint halo animates its radius (grows) and
   * opacity (fades). Skips a ghost whose halo is absent (torn down between a set and this
   * tick, or mid style-rebuild on a terrain switch), so a tick during the reload window
   * writes nothing.
   */
  private applyPulse(wave: number): void {
    for (const [key, state] of this.drafts) {
      const geometry = drawnFamilyOf(state);
      if (!geometry) {
        continue;
      }

      const halo = `${PEER_DRAFT_PREFIX}-${key}-halo`;
      if (!this.map.getLayer(halo)) {
        continue;
      }

      if (geometry === "point") {
        this.map.setPaintProperty(halo, "circle-radius", ringHaloRadius(wave));
        this.map.setPaintProperty(halo, "circle-opacity", ringHaloOpacity(wave));

        continue;
      }

      this.map.setPaintProperty(halo, "line-opacity", haloLineOpacity(wave));
    }
  }
}
