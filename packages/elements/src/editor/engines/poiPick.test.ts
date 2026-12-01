// @vitest-environment happy-dom

import type { Map as MapLibreMap } from "maplibre-gl";
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";

import { FakePlacement } from "../../../test/placementFake.js";
import { MapEventEngine } from "../../compose/engines/events.js";
import { CursorEngine } from "../../editing/engines/cursor.js";
import { MountayaElementsError } from "../../errors/rules/errors.js";
import type {
  MapPointerMove,
  WaypointEditOptions,
  WaypointEngineDraftChange,
} from "../rules/contract.js";
import { PoiPickWaypointEngine } from "./poiPick.js";

/**
 * The POI-pick engine renders no library overlay of its own: it subscribes to
 * the client's unscoped map-click + pointer-move seams (the MapClickQuery) and
 * drops a shared draft marker. It paints no DOM cursor (POI-pick shows the
 * native "pointer" the hook locks, for a select-an-existing-POI action), so the
 * canvas container stays empty. terra-draw / the directions SDK are not involved,
 * so this suite fakes only the MapClickQuery and a minimal map shaped enough for
 * the draft marker, with no GL context. The real WebGL behaviors (the marker actually
 * painting, clean teardown leaving no leaked layer) are covered by the
 * studio-edit Playwright spec.
 */

/**
 * FakeQuery stands in for the client's MapClickQuery. It captures the click +
 * pointer-move callbacks so a test can fire them, returns POIs from a settable
 * fixture, and tracks the live subscription count (subscribed minus
 * unsubscribed) so a leak test can prove a begin→end cycle nets zero
 * subscriptions: the engine's only external listener surface.
 */
class FakeQuery {
  clickHandler: ((lngLat: [number, number]) => void) | null = null;
  moveHandler: ((move: MapPointerMove) => void) | null = null;
  pois: Array<{ category: string; id: string | null; name: string | null }> = [];
  // The live number of seams the engine currently holds open: incremented on
  // each subscribe, decremented when the returned unsubscribe runs.
  liveSubscriptions = 0;
  // How many times the engine asked for the POIs at a coordinate.
  queries = 0;

  onMapClick(cb: (lngLat: [number, number]) => void): () => void {
    this.clickHandler = cb;
    this.liveSubscriptions += 1;

    return () => {
      this.clickHandler = null;
      this.liveSubscriptions -= 1;
    };
  }

  onPointerMove(cb: (move: MapPointerMove) => void): () => void {
    this.moveHandler = cb;
    this.liveSubscriptions += 1;

    return () => {
      this.moveHandler = null;
      this.liveSubscriptions -= 1;
    };
  }

  queryPoisAt(
    _lngLat: [number, number],
  ): Array<{ category: string; id: string | null; name: string | null }> {
    this.queries += 1;

    return this.pois;
  }

  /** fireClick dispatches a synthetic map click the way the client's seam would. */
  fireClick(lngLat: [number, number]): void {
    this.clickHandler?.(lngLat);
  }

  /** fireMove dispatches a synthetic pointer move carrying both the geographic and pixel positions. */
  fireMove(lngLat: [number, number], point: [number, number]): void {
    this.moveHandler?.({ lngLat, point });
  }
}

/**
 * buildMap returns the minimal map shape the draft marker reaches for: the
 * geojson source/symbol-layer calls the marker upserts and tears down. A canvas
 * container is exposed (the engine mounts no cursor into it, and the marker
 * reads it) alongside no-op source/layer methods, with no GL context.
 */
const buildMap = (): { canvasContainer: HTMLDivElement; map: MapLibreMap } => {
  const canvasContainer = document.createElement("div");
  let hasSource = false;
  const sourceData: { setData?: (data: unknown) => void } = { setData: () => {} };

  const map = {
    addLayer: () => {},
    addSource: () => {
      hasSource = true;
    },
    getCanvasContainer: () => canvasContainer,
    getLayer: () => null,
    getSource: () => (hasSource ? sourceData : undefined),
    removeLayer: () => {},
    removeSource: () => {
      hasSource = false;
    },
    setLayoutProperty: () => {},
  } as unknown as MapLibreMap;

  return { canvasContainer, map };
};

const waypointOptions = (overrides: Partial<WaypointEditOptions> = {}): WaypointEditOptions => ({
  initialColor: "#1c7ed6",
  initialIcon: "map-pin",
  initialLngLat: null,
  mode: "poi-pick",
  waypointId: "wp-new",
  ...overrides,
});

/**
 * harness builds a PoiPickWaypointEngine over a fresh FakeQuery + minimal map,
 * returning the engine, the query (so a test can fire a click/move and read the
 * live subscription count), the canvas container (so a test can prove the engine
 * mounts no cursor glyph into it), and the recorded draft changes.
 */
const harness = (
  options: WaypointEditOptions = waypointOptions(),
): {
  canvasContainer: HTMLDivElement;
  changes: WaypointEngineDraftChange[];
  engine: PoiPickWaypointEngine;
  hovers: boolean[];
  query: FakeQuery;
} => {
  const { canvasContainer, map } = buildMap();
  const query = new FakeQuery();
  const changes: WaypointEngineDraftChange[] = [];
  const hovers: boolean[] = [];
  const engine = new PoiPickWaypointEngine(
    map,
    new FakePlacement(map),
    { ...options, onPoiHoverChange: (isOverPoi: boolean) => hovers.push(isOverPoi) },
    (change: WaypointEngineDraftChange) => changes.push(change),
    query,
  );

  return { canvasContainer, changes, engine, hovers, query };
};

/** The frames the engine has asked for and not been given, by handle. */
let frames: Map<number, FrameRequestCallback>;

/** flushFrames runs every frame asked for so far, as one tick of the display does. */
const flushFrames = (): void => {
  const due = [...frames.values()];
  frames.clear();
  for (const frame of due) {
    frame(0);
  }
};

let studioRoot: HTMLDivElement;

beforeEach(() => {
  // A frame queue a test flushes by hand, so no case waits on the display.
  frames = new Map();
  let handle = 0;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback): number => {
    handle += 1;
    frames.set(handle, callback);

    return handle;
  });
  vi.stubGlobal("cancelAnimationFrame", (cancelled: number): void => {
    frames.delete(cancelled);
  });

  // A studio root as a React binding marks one. The engine names no attribute of it: the
  // element stands here so a case can show it is left untouched.
  studioRoot = document.createElement("div");
  studioRoot.setAttribute("data-studio-root", "");
  document.body.appendChild(studioRoot);
});

afterEach(() => {
  studioRoot.remove();
});

test("a click on a supported POI emits a draft-change carrying the translated category + name", () => {
  const { changes, query } = harness();
  query.pois = [{ category: "restaurant", id: null, name: "Le Refuge" }];

  query.fireClick([6.5, 45.2]);

  expect(changes).toHaveLength(1);
  expect(changes[0]?.lngLat).toEqual([6.5, 45.2]);
  expect(changes[0]?.poiSeed?.category).toBe("RESTAURANT");
  expect(changes[0]?.poiSeed?.name).toBe("Le Refuge");
});

test("a capture carries the tile feature's id", () => {
  const { changes, query } = harness();
  query.pois = [{ category: "restaurant", id: "4211", name: "Le Refuge" }];

  query.fireClick([6.5, 45.2]);

  expect(changes[0]?.poiSeed?.sourceFeatureId).toBe("4211");
});

test("a capture of a feature the tile gives no id carries none", () => {
  const { changes, query } = harness();
  query.pois = [{ category: "restaurant", id: null, name: "Le Refuge" }];

  query.fireClick([6.5, 45.2]);

  expect(changes[0]?.poiSeed?.sourceFeatureId).toBeNull();
});

test("a click off any POI is dropped silently", () => {
  const { changes, query } = harness();
  query.pois = [];

  query.fireClick([6.5, 45.2]);

  expect(changes).toEqual([]);
});

test("a click on an unsupported POI category is dropped", () => {
  const { changes, query } = harness();
  // A category outside the supported vocabulary resolves to null, so the seam
  // never carries an unrecognized category onward.
  query.pois = [{ category: "nightclub", id: null, name: "Somewhere" }];

  query.fireClick([6.5, 45.2]);

  expect(changes).toEqual([]);
});

test("a pointer move onto a supported POI tells the hover seam true", () => {
  const { hovers, query } = harness();
  query.pois = [{ category: "viewpoint", id: null, name: null }];

  query.fireMove([6.5, 45.2], [100, 100]);
  flushFrames();

  expect(hovers).toEqual([true]);
});

test("a pointer move off the POI tells the hover seam false", () => {
  const { hovers, query } = harness();
  query.pois = [{ category: "viewpoint", id: null, name: null }];
  query.fireMove([6.5, 45.2], [100, 100]);
  flushFrames();

  query.pois = [];
  query.fireMove([6.6, 45.2], [140, 100]);
  flushFrames();

  expect(hovers).toEqual([true, false]);
});

test("the hover seam is told of changes only, starting from no POI under the pointer", () => {
  const { hovers, query } = harness();

  // Three frames off any POI, then three over one: one report, for the one change.
  for (let frame = 0; frame < 3; frame += 1) {
    query.fireMove([6.5, 45.2], [100 + frame, 100]);
    flushFrames();
  }
  expect(hovers).toEqual([]);

  query.pois = [{ category: "viewpoint", id: null, name: null }];
  for (let frame = 0; frame < 3; frame += 1) {
    query.fireMove([6.5, 45.2], [100 + frame, 100]);
    flushFrames();
  }
  expect(hovers).toEqual([true]);
});

test("the moves of one frame make one query, at the latest position", () => {
  const { query } = harness();
  const asked: [number, number][] = [];
  query.queryPoisAt = (lngLat) => {
    asked.push(lngLat);

    return [];
  };

  query.fireMove([6.5, 45.2], [100, 100]);
  query.fireMove([6.6, 45.2], [120, 100]);
  query.fireMove([6.7, 45.2], [140, 100]);
  flushFrames();

  expect(asked).toEqual([[6.7, 45.2]]);
});

test("the hover signal reaches no element of the document", () => {
  const { engine, query } = harness();
  query.pois = [{ category: "viewpoint", id: null, name: null }];
  const attributesBefore = studioRoot.getAttributeNames();

  query.fireMove([6.5, 45.2], [100, 100]);
  flushFrames();
  expect(studioRoot.getAttributeNames()).toEqual(attributesBefore);

  engine.dispose();
  expect(studioRoot.getAttributeNames()).toEqual(attributesBefore);
});

test("the click and the hover seam read the same POI of a stack", () => {
  const { changes, hovers, query } = harness();
  // A category outside the vocabulary lies over one inside it. The seam says a click captures,
  // so the click captures: the first POI whose category is supported.
  query.pois = [
    { category: "nightclub", id: null, name: "Somewhere" },
    { category: "viewpoint", id: null, name: "Belvedere" },
  ];

  query.fireMove([6.5, 45.2], [100, 100]);
  flushFrames();
  query.fireClick([6.5, 45.2]);

  expect(hovers).toEqual([true]);
  expect(changes).toHaveLength(1);
  expect(changes[0]?.poiSeed?.category).toBe("VIEWPOINT");
  expect(changes[0]?.poiSeed?.name).toBe("Belvedere");
});

test("dispose over a POI tells the hover seam false and detaches both subscriptions", () => {
  const { engine, hovers, query } = harness();
  query.pois = [{ category: "viewpoint", id: null, name: null }];
  query.fireMove([6.5, 45.2], [100, 100]);
  flushFrames();

  engine.dispose();

  // Both seams are released, so a stray click/move after dispose reaches nothing.
  expect(query.clickHandler).toBeNull();
  expect(query.moveHandler).toBeNull();
  // The edit ended over a POI: the host is told the pointer is over none.
  expect(hovers).toEqual([true, false]);
});

test("dispose tells the hover seam nothing when it was last told false", () => {
  const { engine, hovers } = harness();

  engine.dispose();

  expect(hovers).toEqual([]);
});

test("dispose drops a frame it had asked for, so a late frame queries nothing", () => {
  const { engine, hovers, query } = harness();
  query.pois = [{ category: "viewpoint", id: null, name: null }];
  query.fireMove([6.5, 45.2], [100, 100]);

  engine.dispose();
  flushFrames();

  expect(query.queries).toBe(0);
  expect(hovers).toEqual([]);
});

test("a hover seam that throws does not stop the edit from ending", async () => {
  const { map } = buildMap();
  const query = new FakeQuery();
  const fault = new Error("the host's handler failed");
  const engine = new PoiPickWaypointEngine(
    map,
    new FakePlacement(map),
    {
      ...waypointOptions(),
      onPoiHoverChange: () => {
        throw fault;
      },
    },
    () => {},
    query,
  );
  // The fault is the host's: it is handed to the runtime on a microtask, where this case
  // collects it, and never thrown through the engine.
  const surfaced: unknown[] = [];
  vi.stubGlobal("queueMicrotask", (task: () => void): void => {
    try {
      task();
    } catch (error) {
      surfaced.push(error);
    }
  });
  query.pois = [{ category: "viewpoint", id: null, name: null }];
  query.fireMove([6.5, 45.2], [100, 100]);

  expect(() => flushFrames()).not.toThrow();
  expect(() => engine.dispose()).not.toThrow();

  expect(query.liveSubscriptions).toBe(0);
  expect(surfaced).toEqual([fault, fault]);
});

test("an edit with no hover seam follows no pointer move, so a move asks for no POI", () => {
  const { map } = buildMap();
  const query = new FakeQuery();
  const engine = new PoiPickWaypointEngine(
    map,
    new FakePlacement(map),
    waypointOptions(),
    () => {},
    query,
  );

  // Nobody is told, so nothing is asked: a rendered-feature query per frame is work for no one.
  expect(query.moveHandler).toBeNull();
  expect(frames.size).toBe(0);

  // The click seam is the edit itself and stands either way.
  expect(query.clickHandler).not.toBeNull();

  engine.dispose();
  expect(query.liveSubscriptions).toBe(0);
});

test("replayAfterStyleReload does not re-subscribe the map-level seams", () => {
  // The click + pointer-move subs are map-level: they survive setStyle untouched,
  // so the replay must NOT re-subscribe them: only the marker + cursor are
  // rebuilt. A re-subscribe regression would push the live count past one each.
  const { engine, query } = harness();
  const afterConstruct = query.liveSubscriptions;

  for (let pass = 0; pass < 3; pass++) {
    engine.replayAfterStyleReload();
    expect(query.liveSubscriptions).toBe(afterConstruct);
  }

  engine.dispose();
});

test("the POI-pick engine leaves zero net subscriptions across a begin to end edit cycle", () => {
  const query = new FakeQuery();
  // No subscription is held before the engine is built.
  expect(query.liveSubscriptions).toBe(0);

  const { map } = buildMap();
  const engine = new PoiPickWaypointEngine(
    map,
    new FakePlacement(map),
    waypointOptions(),
    () => {},
    query,
  );
  // The engine opened the click + pointer-move seams.
  expect(query.liveSubscriptions).toBeGreaterThan(0);

  engine.dispose();
  // dispose released both seams, so the cycle nets zero open subscriptions.
  expect(query.liveSubscriptions).toBe(0);
});

test("the POI-pick engine paints no custom cursor glyph into the canvas container", () => {
  // POI-pick shows the native "pointer" cursor (a select-an-existing-POI action),
  // not the custom drop-a-point glyph: the engine mounts no cursor element into
  // the canvas container on construct, and disposing leaves it just as empty.
  const { canvasContainer, engine } = harness();

  expect(canvasContainer.children).toHaveLength(0);

  engine.dispose();

  expect(canvasContainer.children).toHaveLength(0);
});

test("replayAfterStyleReload replays the marker and paints no cursor glyph", () => {
  // A base-map switch re-renders the marker but never a cursor element: the
  // native "pointer" lock the hook holds is not a DOM element parented to the
  // canvas container, so repeated replays stack nothing onto it.
  const { canvasContainer, engine } = harness();

  for (let pass = 0; pass < 3; pass++) {
    engine.replayAfterStyleReload();
    expect(canvasContainer.children).toHaveLength(0);
  }

  engine.dispose();
});

/**
 * reassertHarness builds a PoiPickWaypointEngine wired with a real
 * MapEventEngine + CursorEngine over a map double whose canvas cursor a test
 * can read. The POI-pick edit renders no library scene, so nothing clobbers its
 * lock, but the engine still attaches the shared map-level
 * re-assert for uniform lock-holding behavior, so this harness proves that
 * listener re-pins the held cursor and detaches on dispose. It exposes the canvas,
 * the cursor engine, the live map-level listener registry, and a `fireMapMove` that
 * dispatches the move the way MapLibre would.
 */
const reassertHarness = (): {
  canvas: { style: { cursor: string } };
  cursor: CursorEngine;
  engine: PoiPickWaypointEngine;
  fireMapMove: () => void;
  listeners: Array<{ eventType: string; handler: (...args: never[]) => void }>;
} => {
  const canvasContainer = document.createElement("div");
  const canvas = { style: { cursor: "" } };
  const container = document.createElement("div");
  let hasSource = false;
  const sourceData: { setData?: (data: unknown) => void } = { setData: () => {} };
  const listeners: Array<{ eventType: string; handler: (...args: never[]) => void }> = [];

  const map = {
    addLayer: () => {},
    addSource: () => {
      hasSource = true;
    },
    getCanvas: () => canvas,
    getCanvasContainer: () => canvasContainer,
    getContainer: () => container,
    getLayer: () => null,
    getSource: () => (hasSource ? sourceData : undefined),
    off: (eventType: string, handler: (...args: never[]) => void) => {
      const index = listeners.findIndex((l) => l.eventType === eventType && l.handler === handler);
      if (index >= 0) {
        listeners.splice(index, 1);
      }
    },
    on: (eventType: string, handler: (...args: never[]) => void) => {
      listeners.push({ eventType, handler });
    },
    removeLayer: () => {},
    removeSource: () => {
      hasSource = false;
    },
    setLayoutProperty: () => {},
  } as unknown as MapLibreMap;

  const events = new MapEventEngine(map);
  const cursor = new CursorEngine(map, events);
  const query = new FakeQuery();
  const engine = new PoiPickWaypointEngine(
    map,
    new FakePlacement(map),
    waypointOptions(),
    () => {},
    query,
    events,
    cursor,
  );

  const fireMapMove = (): void => {
    for (const move of listeners.filter((l) => l.eventType === "mousemove")) {
      move.handler();
    }
  };

  return { canvas, cursor, engine, fireMapMove, listeners };
};

test("a map-level move re-pins the held lock after an external write clears the canvas cursor", () => {
  // The test locks an arbitrary value (`"none"`). The POI-pick edit paints no library scene,
  // so nothing clobbers its lock; the shared re-assert is still attached for uniform
  // lock-holding behavior. An external write stands in for a clobber, and the map-level move
  // re-pins the held lock after it.
  const { canvas, cursor, fireMapMove } = reassertHarness();

  cursor.lock("none");
  canvas.style.cursor = "crosshair";
  fireMapMove();

  expect(canvas.style.cursor).toBe("none");
});

test("the map-level re-assert detaches on dispose so a stray move cannot re-pin a lock for an ended edit", () => {
  const { canvas, cursor, engine, listeners } = reassertHarness();

  cursor.lock("none");
  engine.dispose();
  cursor.unlock();

  // Every map-level mousemove listener came off with dispose; none remains to
  // re-pin a cursor for an edit that has ended.
  const remaining = listeners.filter((l) => l.eventType === "mousemove");
  expect(remaining).toEqual([]);
  canvas.style.cursor = "default";
  for (const move of remaining) {
    move.handler();
  }
  expect(canvas.style.cursor).toBe("default");
});

test("the POI-pick engine attaches no cursor re-assert when no event engine or controller is wired", () => {
  // A construction with no event engine and no cursor engine wires no map-level re-assert: the
  // path that drives the click seam alone still works and leaks no listener.
  const { map } = buildMap();
  const query = new FakeQuery();
  const engine = new PoiPickWaypointEngine(
    map,
    new FakePlacement(map),
    waypointOptions(),
    () => {},
    query,
  );

  // Disposing is safe with no re-assert attached.
  engine.dispose();
  expect(query.liveSubscriptions).toBe(0);
});

describe("a sink of the POI pick's host that throws", () => {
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

  test("a change sink that throws leaves the picked POI as the draft, and its fault leaves through no click", () => {
    const { changes, engine, query } = harness();
    query.pois = [{ category: "restaurant", id: null, name: "Le Refuge" }];
    vi.spyOn(changes, "push").mockImplementation(() => {
      throw fault;
    });

    const surfaced = surfacedBy(() => {
      expect(() => query.fireClick([6.5, 45.2])).not.toThrow();
    });

    expect(engine.readDraft()?.lngLat).toEqual([6.5, 45.2]);
    expect(surfaced).toContain(fault);
  });
});

describe("a first position no map can place", () => {
  test.each([
    ["a longitude that is no number", [Number.NaN, 45], "NaN"],
    ["an infinite latitude", [6, Number.POSITIVE_INFINITY], "Infinity"],
    ["a latitude past the pole", [6, -95], "-95"],
    ["no latitude", [6], "[6]"],
  ])(
    "a POI pick begun with an initialLngLat of %s is refused by name, before anything is on the map",
    (_what, position, written) => {
      const { map } = buildMap();
      const addSource = vi.spyOn(map, "addSource");
      const query = new FakeQuery();
      const build = () =>
        new PoiPickWaypointEngine(
          map,
          new FakePlacement(map),
          // The tuple is asserted: a caller with no type-check hands over what it holds.
          waypointOptions({ initialLngLat: position as [number, number] }),
          () => {},
          query,
        );

      expect(build).toThrow(MountayaElementsError);
      expect(build).toThrow(`PoiPickWaypointEngine: initialLngLat is [${position.join(",")}]`);
      expect(build).toThrow(written);
      expect(addSource).not.toHaveBeenCalled();
      expect(query.liveSubscriptions).toBe(0);
    },
  );

  test("a POI pick begun at a place a map holds seeds its marker there", () => {
    const { engine } = harness(waypointOptions({ initialLngLat: [190.5, -90] }));

    expect(engine.readDraft()?.lngLat).toEqual([190.5, -90]);
  });
});
