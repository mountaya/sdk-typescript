// @vitest-environment happy-dom

import type { Feature, Point, Polygon, Position } from "geojson";
import type { Map as MapLibreMap } from "maplibre-gl";
import {
  type GeoJSONStoreFeatures,
  TerraDraw,
  type TerraDrawMouseEvent,
  TerraDrawSelectMode,
} from "terra-draw";
import { describe, expect, test, vi } from "vite-plus/test";

import { MapEventEngine } from "../../compose/engines/events.js";
import {
  CursorEngine,
  EDIT_GRAB_CURSOR,
  EDIT_MOVE_CURSOR,
  ZONE_CREATE_CURSOR,
} from "../../editing/engines/cursor.js";
import type { EmitBoundaryDraft } from "../../editing/rules/engine.js";
import type { BoundaryDraft, BoundaryEditOptions } from "../../editing/rules/types.js";
import { MountayaElementsError } from "../../errors/rules/errors.js";
import { boundingBoxToPolygon } from "../../geo/rules/geometry.js";
import type { BoundingBox } from "../../geo/rules/types.js";
import {
  BOUNDARY_DRAW_MODE_NAME,
  type BoundaryDrawFactory,
  buildBoundaryDrawMode,
  buildBoundarySelectFlags,
  TerraDrawBoundaryEngine,
} from "./boundaryEngine.js";

/**
 * The boundary engine owns a TerraDraw instance over a MapLibre map. terra-draw is a
 * renderer-coupled runtime, so it is faked at the engine's createDraw seam:
 * FakeTerraDraw records the store-API calls and exposes the captured listeners so a
 * test can drive a draw, a corner drag, a whole-box move, and a programmatic write
 * without a GL context. The real WebGL behaviours — TerraDraw actually painting the
 * rectangle, a teardown leaving no leaked layers — are covered by the Playwright
 * harness. The engine mirrors the zone engine, so this spec mirrors
 * terraDrawZoneEngine.test.ts.
 */

type ChangeListener = (ids: (string | number)[], type: string, context?: unknown) => void;
type FinishListener = (id: string | number, context?: unknown) => void;

/**
 * The TerraDraw-assigned id a create-draw's feature lands under. The engine's id
 * strategy mints a random id for an interactively drawn shape, so this is
 * deliberately distinct from the engine's featureId — the gap the finish handler
 * closes by adopting it.
 */
const DRAWN_FEATURE_ID = "td-generated-id";

const FEATURE_ID = "boundary-1";
const BOUNDARY_COLOR = "#228be6";

/**
 * dedupedPush mirrors `TerraDraw.on`, which is `i.includes(e) || i.push(e)` — re-registering
 * the SAME reference is a no-op and a fresh closure is a second binding.
 */
const dedupedPush = <T>(held: T[], listener: T): T[] =>
  held.includes(listener) ? held : [...held, listener];

/**
 * FakeTerraDraw stands in for the real TerraDraw runtime: it holds features keyed by
 * id, records the mode/selection/lifecycle calls the engine makes, and captures the
 * change + finish listeners so a test can emit an interactive gesture, a programmatic
 * ({ origin: "api" }) write, or a draw completion. updateFeatureGeometry mirrors the
 * real instance by emitting an api-origin change, so the engine's own re-rectangling
 * write echoes back through its listener exactly as it would against terra-draw.
 */
class FakeTerraDraw {
  started = false;
  stopped = false;
  // Whether the adapter is REGISTERED, which is what decides whether TerraDraw's sources
  // and layers are on the style at all. It is tracked separately from `started` because
  // the library ties the two together in one direction only: `start()` returns before
  // `_adapter.register()` when `_enabled` is already raised, and only `stop()` lowers it.
  // A fake whose `start()` always "worked" is what let four replay tests assert an
  // intent the library could not honour — every one of them passed against a style with
  // no sources on it.
  registered = false;
  clearCount = 0;
  mode = "";
  selectedId: string | number | null = null;
  readonly modeHistory: string[] = [];
  readonly addedFeatures: GeoJSONStoreFeatures[] = [];
  readonly modeOptions: Array<{ mode: unknown; options: unknown }> = [];
  private readonly features = new Map<string | number, Feature<Polygon | Point>>();
  // Held as LISTS rather than as one slot each, because a slot cannot express the failure
  // this fake exists to catch: a replay that re-`on`s a fresh closure every time stacks a
  // binding per base-map switch, and an overwriting slot reports one listener forever. The
  // real instance dedupes by reference (`i.includes(e) || i.push(e)`), which is modelled
  // in `on` — so a STABLE handler re-registered is a no-op and a fresh one is not.
  changeListeners: ChangeListener[] = [];
  finishListeners: FinishListener[] = [];

  /**
   * The library's read-only `enabled` accessor — what `checkEnabled()` consults before
   * every store mutation, and so what an engine has to read before clearing an instance a
   * style-reload detach may already have stopped.
   */
  get enabled(): boolean {
    return this.started;
  }

  start(): void {
    // The library's own early return. `TerraDraw.start()` is `this._enabled || (this._enabled
    // = true, this._adapter.register(...))` — a start on an already-enabled instance
    // re-registers nothing, so a replay that only re-starts re-adds no source and no layer.
    if (this.started) {
      return;
    }

    this.started = true;
    this.registered = true;
  }

  stop(): void {
    // Guarded the way `TerraDraw.stop()` is: it unregisters the adapter only while enabled,
    // so a second stop is a no-op rather than a second unregister. That matters here because
    // dispose() runs after a detach may already have stopped the instance.
    if (!this.started) {
      return;
    }

    this.stopped = true;
    this.started = false;
    this.registered = false;
    // `stop()` EMPTIES THE STORE, which is the half of the teardown a reader does not
    // expect: it unregisters the adapter, whose base `unregister()` ends in its own
    // `clear()`, which calls back through `onClear` into `_store.clear()`. A fake that kept
    // its features let a replay read back a draft the library had already thrown away — so
    // the browser came back to re-registered layers with nothing in them while every unit
    // test agreed the shape had been re-seeded.
    this.features.clear();
  }

  clear(): void {
    // `TerraDraw.clear()` runs `checkEnabled()` first and THROWS on a stopped instance.
    // Modelled because the detach-before-swap window makes that reachable: a dispose landing
    // between `detachBeforeStyleReload` and the replay would hit it.
    if (!this.started) {
      throw new Error("Terra Draw is not enabled");
    }

    this.clearCount += 1;
    this.features.clear();
  }

  setMode(mode: string): void {
    this.mode = mode;
    this.modeHistory.push(mode);
  }

  selectFeature(id: string | number): void {
    this.selectedId = id;
  }

  on(event: "change" | "finish", listener: ChangeListener | FinishListener): void {
    if (event === "finish") {
      this.finishListeners = dedupedPush(this.finishListeners, listener as FinishListener);

      return;
    }

    this.changeListeners = dedupedPush(this.changeListeners, listener as ChangeListener);
  }

  off(event: "change" | "finish", listener: ChangeListener | FinishListener): void {
    if (event === "finish") {
      this.finishListeners = this.finishListeners.filter((entry) => entry !== listener);

      return;
    }

    this.changeListeners = this.changeListeners.filter((entry) => entry !== listener);
  }

  private emitChange(ids: (string | number)[], type: string, context: unknown): void {
    for (const listener of [...this.changeListeners]) {
      listener(ids, type, context);
    }
  }

  private emitFinish(id: string | number, context: unknown): void {
    for (const listener of [...this.finishListeners]) {
      listener(id, context);
    }
  }

  // The reason the next `addFeatures` refuses its features for, or null to take them. The
  // library refuses by answering `valid: false` with its reason: it adds nothing and throws
  // nothing.
  refusal: string | null = null;

  addFeatures(features: GeoJSONStoreFeatures[]): Array<{ reason?: string; valid: boolean }> {
    const { refusal } = this;
    if (refusal !== null) {
      return features.map(() => ({ reason: refusal, valid: false }));
    }

    for (const feature of features) {
      this.addedFeatures.push(feature);
      const typed = feature as Feature<Polygon | Point>;
      const id = typed.id as string | number;
      this.features.set(id, typed);
      // A store-API create tags its change with an api origin, as the library's does: the
      // engine hears of its own seed, and a fake that added in silence hid what it did then.
      this.emitChange([id], "create", { origin: "api" });
    }

    return features.map(() => ({ valid: true }));
  }

  updateFeatureGeometry(id: string | number, geometry: Polygon): void {
    this.features.set(id, { geometry, id, properties: {}, type: "Feature" });
    // The real instance tags a programmatic write with an api origin; mirror it so the
    // engine's change listener flags the resulting draft programmatic.
    this.emitChange([id], "update", { origin: "api" });
  }

  updateModeOptions(mode: unknown, options: unknown): void {
    this.modeOptions.push({ mode, options });
  }

  getSnapshotFeature(id: string | number): Feature<Polygon | Point> | undefined {
    return this.features.get(id);
  }

  /** geometryOf reads a stored feature's shape back so a test can assert what the engine wrote. */
  geometryOf(id: string | number): Polygon | Point | undefined {
    return this.features.get(id)?.geometry;
  }

  /**
   * emitInteractiveChange stores a ring under the given id and fires a change with no
   * origin — the shape of a drag in the select mode.
   */
  emitInteractiveChange(ring: Position[], id: string | number = FEATURE_ID): void {
    const geometry: Polygon = { coordinates: [[...ring, ring[0] as Position]], type: "Polygon" };
    this.features.set(id, { geometry, id, properties: {}, type: "Feature" });
    this.emitChange([id], "update", undefined);
  }

  /**
   * emitNonPolygonChange stores a Point — the geometry the store union also admits,
   * e.g. a transient mid-draw — under the active feature and fires a change, so a test
   * can drive the engine's Polygon-only narrowing.
   */
  emitNonPolygonChange(): void {
    const geometry: Point = { coordinates: [0, 0], type: "Point" };
    this.features.set(FEATURE_ID, { geometry, id: FEATURE_ID, properties: {}, type: "Feature" });
    this.emitChange([FEATURE_ID], "update", undefined);
  }

  /**
   * emitDrawFinish models a create-draw completing one box: the drawn feature lands
   * under the TerraDraw-assigned id (NOT the engine's featureId), an interactive change
   * fires for it the way a draw does mid-gesture, then the finish event fires carrying
   * that assigned id — the completion signal the engine adopts.
   */
  /** emitDragFinish fires the finish the select mode fires as a drag of the box is released. */
  emitDragFinish(id: string | number = FEATURE_ID): void {
    this.emitFinish(id, { action: "dragCoordinate", mode: "select" });
  }

  emitDrawFinish(bbox: BoundingBox, id: string | number = DRAWN_FEATURE_ID): void {
    const geometry = boundingBoxToPolygon(bbox);
    this.features.set(id, { geometry, id, properties: {}, type: "Feature" });
    this.emitChange([id], "update", undefined);
    this.emitFinish(id, { action: "draw", mode: BOUNDARY_DRAW_MODE_NAME });
  }
}

/**
 * harness builds the engine over a fake TerraDraw and a stub MapLibre map, returning
 * the draw double and the drafts the engine emitted so a test asserts on both.
 */
const harness = (options?: Partial<BoundaryEditOptions>) => {
  const draw = new FakeTerraDraw();
  const factory: BoundaryDrawFactory = () => draw as unknown as TerraDraw;
  const drafts: BoundaryDraft[] = [];
  const emit: EmitBoundaryDraft = (draft) => {
    drafts.push(draft);
  };

  const engine = new TerraDrawBoundaryEngine(
    {} as MapLibreMap,
    { color: BOUNDARY_COLOR, featureId: FEATURE_ID, ...options },
    emit,
    factory,
  );

  return { drafts, draw, engine };
};

/**
 * cursorHarness builds the engine with a real cursor controller + event engine over a
 * minimal canvas-bearing map stub, so the create-cursor lock the engine owns itself can
 * be asserted.
 */
const cursorHarness = (options?: Partial<BoundaryEditOptions>) => {
  const canvas = { style: { cursor: "" } };
  const container: { dataset: Record<string, string> } = { dataset: {} };
  const listeners: { eventType: string; handler: (event: unknown) => void }[] = [];
  // The layers the hover cursor's hit-test finds a feature on under the pointer.
  const under = new Set<string>();
  const map = {
    getCanvas: () => canvas,
    getContainer: () => container,
    getLayer: (id: string) => ({ id }),
    off: (eventType: string, handler: (event: unknown) => void) => {
      const index = listeners.findIndex(
        (entry) => entry.eventType === eventType && entry.handler === handler,
      );
      if (index >= 0) {
        listeners.splice(index, 1);
      }
    },
    on: (eventType: string, handler: unknown) => {
      if (typeof handler === "function") {
        listeners.push({ eventType, handler: handler as (event: unknown) => void });
      }
    },
    queryRenderedFeatures: (_point: unknown, query: { layers: string[] }) =>
      query.layers.filter((id) => under.has(id)).map((id) => ({ layer: { id }, properties: {} })),
  } as unknown as MapLibreMap;

  /** hoverOver puts features on the layers under the pointer, moves it there and runs the frame. */
  const hoverOver = (...layerIds: string[]): void => {
    under.clear();
    for (const id of layerIds) {
      under.add(id);
    }
    let frame: FrameRequestCallback | null = null;
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback): number => {
      frame = callback;

      return 1;
    });
    for (const entry of listeners.filter((candidate) => candidate.eventType === "mousemove")) {
      entry.handler({ originalEvent: { buttons: 0 }, point: { x: 5, y: 5 } });
    }
    (frame as FrameRequestCallback | null)?.(0);
  };

  const draw = new FakeTerraDraw();
  const factory: BoundaryDrawFactory = () => draw as unknown as TerraDraw;
  const events = new MapEventEngine(map);
  const cursor = new CursorEngine(map, events);
  const drafts: BoundaryDraft[] = [];

  const engine = new TerraDrawBoundaryEngine(
    map,
    { color: BOUNDARY_COLOR, featureId: FEATURE_ID, ...options },
    (draft) => drafts.push(draft),
    factory,
    events,
    cursor,
  );

  return { canvas, drafts, draw, engine, hoverOver };
};

/** ring reads a polygon's outer ring minus the closing duplicate. */
const ring = (geometry: Polygon | Point | undefined): Position[] =>
  geometry?.type === "Polygon" ? (geometry.coordinates[0] ?? []).slice(0, 4) : [];

test("a fresh edit arms the draw mode and renders nothing until a box is drawn", () => {
  const { draw, drafts } = harness();

  expect(draw.started).toBe(true);
  expect(draw.mode).toBe(BOUNDARY_DRAW_MODE_NAME);
  expect(draw.addedFeatures).toHaveLength(0);
  expect(drafts).toHaveLength(0);
});

test("a seeded edit draws the saved box and opens it for manipulation", () => {
  const { draw, engine } = harness({ seedBbox: [5, 45, 7, 46] });

  expect(draw.addedFeatures).toHaveLength(1);
  expect(ring(draw.geometryOf(FEATURE_ID))).toEqual([
    [5, 45],
    [7, 45],
    [7, 46],
    [5, 46],
  ]);
  // The seeded box is immediately selectable, so its corner handles render.
  expect(draw.mode).toBe("select");
  expect(draw.selectedId).toBe(FEATURE_ID);
  expect(engine.readDraft()).toEqual([5, 45, 7, 46]);
});

test("a seeded edit normalizes a box saved with inverted corners", () => {
  const { engine } = harness({ seedBbox: [7, 46, 5, 45] });

  expect(engine.readDraft()).toEqual([5, 45, 7, 46]);
});

test("a box drawn wider than half the world reads back as drawn", () => {
  // The engine drew this ring itself, so its corners say which way round it runs. Read as a
  // set of positions, the same corners frame the narrow way across the antimeridian, and a
  // saved boundary would come back as the sliver east of 170.
  const { engine } = harness({ seedBbox: [-170, -10, 170, 10] });

  expect(engine.readDraft()).toEqual([-170, -10, 170, 10]);
});

test("completing a draw adopts the drawn id, opens it for manipulation, and emits", () => {
  const { draw, drafts } = harness();

  draw.emitDrawFinish([5, 45, 7, 46]);

  // The in-progress feature lives under a TerraDraw-assigned id, so its mid-draw change
  // emits nothing; the completed box emits once, on finish.
  expect(draw.selectedId).toBe(DRAWN_FEATURE_ID);
  expect(draw.mode).toBe("select");
  expect(drafts).toEqual([{ bbox: [5, 45, 7, 46], phase: "settled", programmatic: false }]);
});

test("a second draw is refused once a box exists", () => {
  const { draw, drafts } = harness();

  draw.emitDrawFinish([5, 45, 7, 46]);
  draw.emitDrawFinish([10, 50, 12, 51], "second-draw");

  // Exactly one box is ever authored: the finish handler is one-shot until a redraw.
  expect(draw.selectedId).toBe(DRAWN_FEATURE_ID);
  expect(drafts).toHaveLength(1);
});

test("dragging the whole box keeps its extent and emits the moved region", () => {
  const { drafts, draw } = harness({ seedBbox: [5, 45, 7, 46] });

  // A wholesale drag adds the same delta to every corner, so the shape stays a
  // rectangle and needs no repair.
  draw.emitInteractiveChange([
    [6, 46],
    [8, 46],
    [8, 47],
    [6, 47],
  ]);

  expect(drafts).toEqual([{ bbox: [6, 46, 8, 47], phase: "live", programmatic: false }]);
});

test.each([
  { anchor: [5, 45], corner: "south-west", index: 0, want: [4, 44, 7, 46] as BoundingBox },
  { anchor: [5, 46], corner: "south-east", index: 1, want: [5, 44, 8, 46] as BoundingBox },
  { anchor: [5, 45], corner: "north-east", index: 2, want: [5, 45, 8, 47] as BoundingBox },
  { anchor: [7, 45], corner: "north-west", index: 3, want: [4, 45, 7, 47] as BoundingBox },
])("dragging the $corner corner resizes the box from the opposite one", ({ index, want }) => {
  const { drafts, draw } = harness({ seedBbox: [5, 45, 7, 46] });

  // TerraDraw drags one coordinate independently, so the store briefly holds a sheared
  // quad. The engine rewrites it as the box spanning the dragged corner and the one
  // diagonally opposite, which is what a corner resize means.
  const corners: Position[] = [
    [5, 45],
    [7, 45],
    [7, 46],
    [5, 46],
  ];
  const dragged: Position[] = [
    [4, 44],
    [8, 44],
    [8, 47],
    [4, 47],
  ];
  corners[index] = dragged[index] as Position;
  draw.emitInteractiveChange(corners);

  // The repaired rectangle is written back to the store, and the consumer sees exactly
  // one draft — the api-origin echo of that write carries no news and is dropped.
  expect(ring(draw.geometryOf(FEATURE_ID))).toHaveLength(4);
  expect(drafts).toEqual([{ bbox: want, phase: "live", programmatic: false }]);
});

test("a corner drag emits live frames and one settled draft on release", () => {
  const { drafts, draw } = harness({ seedBbox: [5, 45, 7, 46] });

  draw.emitInteractiveChange([
    [4, 44],
    [7, 45],
    [7, 46],
    [5, 46],
  ]);
  draw.emitInteractiveChange([
    [3, 43],
    [7, 45],
    [7, 46],
    [5, 46],
  ]);
  draw.emitDragFinish();

  expect(drafts).toEqual([
    { bbox: [4, 44, 7, 46], phase: "live", programmatic: false },
    { bbox: [3, 43, 7, 46], phase: "live", programmatic: false },
    { bbox: [3, 43, 7, 46], phase: "settled", programmatic: false },
  ]);
});

test("a release that closes no drag emits nothing", () => {
  const { drafts, draw } = harness({ seedBbox: [5, 45, 7, 46] });

  draw.emitDragFinish();

  expect(drafts).toEqual([]);
});

test("a change that leaves no rectangle falls back to the shape's own extent", () => {
  const { drafts, draw } = harness({ seedBbox: [5, 45, 7, 46] });

  // Two corners moved at once — no single anchor to resize from, so the box degrades to
  // the extent containing everything rather than guessing.
  draw.emitInteractiveChange([
    [4, 44],
    [7, 45],
    [8, 47],
    [5, 46],
  ]);

  expect(drafts).toEqual([{ bbox: [4, 44, 8, 47], phase: "live", programmatic: false }]);
});

test("a programmatic write is flagged as such", () => {
  const { drafts, engine } = harness({ seedBbox: [5, 45, 7, 46] });

  engine.applyDraft([10, 50, 12, 51]);

  expect(drafts).toEqual([{ bbox: [10, 50, 12, 51], phase: "settled", programmatic: true }]);
});

test("a programmatic write onto an empty surface seeds it and reports the box", () => {
  const { draw, drafts, engine } = harness();

  engine.applyDraft([10, 50, 12, 51]);

  // The first programmatic write lands as a seed, which also opens the box for
  // manipulation — and it must still reach the consumer, which has no other way to
  // learn a box now exists.
  expect(draw.mode).toBe("select");
  expect(engine.readDraft()).toEqual([10, 50, 12, 51]);
  expect(drafts).toEqual([{ bbox: [10, 50, 12, 51], phase: "settled", programmatic: true }]);
});

test("applyDraft normalizes an inverted box before writing it", () => {
  const { draw, engine } = harness({ seedBbox: [5, 45, 7, 46] });

  engine.applyDraft([12, 51, 10, 50]);

  expect(engine.readDraft()).toEqual([10, 50, 12, 51]);
  expect(ring(draw.geometryOf(FEATURE_ID))[0]).toEqual([10, 50]);
});

test("a non-polygon geometry emits nothing", () => {
  const { drafts, draw } = harness({ seedBbox: [5, 45, 7, 46] });

  draw.emitNonPolygonChange();

  expect(drafts).toHaveLength(0);
});

test("clearing the draft empties the surface and re-arms the draw mode", () => {
  const { draw, drafts, engine } = harness({ seedBbox: [5, 45, 7, 46] });

  engine.clearDraft();

  expect(draw.clearCount).toBe(1);
  expect(draw.mode).toBe(BOUNDARY_DRAW_MODE_NAME);
  expect(engine.readDraft()).toBeNull();
  expect(drafts).toEqual([{ bbox: null, phase: "settled", programmatic: false }]);

  // A redraw is possible again after a clear — the one-shot finish guard re-opens.
  draw.emitDrawFinish([10, 50, 12, 51]);
  expect(drafts.at(-1)).toEqual({ bbox: [10, 50, 12, 51], phase: "settled", programmatic: false });
});

test("a style reload re-seeds the box onto the fresh style", () => {
  const { draw, engine } = harness({ seedBbox: [5, 45, 7, 46] });

  // Driven as the PAIR the client drives, in its order: the detach runs before setStyle,
  // while the library's layers are still on the outgoing style; the replay runs once the
  // new one has loaded. Calling the replay alone is the defect this test exists for —
  // `start()` reaches the adapter only from a stopped instance.
  engine.detachBeforeStyleReload();
  expect(draw.registered).toBe(false);

  engine.replayAfterStyleReload();

  // Re-registered: the adapter re-added the sources and layers the switch removed. Every
  // assertion below writes into that scene, and without this one they all pass against a
  // style with nothing on it.
  expect(draw.registered).toBe(true);

  // The box is re-added under the engine's own featureId and re-opened for
  // manipulation, and its color is re-applied.
  expect(draw.addedFeatures).toHaveLength(2);
  expect(engine.readDraft()).toEqual([5, 45, 7, 46]);
  expect(draw.mode).toBe("select");
});

test("a style reload with no box re-arms the draw mode", () => {
  const { draw, engine } = harness();

  engine.detachBeforeStyleReload();
  engine.replayAfterStyleReload();

  expect(draw.registered).toBe(true);
  expect(draw.mode).toBe(BOUNDARY_DRAW_MODE_NAME);
  expect(draw.addedFeatures).toHaveLength(0);
});

test("repeated style reloads leave the instance with one change and one finish listener", () => {
  const { draw, engine } = harness({ seedBbox: [5, 45, 7, 46] });

  // A TerraDraw listener lives on the INSTANCE, not on the adapter, so `stop()` leaves
  // every one of them attached. The constructor used to subscribe with inline closures,
  // which the replay could not take back off — three terrain switches and a single vertex
  // drag emitted four drafts. The engine holds its handlers as fields for exactly this.
  for (let pass = 0; pass < 3; pass++) {
    engine.detachBeforeStyleReload();
    engine.replayAfterStyleReload();
  }

  expect(draw.changeListeners).toHaveLength(1);
  expect(draw.finishListeners).toHaveLength(1);
});

test("dispose after a detach that the swap never replayed does not throw", () => {
  const { draw, engine } = harness({ seedBbox: [5, 45, 7, 46] });

  // The window a failed or hanging style load opens: the engine is detached, the replay
  // is still waiting on a `style.load` that has not come, and the user ends the edit.
  // `TerraDraw.clear()` runs `checkEnabled()` and throws on a stopped instance, so the
  // teardown has to read `enabled` before it clears.
  engine.detachBeforeStyleReload();

  expect(() => {
    engine.dispose();
  }).not.toThrow();
  expect(draw.stopped).toBe(true);
});

test("recoloring pushes the new color onto both modes", () => {
  const { draw, engine } = harness();
  const before = draw.modeOptions.length;

  engine.setDraftStyle({ color: "#f03e3e" });

  const pushed = draw.modeOptions.slice(before);
  expect(pushed.map((entry) => entry.mode)).toEqual([BOUNDARY_DRAW_MODE_NAME, "select"]);
});

test("dispose clears the store and stops the instance", () => {
  const { draw, engine } = harness({ seedBbox: [5, 45, 7, 46] });

  engine.dispose();

  expect(draw.clearCount).toBe(1);
  expect(draw.stopped).toBe(true);
});

test("the create cursor is pinned only while the canvas is empty", () => {
  const { canvas, draw, engine } = cursorHarness();

  // Empty canvas: the "+" reads as "draw the region here".
  expect(canvas.style.cursor).toBe(ZONE_CREATE_CURSOR);

  draw.emitDrawFinish([5, 45, 7, 46]);

  // A box exists: the affordances are now the corner-drag and whole-box grab, so a
  // pinned "draw here" cursor would misdescribe the surface.
  expect(canvas.style.cursor).not.toBe(ZONE_CREATE_CURSOR);

  engine.clearDraft();
  expect(canvas.style.cursor).toBe(ZONE_CREATE_CURSOR);

  engine.dispose();
  expect(canvas.style.cursor).not.toBe(ZONE_CREATE_CURSOR);
});

test("a seeded edit never pins the create cursor", () => {
  const { canvas } = cursorHarness({ seedBbox: [5, 45, 7, 46] });

  expect(canvas.style.cursor).not.toBe(ZONE_CREATE_CURSOR);
});

test("over a corner the cursor is move, over the box grab, and a corner on the box wins", () => {
  const { canvas, hoverOver } = cursorHarness({ seedBbox: [5, 45, 7, 46] });

  hoverOver("td-boundary-polygon");
  expect(canvas.style.cursor).toBe(EDIT_GRAB_CURSOR);

  hoverOver("td-boundary-polygon", "td-boundary-point");
  expect(canvas.style.cursor).toBe(EDIT_MOVE_CURSOR);

  hoverOver();
  expect(canvas.style.cursor).toBe("");
});

test("the select flags let the box move and resize but never lose its shape", () => {
  const flags = buildBoundarySelectFlags()[BOUNDARY_DRAW_MODE_NAME];

  // Corners drag (the engine re-rectangles after each), and the whole feature drags.
  // Midpoints and coordinate deletion stay off: a rectangle has exactly four corners,
  // and inserting or removing one would stop it being a rectangle.
  expect(flags?.feature.coordinates.draggable).toBe(true);
  expect(flags?.feature.draggable).toBe(true);
  expect(flags?.feature.coordinates.midpoints).toBe(false);
  expect(flags?.feature.coordinates.deletable).toBe(false);
});

test("the draw mode is the axis-aligned rectangle", () => {
  // Not the angled variant: a rotated rectangle's extent is strictly larger than the
  // shape drawn, so the region would grow on every bbox round trip.
  expect(buildBoundaryDrawMode().mode).toBe(BOUNDARY_DRAW_MODE_NAME);
});

/** DrawAdapter is the adapter a TerraDraw instance draws through. */
type DrawAdapter = ConstructorParameters<typeof TerraDraw>[0]["adapter"];

/** AdapterCallbacks are the pointer and lifecycle callbacks TerraDraw registers on its adapter. */
type AdapterCallbacks = Parameters<DrawAdapter["register"]>[0];

/**
 * drivingAdapter is a TerraDraw adapter over no map at all that hands the test the callbacks
 * TerraDraw registers, so a case moves the library's own modes the way a pointer does. Behind
 * it the store, the modes and their validation are the library's own. It projects a degree to
 * a hundred pixels, and its `unregister` ends in `clear` as the MapLibre adapter's does, so
 * `stop()` empties the store as in a browser.
 */
const drivingAdapter = (): { adapter: DrawAdapter; callbacks: () => AdapterCallbacks } => {
  let registered: AdapterCallbacks | null = null;
  const clear = () => {
    registered?.onClear();
  };

  return {
    adapter: {
      clear,
      getCoordinatePrecision: () => 9,
      getLngLatFromEvent: () => null,
      getMapEventElement: () => document.createElement("div"),
      project: (lng, lat) => ({ x: lng * 100, y: lat * 100 }),
      register: (callbacks) => {
        registered = callbacks;
        callbacks.onReady?.();
      },
      render: () => {},
      setCursor: () => {},
      setDoubleClickToZoom: () => {},
      unproject: (x, y) => ({ lat: y / 100, lng: x / 100 }),
      unregister: () => {
        clear();
        registered = null;
      },
    },
    callbacks: () => {
      if (!registered) {
        throw new Error("TerraDraw has not registered on the adapter");
      }

      return registered;
    },
  };
};

/**
 * realHarness builds the engine over the TerraDraw it builds in production, behind the driving
 * adapter, collecting the drafts it emits.
 */
const realHarness = (options?: Partial<BoundaryEditOptions>) => {
  const driver = drivingAdapter();
  const realDraw: BoundaryDrawFactory = () =>
    new TerraDraw({
      adapter: driver.adapter,
      idStrategy: {
        getId: () => crypto.randomUUID(),
        isValidId: (id) => typeof id === "string" || typeof id === "number",
      },
      modes: [
        buildBoundaryDrawMode(),
        new TerraDrawSelectMode({ flags: buildBoundarySelectFlags() }),
      ],
    });
  const drafts: BoundaryDraft[] = [];
  const engine = new TerraDrawBoundaryEngine(
    {} as MapLibreMap,
    { color: BOUNDARY_COLOR, featureId: FEATURE_ID, ...options },
    (draft) => drafts.push(draft),
    realDraw,
  );

  return { callbacks: driver.callbacks, drafts, engine };
};

/** pointerAt is the left-button pointer event TerraDraw reads at a coordinate. */
const pointerAt = ([lng = 0, lat = 0]: Position): TerraDrawMouseEvent => ({
  button: "left",
  containerX: lng * 100,
  containerY: lat * 100,
  heldKeys: [],
  isContextMenu: false,
  lat,
  lng,
});

/** dragAcross drives one pointer drag through the adapter callbacks, one `onDrag` per frame. */
const dragAcross = (
  callbacks: AdapterCallbacks,
  from: Position,
  to: Position,
  frames: number,
): void => {
  const setMapDraggability = () => {};
  const [fromLng = 0, fromLat = 0] = from;
  const [toLng = 0, toLat = 0] = to;

  callbacks.onMouseMove(pointerAt(from));
  callbacks.onDragStart(pointerAt(from), setMapDraggability);
  for (let frame = 1; frame <= frames; frame += 1) {
    const share = frame / frames;
    callbacks.onDrag(
      pointerAt([fromLng + (toLng - fromLng) * share, fromLat + (toLat - fromLat) * share]),
      setMapDraggability,
    );
  }
  callbacks.onDragEnd(pointerAt(to), setMapDraggability);
};

describe("a corner dragged by the library's own select mode", () => {
  // The fake above reshapes the feature by hand. Here the pointer moves a corner the way a
  // browser's does, so the box the engine repairs is the one TerraDraw itself left.

  test("is re-rectangled around the corner opposite, and reported once the pointer lets go", () => {
    const { callbacks, drafts, engine } = realHarness({ seedBbox: [5, 45, 7, 46] });

    dragAcross(callbacks(), [7, 46], [8, 47], 4);

    expect(engine.readDraft()).toEqual([5, 45, 8, 47]);
    expect(drafts.at(-1)).toEqual({ bbox: [5, 45, 8, 47], phase: "settled", programmatic: false });
  });

  test("past the antimeridian, on a copy of the world, stops at the line and throws nothing", () => {
    // A pointer over a copy of the world carries a longitude past 180. TerraDraw refuses such a
    // frame of its own drag, so the corner stays where the last frame it took left it, and the
    // repair never writes a longitude the library refuses.
    const { callbacks, drafts, engine } = realHarness({ seedBbox: [170, 0, 175, 1] });

    expect(() => dragAcross(callbacks(), [175, 1], [185, 2], 4)).not.toThrow();

    expect(engine.readDraft()).toEqual([170, 0, 180, 1.5]);
    expect(drafts.at(-1)).toEqual({
      bbox: [170, 0, 180, 1.5],
      phase: "settled",
      programmatic: false,
    });
  });
});

describe("between the detach before a style reload and the replay after it", () => {
  // Driven against the library itself: its `stop()` is what empties the store, and its own
  // `checkEnabled()` is what refuses a write to a stopped instance.

  test("readDraft answers the box the engine holds for the replay", () => {
    const { engine } = realHarness({ seedBbox: [5, 45, 7, 46] });

    engine.detachBeforeStyleReload();

    // The stop emptied the store, and the box still exists: the replay draws it again.
    expect(engine.readDraft()).toEqual([5, 45, 7, 46]);
  });

  test("a second detach keeps the box the first one read", () => {
    const { engine } = realHarness({ seedBbox: [5, 45, 7, 46] });

    engine.detachBeforeStyleReload();
    engine.detachBeforeStyleReload();
    engine.replayAfterStyleReload();

    expect(engine.readDraft()).toEqual([5, 45, 7, 46]);
  });

  test("an applied box is held, read back, and written when the replay ends", () => {
    const { drafts, engine } = realHarness({ seedBbox: [5, 45, 7, 46] });
    engine.detachBeforeStyleReload();

    expect(() => engine.applyDraft([1, 1, 2, 2])).not.toThrow();
    expect(() => engine.applyDraft([6, 45, 8, 47])).not.toThrow();
    // The latest write is the box, and nothing is emitted for a stopped instance.
    expect(engine.readDraft()).toEqual([6, 45, 8, 47]);
    expect(drafts).toEqual([]);

    engine.replayAfterStyleReload();

    expect(engine.readDraft()).toEqual([6, 45, 8, 47]);
    expect(drafts).toEqual([{ bbox: [6, 45, 8, 47], phase: "settled", programmatic: true }]);
  });

  test("a clear is held, read back, and made when the replay ends", () => {
    const { drafts, engine } = realHarness({ seedBbox: [5, 45, 7, 46] });
    engine.detachBeforeStyleReload();

    expect(() => engine.clearDraft()).not.toThrow();
    expect(engine.readDraft()).toBeNull();
    expect(drafts).toEqual([]);

    engine.replayAfterStyleReload();

    expect(engine.readDraft()).toBeNull();
    expect(drafts).toEqual([{ bbox: null, phase: "settled", programmatic: false }]);
  });

  test("a held box the library refuses leaves the box as it was and reports the refusal", () => {
    const surfaced: Array<() => void> = [];
    vi.stubGlobal("queueMicrotask", (task: () => void) => {
      surfaced.push(task);
    });

    try {
      const { engine } = realHarness({ seedBbox: [5, 45, 7, 46] });
      engine.detachBeforeStyleReload();
      engine.applyDraft([Number.NaN, 45, 7, 46]);

      expect(() => engine.replayAfterStyleReload()).not.toThrow();

      expect(engine.readDraft()).toEqual([5, 45, 7, 46]);
      expect(surfaced).toHaveLength(1);
      expect(surfaced[0]).toThrow(MountayaElementsError);
      expect(surfaced[0]).toThrow(
        "TerraDrawBoundaryEngine: TerraDraw refuses the box (Feature has invalid coordinates).",
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  test("a recolor is held, and the replay paints it", () => {
    const { engine } = realHarness({ seedBbox: [5, 45, 7, 46] });
    engine.detachBeforeStyleReload();

    expect(() => engine.setDraftStyle({ color: "#e03131" })).not.toThrow();
    expect(() => engine.replayAfterStyleReload()).not.toThrow();
  });

  test("readDraft answers a box of the caller's own, as a read off the store does", () => {
    // Outside the window a read is built off the store. Handed the box the engine holds for the
    // replay, a caller that changes what it read changes what the replay writes.
    const { engine } = realHarness({ seedBbox: [5, 45, 7, 46] });
    engine.detachBeforeStyleReload();

    engine.readDraft()?.fill(0);
    expect(engine.readDraft()).toEqual([5, 45, 7, 46]);

    engine.applyDraft([6, 45, 8, 47]);
    engine.readDraft()?.fill(0);
    expect(engine.readDraft()).toEqual([6, 45, 8, 47]);

    engine.replayAfterStyleReload();

    expect(engine.readDraft()).toEqual([6, 45, 8, 47]);
  });

  test("a dispose there drops what the engine held: a read answers no box, a late write included", () => {
    // An edit ended while the style is still loading has no replay to come. The box the detach
    // read and the one applied since go with the edit, and a box or a clear applied to the
    // disposed engine is held by nothing.
    const { engine } = realHarness({ seedBbox: [5, 45, 7, 46] });
    engine.detachBeforeStyleReload();
    engine.applyDraft([6, 45, 8, 47]);

    engine.dispose();

    expect(engine.readDraft()).toBeNull();
    expect(() => engine.applyDraft([1, 1, 2, 2])).not.toThrow();
    expect(engine.readDraft()).toBeNull();
    expect(() => engine.clearDraft()).not.toThrow();
    expect(engine.readDraft()).toBeNull();
  });

  test.each([
    ["outside the window", false],
    ["inside the window", true],
  ])(
    "an engine disposed %s is inert: a write, a clear and a recolor throw nothing, and a replay starts nothing",
    (_label, detachesFirst) => {
      const { engine } = realHarness({ seedBbox: [5, 45, 7, 46] });
      if (detachesFirst) {
        engine.detachBeforeStyleReload();
      }
      engine.dispose();

      expect(() => engine.applyDraft([6, 45, 8, 47])).not.toThrow();
      expect(() => engine.clearDraft()).not.toThrow();
      expect(() => engine.setDraftStyle({ color: "#fa5252" })).not.toThrow();
      expect(engine.readDraft()).toBeNull();

      // A replay queued behind a style that lands after the edit ended finds nothing to start, so
      // a write made after it is still held by nothing.
      engine.detachBeforeStyleReload();
      engine.replayAfterStyleReload();
      engine.applyDraft([1, 1, 2, 2]);

      expect(engine.readDraft()).toBeNull();
    },
  );
});

describe("a box across the antimeridian", () => {
  // TerraDraw takes longitudes within [-180, 180] and nothing else, while a box that crosses the
  // antimeridian is written with its east edge past 180. Handed over as written, it would fail
  // TerraDraw's validation from inside published methods, with TerraDraw's error rather than one
  // of this package's, so the box is drawn up to the line instead, from the side its west edge is
  // on.

  test("seeds the edit with the part this side of the line", () => {
    const { engine } = realHarness({ seedBbox: [170, 0, 190, 1] });

    expect(engine.readDraft()).toEqual([170, 0, 180, 1]);
  });

  test("replaces a drawn box with the part this side of the line, and reports what it drew", () => {
    const { drafts, engine } = realHarness({ seedBbox: [5, 45, 7, 46] });

    engine.applyDraft([170, 0, 190, 1]);

    expect(engine.readDraft()).toEqual([170, 0, 180, 1]);
    expect(drafts.at(-1)).toEqual({ bbox: [170, 0, 180, 1], phase: "settled", programmatic: true });
  });

  test("reads a box written past -180 as the same box", () => {
    const { engine } = realHarness({ seedBbox: [5, 45, 7, 46] });

    engine.applyDraft([-190, 0, -170, 1]);

    expect(engine.readDraft()).toEqual([170, 0, 180, 1]);
  });

  test("lands on an empty surface as its first box", () => {
    const { drafts, engine } = realHarness();

    engine.applyDraft([170, 0, 190, 1]);

    expect(engine.readDraft()).toEqual([170, 0, 180, 1]);
    expect(drafts.at(-1)).toEqual({ bbox: [170, 0, 180, 1], phase: "settled", programmatic: true });
  });

  test("draws a box a turn or more wide as the whole world", () => {
    const { engine } = realHarness({ seedBbox: [5, 45, 7, 46] });

    engine.applyDraft([-200, 0, 200, 1]);

    expect(engine.readDraft()).toEqual([-180, 0, 180, 1]);
  });

  describe("with its west edge on the line", () => {
    // [180, s, 190, n] is the same ten degrees as [-180, s, -170, n]: it touches the line rather
    // than crossing it, and lies wholly east of it. Cut at the line from its west edge's side, it
    // would be drawn zero wide, which TerraDraw repairs into itself until the stack overflows.

    test("seeds the edit with the whole box, east of the line", () => {
      const { engine } = realHarness({ seedBbox: [180, 0, 190, 1] });

      expect(engine.readDraft()).toEqual([-180, 0, -170, 1]);
    });

    test("lands on an empty surface as the whole box, east of the line", () => {
      const { drafts, engine } = realHarness();

      engine.applyDraft([180, 0, 190, 1]);

      expect(engine.readDraft()).toEqual([-180, 0, -170, 1]);
      expect(drafts.at(-1)).toEqual({
        bbox: [-180, 0, -170, 1],
        phase: "settled",
        programmatic: true,
      });
    });

    test("replaces a drawn box with the whole box, east of the line", () => {
      const { drafts, engine } = realHarness({ seedBbox: [5, 45, 7, 46] });

      engine.applyDraft([180, 0, 190, 1]);

      expect(engine.readDraft()).toEqual([-180, 0, -170, 1]);
      expect(drafts.at(-1)).toEqual({
        bbox: [-180, 0, -170, 1],
        phase: "settled",
        programmatic: true,
      });
    });
  });
});

test("a seed is not reported as a draft, against the real TerraDraw", () => {
  // The library fires a change for the feature a seed adds, where the fake above adds it in
  // silence. The consumer supplied the box, so that change carries no news for it.
  const { drafts, engine } = realHarness({ seedBbox: [5, 45, 7, 46] });

  expect(drafts).toEqual([]);

  // The seed is still recorded as drawn: clearing it is news.
  engine.clearDraft();
  expect(drafts).toEqual([{ bbox: null, phase: "settled", programmatic: false }]);
});

describe("a box with no width or no height", () => {
  // A box whose west and east edges meet, or whose south and north do, is still the rectangle of
  // its own extent. Read as sheared, it is repaired into itself, the write's own change asks for
  // the repair again, and the engine recurses until the stack overflows.

  test("holds a corner dragged onto the opposite corner's longitude, in one draft", () => {
    const { drafts, draw, engine } = harness({ seedBbox: [5, 45, 7, 46] });

    // The south-east corner, dragged onto longitude 5.
    draw.emitInteractiveChange([
      [5, 45],
      [5, 44.5],
      [7, 46],
      [5, 46],
    ]);

    expect(drafts).toEqual([{ bbox: [5, 44.5, 5, 46], phase: "live", programmatic: false }]);
    expect(engine.readDraft()).toEqual([5, 44.5, 5, 46]);
  });

  test("opens the box again when the same corner is dragged on", () => {
    const { drafts, draw, engine } = harness({ seedBbox: [5, 45, 7, 46] });
    draw.emitInteractiveChange([
      [5, 45],
      [5, 44.5],
      [7, 46],
      [5, 46],
    ]);

    // The box is held as [5, 44.5], [5, 44.5], [5, 46], [5, 46]: its second corner moves on.
    draw.emitInteractiveChange([
      [5, 44.5],
      [5.5, 44.4],
      [5, 46],
      [5, 46],
    ]);

    expect(engine.readDraft()).toEqual([5, 44.4, 5.5, 46]);
    expect(drafts.at(-1)).toEqual({ bbox: [5, 44.4, 5.5, 46], phase: "live", programmatic: false });
  });

  test("makes no write after a write that changed nothing", () => {
    const { draw } = harness({ seedBbox: [5, 45, 7, 46] });
    let writes = 0;
    const write = draw.updateFeatureGeometry.bind(draw);
    draw.updateFeatureGeometry = (id, geometry) => {
      writes += 1;
      write(id, geometry);
    };

    draw.emitInteractiveChange([
      [5, 45],
      [5, 44.5],
      [7, 46],
      [5, 46],
    ]);

    // One repair for the one drag, and its echo is the rectangle it wrote.
    expect(writes).toBe(1);
  });

  test("seeds a box with no width, against the real TerraDraw", () => {
    const { engine } = realHarness({ seedBbox: [5, 44, 5, 46] });

    expect(engine.readDraft()).toEqual([5, 44, 5, 46]);
  });

  test("applies a box with no height over a drawn one, against the real TerraDraw", () => {
    const { drafts, engine } = realHarness({ seedBbox: [5, 45, 7, 46] });

    engine.applyDraft([5, 45, 7, 45]);

    expect(engine.readDraft()).toEqual([5, 45, 7, 45]);
    expect(drafts).toEqual([{ bbox: [5, 45, 7, 45], phase: "settled", programmatic: true }]);
  });

  test("lands a box with no width on an empty surface, against the real TerraDraw", () => {
    const { drafts, engine } = realHarness();

    engine.applyDraft([5, 44, 5, 46]);

    expect(engine.readDraft()).toEqual([5, 44, 5, 46]);
    expect(drafts).toEqual([{ bbox: [5, 44, 5, 46], phase: "settled", programmatic: true }]);
  });
});

describe("a box TerraDraw takes only at its own precision, or not at all", () => {
  // TerraDraw holds nine decimals and refuses a tenth: `addFeatures` answers the seed invalid and
  // adds nothing, and `updateFeatureGeometry` throws. A box read off a map's own bounds holds
  // some fifteen.

  test("seeds a box written past nine decimals, clamped to the precision the library takes", () => {
    const { engine } = realHarness({ seedBbox: [6.1234567891, 45.1, 7.2, 46.3] });

    expect(engine.readDraft()).toEqual([6.123456789, 45.1, 7.2, 46.3]);
  });

  test("applies a box read off a map's bounds, and reports the box it drew", () => {
    const { drafts, engine } = realHarness({ seedBbox: [5, 45, 7, 46] });

    engine.applyDraft([6.123456789123456, 45.10000000000001, 7.2, 46.3]);

    expect(engine.readDraft()).toEqual([6.123456789, 45.1, 7.2, 46.3]);
    expect(drafts).toEqual([
      { bbox: [6.123456789, 45.1, 7.2, 46.3], phase: "settled", programmatic: true },
    ]);
  });

  test("refuses a seed it cannot draw, under its own name and with the library's reason", () => {
    const build = () => realHarness({ seedBbox: [Number.NaN, 45, 7, 46] });

    expect(build).toThrow(MountayaElementsError);
    expect(build).toThrow(
      "TerraDrawBoundaryEngine: TerraDraw refuses the box (Feature has invalid coordinates).",
    );
  });

  test("refuses an applied box it cannot draw, and keeps the box it had", () => {
    const { drafts, engine } = realHarness({ seedBbox: [5, 45, 7, 46] });
    const apply = () => engine.applyDraft([Number.NaN, 45, 7, 46]);

    expect(apply).toThrow(MountayaElementsError);
    expect(apply).toThrow(
      "TerraDrawBoundaryEngine: TerraDraw refuses the box (Feature has invalid coordinates).",
    );
    expect(engine.readDraft()).toEqual([5, 45, 7, 46]);
    expect(drafts).toEqual([]);
  });

  test("leaves nothing started when the seed is refused", () => {
    // The constructor throws, so no engine is handed back to dispose: what it started and
    // subscribed before the seed has to come off with the refusal.
    const draw = new FakeTerraDraw();
    draw.refusal = "Feature has invalid coordinates";

    expect(
      () =>
        new TerraDrawBoundaryEngine(
          {} as MapLibreMap,
          { color: BOUNDARY_COLOR, featureId: FEATURE_ID, seedBbox: [5, 45, 7, 46] },
          () => {},
          () => draw as unknown as TerraDraw,
        ),
    ).toThrow(MountayaElementsError);
    expect(draw.stopped).toBe(true);
    expect(draw.changeListeners).toEqual([]);
    expect(draw.finishListeners).toEqual([]);
  });

  test("believes it holds no box after a first write the library refused", () => {
    const { draw, engine } = harness();
    draw.refusal = "Feature has invalid coordinates";

    expect(() => engine.applyDraft([5, 45, 7, 46])).toThrow(MountayaElementsError);

    // Still the empty surface: the draw mode is armed and the next write is a first one again.
    expect(draw.mode).toBe(BOUNDARY_DRAW_MODE_NAME);
    draw.refusal = null;
    engine.applyDraft([5, 45, 7, 46]);
    expect(engine.readDraft()).toEqual([5, 45, 7, 46]);
  });
});

test("reads the extent of a ring longer than a call's argument list without throwing", () => {
  // A spread of that many longitudes into Math.min overflows the call stack with a RangeError,
  // so the extent is folded rather than spread.
  const { draw, engine } = harness({ seedBbox: [5, 45, 7, 46] });
  const length = 300_000;
  const longRing: Position[] = Array.from({ length }, (_, index) => [
    5 + (2 * index) / length,
    45 + index / length,
  ]);

  draw.emitInteractiveChange(longRing);

  expect(engine.readDraft()).toEqual([
    5,
    45,
    5 + (2 * (length - 1)) / length,
    45 + (length - 1) / length,
  ]);
});

test("a corner dragged across the opposite edge keeps resizing the box from the same anchor", () => {
  // TerraDraw drags one coordinate of the ring, by its index, for the whole gesture. A repair
  // that wrote the corners back in west-to-east order would move another corner under that
  // index once the drag crossed the opposite edge, and every later frame would resize from the
  // wrong anchor: the box would shrink to a sliver between two pointer positions.
  const { draw, engine } = harness({ seedBbox: [5, 45, 7, 46] });
  const dragTo = (pointer: Position): void => {
    const held = ring(draw.geometryOf(FEATURE_ID));
    held[1] = pointer;
    draw.emitInteractiveChange(held);
  };

  // The south-east corner, dragged west past the box's west edge at longitude 5.
  dragTo([6, 45]);
  expect(engine.readDraft()).toEqual([5, 45, 6, 46]);
  dragTo([4.9, 45]);
  expect(engine.readDraft()).toEqual([4.9, 45, 5, 46]);
  dragTo([4.8, 44.9]);
  expect(engine.readDraft()).toEqual([4.8, 44.9, 5, 46]);

  // And north past the anchor's latitude, the other axis.
  dragTo([4.8, 46.5]);
  expect(engine.readDraft()).toEqual([4.8, 46, 5, 46.5]);
  dragTo([4.7, 46.6]);
  expect(engine.readDraft()).toEqual([4.7, 46, 5, 46.6]);
});

describe("a sink of the boundary engine's host that throws", () => {
  const fault = new Error("the host's sink failed");

  /** Runs `act` with the runtime's microtasks held, and answers what each one threw. */
  const surfacedBy = (act: () => void): unknown[] => {
    const tasks: Array<() => void> = [];
    const runtime = globalThis.queueMicrotask;
    globalThis.queueMicrotask = (task) => {
      tasks.push(task);
    };
    try {
      act();
    } finally {
      globalThis.queueMicrotask = runtime;
    }

    return tasks.map((task) => {
      try {
        task();
      } catch (thrown) {
        return thrown;
      }

      return undefined;
    });
  };

  test("a draft sink that throws leaves the drawn box open for manipulation, and its fault leaves through no gesture", () => {
    const { draw, drafts, engine } = harness();
    vi.spyOn(drafts, "push").mockImplementation(() => {
      throw fault;
    });

    const surfaced = surfacedBy(() => {
      expect(() => draw.emitDrawFinish([5, 45, 7, 46])).not.toThrow();
    });

    expect(engine.readDraft()).toEqual([5, 45, 7, 46]);
    expect(draw.mode).toBe("select");
    expect(surfaced).toEqual([fault]);
  });
});

describe("an edit colour that is not #rrggbb or #rgb", () => {
  test.each(["red", "#1c7ed6ff", ""])(
    "%j is refused by name as the edit opens, and as its style is set",
    (color) => {
      const refusal = `TerraDrawBoundaryEngine: color is ${JSON.stringify(color)}; pass a colour as #rrggbb or #rgb`;
      expect(() => harness({ color })).toThrow(refusal);

      const { engine } = harness();
      expect(() => engine.setDraftStyle({ color })).toThrow(refusal);
    },
  );

  test("a three-digit #rgb is drawn as its six-digit form", () => {
    const { draw, engine } = harness({ color: "#f00" });
    const before = draw.modeOptions.length;

    engine.setDraftStyle({ color: "#0a0" });

    const pushed = JSON.stringify(draw.modeOptions.slice(before));
    expect(pushed).toContain("#00aa00");
    expect(pushed).not.toContain('"#0a0"');
  });
});
