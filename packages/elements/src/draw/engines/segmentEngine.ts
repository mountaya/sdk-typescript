import type { Position } from "geojson";
import type { MapLayerMouseEvent, Map as MapLibreMap } from "maplibre-gl";
import {
  type GeoJSONStoreFeatures,
  TerraDraw,
  type TerraDrawEventListeners,
  TerraDrawLineStringMode,
  TerraDrawSelectMode,
} from "terra-draw";

import type { MapEventEngine } from "../../compose/engines/events.js";
import {
  attachCursorReassert,
  attachEditHoverCursor,
  type CursorEngine,
} from "../../editing/engines/cursor.js";
import type {
  EmitSegmentDraft,
  EmitSegmentViaPrompt,
  SegmentEditEngine,
} from "../../editing/rules/engine.js";
import { readEditColor } from "../../editing/rules/positions.js";
import type { DraftPhase, SegmentEditOptions } from "../../editing/rules/types.js";
import { SEGMENT_MIN_VIAS } from "../../geo/rules/segmentGeometry.js";
import { inDevelopment } from "../../rules/inDevelopment.js";
import { notifyListeners } from "../../rules/listeners.js";
import type { SegmentAnalyzeFn, SegmentRoute } from "../../seams/rules/segmentRoute.js";
import {
  clampCoordinatePrecision,
  nearestEdgeInsertion,
  nearestVertex,
  pointerPosition,
} from "../rules/insertVertex.js";
import { refuseSegmentSeed, samePoint } from "../rules/seeds.js";
import { SNAP_THRESHOLD_PX } from "../rules/snap.js";
import {
  addDrawFeature,
  applyHeldWrite,
  copyPositions,
  type DrawFactory,
  type DrawRefusalSubject,
  drawIdStrategy,
  isProgrammaticChange,
  SELECT_MODE,
  TERRA_DRAW_MID_POINT_PROPERTY,
  updateDrawGeometry,
} from "../rules/terraDrawShared.js";
import { FramedMapLibreAdapter } from "./framedAdapter.js";

// The TerraDraw mode name the editable line is registered under. A freehand
// linestring segment is a single LineString feature the user shapes directly —
// clicking to add points and dragging to reshape. The mode stays REGISTERED as
// the feature's home mode and the carrier of the start-vertex validation
// (addFeatures + every updateFeatureGeometry validate against it), but it is
// never entered: every gesture runs in the select mode below, so the line is
// built and reshaped through store-API writes rather than a native draw session.
const EDIT_MODE = "linestring";
// SELECT_MODE is the ONLY mode the engine ever enters: the editable feature lives selected in
// it so its vertices, midpoints, and drag/delete handles render, and every click-append/splice
// is a store-API write against the selected feature.
// The id prefix every TerraDraw-rendered source + layer is namespaced with,
// so a teardown leaves no orphan TerraDraw layer behind and the prefix never
// collides with the manifest tile layers.
const SEGMENT_TERRADRAW_PREFIX = "td-edit";

// The MapLibre layer id the TerraDraw adapter renders every point feature on
// — the editable linestring's own vertices, the select mode's selection-point
// handles, AND the insert-midpoints between vertices all share this layer (the
// adapter keys layer ids by geometry kind, not by feature role). The engine
// listens on it to layer the drag/insert affordance cursor over the base edit
// cross while the pointer sits on a handle, even though the cross stays locked
// underneath.
const SEGMENT_VERTEX_LAYER_ID = `${SEGMENT_TERRADRAW_PREFIX}-point`;

// The debounce window the freehand engine coalesces geometry changes into one
// analyzeFn round-trip over. A drag or a rapid vertex insert fires many `change`
// events in quick succession; analyzing each one would ship a redundant ORS
// round-trip per frame. Waiting out a short quiet period collapses a burst into
// a single analyze for the line's final shape. It mirrors the directions
// engine's per-via routing being naturally rate-limited by the SDK, here made
// explicit because TerraDraw emits a raw change per edit.
const ANALYZE_DEBOUNCE_MS = 300;

/** segmentRefusal names this engine and its shape in the error for a line TerraDraw refuses. */
const segmentRefusal: DrawRefusalSubject = {
  engine: "TerraDrawLinestringSegmentEngine",
  shape: "line",
};

/** liesOn reads whether an end of a line is the point a pin names, where there are both. */
const liesOn = (end: Position | undefined, pin: Position | undefined): boolean =>
  end !== undefined && pin !== undefined && samePoint(end, pin);

/**
 * normalizeDraftLine collapses runs of consecutive identical coordinates in a
 * draft line to a single vertex. The engine seeds and holds a degenerate
 * two-identical-point LineString `[p, p]` while a chained or from-scratch segment
 * has only its start committed (TerraDraw accepts `[p, p]` and renders its start
 * handle), so the line reads as one effective point until a real second vertex
 * lands. Normalizing before the two-point floor check makes that degenerate emit
 * a single via — the below-floor branch — so Save stays closed and no analyze
 * fires until the line genuinely has two distinct vertices. It is pure: the input
 * is never mutated.
 */
const normalizeDraftLine = (line: readonly Position[]): Position[] => {
  const collapsed: Position[] = [];
  for (const coordinate of line) {
    const previous = collapsed[collapsed.length - 1];
    if (!previous || previous[0] !== coordinate[0] || previous[1] !== coordinate[1]) {
      collapsed.push(coordinate);
    }
  }

  return collapsed;
};

/**
 * pinFirstCoordinate is the start-vertex guard for the segment engine.
 * TerraDraw has no per-coordinate-index lock, so pinning the first
 * coordinate to the previous segment's end (the append-only chain's
 * continuity) is expressed through the mode's `validation` callback: any
 * interactive coordinate update is rejected when its result would move or
 * remove the first coordinate, while every other coordinate stays free.
 *
 * The guard runs on every updateType TerraDraw reports — including the
 * provisional updates a drag emits mid-gesture — so a start-vertex drag is
 * rejected at every step rather than slipping through on a provisional
 * frame; an update that leaves the head intact and moves only the tail
 * validates true. The pinned reference is read through a getter so it
 * tracks the feature's current head (re-seeded on `applyDraft`).
 */
const pinFirstCoordinate =
  (firstCoordinate: () => Position | undefined) =>
  (feature: GeoJSONStoreFeatures): { valid: boolean; reason?: string | undefined } => {
    const pinned = firstCoordinate();
    if (!pinned) {
      return { valid: true };
    }

    const geometry = feature.geometry;
    if (geometry.type !== "LineString") {
      return { valid: true };
    }

    const head = geometry.coordinates[0];
    if (!head) {
      // The first coordinate was removed (a delete of vertex 0) — reject it.
      return { reason: "vertex 0 is pinned", valid: false };
    }

    if (!samePoint(head, pinned)) {
      return { reason: "vertex 0 is pinned", valid: false };
    }

    return { valid: true };
  };

/**
 * pinLastCoordinate is the end-vertex guard, the exact mirror of
 * {@link pinFirstCoordinate}: it rejects any interactive update that would move or
 * remove the final coordinate while the edit's end is pinned to the next segment's
 * start. Set only for an insert; an append or a reshape leaves its tail free and
 * passes no pin, so the guard reads undefined and admits everything.
 */
const pinLastCoordinate =
  (lastCoordinate: () => Position | undefined) =>
  (feature: GeoJSONStoreFeatures): { valid: boolean; reason?: string | undefined } => {
    const pinned = lastCoordinate();
    if (!pinned) {
      return { valid: true };
    }

    const geometry = feature.geometry;
    if (geometry.type !== "LineString") {
      return { valid: true };
    }

    const tail = geometry.coordinates.at(-1);
    if (!tail) {
      // The last coordinate was removed (a delete of the end vertex) — reject it.
      return { reason: "the last vertex is pinned", valid: false };
    }

    if (!samePoint(tail, pinned)) {
      return { reason: "the last vertex is pinned", valid: false };
    }

    return { valid: true };
  };

/**
 * bothBoundariesPinned composes the two boundary guards into the single
 * `validation` callback TerraDraw accepts, so an insert can lock its start AND its
 * end at once. An update must satisfy both; the first refusal wins, so the reason
 * names the boundary that actually blocked it.
 */
const bothBoundariesPinned =
  (
    first: (feature: GeoJSONStoreFeatures) => { valid: boolean; reason?: string | undefined },
    last: (feature: GeoJSONStoreFeatures) => { valid: boolean; reason?: string | undefined },
  ) =>
  (feature: GeoJSONStoreFeatures): { valid: boolean; reason?: string | undefined } => {
    const head = first(feature);
    if (!head.valid) {
      return head;
    }

    return last(feature);
  };

/**
 * defaultSegmentDrawFactory builds the production TerraDraw for a segment
 * edit: the MapLibre adapter namespaced by prefixId, a permissive id strategy
 * that accepts the store's segment ids (TerraDraw rejects any non-UUID4 id
 * by default), and the two modes the editor needs — the linestring mode as the
 * editable feature's home + validation carrier (never entered), and a select
 * mode whose coordinate flags expose draggable, deletable midpoints while the
 * whole feature stays non-draggable (so only vertices and inserted midpoints
 * move).
 */
const defaultSegmentDrawFactory: DrawFactory = ({ map, prefixId, validation }) =>
  new TerraDraw({
    adapter: new FramedMapLibreAdapter({ map, prefixId }, { longitude: 0 }),
    idStrategy: drawIdStrategy,
    modes: [
      // The linestring mode is the editable feature's home mode and the carrier of
      // the start-vertex pin validation, but it is never entered — the engine
      // builds and reshapes the line through select-mode writes — so it needs no
      // `editable` draw affordance.
      new TerraDrawLineStringMode({ validation }),
      new TerraDrawSelectMode({
        // An empty-map click must NOT deselect the line: the click grammar keeps
        // the feature selected for the whole edit so a click always appends/splices
        // rather than dropping the selection (and its handles) out from under the
        // next gesture. Midpoint insertion is unaffected by this flag.
        allowManualDeselection: false,
        flags: {
          [EDIT_MODE]: {
            feature: {
              // Only individual coordinates and inserted midpoints move; the
              // whole feature does not drag (that would translate the line
              // wholesale). Deleting a coordinate is NOT TerraDraw's to do: a
              // gesture on a handle is ambiguous (remove it, or route through it
              // again to close a loop), so the engine intercepts it and asks
              // instead — see attachClickInsert / attachVertexPrompt.
              coordinates: { deletable: false, draggable: true, midpoints: true },
              draggable: false,
              validation,
            },
          },
        },
        // Null out the select mode's own key handling: Escape must cancel the edit
        // at the app level (not silently deselect the feature) and Delete/Backspace
        // must not wipe the whole line — a single-vertex delete goes through the
        // engine's own ask-the-user prompt.
        keyEvents: null,
      }),
    ],
  });

/**
 * TerraDrawLinestringSegmentEngine implements the freehand-linestring
 * segment-edit engine the MapLibreClient builds for a `linestring` edit. It owns
 * one TerraDraw instance for the duration of the edit and emits draft coordinates
 * through the injected sink. The engine gives freehand editing the directions
 * grammar — a map click adds a point, Save completes the line — with no native
 * draw session and no finish gesture. Everything runs in the select mode over one
 * feature keyed on `featureId`: a from-scratch segment starts empty and the first
 * click seeds it; a chained segment opens with the previous segment's end already
 * pinned as a degenerate `[start, start]` line so the start handle is present from
 * the first paint; an existing segment is seeded and reshaped. The pinned-start
 * guard locks vertex 0 to the previous segment's end (the append-only chain's
 * continuity), and `setDraftStyle` recolors the rendered scene live so a mid-edit
 * color change reads instantly.
 */
export class TerraDrawLinestringSegmentEngine implements SegmentEditEngine {
  private readonly draw: TerraDraw;
  // The id the editable line lives under in the TerraDraw store for the whole
  // edit. Every store read/write (currentLine, applyDraft, the click grammar,
  // select) keys off it. The line is created directly under this id on the first
  // click (or seeded under it), so there is no second TerraDraw-assigned id to
  // reconcile the way a native draw session would produce.
  private readonly featureId: string;
  // The start-vertex lock the guard reads, set only when a pin is passed: a non-first
  // reshape seeds the saved line with vertex 0 = the saved head, and a chained segment
  // opens with vertex 0 = the previous segment's end, both pinning it from the first
  // paint; a first segment (from-scratch or an existing reshape) passes no pin and
  // leaves it undefined so vertex 0 stays freely draggable. applyDraft re-pins it to
  // the restored head only while it is already locked, so the guard tracks the applied
  // draft rather than a stale head.
  private pinnedFirst: Position | undefined;
  // The end-vertex lock, the mirror of pinnedFirst: set only for an insert, whose
  // last vertex is the NEXT segment's start. It also redirects the click grammar,
  // which splices in front of the pin rather than appending past it, so the drawn
  // line always finishes on its neighbour. Undefined for every other edit, leaving
  // the tail freely draggable. applyDraft re-pins it the same way as the head.
  private pinnedLast: Position | undefined;
  // The two boundaries the edit opened pinned on, as they are drawn, kept for the whole edit. The
  // click that starts a line where an applied draft left none releases both locks, and an applied
  // draft that puts the line back on one of these points locks that end again.
  private readonly firstPinAtOpen: Position | undefined;
  private readonly lastPinAtOpen: Position | undefined;
  // The single boundary pin a one-sided insert or an append opens on, held so
  // applyDraft can restore the degenerate `[pin, pin]` line when an undo steps the
  // edit back to empty. Undefined for a from-scratch first segment (no neighbour),
  // for a reshape (whose undo history never steps below the seeded line), and for a
  // two-sided insert (which opens on a real two-point line, not a degenerate).
  private readonly chainSeedPin: Position | undefined;
  // True only while the engine itself is writing the line through the store API in
  // response to a user click (create, tail-append, mid-edge splice, degenerate tail
  // replace). TerraDraw tags every store-API write `{origin:"api"}`, which
  // handleChange would otherwise read as programmatic and skip from undo history;
  // this flag overrides that so a clicked point records as an interactive edit —
  // directions parity, where every added via is its own undo step, and where a
  // splice becomes individually undoable. It never wraps a genuinely programmatic
  // write (applyDraft, a seed), so those stay out of history.
  private interactiveWrite = false;
  // True once an interactive (non-programmatic) change has landed since the last
  // map mousedown — the signal that TerraDraw already consumed the current gesture
  // (a vertex drag, a midpoint insert). The click grammar reads it to skip its own
  // append/splice on that same gesture, so a midpoint-handle click inserts once
  // (TerraDraw on pointerup) rather than twice (a second splice on the following
  // map click). Reset on every mousedown.
  private gestureConsumed = false;
  // True while a TerraDraw gesture has emitted `live` frames that no `settled` draft has
  // closed yet. TerraDraw's `finish` closes the gesture, and it fires on every pointer release
  // in the select mode, a drag the pin guard refused at every step included, so the finish
  // settles only a gesture that actually emitted a frame.
  private gestureOpen = false;
  // The stable change and finish listener references the engine registers on the TerraDraw
  // instance, held so a style-reload replay can `off` the previous binding before `on`-ing
  // again rather than stacking a duplicate listener per replay.
  private readonly changeHandler: TerraDrawEventListeners["change"];
  private readonly finishHandler: TerraDrawEventListeners["finish"];
  // The line read off the store by {@link detachBeforeStyleReload}, held for the replay to
  // re-seed from. It exists because stopping TerraDraw EMPTIES the store: `stop()`
  // unregisters the adapter, whose base `unregister()` ends in its own `clear()`, which
  // calls back through `onClear` into `_store.clear()`. So by the time the replay runs there
  // is nothing left to read, and a replay that re-registered the adapter correctly still
  // came back to empty layers. Null while no swap is in flight.
  private detachedLine: Position[] | null = null;
  // Whether TerraDraw is stopped for a style reload: raised by the detach, lowered by the replay.
  // While it is raised the store is empty and refuses every write, so the engine reads and
  // writes what it holds itself.
  private detached = false;
  // The latest draft applied while TerraDraw is stopped for a style reload, written when the
  // replay ends. Undefined when none was applied.
  private heldDraft: Position[] | undefined;
  // Whether the edit is over. A disposed engine has no replay to come, so a draft applied to it
  // inside the detach window is held by nothing.
  private disposed = false;
  // The current segment color the draft renders in, held so a base-map
  // switch replay can re-apply it onto the fresh style.
  private color: `#${string}`;
  // The map event engine the hover cursor's listeners detach through; held so
  // dispose/replay tears them down by reference rather than leaking onto the
  // next edit's engine instance.
  private readonly events: MapEventEngine;
  // The cursor controller the hover cursor pushes onto; the base
  // edit cross is locked one layer above this engine (the editing hook), and
  // the override layers above that so leaving the vertex reverts to the
  // cross rather than the OS default.
  private readonly cursor: CursorEngine;
  // Detaches the vertex-layer mouseenter/mouseleave listeners that drive the
  // `move` cursor override; set on attach, cleared on dispose / replay so a
  // teardown leaves no listener pointing at the stopped TerraDraw instance.
  private detachVertexCursor: (() => void) | null = null;
  // Detaches the map-level click + mousedown listeners that drive the click
  // grammar; set on attach, cleared on dispose / replay so a teardown leaves no
  // listener pointing at the stopped TerraDraw instance.
  private detachClickInsert: (() => void) | null = null;
  // Detaches the map-level contextmenu listener that raises the ask-the-user
  // prompt for a right-clicked handle (TerraDraw's own coordinate delete is off);
  // set on attach, cleared on dispose / replay.
  private detachVertexPrompt: (() => void) | null = null;
  // Whether the app currently holds a via prompt open. While true the click
  // grammar is detached, so the click that dismisses the prompt cannot also
  // append or splice a vertex.
  private viaPromptPending = false;
  // Detaches the shared map-level mousemove cursor re-assert; set on attach,
  // cleared on dispose / replay. TerraDraw's select mode writes the canvas cursor
  // only over a handle today, never on empty map, so the locked edit cross is
  // untouched while the pointer roams free and this re-assert is a no-op write
  // there (its value-changed guard skips it). It is the structural-consistency net
  // every lock-holding engine shares: should a TerraDraw version start clobbering
  // the cursor on a plain move, the re-pin already covers it.
  private detachCursorReassert: (() => void) | null = null;
  // The injected freehand elevation/analysis resolver (the linestring twin of
  // the directions routeFn). Null when none is injected — a render-free test or
  // a session with no data seam — so the engine still constructs and emits a
  // route-less draft, the historical behavior.
  private readonly analyzeFn: SegmentAnalyzeFn | null;
  // The activity the analyzeFn resolves the profile for (the itinerary's, shared
  // by every segment); empty when no analyzeFn is wired.
  private readonly activitySlug: string;
  // The most recent SegmentRoute the analyzeFn resolved for the current line,
  // cached so an immediate `change` emit can carry the last-known profile while a
  // fresh analyze is in flight — the panel keeps the previous profile rather than
  // flashing empty. Null below the two-point floor or when no profile resolves.
  private lastRoute: SegmentRoute | null = null;
  // The pending debounce timer that coalesces a burst of geometry changes into
  // one analyzeFn call; cleared when it fires, when a newer change supersedes it,
  // and on dispose so a post-teardown analyze never runs.
  private analyzeTimer: ReturnType<typeof setTimeout> | null = null;
  // A monotonic token stamped on each analyze kickoff and re-read when it
  // resolves: a newer change bumps the token, so an older in-flight analyze whose
  // token no longer matches is dropped rather than emitting a stale profile. It
  // is the race guard against an out-of-order resolution overwriting a newer one.
  private analyzeToken = 0;
  // Aborts the analyze in flight: a newer change and a dispose each abort it, so the host's
  // call is told its answer is no longer read.
  private analyzeController: AbortController | null = null;
  // Whether this edit has already said in the console that its analyzeFn failed.
  private analyzeFaultReported = false;

  constructor(
    private readonly map: MapLibreMap,
    events: MapEventEngine,
    cursor: CursorEngine,
    options: SegmentEditOptions,
    private readonly emitDraft: EmitSegmentDraft,
    private readonly emitViaPrompt: EmitSegmentViaPrompt,
    createDraw: DrawFactory = defaultSegmentDrawFactory,
  ) {
    this.events = events;
    this.cursor = cursor;
    this.featureId = options.featureId;
    this.color = readEditColor(options.color, segmentRefusal.engine);
    this.analyzeFn = options.analyzeFn ?? null;
    this.activitySlug = options.activitySlug ?? "";

    // The seed is written as TerraDraw can hold it: each via as its longitude and latitude
    // alone, at the nine decimals the library takes. A stored line can carry an elevation as a
    // third ordinate or a tenth decimal, and the library refuses both.
    const seed = (options.seedVias ?? []).map(clampCoordinatePrecision);
    // Each pin is exactly the passed boundary, clamped to the write precision so it
    // stays byte-identical to a seed via built from the same stored coordinate (the
    // guards compare the two exactly). A start pin is passed for a chained segment
    // (vertex 0 = the previous segment's end) and for a non-first reshape (vertex 0 =
    // the saved head); an end pin is passed only for an insert (the last vertex = the
    // next segment's start). A from-scratch first segment passes neither and leaves
    // both boundaries free, matching the directions engine.
    const rawStartPin = options.pinnedStart;
    const rawEndPin = options.pinnedEnd;
    const startPin = rawStartPin ? clampCoordinatePrecision(rawStartPin) : undefined;
    const endPin = rawEndPin ? clampCoordinatePrecision(rawEndPin) : undefined;

    // Before the library is built: a refusal here leaves nothing on the map to take off.
    refuseSegmentSeed(options, segmentRefusal.engine);

    this.pinnedFirst = startPin;
    this.pinnedLast = endPin;
    this.firstPinAtOpen = startPin;
    this.lastPinAtOpen = endPin;

    if (seed.length >= SEGMENT_MIN_VIAS) {
      // The edit opens on a real line: a reshape's saved geometry, or an insert
      // between two segments whose seed IS the two pinned boundaries. Either way the
      // undo history never steps below that seed, so there is no degenerate to
      // restore and chainSeedPin stays undefined.
      this.chainSeedPin = undefined;
    } else {
      // One boundary at most. A chained append opens on the previous segment's end, a
      // head insert on the next segment's start; both seed as a degenerate line so the
      // handle is present the moment the edit opens and every clicked point chains
      // onto it. chainSeedPin holds whichever it is so an undo back to empty restores
      // the degenerate rather than nothing; a from-scratch first segment has neither
      // and starts with no committed vertex.
      this.chainSeedPin = startPin ?? endPin;
    }

    this.changeHandler = (ids, _type, context) => {
      // A property write moves no geometry, so it is no frame of any gesture. The select mode
      // flags the feature it selects or deselects that way, with no origin, on every seed,
      // replay and removal, and a frame read off it would open a gesture no pointer started.
      if (context?.target === "properties") {
        return;
      }

      this.handleChange(ids, isProgrammaticChange(context));
    };
    this.finishHandler = (id) => {
      this.handleFinish(id);
    };

    const validation = bothBoundariesPinned(
      pinFirstCoordinate(() => this.pinnedFirst),
      pinLastCoordinate(() => this.pinnedLast),
    );
    this.draw = createDraw({ map: this.map, prefixId: SEGMENT_TERRADRAW_PREFIX, validation });

    // Attach the click grammar BEFORE draw.start() so MapLibre fires it ahead of
    // any registration TerraDraw lands during start(). The click handler adds or
    // splices a vertex through the store API; TerraDraw handles handle-level
    // gestures (drag, midpoint insert) on the preceding pointerup, so our handler
    // always runs after those on the same gesture.
    this.detachClickInsert = this.attachClickInsert();
    this.detachVertexPrompt = this.attachVertexPrompt();

    this.draw.start();
    this.draw.on("change", this.changeHandler);
    this.draw.on("finish", this.finishHandler);

    // Enter the select mode for the whole edit (the only mode the engine enters),
    // then seed whatever the edit opens on: a reshape seeds the saved line, an insert
    // between two segments seeds the two-point line spanning them, a one-sided
    // insert or append seeds the pinned degenerate, and a from-scratch first segment
    // seeds nothing — the select mode idles until the first click creates the line.
    this.draw.setMode(SELECT_MODE);
    try {
      if (seed.length >= SEGMENT_MIN_VIAS) {
        this.seedFeature(seed);
      } else if (this.chainSeedPin) {
        this.seedFeature([this.chainSeedPin, this.chainSeedPin]);
      }
    } catch (error) {
      // No engine is handed back to dispose, so the click grammar already on the map and the
      // instance started above come off here.
      this.dispose();
      throw error;
    }

    // The styling is driven through the mode options so the draft handles
    // render in the segment color from the first paint; setDraftStyle
    // updates the same options live when the color changes mid-edit.
    this.applySegmentDraftStyle(this.color);

    // Layer the `move` cursor over the locked edit cross whenever the
    // pointer sits on an existing vertex of the editable line. The base
    // cross stays pinned underneath; popping the override on leave reverts
    // to it rather than the OS default.
    this.detachVertexCursor = this.attachVertexCursor();

    // Attach the shared map-level cursor re-assert LAST, after draw.start() has
    // wired TerraDraw's own move handler, so MapLibre dispatches the re-pin after
    // TerraDraw and it wins any listener-order race. TerraDraw's select mode does
    // not clobber the cursor on empty map today, so this is a no-op write there; it
    // is the uniform regression net every lock-holding engine holds.
    this.detachCursorReassert = attachCursorReassert(this.events, this.cursor);

    // Kick off an initial analyze for a seeded existing segment so its elevation
    // profile resolves on open, the way the directions engine's seed setWaypoints
    // triggers a first routeFn fetch. A new (unseeded) or chained (degenerate)
    // segment has no two-vertex line yet, so nothing is scheduled until a real
    // second vertex lands.
    if (seed.length >= SEGMENT_MIN_VIAS) {
      this.scheduleAnalyze();
    }
  }

  setDraftStyle(style: { color: string }): void {
    // The edit is over. A disposed engine writes and starts nothing, wherever it was disposed.
    if (this.disposed) {
      return;
    }

    this.color = readEditColor(style.color, segmentRefusal.engine);

    // A stopped instance refuses a mode's options. The replay styles the scene in the color
    // held above.
    if (this.detached) {
      return;
    }

    this.applySegmentDraftStyle(this.color);
  }

  setViaPromptPending(pending: boolean): void {
    // The edit is over. A disposed engine writes and starts nothing, wherever it was disposed.
    if (this.disposed) {
      return;
    }

    if (this.viaPromptPending === pending) {
      return;
    }

    this.viaPromptPending = pending;

    // Detaching the click grammar (rather than gating inside it) is what stops the
    // click that dismisses the prompt from also appending a point: the listener is
    // simply not there for that gesture. The right-click prompt listener stays
    // attached — re-raising the prompt for a handle is harmless and keeps the
    // gesture from falling through to the studio's readout menu.
    if (pending) {
      this.detachClickInsert?.();
      this.detachClickInsert = null;

      return;
    }

    this.detachClickInsert ??= this.attachClickInsert();
  }

  readDraft(): Position[] | null {
    // The edit is over, and a disposed engine holds no draft.
    if (this.disposed) {
      return null;
    }

    // The store is empty between the detach and the replay, so the line is the one the engine
    // holds for the replay: the draft applied since the detach, or the line the detach read. It
    // is answered as a copy, as a read off the store is.
    if (this.detached) {
      const line =
        this.heldDraft === undefined ? this.detachedLine : this.lineForDraft(this.heldDraft);

      return line === null ? null : copyPositions(line);
    }

    return this.currentLine();
  }

  applyDraft(draft: Position[]): void {
    // The edit is over. A disposed engine writes and starts nothing, wherever it was disposed.
    if (this.disposed) {
      return;
    }

    // Written as TerraDraw can hold it, as a seed is, and before the pins are read off it, so
    // the guard compares a pin with the very coordinate that is written.
    const coordinates = draft.map(clampCoordinatePrecision);

    // A stopped instance refuses every write, so a draft applied between the detach and the
    // replay is held, the latest one alone, and the replay writes it when it ends.
    if (this.detached) {
      this.heldDraft = coordinates;

      return;
    }

    // Invalidate the cached route before writing the restored geometry — it belongs
    // to the PREVIOUS line, so the synchronous {origin:"api"} change the write fires
    // must not echo it: a stale route would overwrite the restored elevation the
    // store just set (the "profile stuck after cmd+z" bug). The echo rides
    // route:null; scheduleAnalyze emits the fresh route for the restored line when
    // it resolves.
    const lastRoute = this.lastRoute;
    this.lastRoute = null;

    // A draft the library refuses writes nothing, so the pins it moved go back to the line the
    // store still holds: left on a head that line never took, the guard would refuse every drag
    // that follows. The route goes back with them, since the line is the one it was resolved for.
    const pinnedFirst = this.pinnedFirst;
    const pinnedLast = this.pinnedLast;
    try {
      this.writeDraft(coordinates);
    } catch (error) {
      this.pinnedFirst = pinnedFirst;
      this.pinnedLast = pinnedLast;
      this.lastRoute = lastRoute;
      throw error;
    }
  }

  /**
   * lineForDraft answers the line an applied draft is held as: the draft itself from two points
   * up, the degenerate `[point, point]` for a single point, and for none the degenerate line on
   * the boundary pin the edit opened on, or null where it opened on none.
   */
  private lineForDraft(coordinates: Position[]): Position[] | null {
    if (coordinates.length >= SEGMENT_MIN_VIAS) {
      return coordinates;
    }

    // A single restored point cannot form a line; hold it as the degenerate
    // `[p, p]` so its handle renders and the next click extends it — the same
    // shape a chained segment opens on. An undo that steps a from-scratch line
    // back to its first click lands here. With no point at all, the boundary pin
    // takes its place so its handle survives an undo to empty.
    const head = coordinates[0] ?? this.chainSeedPin;

    return head === undefined ? null : [head, head];
  }

  /**
   * writeDraft replaces the line with an applied draft, re-pinning the boundaries the edit holds
   * pinned to the ends of the line the draft is held as before the write, so the write is judged
   * against them. A boundary the click grammar released is pinned again where that line is back
   * on the point the edit opened pinned on.
   */
  private writeDraft(coordinates: Position[]): void {
    const line = this.lineForDraft(coordinates);

    // Zero points: remove the feature first. A from-scratch first segment (no
    // chainSeedPin) is left with no feature until the next click re-creates it.
    if (coordinates.length === 0 && this.draw.getSnapshotFeature(this.featureId)) {
      this.draw.removeFeatures([this.featureId]);
    }

    if (line === null) {
      return;
    }

    // Re-pin to the restored ends only when they are already locked (a chained or
    // reshaped segment): the guard's reference then tracks the applied draft
    // rather than a stale coordinate from before the restore. A first segment's
    // head is free — never pinned — so a restore must not lock it, matching the
    // directions engine and keeping vertex 0 draggable after an undo. The re-pin
    // runs BEFORE the write so the write validates against the restored ends
    // rather than being rejected on the stale pin.
    //
    // A boundary the click grammar released is locked again by a draft that puts the line back
    // on the point the edit opened pinned on: that end is its neighbour's once more, whether or
    // not a click came between.
    const head = line[0];
    if (this.pinnedFirst !== undefined || liesOn(head, this.firstPinAtOpen)) {
      this.pinnedFirst = head;
    }

    const tail = line.at(-1);
    if (this.pinnedLast !== undefined || liesOn(tail, this.lastPinAtOpen)) {
      this.pinnedLast = tail;
    }

    this.writeOrSeedLine(line);
  }

  dispose(): void {
    // Drop the map-level cursor re-assert FIRST so a move landing during teardown
    // cannot re-pin a lock for an edit that has ended — the same listeners-before-
    // instance ordering every lock-holding engine uses.
    this.detachCursorReassert?.();
    this.detachCursorReassert = null;

    // Drop the vertex-hover override + its detach so a popOverride landing after
    // the teardown cannot tear the (still-locked) edit cross down with it.
    this.detachVertexCursor?.();
    this.detachVertexCursor = null;
    this.cursor.popOverride();

    // Drop the click grammar's listeners so a post-dispose click cannot fire a
    // mutation against the stopped TerraDraw instance, and the right-click prompt
    // with them so a stale gesture cannot raise a prompt for an ended edit.
    this.detachClickInsert?.();
    this.detachClickInsert = null;
    this.detachVertexPrompt?.();
    this.detachVertexPrompt = null;

    // Cancel any pending debounced analyze and bump the token so an in-flight
    // analyze that resolves after teardown is dropped rather than emitting
    // against the disposed engine; drop the cached profile too.
    this.cancelAnalyze();
    this.analyzeToken += 1;
    this.lastRoute = null;

    // Drop the change listener by reference, then clear the store (removing the
    // rendered features) and stop TerraDraw (removing its sources + layers from the
    // style). The clear is guarded on `enabled` because `TerraDraw.clear()` runs
    // `checkEnabled()` and throws on a stopped instance: a dispose landing inside the
    // detach window — an edit ended while a base-map switch is still waiting for its
    // style — reaches an instance `detachBeforeStyleReload` already stopped.
    this.draw.off("change", this.changeHandler);
    this.draw.off("finish", this.finishHandler);
    if (this.draw.enabled) {
      this.draw.clear();
    }
    this.draw.stop();

    // A dispose inside the detach window ends an edit whose replay never comes, so what the
    // engine held for it goes with the edit and a late read answers no line. The window's flag
    // stays raised: a late write is dropped where the stopped library would refuse it.
    this.disposed = true;
    this.heldDraft = undefined;
    this.detachedLine = null;
  }

  /**
   * detachBeforeStyleReload stops TerraDraw before the swap, so the replay's `start()`
   * actually re-registers the adapter. See {@link EditEngine.detachBeforeStyleReload}
   * for why the pair is needed and why the order is load-bearing: the adapter's
   * `unregister()` removes five layers and three sources unguarded, which succeeds
   * silently on the outgoing style and is noisy-then-fatal on the incoming one.
   *
   * The map-level click grammar is left alone: a map-level listener survives `setStyle`
   * untouched, and the replay's own detach-then-re-attach is what re-establishes its
   * dispatch order against the restarted instance.
   *
   * The line is read off the store FIRST, because `stop()` empties it — the adapter's base
   * `unregister()` ends in its own `clear()`, which calls back through `onClear` into
   * `_store.clear()`. And the change and finish listeners come off before that, so the
   * deletion the clear emits is not turned into a draft saying the user erased their line
   * mid-swap.
   */
  detachBeforeStyleReload(): void {
    // The edit is over. A disposed engine writes and starts nothing, wherever it was disposed.
    if (this.disposed) {
      return;
    }

    // A second detach before the replay reads a store the first one emptied: the line held
    // for the replay stands.
    if (this.detached) {
      return;
    }

    this.detached = true;
    this.detachedLine = this.currentLine();
    this.draw.off("change", this.changeHandler);
    this.draw.off("finish", this.finishHandler);
    this.draw.stop();
  }

  /**
   * replayAfterStyleReload re-renders the active edit's scene after a base-map
   * switch wiped the style. It re-attaches what setStyle tore down: the library's
   * layers + change listener, the editable feature, its color, and the hover cursor over its
   * handles (its TerraDraw point layer is rebuilt).
   *
   * Unlike the waypoint engines — which leave their map-level pointer
   * subscriptions alone because a map-level listener survives setStyle untouched
   * — this engine detaches THEN re-attaches its map-level click grammar. The
   * detach makes the re-attach net-zero (no double-bind), and re-attaching is
   * deliberate: the listeners must re-register AFTER TerraDraw re-starts is wired,
   * so MapLibre dispatches the click handler ahead of any registration TerraDraw
   * lands during start() — the same ordering the constructor establishes.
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
    const line = this.detachedLine ?? this.currentLine();
    this.detachedLine = null;
    this.detached = false;

    // Detach then re-attach the click grammar around TerraDraw's re-start: the
    // detach keeps the re-attach net-zero, and re-attaching ahead of start()
    // mirrors the construction order so MapLibre fires us before any registration
    // TerraDraw lands during start(). The right-click prompt rides the same
    // re-attach so the pair stays in one order. A reload while a prompt is open
    // leaves the click grammar suspended, exactly as it was before the reload.
    this.detachClickInsert?.();
    this.detachClickInsert = this.viaPromptPending ? null : this.attachClickInsert();
    this.detachVertexPrompt?.();
    this.detachVertexPrompt = this.attachVertexPrompt();

    // Drop the previous change and finish bindings before re-starting so re-`on`
    // re-registers a SINGLE listener each rather than stacking a duplicate on every
    // base-map switch: a stacked finish listener would settle every gesture twice.
    this.draw.off("change", this.changeHandler);
    this.draw.off("finish", this.finishHandler);
    this.draw.start();
    this.draw.on("change", this.changeHandler);
    this.draw.on("finish", this.finishHandler);

    // Re-enter select mode and re-seed whatever line exists — a committed >= 2 line,
    // or a degenerate start a chained/from-scratch edit opened on — so editing
    // resumes on the fresh style; a first segment mid-line before its first click
    // has no feature, so the select mode idles as it did on open.
    this.draw.setMode(SELECT_MODE);
    if (line) {
      // Cleared before the re-seed, because the STORE survives a style swap while the
      // adapter's layers do not. `addFeatures` reports an id already in the store
      // invalid rather than throwing, so a bare re-seed would add nothing and the
      // re-registered layers would stay empty. The line above was read before this ran.
      this.draw.clear();
      this.seedFeature(line);
    }

    this.applySegmentDraftStyle(this.color);

    // Re-attach the vertex cursor override onto the rebuilt point layer; the
    // previous detach already ran when the style reload tore the layers down,
    // so this rewires a clean pair on the fresh style.
    this.detachVertexCursor?.();
    this.detachVertexCursor = this.attachVertexCursor();

    // Rebuild the map-level cursor re-assert LAST, after the re-started TerraDraw
    // re-wired its own move handler, so the re-pin keeps dispatching after it. The
    // re-assert binds nothing to the torn-down scene, but detaching + re-attaching
    // here re-establishes that listener-order against the rebuilt TerraDraw the way
    // the constructor does, net-zero (the previous detach ran on the old wiring).
    this.detachCursorReassert?.();
    this.detachCursorReassert = attachCursorReassert(this.events, this.cursor);

    // The draft applied while the instance was stopped lands last, on the scene the lines above
    // rebuilt, as it would have landed outside the window.
    const held = this.heldDraft;
    this.heldDraft = undefined;
    if (held !== undefined) {
      applyHeldWrite(() => this.applyDraft(held));
    }
  }

  /**
   * handleChange is the single fan-out the per-edit change listener calls on every
   * geometry change to the editable line — an interactive drag/insert, an engine
   * click write, or a programmatic applyDraft/seed. A change under any other id is
   * skipped. It emits IMMEDIATELY with the engine's CACHED route so the panel stays
   * responsive — the line moved, but the last-known elevation profile holds rather
   * than flashing empty — and, off the same change, schedules a debounced analyzeFn
   * for the current line. When that analyze resolves it caches the fresh profile
   * and emits again. Below the two-point floor (a degenerate start, an undo that
   * stepped below it) the cached route is cleared and the draft carries an explicit
   * null, the same below-floor behavior the directions engine has. The line is
   * normalized first so the degenerate `[p, p]` reads as one via and the Save-closed
   * floor holds.
   *
   * The phase follows the change's origin. A change TerraDraw makes under the pointer (a
   * vertex drag, a midpoint insert) is one frame of a gesture its `finish` closes, so it is
   * `live` and {@link handleFinish} settles it. A store-API write, the engine's own click
   * write or a programmatic one, is whole when it lands, so it is `settled`.
   */
  private handleChange(ids: (string | number)[], apiOrigin: boolean): void {
    // Only the editable line's own changes drive the draft; a stray change for any
    // other feature is ignored.
    if (!ids.includes(this.featureId)) {
      return;
    }

    // A store-API write is programmatic UNLESS the engine flagged it as an
    // interactive click write: an api-origin change during an interactiveWrite is a
    // clicked point and records in history; a true applyDraft/seed write stays
    // programmatic (api-origin would otherwise skip undo history). A genuine
    // interactive drag/insert carries no api origin at all.
    const programmatic = apiOrigin && !this.interactiveWrite;
    const phase: DraftPhase = apiOrigin ? "settled" : "live";

    // An interactive change means TerraDraw — or the engine's own click write —
    // landed a real edit on this gesture; mark it so the click grammar's
    // consumed-gesture guard skips a duplicate append/splice for the same pointer
    // sequence (kills the midpoint-double-insert).
    if (!programmatic) {
      this.gestureConsumed = true;
    }

    // A live frame opens the gesture its finish settles. A settled write closes any gesture
    // still open: an interactive one records that gesture in the draft it emits, and a
    // programmatic one (an undo or a redo landing mid-drag) replaces the line the gesture
    // moved, so the release that follows has nothing left to record.
    this.gestureOpen = phase === "live";

    const line = normalizeDraftLine(this.currentLine() ?? []);

    if (line.length < SEGMENT_MIN_VIAS) {
      // A single effective point cannot form a line, so no profile applies. Clear
      // the cache, cancel any in-flight analyze (bump the token so a late resolve is
      // dropped), and emit the cleared route — the panel falls back to the persisted
      // segment, matching the directions below-floor path.
      this.lastRoute = null;
      this.cancelAnalyze();
      this.analyzeToken += 1;
      notifyListeners([this.emitDraft], { phase, programmatic, route: null, vias: line });

      return;
    }

    // Responsive emit: carry the cached profile (possibly stale by one analyze)
    // so the panel keeps the last elevation while the fresh one resolves.
    notifyListeners([this.emitDraft], { phase, programmatic, route: this.lastRoute, vias: line });

    this.scheduleAnalyze();
  }

  /**
   * handleFinish settles the gesture TerraDraw just finished on the editable line: a
   * coordinate drag, or a midpoint insert, both of which reach the draft as `live` frames. It
   * emits the line as it stands once more, `settled` and interactive, so a history subscriber
   * records the whole gesture as one step. A finish that closes no live frame emits nothing,
   * because the select mode also finishes a drag the pin guard refused at every step, and that
   * gesture changed nothing. The geometry did not move since the last frame, so the draft
   * carries the route that frame carried.
   */
  private handleFinish(id: string | number): void {
    if (id !== this.featureId || !this.gestureOpen) {
      return;
    }

    this.gestureOpen = false;
    const line = normalizeDraftLine(this.currentLine() ?? []);
    const route = line.length < SEGMENT_MIN_VIAS ? null : this.lastRoute;
    notifyListeners([this.emitDraft], { phase: "settled", programmatic: false, route, vias: line });
  }

  /**
   * scheduleAnalyze debounces an analyzeFn call for the current line, coalescing a burst of
   * rapid changes into a single round trip. Each call cancels the pending timer, aborts the
   * analyze in flight and bumps the analyze token, so a newer change supersedes an older one:
   * the host's call is handed a signal that aborts as it is superseded or the edit ends, and an
   * answer that lands anyway is dropped by the token. The line is read when the timer fires, so a
   * drag that changes it every frame copies it once. On a matching resolution it caches the route
   * and emits a programmatic draft (the geometry did not change with the analyze, so a history
   * subscriber must not record it) carrying the fresh profile. A null analyzeFn (a render-free
   * test, no data seam) is a no-op. A resolved null (below floor, an absorbed query error) clears
   * the cache and emits the cleared route. An analyzeFn that throws or rejects is read as no new
   * profile: the edit stays open, and {@link warnOnAnalyzeFault} says so once.
   */
  private scheduleAnalyze(): void {
    if (!this.analyzeFn) {
      return;
    }

    // A new change supersedes any pending or in-flight analyze: cancel the timer, abort the call
    // and bump the token so a late resolution of the previous analyze is dropped.
    this.cancelAnalyze();
    this.analyzeToken += 1;
    const token = this.analyzeToken;

    this.analyzeTimer = setTimeout(() => {
      this.analyzeTimer = null;
      const analyze = this.analyzeFn;
      if (!analyze) {
        return;
      }

      // Built as the call is made, so a drag that supersedes its own frames builds one.
      const controller = new AbortController();
      this.analyzeController = controller;
      const line = normalizeDraftLine(this.currentLine() ?? []);
      const answer = (async () =>
        analyze(this.activitySlug, line, { signal: controller.signal }))();
      void answer.then(
        (route) => {
          // Drop a stale resolution: a newer change bumped the token while this
          // analyze was in flight, so its result no longer describes the line.
          if (token !== this.analyzeToken) {
            return;
          }

          this.lastRoute = route;
          // The geometry is unchanged by the analyze, so flag the emit
          // programmatic: a history subscriber records interactive edits only and
          // must not push this profile-only update. Settled, as every programmatic
          // write is: nothing closes it later.
          notifyListeners([this.emitDraft], {
            phase: "settled",
            programmatic: true,
            route,
            vias: this.currentLine() ?? line,
          });
        },
        (fault: unknown) => {
          // An analyze the engine dropped answers nothing, whatever it answers.
          if (token === this.analyzeToken) {
            this.warnOnAnalyzeFault(fault);
          }
        },
      );
    }, ANALYZE_DEBOUNCE_MS);
  }

  /**
   * warnOnAnalyzeFault says in the console, once per edit and in development only, that the
   * injected analyzeFn threw or rejected.
   *
   * The engine reads a fault as no new profile, so nothing the host holds rejects and the live
   * elevation simply does not refresh. Once per edit, because a drag asks for an analyze at every
   * line it settles on and an analyzer that is down fails each one for the same reason. A
   * production build says nothing: the fault is the host's to report through its own analyzer.
   */
  private warnOnAnalyzeFault(fault: unknown): void {
    if (this.analyzeFaultReported || !inDevelopment()) {
      return;
    }

    this.analyzeFaultReported = true;
    console.warn(
      "[@mountaya/elements] TerraDrawLinestringSegmentEngine: analyzeFn threw, so the edit shows " +
        "no fresh profile for this line. An analyzer that finds none resolves to null; one that " +
        "throws or rejects is read the same way and the edit stays open. The error it threw follows.",
      fault,
    );
  }

  /**
   * cancelAnalyze clears the pending debounce timer and aborts the analyze in flight, so no
   * scheduled analyze fires and the host's call is told it is no longer read; idempotent.
   */
  private cancelAnalyze(): void {
    if (this.analyzeTimer !== null) {
      clearTimeout(this.analyzeTimer);
      this.analyzeTimer = null;
    }
    this.analyzeController?.abort();
    this.analyzeController = null;
  }

  /** seedFeature adds the editable linestring feature under featureId, selects it, and shows its handles + midpoints. */
  private seedFeature(coordinates: Position[]): void {
    const feature: GeoJSONStoreFeatures = {
      geometry: { coordinates, type: "LineString" },
      id: this.featureId,
      properties: { mode: EDIT_MODE },
      type: "Feature",
    };
    // Read before anything follows it: a seed the library refuses is in no store to select.
    addDrawFeature(this.draw, feature, segmentRefusal);
    this.draw.setMode(SELECT_MODE);
    this.draw.selectFeature(this.featureId);
  }

  /**
   * writeOrSeedLine writes the given coordinates onto the editable feature, or
   * re-creates it through the seed path when it is absent. updateFeatureGeometry
   * THROWS when the feature is gone (an applyDraft that lands after an undo-to-empty
   * removed it), so a present feature takes the geometry update — which keeps the
   * selection + handles live via TerraDraw's afterFeatureUpdated refresh — while an
   * absent one is re-seeded and re-selected.
   */
  private writeOrSeedLine(coordinates: Position[]): void {
    if (this.draw.getSnapshotFeature(this.featureId)) {
      updateDrawGeometry(
        this.draw,
        this.featureId,
        { coordinates, type: "LineString" },
        segmentRefusal,
      );
    } else {
      this.seedFeature(coordinates);
    }
  }

  /**
   * applySegmentDraftStyle pushes the segment color onto the edit + select
   * mode styles so the draft line, its vertices, the selection handles, and
   * the midpoint-insert handles all render in the segment color.
   * updateModeOptions accepts a partial options object, so only the styling
   * keys are sent; it runs while the modes are started, recoloring live.
   * The color was held to `#rrggbb` as it was handed over ({@link readEditColor}).
   */
  private applySegmentDraftStyle(hex: `#${string}`): void {
    // updateModeOptions is keyed by the mode NAME (the class's `mode`
    // property), with the class passed as the generic type argument so the
    // styling keys are type-checked against that mode's styling — passing
    // the class as the value throws "No mode with this name present" at
    // runtime.
    this.draw.updateModeOptions<typeof TerraDrawLineStringMode>(EDIT_MODE, {
      styles: {
        coordinatePointColor: hex,
        lineStringColor: hex,
        lineStringWidth: 4,
      },
    });
    this.draw.updateModeOptions<typeof TerraDrawSelectMode>(SELECT_MODE, {
      styles: {
        midPointColor: hex,
        selectedLineStringColor: hex,
        selectedPointColor: hex,
        selectionPointColor: hex,
      },
    });
  }

  /** currentLine reads the editable line's current coordinates from the TerraDraw store, or null when it is gone. */
  private currentLine(): Position[] | null {
    return this.lineOf(this.featureId);
  }

  /**
   * lineOf reads one feature's coordinates from the TerraDraw store by id, narrowed
   * to a LineString, or null when the feature is gone or is not a line (a transient
   * store state). currentLine reads the editable line through it, so the narrowing
   * that keeps the draft honest lives in one place.
   */
  private lineOf(id: string | number): Position[] | null {
    const feature = this.draw.getSnapshotFeature(id);
    if (feature?.geometry.type !== "LineString") {
      return null;
    }

    return feature.geometry.coordinates;
  }

  /**
   * attachVertexCursor layers the drag/insert affordance over the locked edit cross whenever the
   * pointer sits on a handle of the editable line, through the shared
   * {@link attachEditHoverCursor}: the `move` cursor over a draggable vertex (a drag there
   * reshapes) and "pointer" over an insert-midpoint (a click there splits the line). The
   * TerraDraw point layer hosts both, distinguished by the midpoint property. The base cross
   * stays pinned underneath and shows again off the handles. The select-mode handler only writes
   * the canvas cursor over a handle, never on empty map, so the locked cross is untouched while
   * the pointer roams free.
   */
  private attachVertexCursor(): () => void {
    return attachEditHoverCursor({
      cursor: this.cursor,
      events: this.events,
      layers: [
        {
          kind: "handle",
          layerId: SEGMENT_VERTEX_LAYER_ID,
          midpointProperty: TERRA_DRAW_MID_POINT_PROPERTY,
        },
      ],
      map: this.map,
    });
  }

  /**
   * attachClickInsert subscribes to canvas-level clicks so the engine can grow or
   * reshape the editable line with the directions click grammar, plus a mousedown
   * that resets the consumed-gesture guard at the start of every pointer sequence.
   * On a click the handler runs a three-way branch behind two guards:
   *
   * - Consumed-gesture guard: skip when TerraDraw already handled the gesture on
   *   the preceding pointerup (a drag, a midpoint insert), so the engine does not
   *   double the coordinate.
   * - Vertex-proximity guard: skip within the snap radius of an existing vertex —
   *   that click belongs to TerraDraw (grab-to-drag, right-click delete).
   * - No feature yet → create the degenerate `[click, click]` and select it. A boundary
   *   still pinned there (an applied draft emptied an edit that opened on a saved line) is
   *   released, so the click starts a line as the first click of a fresh edit does. An applied
   *   draft that puts the line back on a point the edit opened pinned on locks that end again.
   * - Degenerate line → replace its duplicate tail with the click.
   * - Real line → splice into the nearest edge within the snap radius, else append
   *   the click to the tail (the reshape-extends behavior).
   *
   * Every write runs under {@link runInteractiveWrite} so it records as an undo
   * step, and clamps its coordinate to 9 dp so the store-API write never trips
   * TerraDraw's excessive-precision throw. A consumed click stops propagation so a
   * sibling MapLibre click listener does not also act on it. A write the library refuses, the
   * first click's seed or any after it, leaves the listener as this package's error with the
   * library's reason, and writes nothing.
   */
  private attachClickInsert(): () => void {
    // Reset the consumed-gesture flag at the start of every pointer sequence so a
    // fresh click is judged only on what TerraDraw does during THIS gesture, not a
    // previous drag/insert.
    const onDown = (): void => {
      this.gestureConsumed = false;
    };

    const onClick = (event: MapLayerMouseEvent): void => {
      // Between the detach and the replay the store holds no line to judge a click against and
      // refuses every write, so a click there draws nothing.
      if (this.gestureConsumed || this.detached) {
        return;
      }

      const clickLngLat = pointerPosition(event.lngLat);
      const line = this.currentLine() ?? [];

      // A click that landed on an existing handle without TerraDraw consuming the
      // gesture (checked above) is a plain click on that vertex, not a drag. What
      // the user meant is ambiguous — remove it, or route through it again to close
      // a loop — so the engine asks instead of guessing, and adds nothing here.
      // nearestVertex reads Infinity before the first vertex exists, so this no-ops
      // on a from-scratch first click.
      const vertex = nearestVertex({ line, lngLat: clickLngLat, map: this.map });
      if (vertex.distancePx < SNAP_THRESHOLD_PX) {
        this.promptForVertex(line, vertex.index);
        this.consumeClick(event);

        return;
      }

      // No feature yet: the first click on a from-scratch segment creates the line
      // as a degenerate `[click, click]` and selects it, so the next click extends it.
      if (line.length === 0) {
        // A pin still locked here names an end of a line that is gone: an applied draft
        // emptied an edit that opened on a saved line, which holds no boundary pin to fall
        // back on. The click starts a line of its own, as on a fresh edit, so the pins are
        // released with the line they held. Left locked, the guard would refuse this seed
        // and every click after it.
        this.pinnedFirst = undefined;
        this.pinnedLast = undefined;
        this.runInteractiveWrite(() => this.seedFeature([clickLngLat, clickLngLat]));
        this.consumeClick(event);

        return;
      }

      // Degenerate line (`[pin, pin]`): the first real vertex replaces the duplicate,
      // turning the single pinned boundary into a two-vertex line. Which side the
      // click takes follows which boundary is pinned — a pinned END keeps the pin
      // last and puts the click in front of it, so a head insert grows backwards from
      // its successor exactly as an append grows forwards from its predecessor.
      if (normalizeDraftLine(line).length < SEGMENT_MIN_VIAS) {
        const pin = line[0] ?? clickLngLat;
        const coordinates = this.pinnedLast !== undefined ? [clickLngLat, pin] : [pin, clickLngLat];
        this.runInteractiveWrite(() =>
          updateDrawGeometry(
            this.draw,
            this.featureId,
            { coordinates, type: "LineString" },
            segmentRefusal,
          ),
        );
        this.consumeClick(event);

        return;
      }

      // A real line: splice into the nearest edge when the click lands within the
      // snap radius of one (a mid-line insertion), otherwise append the click to the
      // tail (the reshape-extends behavior — a click far from the line grows it).
      const insertion = nearestEdgeInsertion({
        line,
        lngLat: clickLngLat,
        map: this.map,
        thresholdPx: SNAP_THRESHOLD_PX,
      });
      const next: Position[] = [...line];
      if (insertion) {
        // `index` is the END vertex of the matched edge, so splice(index, 0, …)
        // lands the new vertex BETWEEN the two endpoints rather than appending.
        next.splice(insertion.index, 0, insertion.lngLat);
      } else if (this.pinnedLast !== undefined) {
        // The pinned end IS the next segment's start and must stay last, so the click
        // is spliced in front of it. The line therefore always finishes on its
        // neighbour, however far from it the user clicks.
        next.splice(next.length - 1, 0, clickLngLat);
      } else {
        next.push(clickLngLat);
      }

      this.runInteractiveWrite(() =>
        updateDrawGeometry(
          this.draw,
          this.featureId,
          { coordinates: next, type: "LineString" },
          segmentRefusal,
        ),
      );
      this.consumeClick(event);
    };

    const detachClick = this.events.on("click", onClick);
    const detachDown = this.events.on("mousedown", onDown);

    return () => {
      detachClick();
      detachDown();
    };
  }

  /**
   * attachVertexPrompt raises the ask-the-user prompt for a RIGHT-clicked handle.
   * Right-click was TerraDraw's own coordinate delete; the select mode's
   * `deletable` flag is off, so the gesture arrives here instead and the engine
   * asks what it meant rather than deleting. Scoped map-level (the vertex hit test
   * is the same screen-space radius the click grammar uses, so the two agree by
   * construction) and detached by reference on dispose / replay.
   */
  private attachVertexPrompt(): () => void {
    return this.events.on("contextmenu", (event: MapLayerMouseEvent) => {
      const lngLat = pointerPosition(event.lngLat);
      const line = this.currentLine() ?? [];
      const vertex = nearestVertex({ line, lngLat, map: this.map });
      if (vertex.distancePx >= SNAP_THRESHOLD_PX) {
        return;
      }

      this.promptForVertex(line, vertex.index);
      // A right-click off a handle still belongs to the studio's own readout menu;
      // one landing ON a handle is this prompt's, so it is not also passed along.
      this.consumeClick(event);
    });
  }

  /**
   * promptForVertex emits the ask-the-user prompt for the handle at `index`,
   * carrying the coordinate so the app can anchor the prompt on it. A no-op for an
   * index the line does not carry, so a stale hit test can never raise a prompt
   * against a vertex that is gone.
   */
  private promptForVertex(line: readonly Position[], index: number): void {
    const vertex = line[index];
    if (!vertex) {
      return;
    }

    notifyListeners([this.emitViaPrompt], { index, lngLat: [vertex[0] ?? 0, vertex[1] ?? 0] });
  }

  /**
   * runInteractiveWrite flags a store-API write as an interactive click write for
   * the duration of `write`, so handleChange emits its api-origin change as an
   * interactive draft (an undo step) rather than a skipped programmatic echo. The
   * flag is always cleared, even if the write throws (a validation rejection), so a
   * later programmatic write is never mis-flagged.
   */
  private runInteractiveWrite(write: () => void): void {
    this.interactiveWrite = true;
    try {
      write();
    } finally {
      this.interactiveWrite = false;
    }
  }

  /**
   * consumeClick blocks sibling MapLibre click listeners from also acting on a
   * click the engine turned into a vertex edit (a feature-select handler, say).
   * TerraDraw already handled its own handle gestures on the preceding pointerup,
   * so this does NOT gate TerraDraw — it only stops other MapLibre listeners on the
   * same synthetic click.
   */
  private consumeClick(event: MapLayerMouseEvent): void {
    event.preventDefault();
    const originalEvent = event.originalEvent;
    if (originalEvent && typeof originalEvent.stopPropagation === "function") {
      originalEvent.stopPropagation();
    }
  }
}
