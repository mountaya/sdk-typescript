// @vitest-environment happy-dom

import type { Map as MapLibreMap } from "maplibre-gl";
import { beforeEach, describe, expect, test, vi } from "vite-plus/test";

import type { TileSchema } from "@mountaya/client";

import type { MapEventEngine } from "../../compose/engines/events.js";
import {
  ITINERARY_CASING_LAYER_SUFFIX,
  ITINERARY_LINE_SOURCE_LAYER,
  ITINERARY_POINT_SOURCE_LAYER,
  ITINERARY_RESTRICTION_SOURCE_LAYER,
} from "../../layers/rules/itineraries.js";
import { LayerRank } from "../../layers/rules/order.js";
import { ZONE_FILL_SOURCE_LAYER } from "../../layers/rules/zones.js";
import { ROAD_ACCESS_STRIPE_OPACITY } from "../../style/rules/roadAccessLine.js";
import { createMountayaMapDouble } from "../../testing/mountayaMap.js";
import type { ItineraryEmphasis } from "../rules/contract.js";
import { DIRECTION_CHEVRON_ICON_SIZE, DIRECTION_CHEVRON_OPACITY } from "./directionArrows.js";
import { OverlayRenderer } from "./overlayRenderer.js";

/**
 * FakeLayer is the slice of a MapLibre style layer the renderer reads back: its id,
 * type, and the paint/filter/layout it was added with. setPaintProperty / setFilter
 * mutate it in place so a test asserts the renderer's writes by reading the record.
 */
interface FakeLayer {
  filter?: unknown;
  id: string;
  layout?: Record<string, unknown>;
  maxzoom?: number;
  minzoom?: number;
  paint?: Record<string, unknown>;
  source?: string;
  "source-layer"?: string;
  type: string;
}

/**
 * FakeMap models the slice of the MapLibre map the OverlayRenderer touches: a layer
 * registry the ordered-insert + the apply* folds read and mutate, a source registry,
 * an image registry (so the construct-time prebake + the direction sprite warm-load
 * are no-ops), a current zoom, and getLayersOrder so beforeIdForRank can resolve an
 * anchor (getStyle keeps the full specs readable beside it). It records the full
 * layer specs so a test reads each layer's paint/filter/layout and asserts the
 * synthetic direction layers the renderer stands up.
 *
 * `isStyleLoaded` and `fire` are the two the SLOTS need: a mount is held until the map
 * reports itself ready to take sources and layers, and a slot write that fails goes to
 * the map's error stream, where a tile 404 and a style parse failure already arrive, and
 * where `firedEvents` lets a test read it back rather than meet it as a bare rejection.
 */
class FakeMap {
  readonly layers = new Map<string, FakeLayer>();
  readonly sources = new Map<string, unknown>();
  readonly images = new Set<string>();
  readonly firedEvents: Array<{ error: Error; type: string }> = [];
  // What each badge pass asked the renderer for, so a test reads the layers and the filter
  // the badges were read under.
  readonly queries: Array<{ filter?: unknown; layers?: readonly string[] }> = [];
  zoom = 14;

  isStyleLoaded(): boolean {
    return true;
  }

  fire(type: string, payload: { error: Error }): this {
    this.firedEvents.push({ error: payload.error, type });

    return this;
  }

  getStyle(): { layers: FakeLayer[] } {
    return { layers: [...this.layers.values()] };
  }

  getLayersOrder(): string[] {
    return [...this.layers.keys()];
  }

  getSource(id: string): unknown {
    return this.sources.get(id);
  }

  /**
   * Whether the style is a new one still loading, as it is between a base-map switch's
   * `setStyle` and its `style.load`: MapLibre refuses a source added or removed then.
   */
  styleLoading = false;

  addSource(id: string, source: unknown): void {
    if (this.styleLoading) {
      throw new Error("Style is not done loading.");
    }

    this.sources.set(id, source);
  }

  removeSource(id: string): void {
    if (this.styleLoading) {
      throw new Error("Style is not done loading.");
    }

    this.sources.delete(id);
  }

  getLayer(id: string): FakeLayer | undefined {
    return this.layers.get(id);
  }

  addLayer(layer: FakeLayer): void {
    this.layers.set(layer.id, layer);
  }

  removeLayer(id: string): void {
    this.layers.delete(id);
  }

  setPaintProperty(layerId: string, name: string, value: unknown): void {
    const layer = this.layers.get(layerId);
    if (layer) {
      layer.paint = { ...layer.paint, [name]: value };
    }
  }

  setLayoutProperty(layerId: string, name: string, value: unknown): void {
    const layer = this.layers.get(layerId);
    if (layer) {
      layer.layout = { ...layer.layout, [name]: value };
    }
  }

  setFilter(layerId: string, filter: unknown): void {
    const layer = this.layers.get(layerId);
    if (layer) {
      layer.filter = filter;
    }
  }

  getZoom(): number {
    return this.zoom;
  }

  hasImage(id: string): boolean {
    return this.images.has(id);
  }

  addImage(id: string): void {
    this.images.add(id);
  }

  triggerRepaint(): void {}

  // The slice a badge pass reads: a canvas with a size, a north-up camera over the equator to
  // unproject its corners with, every tile in, and no zone on screen.
  getCanvas(): { clientHeight: number; clientWidth: number } {
    return { clientHeight: 600, clientWidth: 800 };
  }

  unproject([x, y]: [number, number]): { lat: number; lng: number } {
    return { lat: (300 - y) / 1000, lng: (x - 400) / 1000 };
  }

  isSourceLoaded(): boolean {
    return true;
  }

  getTerrain(): null {
    return null;
  }

  queryRenderedFeatures(query: { filter?: unknown; layers?: readonly string[] }): unknown[] {
    this.queries.push(query);

    return [];
  }
}

const asMap = (fake: FakeMap): MapLibreMap => fake as unknown as MapLibreMap;

/**
 * FakeEvents stubs the slice of MapEventEngine the renderer drives: `on` holds layer and
 * map-level subscriptions and answers the unsubscribe of each, `fire` calls the ones held for
 * an event as the renderer would, `setMissingImageResolver` records the construct-time sprite
 * resolver, and `afterStyleLoad` runs its callback SYNCHRONOUSLY so a test reads the
 * post-add layer state without awaiting a style-load event: the renderer batches every
 * source/layer write behind it.
 */
class FakeEvents {
  private readonly listeners = new Map<string, Set<(event: unknown) => void>>();

  on = vi.fn((type: string, listener: (event: unknown) => void): (() => void) => {
    const held = this.listeners.get(type) ?? new Set();
    this.listeners.set(type, held);
    held.add(listener);

    return () => {
      held.delete(listener);
    };
  });

  fire(type: string, event: unknown = {}): void {
    for (const listener of [...(this.listeners.get(type) ?? [])]) {
      listener(event);
    }
  }

  setMissingImageResolver = vi.fn<(resolver: (id: string) => void | Promise<void>) => void>();

  /** Whether a base-map switch is on its way: work asked for the style waits for the new one. */
  reloading = false;

  private readonly held: (() => void)[] = [];

  afterStyleLoad(fn: () => void): void {
    if (this.reloading) {
      this.held.push(fn);
    } else {
      fn();
    }
  }

  isStyleReloading(): boolean {
    return this.reloading;
  }

  /** styleLoaded ends the switch and runs what waited for it, in order. */
  styleLoaded(): void {
    this.reloading = false;
    for (const fn of this.held.splice(0)) {
      fn();
    }
  }
}

const asEvents = (fake: FakeEvents): MapEventEngine => fake as unknown as MapEventEngine;

/** lineLayer builds an itinerary line manifest layer. */
const lineLayer = (id: string): TileSchema.TileLayer => ({
  id,
  key: "itinerary-line",
  layout: null,
  paint: { "line-color": "#ff0000", "line-width": 4 },
  source: "itinerary",
  source_layer: ITINERARY_LINE_SOURCE_LAYER,
  type: "line",
  zoom_max: 22,
  zoom_min: 6,
});

/**
 * casingLayer builds the white outline manifest layer the backend emits beneath
 * the itinerary lines. It shares the line source-layer, so only the id suffix
 * separates the two, which is exactly what the renderer folds key off.
 */
const casingLayer = (id: string): TileSchema.TileLayer => ({
  ...lineLayer(id),
  paint: { "line-color": "#ffffff", "line-opacity": 0.9, "line-width": 7 },
});

/** pointLayer builds an itinerary point manifest layer carrying the waypoint zoom. */
const pointLayer = (id: string, zoomMin: number, zoomMax: number): TileSchema.TileLayer => ({
  id,
  key: "itinerary-point",
  layout: null,
  paint: null,
  source: "itinerary",
  source_layer: ITINERARY_POINT_SOURCE_LAYER,
  type: "symbol",
  zoom_max: zoomMax,
  zoom_min: zoomMin,
});

/** itinerarySource builds a vector tile source carrying the given itinerary layers. */
const itinerarySource = (layers: TileSchema.TileLayer[]): TileSchema.TileSource => ({
  id: "itinerary",
  layers,
  tiles: ["https://tiles.example/itinerary/{z}/{x}/{y}"],
  type: "vector",
  zoom_max: 22,
  zoom_min: 0,
});

const FLOW_SUFFIX = "__direction-flow";
const CHEVRON_SUFFIX = "__direction-chevron";
const EDIT_GHOST_SUFFIX = "__edit-ghost";
const ZONE_STRIPE_SUFFIX = "__zone-stripe";
// The one source and the one layer the clock badges of every zone source are drawn on.
const ZONE_BADGE_SOURCE = "zone-clock-badges";
const ZONE_BADGE_LAYER = "zone-clock-badges-icon";

/**
 * settle waits until every slot write `renderer` has queued has landed.
 *
 * Mounting a manifest source is asynchronous (it is held until the map is ready to take
 * sources and layers) and every slot write is chained onto one tail so the last call wins,
 * so a test that asserted straight after the call would read the map before the write landed.
 * That tail is the signal the writes settle on, so this awaits it rather than a timer that
 * happens to outlast it: it holds under fake timers, and it cannot pass early on a slow turn.
 *
 * The tail is private, because no caller of the renderer needs its bookkeeping, so it is read by
 * name and checked: a tail that moves fails here, loudly, rather than leaving every assertion
 * below racing the write it was meant to wait for.
 */
const settle = async (renderer: OverlayRenderer): Promise<void> => {
  const tail: unknown = Reflect.get(renderer, "slotWrites");
  if (!(tail instanceof Promise)) {
    throw new Error(
      "OverlayRenderer holds no slot-write tail named `slotWrites`: point settle at the promise its slot writes chain onto.",
    );
  }

  await tail;
};

/**
 * zoneFillSource builds a vector tile source carrying one zone fill layer, the shape the
 * synthetic stripe fill is attached beside and the clock badges are read off. The layer is named
 * for its source, so two zone sources mounted together hold two layers.
 */
const zoneFillSource = (id = "zones", layerId = "zone-fills"): TileSchema.TileSource => ({
  id,
  layers: [
    {
      id: layerId,
      key: "zone-fill",
      layout: null,
      paint: null,
      source: id,
      source_layer: ZONE_FILL_SOURCE_LAYER,
      type: "fill",
      zoom_max: 22,
      zoom_min: 0,
    },
  ],
  tiles: [`https://tiles.example/${id}/{z}/{x}/{y}`],
  type: "vector",
  zoom_max: 22,
  zoom_min: 0,
});

// Stub the image decoder + the 2D canvas context for every test. Mounting a zone
// manifest warms the clock sprite and the per-level diagonal-stripe patterns, both of which
// rasterize a marker SVG through HTMLImageElement.decode + canvas.getContext("2d"), neither
// of which happy-dom implements. Left unstubbed, those fire-and-forget rasterizations reject
// with "could not get canvas 2D context" and surface as unhandled rejections that Vitest
// flags. The stubs resolve them deterministically, the same shims icons.test.ts installs.
// The rasterized bytes are never asserted here (this file tests the tile folds, not sprite
// pixels), so a zeroed pixel block is enough.
//
// A `beforeEach` rather than a `beforeAll`, because `restoreMocks` takes every spy off
// before each test and a spy made once would be gone before the first.
beforeEach(() => {
  vi.spyOn(HTMLImageElement.prototype, "decode").mockImplementation(() => Promise.resolve());
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
    () =>
      ({
        drawImage: () => {},
        getImageData: () => ({
          data: new Uint8ClampedArray(4),
          height: 1,
          width: 1,
        }),
      }) as unknown as CanvasRenderingContext2D,
  );
});

describe("OverlayRenderer direction indicators", () => {
  let fake: FakeMap;
  let events: FakeEvents;
  let renderer: OverlayRenderer;

  beforeEach(() => {
    fake = new FakeMap();
    events = new FakeEvents();
    renderer = new OverlayRenderer(createMountayaMapDouble(asMap(fake)), asEvents(events));
  });

  test("adds a chevron layer per itinerary line source, at the waypoint zoom, with no flow", async () => {
    // The points layer carries zoom 11..22; the indicator must inherit that band so
    // the chevrons appear exactly when the waypoint pins do, not at the line's
    // far-out zoom 6.
    renderer.addTileSources([
      itinerarySource([lineLayer("line-a"), pointLayer("point-a", 11, 22)]),
    ]);
    await settle(renderer);

    const chevron = fake.layers.get(`line-a${CHEVRON_SUFFIX}`);
    expect(chevron).toBeDefined();

    // The overview indicator is the static chevron symbol layer alone: no animated
    // flow line, so an idle overview parks at ~0% GPU rather than repainting every
    // frame for the flow's dasharray.
    expect(fake.layers.has(`line-a${FLOW_SUFFIX}`)).toBe(false);

    // The chevron binds the same vector source + source-layer as the base line, so it
    // carries the segment_id / itinerary_id the emphasis + exclusion folds key on.
    expect(chevron?.["source-layer"]).toBe(ITINERARY_LINE_SOURCE_LAYER);

    // The indicator inherits the waypoint (point) layer's zoom band, not the line's.
    expect(chevron?.minzoom).toBe(11);
    expect(chevron?.maxzoom).toBe(22);

    // The chevron carries the shared sprite layout.
    expect(chevron?.type).toBe("symbol");
    expect(chevron?.layout?.["icon-image"]).toBe("itinerary-direction");
    expect(chevron?.layout?.["icon-size"]).toBe(DIRECTION_CHEVRON_ICON_SIZE);

    // addTileSources folds the emphasis (mode none → line opacity 1) onto the
    // indicator immediately, multiplying it by the chevron's subtle base: an
    // understated accent rather than a hard mask.
    expect(chevron?.paint?.["icon-opacity"]).toEqual(["*", 1, DIRECTION_CHEVRON_OPACITY]);
  });

  test("falls back to the line layer's zoom when the source carries no point layer", async () => {
    renderer.addTileSources([itinerarySource([lineLayer("line-a")])]);
    await settle(renderer);

    // No itinerary_points layer in the source, so the indicator takes the line
    // layer's own bounds (6..22) rather than leaving zoom undefined.
    const chevron = fake.layers.get(`line-a${CHEVRON_SUFFIX}`);
    expect(chevron?.minzoom).toBe(6);
    expect(chevron?.maxzoom).toBe(22);
  });

  test("draws no flow layer for an overview source, only the static chevron", async () => {
    renderer.addTileSources([
      itinerarySource([lineLayer("line-a"), pointLayer("point-a", 11, 22)]),
    ]);
    await settle(renderer);

    // The overview indicator is the chevron alone: a GPU symbol layer with no per-frame
    // cost, where a flow line would have to be stepped every frame for a map nobody is
    // editing. Nothing here is animated, which is why the renderer holds no animator.
    expect(fake.layers.has(`line-a${CHEVRON_SUFFIX}`)).toBe(true);
    expect(fake.layers.has(`line-a${FLOW_SUFFIX}`)).toBe(false);
  });

  test("re-stating the same source draws it once and keeps the chevron layer", async () => {
    const source = itinerarySource([lineLayer("line-a"), pointLayer("point-a", 11, 22)]);
    renderer.addTileSources([source]);
    await settle(renderer);

    const layerCountAfterFirst = fake.layers.size;
    const addSourceSpy = vi.spyOn(fake, "addSource");

    // Restating unchanged content is a no-op: the slot already holds a structurally
    // identical source, so it is skipped rather than re-mounted, which is what lets the
    // hook that declares the manifest restate it on every render at no cost.
    renderer.addTileSources([source]);
    await settle(renderer);

    expect(addSourceSpy).not.toHaveBeenCalled();
    expect(fake.layers.size).toBe(layerCountAfterFirst);
    expect(fake.layers.has(`line-a${CHEVRON_SUFFIX}`)).toBe(true);
  });

  test("a changed source under a live id is redrawn from the incoming manifest", async () => {
    renderer.addTileSources([
      itinerarySource([lineLayer("line-a"), pointLayer("point-a", 11, 22)]),
    ]);
    await settle(renderer);

    // The same source id carrying a different point band. Restating it is how the manifest
    // is updated, so the redraw has to follow the incoming content rather than skip on the
    // id alone: the chevron inherits the waypoint zoom, and a skip would leave it at 11.
    renderer.addTileSources([
      itinerarySource([lineLayer("line-a"), pointLayer("point-a", 13, 20)]),
    ]);
    await settle(renderer);

    const chevron = fake.layers.get(`line-a${CHEVRON_SUFFIX}`);
    expect(chevron?.minzoom).toBe(13);
    expect(chevron?.maxzoom).toBe(20);
    expect(fake.firedEvents).toEqual([]);
  });

  test("an itinerary emphasis multiplies the chevron opacity down for the unfocused route", async () => {
    renderer.addTileSources([
      itinerarySource([lineLayer("line-a"), pointLayer("point-a", 11, 22)]),
    ]);
    await settle(renderer);

    // Focus a different itinerary so line-a is unfocused: its line dims, and its
    // companion chevron must dim with it via the same line-keyed expression.
    const emphasis: ItineraryEmphasis = { id: "other-itinerary", mode: "itinerary" };
    renderer.setItineraryEmphasis(emphasis);

    const chevron = fake.layers.get(`line-a${CHEVRON_SUFFIX}`);

    // The line-keyed `case` (full for the focused itinerary, dimmed otherwise), the
    // SAME expression the base line carries, is multiplied by the chevron's subtle
    // base, so it dims WITH its route yet keeps its accent weight rather than snapping
    // to full opacity when focused.
    const lineCase = ["case", ["==", ["get", "itinerary_id"], "other-itinerary"], 1, 0.25];
    expect(chevron?.paint?.["icon-opacity"]).toEqual(["*", lineCase, DIRECTION_CHEVRON_OPACITY]);
  });

  test("an exclusion filters the matching segment off the chevron layer", async () => {
    renderer.addTileSources([
      itinerarySource([lineLayer("line-a"), pointLayer("point-a", 11, 22)]),
    ]);
    await settle(renderer);

    renderer.setItineraryExclusions({ segmentIds: ["seg-1"], waypointIds: [] });

    // The chevron carries segment_id (it rides the line source-layer), so the segment
    // exclusion drops it for the same segments as its line: a negated `in` over the
    // excluded ids, with no manifest base filter to wrap.
    const expected = ["all", ["!", ["in", ["get", "segment_id"], ["literal", ["seg-1"]]]]];
    expect(fake.layers.get(`line-a${CHEVRON_SUFFIX}`)?.filter).toEqual(expected);
  });

  test("editing a segment hides its tile-copy chevron and restores it on clear", async () => {
    renderer.addTileSources([
      itinerarySource([lineLayer("line-a"), pointLayer("point-a", 11, 22)]),
    ]);
    await settle(renderer);

    // Mark seg-1 under edit: its tile copy of the chevron must go to opacity 0 so the
    // live edit overlay (DirectionArrowLayer) is the only direction render, while
    // every other segment keeps the emphasis-derived base opacity. The edited-segment
    // `case` (0 for seg-1, the base line opacity otherwise) is multiplied by the
    // chevron's subtle base, so seg-1 → 0 and the rest keep the accent.
    renderer.setEditedSegment("seg-1");

    const editedCase = ["case", ["==", ["get", "segment_id"], "seg-1"], 0, 1];
    expect(fake.layers.get(`line-a${CHEVRON_SUFFIX}`)?.paint?.["icon-opacity"]).toEqual([
      "*",
      editedCase,
      DIRECTION_CHEVRON_OPACITY,
    ]);

    // Clearing the edit re-folds the plain emphasis (none → line opacity 1), so the
    // segment's chevron reappears at its subtle base.
    renderer.setEditedSegment(null);
    expect(fake.layers.get(`line-a${CHEVRON_SUFFIX}`)?.paint?.["icon-opacity"]).toEqual([
      "*",
      1,
      DIRECTION_CHEVRON_OPACITY,
    ]);
  });

  test("removing the source tears the chevron down with it", async () => {
    renderer.addTileSources([
      itinerarySource([lineLayer("line-a"), pointLayer("point-a", 11, 22)]),
    ]);
    await settle(renderer);
    expect(fake.layers.has(`line-a${CHEVRON_SUFFIX}`)).toBe(true);

    renderer.removeTileSources(["itinerary"]);
    await settle(renderer);

    // The chevron is a companion the manifest never named, so nothing would remove it if
    // the teardown did not: it would outlive the source it points along.
    expect(fake.layers.has(`line-a${CHEVRON_SUFFIX}`)).toBe(false);
    expect(fake.layers.has(`line-a${FLOW_SUFFIX}`)).toBe(false);
  });

  test("removing a source takes its companion layers off before the source they bind", async () => {
    // A zone source grows a companion the manifest does not carry, the diagonal-stripe fill,
    // and it binds the manifest's own vector source. MapLibre refuses to remove a source a
    // layer still references, so the teardown has to reach it by id: the source list alone
    // cannot name it. The clock badges bind a source of the renderer's own, and go with the
    // last zone source.
    renderer.addTileSources([zoneFillSource()]);
    await settle(renderer);

    expect(fake.layers.has(`zone-fills${ZONE_STRIPE_SUFFIX}`)).toBe(true);
    expect(fake.layers.has(ZONE_BADGE_LAYER)).toBe(true);

    const order: string[] = [];
    vi.spyOn(fake, "removeLayer").mockImplementation((id: string) => {
      order.push(`layer:${id}`);
      fake.layers.delete(id);
    });
    vi.spyOn(fake, "removeSource").mockImplementation((id: string) => {
      order.push(`source:${id}`);
      fake.sources.delete(id);
    });

    renderer.removeTileSources(["zones"]);
    await settle(renderer);

    // The companion comes off ahead of the source, and the badge layer ahead of its own.
    expect(order.indexOf(`layer:zone-fills${ZONE_STRIPE_SUFFIX}`)).toBeLessThan(
      order.indexOf("source:zones"),
    );
    expect(order.indexOf(`layer:${ZONE_BADGE_LAYER}`)).toBeGreaterThanOrEqual(0);
    expect(order.indexOf(`layer:${ZONE_BADGE_LAYER}`)).toBeLessThan(
      order.indexOf(`source:${ZONE_BADGE_SOURCE}`),
    );
    expect(fake.layers.size).toBe(0);
    expect(fake.sources.size).toBe(0);
    expect(fake.firedEvents).toEqual([]);
  });

  test("an organization segment color leaves the direction indicator's neutral accent alone", async () => {
    // The flow + chevron ride the same itinerary_lines source-layer as the base line,
    // but they are SYNTHETIC layers the renderer adds rather than manifest layers, so
    // the segment-color fold (which walks the mounted manifest) never reaches them.
    // That is deliberate: the indicator is a fixed white accent read ON TOP of the
    // route, and tinting it the route's own color would erase it.
    renderer.addTileSources([
      itinerarySource([lineLayer("line-a"), pointLayer("point-a", 11, 22)]),
    ]);
    await settle(renderer);
    const chevronBefore = { ...fake.layers.get(`line-a${CHEVRON_SUFFIX}`) };

    renderer.setItinerarySegmentColor("#ff6b00");

    // The manifest line takes the tint; the synthetic chevron beside it is byte-identical.
    expect(fake.layers.get("line-a")?.paint?.["line-color"]).toBe("#ff6b00");
    expect(fake.layers.get(`line-a${CHEVRON_SUFFIX}`)).toEqual(chevronBefore);
  });
});

describe("OverlayRenderer zone time styling", () => {
  test("styles a zone against the clock at construction, in whole epoch seconds", async () => {
    // A zone manifest can land before the host's first setZoneTimeReference, so the reference
    // is seeded from the wall clock: epoch seconds, the unit a tile's start_at and end_at carry,
    // rounded down.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(1_700_000_000_999);

    try {
      const fake = new FakeMap();
      const renderer = new OverlayRenderer(
        createMountayaMapDouble(asMap(fake)),
        asEvents(new FakeEvents()),
      );
      renderer.addTileSources([zoneFillSource()]);
      await settle(renderer);

      const stripe = fake.layers.get(`zone-fills${ZONE_STRIPE_SUFFIX}`);
      const numbers = (JSON.stringify(stripe?.filter ?? null).match(/\d+/g) ?? []).map(Number);

      expect(stripe).toBeDefined();
      expect(numbers).toContain(1_700_000_000);
      expect(numbers).not.toContain(1_700_000_000_999);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("OverlayRenderer zone clock badges", () => {
  let fake: FakeMap;
  let events: FakeEvents;
  let renderer: OverlayRenderer;

  beforeEach(() => {
    fake = new FakeMap();
    events = new FakeEvents();
    renderer = new OverlayRenderer(createMountayaMapDouble(asMap(fake)), asEvents(events));
  });

  /** The filter and the layers the last badge pass read the zones under. */
  const lastQuery = (): { filter?: unknown; layers?: readonly string[] } | undefined =>
    fake.queries[fake.queries.length - 1];

  test("lays no symbol out on the zones' tiles: the badges are one layer on a source of the renderer's own", async () => {
    renderer.addTileSources([zoneFillSource()]);
    await settle(renderer);

    // A symbol on the `fills` source-layer is laid out once per polygon per tile: several
    // badges for a zone across several tiles, and none inside a tile a zone covers.
    const symbolsOnTiles = [...fake.layers.values()].filter(
      (layer) => layer.type === "symbol" && layer["source-layer"] === ZONE_FILL_SOURCE_LAYER,
    );
    expect(symbolsOnTiles).toEqual([]);

    const badges = fake.layers.get(ZONE_BADGE_LAYER);
    expect(badges?.type).toBe("symbol");
    expect(badges?.source).toBe(ZONE_BADGE_SOURCE);
    expect(badges?.layout?.["icon-image"]).toBe("zone-clock");
    expect(fake.sources.get(ZONE_BADGE_SOURCE)).toMatchObject({ type: "geojson" });
  });

  test("draws the badges of every zone source on the one layer, however many are mounted", async () => {
    renderer.addTileSources([zoneFillSource()]);
    await settle(renderer);
    renderer.addTileSources([zoneFillSource("collection", "collection-fills")]);
    await settle(renderer);

    // One layer for both: a zone two sources draw is badged once. Where it stacks is read
    // back off a map that models the insert anchor, in viewClient.test.ts.
    expect(fake.getLayersOrder().filter((id) => id === ZONE_BADGE_LAYER)).toHaveLength(1);
    expect(fake.layers.has(`zone-fills${ZONE_STRIPE_SUFFIX}`)).toBe(true);
    expect(fake.layers.has(`collection-fills${ZONE_STRIPE_SUFFIX}`)).toBe(true);
  });

  test("reads the badges off the fill layer of every zone source mounted", async () => {
    renderer.addTileSources([zoneFillSource(), zoneFillSource("collection", "collection-fills")]);
    await settle(renderer);

    events.fire("render");

    expect(lastQuery()?.layers).toEqual(["zone-fills", "collection-fills"]);
  });

  test("badges the zones the stripes mark: the same filter, at the reference instant the host sets", async () => {
    renderer.addTileSources([zoneFillSource()]);
    await settle(renderer);

    renderer.setZoneTimeReference(1_234_567);
    events.fire("render");

    const stripes = fake.layers.get(`zone-fills${ZONE_STRIPE_SUFFIX}`)?.filter;
    expect(JSON.stringify(stripes)).toContain("1234567");
    expect(lastQuery()?.filter).toEqual(stripes);
  });

  test("badges no zone under edit, and badges it again once the edit ends", async () => {
    renderer.addTileSources([zoneFillSource()]);
    await settle(renderer);

    renderer.setEditedZone("zone-1");
    events.fire("render");

    const excluded = ["!=", ["get", "id"], "zone-1"];
    expect(JSON.stringify(lastQuery()?.filter)).toContain(JSON.stringify(excluded));
    expect(lastQuery()?.filter).toEqual(fake.layers.get(`zone-fills${ZONE_STRIPE_SUFFIX}`)?.filter);

    renderer.setEditedZone(null);
    events.fire("render");

    expect(JSON.stringify(lastQuery()?.filter)).not.toContain(JSON.stringify(excluded));
  });

  test("keeps the badge layer while a zone source is left, and takes it off with the last", async () => {
    renderer.addTileSources([zoneFillSource(), zoneFillSource("collection", "collection-fills")]);
    await settle(renderer);

    renderer.removeTileSources(["zones"]);
    await settle(renderer);
    expect(fake.layers.has(ZONE_BADGE_LAYER)).toBe(true);
    events.fire("render");
    expect(lastQuery()?.layers).toEqual(["collection-fills"]);

    renderer.removeTileSources(["collection"]);
    await settle(renderer);
    expect(fake.layers.has(ZONE_BADGE_LAYER)).toBe(false);
    expect(fake.sources.has(ZONE_BADGE_SOURCE)).toBe(false);
  });

  test("draws no badge layer for a source that carries no zone", async () => {
    renderer.addTileSources([itinerarySource([lineLayer("line-a")])]);
    await settle(renderer);

    expect(fake.layers.has(ZONE_BADGE_LAYER)).toBe(false);
    expect(fake.sources.has(ZONE_BADGE_SOURCE)).toBe(false);
  });

  test("throws nothing on a zone time tick or an edited zone while a base-map switch loads, and badges again once it has", async () => {
    renderer.addTileSources([zoneFillSource()]);
    await settle(renderer);

    // The switch: the new style holds none of the renderer's own layers or sources yet, and
    // refuses a source until it has loaded.
    fake.layers.delete(ZONE_BADGE_LAYER);
    fake.sources.delete(ZONE_BADGE_SOURCE);
    fake.styleLoading = true;
    events.reloading = true;

    expect(() => renderer.setZoneTimeReference(1_234_567)).not.toThrow();
    expect(() => renderer.setEditedZone("zone-1")).not.toThrow();
    expect(() => events.fire("render")).not.toThrow();

    fake.styleLoading = false;
    events.styleLoaded();
    events.fire("render");

    expect(fake.layers.has(ZONE_BADGE_LAYER)).toBe(true);
    expect(fake.sources.has(ZONE_BADGE_SOURCE)).toBe(true);
    const filter = JSON.stringify(lastQuery()?.filter);
    expect(filter).toContain("1234567");
    expect(filter).toContain(JSON.stringify(["!=", ["get", "id"], "zone-1"]));
  });

  test("takes the badges off as it is disposed", async () => {
    renderer.addTileSources([zoneFillSource()]);
    await settle(renderer);

    renderer.dispose();

    expect(fake.layers.has(ZONE_BADGE_LAYER)).toBe(false);
    expect(fake.sources.has(ZONE_BADGE_SOURCE)).toBe(false);
  });
});

describe("OverlayRenderer edited-waypoint suppression", () => {
  let fake: FakeMap;
  let events: FakeEvents;
  let renderer: OverlayRenderer;

  beforeEach(async () => {
    fake = new FakeMap();
    events = new FakeEvents();
    renderer = new OverlayRenderer(createMountayaMapDouble(asMap(fake)), asEvents(events));
    renderer.addTileSources([
      itinerarySource([lineLayer("line-a"), pointLayer("point-a", 11, 22)]),
    ]);
    await settle(renderer);
  });

  test("hides the edited waypoint's committed point copy and restores it on clear", () => {
    // Arm a custom-point waypoint edit: its committed tile copy (keyed by waypoint_id)
    // must vanish from the point layer's filter so the live DraftWaypointMarker is the
    // only render, exactly as beginZoneEdit suppresses the persisted zone copy.
    renderer.setEditedWaypoint("wp-x");

    const excluded = ["all", ["!", ["in", ["get", "waypoint_id"], ["literal", ["wp-x"]]]]];
    expect(fake.layers.get("point-a")?.filter).toEqual(excluded);

    // Clearing the edit (endWaypointEdit's setEditedWaypoint(null)) drops the suppression
    // so the committed point repaints: the point layer returns to its manifest base
    // (null, since pointLayer declares no manifest filter).
    renderer.setEditedWaypoint(null);
    expect(fake.layers.get("point-a")?.filter).toBeNull();
  });

  test("leaves the itinerary line layers untouched while a waypoint is edited", () => {
    renderer.setEditedWaypoint("wp-x");

    // The waypoint suppression keys off waypoint_id on the point source-layer, so the
    // line layer and its companion chevron, which key off segment_id, must be left at
    // their base (null) filter: a point edit never touches the lines.
    expect(fake.layers.get("line-a")?.filter).toBeNull();
    expect(fake.layers.get(`line-a${CHEVRON_SUFFIX}`)?.filter).toBeNull();
  });

  test("composes the edited waypoint with the tool-bus waypoint exclusions", () => {
    // The tool bus independently excludes wp-1 via setItineraryExclusions; arming an
    // edit on wp-x must drop BOTH from the point layer without the edit mutating the
    // tool-bus set: the two id sources compose under a single negated `in`.
    renderer.setItineraryExclusions({ segmentIds: [], waypointIds: ["wp-1"] });
    renderer.setEditedWaypoint("wp-x");

    const both = ["all", ["!", ["in", ["get", "waypoint_id"], ["literal", ["wp-1", "wp-x"]]]]];
    expect(fake.layers.get("point-a")?.filter).toEqual(both);

    // Clearing only the edit leaves the tool-bus exclusion intact: wp-1 stays dropped,
    // wp-x reappears, proof the edit never overwrote itineraryExclusions.waypointIds.
    renderer.setEditedWaypoint(null);
    const busOnly = ["all", ["!", ["in", ["get", "waypoint_id"], ["literal", ["wp-1"]]]]];
    expect(fake.layers.get("point-a")?.filter).toEqual(busOnly);
  });
});

describe("OverlayRenderer itinerary casing", () => {
  let fake: FakeMap;
  let events: FakeEvents;
  let renderer: OverlayRenderer;

  const CASING_ID = `line-a${ITINERARY_CASING_LAYER_SUFFIX}`;

  beforeEach(async () => {
    fake = new FakeMap();
    events = new FakeEvents();
    renderer = new OverlayRenderer(createMountayaMapDouble(asMap(fake)), asEvents(events));
    renderer.addTileSources([
      itinerarySource([casingLayer(CASING_ID), lineLayer("line-a"), pointLayer("point-a", 11, 22)]),
    ]);
    await settle(renderer);
  });

  test("grows no direction companion of its own", () => {
    // The casing draws the same geometry as the line above it, so a companion built
    // from it would lay a second flow and a second set of chevrons over every route.
    expect(fake.layers.get(`line-a${CHEVRON_SUFFIX}`)).toBeDefined();
    expect(fake.layers.get(`${CASING_ID}${CHEVRON_SUFFIX}`)).toBeUndefined();
    expect(fake.layers.get(`${CASING_ID}${FLOW_SUFFIX}`)).toBeUndefined();
  });

  test("keeps its white when the lines are tinted to a single segment color", () => {
    renderer.setItinerarySegmentColor("#ff8800");

    // Tinting the casing is the one write that would make it disappear: it exists
    // precisely to be the colour the route is not.
    expect(fake.layers.get("line-a")?.paint?.["line-color"]).toBe("#ff8800");
    expect(fake.layers.get(CASING_ID)?.paint?.["line-color"]).toBe("#ffffff");
  });

  test("dims and thickens with the line it haloes", () => {
    renderer.setItineraryEmphasis({ id: "seg-1", mode: "segment" });

    // Same stroke, same emphasis: a halo that stayed at full opacity while its line
    // dimmed would detach from what it is haloing.
    const casing = fake.layers.get(CASING_ID);
    expect(casing?.paint?.["line-opacity"]).toEqual(
      fake.layers.get("line-a")?.paint?.["line-opacity"],
    );
    // The width is thickened from the casing's OWN manifest base (7 in this fixture), not the
    // line's (4), so the border stays constant under a hover too.
    expect(casing?.paint?.["line-width"]).toEqual([
      "*",
      7,
      ["case", ["==", ["get", "segment_id"], "seg-1"], 1.75, 1],
    ]);
    expect(fake.layers.get("line-a")?.paint?.["line-width"]).toEqual([
      "*",
      4,
      ["case", ["==", ["get", "segment_id"], "seg-1"], 1.75, 1],
    ]);
  });

  test("takes the segment exclusion filter with the line", () => {
    renderer.setItineraryExclusions({ segmentIds: ["seg-9"], waypointIds: [] });

    const excluded = ["all", ["!", ["in", ["get", "segment_id"], ["literal", ["seg-9"]]]]];
    expect(fake.layers.get(CASING_ID)?.filter).toEqual(excluded);
  });

  test("hides under the segment being edited, and draws no ghost of its own", () => {
    renderer.setEditedSegment("seg-1");

    // The edited segment is drawn as a dashed ghost standing in for geometry the
    // draft overlay draws live; a solid white halo under a ghost reads as a second
    // route. And a dash drawn for the wider casing could never stay in phase with
    // the line's, because line-dasharray is measured in line widths.
    const casing = fake.layers.get(CASING_ID);
    expect(casing?.paint?.["line-opacity"]).toEqual([
      "case",
      ["==", ["get", "segment_id"], "seg-1"],
      0,
      expect.anything(),
    ]);
    expect(casing?.paint?.["line-dasharray"]).toBeUndefined();
    expect(fake.layers.has(`${CASING_ID}${EDIT_GHOST_SUFFIX}`)).toBe(false);
    expect(fake.layers.has(`line-a${EDIT_GHOST_SUFFIX}`)).toBe(true);
  });
});

describe("OverlayRenderer segment edit ghost", () => {
  let fake: FakeMap;
  let renderer: OverlayRenderer;

  const GHOST_ID = `line-a${EDIT_GHOST_SUFFIX}`;
  const EDITED = ["==", ["get", "segment_id"], "seg-1"];

  beforeEach(async () => {
    fake = new FakeMap();
    renderer = new OverlayRenderer(
      createMountayaMapDouble(asMap(fake)),
      asEvents(new FakeEvents()),
    );
    renderer.addTileSources([
      itinerarySource([lineLayer("line-a"), pointLayer("point-a", 11, 22)]),
    ]);
    await settle(renderer);
  });

  test("an edit never writes the dash of a drawn layer as a data expression", () => {
    // MapLibre parses a tile's dash buffers from the dash the layer holds at the time. A
    // drawn line whose dash turns from none into a per-feature `case` is drawn from buffers
    // that hold no dash until its tiles are parsed again, and every frame of that wait throws
    // from the renderer's dash uniforms. So no write may turn the dash of a layer that is
    // already drawn into one: the dash is drawn on a layer added with it.
    const writes = vi.spyOn(fake, "setPaintProperty");

    renderer.setEditedSegment("seg-1");
    renderer.setItineraryEmphasis({ id: "seg-2", mode: "segment" });
    renderer.setItinerarySegmentColor("#ff8800");
    renderer.setItineraryExclusions({ segmentIds: ["seg-9"], waypointIds: [] });
    renderer.setEditedSegment(null);

    expect(writes.mock.calls.filter(([, name]) => name === "line-dasharray")).toEqual([]);
    expect(fake.layers.get("line-a")?.paint?.["line-dasharray"]).toBeUndefined();
  });

  test("draws the segment under edit dashed on a layer of its own, and takes it off with the edit", () => {
    renderer.setEditedSegment("seg-1");

    expect(fake.layers.get(GHOST_ID)).toEqual({
      filter: EDITED,
      id: GHOST_ID,
      layout: {},
      maxzoom: 22,
      minzoom: 6,
      paint: {
        "line-color": "#ff0000",
        "line-dasharray": [2, 2],
        "line-opacity": 0.75,
        "line-width": 4,
      },
      source: "itinerary",
      "source-layer": ITINERARY_LINE_SOURCE_LAYER,
      type: "line",
    });
    // The ghost stands in for the segment, so the line draws every segment but that one.
    expect(fake.layers.get("line-a")?.paint?.["line-opacity"]).toEqual(["case", EDITED, 0, 1]);

    renderer.setEditedSegment(null);

    expect(fake.layers.has(GHOST_ID)).toBe(false);
    expect(fake.layers.get("line-a")?.paint?.["line-opacity"]).toBe(1);
  });

  test("an emphasis, a tint and an exclusion written during the edit reach the ghost in place", () => {
    renderer.setEditedSegment("seg-1");
    const adds = vi.spyOn(fake, "addLayer");

    renderer.setItineraryEmphasis({ id: "seg-1", mode: "segment" });
    renderer.setItinerarySegmentColor("#ff8800");
    renderer.setItineraryExclusions({ segmentIds: ["seg-9"], waypointIds: [] });

    // Written in place: a ghost added again would be parsed again, and drawn nothing meanwhile.
    expect(adds).not.toHaveBeenCalled();
    const ghost = fake.layers.get(GHOST_ID);
    expect(ghost?.paint?.["line-width"]).toEqual(fake.layers.get("line-a")?.paint?.["line-width"]);
    expect(ghost?.paint?.["line-color"]).toBe("#ff8800");
    expect(ghost?.filter).toEqual([
      "all",
      ["all", ["!", ["in", ["get", "segment_id"], ["literal", ["seg-9"]]]]],
      EDITED,
    ]);
  });

  test("removing the source during the edit takes the ghost off with it", async () => {
    renderer.setEditedSegment("seg-1");
    expect(fake.layers.has(GHOST_ID)).toBe(true);

    renderer.removeTileSources(["itinerary"]);
    await settle(renderer);

    // MapLibre refuses to remove a source a layer still draws from, and the manifest never
    // named the ghost, so the teardown reaches it by the line's id.
    expect(fake.layers.has(GHOST_ID)).toBe(false);
    expect(fake.sources.has("itinerary")).toBe(false);
  });
});

describe("OverlayRenderer restricted stretches", () => {
  let fake: FakeMap;
  let renderer: OverlayRenderer;

  const STRIPES = "line-a__road-access-stripe";
  const ICONS = "line-a__road-access-icon";
  const EDITED = ["==", ["get", "segment_id"], "seg-1"];

  /** The dashed line layer a source draws its provisional segments with, beside the solid one. */
  const dashedLayer = (id: string): TileSchema.TileLayer => ({
    ...lineLayer(id),
    paint: { "line-color": "#ff0000", "line-dasharray": [2, 2], "line-width": 4 },
  });

  beforeEach(async () => {
    fake = new FakeMap();
    renderer = new OverlayRenderer(
      createMountayaMapDouble(asMap(fake)),
      asEvents(new FakeEvents()),
    );
    renderer.addTileSources([
      itinerarySource([
        casingLayer(`line-a${ITINERARY_CASING_LAYER_SUFFIX}`),
        lineLayer("line-a"),
        dashedLayer("line-a-dashed"),
        pointLayer("point-a", 11, 22),
      ]),
    ]);
    await settle(renderer);
  });

  test("draws one stripe and one icon layer per source, over its restriction source-layer", () => {
    const stripes = fake.layers.get(STRIPES);
    const icons = fake.layers.get(ICONS);

    // The stripes bind the line's own vector source, on the source-layer no specification
    // declares a layer for, and take its width and zoom bounds.
    expect(stripes?.type).toBe("line");
    expect(stripes?.source).toBe("itinerary");
    expect(stripes?.["source-layer"]).toBe(ITINERARY_RESTRICTION_SOURCE_LAYER);
    expect(stripes?.minzoom).toBe(6);
    expect(stripes?.maxzoom).toBe(22);
    // The icons appear with the waypoints, as the chevrons do.
    expect(icons?.type).toBe("symbol");
    expect(icons?.["source-layer"]).toBe(ITINERARY_RESTRICTION_SOURCE_LAYER);
    expect(icons?.minzoom).toBe(11);
    // One pair, beside the first line that is no casing: a pair per line layer would draw every
    // stretch twice, once for the solid line and once for the dashed one.
    const restrictionLayers = [...fake.layers.values()].filter(
      (layer) => layer["source-layer"] === ITINERARY_RESTRICTION_SOURCE_LAYER,
    );
    expect(restrictionLayers.map((layer) => layer.id)).toEqual([STRIPES, ICONS]);
  });

  test("an emphasis dims and thickens the stretches with the segments they mark", () => {
    renderer.setItineraryEmphasis({ id: "seg-2", mode: "segment" });

    const focus = ["case", ["==", ["get", "segment_id"], "seg-2"], 1, 0.25];
    expect(fake.layers.get(STRIPES)?.paint?.["line-opacity"]).toEqual([
      "*",
      focus,
      ROAD_ACCESS_STRIPE_OPACITY,
    ]);
    expect(fake.layers.get(STRIPES)?.paint?.["line-width"]).toEqual(
      fake.layers.get("line-a")?.paint?.["line-width"],
    );
    expect(fake.layers.get(ICONS)?.paint?.["icon-opacity"]).toEqual(focus);
  });

  test("an exclusion filters the excluded segment's stretches off both layers", () => {
    renderer.setItineraryExclusions({ segmentIds: ["seg-9"], waypointIds: [] });

    const excluded = ["all", ["!", ["in", ["get", "segment_id"], ["literal", ["seg-9"]]]]];
    expect(fake.layers.get(STRIPES)?.filter).toEqual(excluded);
    expect(fake.layers.get(ICONS)?.filter).toEqual(excluded);

    renderer.setItineraryExclusions({ segmentIds: [], waypointIds: [] });
    expect(fake.layers.get(STRIPES)?.filter).toBeNull();
  });

  test("a segment under edit hides its saved stretches, and they come back with the edit's end", () => {
    renderer.setEditedSegment("seg-1");

    // The live edit stripes the draft route; saved stripes left under it would mark a line the
    // edit may already have moved off.
    expect(fake.layers.get(STRIPES)?.paint?.["line-opacity"]).toEqual([
      "*",
      ["case", EDITED, 0, 1],
      ROAD_ACCESS_STRIPE_OPACITY,
    ]);
    expect(fake.layers.get(ICONS)?.paint?.["icon-opacity"]).toEqual(["case", EDITED, 0, 1]);

    renderer.reapplyItineraryPaint();
    renderer.setEditedSegment(null);

    expect(fake.layers.get(STRIPES)?.paint?.["line-opacity"]).toEqual([
      "*",
      1,
      ROAD_ACCESS_STRIPE_OPACITY,
    ]);
    expect(fake.layers.get(ICONS)?.paint?.["icon-opacity"]).toBe(1);
  });

  test("an emphasis written during an edit keeps the edited segment's stretches hidden", () => {
    renderer.setEditedSegment("seg-1");
    renderer.setItineraryEmphasis({ id: "itinerary-1", mode: "itinerary" });

    expect(fake.layers.get(ICONS)?.paint?.["icon-opacity"]).toEqual([
      "case",
      EDITED,
      0,
      ["case", ["==", ["get", "itinerary_id"], "itinerary-1"], 1, 0.25],
    ]);
  });

  test("the stripes band over the lines and the icons with the points", async () => {
    const map = new FakeMap();
    const double = createMountayaMapDouble(asMap(map));
    const adds = vi.spyOn(double, "addLayer");
    const ranked = new OverlayRenderer(double, asEvents(new FakeEvents()));
    ranked.addTileSources([itinerarySource([lineLayer("line-a"), pointLayer("point-a", 11, 22)])]);
    await settle(ranked);

    const rankOf = (id: string) => adds.mock.calls.find(([spec]) => spec.id === id)?.[1];
    // Over the line they mark, under the chevrons; and a warning is a symbol that must not be
    // the one giving way to a chevron, so it is stacked with the points, above them.
    expect(rankOf(STRIPES)).toBe(LayerRank.ITINERARY_RESTRICTION);
    expect(rankOf(ICONS)).toBe(LayerRank.ITINERARY_POINT);
  });

  test("a stretch the map drew and the style refused is not asked of the style again", async () => {
    const map = new FakeMap();
    const double = createMountayaMapDouble(asMap(map));
    const mount = double.setSpecification.bind(double);
    // The map lists the stripes among the layers it drew, as a map that draws a source's
    // stretches itself does, and the style holds none of them: the style refused them.
    vi.spyOn(double, "setSpecification").mockImplementation((name, specification, options = {}) =>
      mount(name, specification, {
        ...options,
        onMounted: (drawn) =>
          options.onMounted?.({ ...drawn, layerIds: [...drawn.layerIds, STRIPES] }),
      }),
    );
    const adds = vi.spyOn(double, "addLayer");
    const refused = new OverlayRenderer(double, asEvents(new FakeEvents()));
    refused.addTileSources([itinerarySource([lineLayer("line-a"), pointLayer("point-a", 11, 22)])]);
    await settle(refused);

    const asked = adds.mock.calls.map(([spec]) => spec.id);
    // The refusal reached the map's `error` once, and asking again would report it twice.
    expect(asked).not.toContain(STRIPES);
    // The icons the map did not draw are drawn here, as they are for a map that draws none.
    expect(asked).toContain(ICONS);
  });

  test("hiding the stretches hides both layers in place, and showing them draws them again", () => {
    renderer.setAccessRestrictionsVisibility(false);

    expect(fake.layers.get(STRIPES)?.layout?.visibility).toBe("none");
    expect(fake.layers.get(ICONS)?.layout?.visibility).toBe("none");
    // Hidden rather than removed: showing them again fetches nothing.
    expect(fake.layers.has(STRIPES)).toBe(true);

    renderer.setAccessRestrictionsVisibility(true);

    expect(fake.layers.get(STRIPES)?.layout?.visibility).toBe("visible");
    expect(fake.layers.get(ICONS)?.layout?.visibility).toBe("visible");
  });

  test("stretches drawn after they were hidden are drawn hidden, as a base-map switch draws them again", async () => {
    const map = new FakeMap();
    const hidden = new OverlayRenderer(
      createMountayaMapDouble(asMap(map)),
      asEvents(new FakeEvents()),
    );
    hidden.setAccessRestrictionsVisibility(false);
    hidden.addTileSources([itinerarySource([lineLayer("line-a"), pointLayer("point-a", 11, 22)])]);
    await settle(hidden);

    expect(map.layers.get(STRIPES)?.layout?.visibility).toBe("none");
    expect(map.layers.get(ICONS)?.layout?.visibility).toBe("none");
    // The route itself is no part of the choice.
    expect(map.layers.get("line-a")?.layout?.visibility).toBeUndefined();
  });

  test("removing the source takes the stretches off before the source they bind", async () => {
    renderer.removeTileSources(["itinerary"]);
    await settle(renderer);

    expect(fake.layers.has(STRIPES)).toBe(false);
    expect(fake.layers.has(ICONS)).toBe(false);
    expect(fake.sources.has("itinerary")).toBe(false);
    expect(fake.firedEvents).toEqual([]);
  });
});

/**
 * EaseRecordingMap is the fake map that also records, for every paint value written, the
 * transition the layer held for that property when the value landed. MapLibre reads the
 * transition at the write, so a value written before its `-transition` is eased whatever is
 * written after it.
 */
class EaseRecordingMap extends FakeMap {
  readonly writes: Array<{ eased: unknown; layerId: string; name: string }> = [];

  override setPaintProperty(layerId: string, name: string, value: unknown): void {
    if (!name.endsWith("-transition")) {
      this.writes.push({
        eased: this.layers.get(layerId)?.paint?.[`${name}-transition`],
        layerId,
        name,
      });
    }

    super.setPaintProperty(layerId, name, value);
  }
}

describe("OverlayRenderer itinerary emphasis paints in one frame", () => {
  // MapLibre draws the line layers into the 3D relief's drape and draws the drape again on the
  // frame a style change lands, on no later frame of a paint transition: a line eased from full
  // strength to a dim stays drawn at full strength while the points, drawn over the drape, dim.
  // So a value an itinerary or a zone fold writes is written under no transition at all.
  const instant = { delay: 0, duration: 0 };
  // What the emphasis, edit, restriction, tint and zone time folds write.
  const folded = new Set([
    "circle-opacity",
    "fill-opacity",
    "icon-opacity",
    "line-color",
    "line-opacity",
    "line-width",
  ]);

  let fake: EaseRecordingMap;
  let renderer: OverlayRenderer;

  /** The layers each written to, and the writes made under any transition other than none. */
  const writesSince = (from: number) => {
    const writes = fake.writes.slice(from).filter((write) => folded.has(write.name));

    return {
      eased: writes.filter((write) => JSON.stringify(write.eased) !== JSON.stringify(instant)),
      layers: new Set(writes.map((write) => write.layerId)),
    };
  };

  beforeEach(async () => {
    fake = new EaseRecordingMap();
    renderer = new OverlayRenderer(
      createMountayaMapDouble(asMap(fake)),
      asEvents(new FakeEvents()),
    );
    renderer.addTileSources([
      itinerarySource([
        casingLayer(`line-a${ITINERARY_CASING_LAYER_SUFFIX}`),
        lineLayer("line-a"),
        pointLayer("point-a", 11, 22),
      ]),
    ]);
    await settle(renderer);
  });

  test("a dim over a map at full strength writes the lines, the casing, the points and their companions with no ease", () => {
    const from = fake.writes.length;

    renderer.setItineraryEmphasis({ mode: "dimAll" });

    const { eased, layers } = writesSince(from);
    expect(eased).toEqual([]);
    expect(layers).toEqual(
      new Set([
        `line-a${ITINERARY_CASING_LAYER_SUFFIX}`,
        "line-a",
        `line-a${CHEVRON_SUFFIX}`,
        "point-a",
        "line-a__road-access-stripe",
        "line-a__road-access-icon",
      ]),
    );
    expect(fake.layers.get("line-a")?.paint?.["line-opacity"]).toBe(0.25);
    expect(fake.layers.get("point-a")?.paint?.["icon-opacity"]).toBe(0.25);
  });

  test.each<ItineraryEmphasis>([
    { mode: "none" },
    { id: "itinerary-1", mode: "itinerary" },
    { id: "seg-1", mode: "segment" },
    { ids: ["seg-1", "seg-2"], mode: "segments" },
    { id: "wp-1", mode: "waypoint" },
  ])("an emphasis of mode $mode is written with no ease, from a dim and back", (emphasis) => {
    renderer.setItineraryEmphasis({ mode: "dimAll" });
    const from = fake.writes.length;

    renderer.setItineraryEmphasis(emphasis);
    renderer.setItineraryEmphasis({ mode: "dimAll" });

    expect(writesSince(from).eased).toEqual([]);
  });

  test("an edit's de-emphasis, its ghost and an emphasis written during it land with no ease", () => {
    const from = fake.writes.length;

    renderer.setEditedSegment("seg-1");
    renderer.setItineraryEmphasis({ id: "seg-1", mode: "segment" });
    renderer.setEditedSegment(null);

    const { eased, layers } = writesSince(from);
    expect(eased).toEqual([]);
    // The ghost's width is written in place once the emphasis changes during the edit.
    expect(layers.has(`line-a${EDIT_GHOST_SUFFIX}`)).toBe(true);
  });

  test("a tint, the ghost it reaches in place and its clearing are written with no ease", () => {
    const from = fake.writes.length;

    renderer.setItinerarySegmentColor("#ff8800");
    renderer.setEditedSegment("seg-1");
    renderer.setItinerarySegmentColor("#00aa55");
    renderer.setItinerarySegmentColor(null);

    const colors = fake.writes.slice(from).filter((write) => write.name === "line-color");
    expect(
      colors.filter((write) => JSON.stringify(write.eased) !== JSON.stringify(instant)),
    ).toEqual([]);
    // The line takes the tint, and the ghost standing during the edit takes it in place.
    expect(new Set(colors.map((write) => write.layerId))).toEqual(
      new Set(["line-a", `line-a${EDIT_GHOST_SUFFIX}`]),
    );
    // Cleared, the line is back on the manifest's own colour, which lands at once too.
    expect(fake.layers.get("line-a")?.paint?.["line-color"]).toBe("#ff0000");
  });

  test("a zone's base opacity is written with no ease, on its mount and on the clock's tick", async () => {
    const from = fake.writes.length;

    renderer.addTileSources([zoneFillSource()]);
    await settle(renderer);
    renderer.setZoneTimeReference(1_700_000_000);

    const opacities = fake.writes.slice(from).filter((write) => write.name === "fill-opacity");
    // The mount and the tick each write it: a stale manifest opacity eased toward the base
    // would stay drawn in the drape as it was, an opaque zone among them.
    expect(opacities.length).toBeGreaterThanOrEqual(2);
    expect(new Set(opacities.map((write) => write.layerId))).toEqual(new Set(["zone-fills"]));
    expect(writesSince(from).eased).toEqual([]);
  });

  test("the layers a base-map switch draws again take the emphasis with no ease", async () => {
    renderer.setItineraryEmphasis({ mode: "dimAll" });
    const from = fake.writes.length;

    // A source that comes back under its id is drawn again from its manifest, with every fold
    // written onto the fresh layers.
    renderer.removeTileSources(["itinerary"]);
    renderer.addTileSources([
      itinerarySource([lineLayer("line-a"), pointLayer("point-a", 11, 22)]),
    ]);
    await settle(renderer);

    const { eased, layers } = writesSince(from);
    expect(eased).toEqual([]);
    expect(layers.has("line-a")).toBe(true);
    expect(fake.layers.get("line-a")?.paint?.["line-opacity"]).toBe(0.25);
  });
});

describe("OverlayRenderer missing-image resolver", () => {
  test("hands the map a promise that settles once the sprite it asked for is registered", async () => {
    const fake = new FakeMap();
    const events = new FakeEvents();
    new OverlayRenderer(createMountayaMapDouble(asMap(fake)), asEvents(events));
    const resolver = events.setMissingImageResolver.mock.calls[0]?.[0];
    if (!resolver) {
      throw new Error("expected the renderer to install a missing-image resolver");
    }

    // A waypoint color outside the prebaked palette, so the sprite has to be rasterized on
    // demand. MapLibre awaits what the resolver returns before it lays the marker out, so a
    // resolver that returns before the sprite exists has the marker laid out without it.
    await resolver("section-icon-hut-e8590c");

    expect(fake.images.has("section-icon-hut-e8590c")).toBe(true);
  });
});
