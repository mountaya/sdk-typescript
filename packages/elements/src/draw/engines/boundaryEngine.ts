import type { Polygon, Position } from "geojson";
import type { Map as MapLibreMap } from "maplibre-gl";
import {
  type GeoJSONStoreFeatures,
  TerraDraw,
  type TerraDrawEventListeners,
  TerraDrawRectangleMode,
  TerraDrawSelectMode,
} from "terra-draw";

import type { MapEventEngine } from "../../compose/engines/events.js";
import {
  attachCursorReassert,
  attachEditHoverCursor,
  type CursorEngine,
  ZONE_CREATE_CURSOR,
} from "../../editing/engines/cursor.js";
import type { BoundaryEditEngine, EmitBoundaryDraft } from "../../editing/rules/engine.js";
import { readEditColor } from "../../editing/rules/positions.js";
import type { BoundaryEditOptions, DraftPhase } from "../../editing/rules/types.js";
import { normalizeBoundingBox } from "../../geo/rules/camera.js";
import { boundingBoxToPolygon } from "../../geo/rules/geometry.js";
import { LONGITUDE_LIMIT } from "../../geo/rules/longitude.js";
import type { BoundingBox } from "../../geo/rules/types.js";
import { notifyListeners } from "../../rules/listeners.js";
import { clampCoordinatePrecision } from "../rules/insertVertex.js";
import {
  addDrawFeature,
  applyHeldWrite,
  type DrawRefusalSubject,
  drawIdStrategy,
  isProgrammaticChange,
  SELECT_MODE,
  updateDrawGeometry,
} from "../rules/terraDrawShared.js";
import { FramedMapLibreAdapter } from "./framedAdapter.js";

/**
 * BOUNDARY_DRAW_MODE_NAME is the mode name TerraDrawRectangleMode registers under —
 * the library's own `mode` property value. Held here so setMode, updateModeOptions,
 * and the seeded feature's `properties.mode` all read one value.
 */
export const BOUNDARY_DRAW_MODE_NAME = "rectangle";

/**
 * The id prefix every TerraDraw-rendered source + layer is namespaced with, so a
 * teardown leaves no orphan layer behind and the prefix never collides with the
 * other authoring families (zones under `td-zone`, segments/waypoints under
 * `td-edit`/`td-waypoint`).
 */
const BOUNDARY_TERRADRAW_PREFIX = "td-boundary";

/**
 * The MapLibre layer id the adapter renders the drawn box's fill on. The adapter
 * names its layers `${prefixId}-${geometryType.toLowerCase()}`, and a rectangle is a
 * Polygon, so the fill lands here. The engine scopes the whole-box grab cursor to it.
 */
const BOUNDARY_FILL_LAYER_ID = `${BOUNDARY_TERRADRAW_PREFIX}-polygon`;

/**
 * The MapLibre layer id the adapter renders every point feature on — here the select
 * mode's four corner handles. The engine layers the drag affordance over it.
 */
const BOUNDARY_VERTEX_LAYER_ID = `${BOUNDARY_TERRADRAW_PREFIX}-point`;

/**
 * BOUNDARY_RING_CORNERS is how many distinct corners an axis-aligned rectangle ring
 * carries. TerraDraw stores the ring closed — five positions, the first repeated last
 * — so the corner reads drop that trailing duplicate.
 */
const BOUNDARY_RING_CORNERS = 4;

/** boundaryRefusal names this engine and its shape in the error for a box TerraDraw refuses. */
const boundaryRefusal: DrawRefusalSubject = { engine: "TerraDrawBoundaryEngine", shape: "box" };

/**
 * BoundaryDrawFactory builds the TerraDraw instance for a boundary edit. It is
 * injected so a unit test can drive the engine's orchestration (the draft seam, the
 * re-rectangling, the cursor handoff) against a fake TerraDraw without a WebGL
 * context, while production passes the real construction. It mirrors
 * {@link ZoneDrawFactory} minus the mode member — a boundary has exactly one
 * primitive, so there is nothing to select between.
 */
export type BoundaryDrawFactory = (config: { map: MapLibreMap; prefixId: string }) => TerraDraw;

/**
 * buildBoundaryDrawMode constructs the draw mode a boundary is authored with: the
 * AXIS-ALIGNED rectangle mode, drawn by pressing at one corner and dragging to the
 * opposite one. Deliberately not the angled variant — a rotated rectangle's extent is
 * strictly larger than the shape the user drew, so the box would silently grow every
 * time it round-tripped through a bbox.
 */
export const buildBoundaryDrawMode = (): TerraDrawRectangleMode => new TerraDrawRectangleMode();

/**
 * buildBoundarySelectFlags builds the TerraDraw select-mode `flags` for a drawn box:
 * the four corners are draggable (so the box resizes from any corner) and the whole
 * feature is draggable (so it can be repositioned wholesale), while midpoints and
 * coordinate deletion stay off — a rectangle has exactly four corners and inserting or
 * removing one would stop being a rectangle.
 *
 * Corner dragging alone is not enough to keep the shape rectangular: TerraDraw moves
 * each coordinate INDEPENDENTLY, so dragging one corner shears the box into a general
 * quad. The engine re-rectangles after every such change (see handleChange), which is
 * what makes this flag set safe to expose. Exported so a unit test pins the contract
 * without constructing a real TerraDraw (which needs a WebGL context).
 */
export const buildBoundarySelectFlags = () => ({
  [BOUNDARY_DRAW_MODE_NAME]: {
    feature: {
      coordinates: { deletable: false, draggable: true, midpoints: false },
      draggable: true,
    },
  },
});

/**
 * defaultBoundaryDrawFactory builds the production TerraDraw for a boundary edit: the
 * MapLibre adapter namespaced by prefixId, a permissive id strategy that accepts the
 * caller's feature id (TerraDraw rejects any non-UUID4 id by default), and the two
 * modes the editor needs — the rectangle draw mode and a select mode whose flags
 * ({@link buildBoundarySelectFlags}) expose draggable corners and a draggable box.
 */
const defaultBoundaryDrawFactory: BoundaryDrawFactory = ({ map, prefixId }) =>
  new TerraDraw({
    adapter: new FramedMapLibreAdapter({ map, prefixId }, { longitude: 0 }),
    idStrategy: drawIdStrategy,
    modes: [
      buildBoundaryDrawMode(),
      new TerraDrawSelectMode({ flags: buildBoundarySelectFlags() }),
    ],
  });

/**
 * ringCorners reads a polygon's outer ring as its distinct corner positions, dropping
 * the closing duplicate. Returns null for anything that is not a four-corner ring —
 * the shape a rectangle mode produces and the only shape this engine manipulates.
 */
const ringCorners = (geometry: Polygon): Position[] | null => {
  const ring = geometry.coordinates[0];
  if (!ring || ring.length !== BOUNDARY_RING_CORNERS + 1) {
    return null;
  }

  return ring.slice(0, BOUNDARY_RING_CORNERS);
};

/**
 * isAxisAlignedRectangle reports whether four corners are the rectangle of their own extent:
 * they span at most two longitudes and two latitudes, and every corner of that extent is one of
 * them. A freshly drawn box and a wholesale drag both satisfy it (a drag adds the same delta to
 * every corner); a single-corner drag does not, which is the case the engine repairs.
 *
 * A box with no width or no height satisfies it too, with its corners meeting in pairs. It has
 * to: the repair writes the rectangle of the extent back, so a ring that already is that
 * rectangle and still read as sheared would be repaired into itself, and each write's own change
 * would ask for the repair again.
 */
const isAxisAlignedRectangle = (corners: Position[]): boolean => {
  const lngs = new Set(corners.map((corner) => corner[0]));
  const lats = new Set(corners.map((corner) => corner[1]));
  if (lngs.size > 2 || lats.size > 2) {
    return false;
  }

  const held = new Set(corners.map((corner) => `${corner[0]}|${corner[1]}`));

  return [...lngs].every((lng) => [...lats].every((lat) => held.has(`${lng}|${lat}`)));
};

/**
 * cornersFromCornerDrag rebuilds the box after ONE corner was dragged out of alignment, and
 * answers its four corners index for index with the ring they were read from. The moved corner
 * and the corner diagonally opposite it (two indices along a four-corner ring) are the box's new
 * extent, so the two edges meeting the dragged corner follow it while the other two stay put:
 * the resize every direct-manipulation editor performs.
 *
 * The indices are kept, never re-ordered west to east. TerraDraw drags one coordinate of the
 * ring by its index for the whole gesture, so the dragged corner has to stay under its index
 * when the drag crosses the opposite edge and the box turns over. Written back in canonical
 * order, another corner would sit under that index, the next frame would resize from the wrong
 * anchor, and the box would shrink to a sliver between two pointer positions. A box that has
 * turned over is the same extent with its ring wound the other way.
 *
 * Returns null when the previous corners are unknown or more than one moved, so the
 * caller falls back to the shape's own extent rather than guessing at an anchor.
 */
const cornersFromCornerDrag = (
  previous: Position[] | null,
  corners: Position[],
): Position[] | null => {
  if (!previous || previous.length !== corners.length) {
    return null;
  }

  const moved = corners.reduce<number[]>((indices, corner, index) => {
    const before = previous[index];
    if (!before || before[0] !== corner[0] || before[1] !== corner[1]) {
      indices.push(index);
    }

    return indices;
  }, []);

  const movedIndex = moved.length === 1 ? moved[0] : undefined;
  if (movedIndex === undefined) {
    return null;
  }

  const besideIndex = (movedIndex + 1) % BOUNDARY_RING_CORNERS;
  const anchorIndex = (movedIndex + 2) % BOUNDARY_RING_CORNERS;
  const acrossIndex = (movedIndex + 3) % BOUNDARY_RING_CORNERS;
  const [draggedLng, draggedLat] = corners[movedIndex] ?? [];
  const [anchorLng, anchorLat] = corners[anchorIndex] ?? [];
  if (
    draggedLng === undefined ||
    draggedLat === undefined ||
    anchorLng === undefined ||
    anchorLat === undefined
  ) {
    return null;
  }

  // The extent in canonical form, then each of the two corners on its own side of it.
  const [west, south, east, north] = normalizeBoundingBox([
    draggedLng,
    draggedLat,
    anchorLng,
    anchorLat,
  ]);
  const draggedIsWest = draggedLng <= anchorLng;
  const draggedIsSouth = draggedLat <= anchorLat;
  const dragged: Position = [draggedIsWest ? west : east, draggedIsSouth ? south : north];
  const anchor: Position = [draggedIsWest ? east : west, draggedIsSouth ? north : south];

  // The corner after the dragged one stood on its meridian or on its parallel before the drag,
  // and stands there still; the corner before it takes the other pairing.
  const besideSharesLng = previous[besideIndex]?.[0] === previous[movedIndex]?.[0];
  const onDraggedMeridian: Position = [dragged[0] ?? 0, anchor[1] ?? 0];
  const onDraggedParallel: Position = [anchor[0] ?? 0, dragged[1] ?? 0];

  const rebuilt: Position[] = [...corners];
  rebuilt[movedIndex] = dragged;
  rebuilt[anchorIndex] = anchor;
  rebuilt[besideIndex] = besideSharesLng ? onDraggedMeridian : onDraggedParallel;
  rebuilt[acrossIndex] = besideSharesLng ? onDraggedParallel : onDraggedMeridian;

  return rebuilt;
};

/** closedRing writes four corners as the rectangle `Polygon` of their ring, first repeated last. */
const closedRing = (corners: Position[]): Polygon => ({
  coordinates: [[...corners, ...corners.slice(0, 1)]],
  type: "Polygon",
});

/**
 * drawableBox writes a box as TerraDraw can hold it: in canonical form
 * ({@link normalizeBoundingBox}), with a box that crosses the antimeridian cut at the line, at
 * the nine decimals the library takes ({@link clampCoordinatePrecision}). A box read off a map's
 * own bounds holds some fifteen.
 *
 * TerraDraw takes longitudes within [-180, 180] and nothing else, while a box that crosses the
 * antimeridian is written with its east edge past 180. Handed over as written, it fails TerraDraw's
 * validation: `updateFeatureGeometry` throws, and `addFeatures` refuses the seed and leaves nothing
 * to select. So the box is drawn up to the line, from the side its west edge is on, which is where
 * `normalizeBoundingBox` puts the west edge of every box; `[170, s, 190, n]` and
 * `[-190, s, -170, n]` both draw as `[170, s, 180, n]`.
 *
 * A box whose west edge is on the line itself touches it rather than crossing it: it lies wholly
 * east of the line, and is drawn whole from the line's east side, so `[180, s, 190, n]` draws as
 * `[-180, s, -170, n]`. Cut at the line, it would be drawn zero wide, which TerraDraw cannot hold.
 *
 * `readDraft`, and the draft an `applyDraft` emits, report the box as drawn. A seed is not emitted,
 * so a host that seeds a box across the line holds the box it gave until the next change reports
 * the one drawn.
 */
const drawableBox = (bbox: BoundingBox): BoundingBox => {
  const [west, south, east, north] = normalizeBoundingBox(bbox);
  // A box whose west edge is on the line starts at -180 instead, as wide as it is written.
  const [drawnWest, drawnEast] =
    west === LONGITUDE_LIMIT && east > LONGITUDE_LIMIT
      ? [-LONGITUDE_LIMIT, east - west - LONGITUDE_LIMIT]
      : [west, Math.min(east, LONGITUDE_LIMIT)];
  const southWest = clampCoordinatePrecision([drawnWest, south]);
  const northEast = clampCoordinatePrecision([drawnEast, north]);

  return [southWest[0], southWest[1], northEast[0], northEast[1]];
};

/**
 * sameBoundingBox reports whether two extents (either possibly absent) are
 * element-wise equal, so the engine can drop an emission that would carry no news.
 */
const sameBoundingBox = (a: BoundingBox | null, b: BoundingBox | null): boolean => {
  if (a === null || b === null) {
    return a === b;
  }

  return a.every((value, index) => value === b[index]);
};

/**
 * TerraDrawBoundaryEngine implements the boundary-edit engine the MapLibreClient
 * builds for a boundary edit. It owns one TerraDraw instance for the duration of the
 * edit, arms the rectangle draw mode (plus a select mode for repositioning and
 * resizing), attaches + seeds itself in the constructor, and emits the box's extent
 * through the injected sink on every change.
 *
 * Two behaviours set it apart from the zone engine it otherwise mirrors:
 *
 * - It KEEPS THE SHAPE RECTANGULAR. TerraDraw drags each coordinate independently, so
 *   a corner drag would otherwise shear the box into a quad whose extent is bigger
 *   than the shape on screen. Every non-rectangular change is immediately rewritten
 *   as the box spanning the dragged corner and the one opposite it, which reads on
 *   screen as an ordinary corner resize.
 * - It OWNS ITS CURSOR LOCK. The zone and segment engines rely on an editing hook one
 *   layer up to pin their create cursor; a boundary is edited in a self-contained
 *   surface with no such layer, so this engine locks the create cursor while the
 *   canvas is empty and releases it the moment a box exists (from then on the
 *   affordances are the corner-drag and whole-box-grab overrides).
 *
 * A seed or an applied box is read in canonical form and drawn within [-180, 180], the only
 * longitudes TerraDraw holds. A box that crosses the antimeridian is drawn up to the line from
 * the side of its west edge, so `[170, s, 190, n]` draws as `[170, s, 180, n]`, and a box whose
 * west edge is on the line is drawn whole from -180, so `[180, s, 190, n]` draws as
 * `[-180, s, -170, n]`. `readDraft` and every emitted draft carry the box as drawn; a seed is not
 * emitted.
 */
export class TerraDrawBoundaryEngine implements BoundaryEditEngine {
  private readonly draw: TerraDraw;
  private readonly featureId: string;
  // The id the drawn box actually lives under in the TerraDraw store. It starts at
  // featureId — the id a seeded edit adds the saved box under — but a create-draw
  // produces a feature under the id strategy's TerraDraw-assigned id, so the finish
  // handler re-points this to that drawn id. Every store read/write keys off this
  // field. The type widens to string | number because the id strategy can mint
  // either kind (terra-draw's FeatureId is not re-exported from the package entry).
  private activeFeatureId: string | number;
  // Whether a box currently exists. It gates the draw-vs-select mode, the cursor
  // lock, and the create-draw's one-shot finish handling; clearDraft flips it back so
  // the surface can be drawn on again.
  private hasBox = false;
  // The box's corners as of the last observed change, so a corner drag can be told
  // from a wholesale move and the drag's anchor identified. Null until a box exists.
  private lastCorners: Position[] | null = null;
  // The last extent handed to the sink, so the programmatic echo of the engine's own
  // re-rectangling write is dropped instead of reaching the consumer twice per frame.
  private lastEmitted: BoundingBox | null = null;
  // The current draft color, held so a base-map switch replay can re-apply it.
  private color: `#${string}`;
  // The map event engine the cursor listeners detach through; held so dispose/replay
  // tears them down by reference. Null on the factory-only unit-test path.
  private readonly events: MapEventEngine | null;
  // The cursor controller this engine locks the create cursor on and layers the
  // corner/grab overrides above. Null on the factory-only unit-test path.
  private readonly cursor: CursorEngine | null;
  private detachHoverCursor: (() => void) | null = null;
  // Whether a drag has reported a live frame its release has not settled yet.
  private gestureOpen = false;
  // Whether the engine is writing a repaired rectangle back, whose echo it does not read.
  private repairing = false;
  private detachCursorReassert: (() => void) | null = null;
  // The stable change/finish listener references, held so the pre-swap detach can `off`
  // exactly what the constructor registered. A TerraDraw listener lives on the instance
  // rather than on the adapter, so `stop()` does NOT drop it — an inline closure per
  // replay would stack one more binding on every base-map switch.
  private readonly changeHandler: TerraDrawEventListeners["change"];
  private readonly finishHandler: TerraDrawEventListeners["finish"];
  // The box read off the store by {@link detachBeforeStyleReload}, held for the replay to
  // re-seed from. It exists because stopping TerraDraw EMPTIES the store: `stop()`
  // unregisters the adapter, whose base `unregister()` ends in its own `clear()`, which
  // calls back through `onClear` into `_store.clear()`. So by the time the replay runs
  // there is nothing left to read, and a replay that re-registered the adapter correctly
  // still came back to five empty layers. Null while no swap is in flight.
  private detachedBbox: BoundingBox | null = null;
  // Whether TerraDraw is stopped for a style reload: raised by the detach, lowered by the replay.
  // While it is raised the store is empty and refuses every write, so the engine reads and
  // writes what it holds itself.
  private detached = false;
  // The latest write made while TerraDraw is stopped for a style reload, applied when the replay
  // ends: a box as it is drawn, or null for a clear. Undefined when none was made.
  private heldDraft: BoundingBox | null | undefined;
  // Whether the edit is over. A disposed engine has no replay to come, so a box or a clear
  // applied to it inside the detach window is held by nothing.
  private disposed = false;

  constructor(
    private readonly map: MapLibreMap,
    options: BoundaryEditOptions,
    private readonly emitDraft: EmitBoundaryDraft,
    createDraw: BoundaryDrawFactory = defaultBoundaryDrawFactory,
    // Optional so a unit test that drives the engine through its factory injection
    // alone still constructs without a real MapEventEngine; the cursor wiring only
    // attaches when both are present.
    events?: MapEventEngine,
    cursor?: CursorEngine,
  ) {
    this.featureId = options.featureId;
    this.activeFeatureId = options.featureId;
    this.color = readEditColor(options.color, "TerraDrawBoundaryEngine");
    this.events = events ?? null;
    this.cursor = cursor ?? null;

    this.changeHandler = (ids, _type, context) => {
      this.handleChange(ids, isProgrammaticChange(context));
    };
    this.finishHandler = (id) => {
      this.handleFinish(id);
    };

    this.draw = createDraw({ map: this.map, prefixId: BOUNDARY_TERRADRAW_PREFIX });

    this.draw.start();
    this.attachDrawListeners();

    if (options.seedBbox) {
      const seed = drawableBox(options.seedBbox);
      // The seed is not emitted, since the consumer supplied it, but it is recorded as drawn,
      // and before it is added: TerraDraw fires a change for the feature the seed adds, which
      // would report it. Recorded, the first clear is also news and not a repeat of the initial
      // null. For a seed across the antimeridian the consumer holds the box it gave, not this
      // one, until the next change reports the box as drawn.
      this.lastEmitted = seed;
      try {
        this.seedFeature(seed);
      } catch (error) {
        // No engine is handed back to dispose, so what the lines above started and subscribed
        // comes off here.
        this.dispose();
        throw error;
      }
    } else {
      this.armDrawMode();
    }

    this.applyBoundaryDraftStyle(this.color);

    this.detachHoverCursor = this.attachHoverCursor();

    // Attached LAST, after draw.start() wired TerraDraw's own move handler, so
    // MapLibre dispatches the re-pin after TerraDraw and it wins any listener-order
    // race — the same ordering every lock-holding engine uses.
    this.detachCursorReassert = this.attachCursorReassert();
  }

  setDraftStyle(style: { color: string }): void {
    // The edit is over. A disposed engine writes and starts nothing, wherever it was disposed.
    if (this.disposed) {
      return;
    }

    this.color = readEditColor(style.color, "TerraDrawBoundaryEngine");

    // A stopped instance refuses a mode's options. The replay styles the scene in the color
    // held above.
    if (this.detached) {
      return;
    }

    this.applyBoundaryDraftStyle(this.color);
  }

  readDraft(): BoundingBox | null {
    // The edit is over, and a disposed engine holds no draft.
    if (this.disposed) {
      return null;
    }

    // The store is empty between the detach and the replay, so the box is the one the engine
    // holds for the replay: the write made since the detach, or the box the detach read. It is
    // answered as a copy, as a read off the store is.
    if (this.detached) {
      const held = this.heldDraft === undefined ? this.detachedBbox : this.heldDraft;

      return held === null ? null : [...held];
    }

    return this.currentBbox();
  }

  applyDraft(bbox: BoundingBox): void {
    // The edit is over. A disposed engine writes and starts nothing, wherever it was disposed.
    if (this.disposed) {
      return;
    }

    const normalized = drawableBox(bbox);

    // A stopped instance refuses every write, so a box applied between the detach and the
    // replay is held, the latest write alone, and the replay writes it when it ends.
    if (this.detached) {
      this.heldDraft = normalized;

      return;
    }

    if (this.hasBox) {
      updateDrawGeometry(
        this.draw,
        this.activeFeatureId,
        boundingBoxToPolygon(normalized),
        boundaryRefusal,
      );

      return;
    }

    // No box yet — a programmatic write is the first one, so it lands as a seed
    // (which also switches the surface into its manipulate state).
    this.seedFeature(normalized);
    this.emitBbox(normalized, true, "settled");
  }

  clearDraft(): void {
    // The edit is over. A disposed engine writes and starts nothing, wherever it was disposed.
    if (this.disposed) {
      return;
    }

    // Held as an applied box is: the replay clears the box it has drawn again.
    if (this.detached) {
      this.heldDraft = null;

      return;
    }

    this.draw.clear();
    this.hasBox = false;
    this.lastCorners = null;
    this.activeFeatureId = this.featureId;
    this.armDrawMode();
    this.gestureOpen = false;
    this.emitBbox(null, false, "settled");
  }

  dispose(): void {
    // Drop the map-level re-assert FIRST so a move landing during teardown cannot
    // re-pin a lock for an edit that has ended — the listeners-before-instance
    // ordering every lock-holding engine uses.
    this.detachCursorReassert?.();
    this.detachCursorReassert = null;

    this.detachHoverCursor?.();
    this.detachHoverCursor = null;
    this.cursor?.popOverride();
    this.cursor?.unlock();

    // Drop the listeners by reference, then clear the store (removing the rendered
    // feature) and stop TerraDraw (removing its sources + layers from the style). The
    // clear is guarded on `enabled` because `TerraDraw.clear()` runs `checkEnabled()`
    // and throws on a stopped instance: a dispose landing inside the detach window —
    // an edit ended while a base-map switch is still waiting for its style — reaches
    // an instance `detachBeforeStyleReload` already stopped.
    this.detachDrawListeners();
    if (this.draw.enabled) {
      this.draw.clear();
    }
    this.draw.stop();

    // A dispose inside the detach window ends an edit whose replay never comes, so what the
    // engine held for it goes with the edit and a late read answers no box. The window's flag
    // stays raised: a late write is dropped where the stopped library would refuse it.
    this.disposed = true;
    this.heldDraft = undefined;
    this.detachedBbox = null;
  }

  /**
   * detachBeforeStyleReload stops TerraDraw before the swap, so the replay's `start()`
   * actually re-registers the adapter. See {@link EditEngine.detachBeforeStyleReload}
   * for why the pair is needed and why the order is load-bearing: the adapter's
   * `unregister()` removes five layers and three sources unguarded, which succeeds
   * silently on the outgoing style and is noisy-then-fatal on the incoming one.
   *
   * The box is read off the store FIRST, because `stop()` empties it — the adapter's base
   * `unregister()` ends in its own `clear()`, which calls back through `onClear` into
   * `_store.clear()`. And the listeners come off before that, so the deletion the clear
   * emits is not turned into a draft saying the user erased their box mid-swap.
   */
  detachBeforeStyleReload(): void {
    // The edit is over. A disposed engine writes and starts nothing, wherever it was disposed.
    if (this.disposed) {
      return;
    }

    // A second detach before the replay reads a store the first one emptied: the box held for
    // the replay stands.
    if (this.detached) {
      return;
    }

    this.detached = true;
    this.detachedBbox = this.currentBbox();
    this.detachDrawListeners();
    this.draw.stop();
  }

  /**
   * replayAfterStyleReload re-renders the active edit after a base-map switch wiped
   * the style. It re-attaches what setStyle tore down: the library's layers + change
   * listeners, the box, its color, and the hover cursor over its corners and interior (the
   * TerraDraw point/polygon layers are rebuilt). A no-op-safe rebuild — the previous
   * detaches already ran when the style reload tore the layers down.
   *
   * It is the second half of a pair: {@link detachBeforeStyleReload} must have stopped
   * the instance before the swap, or the `start()` below returns early and re-registers
   * nothing.
   */
  replayAfterStyleReload(): void {
    // The edit is over. A disposed engine writes and starts nothing, wherever it was disposed.
    if (this.disposed) {
      return;
    }

    // The detach's snapshot first: `stop()` emptied the store, so reading it here answers
    // null for every edit that was actually detached. The store read is the fallback for a
    // replay reached without one.
    const bbox = this.detachedBbox ?? this.currentBbox();
    this.detachedBbox = null;
    this.detached = false;

    this.draw.start();
    this.attachDrawListeners();

    if (bbox) {
      // Cleared before the re-seed, because the STORE survives a style swap while the
      // adapter's layers do not. `addFeatures` reports an id already in the store
      // invalid rather than throwing, so a bare re-seed would add nothing and the
      // re-registered layers would stay empty; and a box drawn interactively lives
      // under TerraDraw's own generated id, so re-seeding under `featureId` beside it
      // would leave two boxes on screen. The bbox above was read before this ran.
      this.draw.clear();
      this.seedFeature(bbox);
    } else {
      this.armDrawMode();
    }

    this.applyBoundaryDraftStyle(this.color);

    this.detachHoverCursor?.();
    this.detachHoverCursor = this.attachHoverCursor();

    // Rebuilt LAST, after the re-started TerraDraw re-wired its own move handler, so
    // the re-pin keeps dispatching after it.
    this.detachCursorReassert?.();
    this.detachCursorReassert = this.attachCursorReassert();

    // The write made while the instance was stopped lands last, on the scene the lines above
    // rebuilt, as it would have landed outside the window.
    const held = this.heldDraft;
    this.heldDraft = undefined;
    if (held === null) {
      applyHeldWrite(() => this.clearDraft());
    } else if (held !== undefined) {
      applyHeldWrite(() => this.applyDraft(held));
    }
  }

  /**
   * attachDrawListeners wires the change + finish listeners onto the (re-)started
   * TerraDraw instance. Shared by the constructor and the style-reload replay so both
   * paths subscribe identically.
   */
  private attachDrawListeners(): void {
    this.draw.on("change", this.changeHandler);
    this.draw.on("finish", this.finishHandler);
  }

  /**
   * detachDrawListeners drops the change + finish listeners by reference. The detach
   * half of {@link attachDrawListeners}, needed because a TerraDraw listener lives on
   * the instance and not on the adapter: `stop()` unregisters the adapter and leaves
   * every listener attached.
   */
  private detachDrawListeners(): void {
    this.draw.off("change", this.changeHandler);
    this.draw.off("finish", this.finishHandler);
  }

  /**
   * handleChange is the single fan-out the change listener calls on every geometry
   * change. It reads the box back, repairs it when a corner drag sheared it out of
   * alignment, and emits the resulting extent.
   *
   * The repair is what makes corner-resizing possible at all: TerraDraw drags each
   * coordinate independently, so the store briefly holds a general quad. Rewriting it
   * as the box spanning the dragged corner and the one opposite it happens within the
   * same change, so the user sees a rectangle tracking the pointer rather than a
   * shearing quad.
   */
  private handleChange(ids: (string | number)[], programmatic: boolean): void {
    // The echo of the engine's own repair carries the extent just reported, and it is no
    // programmatic write: reading it as one would close the drag it belongs to.
    if (this.repairing) {
      return;
    }

    // Only the active feature's changes drive the draft. Before a create-draw
    // finishes (and handleFinish adopts the drawn id) the in-progress feature lives
    // under a TerraDraw-assigned id, so its mid-draw changes are skipped — the
    // completed box emits once, on finish.
    if (!ids.includes(this.activeFeatureId)) {
      return;
    }

    const geometry = this.geometryOf(this.activeFeatureId);
    if (!geometry) {
      return;
    }

    const corners = ringCorners(geometry);
    if (!corners) {
      return;
    }

    if (!isAxisAlignedRectangle(corners)) {
      const dragged = cornersFromCornerDrag(this.lastCorners, corners);
      const repairedPolygon = dragged
        ? closedRing(dragged)
        : boundingBoxToPolygon(this.extentOf(geometry));
      const repaired = this.extentOf(repairedPolygon);
      this.lastCorners = ringCorners(repairedPolygon);

      // Report BEFORE writing the correction back. updateFeatureGeometry fires its own
      // api-origin change SYNCHRONOUSLY, so writing first would let the echo reach the
      // sink ahead of this call and report the user's own drag as programmatic. Emitting
      // first reports the gesture as what it is and leaves the echo carrying no news, so
      // the consumer sees exactly one draft per gesture either way.
      this.emitChange(repaired, programmatic);
      this.repairing = true;
      try {
        this.draw.updateFeatureGeometry(this.activeFeatureId, repairedPolygon);
      } finally {
        this.repairing = false;
      }

      return;
    }

    this.lastCorners = corners;
    this.emitChange(this.extentOf(geometry), programmatic);
  }

  /**
   * emitChange reports a changed box with the phase its origin gives it. A change TerraDraw
   * makes under the pointer (a corner drag, a whole-box drag) is one frame of a gesture the
   * select mode's `finish` closes, so it is `live` and {@link handleFinish} settles it. A
   * store-API write is whole when it lands, so it is `settled`, and it closes a drag still open:
   * it replaces the box the drag moved.
   */
  private emitChange(bbox: BoundingBox, programmatic: boolean): void {
    const phase: DraftPhase = programmatic ? "settled" : "live";
    this.gestureOpen = phase === "live";
    this.emitBbox(bbox, programmatic, phase);
  }

  /**
   * handleFinish runs when TerraDraw completes a drawn rectangle. It is the
   * create-draw's completion seam: the drawn feature carries the id strategy's
   * TerraDraw-assigned id, not featureId, so until this fires the feature is invisible
   * to the featureId-keyed reads and no draft emits. The handler adopts the drawn id,
   * switches into the select mode and selects the feature (so only ONE box is ever
   * drawn and it becomes resizable), hands the cursor over from "draw here" to the
   * manipulation affordances, and emits the finished extent so the consumer's confirm
   * enables.
   *
   * Guarded to run once per box: a resize after the switch flows through `change`, and
   * a seeded edit never fires finish at all. A redraw re-opens the guard through
   * clearDraft.
   */
  private handleFinish(id: string | number): void {
    if (this.hasBox) {
      if (id === this.activeFeatureId) {
        this.settleGesture();
      }

      return;
    }

    const geometry = this.geometryOf(id);
    const corners = geometry ? ringCorners(geometry) : null;
    if (!geometry || !corners) {
      return;
    }

    this.activeFeatureId = id;
    this.adoptBox(corners);
    this.draw.selectFeature(id);
    this.emitBbox(this.extentOf(geometry), false, "settled");
  }

  /**
   * settleGesture reports the box once more, `settled` and interactive, when a drag that
   * reported `live` frames is released, and does nothing when none is open: the select mode
   * finishes every pointer release, a release that moved nothing included.
   */
  private settleGesture(): void {
    if (!this.gestureOpen) {
      return;
    }

    this.gestureOpen = false;
    const bbox = this.currentBbox();
    if (bbox !== null) {
      this.emitBbox(bbox, false, "settled", true);
    }
  }

  /**
   * seedFeature adds the box feature under featureId, selects it, and shows its corner
   * handles. The feature carries the draw mode name in `properties.mode` so TerraDraw
   * renders it under the rectangle mode's styling.
   */
  private seedFeature(bbox: BoundingBox): void {
    const feature: GeoJSONStoreFeatures = {
      geometry: boundingBoxToPolygon(bbox),
      id: this.featureId,
      properties: { mode: BOUNDARY_DRAW_MODE_NAME },
      type: "Feature",
    };
    addDrawFeature(this.draw, feature, boundaryRefusal);
    // The seed always lands under featureId, so re-anchor the active id to it: a
    // style-reload replay re-seeds the current box (whatever id it had drawn under)
    // back under featureId, and the reads that follow must track featureId again.
    this.activeFeatureId = this.featureId;

    const corners = ringCorners(boundingBoxToPolygon(bbox));
    this.adoptBox(corners ?? []);
    this.draw.selectFeature(this.featureId);
  }

  /**
   * adoptBox moves the surface into its "a box exists" state: it records the corners,
   * switches into the select mode so no second box can be started, and releases the
   * create cursor — from here the affordances are the corner-drag and whole-box-grab
   * overrides, and a locked "draw here" cursor would misdescribe them.
   */
  private adoptBox(corners: Position[]): void {
    this.hasBox = true;
    this.lastCorners = corners;
    this.draw.setMode(SELECT_MODE);
    this.cursor?.unlock();
  }

  /**
   * armDrawMode moves the surface into its empty state: the rectangle draw mode so the
   * next gesture draws a box, and the "+" create cursor pinned so the empty canvas
   * reads as drawable. Without the explicit setMode, start() leaves TerraDraw in its
   * no-op default mode and the canvas cannot draw at all.
   */
  private armDrawMode(): void {
    this.draw.setMode(BOUNDARY_DRAW_MODE_NAME);
    this.cursor?.lock(ZONE_CREATE_CURSOR);
  }

  /**
   * emitBbox hands an extent to the sink, dropping an emission that carries no news.
   * The dedupe is load-bearing rather than cosmetic: the engine repairs a sheared box
   * by writing the corrected rectangle back, and that write fires its own api-origin
   * change carrying the extent just emitted. Without the guard every corner-drag frame
   * would reach the consumer twice.
   */
  private emitBbox(
    bbox: BoundingBox | null,
    programmatic: boolean,
    phase: DraftPhase,
    closesGesture = false,
  ): void {
    // The draft that settles a drag carries the extent of its last frame, and it is news: it
    // says the drag is over.
    if (!closesGesture && sameBoundingBox(bbox, this.lastEmitted)) {
      return;
    }

    this.lastEmitted = bbox;
    notifyListeners([this.emitDraft], { bbox, phase, programmatic });
  }

  /**
   * currentBbox reads the box's current extent from the TerraDraw store, or null when
   * no box exists (before the first draw, after a clear).
   */
  private currentBbox(): BoundingBox | null {
    const geometry = this.geometryOf(this.activeFeatureId);

    return geometry ? this.extentOf(geometry) : null;
  }

  /**
   * extentOf reduces a polygon to its normalized [west, south, east, north] extent, planar over
   * its outer ring as the engine drew it: a box wider than half the world keeps its sides, where
   * `boundsOf` would read it across the antimeridian. For a rectangle that is a lossless read;
   * for the transient quad a mid-drag store holds it is the fallback the repair path degrades to.
   *
   * The ring is folded position by position rather than spread into `Math.min` and `Math.max`,
   * which throw a RangeError once a ring is longer than a call's argument list.
   */
  private extentOf(geometry: Polygon): BoundingBox {
    let west = Number.POSITIVE_INFINITY;
    let south = Number.POSITIVE_INFINITY;
    let east = Number.NEGATIVE_INFINITY;
    let north = Number.NEGATIVE_INFINITY;
    for (const [lng, lat] of geometry.coordinates[0] ?? []) {
      if (
        lng === undefined ||
        lat === undefined ||
        !Number.isFinite(lng) ||
        !Number.isFinite(lat)
      ) {
        continue;
      }

      west = Math.min(west, lng);
      south = Math.min(south, lat);
      east = Math.max(east, lng);
      north = Math.max(north, lat);
    }

    // No finite position leaves the fold where it started, and the extent is the empty box at
    // the origin.
    return normalizeBoundingBox(west <= east ? [west, south, east, north] : [0, 0, 0, 0]);
  }

  /**
   * geometryOf reads one feature's shape from the TerraDraw store by id and narrows it
   * to a Polygon — or null when the feature is gone or its kind does not match (a
   * transient state mid-draw, or the Point geometry the store union also admits).
   */
  private geometryOf(id: string | number): Polygon | null {
    const feature = this.draw.getSnapshotFeature(id);
    if (!feature) {
      return null;
    }

    const geometry = feature.geometry;

    return geometry.type === "Polygon" ? geometry : null;
  }

  /**
   * applyBoundaryDraftStyle pushes the draft color onto the rectangle draw mode and the
   * select mode so the box's fill, outline, and corner handles all render in it.
   * updateModeOptions accepts a partial options object and runs while the modes are
   * started, recoloring live. The color was held to `#rrggbb` as it was handed over
   * ({@link readEditColor}).
   */
  private applyBoundaryDraftStyle(hex: `#${string}`): void {
    this.draw.updateModeOptions<typeof TerraDrawRectangleMode>(BOUNDARY_DRAW_MODE_NAME, {
      styles: { fillColor: hex, fillOpacity: 0.2, outlineColor: hex, outlineWidth: 2 },
    });

    this.draw.updateModeOptions<typeof TerraDrawSelectMode>(SELECT_MODE, {
      styles: {
        selectedLineStringColor: hex,
        selectedPointColor: hex,
        selectedPolygonColor: hex,
        selectedPolygonOutlineColor: hex,
        selectionPointColor: hex,
      },
    });
  }

  /**
   * attachCursorReassert subscribes the shared map-level mousemove re-assert that
   * re-pins the held create cursor (or an override above it) after a cursor clobber on
   * a plain move. A no-op (null detach) when the event engine or cursor controller is
   * absent — the factory-only unit-test path.
   */
  private attachCursorReassert(): (() => void) | null {
    if (!this.events || !this.cursor) {
      return null;
    }

    return attachCursorReassert(this.events, this.cursor);
  }

  /**
   * attachHoverCursor layers the edit's hover cursor over whatever cursor is held, through the
   * shared {@link attachEditHoverCursor}: the `move` cursor over a corner handle, which a drag
   * resizes the box by, and grab (grabbing while pressed) over the box's interior, which a drag
   * repositions. A corner wins over the interior it sits on: resize beats reposition. The box
   * carries no insert midpoint (a rectangle has exactly four corners), so the midpoint property
   * never appears on its handles. A no-op (empty detach) on the factory-only unit-test path.
   */
  private attachHoverCursor(): () => void {
    const events = this.events;
    const cursor = this.cursor;
    if (!events || !cursor) {
      return () => {};
    }

    return attachEditHoverCursor({
      cursor,
      events,
      layers: [
        { kind: "handle", layerId: BOUNDARY_VERTEX_LAYER_ID, midpointProperty: "midPoint" },
        { kind: "interior", layerId: BOUNDARY_FILL_LAYER_ID },
      ],
      map: this.map,
    });
  }
}
