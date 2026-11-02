import type { MapGeoJSONFeature, Map as MapLibreMap, MapMouseEvent, PointLike } from "maplibre-gl";

import type { MapEventEngine } from "../../compose/engines/events.js";
import { DEFAULT_ACCENT } from "../rules/accent.js";

/**
 * CURSOR_LOCK_DATA_ATTRIBUTE is the camelCase dataset key the lock writes on the
 * map container, surfacing as the `data-cursor-lock` HTML attribute. CSS targets
 * it (e.g. `[data-cursor-lock] .maplibregl-popup { pointer-events: none }`) so a
 * locked edit cursor can restyle DOM overlays without the lock value leaking into
 * component state. The value held there is the active lock cursor, so a selector
 * can also key off the specific cursor (`[data-cursor-lock="crosshair"]`).
 */
export const CURSOR_LOCK_DATA_ATTRIBUTE = "cursorLock";

/** The accent's default as a data URI writes a colour: `#` escaped as `%23`. */
const ACCENT_STROKE = `%23${DEFAULT_ACCENT.slice(1)}`;

/**
 * EDIT_CROSS_CURSOR is the base cursor a segment edit locks for the whole gesture: a
 * larger-than-standard cross in the accent's default ({@link DEFAULT_ACCENT}), encoded as an
 * inline SVG data URI with a centred hotspot (13,13 of the 26px sprite). It is the editor's
 * "click to add the next point" cursor, locked on edit begin through {@link CursorEngine.lock}
 * and released on edit end. A data URI reads no custom property, so the cross keeps the default
 * whatever accent a host sets. The trailing ", crosshair" is the fallback the browser uses if the
 * SVG cannot load, so the affordance never degrades to the default arrow.
 */
export const EDIT_CROSS_CURSOR = `url('data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="26" height="26" viewBox="0 0 26 26"><line x1="13" y1="2" x2="13" y2="24" stroke="${ACCENT_STROKE}" stroke-width="2.5" stroke-linecap="round"/><line x1="2" y1="13" x2="24" y2="13" stroke="${ACCENT_STROKE}" stroke-width="2.5" stroke-linecap="round"/></svg>') 13 13, crosshair`;

/**
 * ZONE_CREATE_CURSOR is the base cursor a zone edit locks for the whole drawing gesture: a "+"
 * in the accent's default ({@link DEFAULT_ACCENT}), encoded as an inline SVG data URI with a
 * centred hotspot (13,13 of the 26px sprite). It is the zone editor's "click to draw the zone
 * here" cursor, locked on zone-edit begin by the host that opens the edit, the same way the
 * segment edit's cross is, and released on edit end. It draws shorter strokes than
 * {@link EDIT_CROSS_CURSOR}, so the "+" reads as an "add" affordance distinct from the segment
 * edit's full-bleed cross. The trailing ", copy" is the browser fallback if the SVG cannot load
 * (`copy` reads as "create/add" across platforms).
 */
export const ZONE_CREATE_CURSOR = `url('data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="26" height="26" viewBox="0 0 26 26"><line x1="13" y1="5" x2="13" y2="21" stroke="${ACCENT_STROKE}" stroke-width="3" stroke-linecap="round"/><line x1="5" y1="13" x2="21" y2="13" stroke="${ACCENT_STROKE}" stroke-width="3" stroke-linecap="round"/></svg>') 13 13, copy`;

/**
 * EDIT_MOVE_CURSOR is the override the segment editor layers over the base cross while the
 * pointer sits on an existing vertex of the editable line: the native "move" cursor (the four-way
 * arrow) cues "click and drag to move this point". The editor pushes it through
 * {@link CursorEngine.pushOverride} on the vertex layer's mouseenter and drops it through
 * {@link CursorEngine.popOverride} on mouseleave, so leaving the vertex reverts to the base cross
 * rather than the OS default. The native keyword reads identically across platforms, so it needs
 * no SVG fallback.
 */
export const EDIT_MOVE_CURSOR = "move";

/**
 * EDIT_GRAB_CURSOR is the override an editor layers over its base lock while the
 * pointer sits on the draggable INTERIOR of a whole-shape-translatable feature (a
 * zone's fill or freehand line): the native "grab" hand cues "press and drag to
 * move the whole shape". The zone engine pushes it through pushOverride() on the
 * fill/line layer's hover and drops it through popOverride() on leave, so leaving
 * the interior reverts to the base "+" create lock rather than the OS default. It
 * sits at the OVERRIDE tier so it never fights the locked base. The native keyword
 * reads identically across platforms; no SVG fallback is needed. Paired with
 * {@link EDIT_GRABBING_CURSOR} for the active drag.
 */
export const EDIT_GRAB_CURSOR = "grab";

/**
 * EDIT_GRABBING_CURSOR is the override shown WHILE a whole-shape translate gesture
 * is in flight (the pointer is down and dragging the fill/line interior): the
 * native "grabbing" closed hand, the held-state counterpart of
 * {@link EDIT_GRAB_CURSOR}. The zone engine swaps the grab override for this on the
 * pointer-down over the interior and swaps back on release, so the affordance tracks
 * the gesture the way a desktop drag does. Like grab it rides the OVERRIDE tier
 * above the locked create base and needs no SVG fallback.
 */
export const EDIT_GRABBING_CURSOR = "grabbing";

/**
 * attachCursorReassert subscribes a map-level (unscoped) mousemove that re-pins
 * the held cursor through {@link CursorEngine.reassert} after a third-party
 * library has written `canvas.style.cursor` directly on its own move handler.
 * The directions SDK clears the cursor to "" on every move over empty map and
 * TerraDraw's point mode writes "crosshair" each move; neither funnels through
 * the cursor engine, so without this listener the locked cursor would visibly drop
 * on a plain move. Re-pinning through `reassert` (the same re-pin the
 * cursor engine's own mouseout listener uses) restores the held cursor after that
 * write, and `reassert`'s value-changed guard makes the common no-clobber frame
 * a no-op, so attaching it on an engine with no third-party cursor write costs
 * effectively nothing while keeping the lifecycle uniform across engines.
 *
 * Engines attach this LAST in construction so MapLibre dispatches it AFTER the
 * library's own move handler (the engine wires the library first), letting the
 * re-pin win the listener-order race; they detach it FIRST in dispose so a move
 * landing during teardown cannot re-pin a lock for an edit that has ended. It
 * touches the cursor only (never drag-pan) so an engine that leaves panning to
 * the library is unaffected. Returns the detach so the engine tears it down by
 * reference through the shared manager.
 */
export const attachCursorReassert = (events: MapEventEngine, cursor: CursorEngine): (() => void) =>
  events.on("mousemove", () => cursor.reassert());

/** PRIMARY_BUTTON is the bit of `MouseEvent.buttons` that reads the primary button as down. */
const PRIMARY_BUTTON = 1;

/**
 * EditHoverLayer is one layer an edit's hover cursor reads, and what the cursor shows while the
 * pointer is over a feature drawn on it.
 */
type EditHoverLayer =
  | {
      /**
       * A layer of reshape handles: {@link EDIT_MOVE_CURSOR} over a vertex, which a drag moves,
       * and `pointer` over an insert midpoint, which a click turns into a vertex.
       */
      readonly kind: "handle";
      /** The layer the handles are drawn on. */
      readonly layerId: string;
      /** The property the drawing library sets to `true` on an insert midpoint. */
      readonly midpointProperty: string;
    }
  | {
      /**
       * The draggable interior of a shape: {@link EDIT_GRAB_CURSOR}, and
       * {@link EDIT_GRABBING_CURSOR} while a press that landed on it is held.
       */
      readonly kind: "interior";
      /** The layer the interior is drawn on, a polygon fill or a line. */
      readonly layerId: string;
    }
  | {
      /** The cursor shown over any feature of the layer. */
      readonly cursor: string;
      /** A layer with one cursor, such as a routed line a click inserts a point on. */
      readonly kind: "fixed";
      /** The layer the cursor is shown over. */
      readonly layerId: string;
    };

/** EditHoverCursorInput is what {@link attachEditHoverCursor} reads and writes. */
interface EditHoverCursorInput {
  /** The cursor engine the hover cursor is layered through, above the edit's lock. */
  readonly cursor: CursorEngine;
  /** The map's event engine the listeners are registered on and swept with. */
  readonly events: MapEventEngine;
  /**
   * The layers read, in precedence: where features of several are under the pointer, the one
   * listed first decides, so a handle listed above the interior it sits on wins over it.
   */
  readonly layers: readonly EditHoverLayer[];
  /** The map the hit-test is asked of. */
  readonly map: Pick<MapLibreMap, "getLayer" | "queryRenderedFeatures">;
}

/**
 * attachEditHoverCursor layers an edit's hover cursor over whatever lock the edit holds: the
 * cursor of the first of `layers` with a feature under the pointer, and the lock beneath when
 * there is none.
 *
 * It costs one hit-test an animation frame however many moves the frame holds and however many
 * layers it reads. A move only records where the pointer is and asks for a frame, and the frame
 * asks the renderer once, over every layer the style holds, at the position the pointer ended on.
 * No listener is scoped to a layer, because MapLibre answers each layer-scoped listener with a
 * hit-test of its own on every move. A layer the style does not hold is left out, since the
 * renderer refuses a query that names one, and with none held nothing is asked.
 *
 * A press and a release are read at once rather than on a frame, so the closed hand shows from
 * the first frame of the drag a press starts. A press on the interior lasts until its release,
 * wherever the pointer is by then: the shape the renderer tests is the one drawn before the drag
 * frame moved it, so a drag can leave the interior and return with the button down. A release off
 * the map reaches no listener of the map's, so a move that reports no primary button down ends
 * the press as well. A press a handle took is no press of the interior: that drag reshapes.
 *
 * Leaving the canvas drops the frame still waiting and takes the cursor off. The returned detach
 * removes every listener, drops the waiting frame and takes off the cursor it showed.
 */
export const attachEditHoverCursor = ({
  cursor,
  events,
  layers,
  map,
}: EditHoverCursorInput): (() => void) => {
  // Where the pointer is, waiting for the frame that hit-tests it, or null.
  let waiting: PointLike | null = null;
  let frame: number | null = null;
  // Whether a press that landed on the interior is still held.
  let pressed = false;
  // Whether an override this hover pushed is on the cursor engine, so a miss pops only its own.
  let shown = false;

  /** The first layer in precedence with a feature under the point, and that feature, or null. */
  const hitAt = (
    point: PointLike,
  ): { feature: MapGeoJSONFeature; layer: EditHoverLayer } | null => {
    const live = layers.filter((layer) => map.getLayer(layer.layerId) !== undefined);
    if (live.length === 0) {
      return null;
    }

    const features = map.queryRenderedFeatures(point, {
      layers: live.map((layer) => layer.layerId),
    });
    for (const layer of live) {
      const feature = features.find((candidate) => candidate.layer.id === layer.layerId);
      if (feature !== undefined) {
        return { feature, layer };
      }
    }

    return null;
  };

  /** show puts the cursor a hit asks for on the engine, or takes this hover's cursor off. */
  const show = (hit: { feature: MapGeoJSONFeature; layer: EditHoverLayer } | null): void => {
    if (hit === null) {
      if (shown) {
        shown = false;
        cursor.popOverride();
      }

      return;
    }

    const { feature, layer } = hit;
    shown = true;
    switch (layer.kind) {
      case "handle":
        cursor.pushOverride(
          feature.properties?.[layer.midpointProperty] === true ? "pointer" : EDIT_MOVE_CURSOR,
        );
        break;
      case "interior":
        cursor.pushOverride(pressed ? EDIT_GRABBING_CURSOR : EDIT_GRAB_CURSOR);
        break;
      case "fixed":
        cursor.pushOverride(layer.cursor);
        break;
    }
  };

  const dropFrame = (): void => {
    if (frame !== null) {
      cancelAnimationFrame(frame);
      frame = null;
    }
    waiting = null;
  };

  const hitTestWaiting = (): void => {
    frame = null;
    const point = waiting;
    waiting = null;
    if (point !== null) {
      show(hitAt(point));
    }
  };

  const move = (event: MapMouseEvent): void => {
    if (pressed && (event.originalEvent.buttons & PRIMARY_BUTTON) === 0) {
      pressed = false;
    }
    waiting = event.point;
    if (frame === null) {
      frame = requestAnimationFrame(hitTestWaiting);
    }
  };
  const press = (event: MapMouseEvent): void => {
    dropFrame();
    const hit = hitAt(event.point);
    pressed = hit?.layer.kind === "interior";
    show(hit);
  };
  const release = (event: MapMouseEvent): void => {
    dropFrame();
    pressed = false;
    show(hitAt(event.point));
  };
  const leave = (): void => {
    dropFrame();
    show(null);
  };

  const detachers = [
    events.on("mousemove", move),
    events.on("mousedown", press),
    events.on("mouseup", release),
    events.on("mouseout", leave),
  ];

  return () => {
    for (const detach of detachers) {
      detach();
    }
    dropFrame();
    show(null);
  };
};

/**
 * CursorEngine owns the map's canvas cursor and the lock that an itinerary
 * edit holds over it.
 *
 * The renderer's own layer hover handlers set the cursor on mouseenter and clear
 * it on mouseleave (a pointer turns to a hand over a clickable feature, back to
 * the default off it). During an edit that is wrong: the edit pins a cross for the
 * whole gesture, and a hover handler firing mouseleave mid-edit must NOT wipe it.
 * So every cursor write funnels through apply(), which only records the base while a
 * lock is held: the hover handlers call apply() as they always do, and the lock
 * wins. lock()/unlock() are the only calls that override a held
 * lock, and unlock() restores whatever base the last apply() asked for so the
 * cursor lands back on the natural hover state.
 *
 * The lock is two-tiered so an edit can pin a base cursor AND layer a transient
 * override on top:
 * - lock()/unlock() hold the base edit cursor (the cross) for the whole edit.
 * - pushOverride()/popOverride() layer a hover affordance (the "+" over the routed
 *   line) above that base. An override wins over the base lock while held; popping
 *   it reverts to the base lock (NOT to the natural hover state) so leaving the
 *   routed line lands back on the cross rather than the OS default. This is why
 *   the "+" hover cannot use lock()/unlock(): unlock() would tear the cross down.
 *
 * The effective cursor is therefore override ?? locked ?? base. It also writes the
 * effective lock value to the container's data-cursor-lock attribute for CSS
 * targeting, and re-asserts it when the pointer leaves and re-enters the canvas:
 * the renderer resets the canvas cursor on mouseout, so without the re-assert a
 * lock would visually drop the moment the pointer crossed the canvas edge and came
 * back. That re-assert listener is owned by the shared MapEventEngine, so it
 * detaches by reference on dispose with every other listener rather than leaking.
 *
 * The cursor is intentionally not held in reactive state: it is a transient,
 * high-frequency interaction value, so it lives here on the client and is driven
 * imperatively (the same posture as the itinerary emphasis).
 */
export class CursorEngine {
  // The base cursor an edit has pinned, or null when nothing is locked. While set,
  // apply() ignores its argument and keeps the effective cursor on the canvas.
  private locked: string | null = null;
  // A transient cursor layered above the base lock (the "+" insert affordance over
  // the routed line), or null when none is held. While set, it wins over `locked`;
  // popping it reverts to `locked` rather than the natural hover base.
  private override: string | null = null;
  // The last base cursor apply() was asked for (the natural hover state: "pointer"
  // over a feature, "" off it). unlock() restores it so releasing a lock lands on
  // the cursor the pointer's current position deserves rather than a stale one.
  private base = "";
  // Detaches the map-level mouseout re-assert listener; null while no lock holds
  // it. Held so unlock() can drop the listener the instant the lock releases
  // rather than waiting for dispose().
  private detachReassert: (() => void) | null = null;

  constructor(
    private readonly map: MapLibreMap,
    private readonly events: MapEventEngine,
  ) {}

  /**
   * apply sets the canvas cursor to `cursor`, unless a lock (or an override above
   * it) is held, in which case the locked cursor stays and `cursor` is only remembered as
   * the base to restore on unlock. Every cursor write (the renderer's layer hover
   * handlers included) goes through here, so a mouseleave clearing the cursor to
   * "" mid-edit is the no-op that keeps the edit's cross on screen.
   */
  apply(cursor: string): void {
    // Remember the requested base even while locked, so unlock() restores the
    // cursor the current hover position asks for rather than a stale value.
    this.base = cursor;

    if (this.locked !== null || this.override !== null) {
      return;
    }

    this.map.getCanvas().style.cursor = cursor;
  }

  /**
   * lock pins `cursor` on the canvas as the base edit cursor for the duration of
   * an edit: it overrides any held base lock, writes the value to the container's
   * data-cursor-lock attribute for CSS, and registers (once) a map-level mouseout
   * re-assert so the cursor survives the pointer leaving and re-entering the
   * canvas. `cursor` is any CSS cursor value (a url(...) cross, "crosshair",
   * "copy", …). The primitive takes whatever the caller pins and never bakes in a
   * specific edit cursor. A held override still wins on screen until it is popped;
   * the base is recorded so the override reverts to it.
   */
  lock(cursor: string): void {
    this.locked = cursor;
    this.applyEffective();

    // Re-assert the locked cursor each time the pointer re-enters the canvas: the
    // renderer clears the canvas cursor on mouseout, so a lock would otherwise
    // visually drop on the next canvas crossing. Register once per lock through
    // the shared manager so it detaches by reference; a re-lock without an unlock
    // reuses the existing listener rather than stacking a second.
    if (!this.detachReassert) {
      this.detachReassert = this.events.on("mouseout", () => this.reassert());
    }
  }

  /**
   * unlock releases the base lock AND any override above it, drops the
   * data-cursor-lock attribute and the mouseout re-assert listener, and restores
   * the last base cursor, so releasing an edit lands the cursor on the natural
   * hover state for the pointer's current position rather than leaving the edit
   * cursor stuck on. Clearing the override too is the fail-safe: an edit that ends
   * while the pointer sits on the routed line must not strand the "+".
   */
  unlock(): void {
    if (this.locked === null) {
      return;
    }

    this.locked = null;
    this.override = null;
    delete this.map.getContainer().dataset[CURSOR_LOCK_DATA_ATTRIBUTE];
    this.detachReassert?.();
    this.detachReassert = null;

    this.map.getCanvas().style.cursor = this.base;
  }

  /**
   * pushOverride layers a transient cursor above the base lock (the "+" insert
   * affordance over the routed line). It wins on screen while held; popOverride()
   * reverts to the base lock rather than the natural hover base, so leaving the
   * routed line lands back on the cross. A no-op visual change when the value
   * equals what is already shown, but it always records the override so the pop is
   * symmetric. Independent of whether a base lock is held: an override with no
   * base lock simply shows until popped.
   */
  pushOverride(cursor: string): void {
    this.override = cursor;
    this.applyEffective();
  }

  /**
   * popOverride drops the transient override and reverts to the effective base
   * (the held lock, else the natural hover base). It is the mouseleave half of the
   * routed-line "+" affordance; leaving the line restores the cross while the edit
   * is still active. A no-op when no override is held.
   */
  popOverride(): void {
    if (this.override === null) {
      return;
    }

    this.override = null;
    this.applyEffective();
  }

  /**
   * applyEffective writes the effective cursor (the override if held, else the base lock if
   * held, else the natural hover base) to the canvas, and mirrors the held lock value (override
   * or base lock) onto the data-cursor-lock attribute for CSS targeting. It is the single place
   * the precedence is resolved, so lock/unlock/pushOverride/popOverride all agree. Each write is
   * made only where the value shown differs: a pointer move asks for the same override again,
   * and an attribute write restyles every `[data-cursor-lock]` selector.
   */
  private applyEffective(): void {
    const held = this.override ?? this.locked;
    const canvas = this.map.getCanvas();
    const effective = held ?? this.base;
    if (canvas.style.cursor !== effective) {
      canvas.style.cursor = effective;
    }

    const { dataset } = this.map.getContainer();
    if (held === null) {
      if (dataset[CURSOR_LOCK_DATA_ATTRIBUTE] !== undefined) {
        delete dataset[CURSOR_LOCK_DATA_ATTRIBUTE];
      }
    } else if (dataset[CURSOR_LOCK_DATA_ATTRIBUTE] !== held) {
      dataset[CURSOR_LOCK_DATA_ATTRIBUTE] = held;
    }
  }

  /**
   * reassert re-pins the effective locked cursor (the override if held, else the
   * base lock) on the canvas. Two sources call it, and they are deliberately
   * idempotent against each other:
   * - the cursor engine's own mouseout listener, after the renderer clears the
   *   canvas cursor as the pointer leaves the canvas;
   * - the shared map-level mousemove re-assert {@link attachCursorReassert} an
   *   engine attaches when it wraps a library that writes `canvas.style.cursor`
   *   directly on its own move handler (the directions SDK clears the cursor to
   *   "" on every move over empty map, TerraDraw's point mode writes "crosshair"
   *   each move), re-pinning the held cursor after that third-party write.
   * Both reduce to writing the same held value, so a frame where both fire just
   * writes it twice with the same result. A value-changed guard makes the second
   * write a no-op: when the canvas already shows the held cursor there is nothing
   * to restore, so the redundant style write is skipped (a move that never
   * crossed a third-party clobber costs no DOM write at all). A no-op too when
   * neither an override nor a base lock is held.
   */
  reassert(): void {
    const held = this.override ?? this.locked;
    if (held === null) {
      return;
    }

    const canvas = this.map.getCanvas();
    if (canvas.style.cursor === held) {
      return;
    }

    canvas.style.cursor = held;
  }
}
