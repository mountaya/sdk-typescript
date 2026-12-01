import type { LineString, Point, Polygon } from "geojson";
import type { Map as MapLibreMap } from "maplibre-gl";
import { beforeEach, expect, test, vi } from "vite-plus/test";

import { FakePlacement } from "../../../test/placementFake.js";
import type { MapEventEngine } from "../../compose/engines/events.js";
import { LayerRank } from "../../layers/rules/order.js";
import { PeerDraftLayer, peerDraftPulseWave } from "./peerDraft.js";

/** FakeLayer is the slice of a MapLibre layer the peer-draft renderer writes. */
interface FakeLayer {
  filter?: unknown;
  id: string;
  layout?: Record<string, unknown>;
  paint?: Record<string, unknown>;
  source?: string;
  type: string;
}

/** FakeFeature is the slice of a GeoJSON feature the renderer stands the source up with. */
interface FakeFeature {
  geometry?: { coordinates?: unknown; type?: string };
  properties?: Record<string, unknown>;
}

/**
 * FakeSource models a MapLibre GeoJSON source: addSource stores its spec, getSource
 * returns THIS wrapper (with setData) rather than the spec, exactly as MapLibre hands
 * back a GeoJSONSource instance, so the renderer's update-in-place setData path has a
 * setData to call. The ghost data is a FeatureCollection (the geometry plus, for a
 * segment, an endpoint Point feature), so the wrapper carries `features`.
 */
class FakeSource {
  data: { features?: FakeFeature[]; type?: string } | undefined;

  constructor(spec: { data: { features?: FakeFeature[]; type?: string } }) {
    this.data = spec.data;
  }

  setData(data: { features?: FakeFeature[]; type?: string }): void {
    this.data = data;
  }
}

/**
 * FakeMap models the slice of the MapLibre map the PeerDraftLayer touches, with call
 * counters so a test asserts an update reuses the source (setData) rather than re-adding
 * it, and a clear removes exactly the entity's layers + source. `style` is stubbed so a
 * test drives the glyphs check both ways (a style with a glyphs URL vs. one without).
 */
class FakeMap {
  readonly layers = new Map<string, FakeLayer>();
  readonly sources = new Map<string, FakeSource>();
  style: { glyphs?: string } = {};
  addSource = vi.fn((id: string, spec: { data: { features?: FakeFeature[] }; type: string }) => {
    this.sources.set(id, new FakeSource(spec));
  });
  addLayer = vi.fn((layer: FakeLayer) => {
    this.layers.set(layer.id, layer);
  });
  removeLayer = vi.fn((id: string) => {
    this.layers.delete(id);
  });
  removeSource = vi.fn((id: string) => {
    this.sources.delete(id);
  });
  setPaintProperty = vi.fn((layerId: string, name: string, value: unknown) => {
    const layer = this.layers.get(layerId);
    if (layer) {
      layer.paint = { ...layer.paint, [name]: value };
    }
  });

  getStyle(): { glyphs?: string } {
    return this.style;
  }

  getGlyphs(): string | null {
    return this.style.glyphs ?? null;
  }

  getSource(id: string): FakeSource | undefined {
    return this.sources.get(id);
  }

  getLayer(id: string): FakeLayer | undefined {
    return this.layers.get(id);
  }
}

const asMap = (fake: FakeMap): MapLibreMap => fake as unknown as MapLibreMap;

/**
 * FakeEvents runs afterStyleLoad SYNCHRONOUSLY so a test reads the post-write layer
 * state without awaiting a style-load event: the renderer batches every write behind it
 * (matching the OverlayRenderer test's FakeEvents).
 */
class FakeEvents {
  afterStyleLoad(fn: () => void): void {
    fn();
  }
}

const asEvents = (fake: FakeEvents): MapEventEngine => fake as unknown as MapEventEngine;

/**
 * FakeScheduler is the injected rAF pair, so a test steps the pulse loop deterministically
 * with a manual clock: `flush(t)` fires the pending frame at timestamp `t`, and the spies
 * assert the loop was scheduled / cancelled.
 */
class FakeScheduler {
  private pending: ((timeMs: number) => void) | null = null;
  private handle = 0;
  requestFrame = vi.fn((callback: (timeMs: number) => void): number => {
    this.pending = callback;
    this.handle += 1;

    return this.handle;
  });
  cancelFrame = vi.fn((_handle: number): void => {
    this.pending = null;
  });

  flush(timeMs: number): void {
    const callback = this.pending;
    this.pending = null;
    callback?.(timeMs);
  }

  /** Whether a frame is asked for and not yet run or cancelled: the pulse loop is running. */
  get isPulsing(): boolean {
    return this.pending !== null;
  }
}

const line = (): LineString => ({
  coordinates: [
    [6, 45],
    [6.1, 45.1],
  ],
  type: "LineString",
});

const point = (): Point => ({ coordinates: [6, 45], type: "Point" });

const polygon = (): Polygon => ({
  coordinates: [
    [
      [6, 45],
      [6.1, 45],
      [6.1, 45.1],
      [6, 45],
    ],
  ],
  type: "Polygon",
});

// The endpoint Point feature the segment source carries alongside its line.
const endpointCoordinates = (source: FakeSource | undefined): unknown =>
  source?.data?.features?.find((feature) => feature.geometry?.type === "Point")?.geometry
    ?.coordinates;

const geometryFeature = (source: FakeSource | undefined): FakeFeature | undefined =>
  source?.data?.features?.find((feature) => feature.geometry?.type !== "Point");

let map: FakeMap;
let placement: FakePlacement;
let scheduler: FakeScheduler;
let layer: PeerDraftLayer;

beforeEach(() => {
  map = new FakeMap();
  placement = new FakePlacement(map);
  scheduler = new FakeScheduler();
  // Motion is on by default (prefersReducedMotion → false); the reduced-motion test
  // builds its own layer with the predicate returning true.
  layer = new PeerDraftLayer(
    asMap(map),
    placement,
    asEvents(new FakeEvents()),
    scheduler,
    () => false,
  );
});

test("paints a segment ghost as a glowing halo-plus-core in the peer color with no dasharray", () => {
  layer.set({ id: "s1", kind: "segment" }, line(), "#ff0000");

  const halo = map.getLayer("peer-draft-segment/s1-halo");
  const core = map.getLayer("peer-draft-segment/s1-core");
  expect(halo?.type).toBe("line");
  expect(halo?.paint?.["line-color"]).toBe("#ff0000");
  // The halo is a soft blurred aura; the core is the crisp solid stroke.
  expect(halo?.paint?.["line-blur"]).toBeGreaterThan(0);
  expect(core?.type).toBe("line");
  expect(core?.paint?.["line-color"]).toBe("#ff0000");

  // The halo is drawn BENEATH the core (added first, so lower in the stack).
  const order = [...map.layers.keys()];
  expect(order.indexOf("peer-draft-segment/s1-halo")).toBeLessThan(
    order.indexOf("peer-draft-segment/s1-core"),
  );

  // NO layer carries a dash: the glow, not a dash, signals a live edit.
  for (const drawn of map.layers.values()) {
    expect(drawn.paint?.["line-dasharray"]).toBeUndefined();
  }

  // A plain read-only GeoJSON overlay, never a TerraDraw feature.
  const addedSpec = map.addSource.mock.calls[0]?.[1];
  expect(addedSpec?.type).toBe("geojson");
  expect(geometryFeature(map.getSource("peer-draft-segment/s1"))?.geometry).toEqual(line());
});

test("places the endpoint puck at the leading vertex and moves it when the geometry updates via setData", () => {
  layer.set({ id: "s1", kind: "segment" }, line(), "#ff0000");
  expect(map.addSource).toHaveBeenCalledTimes(1);

  const puck = map.getLayer("peer-draft-segment/s1-puck");
  expect(puck?.type).toBe("circle");
  expect(puck?.paint?.["circle-color"]).toBe("#ff0000");
  expect(puck?.paint?.["circle-stroke-color"]).toBe("#ffffff");
  // The puck sits at the LAST coordinate of the line (the leading vertex).
  expect(endpointCoordinates(map.getSource("peer-draft-segment/s1"))).toEqual([6.1, 45.1]);

  const moved: LineString = {
    coordinates: [
      [7, 46],
      [7.1, 46.1],
    ],
    type: "LineString",
  };
  layer.set({ id: "s1", kind: "segment" }, moved, "#ff0000");

  // The source is reused (setData), not torn down and re-added (a dragging ghost never
  // thrashes its layers frame to frame) and the puck tracks the new leading vertex.
  expect(map.addSource).toHaveBeenCalledTimes(1);
  expect(map.removeLayer).not.toHaveBeenCalled();
  expect(endpointCoordinates(map.getSource("peer-draft-segment/s1"))).toEqual([7.1, 46.1]);
});

test("re-asserts the peer color on a holder change without a source rebuild", () => {
  layer.set({ id: "s1", kind: "segment" }, line(), "#ff0000");
  layer.set({ id: "s1", kind: "segment" }, line(), "#123456");

  expect(map.addSource).toHaveBeenCalledTimes(1);
  expect(map.getLayer("peer-draft-segment/s1-halo")?.paint?.["line-color"]).toBe("#123456");
  expect(map.getLayer("peer-draft-segment/s1-core")?.paint?.["line-color"]).toBe("#123456");
  expect(map.getLayer("peer-draft-segment/s1-puck")?.paint?.["circle-color"]).toBe("#123456");
});

test("paints the peer-name label above the puck only when the style provides glyphs", () => {
  map.style = { glyphs: "https://tiles.example/{fontstack}/{range}.pbf" };
  layer.set({ id: "s1", kind: "segment" }, line(), "#ff0000", "AL");

  const label = map.getLayer("peer-draft-segment/s1-label");
  expect(label?.type).toBe("symbol");
  expect(label?.paint?.["text-halo-color"]).toBe("#ff0000");
});

test("falls back to the puck alone when the style exposes no glyphs", () => {
  // The default stub style carries no glyphs: no label layer, but the puck still paints.
  layer.set({ id: "s1", kind: "segment" }, line(), "#ff0000", "AL");

  expect(map.getLayer("peer-draft-segment/s1-label")).toBeUndefined();
  expect(map.getLayer("peer-draft-segment/s1-puck")?.type).toBe("circle");
});

test("renders a segment ghost with no label (puck only) when setPeerDraft omits the label", () => {
  map.style = { glyphs: "https://tiles.example/{fontstack}/{range}.pbf" };
  layer.set({ id: "s1", kind: "segment" }, line(), "#ff0000");

  expect(map.getLayer("peer-draft-segment/s1-label")).toBeUndefined();
  expect(map.getLayer("peer-draft-segment/s1-puck")?.type).toBe("circle");
});

test("paints a zone ghost as a tinted fill under a glow outline", () => {
  layer.set({ id: "z1", kind: "zone" }, polygon(), "#00ff00");

  const fill = map.getLayer("peer-draft-zone/z1-fill");
  const halo = map.getLayer("peer-draft-zone/z1-halo");
  const core = map.getLayer("peer-draft-zone/z1-core");
  expect(fill?.type).toBe("fill");
  expect(fill?.paint?.["fill-color"]).toBe("#00ff00");
  expect(fill?.paint?.["fill-opacity"]).toBeLessThan(0.5);
  expect(halo?.type).toBe("line");
  expect(halo?.paint?.["line-blur"]).toBeGreaterThan(0);
  expect(core?.paint?.["line-color"]).toBe("#00ff00");
  // The fill is beneath the glow outline.
  const order = [...map.layers.keys()];
  expect(order.indexOf("peer-draft-zone/z1-fill")).toBeLessThan(
    order.indexOf("peer-draft-zone/z1-core"),
  );
});

test("paints a waypoint ghost as a solid ring under a pulsing halo", () => {
  layer.set({ id: "w1", kind: "waypoint" }, point(), "#0000ff");

  const halo = map.getLayer("peer-draft-waypoint/w1-halo");
  const core = map.getLayer("peer-draft-waypoint/w1-core");
  expect(core?.type).toBe("circle");
  expect(core?.paint?.["circle-color"]).toBe("#0000ff");
  expect(core?.paint?.["circle-stroke-color"]).toBe("#ffffff");
  expect(halo?.type).toBe("circle");
  // The halo ring is larger than the core ring so it reads as a concentric aura.
  expect(halo?.paint?.["circle-radius"] as number).toBeGreaterThan(
    core?.paint?.["circle-radius"] as number,
  );
  // No line/fill layer is stood up for a point ghost.
  expect(map.getLayer("peer-draft-waypoint/w1-fill")).toBeUndefined();
});

test("starts the shared pulse loop on the first ghost and stops it when the last is removed", () => {
  expect(scheduler.isPulsing).toBe(false);

  layer.set({ id: "s1", kind: "segment" }, line(), "#ff0000");
  expect(scheduler.isPulsing).toBe(true);
  expect(scheduler.requestFrame).toHaveBeenCalled();

  // A second ghost does not spin up a second loop: one shared loop breathes them all.
  layer.set({ id: "w1", kind: "waypoint" }, point(), "#0000ff");
  expect(scheduler.requestFrame).toHaveBeenCalledTimes(1);

  layer.clear({ id: "s1", kind: "segment" });
  expect(scheduler.isPulsing).toBe(true);

  layer.clear({ id: "w1", kind: "waypoint" });
  expect(scheduler.isPulsing).toBe(false);
  expect(scheduler.cancelFrame).toHaveBeenCalled();
});

test("breathes the segment halo opacity while a ghost is on screen", () => {
  layer.set({ id: "s1", kind: "segment" }, line(), "#ff0000");

  // The trough of the raised-cosine wave (t=0) is the minimum opacity, the crest
  // (t=period/2) the maximum, so the halo visibly breathes.
  scheduler.flush(0);
  expect(map.getLayer("peer-draft-segment/s1-halo")?.paint?.["line-opacity"] as number).toBeCloseTo(
    0.14,
  );

  scheduler.flush(700);
  expect(map.getLayer("peer-draft-segment/s1-halo")?.paint?.["line-opacity"] as number).toBeCloseTo(
    0.34,
  );
});

test("steps the breathe at most once per frame of its 30 fps cadence", () => {
  layer.set({ id: "s1", kind: "segment" }, line(), "#ff0000");
  const opacity = (): unknown =>
    map.getLayer("peer-draft-segment/s1-halo")?.paint?.["line-opacity"];

  // A frame is 1000 / 30 ms, about 33.3 ms. The first frame always writes; one 20 ms after it
  // is inside the same step and writes nothing, and one 40 ms after it writes the wave's value.
  scheduler.flush(0);
  const first = opacity();
  scheduler.flush(20);
  expect(opacity()).toBe(first);
  scheduler.flush(40);
  expect(opacity()).not.toBe(first);
  expect(opacity()).toBeCloseTo(0.14 + 0.2 * peerDraftPulseWave(40), 10);
});

test("breathes the waypoint halo radius and opacity on the same loop", () => {
  layer.set({ id: "w1", kind: "waypoint" }, point(), "#0000ff");

  scheduler.flush(0);
  const halo = map.getLayer("peer-draft-waypoint/w1-halo");
  const tightRadius = halo?.paint?.["circle-radius"] as number;
  const brightOpacity = halo?.paint?.["circle-opacity"] as number;
  expect(tightRadius).toBeCloseTo(8);
  expect(brightOpacity).toBeCloseTo(0.35);

  scheduler.flush(700);
  // The ring expands and fades as it breathes out.
  expect(
    map.getLayer("peer-draft-waypoint/w1-halo")?.paint?.["circle-radius"] as number,
  ).toBeCloseTo(16);
  expect(
    map.getLayer("peer-draft-waypoint/w1-halo")?.paint?.["circle-opacity"] as number,
  ).toBeCloseTo(0.1);
});

test("holds a static mid halo opacity and never starts the loop under reduced motion", () => {
  const reducedScheduler = new FakeScheduler();
  const reducedLayer = new PeerDraftLayer(
    asMap(map),
    placement,
    asEvents(new FakeEvents()),
    reducedScheduler,
    () => true,
  );

  reducedLayer.set({ id: "s1", kind: "segment" }, line(), "#ff0000");

  expect(reducedScheduler.isPulsing).toBe(false);
  expect(reducedScheduler.requestFrame).not.toHaveBeenCalled();
  // The halo holds the static mid opacity (the seed), rather than animating.
  expect(map.getLayer("peer-draft-segment/s1-halo")?.paint?.["line-opacity"] as number).toBeCloseTo(
    0.24,
  );
});

test("stops the pulse loop on dispose", () => {
  layer.set({ id: "s1", kind: "segment" }, line(), "#ff0000");
  expect(scheduler.isPulsing).toBe(true);

  layer.dispose();

  expect(scheduler.isPulsing).toBe(false);
  expect(scheduler.cancelFrame).toHaveBeenCalled();
});

test("clearPeerDraft removes the entity's layers and source", () => {
  layer.set({ id: "s1", kind: "segment" }, line(), "#ff0000");
  layer.clear({ id: "s1", kind: "segment" });

  expect(map.getLayer("peer-draft-segment/s1-halo")).toBeUndefined();
  expect(map.getLayer("peer-draft-segment/s1-core")).toBeUndefined();
  expect(map.getLayer("peer-draft-segment/s1-puck")).toBeUndefined();
  expect(map.getSource("peer-draft-segment/s1")).toBeUndefined();
});

test("clearPeerDraft is a no-op for an entity that was never set", () => {
  layer.clear({ id: "ghost", kind: "segment" });

  expect(map.removeLayer).not.toHaveBeenCalled();
  expect(map.removeSource).not.toHaveBeenCalled();
});

test("clearAll removes every tracked ghost across kinds and stops the loop", () => {
  layer.set({ id: "s1", kind: "segment" }, line(), "#ff0000");
  layer.set({ id: "w1", kind: "waypoint" }, point(), "#0000ff");

  layer.clearAll();

  expect(map.getLayer("peer-draft-segment/s1-halo")).toBeUndefined();
  expect(map.getLayer("peer-draft-waypoint/w1-core")).toBeUndefined();
  expect(map.sources.size).toBe(0);
  expect(scheduler.isPulsing).toBe(false);
});

test("replay re-renders the tracked ghosts onto a fresh style (surviving a base-map switch)", () => {
  layer.set({ id: "s1", kind: "segment" }, line(), "#ff0000");

  // A setStyle wipes the style's sources + layers out from under the overlay.
  map.layers.clear();
  map.sources.clear();
  expect(map.getLayer("peer-draft-segment/s1-halo")).toBeUndefined();

  layer.replay();

  // The ghost is re-added onto the new style, so a collaborator's live ghost never
  // vanishes on a terrain switch.
  expect(map.getLayer("peer-draft-segment/s1-halo")?.type).toBe("line");
  expect(map.getLayer("peer-draft-segment/s1-core")?.type).toBe("line");
  expect(geometryFeature(map.getSource("peer-draft-segment/s1"))?.geometry).toEqual(line());
});

test("dispose sweeps every ghost so a client teardown leaves no orphaned source or layer", () => {
  layer.set({ id: "s1", kind: "segment" }, line(), "#ff0000");
  layer.set({ id: "z1", kind: "zone" }, polygon(), "#00ff00");

  layer.dispose();

  expect(map.layers.size).toBe(0);
  expect(map.sources.size).toBe(0);
});

test("peerDraftPulseWave eases between 0 at the trough and 1 at the crest over its period", () => {
  // A pure raised-cosine breathe: 0 at t=0, 1 at the half-period crest, back to 0 at the
  // full period, the eased shape the halo pulse rides.
  expect(peerDraftPulseWave(0)).toBeCloseTo(0);
  expect(peerDraftPulseWave(700)).toBeCloseTo(1);
  expect(peerDraftPulseWave(1400)).toBeCloseTo(0);
  // Symmetric around the crest and bounded to [0, 1].
  expect(peerDraftPulseWave(350)).toBeCloseTo(0.5);
});

test("bands every ghost layer at CHROME so a peer's draft is not buried by content", () => {
  // A collaborator's in-progress edit is presence, not content: it has to read over the map
  // for as long as they hold it. Unranked, the family would sink under the next overlay the
  // local user toggles.
  layer.set({ id: "s1", kind: "segment" }, line(), "#ff0000");

  expect(placement.ranks().length).toBeGreaterThan(0);
  expect(new Set(placement.ranks())).toEqual(new Set([LayerRank.CHROME]));
});

test("a geometry that does not fit its entity's kind draws nothing", () => {
  layer.set({ id: "s1", kind: "segment" }, polygon(), "#ff0000");
  layer.set({ id: "w1", kind: "waypoint" }, line(), "#ff0000");
  layer.set({ id: "z1", kind: "zone" }, point(), "#ff0000");

  expect(map.addSource).not.toHaveBeenCalled();
  expect(map.addLayer).not.toHaveBeenCalled();
});

test("a ghost on screen is removed when its entity is handed a geometry of another family", () => {
  layer.set({ id: "z1", kind: "zone" }, polygon(), "#ff0000");
  expect(map.getSource("peer-draft-zone/z1")).toBeDefined();

  layer.set({ id: "z1", kind: "zone" }, line(), "#ff0000");

  // The zone's fill and outline are not left standing over a line's coordinates.
  expect(map.getSource("peer-draft-zone/z1")).toBeUndefined();
  expect([...map.layers.keys()]).toEqual([]);
});

test("a ghost skipped for its geometry is drawn once a geometry of its kind arrives", () => {
  layer.set({ id: "z1", kind: "zone" }, line(), "#ff0000");
  layer.set({ id: "z1", kind: "zone" }, polygon(), "#ff0000");

  expect(geometryFeature(map.getSource("peer-draft-zone/z1"))?.geometry?.type).toBe("Polygon");
  expect(map.getLayer("peer-draft-zone/z1-fill")?.type).toBe("fill");
});

test("a ghost skipped for its geometry starts no pulse", () => {
  layer.set({ id: "s1", kind: "segment" }, polygon(), "#ff0000");

  // Nothing is on screen to breathe, so no frame is asked for.
  expect(scheduler.isPulsing).toBe(false);
  expect(scheduler.requestFrame).not.toHaveBeenCalled();

  layer.replay();

  expect(scheduler.isPulsing).toBe(false);
  expect(scheduler.requestFrame).not.toHaveBeenCalled();
});

test("the pulse pauses while the tab is hidden and resumes when it is shown, with a ghost on screen alone", () => {
  // The tab is hidden and shown as a browser does it: the document says whether it is hidden
  // and fires `visibilitychange`. The layer has no member that stands in for the event.
  const tab = Object.assign(new EventTarget(), { hidden: false });
  vi.stubGlobal("document", tab);
  try {
    const tabScheduler = new FakeScheduler();
    const followed = new PeerDraftLayer(
      asMap(map),
      placement,
      asEvents(new FakeEvents()),
      tabScheduler,
      () => false,
    );
    const showTab = (shown: boolean): void => {
      tab.hidden = !shown;
      tab.dispatchEvent(new Event("visibilitychange"));
    };

    // Nothing on screen: a tab that comes back starts no pulse.
    followed.set({ id: "s1", kind: "segment" }, polygon(), "#ff0000");
    showTab(false);
    showTab(true);
    expect(tabScheduler.isPulsing).toBe(false);

    followed.set({ id: "s2", kind: "segment" }, line(), "#ff0000");
    expect(tabScheduler.isPulsing).toBe(true);

    showTab(false);
    expect(tabScheduler.isPulsing).toBe(false);

    showTab(true);
    expect(tabScheduler.isPulsing).toBe(true);

    followed.dispose();
    showTab(false);
    showTab(true);
    expect(tabScheduler.isPulsing).toBe(false);
  } finally {
    vi.unstubAllGlobals();
  }
});

test("the layer has no member that exists for a harness alone", () => {
  // The pause is driven by the document's own event and the loop is read off the frame the
  // scheduler holds, so a published class carries neither a switch nor a probe for a suite.
  const hasNoSwitch: "setHidden" extends keyof PeerDraftLayer ? false : true = true;
  const hasNoProbe: "isAnimating" extends keyof PeerDraftLayer ? false : true = true;

  expect(hasNoSwitch && hasNoProbe).toBe(true);
  expect("setHidden" in layer).toBe(false);
  expect("isAnimating" in layer).toBe(false);
});

test("the pulse stops when the one ghost on screen is handed a geometry of another family", () => {
  layer.set({ id: "z1", kind: "zone" }, polygon(), "#ff0000");
  expect(scheduler.isPulsing).toBe(true);

  layer.set({ id: "z1", kind: "zone" }, line(), "#ff0000");

  expect(scheduler.isPulsing).toBe(false);
  expect(scheduler.cancelFrame).toHaveBeenCalledTimes(1);
});

test("the pulse starts when a ghost skipped for its geometry is drawn", () => {
  layer.set({ id: "z1", kind: "zone" }, line(), "#ff0000");
  expect(scheduler.isPulsing).toBe(false);

  layer.set({ id: "z1", kind: "zone" }, polygon(), "#ff0000");

  expect(scheduler.isPulsing).toBe(true);
});

test("the pulse stops when the last ghost on screen leaves and only skipped ones are held", () => {
  layer.set({ id: "s1", kind: "segment" }, line(), "#ff0000");
  layer.set({ id: "z1", kind: "zone" }, point(), "#0000ff");
  expect(scheduler.isPulsing).toBe(true);

  layer.clear({ id: "s1", kind: "segment" });

  expect(scheduler.isPulsing).toBe(false);
});

test("a skipped ghost beside one on screen leaves the pulse running", () => {
  layer.set({ id: "s1", kind: "segment" }, line(), "#ff0000");
  layer.set({ id: "z1", kind: "zone" }, point(), "#0000ff");

  expect(scheduler.isPulsing).toBe(true);
  expect(scheduler.cancelFrame).not.toHaveBeenCalled();

  // The loop goes on breathing the ghost that is drawn.
  scheduler.flush(0);
  expect(scheduler.isPulsing).toBe(true);
  expect(map.getLayer("peer-draft-segment/s1-halo")?.paint?.["line-opacity"] as number).toBeCloseTo(
    0.14,
  );
});

test("an update of a ghost on screen reads the glyphs address without serializing the style", () => {
  const getStyle = vi.spyOn(map, "getStyle");
  map.style = { glyphs: "https://tiles.example/{fontstack}/{range}.pbf" };
  layer.set({ id: "s1", kind: "segment" }, line(), "#ff0000", "AL");
  layer.set({ id: "s1", kind: "segment" }, line(), "#ff0000", "AL");

  // A dragging peer sends a draft per frame, and getStyle() writes out every layer and source.
  expect(getStyle).not.toHaveBeenCalled();
  expect(map.getLayer("peer-draft-segment/s1-label")?.type).toBe("symbol");
});
