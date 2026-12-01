import type { Map as MapLibreMap } from "maplibre-gl";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { MapEventEngine } from "../../compose/engines/events.js";
import { DEFAULT_ACCENT } from "../rules/accent.js";
import {
  attachEditHoverCursor,
  CURSOR_LOCK_DATA_ATTRIBUTE,
  CursorEngine,
  EDIT_CROSS_CURSOR,
  EDIT_GRAB_CURSOR,
  EDIT_GRABBING_CURSOR,
  EDIT_MOVE_CURSOR,
  ZONE_CREATE_CURSOR,
} from "./cursor.js";

/**
 * FakeCanvasMap models the slice of a MapLibre map the CursorEngine writes:
 * a canvas whose `style.cursor` the controller pins, a container whose dataset
 * mirrors the lock, and the on/off seam the MapEventEngine attaches the mouseout
 * re-assert through. emit() fires the still-registered listeners so a test can
 * drive a mouseout (or any map event the controller's manager listens on) the way
 * the renderer would, and styleCursor() reads back what the controller pinned.
 */
class FakeCanvasMap {
  // The canvas cursor is backed by a counting accessor so a test can prove the
  // value-changed guard: assigning the same value the canvas already shows must not
  // count as a write, so reassert skips the redundant DOM mutation.
  cursorWrites = 0;
  private cursorValue = "";
  readonly canvas = {
    style: {
      get cursor(): string {
        return (this.owner as FakeCanvasMap).cursorValue;
      },
      set cursor(value: string) {
        const owner = this.owner as FakeCanvasMap;
        owner.cursorValue = value;
        owner.cursorWrites += 1;
      },
      owner: undefined as unknown,
    },
  };
  readonly container = { dataset: {} as Record<string, string> };
  private readonly listeners: Array<{ event: string; handler: () => void }> = [];

  constructor() {
    // Wire the style object back to the map so its cursor accessor can record
    // writes against the owning instance.
    this.canvas.style.owner = this;
  }

  getCanvas(): { style: { cursor: string } } {
    return this.canvas;
  }

  getContainer(): { dataset: Record<string, string> } {
    return this.container;
  }

  on(event: string, handler: () => void): this {
    this.listeners.push({ event, handler });

    return this;
  }

  off(event: string, handler: () => void): this {
    const index = this.listeners.findIndex((l) => l.event === event && l.handler === handler);
    if (index !== -1) {
      this.listeners.splice(index, 1);
    }

    return this;
  }

  /** emit fires every still-registered listener for the event, simulating the renderer dispatching it. */
  emit(event: string): void {
    for (const listener of [...this.listeners]) {
      if (listener.event === event) {
        listener.handler();
      }
    }
  }

  /** styleCursor reads back the cursor the controller pinned on the canvas. */
  styleCursor(): string {
    return this.canvas.style.cursor;
  }
}

const harness = () => {
  const fakeMap = new FakeCanvasMap();
  const map = fakeMap as unknown as MapLibreMap;
  const events = new MapEventEngine(map);
  const cursor = new CursorEngine(map, events);

  return { cursor, fakeMap };
};

beforeEach(() => {
  // Each test builds its own controller; nothing to reset globally.
});

test("a direct external cursor write is undone by reassert while a base lock is held", () => {
  // The directions SDK writes `canvas.style.cursor = ""` directly on its own
  // global move handler, bypassing the controller. reassert re-pins the held
  // lock after that third-party write so the edit cross survives a move over
  // empty map.
  const { cursor, fakeMap } = harness();
  cursor.lock(EDIT_CROSS_CURSOR);
  expect(fakeMap.styleCursor()).toBe(EDIT_CROSS_CURSOR);

  fakeMap.canvas.style.cursor = "";

  cursor.reassert();
  expect(fakeMap.styleCursor()).toBe(EDIT_CROSS_CURSOR);
});

test("reassert re-pins the override, not the base lock, when an override is held", () => {
  // Over a draggable handle the hover override wins; a third-party clear there
  // must re-pin the override rather than the base cross.
  const { cursor, fakeMap } = harness();
  cursor.lock(EDIT_CROSS_CURSOR);
  cursor.pushOverride(EDIT_MOVE_CURSOR);
  expect(fakeMap.styleCursor()).toBe(EDIT_MOVE_CURSOR);

  fakeMap.canvas.style.cursor = "";

  cursor.reassert();
  expect(fakeMap.styleCursor()).toBe(EDIT_MOVE_CURSOR);
});

test("reassert is a no-op when no lock or override is held", () => {
  // With nothing locked the controller must not stamp a stale cursor over a
  // value the renderer's own hover handlers set through apply().
  const { cursor, fakeMap } = harness();
  cursor.apply("pointer");
  expect(fakeMap.styleCursor()).toBe("pointer");

  cursor.reassert();
  expect(fakeMap.styleCursor()).toBe("pointer");
});

test("the mouseout re-assert listener re-pins the lock after the renderer clears the canvas", () => {
  // The renderer clears the canvas cursor on mouseout; the controller's own
  // mouseout listener re-pins the lock so it survives the pointer leaving and
  // re-entering the canvas. This is the same reassert the directions engine
  // calls on a global move.
  const { cursor, fakeMap } = harness();
  cursor.lock(EDIT_CROSS_CURSOR);

  fakeMap.canvas.style.cursor = "";
  fakeMap.emit("mouseout");

  expect(fakeMap.styleCursor()).toBe(EDIT_CROSS_CURSOR);
});

test("reassert skips the canvas write when the held cursor is already shown (the value-changed guard)", () => {
  // With the shared map-level re-assert, every move calls reassert even when no
  // third-party clobber happened; the value-changed guard makes that common case
  // free by skipping the DOM write when the canvas already shows the held cursor.
  const { cursor, fakeMap } = harness();
  cursor.lock(EDIT_CROSS_CURSOR);

  // The lock itself wrote the cross once; capture that floor.
  const afterLock = fakeMap.cursorWrites;

  // A reassert with the cross already shown writes nothing.
  cursor.reassert();
  expect(fakeMap.cursorWrites).toBe(afterLock);
  expect(fakeMap.styleCursor()).toBe(EDIT_CROSS_CURSOR);

  // After a real clobber the next reassert DOES write, restoring the cross.
  fakeMap.canvas.style.cursor = "";
  const afterClobber = fakeMap.cursorWrites;
  cursor.reassert();
  expect(fakeMap.cursorWrites).toBe(afterClobber + 1);
  expect(fakeMap.styleCursor()).toBe(EDIT_CROSS_CURSOR);
});

test("reassert from the controller's own mouseout and a second source stays idempotent", () => {
  // Two sources call reassert: the cursor engine's mouseout listener and the shared
  // map-level move re-assert an engine attaches. Both reduce to re-pinning the same
  // held value, so firing them back to back lands the same cursor and, once it is
  // already shown, neither writes again.
  const { cursor, fakeMap } = harness();
  cursor.lock(EDIT_CROSS_CURSOR);

  fakeMap.canvas.style.cursor = "";
  // First source: the cursor engine's mouseout listener.
  fakeMap.emit("mouseout");
  expect(fakeMap.styleCursor()).toBe(EDIT_CROSS_CURSOR);

  const afterFirst = fakeMap.cursorWrites;
  // Second source: a direct reassert (the engine's map-level move) with the cross
  // already shown writes nothing. The two sources do not fight.
  cursor.reassert();
  expect(fakeMap.cursorWrites).toBe(afterFirst);
  expect(fakeMap.styleCursor()).toBe(EDIT_CROSS_CURSOR);
});

test("a second pushOverride of the cursor already shown writes neither the canvas nor the lock attribute", () => {
  // Every pointer move over a handle asks for the same override again, so a write per ask is a
  // style write and an attribute write that restyles every [data-cursor-lock] selector per move.
  const { cursor, fakeMap } = harness();
  cursor.lock(EDIT_CROSS_CURSOR);
  cursor.pushOverride(EDIT_MOVE_CURSOR);
  const cursorWrites = fakeMap.cursorWrites;
  let lockWrites = 0;
  const dataset = new Proxy(fakeMap.container.dataset, {
    set: (target, key, value) => {
      lockWrites += 1;

      return Reflect.set(target, key, value);
    },
  });
  Object.defineProperty(fakeMap.container, "dataset", { value: dataset });

  cursor.pushOverride(EDIT_MOVE_CURSOR);

  expect(fakeMap.cursorWrites).toBe(cursorWrites);
  expect(lockWrites).toBe(0);
  expect(fakeMap.container.dataset[CURSOR_LOCK_DATA_ATTRIBUTE]).toBe(EDIT_MOVE_CURSOR);
});

/** HoverListener is one listener the map double holds: its event, its handler and its layer. */
interface HoverListener {
  readonly eventType: string;
  readonly handler: (event?: unknown) => void;
  readonly layerId?: string | undefined;
}

/** RenderedFeature is one feature the double's hit-test answers, on the layer that drew it. */
interface RenderedFeature {
  readonly layer: { readonly id: string };
  readonly properties: Record<string, unknown>;
}

const VERTEX_LAYER = "td-edit-point";
const FILL_LAYER = "td-zone-polygon";
const ROUTE_LAYER = "routeline";

/**
 * hoverHarness builds a CursorEngine and a MapEventEngine over a map double whose style holds
 * the layers a test names and whose hit-test answers the features a test puts under the pointer.
 * It counts every hit-test and every layer-scoped listener, and stubs the animation-frame globals
 * so a test decides when a frame runs.
 */
const hoverHarness = (...styleLayers: string[]) => {
  const canvas = { style: { cursor: "" } };
  const container = { dataset: {} as Record<string, string> };
  const listeners: HoverListener[] = [];
  const style = new Set(styleLayers);
  let under: RenderedFeature[] = [];
  const queries: string[][] = [];

  const register = (eventType: string, layerOrHandler: unknown, maybeHandler?: unknown) => {
    const layerId = typeof layerOrHandler === "string" ? layerOrHandler : undefined;
    const handler = (layerId === undefined ? layerOrHandler : maybeHandler) as (
      event?: unknown,
    ) => void;

    return { eventType, handler, layerId };
  };
  const map = {
    getCanvas: () => canvas,
    getContainer: () => container,
    getLayer: (id: string) => (style.has(id) ? { id } : undefined),
    off: (eventType: string, layerOrHandler: unknown, maybeHandler?: unknown) => {
      const gone = register(eventType, layerOrHandler, maybeHandler);
      const index = listeners.findIndex(
        (entry) =>
          entry.eventType === gone.eventType &&
          entry.layerId === gone.layerId &&
          entry.handler === gone.handler,
      );
      if (index >= 0) {
        listeners.splice(index, 1);
      }
    },
    on: (eventType: string, layerOrHandler: unknown, maybeHandler?: unknown) => {
      listeners.push(register(eventType, layerOrHandler, maybeHandler));
    },
    queryRenderedFeatures: (_point: unknown, options: { layers: string[] }) => {
      queries.push(options.layers);
      // The renderer refuses a query that names a layer its style does not hold.
      for (const id of options.layers) {
        if (!style.has(id)) {
          throw new Error(`the style holds no layer ${id}`);
        }
      }

      return under.filter((feature) => options.layers.includes(feature.layer.id));
    },
  } as unknown as MapLibreMap;

  const frames = new Map<number, FrameRequestCallback>();
  let lastFrame = 0;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback): number => {
    lastFrame += 1;
    frames.set(lastFrame, callback);

    return lastFrame;
  });
  vi.stubGlobal("cancelAnimationFrame", (handle: number): void => {
    frames.delete(handle);
  });

  const events = new MapEventEngine(map);
  const cursor = new CursorEngine(map, events);

  /** fire calls every map-level listener of the event with the payload, as MapLibre would. */
  const fire = (eventType: string, payload?: unknown): void => {
    for (const entry of listeners.filter(
      (candidate) => candidate.eventType === eventType && candidate.layerId === undefined,
    )) {
      entry.handler(payload);
    }
  };

  return {
    canvas,
    cursor,
    events,
    fire,
    /** frame runs every animation frame asked for so far. */
    frame: () => {
      const due = [...frames.values()];
      frames.clear();
      for (const callback of due) {
        callback(0);
      }
    },
    listenerCount: () => listeners.length,
    layerScopedListeners: () => listeners.filter((entry) => entry.layerId !== undefined).length,
    map,
    pendingFrames: () => frames.size,
    queries,
    /** put sets the features the next hit-test finds under the pointer. */
    put: (...features: RenderedFeature[]) => {
      under = features;
    },
  };
};

afterEach(() => {
  vi.unstubAllGlobals();
});

/** at is a feature drawn on a layer, with the properties the drawing library gave it. */
const at = (layerId: string, properties: Record<string, unknown> = {}): RenderedFeature => ({
  layer: { id: layerId },
  properties,
});

/** move is the event of a pointer move with the given buttons down. */
const move = (buttons = 0) => ({ originalEvent: { buttons }, point: { x: 5, y: 5 } });

/** The hover layers of a reshapeable, translatable shape: its handles above its interior. */
const shapeLayers = [
  { kind: "handle", layerId: VERTEX_LAYER, midpointProperty: "midPoint" },
  { kind: "interior", layerId: FILL_LAYER },
] as const;

test("ten pointer moves inside one frame cost one hit-test over every hover layer, and no layer-scoped listener", () => {
  const hover = hoverHarness(VERTEX_LAYER, FILL_LAYER);
  const detach = attachEditHoverCursor({
    cursor: hover.cursor,
    events: hover.events,
    layers: shapeLayers,
    map: hover.map,
  });
  hover.put(at(FILL_LAYER));

  for (let index = 0; index < 10; index += 1) {
    hover.fire("mousemove", move());
  }
  expect(hover.queries).toEqual([]);

  hover.frame();

  expect(hover.queries).toEqual([[VERTEX_LAYER, FILL_LAYER]]);
  expect(hover.layerScopedListeners()).toBe(0);
  expect(hover.canvas.style.cursor).toBe(EDIT_GRAB_CURSOR);

  detach();
});

test("over a vertex the cursor is move, over a midpoint pointer, and off every layer the lock beneath", () => {
  const hover = hoverHarness(VERTEX_LAYER, FILL_LAYER);
  hover.cursor.lock(EDIT_CROSS_CURSOR);
  attachEditHoverCursor({
    cursor: hover.cursor,
    events: hover.events,
    layers: shapeLayers,
    map: hover.map,
  });

  hover.put(at(VERTEX_LAYER, { mode: "linestring" }));
  hover.fire("mousemove", move());
  hover.frame();
  expect(hover.canvas.style.cursor).toBe(EDIT_MOVE_CURSOR);

  hover.put(at(VERTEX_LAYER, { midPoint: true }));
  hover.fire("mousemove", move());
  hover.frame();
  expect(hover.canvas.style.cursor).toBe("pointer");

  hover.put();
  hover.fire("mousemove", move());
  hover.frame();
  expect(hover.canvas.style.cursor).toBe(EDIT_CROSS_CURSOR);
});

test("a handle under the pointer wins over the interior beneath it", () => {
  const hover = hoverHarness(VERTEX_LAYER, FILL_LAYER);
  attachEditHoverCursor({
    cursor: hover.cursor,
    events: hover.events,
    layers: shapeLayers,
    map: hover.map,
  });

  // The hit-test answers the interior first: precedence is the order the layers are given in,
  // not the order the renderer lists the features.
  hover.put(at(FILL_LAYER), at(VERTEX_LAYER));
  hover.fire("mousemove", move());
  hover.frame();

  expect(hover.canvas.style.cursor).toBe(EDIT_MOVE_CURSOR);
});

test("the interior shows grab, grabbing from the press, and grab again at a release over the shape", () => {
  const hover = hoverHarness(VERTEX_LAYER, FILL_LAYER);
  attachEditHoverCursor({
    cursor: hover.cursor,
    events: hover.events,
    layers: shapeLayers,
    map: hover.map,
  });
  hover.put(at(FILL_LAYER));

  hover.fire("mousemove", move());
  hover.frame();
  expect(hover.canvas.style.cursor).toBe(EDIT_GRAB_CURSOR);

  // A press is answered at once: the drag it starts shows the closed hand from its first frame.
  hover.fire("mousedown", move(1));
  expect(hover.canvas.style.cursor).toBe(EDIT_GRABBING_CURSOR);

  hover.fire("mouseup", move());
  expect(hover.canvas.style.cursor).toBe(EDIT_GRAB_CURSOR);
});

test("a press on the interior holds grabbing through the moves of its drag, a leave and a return included", () => {
  const hover = hoverHarness(VERTEX_LAYER, FILL_LAYER);
  hover.cursor.lock(EDIT_CROSS_CURSOR);
  attachEditHoverCursor({
    cursor: hover.cursor,
    events: hover.events,
    layers: shapeLayers,
    map: hover.map,
  });
  hover.put(at(FILL_LAYER));
  hover.fire("mousedown", move(1));

  hover.fire("mousemove", move(1));
  hover.frame();
  expect(hover.canvas.style.cursor).toBe(EDIT_GRABBING_CURSOR);

  // The drag outruns the shape the renderer still draws where it was.
  hover.put();
  hover.fire("mousemove", move(1));
  hover.frame();
  expect(hover.canvas.style.cursor).toBe(EDIT_CROSS_CURSOR);

  hover.put(at(FILL_LAYER));
  hover.fire("mousemove", move(1));
  hover.frame();
  expect(hover.canvas.style.cursor).toBe(EDIT_GRABBING_CURSOR);
});

test("a press on a handle is no press of the interior", () => {
  const hover = hoverHarness(VERTEX_LAYER, FILL_LAYER);
  attachEditHoverCursor({
    cursor: hover.cursor,
    events: hover.events,
    layers: shapeLayers,
    map: hover.map,
  });
  hover.put(at(VERTEX_LAYER));
  hover.fire("mousedown", move(1));
  expect(hover.canvas.style.cursor).toBe(EDIT_MOVE_CURSOR);

  // The handle's drag crosses the interior: the reshape keeps its own cursor, not grabbing.
  hover.put(at(FILL_LAYER));
  hover.fire("mousemove", move(1));
  hover.frame();
  expect(hover.canvas.style.cursor).toBe(EDIT_GRAB_CURSOR);
});

test("a release off the shape ends the press, and so does a move that reports no button down", () => {
  const hover = hoverHarness(VERTEX_LAYER, FILL_LAYER);
  attachEditHoverCursor({
    cursor: hover.cursor,
    events: hover.events,
    layers: shapeLayers,
    map: hover.map,
  });
  hover.put(at(FILL_LAYER));
  hover.fire("mousedown", move(1));
  hover.put();
  hover.fire("mouseup", move());
  hover.put(at(FILL_LAYER));
  hover.fire("mousemove", move());
  hover.frame();
  expect(hover.canvas.style.cursor).toBe(EDIT_GRAB_CURSOR);

  // A release off the map reaches no listener of the map's; the next move reports the button up.
  hover.fire("mousedown", move(1));
  expect(hover.canvas.style.cursor).toBe(EDIT_GRABBING_CURSOR);
  hover.fire("mousemove", move(0));
  hover.frame();
  expect(hover.canvas.style.cursor).toBe(EDIT_GRAB_CURSOR);
});

test("a fixed layer shows its own cursor", () => {
  const hover = hoverHarness(ROUTE_LAYER);
  attachEditHoverCursor({
    cursor: hover.cursor,
    events: hover.events,
    layers: [{ cursor: "pointer", kind: "fixed", layerId: ROUTE_LAYER }],
    map: hover.map,
  });
  hover.put(at(ROUTE_LAYER));

  hover.fire("mousemove", move());
  hover.frame();

  expect(hover.canvas.style.cursor).toBe("pointer");
});

test("a layer the style does not hold is left out of the hit-test, and with none held nothing is asked", () => {
  const hover = hoverHarness(FILL_LAYER);
  attachEditHoverCursor({
    cursor: hover.cursor,
    events: hover.events,
    layers: shapeLayers,
    map: hover.map,
  });

  hover.fire("mousemove", move());
  hover.frame();
  expect(hover.queries).toEqual([[FILL_LAYER]]);

  const bare = hoverHarness();
  attachEditHoverCursor({
    cursor: bare.cursor,
    events: bare.events,
    layers: shapeLayers,
    map: bare.map,
  });
  bare.fire("mousemove", move());
  bare.frame();
  expect(bare.queries).toEqual([]);
});

test("leaving the canvas drops the frame still waiting and takes the cursor it showed off", () => {
  const hover = hoverHarness(VERTEX_LAYER, FILL_LAYER);
  hover.cursor.lock(EDIT_CROSS_CURSOR);
  attachEditHoverCursor({
    cursor: hover.cursor,
    events: hover.events,
    layers: shapeLayers,
    map: hover.map,
  });
  hover.put(at(FILL_LAYER));
  hover.fire("mousemove", move());
  hover.frame();
  hover.fire("mousemove", move());

  hover.fire("mouseout");

  expect(hover.pendingFrames()).toBe(0);
  expect(hover.canvas.style.cursor).toBe(EDIT_CROSS_CURSOR);
});

test("detach removes every listener, drops the waiting frame and takes the cursor it showed off", () => {
  const hover = hoverHarness(VERTEX_LAYER, FILL_LAYER);
  hover.cursor.lock(EDIT_CROSS_CURSOR);
  const before = hover.listenerCount();
  const detach = attachEditHoverCursor({
    cursor: hover.cursor,
    events: hover.events,
    layers: shapeLayers,
    map: hover.map,
  });
  hover.put(at(FILL_LAYER));
  hover.fire("mousemove", move());
  hover.frame();
  hover.fire("mousemove", move());

  detach();

  expect(hover.listenerCount()).toBe(before);
  expect(hover.pendingFrames()).toBe(0);
  expect(hover.canvas.style.cursor).toBe(EDIT_CROSS_CURSOR);
});

test("the edit cross and the zone create cursor are drawn in the accent's default and no other blue", () => {
  // A data-URI cursor reads no custom property, so the default is the one colour it can carry,
  // and it is the default every other element of the family draws the accent in.
  const stroke = `stroke="%23${DEFAULT_ACCENT.slice(1)}"`;
  for (const drawn of [EDIT_CROSS_CURSOR, ZONE_CREATE_CURSOR]) {
    expect(drawn).toContain(stroke);
    expect(drawn.match(/stroke="%23[0-9a-f]{6}"/g)?.every((paint) => paint === stroke)).toBe(true);
  }
});
