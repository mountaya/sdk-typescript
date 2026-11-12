import type { Polygon, Position } from "geojson";
import type { Map as MapLibreMap } from "maplibre-gl";
import {
  type GeoJSONStoreFeatures,
  TerraDraw,
  TerraDrawCircleMode,
  type TerraDrawEventListeners,
  TerraDrawFreehandMode,
  TerraDrawPolygonMode,
  TerraDrawSectorMode,
  TerraDrawSelectMode,
  TerraDrawSensorMode,
} from "terra-draw";

import type { MapEventEngine } from "../../compose/engines/events.js";
import {
  attachCursorReassert,
  attachEditHoverCursor,
  type CursorEngine,
} from "../../editing/engines/cursor.js";
import type { EmitZoneDraft, ZoneEditEngine } from "../../editing/rules/engine.js";
import { readEditColor } from "../../editing/rules/positions.js";
import type { DraftPhase, ZoneEditOptions } from "../../editing/rules/types.js";
import type { ZoneEditMode } from "../../editing/rules/vocabulary.js";
import { surfaceFault } from "../../rules/listeners.js";
import {
  type DrawFrame,
  frameLongitudeFor,
  intoFrame,
  outOfFrame,
  polygonFrameLongitude,
} from "../rules/drawFrame.js";
import { refuseZoneSeed } from "../rules/seeds.js";
import {
  addDrawFeature,
  applyHeldWrite,
  copyPositions,
  type DrawRefusalSubject,
  drawIdStrategy,
  isProgrammaticChange,
  SELECT_MODE,
  TERRA_DRAW_MID_POINT_PROPERTY,
  updateDrawGeometry,
} from "../rules/terraDrawShared.js";
import {
  drawnOutlineVerdict,
  reshapedOutlineVerdict,
  type ZoneOutlineValidation,
  type ZoneOutlineValidations,
} from "../rules/zoneOutline.js";
import { FramedMapLibreAdapter } from "./framedAdapter.js";

/**
 * The id prefix every TerraDraw-rendered source + layer is namespaced with, so a
 * teardown leaves no orphan TerraDraw layer behind and the prefix never collides
 * with the manifest tile layers (the zone tile layers live under `zones/…`, the
 * segment/waypoint edits under `td-edit`/`td-waypoint`).
 */
const ZONE_TERRADRAW_PREFIX = "td-zone";

/**
 * The MapLibre layer id the TerraDraw adapter renders every point feature on —
 * the editable polygon/line's own vertices, the select mode's selection-point
 * handles, AND the insert-midpoints all share this layer (the adapter keys layer
 * ids by geometry kind, not by feature role). The engine listens on it to layer
 * the drag/insert affordance cursor over the base "+" create cursor while the
 * pointer sits on a handle, even though the create cursor stays locked
 * underneath. It mirrors the segment engine's SEGMENT_VERTEX_LAYER_ID.
 */
const ZONE_VERTEX_LAYER_ID = `${ZONE_TERRADRAW_PREFIX}-point`;

/**
 * The MapLibre layer id the TerraDraw adapter renders the editable POLYGON's fill
 * on. Every zone mode (circle/polygon/sector/sensor/freehand) draws a Polygon, so
 * the adapter names its layer `${prefixId}-${geometryType.toLowerCase()}` and the
 * Polygon's solid fill lands here (its outline rides `${id}-outline`). The engine
 * scopes the whole-shape grab cursor to this layer — hovering the fill interior cues
 * a translate. It is the live TerraDraw fill, NOT the persisted zone tile copy (which
 * is filtered out during the edit via setEditedZone), so the grab affordance never
 * targets the hidden saved geometry.
 */
const ZONE_FILL_LAYER_ID = `${ZONE_TERRADRAW_PREFIX}-polygon`;

/**
 * zoneRefusal names this engine and its shape in the error for a zone TerraDraw refuses, with
 * what a zone's positions are held to: its longitudes are measured from the edit's frame, so
 * they are bound to each other and not to the range.
 */
const zoneRefusal: DrawRefusalSubject = {
  engine: "TerraDrawZoneEngine",
  remedy:
    "Pass one closed ring with no hole, of positions of two finite numbers: longitudes within " +
    "half a turn of each other, continuous across the antimeridian, and latitudes from -90 to 90.",
  shape: "zone",
};

/**
 * drawablePolygon writes a polygon as TerraDraw can hold it inside a frame: every position as
 * its longitude measured from the frame and its latitude, alone, at the nine decimals the library
 * takes ({@link intoFrame}).
 *
 * TerraDraw refuses a position with a third ordinate, one with a tenth decimal and a longitude
 * past 180, and a persisted zone or a proposed one can carry each. What it still refuses after
 * this (a hole, an open ring, a ring wider than the frame holds) is a shape it cannot draw, and
 * the engine says so.
 */
const drawablePolygon = (geometry: Polygon, frameLongitude: number): Polygon => ({
  coordinates: geometry.coordinates.map((ring) =>
    ring.map((position) => intoFrame(position, frameLongitude)),
  ),
  type: "Polygon",
});

/**
 * worldPolygon reads a polygon TerraDraw holds inside a frame as the shape it stands for: every
 * longitude with the frame added back ({@link outOfFrame}), so a ring astride the antimeridian
 * reads continuous, past 180. In the frame at 0 the polygon is answered as the library gave it.
 */
const worldPolygon = (geometry: Polygon, frameLongitude: number): Polygon =>
  frameLongitude === 0
    ? geometry
    : {
        coordinates: geometry.coordinates.map((ring) =>
          ring.map((position) => outOfFrame(position, frameLongitude)),
        ),
        type: "Polygon",
      };

/**
 * zoneDrawModeNames maps each {@link ZoneEditMode} to the TerraDraw mode name its
 * draw mode registers under. The names are the library's own `mode` property
 * values (circle/polygon/sector/sensor/freehand); they are held here so the engine
 * keys `setMode`, `updateModeOptions`, and the draft `properties.mode` off one
 * table rather than re-deriving the string per call. Every mode draws a filled
 * Polygon area — `freehand` traces its area by a single drag while the others place
 * it parametrically or vertex-by-vertex.
 */
export const zoneDrawModeNames: Record<ZoneEditMode, string> = {
  circle: "circle",
  freehand: "freehand",
  polygon: "polygon",
  sector: "sector",
  sensor: "sensor",
};

/**
 * ZoneDrawFactory builds the TerraDraw instance for a zone edit. It is injected so
 * a unit test can drive the engine's orchestration (the draft seam, the style
 * updates, the cursor overrides) against a fake TerraDraw without a WebGL context,
 * while production passes the real construction. It receives the map, the id
 * prefix, and the active zone mode so the engine keeps a single source of truth
 * for those — distinct from the segment/waypoint `DrawFactory` because a zone
 * builds a different mode set per `mode`.
 *
 * `frame` is the frame the engine holds the edit in ({@link DrawFrame}). A factory that builds a
 * TerraDraw of its own builds it over a {@link FramedMapLibreAdapter} on that frame, which is
 * what draws a zone astride the antimeridian where it is.
 *
 * `validation` is what keeps the outline from crossing itself under the pointer
 * ({@link ZoneOutlineValidations}): `draw` goes on the draw mode and `reshape` on the select
 * mode's flags, as {@link buildZoneDrawMode} and {@link buildZoneSelectFlags} place them. A
 * factory that leaves either out draws an outline nothing judges until the API refuses it.
 */
export type ZoneDrawFactory = (config: {
  frame: DrawFrame;
  map: MapLibreMap;
  mode: ZoneEditMode;
  prefixId: string;
  validation: ZoneOutlineValidations;
}) => TerraDraw;

/**
 * buildZoneDrawMode constructs the TerraDraw draw mode for a zone mode. The
 * polygon mode is made `editable` so a drawn polygon can be reshaped
 * vertex-by-vertex; the circle/sector/sensor modes are parametric draws (drag to
 * size) and the freehand mode traces a filled polygon area by a single drag — none
 * of the four takes an editable flag (TerraDraw's freehand mode has no such
 * option), and reshaping a drawn shape still happens through the select mode the
 * engine arms alongside. Each mode is constructed with no styling here — the engine
 * pushes the level color through `updateModeOptions` after start so the first paint
 * and every mid-edit recolor flow through one styling path.
 *
 * `validation` goes on the two modes whose outline a hand places, the polygon and the freehand
 * trace, so neither can be drawn or closed across itself. A circle, a sector and a sensor are
 * sized by a drag and take none: the library builds their rings, and refuses one that crosses
 * itself on its own account.
 */
export const buildZoneDrawMode = (
  mode: ZoneEditMode,
  validation: ZoneOutlineValidation,
):
  | TerraDrawCircleMode
  | TerraDrawPolygonMode
  | TerraDrawSectorMode
  | TerraDrawSensorMode
  | TerraDrawFreehandMode => {
  switch (mode) {
    case "circle":
      return new TerraDrawCircleMode();
    case "polygon":
      return new TerraDrawPolygonMode({ editable: true, validation });
    case "sector":
      return new TerraDrawSectorMode();
    case "sensor":
      return new TerraDrawSensorMode();
    case "freehand":
      return new TerraDrawFreehandMode({ validation });
  }
};

/**
 * buildZoneSelectFlags builds the TerraDraw select-mode `flags` for a zone mode:
 * the editable shape's coordinates are draggable/deletable with insert-midpoints
 * for a fine reshape, AND the whole feature is draggable so pressing the fill
 * interior and dragging translates the entire zone wholesale.
 * The feature-level `draggable: true` is the zone↔segment divergence: a zone is a
 * free area the user repositions in one gesture (the move flows through the same
 * change → draft history seam as a vertex edit, so a whole-shape move is ONE undo
 * entry), unlike a segment's head-pinned append-only chain where a wholesale
 * translate stays disabled. Exported so the engine wires the production factory off
 * it AND a unit test asserts the draggable contract without constructing a real
 * TerraDraw (which needs a WebGL context). The grab/grabbing cursor over the
 * interior is layered by the engine's attachHoverCursor; TerraDraw performs the
 * translate itself.
 *
 * `validation` judges every step the select mode commits, which is what refuses the removal of a
 * corner that would leave the outline crossing itself. `selfIntersectable` stays unset, so the
 * select mode goes on refusing, frame by frame, a corner dragged across the outline.
 */
export const buildZoneSelectFlags = (mode: ZoneEditMode, validation: ZoneOutlineValidation) => ({
  [zoneDrawModeNames[mode]]: {
    feature: {
      coordinates: { deletable: true, draggable: true, midpoints: true },
      draggable: true,
      validation,
    },
  },
});

/**
 * defaultZoneDrawFactory builds the production TerraDraw for a zone edit: the
 * MapLibre adapter namespaced by prefixId, a permissive id strategy that accepts
 * the store's zone ids (TerraDraw rejects any non-UUID4 id by default), and the
 * two modes the editor needs — the active draw mode for the zone's geometry and a
 * select mode whose flags ({@link buildZoneSelectFlags}) expose draggable vertices,
 * insert-midpoints, AND a draggable whole feature for the translate gesture. It
 * mirrors defaultSegmentDrawFactory's structure, but with the feature-level
 * `draggable` flipped on.
 */
const defaultZoneDrawFactory: ZoneDrawFactory = ({ frame, map, mode, prefixId, validation }) =>
  new TerraDraw({
    adapter: new FramedMapLibreAdapter({ map, prefixId }, frame),
    idStrategy: drawIdStrategy,
    modes: [
      buildZoneDrawMode(mode, validation.draw),
      new TerraDrawSelectMode({ flags: buildZoneSelectFlags(mode, validation.reshape) }),
    ],
  });

/**
 * TerraDrawZoneEngine implements the zone-edit engine the MapLibreClient builds
 * for a zone edit. It owns one TerraDraw instance for the duration of the edit,
 * arms the draw mode matching the zone's {@link ZoneEditMode} (plus a select mode for
 * reshaping the vertex-editable modes), attaches + seeds itself in the
 * constructor, and emits draft geometry through the injected sink on every
 * change. `setDraftStyle` recolors the rendered scene live so a mid-edit level
 * change reads instantly. It mirrors {@link TerraDrawLinestringSegmentEngine} —
 * the same change→emit, applyDraft, readDraft, setDraftStyle, replay, dispose
 * shape — specialised to a zone's Polygon geometry and immutable mode.
 *
 * The base "+" create cursor is locked one layer above this engine (the editing
 * hook, Part C), exactly as the segment engine relies on the hook to lock its
 * edit cross; this engine only LAYERS a transient vertex-hover override on top of
 * that base lock and never locks/unlocks the base itself, so leaving a vertex
 * reverts to the create cursor rather than the OS default.
 *
 * A zone astride the antimeridian is one continuous ring whose longitudes run past 180, and the
 * engine takes it, draws it and answers it as that ring. TerraDraw holds a longitude from -180
 * to 180 alone, so the engine holds the edit in a {@link DrawFrame}: every shape written (a seed,
 * an applied draft) is held in the frame nearest its own middle, and until a shape exists the
 * frame follows the map's centre, so a zone is drawn across the line as it is anywhere else.
 * `readDraft` and every draft emitted carry world longitudes. A drag stops half a turn from the
 * frame, which is at least a quarter turn from where the shape was written.
 */
export class TerraDrawZoneEngine implements ZoneEditEngine {
  private readonly draw: TerraDraw;
  private readonly featureId: string;
  // The id the editable feature actually lives under in the TerraDraw store. It
  // starts at featureId — the id a seeded edit adds the saved shape under — but a
  // create-draw produces a feature under the id strategy's TerraDraw-assigned id
  // (the store owns no id until the draw lands), so the finish handler re-points
  // this to that drawn id. Every store read/write (currentGeometry, applyDraft,
  // select) keys off this field rather than featureId so a create-draw's feature
  // is readable and reshapeable once it completes. The type widens to
  // string | number because the id strategy can mint either kind (terra-draw's
  // FeatureId is string | number and is not re-exported from the package entry to
  // name directly).
  private activeFeatureId: string | number;
  // Guards the create-draw adoption to once per drawn shape. A create-draw's finish
  // fires the adopt-id + select-mode switch exactly once; after it, and on a seeded
  // edit from the start, a finish arrives for the active feature and settles a
  // reshape instead, so this stays false on the edit path.
  private drawCompleted = false;
  // True while a reshape has emitted `live` frames that no `settled` draft has closed
  // yet. The select mode's `finish` closes the gesture on every pointer release, so a
  // finish settles only a gesture that actually emitted a frame.
  private gestureOpen = false;
  private readonly mode: ZoneEditMode;
  // The TerraDraw mode name the active draw mode registered under, derived from
  // the zone mode once so setMode/updateModeOptions/draft properties read one
  // value.
  private readonly drawModeName: string;
  // The current level color the draft renders in, held so a base-map switch
  // replay can re-apply it onto the fresh style.
  private color: `#${string}`;
  // The map event engine the hover cursor's listeners detach through; held so
  // dispose/replay tears them down by reference rather than leaking onto the next
  // edit's engine instance. Null on the factory-only unit-test path.
  private readonly events: MapEventEngine | null;
  // The cursor controller the hover cursor pushes onto; the base "+"
  // create cursor is locked one layer above this engine (the editing hook), and
  // the override layers above that so leaving a vertex reverts to the create
  // cursor rather than the OS default. Null on the factory-only unit-test path.
  private readonly cursor: CursorEngine | null;
  // Detaches the hover cursor over the shape's handles and its fill; set on attach, cleared on
  // dispose / replay so a teardown leaves no listener pointing at the stopped TerraDraw instance
  // and a style reload rewires a clean one on the rebuilt layers.
  private detachHoverCursor: (() => void) | null = null;
  // Detaches the shared map-level mousemove cursor re-assert; set on attach, cleared
  // on dispose / replay. TerraDraw's draw + select modes write the canvas cursor
  // only over a handle, never on empty map, so the locked "+" create cursor is
  // untouched while the pointer roams free and this re-assert is a no-op write there
  // (its value-changed guard skips it). It is the structural-consistency net every
  // lock-holding engine shares against a future cursor clobber on a plain move. Null
  // on the factory-only unit-test path (no event engine + controller wired).
  private detachCursorReassert: (() => void) | null = null;
  // The stable change/finish listener references, held so the pre-swap detach can `off`
  // exactly what the constructor registered. A TerraDraw listener lives on the instance
  // rather than on the adapter, so `stop()` does NOT drop it — an inline closure per
  // replay would stack one more binding on every base-map switch.
  private readonly changeHandler: TerraDrawEventListeners["change"];
  private readonly finishHandler: TerraDrawEventListeners["finish"];
  // The geometry read off the store by {@link detachBeforeStyleReload}, held for the replay
  // to re-seed from. It exists because stopping TerraDraw EMPTIES the store: `stop()`
  // unregisters the adapter, whose base `unregister()` ends in its own `clear()`, which
  // calls back through `onClear` into `_store.clear()`. So by the time the replay runs
  // there is nothing left to read, and a replay that re-registered the adapter correctly
  // still came back to five empty layers. Null while no swap is in flight.
  private detachedGeometry: Polygon | null = null;
  // Whether TerraDraw is stopped for a style reload: raised by the detach, lowered by the replay.
  // While it is raised the store is empty and refuses every write, so the engine reads and
  // writes what it holds itself.
  private detached = false;
  // The latest geometry applied while TerraDraw is stopped for a style reload, as it is drawn,
  // written when the replay ends. Undefined when none was applied.
  private heldDraft: Polygon | undefined;
  // Whether the edit is over. A disposed engine has no replay to come, so a geometry applied to
  // it inside the detach window is held by nothing.
  private disposed = false;
  // The frame the edit is held in, which the adapter the factory builds reads on every projection
  // and render. Every read of the store adds its longitude and every write takes it off.
  private readonly frame: DrawFrame = { longitude: 0 };
  // Detaches the map-level listener that moves the frame with the map while nothing is drawn.
  // Null on the factory-only unit-test path, and once the edit is over.
  private detachFrameFollow: (() => void) | null = null;
  // Whether the engine is writing a shape into the store itself: a seed, or a draft its host
  // applied. TerraDraw asks the draw mode's validation about a store write as it asks about a
  // frame under the pointer, and a shape the host hands over is drawn as written.
  private writing = false;
  // Whether the latest gesture judged was refused for an outline that would cross itself, as
  // the host was last told through `onOutlineRefusedChange`.
  private refused = false;
  private readonly onOutlineRefusedChange: ((refused: boolean) => void) | null;

  constructor(
    private readonly map: MapLibreMap,
    options: ZoneEditOptions,
    private readonly emitDraft: EmitZoneDraft,
    createDraw: ZoneDrawFactory = defaultZoneDrawFactory,
    // The map event engine + cursor controller the hover cursor wires
    // through. Optional so a unit test that drives the engine through its factory
    // injection alone still constructs without a real MapEventEngine; the hover
    // listeners only attach when both are wired (they need the manager to register
    // through and the controller to push onto). In production the client passes
    // its own manager + controller so dispose tears the listeners down with the
    // engine.
    events?: MapEventEngine,
    cursor?: CursorEngine,
  ) {
    this.featureId = options.featureId;
    this.activeFeatureId = options.featureId;
    this.mode = options.mode;
    this.drawModeName = zoneDrawModeNames[options.mode];
    this.color = readEditColor(options.color, zoneRefusal.engine);
    this.onOutlineRefusedChange = options.onOutlineRefusedChange ?? null;
    this.events = events ?? null;
    this.cursor = cursor ?? null;

    this.changeHandler = (ids, type, context) => {
      // A property write moves no geometry, so it is no frame of any gesture. The select mode
      // flags the feature it selects or deselects that way, with no origin, on every seed,
      // replay and create-draw adoption, and a frame read off it would open a gesture no
      // pointer started.
      if (context?.target === "properties") {
        return;
      }

      this.handleChange(ids, type, isProgrammaticChange(context));
    };
    this.finishHandler = (id) => {
      this.handleFinish(id);
    };

    // Before the library is built: a seed no zone is drawn as leaves nothing on the map.
    refuseZoneSeed(options, zoneRefusal.engine);

    this.draw = createDraw({
      frame: this.frame,
      map: this.map,
      mode: options.mode,
      prefixId: ZONE_TERRADRAW_PREFIX,
      validation: {
        draw: (feature, { updateType }) =>
          this.writing ? { valid: true } : this.heard(drawnOutlineVerdict(feature, updateType)),
        reshape: (feature, { updateType }) => {
          const verdict = reshapedOutlineVerdict(feature, this.standingRing(), updateType);

          // A drag's frame refused here is not told: TerraDraw refuses most of the frames that
          // would cross itself, and tells nobody, so a hint shown for these would show for some
          // crossings and not others. One admitted is a gesture that stands, and is told.
          return updateType === "provisional" && !verdict.valid ? verdict : this.heard(verdict);
        },
      },
    });

    this.draw.start();
    this.attachDrawListeners();

    // Seed an existing zone's shape so an edit opens on the saved geometry; a
    // fresh create has none, so nothing is added until the first draw gesture
    // lands.
    if (options.seedGeometry) {
      try {
        this.seedFeature(options.seedGeometry);
      } catch (error) {
        // No engine is handed back to dispose, so what the lines above started and subscribed
        // comes off here.
        this.dispose();
        throw error;
      }
    } else {
      // A fresh create has no seed: enter the zone's draw mode so the first
      // gesture draws the shape. start() otherwise leaves TerraDraw in its no-op
      // default mode and the canvas cannot draw. An edit instead seeds the saved
      // geometry and enters the select mode for reshaping, inside seedFeature.
      this.frameOnMapCenter();
      this.draw.setMode(this.drawModeName);
    }

    // A map that stops somewhere else before anything is drawn takes the frame with it, so the
    // first gesture lands inside the range the library holds wherever the map was panned to.
    this.detachFrameFollow = this.events?.on("moveend", () => this.followMap()) ?? null;

    // Drive the draft handles in the level color from the first paint;
    // setDraftStyle updates the same options live when the level changes mid-edit.
    this.applyZoneDraftStyle(this.color);

    // Layer the drag/insert cursor over a handle and the grab cursor over the fill interior
    // above the locked "+" create cursor, which shows again off the shape.
    this.detachHoverCursor = this.attachHoverCursor();

    // Attach the shared map-level cursor re-assert LAST, after draw.start() has
    // wired TerraDraw's own move handler, so MapLibre dispatches the re-pin after
    // TerraDraw and it wins any listener-order race. TerraDraw does not clobber the
    // cursor on empty map today, so this is a no-op write there; it is the uniform
    // regression net every lock-holding engine holds. Null on the factory-only path.
    this.detachCursorReassert = this.attachCursorReassert();
  }

  setDraftStyle(style: { color: string }): void {
    // The edit is over. A disposed engine writes and starts nothing, wherever it was disposed.
    if (this.disposed) {
      return;
    }

    this.color = readEditColor(style.color, zoneRefusal.engine);

    // A stopped instance refuses a mode's options. The replay styles the scene in the color
    // held above.
    if (this.detached) {
      return;
    }

    this.applyZoneDraftStyle(this.color);
  }

  readDraft(): Polygon | null {
    // The edit is over, and a disposed engine holds no draft.
    if (this.disposed) {
      return null;
    }

    // The base contract's TDraft is the geometry alone (the restorable snapshot);
    // the wider ZoneDraft — geometry + mode + the programmatic flag — is composed
    // by the client when it hands a draft out, the same split the segment engine
    // takes (readDraft returns Position[], SegmentDraft is the emit type).
    //
    // The store is empty between the detach and the replay, so the shape is the one the engine
    // holds for the replay: the geometry applied since the detach, or the one the detach read.
    // It is answered as a copy, as a read off the store is.
    if (this.detached) {
      const held = this.heldDraft ?? this.detachedGeometry;

      return held === null
        ? null
        : { coordinates: held.coordinates.map(copyPositions), type: "Polygon" };
    }

    return this.currentGeometry();
  }

  applyDraft(geometry: Polygon): void {
    // The edit is over. A disposed engine writes and starts nothing, wherever it was disposed.
    if (this.disposed) {
      return;
    }

    // Reject a geometry that is not a Polygon (the shape every zone mode draws) so
    // a malformed restore is a no-op rather than corrupting the feature.
    if (!this.geometryMatchesMode(geometry)) {
      return;
    }

    // A stopped instance refuses every write, so a geometry applied between the detach and the
    // replay is held, the latest one alone, and the replay writes it when it ends.
    if (this.detached) {
      // Held as the world shape, at the precision it is drawn at: the replay chooses its frame.
      this.heldDraft = drawablePolygon(geometry, 0);

      return;
    }

    // No shape yet: a create has drawn nothing, and `updateFeatureGeometry` throws for an id the
    // store does not hold. The write is the shape's first, so it lands as a seed, which also
    // selects it. The seed's own change reports it, settled and programmatic.
    if (this.draw.getSnapshotFeature(this.activeFeatureId) === undefined) {
      this.seedFeature(geometry);

      return;
    }

    // The shape is held in its own frame, which is not the standing one when it sits on the
    // other side of the planet from the shape it replaces. The frame moves before the write, so
    // the change the write fires is read and drawn in it, and moves back when the library
    // refuses the shape: it validates before it writes, so the shape that stands is still held
    // in the frame it was written in.
    const standingFrame = this.frame.longitude;
    this.frame.longitude = polygonFrameLongitude(geometry);
    try {
      this.write(() =>
        updateDrawGeometry(
          this.draw,
          this.activeFeatureId,
          drawablePolygon(geometry, this.frame.longitude),
          zoneRefusal,
        ),
      );
    } catch (error) {
      this.frame.longitude = standingFrame;
      throw error;
    }
  }

  dispose(): void {
    // An edit that ends refuses nothing more, so a host showing why the last gesture was
    // refused stops showing it.
    this.tellRefused(false);

    // Drop the map-level cursor re-assert FIRST so a move landing during teardown
    // cannot re-pin a lock for an edit that has ended — the same listeners-before-
    // instance ordering every lock-holding engine uses.
    this.detachCursorReassert?.();
    this.detachCursorReassert = null;
    this.detachFrameFollow?.();
    this.detachFrameFollow = null;

    // Drop the hover cursor before the instance, so a pointer event landing after the teardown
    // cannot tear the (still-locked) "+" create cursor down: the same listeners-before-instance
    // ordering the segment engine uses.
    this.detachHoverCursor?.();
    this.detachHoverCursor = null;
    this.cursor?.popOverride();

    // A dispose inside the detach window ends an edit whose replay never comes, so what the
    // engine held for it goes with the edit and a late read answers no zone. The window's flag
    // stays raised: a late write is dropped where the stopped library would refuse it. Set
    // before the library is cleared and stopped, so the edit is over whatever they throw.
    this.disposed = true;
    this.heldDraft = undefined;
    this.detachedGeometry = null;

    // Drop the listeners by reference, then clear the store (removing the rendered
    // features) and stop TerraDraw (removing its sources + layers from the style). The
    // clear is guarded on `enabled` because `TerraDraw.clear()` runs `checkEnabled()`
    // and throws on a stopped instance: a dispose landing inside the detach window —
    // an edit ended while a base-map switch is still waiting for its style — reaches
    // an instance `detachBeforeStyleReload` already stopped. The library is stopped
    // even where its clear throws, so none of its listeners outlives the edit, and the
    // fault reaches the caller once it has.
    this.detachDrawListeners();
    try {
      if (this.draw.enabled) {
        this.draw.clear();
      }
    } finally {
      this.draw.stop();
    }
  }

  /**
   * detachBeforeStyleReload stops TerraDraw before the swap, so the replay's `start()`
   * actually re-registers the adapter. See {@link EditEngine.detachBeforeStyleReload}
   * for why the pair is needed and why the order is load-bearing: the adapter's
   * `unregister()` removes five layers and three sources unguarded, which succeeds
   * silently on the outgoing style and is noisy-then-fatal on the incoming one.
   *
   * The geometry is read off the store FIRST, because `stop()` empties it — the adapter's
   * base `unregister()` ends in its own `clear()`, which calls back through `onClear` into
   * `_store.clear()`. And the listeners come off before that, so the deletion the clear
   * emits is not turned into a draft saying the user erased their zone mid-swap.
   */
  detachBeforeStyleReload(): void {
    // The edit is over. A disposed engine writes and starts nothing, wherever it was disposed.
    if (this.disposed) {
      return;
    }

    // A second detach before the replay reads a store the first one emptied: the geometry held
    // for the replay stands.
    if (this.detached) {
      return;
    }

    this.detached = true;
    this.detachedGeometry = this.currentGeometry();
    this.detachDrawListeners();
    this.draw.stop();
  }

  /**
   * attachDrawListeners wires the change + finish listeners onto the (re-)started
   * TerraDraw instance. Shared by the constructor and the style-reload replay so both
   * paths subscribe identically, and by reference so {@link detachDrawListeners} can
   * take exactly them back off.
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
   * replayAfterStyleReload re-renders the active edit's scene after a base-map
   * switch wiped the style. It re-attaches what setStyle tore down: the library's
   * layers + change listener, the editable feature, its color, and the hover cursor over
   * its handles and fill (its TerraDraw point/fill layers are rebuilt). Unlike the segment
   * engine it binds no click grammar of its own, so the hover cursor and the re-assert are
   * the only map-level listeners it rewires, each detached before it is attached again.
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
    const geometry = this.detachedGeometry ?? this.currentGeometry();
    this.detachedGeometry = null;
    this.detached = false;

    // Re-start the instance on the fresh style and re-attach the change + finish
    // listeners so post-switch edits — and a create-draw still mid-draw that
    // completes after the switch — still flow out.
    this.draw.start();
    this.attachDrawListeners();

    if (geometry) {
      // Cleared before the re-seed, because the STORE survives a style swap while the
      // adapter's layers do not. `addFeatures` reports an id already in the store
      // invalid rather than throwing, so a bare re-seed would add nothing and the
      // re-registered layers would stay empty; and a shape drawn interactively lives
      // under TerraDraw's own generated id, so re-seeding under `featureId` beside it
      // would leave two shapes on screen. The geometry above was read before this ran.
      this.draw.clear();
      this.seedFeature(geometry);
    } else {
      // No committed geometry yet (a create still mid-draw before its first
      // qualifying shape): re-enter the draw mode so drawing resumes on the
      // fresh style, mirroring the constructor's create path.
      this.frameOnMapCenter();
      this.draw.setMode(this.drawModeName);
    }

    this.applyZoneDraftStyle(this.color);

    // Re-attach the hover cursor over the rebuilt point and fill layers.
    this.detachHoverCursor?.();
    this.detachHoverCursor = this.attachHoverCursor();

    // Rebuild the map-level cursor re-assert LAST, after the re-started TerraDraw
    // re-wired its own move handler, so the re-pin keeps dispatching after it. The
    // re-assert binds nothing to the torn-down scene, but detaching + re-attaching
    // here re-establishes that listener-order against the rebuilt TerraDraw the way
    // the constructor does, net-zero (the previous detach ran on the old wiring).
    this.detachCursorReassert?.();
    this.detachCursorReassert = this.attachCursorReassert();

    // The geometry applied while the instance was stopped lands last, on the scene the lines
    // above rebuilt, as it would have landed outside the window.
    const held = this.heldDraft;
    this.heldDraft = undefined;
    if (held !== undefined) {
      applyHeldWrite(() => this.applyDraft(held));
    }
  }

  /**
   * handleChange is the single fan-out the per-edit change listener calls on every
   * geometry change (interactive draw/drag or programmatic write). It reads the
   * current shape and emits it through the sink with the programmatic flag; a
   * change that leaves no qualifying geometry (a cleared store, a half-drawn shape
   * below the geometry's floor) is dropped rather than emitting a null draft —
   * ZoneDraft has no null geometry, so the absence of a shape is "no draft yet".
   *
   * The phase follows the change's origin. A change TerraDraw makes under the pointer (a
   * vertex drag, a whole-shape drag, a midpoint insert) is one frame of a gesture its
   * `finish` closes, so it is `live` and {@link handleFinish} settles it. A store-API write
   * is whole when it lands, so it is `settled`.
   */
  private handleChange(ids: (string | number)[], _type: string, programmatic: boolean): void {
    // Only the active feature's changes drive the draft. Before a create-draw
    // finishes (and handleFinish adopts the drawn id), the in-progress feature
    // lives under a TerraDraw-assigned id that is not yet the activeFeatureId, so
    // its mid-draw changes are skipped — the completed shape emits once, on finish.
    // A stray change for any other feature is likewise ignored. After finish, the
    // reshape changes for the adopted id flow through.
    if (!ids.includes(this.activeFeatureId)) {
      return;
    }

    const geometry = this.currentGeometry();
    if (!geometry) {
      return;
    }

    // A live frame opens the gesture its finish settles. A programmatic write (an undo or a
    // redo landing mid-drag) closes any gesture still open, because it replaces the shape the
    // gesture moved, so the release that follows has nothing left to record.
    const phase: DraftPhase = programmatic ? "settled" : "live";
    this.gestureOpen = phase === "live";

    this.emit({ geometry, mode: this.mode, phase, programmatic });
  }

  /**
   * handleFinish runs when TerraDraw finishes a gesture, and does one of two things.
   *
   * A finish on the active feature closes a reshape (a coordinate drag, a whole-shape drag, a
   * midpoint insert, a coordinate delete), which reached the draft as `live` frames. It emits
   * the shape as it stands once more, `settled` and interactive, so a history subscriber records
   * the whole gesture as one step. A finish that closes no live frame emits nothing: the select
   * mode finishes every pointer release, a release that moved nothing included.
   *
   * Any other finish completes a create-draw: a circle, sector or sensor sized on release, a
   * polygon closed, a freehand area traced to its end. The drawn feature carries the id
   * strategy's TerraDraw-assigned id, not featureId, so until this fires the feature is
   * invisible to the featureId-keyed reads and no draft emits. The handler adopts the drawn id
   * as the active id, switches out of the draw mode into the select mode and selects the
   * feature (so only ONE shape is ever drawn and it becomes reshapeable), and emits the finished
   * geometry as a settled, interactive draft so the consumer's draft and Save light up. The draw
   * is the whole gesture, since its frames were never emitted.
   *
   * The adoption runs once per drawn shape. A finish whose feature does not read back as the
   * active mode's geometry kind (a transient or mismatched store state) is left for the next
   * qualifying signal rather than adopted.
   */
  private handleFinish(id: string | number): void {
    if (id === this.activeFeatureId) {
      this.settleGesture();

      return;
    }

    if (this.drawCompleted) {
      return;
    }

    // Read + narrow the just-drawn feature before adopting its id, so a finish on
    // a transient/mismatched shape (or the Point the store union admits) is left
    // for the next qualifying signal rather than committing a stale active id.
    const geometry = this.geometryOf(id);
    if (!geometry) {
      return;
    }

    this.drawCompleted = true;
    this.activeFeatureId = id;

    // Switch out of the draw mode so a second shape cannot be started, and select
    // the just-drawn feature so its vertices/midpoints render for reshaping (for
    // the vertex-editable modes).
    this.draw.setMode(SELECT_MODE);
    this.draw.selectFeature(id);

    // Emit the completed shape as an interactive draft so onZoneDraftChange fires
    // and the create Save enables.
    this.gestureOpen = false;
    this.emit({ geometry, mode: this.mode, phase: "settled", programmatic: false });
  }

  /**
   * settleGesture emits the active shape once more, `settled` and interactive, when a reshape
   * that emitted `live` frames finishes, and does nothing when none is open.
   */
  private settleGesture(): void {
    if (!this.gestureOpen) {
      return;
    }

    const geometry = this.currentGeometry();
    if (!geometry) {
      return;
    }

    this.gestureOpen = false;
    this.emit({ geometry, mode: this.mode, phase: "settled", programmatic: false });
  }

  /**
   * seedFeature adds the editable zone feature, selects it, and shows its handles
   * (for the vertex-editable modes). The feature carries the active draw mode name
   * in `properties.mode` so TerraDraw renders it under the right mode's styling. A
   * seed that is not a Polygon (the shape every zone mode draws) is ignored.
   */
  private seedFeature(geometry: Polygon): void {
    if (!this.geometryMatchesMode(geometry)) {
      return;
    }

    // A seed is held in its own frame. The frame moves before the write, so the change the write
    // fires is read and drawn in it, and moves back when the library refuses the seed.
    const standingFrame = this.frame.longitude;
    this.frame.longitude = polygonFrameLongitude(geometry);
    const feature: GeoJSONStoreFeatures = {
      geometry: drawablePolygon(geometry, this.frame.longitude),
      id: this.featureId,
      properties: { mode: this.drawModeName },
      type: "Feature",
    };
    // Read before anything follows it: a seed the library refuses is in no store to select.
    try {
      this.write(() => addDrawFeature(this.draw, feature, zoneRefusal));
    } catch (error) {
      this.frame.longitude = standingFrame;
      throw error;
    }
    // The seed always lands under featureId, so re-anchor the active id to it. A
    // style-reload replay re-seeds the current shape (whatever id it had drawn
    // under) back under featureId, so the reads that follow must track featureId
    // again rather than a stale create-draw id.
    this.activeFeatureId = this.featureId;
    this.draw.setMode(SELECT_MODE);
    this.draw.selectFeature(this.featureId);
  }

  /**
   * applyZoneDraftStyle pushes the level color onto the active draw mode's styles
   * and the select mode's styles so the drawn area, its outline, vertices, and the
   * midpoint-insert handles all render in the level color. updateModeOptions
   * accepts a partial options object, so only the styling keys are sent; it runs
   * while the modes are started, recoloring live. The color was held to `#rrggbb` as
   * it was handed over ({@link readEditColor}). Every mode draws a Polygon area, so they
   * all share the
   * fillColor/outlineColor keys; the select mode colors the selected shape + its
   * handles.
   */
  private applyZoneDraftStyle(hex: `#${string}`): void {
    // updateModeOptions is keyed by the mode NAME with the class passed as the
    // generic type argument so the styling keys are type-checked against that
    // mode's styling. Every zone mode draws a Polygon and shares the fill/outline
    // keys, so the one polygon styling path serves them all.
    this.applyPolygonDrawStyle(hex);

    this.draw.updateModeOptions<typeof TerraDrawSelectMode>(SELECT_MODE, {
      styles: {
        midPointColor: hex,
        selectedLineStringColor: hex,
        selectedPointColor: hex,
        selectedPolygonColor: hex,
        selectedPolygonOutlineColor: hex,
        selectionPointColor: hex,
      },
    });
  }

  /**
   * applyPolygonDrawStyle pushes the level color onto whichever zone draw mode is
   * active (circle/polygon/sector/sensor/freehand). All five draw a Polygon and
   * share the fillColor/outlineColor/outlineWidth keys, but each is a distinct mode
   * class for the typed updateModeOptions generic, so the call is dispatched per
   * mode rather than cast through a shared supertype — keeping the styling keys
   * type-checked against the concrete mode the way the segment engine does.
   */
  private applyPolygonDrawStyle(hex: `#${string}`): void {
    const styles = { fillColor: hex, fillOpacity: 0.2, outlineColor: hex, outlineWidth: 2 };
    switch (this.mode) {
      case "circle":
        this.draw.updateModeOptions<typeof TerraDrawCircleMode>(this.drawModeName, { styles });

        return;
      case "polygon":
        this.draw.updateModeOptions<typeof TerraDrawPolygonMode>(this.drawModeName, { styles });

        return;
      case "sector":
        this.draw.updateModeOptions<typeof TerraDrawSectorMode>(this.drawModeName, { styles });

        return;
      case "sensor":
        this.draw.updateModeOptions<typeof TerraDrawSensorMode>(this.drawModeName, { styles });

        return;
      case "freehand":
        this.draw.updateModeOptions<typeof TerraDrawFreehandMode>(this.drawModeName, { styles });

        return;
    }
  }

  /**
   * currentGeometry reads the editable feature's current shape from the TerraDraw
   * store, narrowed to the Polygon every zone mode produces — or null when the
   * feature is gone or its kind does not match (a transient state mid-draw). The
   * narrowing keeps the ZoneDraft geometry honest: a zone draft is always a Polygon.
   */
  private currentGeometry(): Polygon | null {
    return this.geometryOf(this.activeFeatureId);
  }

  /**
   * geometryOf reads one feature's shape from the TerraDraw store by id and narrows
   * it to the Polygon every zone mode produces — or null when the feature is gone or
   * its kind does not match (a transient state mid-draw, or the Point geometry the
   * store union also admits). currentGeometry reads the active feature through it;
   * the finish handler reads the just-drawn feature through it before adopting that
   * id, so the narrowing that keeps the ZoneDraft geometry honest lives in one place.
   */
  private geometryOf(id: string | number): Polygon | null {
    const feature = this.draw.getSnapshotFeature(id);
    if (!feature) {
      return null;
    }

    const geometry = feature.geometry;

    return geometry.type === "Polygon" ? worldPolygon(geometry, this.frame.longitude) : null;
  }

  /**
   * heard tells the host whether a verdict on a gesture refused it ({@link tellRefused}) and
   * answers the verdict as it came.
   */
  private heard(verdict: ReturnType<ZoneOutlineValidation>): ReturnType<ZoneOutlineValidation> {
    this.tellRefused(!verdict.valid);

    return verdict;
  }

  /**
   * tellRefused tells the host through `onOutlineRefusedChange` whether the latest gesture was
   * refused, when that changed since it was last told. A listener that throws stops no gesture:
   * its fault is handed to the runtime on a microtask.
   */
  private tellRefused(refused: boolean): void {
    if (refused === this.refused) {
      return;
    }

    this.refused = refused;
    try {
      this.onOutlineRefusedChange?.(refused);
    } catch (fault) {
      surfaceFault(fault);
    }
  }

  /**
   * write runs one write of the engine's own into the store, a seed or an applied draft, with
   * the draw mode's validation stood down for as long as it runs: the shape is the host's, an
   * undo, a redo or a proposal, and a saved outline that crosses itself has to open to be
   * repaired. A write made from inside another, by a sink the first one told, leaves the outer
   * one as it found it.
   */
  private write(store: () => void): void {
    const outer = this.writing;
    this.writing = true;
    try {
      store();
    } finally {
      this.writing = outer;
    }
  }

  /**
   * standingRing reads the outer ring the store holds for the edit, as the library holds it, or
   * null while it holds none: what a reshape is judged against.
   */
  private standingRing(): Position[] | null {
    const geometry = this.draw.getSnapshotFeature(this.activeFeatureId)?.geometry;

    return geometry?.type === "Polygon" ? (geometry.coordinates[0] ?? null) : null;
  }

  /**
   * emit hands a draft to the host's sink. A sink that throws stops neither the write that
   * reported the draft nor the library's own listeners after this one: its fault is handed to
   * the runtime on a microtask.
   */
  private emit(draft: Parameters<EmitZoneDraft>[0]): void {
    try {
      this.emitDraft(draft);
    } catch (fault) {
      surfaceFault(fault);
    }
  }

  /**
   * frameOnMapCenter lays the frame where the map looks, for an edit that holds no shape yet:
   * what is drawn next is drawn on screen, so it lands inside the range the library holds.
   */
  private frameOnMapCenter(): void {
    this.frame.longitude = frameLongitudeFor([this.map.getCenter().lng]);
  }

  /**
   * followMap moves the frame to where the map stopped, while the library holds nothing: no
   * shape, and no draw under way. A frame that moved under a feature would draw it half a turn
   * from where it is, so a store that holds one keeps its frame.
   */
  private followMap(): void {
    // Stopped for a style reload, the store is empty whatever the edit holds, and the replay
    // lays the frame itself.
    if (this.disposed || this.detached) {
      return;
    }

    if (this.draw.getSnapshot().length === 0) {
      this.frameOnMapCenter();
    }
  }

  /**
   * geometryMatchesMode reports whether a geometry is the Polygon every zone mode
   * draws. The single guard seedFeature and applyDraft read so a non-Polygon shape
   * is never written into the store.
   */
  private geometryMatchesMode(geometry: Polygon): boolean {
    return geometry.type === "Polygon";
  }

  /**
   * attachCursorReassert subscribes the shared map-level mousemove re-assert that
   * re-pins the held "+" create cursor (or an override above it) after a future
   * cursor clobber on a plain move. TerraDraw's draw + select modes write the
   * canvas cursor only over a handle today, never on empty map, so this is a no-op
   * write there — it is the uniform regression net every lock-holding engine holds,
   * so a TerraDraw version that starts clobbering the cursor on a plain move is
   * already covered. Attached LAST (after draw.start() wires TerraDraw's handler)
   * so MapLibre dispatches the re-pin after TerraDraw, and the shared utility leaves
   * drag-pan untouched (a zone edit never locks the map). A no-op (null detach)
   * when the event engine or cursor controller is absent — the factory-only path.
   */
  private attachCursorReassert(): (() => void) | null {
    if (!this.events || !this.cursor) {
      return null;
    }

    return attachCursorReassert(this.events, this.cursor);
  }

  /**
   * attachHoverCursor layers the edit's hover cursor over the locked "+" create cursor, through
   * the shared {@link attachEditHoverCursor}: the `move` cursor over a draggable vertex,
   * "pointer" over an insert midpoint, and grab (grabbing while pressed) over the polygon fill,
   * whose drag translates the whole zone. A handle wins over the fill it sits on, so an imprecise
   * vertex grab reshapes rather than translates. Circle, sector and sensor render no handles, so
   * only the fill answers for them. A no-op (empty detach) when the event engine or cursor
   * controller is absent, the factory-only unit-test path.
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
        {
          kind: "handle",
          layerId: ZONE_VERTEX_LAYER_ID,
          midpointProperty: TERRA_DRAW_MID_POINT_PROPERTY,
        },
        { kind: "interior", layerId: ZONE_FILL_LAYER_ID },
      ],
      map: this.map,
    });
  }
}
