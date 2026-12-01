/**
 * Editing an itinerary, up to but not including the drawing library.
 *
 * This file and its neighbours are what an editor is made of once you stop asking how handles
 * get onto a canvas: what a draft IS, what opens a session, how a routed answer comes back,
 * how a cursor is arbitrated between the things that want to set it, and how the draft marker
 * is painted.
 *
 * The engines are built in: `MapLibreClient` from `@mountaya/elements/editor` builds one per
 * edit, on `terra-draw` or the directions plugin, and no client takes an engine from its host.
 * The interfaces below are what the client holds each engine to, and the sinks are how an engine
 * reports to the client that built it. A host reads the drafts and the options the engines speak
 * (`./types.ts`), never an engine.
 */

import type { Polygon, Position } from "geojson";

import type { BoundingBox } from "../../geo/rules/types.js";
import type {
  BoundaryDraft,
  SegmentDraft,
  SegmentViaPromptEvent,
  WaypointDraftSnapshot,
  WaypointEngineDraftChange,
  ZoneDraft,
} from "./types.js";

/**
 * EmitSegmentDraft is the sink a segment-edit engine calls on every change to the segment being
 * edited, carrying the current handle coordinates (the directions vias or the freehand vertices),
 * the interactive/programmatic flag and the gesture phase: `live` for each frame of a drag, and
 * `settled` for the draft that closes it and for every discrete or programmatic change. Whoever
 * holds the engine owns the subscriber registry and passes this sink to whichever engine is
 * active, so a draft from either engine reaches the same set of subscribers and the seam outlives
 * an individual edit (and an engine swap between modes).
 */
export type EmitSegmentDraft = (draft: SegmentDraft) => void;

/**
 * EmitSegmentViaPrompt is the sink a segment-edit engine calls INSTEAD of acting
 * on a gesture that landed on an existing handle, handing the ambiguity to the
 * host: remove that handle, or route through it again. Whoever holds the engine owns the
 * subscriber registry and passes this sink to whichever engine is active, so a
 * prompt from either engine reaches the same subscribers and the seam outlives an
 * individual edit. Discrete: once per such gesture.
 */
export type EmitSegmentViaPrompt = (prompt: SegmentViaPromptEvent) => void;

/**
 * EmitWaypointDraftChange is the sink a waypoint-edit engine calls when the
 * map produces a new position (or POI capture) for the active waypoint draft.
 * It fires discretely (once per click that lands a placement) and carries
 * the coordinate plus the optional POI seed so a host can re-seed icon + colour + name when
 * the engine captured a POI feature. One registry per host, so a change from any waypoint
 * engine reaches the same set of subscribers.
 */
export type EmitWaypointDraftChange = (change: WaypointEngineDraftChange) => void;

/**
 * EmitZoneDraft is the sink a zone-edit engine calls on every change to the zone being edited,
 * carrying the current drawn shape (the Polygon every zone mode draws), the authoring mode, the
 * interactive/programmatic flag and the gesture phase: `live` for each frame of a reshape, and
 * `settled` for the draft that closes it, for a completed draw and for every programmatic change.
 * Whoever holds the engine owns the subscriber registry and passes this sink to the active engine,
 * so a draft reaches the same set of subscribers and the seam outlives an individual edit. It fires
 * CONTINUOUSLY, once per frame of a reshape (a vertex drag, a whole-shape drag), the same cadence
 * as EmitSegmentDraft.
 */
export type EmitZoneDraft = (draft: ZoneDraft) => void;

/**
 * EmitBoundaryDraft is the sink the boundary-edit engine calls on every change to
 * the box being edited, carrying the current extent (null once the box is cleared for
 * a redraw) and the interactive/programmatic flag. Whoever holds the engine owns the
 * subscriber registry and passes this sink to the active engine, so the seam outlives
 * an individual edit. It fires CONTINUOUSLY, once per geometry change (a draw step, a
 * corner drag, a whole-box move), the same cadence as EmitZoneDraft.
 */
export type EmitBoundaryDraft = (draft: BoundaryDraft) => void;

/**
 * EditEngine is the shared base contract every authoring engine implements, whatever the family
 * (segment, waypoint, zone or boundary). Each family renders a single editable feature, exposes it
 * back for a history snapshot or a persist, recolors it live, survives a base-map style reload,
 * and disposes cleanly; this base names those concerns once so the families read as one shape
 * parameterized by what they edit rather than as parallel interfaces. `TDraft` is the engine's
 * draft snapshot type (the segment's via array, the waypoint's position+icon+color snapshot, the
 * zone's polygon, the boundary's box); `TStyle` is the recolor payload the side panel drives.
 *
 * A host holds at most ONE active engine per family, builds it on the family's begin call for
 * the edit's mode, delegates every editing command to it through these members, and disposes
 * it on the family's end call. An
 * engine owns its own library-internal listeners and tears them down in
 * `dispose` (TerraDraw's change listener, the directions SDK's interaction
 * listeners); the host-level listeners (the routed-line cursor affordance) go
 * through the shared `MapEventEngine` so they detach by reference with the host's own
 * dispose. No engine outlives its edit, and none leaks across a
 * StrictMode remount.
 */
interface EditEngine<TDraft, TStyle> {
  /**
   * applyDraft replaces the rendered feature with the given snapshot: the swap
   * an undo/redo restore performs, or a side-panel attribute change that
   * re-applies the latest shape. It writes programmatically: a segment engine
   * flags the resulting draft-sink emission programmatic so it is neither
   * re-recorded in history nor re-routed, and the waypoint write does not fire
   * the discrete draft-change seam.
   *
   * An engine that writes its draft into TerraDraw's store (the boundary, zone and freehand
   * segment engines) draws each position as its longitude and latitude alone, at nine decimals,
   * so a third ordinate and a tenth decimal are dropped and `readDraft` answers the shape as
   * drawn. On such an edit that has drawn nothing yet, the snapshot is the shape's first and is
   * seeded and selected. `TerraDrawPointWaypointEngine` hands its snapshot to a marker and
   * answers it as given.
   *
   * Between {@link detachBeforeStyleReload} and {@link replayAfterStyleReload} such an engine's
   * library is stopped and refuses every write, so the snapshot is held, the latest one alone,
   * and written when the replay ends. It never throws there: a snapshot the library then refuses
   * changes nothing, and the refusal reaches the runtime as an uncaught error, on a microtask.
   * A disposed engine has no replay to come, there or anywhere: the snapshot is dropped and
   * nothing is thrown.
   *
   * @throws {MountayaElementsError} From an engine that writes into TerraDraw's store, when the
   * library refuses the shape for a reason no clamp removes (a line's longitude past 180, a hole
   * in a zone, a number that is not finite), with its reason in the message. Nothing is written
   * and the draft stays as it was.
   */
  applyDraft: (snapshot: TDraft) => void;
  /**
   * detachBeforeStyleReload stops the engine's rendering library BEFORE `setStyle`
   * replaces the style, so that {@link replayAfterStyleReload} can start it again
   * afterwards. A host calls it immediately before the swap; the pair is what makes
   * an edit survive a terrain switch.
   *
   * **It is not redundant with the replay, and deleting it makes the replay inert.**
   * Every engine here delegates its rendering to a library that owns its own sources
   * and layers, and each one is guarded on an "already running" flag that only a stop
   * lowers: `TerraDraw.start()` returns before `_adapter.register()` while `_enabled`
   * is raised, and `MapLibreGlDirections` re-creates its layers only in a fresh
   * instance. A replay that merely re-starts therefore re-registers NOTHING: the
   * re-seed that follows writes into a store whose render pass calls `setData` on a
   * source the swap removed, which throws mid-swap and throws again from `dispose()`.
   *
   * **And it has to run BEFORE the swap, not after.** The teardown removes five layers
   * and three sources unguarded; on the old style every one of them is still there and
   * it succeeds silently. Run after the swap, `removeLayer` on a missing layer fires an
   * `ErrorEvent` that reaches any consumer who wired `onError`, and `removeSource` on a
   * missing source throws outright.
   *
   * A no-op when no edit is active, and safe to call when the swap never happens: a
   * refused or failed switch replays immediately, which starts the library again.
   */
  detachBeforeStyleReload: () => void;
  /**
   * dispose tears the engine down completely, in the order that leaves the map clean: its
   * library-internal listeners, its rendered layers and sources (or marker), and any cursor lock
   * it holds. It is called by the family's end call and on the client's dispose, and is safe to
   * call when no edit ever began.
   */
  dispose: () => void;
  /**
   * readDraft returns the feature's current draft snapshot, or null when
   * nothing is being edited (a segment with no handles yet, a waypoint with no
   * placement landed). A host reads it to snapshot the draft for the
   * history stack or to build what a commit persists.
   *
   * Between {@link detachBeforeStyleReload} and {@link replayAfterStyleReload} an engine that
   * writes its draft into TerraDraw's store answers the shape it holds for the replay, as a copy
   * the caller owns: the snapshot applied since the detach, or the shape the detach read.
   * Disposed, there or anywhere, it answers null.
   */
  readDraft: () => TDraft | null;
  /**
   * replayAfterStyleReload re-renders the active edit's scene after a base-map
   * switch wiped the style (setStyle removes every source and layer). The
   * engine re-attaches and re-seeds its feature onto the fresh style. A no-op
   * when no edit is active. A host calls it from its `afterStyleLoad` replay so an edit
   * survives a terrain switch.
   *
   * It is the second half of a pair: without the matching
   * {@link detachBeforeStyleReload} before the swap, the library re-attaches nothing
   * and this method re-seeds into sources that are gone.
   */
  replayAfterStyleReload: () => void;
  /**
   * setDraftStyle recolors the rendered feature live to the given style. The
   * feature's tile copy is hidden during the edit, so the editable render
   * cannot lean on a tile refresh: this updates the engine's own paint
   * directly. A no-op when no edit is active.
   */
  setDraftStyle: (style: TStyle) => void;
}

/**
 * SegmentEditEngine is the segment-family contract: the freehand TerraDraw
 * linestring engine and the directions SDK routed-vias engine both implement
 * it identically. Its draft is the editable handle coordinates (the directions
 * vias or the freehand vertices) and its style is the segment color.
 *
 * It adds exactly ONE member over the shared {@link EditEngine} base:
 * `setViaPromptPending`, the ask-the-user suspend documented on it. The
 * directions engine's routing concern is a PRIVATE extension that never widens
 * this contract: it caches the latest routed result and rides it back on
 * `SegmentDraft.route` through the draft sink, so the base-shaped client never
 * grows a routing member the linestring engine would have to stub. A reader can
 * scan this file and see the segment and waypoint engines as the same base shape
 * with different `TDraft`/`TStyle`, never one engine sprouting a member the other
 * lacks.
 */
export interface SegmentEditEngine extends EditEngine<Position[], { color: string }> {
  /**
   * setViaPromptPending suspends (true) or resumes (false) the engine's own click
   * grammar while the app holds a {@link SegmentViaPromptEvent} open. It is the one
   * member this family adds over the base, for the same reason
   * {@link BoundaryEditEngine} adds `clearDraft`: a segment engine treats a click
   * on empty map as "append the next point", so without a suspend the very click
   * that dismisses the prompt would also extend the line. Each engine suspends
   * whatever it owns (the directions SDK's interactivity, the freehand engine's
   * click-insert listener) and restores it on resume.
   */
  setViaPromptPending: (pending: boolean) => void;
}

/**
 * WaypointEditEngine is the waypoint-family contract: the TerraDraw point-drop
 * engine and the POI-pick engine both implement it identically. Its draft is
 * the rendered snapshot (the dropped coordinate plus the icon + color the
 * symbol layer paints) and its style is the icon + color the side panel drives.
 *
 * Both waypoint engines render through a shared `DraftWaypointMarker` helper so
 * `setDraftStyle` behaves identically across modes: changing the icon or color in
 * the side panel updates the visible marker the same way during a point session as
 * during a POI-pick session.
 */
export interface WaypointEditEngine extends EditEngine<
  WaypointDraftSnapshot,
  { color: string; icon: string }
> {
  /**
   * clearDraft takes the dropped marker off the map, returning a create to the nothing it opened
   * with: an undo back past the first placement. The engine stays armed and the next click places
   * again. A programmatic write, so it emits no draft. A no-op with nothing placed.
   */
  clearDraft: () => void;
}

/**
 * ZoneEditEngine is the zone-family contract: the TerraDraw zone engine implements it. Its
 * `TDraft` (the snapshot read back and re-applied by applyDraft/readDraft) is the drawn GEOMETRY
 * (the Polygon every zone mode draws), and its style is the level color. The richer
 * {@link ZoneDraft} (geometry + mode + programmatic flag) is the EMIT type the change subscription
 * carries, NOT the restorable `TDraft`, exactly as {@link SegmentEditEngine}'s `TDraft` is the
 * via array (Position[]) while SegmentDraft is the wider emit type. The mode is immutable for the
 * session, so a geometry-only snapshot is enough to restore the shape (an undo/redo); the client
 * re-attaches the known mode when it composes the ZoneDraft it hands out.
 *
 * It adds no members over the shared {@link EditEngine} base: like the waypoint family, the zone
 * engine is fully captured by the base shape. The interface keeps the MapLibreClient depending on
 * the contract rather than on the concrete engine, the same posture SegmentEditEngine takes with
 * its two implementations.
 */
export interface ZoneEditEngine extends EditEngine<Polygon, { color: string }> {}

/**
 * BoundaryEditEngine is the boundary-family contract: the TerraDraw rectangle engine
 * implements it. Its `TDraft` is the box extent (a {@link BoundingBox}, not a Polygon,
 * because an axis-aligned rectangle carries no information its extent does not) and
 * its style is the draft color.
 *
 * It adds a member over the shared {@link EditEngine} base, as the segment family adds
 * `setViaPromptPending`. `clearDraft` exists because a boundary's resize gesture IS a redraw:
 * rectangle mode offers no resize handles of its own, and dragging its corners independently would
 * shear the rectangle into a general quad. So "start over" is a first-class operation here, whereas
 * a segment or zone is always reshaped in place and never needs to return to an empty canvas
 * mid-edit.
 */
export interface BoundaryEditEngine extends EditEngine<BoundingBox, { color: string }> {
  /**
   * clearDraft removes the drawn box and re-arms the draw mode, returning the surface
   * to its empty state and emitting a draft with a null bbox.
   *
   * Between {@link EditEngine.detachBeforeStyleReload} and
   * {@link EditEngine.replayAfterStyleReload} the clear is held as an applied box is, and made
   * when the replay ends: `readDraft` answers null meanwhile, and the draft with a null bbox is
   * emitted then.
   */
  clearDraft: () => void;
}
