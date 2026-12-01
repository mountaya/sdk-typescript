// @vitest-environment happy-dom

import type { Position } from "geojson";
import type { Map as MapLibreMap } from "maplibre-gl";
import { beforeEach, describe, expect, test, vi } from "vite-plus/test";

import { MapEventEngine } from "../../compose/engines/events.js";
import { CursorEngine, EDIT_CROSS_CURSOR } from "../../editing/engines/cursor.js";
import { MountayaElementsError } from "../../errors/rules/errors.js";
import type {
  SegmentDraft,
  SegmentEditOptions,
  SegmentRoute,
  SegmentRouteFn,
  SegmentRouteOptions,
  SegmentRouteResult,
  SegmentViaPromptEvent,
} from "../rules/contract.js";
import { SEGMENT_ROUTE_REFUSED } from "../rules/contract.js";

/**
 * The directions engine wraps @maplibre/maplibre-gl-directions, a renderer-coupled SDK, so the SDK
 * is mocked at the module boundary: FakeDirections records the waypoints set, exposes the
 * overridden fetch slot so a test can drive the request the SDK would make and prove the injected
 * routeFn is reached, and captures the typed event listeners so a test can fire a waypoint add/move
 * the way the SDK would. The begin→route→render path is exercised end to end against the injected
 * router rather than mocked away. The real WebGL mount + draggable-waypoint rendering is covered by
 * the studio-edit Playwright spec.
 */

type DirectionsEventListener = (event?: unknown) => void;

/** PluginMap is what the SDK double reaches for on the map it is handed. */
interface PluginMap {
  addLayer(layer: { readonly id: string }): unknown;
  addSource(id: string): unknown;
  removeLayer(id: string): unknown;
  removeSource(id: string): unknown;
}

/** DIRECTIONS_SOURCE is the source the SDK draws into, its `sourceName` when none is given. */
const DIRECTIONS_SOURCE = "maplibre-gl-directions";
type FetchRequest = { method: "get" | "post"; payload: URLSearchParams; url: string };

/**
 * FakeDirections stands in for MapLibreGlDirections: it holds the waypoints,
 * records destroy/clear, captures the event listeners + the overridden fetch, and
 * lets a test invoke that fetch with a coordinate URL so the routeFn-backed
 * override runs exactly as the SDK would call it on a route fetch.
 */
class FakeDirections {
  static instances: FakeDirections[] = [];

  interactive = false;
  destroyed = false;
  waypoints: [number, number][] = [];
  fetch: (request: FetchRequest) => Promise<unknown> = async () => ({
    code: "Ok",
    routes: [],
    waypoints: [],
  });
  readonly listeners = new Map<string, DirectionsEventListener[]>();
  readonly setWaypointsCalls: [number, number][][] = [];
  // The configuration the SDK was constructed with; captured so a test can
  // assert wiring details (the dragThreshold that controls when a routeline
  // click registers as an insert) without reaching into the SDK's internals.
  readonly configuration: Record<string, unknown>;

  // The map the SDK was handed, which its `destroy()` removes its layers and its source through.
  private readonly map: PluginMap;

  constructor(map: PluginMap, configuration: Record<string, unknown> = {}) {
    FakeDirections.instances.push(this);
    this.map = map;
    this.configuration = configuration;
    // The library adds its source and its configured layers as it is built.
    map.addSource(DIRECTIONS_SOURCE);
    for (const layer of this.configuredLayers()) {
      map.addLayer(layer);
    }
  }

  /** configuredLayers reads the layers the SDK was configured with, each by its id. */
  private configuredLayers(): Array<{ readonly id: string }> {
    const layers = this.configuration.layers;

    return (Array.isArray(layers) ? layers : []).flatMap((layer: unknown) =>
      typeof layer === "object" && layer !== null && "id" in layer
        ? [{ id: String(layer.id) }]
        : [],
    );
  }

  on(type: string, listener: DirectionsEventListener): this {
    const existing = this.listeners.get(type) ?? [];
    existing.push(listener);
    this.listeners.set(type, existing);

    return this;
  }

  async setWaypoints(waypoints: [number, number][]): Promise<void> {
    this.waypoints = waypoints;
    this.setWaypointsCalls.push(waypoints);
    // The SDK fires setwaypoints after a programmatic set; mirror it so the engine
    // emits the resulting draft.
    for (const listener of this.listeners.get("setwaypoints") ?? []) {
      listener();
    }
  }

  clear(): void {
    // The library's own `clear()` is `this.setWaypoints([]), this.routelines = []`: it
    // goes THROUGH setWaypoints, so it fires `setwaypoints` at every listener. That is
    // not a detail: the engine's own listener turns that event into `emitFromSdk(true)`,
    // which replaces its via cache with the SDK's now-empty list. A fake that emptied the
    // array quietly could not express it.
    void this.setWaypoints([]);
  }

  destroy(): void {
    // The library's own `destroy()` aborts the in-flight request, calls `clear()`, and
    // then removes each configured layer and its source through the map it was handed,
    // unguarded, in that order. Both halves are modelled: the clear for what it does to the
    // engine's vias, the removals for what a map that holds no style does to them.
    this.destroyed = true;
    this.clear();
    for (const layer of this.configuredLayers()) {
      this.map.removeLayer(layer.id);
    }
    this.map.removeSource(DIRECTIONS_SOURCE);
  }

  /** addWaypointInteractive simulates a user click adding a waypoint, firing the addwaypoint event the engine reads. */
  addWaypointInteractive(waypoint: [number, number]): void {
    this.waypoints = [...this.waypoints, waypoint];
    for (const listener of this.listeners.get("addwaypoint") ?? []) {
      listener();
    }
  }

  /**
   * insertWaypointInteractive simulates the SDK's click-route-insert flow:
   * a click on the routed line between two existing vias splices a new via
   * at the leg-index position, then fires the addwaypoint event so the
   * engine reads the spliced waypoints and emits the resulting draft. The
   * SDK takes the same path through `_addWaypoint(coord, departSnappointIndex
   * + 1)` after a drag-up on the routeline.
   */
  insertWaypointInteractive(index: number, waypoint: [number, number]): void {
    const next = [...this.waypoints];
    next.splice(index, 0, waypoint);
    this.waypoints = next;
    for (const listener of this.listeners.get("addwaypoint") ?? []) {
      listener();
    }
  }

  /** moveWaypointInteractive simulates a user dragging an existing waypoint, firing the movewaypoint event the engine reads. */
  moveWaypointInteractive(index: number, to: [number, number]): void {
    const next = [...this.waypoints];
    next[index] = to;
    this.waypoints = next;
    for (const listener of this.listeners.get("movewaypoint") ?? []) {
      listener();
    }
  }

  /**
   * clickWaypointInteractive simulates a user clicking an existing waypoint, the
   * gesture the SDK treats as a remove. It mirrors the SDK's own `_removeWaypoint`
   * order: fire the CANCELABLE `beforeremovewaypoint` first and splice only when no
   * listener prevented the default, then fire the non-cancelable `removewaypoint`.
   * Returns whether the removal actually happened, so a test can assert the engine
   * refused it.
   */
  clickWaypointInteractive(index: number): boolean {
    let prevented = false;
    const event = { data: { index }, preventDefault: () => (prevented = true) };
    for (const listener of this.listeners.get("beforeremovewaypoint") ?? []) {
      listener(event);
    }

    if (prevented) {
      return false;
    }

    this.waypoints = this.waypoints.filter((_, i) => i !== index);
    for (const listener of this.listeners.get("removewaypoint") ?? []) {
      listener();
    }

    return true;
  }
}

// layersFactory returns the SDK's default layer set; the engine recolors it by id.
// A minimal stand-in with the ids the recolor + setDraftStyle touch is enough for
// the engine's color logic to run without a real renderer.
const fakeLayersFactory = () => [
  { id: "maplibre-gl-directions-routeline", paint: {}, type: "line" },
  { id: "maplibre-gl-directions-routeline-casing", paint: {}, type: "line" },
  { id: "maplibre-gl-directions-waypoint", paint: {}, type: "circle" },
];

vi.mock("@maplibre/maplibre-gl-directions", () => ({
  default: FakeDirections,
  layersFactory: fakeLayersFactory,
}));

// Imported after the mock is registered so the engine resolves the fake SDK.
const { DirectionsSegmentEngine } = await import("./directions.js");

const SEGMENT_COLOR = "#1c7ed6";

const seededVias: Position[] = [
  [0, 0],
  [10, 0],
  [10, 10],
];

/**
 * denseVias builds `count` distinct collinear vias so a test can seed the engine
 * right at the router's via cap (DIRECTIONS_VIA_MAX = 45) and then drive one more
 * interactive insert to exercise the over-cap refuse path.
 */
const denseVias = (count: number): Position[] =>
  Array.from({ length: count }, (_, i) => [i * 0.001, 0] as [number, number]);

/**
 * FakeMap exercises the paint-property writes setDraftStyle touches and
 * the getLayer presence check it guards on, plus the canvas cursor the engine
 * re-asserts against the SDK's global move handler. The directions engine's
 * other map use is the SDK's, which the fake SDK owns.
 *
 * on/off are dispatchable here (not the no-op a paint-only test needs) so a
 * test can drive the map-level mousemove the engine attaches through the
 * MapEventEngine and observe the cursor re-assert. Listeners are tracked by
 * reference so a detach removes the matching one, and a leak (an attach with no
 * detach) stays observable.
 */
class FakeMap {
  // What the SDK adds as it is built: its configured layers and its source.
  readonly layers = new Set<string>();
  readonly sources = new Set<string>();
  /** Every layer and source removed, in order. */
  readonly removed: string[] = [];
  /**
   * Whether the map holds a style, which MapLibre does not while the renderer's WebGL context is
   * lost: it answers no layer and no source then, and a removal, made through the style it no
   * longer holds, throws.
   */
  styleLost = false;
  readonly paintProps = new Map<string, Record<string, unknown>>();
  readonly canvas = { style: { cursor: "" } };
  // The container whose dataset the cursor engine mirrors the held lock
  // onto (data-cursor-lock); the engine's move re-assert drives lock(), which
  // writes here, so the fake must expose it.
  readonly container = { dataset: {} as Record<string, string> };
  private readonly listeners: Array<{
    event: string;
    handler: (...args: never[]) => void;
    layerId?: string;
  }> = [];

  on(event: string, layerOrHandler: unknown, maybeHandler?: unknown): this {
    const layerScoped = typeof layerOrHandler === "string";
    const handler = (layerScoped ? maybeHandler : layerOrHandler) as (...args: never[]) => void;
    const layerId = layerScoped ? (layerOrHandler as string) : undefined;
    this.listeners.push({ event, handler, layerId });

    return this;
  }

  off(event: string, layerOrHandler: unknown, maybeHandler?: unknown): this {
    const layerScoped = typeof layerOrHandler === "string";
    const handler = (layerScoped ? maybeHandler : layerOrHandler) as (...args: never[]) => void;
    const layerId = layerScoped ? (layerOrHandler as string) : undefined;
    const index = this.listeners.findIndex(
      (l) => l.event === event && l.handler === handler && l.layerId === layerId,
    );
    if (index !== -1) {
      this.listeners.splice(index, 1);
    }

    return this;
  }

  /**
   * emitMapEvent fires every still-registered map-level (unscoped) listener for the event, with
   * the pointer at the origin and no button down unless the event says otherwise.
   */
  emitMapEvent(event: string): void {
    const payload = { originalEvent: { buttons: 0 }, point: { x: 0, y: 0 } };
    for (const listener of [...this.listeners]) {
      if (listener.event === event && listener.layerId === undefined) {
        (listener.handler as (event: unknown) => void)(payload);
      }
    }
  }

  /** The layers the hit-test answers a feature on, and the hit-tests asked. */
  readonly under = new Set<string>();
  readonly queries: string[][] = [];

  queryRenderedFeatures(_point: unknown, options: { layers: string[] }): unknown[] {
    this.queries.push(options.layers);

    return options.layers
      .filter((id) => this.under.has(id))
      .map((id) => ({ layer: { id }, properties: {} }));
  }

  /** The layer-scoped listeners the map holds. */
  layerScopedListenerCount(): number {
    return this.listeners.filter((listener) => listener.layerId !== undefined).length;
  }

  /**
   * listenerCount reports the live number of listeners currently registered on
   * the map (attached minus detached), so a leak test can prove an edit cycle
   * leaves zero net listeners rather than measuring an absolute baseline.
   */
  listenerCount(): number {
    return this.listeners.length;
  }

  getCanvas(): { style: { cursor: string } } {
    return this.canvas;
  }

  getContainer(): { dataset: Record<string, string> } {
    return this.container;
  }

  addLayer(layer: { readonly id: string }): this {
    this.layers.add(layer.id);

    return this;
  }

  addSource(id: string): this {
    this.sources.add(id);

    return this;
  }

  getLayer(id: string): unknown {
    return !this.styleLost && this.layers.has(id) ? { id } : undefined;
  }

  getSource(id: string): unknown {
    return !this.styleLost && this.sources.has(id) ? { id, setData: () => {} } : undefined;
  }

  removeLayer(id: string): this {
    if (this.styleLost) {
      throw new TypeError("Cannot read properties of null (reading 'removeLayer')");
    }

    // MapLibre reports a layer it does not hold as an error event and goes on.
    if (this.layers.delete(id)) {
      this.removed.push(id);
    }

    return this;
  }

  removeSource(id: string): this {
    if (this.styleLost) {
      throw new TypeError("Cannot read properties of null (reading 'removeSource')");
    }

    if (!this.sources.delete(id)) {
      throw new Error(`There is no source with this ID=${id}`);
    }

    this.removed.push(id);

    return this;
  }

  setPaintProperty(layerId: string, name: string, value: unknown): void {
    const props = this.paintProps.get(layerId) ?? {};
    props[name] = value;
    this.paintProps.set(layerId, props);
  }
}

const buildRoute = (vias: Position[]): SegmentRoute => ({
  distance: 1234,
  duration: 567,
  geometry: { coordinates: vias.map((via) => [via[0] ?? 0, via[1] ?? 0]), type: "LineString" },
});

/**
 * harness builds a DirectionsSegmentEngine over a fresh FakeDirections + FakeMap,
 * wiring a recording routeFn + draft sink. The routeFn records its calls and
 * returns a route so a test can prove the override reaches it and shapes the
 * response.
 */
const harness = (options: Partial<SegmentEditOptions> = {}) => {
  FakeDirections.instances = [];
  const fakeMap = new FakeMap();
  const map = fakeMap as unknown as MapLibreMap;
  const events = new MapEventEngine(map);
  const cursor = new CursorEngine(map, events);

  const routeCalls: { slug: string; vias: Position[] }[] = [];
  const routeFn = vi.fn(async (slug: string, vias: Position[]) => {
    routeCalls.push({ slug, vias });

    return buildRoute(vias);
  });

  const drafts: SegmentDraft[] = [];
  const viaPrompts: SegmentViaPromptEvent[] = [];
  const engine = new DirectionsSegmentEngine(
    map,
    events,
    cursor,
    {
      activitySlug: "hiking-and-trail",
      color: SEGMENT_COLOR,
      featureId: "seg-1",
      mode: "directions",
      routeFn,
      seedVias: seededVias,
      ...options,
    },
    (draft) => drafts.push(draft),
    (prompt) => viaPrompts.push(prompt),
  );

  const sdk = FakeDirections.instances.at(-1);
  if (!sdk) {
    throw new Error("the engine did not construct the directions SDK");
  }

  return { cursor, drafts, engine, fakeMap, routeCalls, routeFn, sdk, viaPrompts };
};

/** The animation frames asked for and not yet run. */
let frames: FrameRequestCallback[] = [];

/** runFrames runs every animation frame asked for so far. */
const runFrames = (): void => {
  const due = frames;
  frames = [];
  for (const callback of due) {
    callback(0);
  }
};

beforeEach(() => {
  FakeDirections.instances = [];
  frames = [];
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback): number => {
    frames.push(callback);

    return frames.length;
  });
  vi.stubGlobal("cancelAnimationFrame", (): void => {
    frames = [];
  });
});

test("over the routed line the cursor is pointer and off it the cross, one hit-test a frame and no layer-scoped listener", () => {
  const { cursor, fakeMap } = harness();
  cursor.lock(EDIT_CROSS_CURSOR);

  fakeMap.under.add("maplibre-gl-directions-routeline");
  fakeMap.emitMapEvent("mousemove");
  fakeMap.emitMapEvent("mousemove");
  runFrames();
  expect(fakeMap.canvas.style.cursor).toBe("pointer");
  expect(fakeMap.queries).toEqual([["maplibre-gl-directions-routeline"]]);

  fakeMap.under.clear();
  fakeMap.emitMapEvent("mousemove");
  runFrames();
  expect(fakeMap.canvas.style.cursor).toBe(EDIT_CROSS_CURSOR);
  expect(fakeMap.layerScopedListenerCount()).toBe(0);
});

test("the constructor builds the SDK and enables interactivity so a click adds a waypoint", () => {
  const { sdk } = harness();

  expect(sdk.interactive).toBe(true);
});

test("the engine constructs the SDK with dragThreshold 0 so a realistic click registers as a routeline insert", () => {
  // The SDK's drag-up handler only fires `_addWaypoint` when the mouseup
  // screen position moved past `dragThreshold` pixels from mousedown.
  // Setting the threshold to 0 lets the natural pixel-jitter of a normal
  // mouse click qualify, so the click-route-insert affordance the "+"
  // cursor cues actually fires for the user. A higher threshold swallows
  // the gesture.
  const { sdk } = harness();

  expect(sdk.configuration.dragThreshold).toBe(0);
});

test("a click-route-insert lands a third via at the leg index and emits an interactive draft", () => {
  // Seed two vias, then drive the SDK's click-route-insert path by
  // splicing a via at index 1 (between the seeded pair) and firing the
  // addwaypoint event the SDK fires after `_addWaypoint`. The engine reads
  // the SDK's current waypoints and emits an interactive draft with the
  // inserted via in the middle slot.
  const { drafts, sdk } = harness({
    seedVias: [
      [0, 0],
      [10, 0],
    ],
  });

  sdk.insertWaypointInteractive(1, [5, 0]);

  expect(sdk.waypoints).toEqual([
    [0, 0],
    [5, 0],
    [10, 0],
  ]);
  const interactive = drafts.filter((draft) => !draft.programmatic).at(-1);
  expect(interactive?.vias).toEqual([
    [0, 0],
    [5, 0],
    [10, 0],
  ]);
});

test("a sparse click-route-insert (two vias to three) still resolves a route so the line stays painted", async () => {
  // The disappearing-line regression is purely a cap-overflow effect, never a
  // sparse-insert effect: a midpoint insert that takes a segment from two vias
  // to three is well inside [DIRECTIONS_VIA_MIN, DIRECTIONS_VIA_MAX], so the
  // routeFn is reached and the response is Ok with a routed line and one leg per
  // gap: the SDK has everything it needs to keep the line painted through the
  // insert.
  const { routeFn, sdk } = harness({
    seedVias: [
      [0, 0],
      [10, 0],
    ],
  });

  // Drive the SDK's click-route-insert: a new via spliced between the seeded
  // pair, then the SDK re-fetches the route for the three vias.
  sdk.insertWaypointInteractive(1, [5, 0]);
  const result = (await sdk.fetch({
    method: "get",
    payload: new URLSearchParams(),
    url: "https://routing.invalid/route/v1/route/0,0;5,0;10,0?geometries=geojson",
  })) as { code: string; routes: { geometry: { coordinates: number[][] }; legs: unknown[] }[] };

  expect(routeFn).toHaveBeenCalledWith(
    "hiking-and-trail",
    [
      [0, 0],
      [5, 0],
      [10, 0],
    ],
    { signal: expect.any(AbortSignal) },
  );
  expect(result.code).toBe("Ok");
  // One route, with one leg per gap (three vias → two legs) so the slicer paints.
  expect(result.routes).toHaveLength(1);
  expect(result.routes[0]?.legs).toHaveLength(2);
  expect(result.routes[0]?.geometry.coordinates).toEqual([
    [0, 0],
    [5, 0],
    [10, 0],
  ]);
});

test("computeRoute populates a minimal leg per via gap so the SDK's leg slicer paints the routed line", async () => {
  // Two vias → one leg; four vias → three legs. The SDK's buildRoutelines walks
  // legs[] to cut the route geometry into per-leg features; an empty legs array
  // short-circuits the slicer and the routed line never paints.
  const { sdk: twoViaSdk } = harness({ seedVias: [] });
  const twoViaResponse = (await twoViaSdk.fetch({
    method: "get",
    payload: new URLSearchParams(),
    url: "https://routing.invalid/route/v1/route/20,20;21,20?geometries=geojson",
  })) as {
    routes: {
      legs: {
        annotation: { congestion: unknown[]; distance: unknown[]; duration: unknown[] };
        distance: number;
        duration: number;
        steps: unknown[];
        summary: string;
      }[];
    }[];
  };

  expect(twoViaResponse.routes[0]?.legs).toHaveLength(1);
  // The minimal leg shape: zeros + empty arrays for the SDK to slice on.
  const firstLeg = twoViaResponse.routes[0]?.legs[0];
  expect(firstLeg?.distance).toBe(0);
  expect(firstLeg?.duration).toBe(0);
  expect(firstLeg?.summary).toBe("");
  expect(firstLeg?.steps).toEqual([]);
  expect(firstLeg?.annotation).toEqual({ congestion: [], distance: [], duration: [] });

  const { sdk: fourViaSdk } = harness({ seedVias: [] });
  const fourViaResponse = (await fourViaSdk.fetch({
    method: "get",
    payload: new URLSearchParams(),
    url: "https://routing.invalid/route/v1/route/30,30;31,30;32,30;33,30?geometries=geojson",
  })) as { routes: { legs: unknown[] }[] };

  expect(fourViaResponse.routes[0]?.legs).toHaveLength(3);
});

test("a below-floor via count returns NoRoute and produces no legs (the routeFn is not called)", async () => {
  const { routeFn, sdk } = harness({ seedVias: [] });

  const result = (await sdk.fetch({
    method: "get",
    payload: new URLSearchParams(),
    url: "https://routing.invalid/route/v1/route/40,40?geometries=geojson",
  })) as { code: string; routes: unknown[] };

  // The DIRECTIONS_VIA_MIN floor short-circuits before the routeFn is reached;
  // the response is NoRoute and carries no routes (hence no legs).
  expect(result.code).toBe("NoRoute");
  expect(result.routes).toEqual([]);
  expect(routeFn).not.toHaveBeenCalled();
});

test("an interactive emit after a route resolves carries the route through on the draft", async () => {
  // The directions engine caches the last routeFn response and forwards it on
  // the next SegmentDraft so the live elevation panel can read the freshly-
  // routed metrics + analysis. Drive the override the way the SDK does, then
  // fire an interactive add to inspect the emitted draft.
  const { drafts } = harness({ seedVias: [] });

  // Seed the cached route via the engine's override path.
  const routeFnResponse: SegmentRoute = {
    analysis: {
      slopeInfo: [{ from_index: 0, to_index: 1, value: 5 }],
      surfaceInfo: [{ from_index: 0, to_index: 1, value: "gravel" }],
      trailDifficultyInfo: [{ from_index: 0, to_index: 1, value: "mountain-hiking" }],
      speedInfo: [],
      wayTypeInfo: [{ from_index: 0, to_index: 1, value: "track" }],
    },
    distance: 2200,
    duration: 1100,
    elevation: {
      altitudeMax: 700,
      altitudeMin: 600,
      ascent: 120,
      descent: 20,
      gradientMax: 14,
      gradientMin: -4,
    },
    geometry: {
      coordinates: [
        [50, 50, 600],
        [51, 50, 700],
      ] as unknown as Position[],
      type: "LineString",
    },
  };
  // Reach the engine's routeFn through the cache by reseating its result; the
  // existing harness routeFn returns a minimal SegmentRoute, so a tailored
  // engine is built here to feed the rich response.
  FakeDirections.instances = [];
  const fakeMap = new FakeMap();
  const map = fakeMap as unknown as MapLibreMap;
  const events = new MapEventEngine(map);
  const cursor = new CursorEngine(map, events);
  const richRouteFn = vi.fn(async () => routeFnResponse);
  const richDrafts: SegmentDraft[] = [];
  new DirectionsSegmentEngine(
    map,
    events,
    cursor,
    {
      activitySlug: "hiking-and-trail",
      color: SEGMENT_COLOR,
      featureId: "seg-rich",
      mode: "directions",
      routeFn: richRouteFn,
      seedVias: [],
    },
    (draft) => richDrafts.push(draft),
    () => {},
  );
  const richSdk = FakeDirections.instances.at(-1);
  if (!richSdk) {
    throw new Error("the engine did not construct the directions SDK");
  }

  // Drive the SDK fetch so the engine caches the rich route.
  await richSdk.fetch({
    method: "get",
    payload: new URLSearchParams(),
    url: "https://routing.invalid/route/v1/route/50,50;51,50?geometries=geojson",
  });

  // Now an interactive emit carries the cached route on the draft.
  richSdk.addWaypointInteractive([52, 50]);

  const interactive = richDrafts.filter((draft) => !draft.programmatic).at(-1);
  expect(interactive?.route).not.toBeNull();
  expect(interactive?.route?.elevation?.ascent).toBe(120);
  expect(interactive?.route?.analysis?.surfaceInfo).toEqual([
    { from_index: 0, to_index: 1, value: "gravel" },
  ]);
  // Sanity: the unused harness drafts collector is untouched (the local
  // FakeDirections.instances reset built a separate engine).
  expect(drafts).toEqual([]);
});

test("a resolved route emits a programmatic draft carrying that route to the live elevation panel", async () => {
  // The authoritative "route resolved" emit: when the injected routeFn settles
  // for the current vias, the engine sets it as lastRoute AND emits a draft so
  // the live elevation panel reflects THIS resolution: the SDK's waypoint events
  // never fire after a fetch settles, so without this emit the profile would lag a
  // routing round-trip. The emit is programmatic (the gesture already recorded the
  // geometry) and carries the resolved route verbatim.
  const { drafts, sdk } = harness({ seedVias: [] });

  await sdk.fetch({
    method: "get",
    payload: new URLSearchParams(),
    url: "https://routing.invalid/route/v1/route/70,70;71,70?geometries=geojson",
  });

  const resolved = drafts.filter((draft) => draft.programmatic).at(-1);
  expect(resolved?.route).not.toBeNull();
  // The harness routeFn echoes the parsed vias into the route geometry, so the
  // emitted draft carries the route shaped from exactly those vias.
  expect(resolved?.route?.geometry.coordinates).toEqual([
    [70, 70],
    [71, 70],
  ]);
  expect(resolved?.vias).toEqual([
    [70, 70],
    [71, 70],
  ]);
});

test("a superseded in-flight resolution does not emit or cache its stale route, and answers the SDK as a request it aborted", async () => {
  // The monotonic routeToken guards out-of-order resolutions: a fresher via-set
  // bumps the token before an older fetch resolves, so when the stale fetch lands
  // its token no longer matches and its live-preview side effects (the cache + the
  // emit) are dropped. The SDK draws whatever its fetch is answered and reads no signal once
  // the answer is in, so a route handed back for the replaced request would be drawn over
  // the vias that replaced it: the fetch rejects as the SDK's own does for a request it
  // aborted, and the SDK draws nothing for it.
  FakeDirections.instances = [];
  const fakeMap = new FakeMap();
  const map = fakeMap as unknown as MapLibreMap;
  const events = new MapEventEngine(map);
  const cursor = new CursorEngine(map, events);

  // A deferred routeFn so the test resolves an OLDER fetch AFTER a newer one has
  // bumped the engine's token. Each call returns a route echoing its own vias.
  const pending: Array<{ resolve: (route: SegmentRoute) => void; vias: Position[] }> = [];
  const routeFn = vi.fn(
    (_slug: string, vias: Position[]) =>
      new Promise<SegmentRoute>((resolve) => {
        pending.push({ resolve, vias });
      }),
  );

  const drafts: SegmentDraft[] = [];
  new DirectionsSegmentEngine(
    map,
    events,
    cursor,
    {
      activitySlug: "hiking-and-trail",
      color: SEGMENT_COLOR,
      featureId: "seg-token",
      mode: "directions",
      routeFn,
      seedVias: [],
    },
    (draft) => drafts.push(draft),
    () => {},
  );
  const sdk = FakeDirections.instances.at(-1);
  if (!sdk) {
    throw new Error("the engine did not construct the directions SDK");
  }

  // Fetch A (the stale one) goes in flight under the first token; fetch B (the
  // fresher one) bumps the token. Distinct waypoints, so both reach the routeFn
  // rather than sharing one call.
  const fetchA = sdk.fetch({
    method: "get",
    payload: new URLSearchParams(),
    url: "https://routing.invalid/route/v1/route/80,80;81,80?geometries=geojson",
  });
  const fetchB = sdk.fetch({
    method: "get",
    payload: new URLSearchParams(),
    url: "https://routing.invalid/route/v1/route/80,80;82,80?geometries=geojson",
  });
  expect(routeFn).toHaveBeenCalledTimes(2);

  // Resolve B first (it holds the current token): it caches + emits its route.
  const resolveB = pending[1];
  const resolveA = pending[0];
  if (!resolveB || !resolveA) {
    throw new Error("both fetches must be in flight before resolving");
  }
  resolveB.resolve(buildRoute(resolveB.vias));
  const responseB = (await fetchB) as { code: string };
  expect(responseB.code).toBe("Ok");

  const afterB = drafts.filter((draft) => draft.programmatic).length;

  // Resolve A LATE with a stale route: the token mismatch drops its emit, so no
  // new programmatic draft lands and the last emitted route is still B's.
  resolveA.resolve(buildRoute(resolveA.vias));
  // The SDK is handed no route for A to draw over B's vias.
  await expect(fetchA).rejects.toMatchObject({ name: "AbortError" });

  // The stale resolution emitted nothing: the programmatic draft count held.
  expect(drafts.filter((draft) => draft.programmatic).length).toBe(afterB);
  // The live route still reflects B (vias ending at [82,80]), not stale A ([81,80]).
  expect(drafts.filter((draft) => draft.programmatic).at(-1)?.route?.geometry.coordinates).toEqual([
    [80, 80],
    [82, 80],
  ]);
});

test("the overridden fetch routes through the injected routeFn and shapes a directions response", async () => {
  const { routeFn, sdk } = harness();

  // The SDK builds a URL with the waypoint coordinates; invoke the overridden
  // fetch the way the SDK would on a route fetch.
  const result = (await sdk.fetch({
    method: "get",
    payload: new URLSearchParams(),
    url: "https://routing.invalid/route/v1/route/0,0;10,0;10,10?geometries=geojson",
  })) as { code: string; routes: { geometry: { coordinates: number[][] } }[] };

  // The injected routeFn was reached with the parsed waypoints + the activity slug, and with
  // the signal of the request.
  expect(routeFn).toHaveBeenCalledWith(
    "hiking-and-trail",
    [
      [0, 0],
      [10, 0],
      [10, 10],
    ],
    { signal: expect.any(AbortSignal) },
  );
  // The response is shaped into the SDK's Directions form with the routed line.
  expect(result.code).toBe("Ok");
  expect(result.routes[0]?.geometry.coordinates).toEqual([
    [0, 0],
    [10, 0],
    [10, 10],
  ]);
});

test("a below-floor waypoint count returns a NoRoute response without calling the routeFn", async () => {
  const { routeFn, sdk } = harness();

  const result = (await sdk.fetch({
    method: "get",
    payload: new URLSearchParams(),
    url: "https://routing.invalid/route/v1/route/0,0?geometries=geojson",
  })) as { code: string };

  expect(result.code).toBe("NoRoute");
  expect(routeFn).not.toHaveBeenCalled();
});

test("an identical request still in flight shares one routeFn call", async () => {
  const { routeFn, sdk } = harness();

  const url = "https://routing.invalid/route/v1/route/0,0;10,0?geometries=geojson";
  const request = { method: "get" as const, payload: new URLSearchParams(), url };
  await Promise.all([sdk.fetch(request), sdk.fetch(request)]);

  // Two identical concurrent requests share one routeFn round-trip.
  expect(routeFn).toHaveBeenCalledTimes(1);
});

test("an interactive add emits a non-programmatic draft of the current vias", () => {
  const { drafts, sdk } = harness();

  sdk.addWaypointInteractive([11, 11]);

  const interactive = drafts.filter((draft) => !draft.programmatic);
  expect(interactive.at(-1)?.vias).toEqual([
    [0, 0],
    [10, 0],
    [10, 10],
    [11, 11],
  ]);
});

test("every directions draft is settled, and a route resolution stays programmatic", async () => {
  // The SDK reports a waypoint once per gesture: an add on the click, a move when the drag lets
  // go (it fires no event per frame while `refreshOnMove` is off, as the engine leaves it), a
  // re-seed in one call. So the engine never has a frame to report, and every draft it emits is
  // a whole gesture.
  const { drafts, sdk } = harness();

  sdk.addWaypointInteractive([11, 11]);
  sdk.moveWaypointInteractive(3, [12, 12]);
  await sdk.fetch({
    method: "get",
    payload: new URLSearchParams(),
    url: "https://routing.invalid/route/v1/route/0,0;10,0;10,10;12,12?geometries=geojson",
  });

  expect(drafts.length).toBeGreaterThan(2);
  expect(drafts.every((draft) => draft.phase === "settled")).toBe(true);

  // The route resolution previews and never records: settled, and programmatic.
  const resolved = drafts.at(-1);
  expect(resolved?.route).not.toBeNull();
  expect(resolved).toMatchObject({ phase: "settled", programmatic: true });
});

test("two click-to-add waypoints route through the routeFn and the response carries the routed line back into the SDK", async () => {
  const { routeFn, sdk } = harness({ seedVias: [] });

  // First click: only one waypoint exists, so the SDK does not fetch and the
  // routed line stays empty: the SDK floors the request at two waypoints.
  sdk.addWaypointInteractive([0, 0]);

  // Second click: two waypoints, the SDK builds the URL and the override routes
  // the request through the routeFn: the response shaped here is exactly what
  // the SDK's buildRoutelines reads to paint the line.
  sdk.addWaypointInteractive([10, 0]);
  const response = (await sdk.fetch({
    method: "get",
    payload: new URLSearchParams(),
    url: "https://routing.invalid/route/v1/route/0.1,0.1;10.1,0.1?geometries=geojson",
  })) as {
    code: string;
    routes: { geometry: { coordinates: number[][] } }[];
    waypoints: { location: number[] }[];
  };

  // The injected routeFn was reached with both waypoints, the response is Ok,
  // and the routed line is non-empty: the SDK has the geometry it needs to
  // cut a leg per snappoint and paint the line.
  expect(routeFn).toHaveBeenCalledWith(
    "hiking-and-trail",
    [
      [0.1, 0.1],
      [10.1, 0.1],
    ],
    { signal: expect.any(AbortSignal) },
  );
  expect(response.code).toBe("Ok");
  expect(response.routes[0]?.geometry.coordinates).toEqual([
    [0.1, 0.1],
    [10.1, 0.1],
  ]);

  // The snappoint locations are anchored to the route's first + last coords, so
  // the SDK's coord-match loop (strict 2D equality in geojson mode) finds an
  // anchor for every via and the routed line cuts cleanly into legs.
  expect(response.waypoints[0]?.location).toEqual([0.1, 0.1]);
  expect(response.waypoints[1]?.location).toEqual([10.1, 0.1]);
});

test("a 3D route geometry from the router is forwarded as 2D so the SDK's snappoint coord-match works", async () => {
  // The data API returns elevation-augmented coordinates ([lng, lat, ele]); the
  // SDK compares snappoint locations to route coords as 2D pairs in geojson
  // mode, so the override strips the elevation axis before handing the route
  // back. A 3D coord with the same lng/lat as the snappoint would otherwise
  // miss the strict-equality match and the SDK would draw an empty leg.
  FakeDirections.instances = [];
  const fakeMap = new FakeMap();
  const map = fakeMap as unknown as MapLibreMap;
  const events = new MapEventEngine(map);
  const cursor = new CursorEngine(map, events);

  const elevatedRoute: SegmentRoute = {
    distance: 1234,
    duration: 567,
    geometry: {
      coordinates: [
        [0, 0, 100],
        [5, 5, 150],
        [10, 0, 120],
      ] as unknown as Position[],
      type: "LineString",
    },
  };
  const routeFn = vi.fn(async () => elevatedRoute);

  new DirectionsSegmentEngine(
    map,
    events,
    cursor,
    {
      activitySlug: "hiking-and-trail",
      color: SEGMENT_COLOR,
      featureId: "seg-3d",
      mode: "directions",
      routeFn,
      seedVias: [],
    },
    () => {},
    () => {},
  );
  const sdk = FakeDirections.instances.at(-1);
  if (!sdk) {
    throw new Error("the engine did not construct the directions SDK");
  }

  const result = (await sdk.fetch({
    method: "get",
    payload: new URLSearchParams(),
    url: "https://routing.invalid/route/v1/route/100,0;110,0?geometries=geojson",
  })) as {
    routes: { geometry: { coordinates: number[][] } }[];
    waypoints: { location: number[] }[];
  };

  // Every coord in the forwarded geometry is two-axis (no elevation leaked
  // through), so the SDK's Ve coord-match runs against the same dimension as
  // the snappoint locations.
  for (const coord of result.routes[0]?.geometry.coordinates ?? []) {
    expect(coord).toHaveLength(2);
  }
  expect(result.waypoints[0]?.location).toHaveLength(2);
  expect(result.waypoints[result.waypoints.length - 1]?.location).toHaveLength(2);
});

/** A request for a route through two vias, as the directions plugin asks for one. */
const twoViaRequest = (): FetchRequest => ({
  method: "get",
  payload: new URLSearchParams(),
  url: "https://routing.invalid/route/v1/route/-1,-1;-2,-2?geometries=geojson",
});

test("a routeFn that throws is absorbed into NoRoute so the renderer stays usable", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const fault = new Error("transport failed");
  const { sdk } = harness({
    featureId: "seg-throw",
    routeFn: async () => {
      throw fault;
    },
    seedVias: [],
  });

  const result = (await sdk.fetch(twoViaRequest())) as { code: string };

  // The throw is folded into NoRoute so the SDK clears the line rather than
  // crashing inside the renderer.
  expect(result.code).toBe("NoRoute");
  expect(warn).toHaveBeenCalledTimes(1);
});

test("a routeFn that throws is said in the console once per edit, with its error", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const fault = new Error("transport failed");
  const { sdk } = harness({
    routeFn: async () => {
      throw fault;
    },
    seedVias: [],
  });

  await sdk.fetch(twoViaRequest());
  await sdk.fetch(twoViaRequest());

  // A line that never paints has a reason, and the developer who wired the router reads it
  // where they are looking. Once: a drag asks for a route per frame it settles on.
  expect(warn).toHaveBeenCalledTimes(1);
  expect(warn).toHaveBeenCalledWith(
    expect.stringContaining("[@mountaya/elements] DirectionsSegmentEngine: routeFn threw"),
    fault,
  );
});

test("a production build says nothing of a routeFn that throws", async () => {
  vi.stubEnv("NODE_ENV", "production");
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const { sdk } = harness({
    routeFn: async () => {
      throw new Error("transport failed");
    },
    seedVias: [],
  });

  const result = (await sdk.fetch(twoViaRequest())) as { code: string };

  expect(result.code).toBe("NoRoute");
  expect(warn).not.toHaveBeenCalled();
});

test("applyDraft re-seeds the SDK waypoints flagged programmatic", async () => {
  const { drafts, engine, sdk } = harness();

  const restored: Position[] = [
    [0, 0],
    [5, 5],
  ];
  engine.applyDraft(restored);
  // setWaypoints resolves on a microtask; let the programmatic flag settle.
  await Promise.resolve();

  expect(sdk.setWaypointsCalls.at(-1)).toEqual(restored);
  const programmatic = drafts.filter((draft) => draft.programmatic);
  expect(programmatic.at(-1)?.vias).toEqual(restored);
});

test("applyDraft invalidates the cached route so the programmatic re-seed carries no stale route", async () => {
  const { drafts, engine, sdk } = harness({ seedVias: [] });

  // Resolve a route so the engine caches it (lastRoute): the elevation panel shows it.
  await sdk.fetch({
    method: "get",
    payload: new URLSearchParams(),
    url: "https://routing.invalid/route/v1/route/82,82;83,82?geometries=geojson",
  });
  expect(drafts.filter((draft) => draft.programmatic).at(-1)?.route).not.toBeNull();

  // A programmatic re-seed (an undo/redo restore) must NOT echo that cached route: it belongs
  // to the PREVIOUS vias, so carrying it would overwrite the restored elevation the store just
  // set (the "profile stuck after cmd+z" bug). applyDraft nulls lastRoute first, so the
  // synchronous setwaypoints echo rides route:null; the SDK's own re-route emits the fresh
  // route for the restored vias when it resolves.
  engine.applyDraft([
    [0, 0],
    [5, 5],
  ]);

  const echo = drafts.filter((draft) => draft.programmatic).at(-1);
  expect(echo?.vias).toEqual([
    [0, 0],
    [5, 5],
  ]);
  expect(echo?.route).toBeNull();
});

test("readDraft returns the SDK's current waypoints", () => {
  const { engine, sdk } = harness();

  sdk.addWaypointInteractive([12, 12]);

  expect(engine.readDraft()).toEqual([
    [0, 0],
    [10, 0],
    [10, 10],
    [12, 12],
  ]);
});

test("setDraftStyle recolors the routed line + casing paint live", () => {
  const { engine, fakeMap } = harness();

  engine.setDraftStyle({ color: "#e8590c" });

  expect(fakeMap.paintProps.get("maplibre-gl-directions-routeline")?.["line-color"]).toBe(
    "#e8590c",
  );
  // The casing takes a darkened shade, not the raw color.
  const casing = fakeMap.paintProps.get("maplibre-gl-directions-routeline-casing")?.["line-color"];
  expect(casing).not.toBe("#e8590c");
  expect(typeof casing).toBe("string");
});

test("dispose destroys the SDK instance", () => {
  const { engine, sdk } = harness();

  engine.dispose();

  expect(sdk.destroyed).toBe(true);
});

test("dispose destroys the SDK, which takes each of its layers and its source off the map", () => {
  const { engine, fakeMap, sdk } = harness();

  engine.dispose();

  expect(sdk.destroyed).toBe(true);
  expect(fakeMap.removed).toEqual([
    "maplibre-gl-directions-routeline",
    "maplibre-gl-directions-routeline-casing",
    "maplibre-gl-directions-waypoint",
    DIRECTIONS_SOURCE,
  ]);
});

test("dispose over a map that holds no style destroys the SDK quietly: nothing thrown, nothing surfaced", () => {
  // MapLibre holds no style while the renderer's WebGL context is lost, and a mount torn down
  // then ends its edit on that map. The SDK still lets go of its waypoints and its listeners.
  const surfaced: Array<() => void> = [];
  vi.stubGlobal("queueMicrotask", (task: () => void) => {
    surfaced.push(task);
  });

  try {
    const { engine, fakeMap, sdk } = harness();
    fakeMap.styleLost = true;

    expect(() => engine.dispose()).not.toThrow();

    expect(sdk.destroyed).toBe(true);
    expect(fakeMap.removed).toEqual([]);
    expect(surfaced).toEqual([]);
  } finally {
    vi.unstubAllGlobals();
  }
});

test("dispose after a base-map switch took the SDK's layers and source off destroys it quietly", () => {
  // A style swap removes every layer and source of the style it replaces. MapLibre reports each
  // layer it no longer holds as an error event, and throws for the source.
  const { engine, fakeMap, sdk } = harness();
  fakeMap.layers.clear();
  fakeMap.sources.clear();

  expect(() => engine.dispose()).not.toThrow();

  expect(sdk.destroyed).toBe(true);
  expect(fakeMap.removed).toEqual([]);
});

test("dispose pushes no draft of its own at the sink", () => {
  // The SDK's destroy() clears its waypoints through setWaypoints([]), which fires
  // `setwaypoints`. Heard as a change, that is an empty programmatic draft at every teardown:
  // a subscriber that mirrors the last draft would hold a segment with no via.
  const { drafts, engine } = harness();
  const draftsBeforeDispose = drafts.length;

  engine.dispose();

  expect(drafts).toHaveLength(draftsBeforeDispose);
  expect(drafts.at(-1)?.vias).toEqual(seededVias);
});

test("a map-level move re-pins the locked cross after the SDK clears the canvas cursor over empty map", () => {
  // The SDK's global move handler writes `canvas.style.cursor = ""` on every
  // move off the sensitive layers (the from-scratch "add the next point"
  // state) which would wipe the editing cross the hook locked. The engine's
  // map-level move re-assert re-pins it after the SDK runs.
  const { cursor, fakeMap } = harness();
  cursor.lock(EDIT_CROSS_CURSOR);

  // Simulate the SDK's direct clobber, then the same move reaching our listener.
  fakeMap.canvas.style.cursor = "";
  fakeMap.emitMapEvent("mousemove");

  expect(fakeMap.canvas.style.cursor).toBe(EDIT_CROSS_CURSOR);
});

test("a map-level move re-pins the routeline pointer override when one is held over the routed line", () => {
  // The routeline "+"-insert affordance pushes a "pointer" override on hover; over
  // the routed line the SDK's own move handler then clears the canvas cursor. The
  // single map-level re-assert covers the OVERRIDE tier too (reassert re-pins
  // `override ?? locked`) so the over-the-line "pointer" survives without a
  // per-layer pinned mousemove. This is the evidence the routeline override needs
  // no `pinOnMove` of its own.
  const { cursor, fakeMap } = harness();
  cursor.lock(EDIT_CROSS_CURSOR);
  cursor.pushOverride("pointer");
  expect(fakeMap.canvas.style.cursor).toBe("pointer");

  // The SDK clobbers the cursor on a routed-line move; the same move reaches our
  // map-level listener and re-pins the held override, not the base cross.
  fakeMap.canvas.style.cursor = "";
  fakeMap.emitMapEvent("mousemove");

  expect(fakeMap.canvas.style.cursor).toBe("pointer");
});

test("the map-level move re-assert detaches on dispose so no listener fires against the torn-down engine", () => {
  // The re-assert listener must come off with the engine: after dispose a move
  // must not re-pin a cursor for an edit that has ended.
  const { cursor, engine, fakeMap } = harness();
  cursor.lock(EDIT_CROSS_CURSOR);
  engine.dispose();
  cursor.unlock();

  fakeMap.canvas.style.cursor = "default";
  fakeMap.emitMapEvent("mousemove");

  // Nothing re-pinned the cursor: the move reaches no live listener.
  expect(fakeMap.canvas.style.cursor).toBe("default");
});

test("the detach/replay pair destroys the old instance and re-seeds the vias on a fresh one", () => {
  const { drafts, engine, sdk } = harness();
  drafts.length = 0;

  // Driven as the PAIR the client drives, in its order: the detach runs before setStyle,
  // while the SDK's layers and source are still on the outgoing style: `destroy()` ends
  // in an unguarded removeLayer per layer and one removeSource, so after the swap it is
  // an ErrorEvent per layer and then a throw.
  engine.detachBeforeStyleReload();

  expect(sdk.destroyed).toBe(true);
  // Nothing reached the draft sink. `destroy()` calls `clear()`, which is
  // `setWaypoints([])`, which fires `setwaypoints`, and the engine's listener turns that
  // into `emitFromSdk(true)`. Unguarded it pushes an empty programmatic draft at the host
  // mid-swap, which a history subscriber reads as the user clearing the segment.
  expect(drafts).toEqual([]);

  engine.replayAfterStyleReload();

  // And the vias survived that same echo, which is the half with the visible consequence:
  // `emitFromSdk` replaces the engine's via cache with the SDK's now-empty list, so
  // without the `reverting` guard around the destroy there is nothing left to re-seed and
  // the rebuilt instance comes up blank.
  const rebuilt = FakeDirections.instances.at(-1);
  expect(rebuilt).not.toBe(sdk);
  expect(rebuilt?.setWaypointsCalls.at(-1)).toEqual([
    [0, 0],
    [10, 0],
    [10, 10],
  ]);
});

describe("between the detach before a style reload and the replay after it", () => {
  const restored: Position[] = [
    [0, 0],
    [5, 5],
  ];

  test("readDraft answers the vias the engine holds for the replay, as a list of the caller's own", () => {
    const { engine } = harness();
    engine.detachBeforeStyleReload();

    const read = engine.readDraft();

    // The plugin is destroyed and the line still exists: the replay draws it again.
    expect(read).toEqual(seededVias);
    read?.push([99, 99]);
    expect(engine.readDraft()).toEqual(seededVias);
  });

  test("an applied draft is held, read back, and drawn by the replay as a programmatic draft", () => {
    const { drafts, engine } = harness();
    engine.detachBeforeStyleReload();
    drafts.length = 0;

    engine.applyDraft(restored);

    // Nothing is drawn while the plugin is down, so nothing is reported yet.
    expect(engine.readDraft()).toEqual(restored);
    expect(drafts).toEqual([]);

    engine.replayAfterStyleReload();

    expect(FakeDirections.instances.at(-1)?.setWaypointsCalls.at(-1)).toEqual(restored);
    expect(engine.readDraft()).toEqual(restored);
    expect(drafts.at(-1)).toMatchObject({ programmatic: true, route: null, vias: restored });
  });

  test("a dispose there ends the edit: a read answers no line, and neither a late draft nor a late replay builds anything", () => {
    const { engine } = harness();
    engine.detachBeforeStyleReload();
    const built = FakeDirections.instances.length;

    engine.dispose();

    expect(engine.readDraft()).toBeNull();
    expect(() => engine.applyDraft(restored)).not.toThrow();
    expect(engine.readDraft()).toBeNull();

    // A replay queued behind a style that lands after the edit ended finds nothing to start.
    engine.replayAfterStyleReload();

    expect(FakeDirections.instances).toHaveLength(built);
    expect(engine.readDraft()).toBeNull();
  });

  test("an engine disposed outside the window is as inert", () => {
    const { engine } = harness();
    engine.dispose();
    const built = FakeDirections.instances.length;

    engine.detachBeforeStyleReload();
    engine.replayAfterStyleReload();
    engine.applyDraft(restored);

    expect(FakeDirections.instances).toHaveLength(built);
    expect(engine.readDraft()).toBeNull();
  });
});

test("a replay reached without a detach tears the standing instance down rather than stacking a second", () => {
  const { engine, sdk } = harness();

  // The pair is the host's to drive, so this is defensive rather than ordinary, but a
  // second SDK built over a live one would leave the first instance's layers, source and
  // interaction listeners on the map with nothing holding a reference to remove them.
  engine.replayAfterStyleReload();

  expect(sdk.destroyed).toBe(true);
  expect(FakeDirections.instances.at(-1)).not.toBe(sdk);
});

test("an over-cap interactive insert is refused: the vias revert to the cap and the routed line is kept", async () => {
  // A directions segment seeded right at the router's cap (45 vias: a dense
  // import simplifies to exactly this) cannot accept a 46th via: the routeFn
  // floors an over-cap set to NoRoute, which would clear the WHOLE routed line.
  // The engine instead reverts the SDK to the pre-insert 45 vias and emits
  // nothing, so the line the user was editing stays painted and the insert is
  // simply declined at the cap.
  const seed = denseVias(45);
  const { drafts, engine, sdk } = harness({ seedVias: seed });

  // Resolve a route for the seeded 45 vias so the engine holds a lastRoute the
  // refuse path must preserve, then clear the seed-time bookkeeping.
  await sdk.fetch({
    method: "get",
    payload: new URLSearchParams(),
    url: `https://routing.invalid/route/v1/route/${seed
      .map((via) => `${via[0]},${via[1]}`)
      .join(";")}?geometries=geojson`,
  });
  sdk.addWaypointInteractive([0.0205, 0]);
  // The seed-time + route-time drafts are not the subject; isolate the insert.
  drafts.length = 0;
  sdk.setWaypointsCalls.length = 0;

  // Reset the SDK to the at-cap state the engine mirrors, then drive a 46th
  // insert in the middle of the chain.
  await sdk.setWaypoints(engine.readDraft() as [number, number][]);
  drafts.length = 0;
  sdk.setWaypointsCalls.length = 0;
  const atCap = [...sdk.waypoints];
  expect(atCap).toHaveLength(45);

  sdk.insertWaypointInteractive(20, [0.0205, 0]);

  // The engine reverted the SDK to the pre-insert 45 vias via a programmatic
  // setWaypoints; the count is back at the cap and the chain matches.
  expect(sdk.setWaypointsCalls.at(-1)).toEqual(atCap);
  expect(sdk.waypoints).toHaveLength(45);

  // No draft (interactive OR programmatic) recorded the over-cap 46-via state:
  // the refuse never enters history.
  expect(drafts.every((draft) => draft.vias.length <= 45)).toBe(true);

  // The cached route the engine still holds is non-null, so a subsequent emit
  // keeps the painted line rather than dropping it to NoRoute.
  sdk.moveWaypointInteractive(10, [0.0105, 0]);
  const interactive = drafts.filter((draft) => !draft.programmatic).at(-1);
  expect(interactive?.route).not.toBeNull();
});

test("an interactive insert one below the cap is admitted normally", () => {
  // The refuse fires ONLY past the cap: a segment one via below the cap accepts
  // the insert and emits an interactive draft of the grown chain, so the guard
  // never blocks a legitimate insert.
  const seed = denseVias(44);
  const { drafts, sdk } = harness({ seedVias: seed });

  sdk.setWaypointsCalls.length = 0;
  sdk.insertWaypointInteractive(20, [0.0205, 0]);

  // No revert ran (the insert lands at the cap, not past it) and the interactive
  // draft carries all 45 vias.
  expect(sdk.setWaypointsCalls).toEqual([]);
  expect(sdk.waypoints).toHaveLength(45);
  const interactive = drafts.filter((draft) => !draft.programmatic).at(-1);
  expect(interactive?.vias).toHaveLength(45);
});

test("a pinned-start drag on vertex 0 is reverted to the locked coordinate", () => {
  // The pinned-start guard locks segment N's first via to segment N-1's last
  // via so the backend's continuity contract holds through an edit. A drag on
  // vertex 0 is restored programmatically; the rest of the chain stays free.
  const { drafts, sdk } = harness({ pinnedStart: [0, 0] });

  // Clear the seed-time setwaypoints calls so the revert assertion below reads
  // only the listener-driven revert call.
  sdk.setWaypointsCalls.length = 0;

  sdk.moveWaypointInteractive(0, [1, 1]);

  // The SDK's first waypoint was snapped back to the pinned coordinate via a
  // programmatic setWaypoints; the rest of the chain (indices 1 and 2) is
  // untouched.
  expect(sdk.setWaypointsCalls.at(-1)).toEqual([
    [0, 0],
    [10, 0],
    [10, 10],
  ]);
  expect(sdk.waypoints[0]).toEqual([0, 0]);

  // The revert's own setwaypoints event is suppressed by the reverting flag,
  // so no draft (interactive OR programmatic) records the drifted state.
  expect(drafts.some((draft) => draft.vias[0]?.[0] === 1)).toBe(false);
});

test("clicking an existing via raises the ask-the-user prompt and removes nothing", () => {
  // The SDK's default for a click on a waypoint is to delete it. That reading is
  // only one of two (a user closing a loop clicked it to route through it again)
  // so the engine refuses the default and hands the gesture to the app.
  const { sdk, viaPrompts } = harness();
  sdk.setWaypointsCalls.length = 0;

  const removed = sdk.clickWaypointInteractive(1);

  expect(removed).toBe(false);
  expect(viaPrompts).toEqual([{ index: 1, lngLat: [10, 0] }]);
  // Nothing about the draft moved: no revert, no re-route, no waypoint gone.
  expect(sdk.waypoints).toHaveLength(seededVias.length);
  expect(sdk.setWaypointsCalls).toEqual([]);
});

test("clicking the pinned start raises the prompt too (the refusal lives in the tool)", () => {
  // The engine asks about EVERY handle; whether the pinned head may actually be
  // removed is the resolving tool's call, so the gesture is not swallowed here.
  const { sdk, viaPrompts } = harness({ pinnedStart: [0, 0] });

  const removed = sdk.clickWaypointInteractive(0);

  expect(removed).toBe(false);
  expect(viaPrompts).toEqual([{ index: 0, lngLat: [0, 0] }]);
});

test("suspending the via prompt turns the SDK's click grammar off, and resuming turns it back on", () => {
  // While the app holds the prompt open the SDK must add nothing, so the click that
  // dismisses the popup cannot also append the next point.
  const { engine, sdk } = harness();
  expect(sdk.interactive).toBe(true);

  engine.setViaPromptPending(true);
  expect(sdk.interactive).toBe(false);

  engine.setViaPromptPending(false);
  expect(sdk.interactive).toBe(true);
});

test("a pinned-start move on a non-head vertex is admitted (the head stays intact)", () => {
  // The guard is per-vertex-0; a drag on any other vertex never triggers a
  // revert, so editing the rest of the chain stays freely interactive.
  const { drafts, sdk } = harness({ pinnedStart: [0, 0] });

  sdk.setWaypointsCalls.length = 0;

  sdk.moveWaypointInteractive(1, [11, 1]);

  // No revert call ran (the head is intact); an interactive draft carries the
  // moved tail-vertex through to the subscriber.
  expect(sdk.setWaypointsCalls).toEqual([]);
  const interactive = drafts.filter((draft) => !draft.programmatic).at(-1);
  expect(interactive?.vias).toEqual([
    [0, 0],
    [11, 1],
    [10, 10],
  ]);
});

test("a pinned-end drag on the last vertex is reverted to the locked coordinate", () => {
  // The tail mirror of the head guard: an inserted segment's last via IS the next
  // segment's first, so a drag on it would break the chain the same way a head drag
  // would. The pin is at the seed's own tail so the guard opens satisfied.
  const { drafts, sdk } = harness({ pinnedEnd: [10, 10] });

  sdk.setWaypointsCalls.length = 0;
  sdk.moveWaypointInteractive(2, [11, 11]);

  expect(sdk.setWaypointsCalls.at(-1)).toEqual([
    [0, 0],
    [10, 0],
    [10, 10],
  ]);
  expect(sdk.waypoints.at(-1)).toEqual([10, 10]);
  expect(drafts.some((draft) => draft.vias.at(-1)?.[0] === 11)).toBe(false);
});

test("an interactive add lands IN FRONT of the pinned end, and still reaches history", () => {
  // The SDK appends; left alone the click would sit past the neighbour's start and
  // the drawn line would run through it and carry on. The reorder keeps the pin last
  // so the line always finishes on its neighbour. Unlike the restore cases this
  // one is a real geometry change, so it must emit an interactive draft rather than
  // being swallowed by the revert flag.
  const { drafts, sdk } = harness({ pinnedEnd: [10, 10] });

  sdk.setWaypointsCalls.length = 0;
  sdk.addWaypointInteractive([5, 5]);

  expect(sdk.waypoints).toEqual([
    [0, 0],
    [10, 0],
    [5, 5],
    [10, 10],
  ]);

  const interactive = drafts.filter((draft) => !draft.programmatic).at(-1);
  expect(interactive?.vias).toEqual([
    [0, 0],
    [10, 0],
    [5, 5],
    [10, 10],
  ]);
});

test("without a pinnedEnd the tail is free and a last-vertex drag emits the drifted state", () => {
  // An append or a reshape has no successor to meet, so the tail stays the user's to
  // drag and no reorder touches an added via.
  const { drafts, sdk } = harness();

  sdk.setWaypointsCalls.length = 0;
  sdk.moveWaypointInteractive(2, [11, 11]);

  expect(sdk.setWaypointsCalls).toEqual([]);
  const interactive = drafts.filter((draft) => !draft.programmatic).at(-1);
  expect(interactive?.vias.at(-1)).toEqual([11, 11]);
});

test("a refused over-cap insert reports itself instead of dying silently", () => {
  // The revert leaves nothing observable: no dot appears, the painted line is
  // unchanged, and no draft flows out, so without this callback the click reads as
  // one that simply missed, which is exactly how a segment appears to stop drawing
  // for no reason.
  const onViaCapRefused = vi.fn();
  const { sdk } = harness({ onViaCapRefused, seedVias: denseVias(45) });

  sdk.addWaypointInteractive([99, 99]);

  expect(onViaCapRefused).toHaveBeenCalledTimes(1);
  expect(sdk.waypoints).toHaveLength(45);
});

test("an admitted insert reports no refusal", () => {
  const onViaCapRefused = vi.fn();
  const { sdk } = harness({ onViaCapRefused, seedVias: denseVias(44) });

  sdk.addWaypointInteractive([99, 99]);

  expect(onViaCapRefused).not.toHaveBeenCalled();
  expect(sdk.waypoints).toHaveLength(45);
});

test("without a pinnedStart the guard is off and a head drag emits the drifted state", () => {
  // The first segment in an itinerary has no predecessor to anchor to, so
  // pinnedStart is undefined and any vertex (including vertex 0) is freely
  // movable.
  const { drafts, sdk } = harness();

  sdk.setWaypointsCalls.length = 0;
  sdk.moveWaypointInteractive(0, [1, 1]);

  // No revert ran and the draft carries the user's drag through verbatim.
  expect(sdk.setWaypointsCalls).toEqual([]);
  const interactive = drafts.filter((draft) => !draft.programmatic).at(-1);
  expect(interactive?.vias[0]).toEqual([1, 1]);
});

/**
 * leakHarness builds the directions engine over ONE map/event-engine/cursor
 * triple, capturing the listener floor the cursor engine holds BEFORE the
 * engine is constructed so a test can isolate the engine's net contribution. The
 * SDK's own interaction listeners live on the fake SDK, not the map, so the count
 * tracks exactly the listeners the engine registers through the event engine:
 * the routeline "+" override and the map-level cursor re-assert. `count` reads
 * the live number the fake map currently holds.
 */
const leakHarness = () => {
  FakeDirections.instances = [];
  const fakeMap = new FakeMap();
  const map = fakeMap as unknown as MapLibreMap;
  const events = new MapEventEngine(map);
  const cursor = new CursorEngine(map, events);
  // The cursor engine attached its own re-assert in its constructor; this is
  // the floor the engine's net contribution sits above.
  const baseline = fakeMap.listenerCount();

  const engine = new DirectionsSegmentEngine(
    map,
    events,
    cursor,
    {
      activitySlug: "hiking-and-trail",
      color: SEGMENT_COLOR,
      featureId: "seg-1",
      mode: "directions",
      routeFn: async (_slug: string, vias: Position[]) => buildRoute(vias),
      seedVias: seededVias,
    },
    () => {},
    () => {},
  );

  return { baseline, count: () => fakeMap.listenerCount(), engine };
};

test("the directions engine leaves zero net map listeners across a begin to end edit cycle", () => {
  const { baseline, count, engine } = leakHarness();

  // The engine attached the routeline "+" override and the map-level cursor
  // re-assert, so the map now holds more listeners than the floor.
  expect(count()).toBeGreaterThan(baseline);

  engine.dispose();

  // dispose detached every listener the edit added, so the count returns to the
  // pre-edit floor: a begin to end cycle nets zero leaked map listeners.
  expect(count()).toBe(baseline);
});

test("the directions engine leaves zero net map listeners across repeated style-reload replays", () => {
  const { count, engine } = leakHarness();
  // The count right after construction is the steady state a live edit holds.
  const afterConstruct = count();

  // Each replay destroys the SDK instance and rebuilds it via attach(), which
  // detaches the cursor listeners and re-creates them. A double-attach
  // regression would grow the count on every pass, so several replays in a row
  // must hold the count flat.
  for (let pass = 0; pass < 3; pass++) {
    engine.detachBeforeStyleReload();
    engine.replayAfterStyleReload();
    expect(count()).toBe(afterConstruct);
  }

  engine.dispose();
});

test("a refused route reverts the SDK to the last accepted vias instead of clearing the line", async () => {
  // The refusal is the tool layer saying "the user declined this route", which is
  // NOT the same as the router finding none: the placement is undone and the
  // route the user already had is re-seeded, rather than the line being cleared.
  const accepted: Position[] = [
    [3.11, 43.11],
    [3.33, 43.33],
  ];
  const refuseAfterFirst = vi
    .fn<(slug: string, vias: Position[]) => Promise<SegmentRouteResult>>()
    .mockImplementationOnce(async (_slug, vias) => buildRoute(vias))
    .mockImplementation(async () => SEGMENT_ROUTE_REFUSED);

  const { sdk } = harness({ routeFn: refuseAfterFirst, seedVias: accepted });

  // Resolve the seeded pair first so the engine has an accepted restore point.
  await sdk.fetch({
    method: "get",
    payload: new URLSearchParams(),
    url: "https://routing.invalid/route/v1/route/3.11,43.11;3.33,43.33?geometries=geojson",
  });
  const callsAfterSeed = sdk.setWaypointsCalls.length;

  // Place a third via, whose route the tool layer refuses.
  sdk.insertWaypointInteractive(1, [3.22, 43.22]);
  const result = (await sdk.fetch({
    method: "get",
    payload: new URLSearchParams(),
    url: "https://routing.invalid/route/v1/route/3.11,43.11;3.22,43.22;3.33,43.33?geometries=geojson",
  })) as { code: string };

  expect(result.code).toBe("NoRoute");
  // The revert re-seeds the SDK with the accepted pair, dropping the placement.
  expect(sdk.setWaypointsCalls.length).toBe(callsAfterSeed + 1);
  expect(sdk.setWaypointsCalls.at(-1)).toEqual([
    [3.11, 43.11],
    [3.33, 43.33],
  ]);
});

test("a refusal before any route resolved falls back to the seeded vias", async () => {
  // With no accepted route yet, the restore point is the seed the engine opened
  // with: a saved segment's shape.
  const seed: Position[] = [
    [4.11, 44.11],
    [4.33, 44.33],
  ];
  const alwaysRefuse = vi
    .fn<(slug: string, vias: Position[]) => Promise<SegmentRouteResult>>()
    .mockResolvedValue(SEGMENT_ROUTE_REFUSED);

  const { sdk } = harness({ routeFn: alwaysRefuse, seedVias: seed });
  const callsBefore = sdk.setWaypointsCalls.length;

  sdk.insertWaypointInteractive(1, [4.22, 44.22]);
  await sdk.fetch({
    method: "get",
    payload: new URLSearchParams(),
    url: "https://routing.invalid/route/v1/route/4.11,44.11;4.22,44.22;4.33,44.33?geometries=geojson",
  });

  expect(sdk.setWaypointsCalls.length).toBe(callsBefore + 1);
  expect(sdk.setWaypointsCalls.at(-1)).toEqual(seed);
});

/** routeRequest builds the request the SDK hands its fetch for a waypoint list. */
const routeRequest = (vias: Position[]): FetchRequest => ({
  method: "get",
  payload: new URLSearchParams(),
  url: `https://routing.invalid/route/v1/route/${vias.map((via) => via.join(",")).join(";")}?geometries=geojson`,
});

/** lastRouted reads the route the last programmatic draft carried to the live elevation panel. */
const lastRouted = (drafts: SegmentDraft[]): Position[] | undefined =>
  drafts.filter((draft) => draft.programmatic).at(-1)?.route?.geometry.coordinates;

/**
 * deferredRouting builds an engine whose routing calls wait until the test answers them, each
 * with a route echoing the vias it was asked for, so a test orders the resolutions.
 */
const deferredRouting = () => {
  const pending: Array<{ resolve: (route: SegmentRoute) => void; vias: Position[] }> = [];
  const routeFn = vi.fn(
    (_slug: string, vias: Position[]) =>
      new Promise<SegmentRouteResult>((resolve) => {
        pending.push({ resolve, vias });
      }),
  );
  const built = harness({ routeFn, seedVias: [] });

  return {
    ...built,
    answer: (index: number): void => {
      const call = pending[index];
      call?.resolve(buildRoute(call.vias));
    },
    routeFn,
  };
};

/**
 * twoLegs builds a two-via waypoint list around a latitude, so each test below asks about
 * waypoints no other test has.
 */
const twoLegs = (latitude: number, east: number): Position[] => [
  [5.1, latitude],
  [east, latitude],
];

test("a reopened edit routes for itself rather than reading back what a closed edit resolved", async () => {
  // Handed the closed edit's own resolution, an edit reopened on the same waypoints within
  // seconds would never route: its engine would emit no route, and the reopened edit's elevation
  // panel would stay empty.
  const vias = twoLegs(46.1, 5.2);
  const closed = harness({ seedVias: [] });
  await closed.sdk.fetch(routeRequest(vias));
  closed.engine.dispose();

  const reopened = harness({ seedVias: [] });
  await reopened.sdk.fetch(routeRequest(vias));

  expect(reopened.routeFn).toHaveBeenCalledTimes(1);
  expect(lastRouted(reopened.drafts)).toEqual(vias);
});

test("an undo back to waypoints routed before emits their route again", async () => {
  // The restore clears the route, which belongs to the waypoints it replaces, and the SDK
  // re-routes the restored waypoints. Answered with the promise of the earlier resolution, that
  // re-route would emit nothing, and the profile would stay empty after the undo.
  const before = twoLegs(46.2, 5.2);
  const after = twoLegs(46.2, 5.3);
  const { drafts, engine, sdk } = harness({ seedVias: [] });
  await sdk.fetch(routeRequest(before));
  await sdk.fetch(routeRequest(after));
  expect(lastRouted(drafts)).toEqual(after);

  engine.applyDraft(before);
  await sdk.fetch(routeRequest(before));

  expect(lastRouted(drafts)).toEqual(before);
});

test("a request identical to one in flight shares its routing call, under a token of its own", async () => {
  // A re-seed with the waypoints the plugin already holds asks for them twice. The second ask
  // shares the first's routing call, but it is the newest request, so the route lands under its
  // token and the panel keeps it. Handed the first ask's promise, it would resolve under the
  // first ask's superseded token and be dropped, and the panel would keep no route for a line
  // the map shows. A request for other waypoints in between drops the first call instead: see
  // "a request asked again after another replaced it routes again".
  const vias = twoLegs(46.3, 5.2);
  const { answer, drafts, routeFn, sdk } = deferredRouting();

  const first = sdk.fetch(routeRequest(vias));
  const second = sdk.fetch(routeRequest(vias));
  expect(routeFn).toHaveBeenCalledTimes(1);

  answer(0);
  await Promise.all([first, second]);

  expect(lastRouted(drafts)).toEqual(vias);
  expect(drafts.filter((draft) => draft.route != null)).toHaveLength(1);
});

test("a disposed engine emits nothing when a route it asked for lands", async () => {
  // A late resolution from an edit that has ended would reach whatever edit the sink serves by
  // then.
  const { answer, drafts, engine, sdk } = deferredRouting();

  const request = sdk.fetch(routeRequest(twoLegs(46.4, 5.2)));
  engine.dispose();
  const emitted = drafts.length;
  answer(0);
  // The edit ended, so the request was dropped: the SDK is handed no route to draw.
  await expect(request).rejects.toMatchObject({ name: "AbortError" });

  expect(drafts).toHaveLength(emitted);
});

test("a settled routing call is not shared: the same waypoints asked for again route again", async () => {
  // Only a call still in flight is shared. Once one settles, the next ask runs the routing
  // again, so a route the router would answer differently by then (or a refusal the user would
  // accept by then) is asked about rather than read back.
  const vias = twoLegs(46.5, 5.2);
  const { routeFn, sdk } = harness({ seedVias: [] });

  await sdk.fetch(routeRequest(vias));
  await sdk.fetch(routeRequest(vias));

  expect(routeFn).toHaveBeenCalledTimes(2);
});

test("a directions edit begun with no routeFn is refused by name, before the SDK is built", () => {
  const build = () => harness({ routeFn: undefined });

  expect(build).toThrow(MountayaElementsError);
  expect(build).toThrow("DirectionsSegmentEngine: routeFn is undefined");
  // Nothing was attached: no SDK instance, so no layer, no source and no listener on the map.
  expect(FakeDirections.instances).toEqual([]);
});

test.each([undefined, ""])(
  "a directions edit begun with an activitySlug of %j is refused by name, before the SDK is built",
  (activitySlug) => {
    const build = () => harness({ activitySlug });

    expect(build).toThrow(MountayaElementsError);
    expect(build).toThrow(
      `DirectionsSegmentEngine: activitySlug is ${activitySlug === undefined ? "undefined" : '""'}`,
    );
    expect(FakeDirections.instances).toEqual([]);
  },
);

describe("a pinned end no map can place", () => {
  const unplaceable: [string, number[], string][] = [
    ["a longitude that is no number", [Number.NaN, 45], "NaN"],
    ["an infinite latitude", [6, Number.POSITIVE_INFINITY], "Infinity"],
    ["a latitude past the pole", [6, 95], "95"],
    ["no latitude", [6], "[6]"],
  ];

  test.each(
    (["pinnedStart", "pinnedEnd"] as const).flatMap((member) =>
      unplaceable.map(([what, position, written]) => ({ member, position, what, written })),
    ),
  )(
    "a directions edit begun with a $member of $what is refused by name, before the SDK is built",
    ({ member, position, written }) => {
      const build = () => harness({ [member]: position });

      expect(build).toThrow(MountayaElementsError);
      expect(build).toThrow(`DirectionsSegmentEngine: ${member} is [${position.join(",")}]`);
      expect(build).toThrow(written);
      // Nothing was attached: no SDK instance, so no layer, no source and no listener on the map.
      expect(FakeDirections.instances).toEqual([]);
    },
  );

  test("a directions edit begun with both ends pinned at places a map holds is built", () => {
    const { sdk } = harness({
      pinnedEnd: [190, -90],
      pinnedStart: [-181.5, 90],
      seedVias: [
        [-181.5, 90],
        [190, -90],
      ],
    });

    expect(sdk).toBeDefined();
  });

  test("a seed via no map can place is refused by its index", () => {
    expect(() =>
      harness({
        seedVias: [
          [6, 45],
          [Number.NaN, 45],
        ],
      }),
    ).toThrow("DirectionsSegmentEngine: seedVias[1] is [NaN,45]");
  });

  test("a seed that starts elsewhere than the pinned start opens on the pinned start in its place", () => {
    const { engine, sdk } = harness({
      pinnedStart: [5, 45],
      seedVias: [
        [6, 45],
        [7, 45],
        [8, 45],
      ],
    });

    const pinned = [
      [5, 45],
      [7, 45],
      [8, 45],
    ];
    expect(sdk.setWaypointsCalls).toEqual([pinned]);
    expect(engine.readDraft()).toEqual(pinned);
  });

  test("a seed that ends elsewhere than the pinned end opens on the pinned end in its place", () => {
    const { engine, sdk } = harness({
      pinnedEnd: [9, 45],
      seedVias: [
        [6, 45],
        [7, 45],
        [8, 45],
      ],
    });

    const pinned = [
      [6, 45],
      [7, 45],
      [9, 45],
    ];
    expect(sdk.setWaypointsCalls).toEqual([pinned]);
    expect(engine.readDraft()).toEqual(pinned);
  });

  test("a seed within the backend's tolerance of its pins opens as it was given", () => {
    const seedVias = [
      [6.00000005, 45],
      [7, 45.00000005],
    ];
    const { engine, sdk } = harness({ pinnedEnd: [7, 45], pinnedStart: [6, 45], seedVias });

    expect(sdk.setWaypointsCalls).toEqual([seedVias]);
    expect(engine.readDraft()).toEqual(seedVias);
  });
});

describe("a sink of the directions engine's host that throws", () => {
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

  test("a cap refusal sink that throws leaves the chain at the cap, and its fault leaves through no gesture", () => {
    const { sdk } = harness({
      onViaCapRefused: () => {
        throw fault;
      },
      seedVias: denseVias(45),
    });

    const surfaced = surfacedBy(() => {
      expect(() => sdk.addWaypointInteractive([99, 99])).not.toThrow();
    });

    expect(sdk.waypoints).toHaveLength(45);
    expect(surfaced).toContain(fault);
  });

  test("a via prompt sink that throws removes nothing, and its fault leaves through no gesture", () => {
    const { sdk, viaPrompts } = harness();
    vi.spyOn(viaPrompts, "push").mockImplementation(() => {
      throw fault;
    });

    const surfaced = surfacedBy(() => {
      expect(() => sdk.clickWaypointInteractive(1)).not.toThrow();
    });

    expect(sdk.waypoints).toHaveLength(seededVias.length);
    expect(surfaced).toEqual([fault]);
  });

  test("a draft sink that throws leaves the added via in the chain, and its fault leaves through no gesture", () => {
    const { drafts, engine, sdk } = harness();
    const before = engine.readDraft()?.length ?? 0;
    vi.spyOn(drafts, "push").mockImplementation(() => {
      throw fault;
    });

    const surfaced = surfacedBy(() => {
      expect(() => sdk.addWaypointInteractive([11, 11])).not.toThrow();
    });

    expect(engine.readDraft()).toHaveLength(before + 1);
    expect(surfaced).toContain(fault);
  });
});

/**
 * signalledRouting builds an engine whose router keeps, for each call, the options it was handed
 * and the two functions that settle it, so a case reads the signal of a request and ends the
 * request as its router would.
 */
const signalledRouting = () => {
  const calls: Array<{
    options: SegmentRouteOptions | undefined;
    reject: (fault: unknown) => void;
    resolve: (result: SegmentRouteResult) => void;
    vias: Position[];
  }> = [];
  const routeFn = vi.fn<SegmentRouteFn>(
    (_slug, vias, options) =>
      new Promise<SegmentRouteResult>((resolve, reject) => {
        calls.push({ options, reject, resolve, vias });
      }),
  );
  const built = harness({ routeFn, seedVias: [] });

  return {
    ...built,
    aborted: (): (boolean | undefined)[] => calls.map((call) => call.options?.signal?.aborted),
    calls,
    routeFn,
  };
};

describe("the signal of a routing request", () => {
  test("a router is handed the signal of its request, which a later change of the vias aborts", async () => {
    const viasA = twoLegs(46.6, 5.2);
    const viasB = twoLegs(46.6, 5.3);
    const { aborted, calls, drafts, sdk } = signalledRouting();

    const first = sdk.fetch(routeRequest(viasA));
    expect(aborted()).toEqual([false]);

    const second = sdk.fetch(routeRequest(viasB));
    expect(aborted()).toEqual([true, false]);

    calls[1]?.resolve(buildRoute(viasB));
    await second;
    calls[0]?.resolve(buildRoute(viasA));
    await expect(first).rejects.toMatchObject({ name: "AbortError" });

    expect(lastRouted(drafts)).toEqual(viasB);
  });

  test("the end of the edit aborts the request in flight", async () => {
    const vias = twoLegs(46.7, 5.2);
    const { aborted, calls, drafts, engine, sdk } = signalledRouting();

    const request = sdk.fetch(routeRequest(vias));
    engine.dispose();
    const emitted = drafts.length;

    expect(aborted()).toEqual([true]);

    calls[0]?.resolve(buildRoute(vias));
    await expect(request).rejects.toMatchObject({ name: "AbortError" });

    expect(drafts).toHaveLength(emitted);
  });

  test("a request identical to the one in flight shares its call, and aborts nothing", async () => {
    const vias = twoLegs(46.8, 5.2);
    const { aborted, calls, sdk } = signalledRouting();

    const first = sdk.fetch(routeRequest(vias));
    const second = sdk.fetch(routeRequest(vias));

    expect(aborted()).toEqual([false]);

    calls[0]?.resolve(buildRoute(vias));
    await Promise.all([first, second]);
  });

  test("the detach before a style reload aborts nothing: the replay asks for the same vias and shares the call", async () => {
    const vias = twoLegs(46.9, 5.2);
    const { aborted, calls, drafts, engine, sdk } = signalledRouting();
    engine.applyDraft(vias);

    const before = sdk.fetch(routeRequest(vias));
    engine.detachBeforeStyleReload();
    engine.replayAfterStyleReload();
    const rebuilt = FakeDirections.instances.at(-1);
    const after = rebuilt?.fetch(routeRequest(vias));

    expect(rebuilt).not.toBe(sdk);
    expect(aborted()).toEqual([false]);

    calls[0]?.resolve(buildRoute(vias));
    await Promise.all([before, after]);

    expect(lastRouted(drafts)).toEqual(vias);
  });

  test("a request asked again after another replaced it routes again: its first call was dropped", async () => {
    // A drag out to B and back to A asks for A twice. The first ask was dropped as B was asked
    // for, and its router was told so: the second ask shares nothing with it, and A's route is
    // the one the panel keeps once every call has landed.
    const viasA = twoLegs(47.1, 5.2);
    const viasB = twoLegs(47.1, 5.3);
    const { aborted, calls, drafts, routeFn, sdk } = signalledRouting();

    const first = sdk.fetch(routeRequest(viasA));
    const second = sdk.fetch(routeRequest(viasB));
    const third = sdk.fetch(routeRequest(viasA));

    expect(routeFn).toHaveBeenCalledTimes(3);
    expect(aborted()).toEqual([true, true, false]);

    calls[1]?.resolve(buildRoute(viasB));
    // B was replaced by the second ask for A, and answers the plugin as the first ask does.
    await expect(second).rejects.toMatchObject({ name: "AbortError" });
    calls[0]?.resolve(buildRoute(viasA));
    calls[2]?.resolve(buildRoute(viasA));
    await expect(first).rejects.toMatchObject({ name: "AbortError" });
    await third;

    expect(lastRouted(drafts)).toEqual(viasA);
    expect(drafts.filter((draft) => draft.route != null)).toHaveLength(1);
  });

  test("a request for a via set too short to route drops the call in flight", async () => {
    const vias = twoLegs(47.2, 5.2);
    const { aborted, calls, sdk } = signalledRouting();

    const first = sdk.fetch(routeRequest(vias));
    await sdk.fetch(routeRequest(vias.slice(0, 1)));

    expect(aborted()).toEqual([true]);

    calls[0]?.resolve(buildRoute(vias));
    await expect(first).rejects.toMatchObject({ name: "AbortError" });
  });

  test.each<[string, (call: ReturnType<typeof signalledRouting>["calls"][number]) => void]>([
    ["resolves to a route all the same", (call) => call.resolve(buildRoute(twoLegs(47.3, 5.2)))],
    ["resolves to null", (call) => call.resolve(null)],
    ["resolves to a refusal", (call) => call.resolve(SEGMENT_ROUTE_REFUSED)],
    [
      "rejects with the abort it was told of",
      (call) => call.reject(new DOMException("The request was aborted.", "AbortError")),
    ],
  ])(
    "a dropped request whose router %s answers the plugin as an aborted request of its own: nothing is drawn, said or undone for it",
    async (_label, end) => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const viasA = twoLegs(47.3, 5.2);
      const viasB = twoLegs(47.3, 5.3);
      const { calls, drafts, sdk } = signalledRouting();

      const first = sdk.fetch(routeRequest(viasA));
      const second = sdk.fetch(routeRequest(viasB));
      const seeded = sdk.setWaypointsCalls.length;
      const emitted = drafts.length;

      const dropped = calls[0];
      if (!dropped) {
        throw new Error("the first request reached no router");
      }
      end(dropped);

      // The plugin's own `fetch` rejects for a request it aborted, and the plugin then draws
      // nothing for it. Answered "no route", it would wipe the line the reader still sees.
      await expect(first).rejects.toMatchObject({ name: "AbortError" });
      expect(drafts).toHaveLength(emitted);
      expect(sdk.setWaypointsCalls).toHaveLength(seeded);
      expect(warn).not.toHaveBeenCalled();

      calls[1]?.resolve(buildRoute(viasB));
      await second;

      expect(lastRouted(drafts)).toEqual(viasB);
    },
  );
});

describe("an edit colour that is not #rrggbb or #rgb", () => {
  test.each(["red", "#1c7ed6ff", "#ab", ""])(
    "%j is refused by name as the edit opens, and as its style is set",
    (color) => {
      expect(() => harness({ color })).toThrow(
        `DirectionsSegmentEngine: color is ${JSON.stringify(color)}; pass a colour as #rrggbb or #rgb`,
      );

      const { engine } = harness();
      expect(() => engine.setDraftStyle({ color })).toThrow(
        `DirectionsSegmentEngine: color is ${JSON.stringify(color)}; pass a colour as #rrggbb or #rgb`,
      );
    },
  );

  test("an upper-case #RRGGBB is a colour, and its casing is a darker shade of it", () => {
    const { engine, fakeMap } = harness();

    engine.setDraftStyle({ color: "#FA5252" });

    expect(fakeMap.paintProps.get("maplibre-gl-directions-routeline")?.["line-color"]).toBe(
      "#FA5252",
    );
    expect(fakeMap.paintProps.get("maplibre-gl-directions-routeline-casing")?.["line-color"]).toBe(
      "#c71f1f",
    );
  });

  test("a three-digit #rgb is drawn as its six-digit form, and its casing is a darker shade of it", () => {
    const { engine, fakeMap } = harness();

    engine.setDraftStyle({ color: "#f00" });

    expect(fakeMap.paintProps.get("maplibre-gl-directions-routeline")?.["line-color"]).toBe(
      "#ff0000",
    );
    expect(fakeMap.paintProps.get("maplibre-gl-directions-routeline-casing")?.["line-color"]).toBe(
      "#cc0000",
    );
  });
});
