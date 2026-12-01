import type { FeatureCollection, Point, Polygon } from "geojson";
import type { AddLayerObject, FilterSpecification, Map as MapLibreMap } from "maplibre-gl";
import { beforeEach, describe, expect, test, vi } from "vite-plus/test";

import type { MapEventEngine } from "../../compose/engines/events.js";
import { LayerRank } from "../../layers/rules/order.js";
import { ZoneBadgeEngine, type ZoneBadgeTarget } from "./zoneBadges.js";

// A flat, north-up camera, written out here so the fake answers `unproject` as a renderer does
// without borrowing the arithmetic of the module under test.
const TILE_PX = 512;
const worldX = (lng: number): number => lng / 360 + 0.5;
const worldY = (lat: number): number =>
  0.5 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / (2 * Math.PI);
const lngOf = (x: number): number => (x - 0.5) * 360;
const latOf = (y: number): number =>
  (360 / Math.PI) * Math.atan(Math.exp((0.5 - y) * 2 * Math.PI)) - 90;

/** One source of the fake: what it was added with, and every document written to it since. */
interface FakeSource {
  readonly setData: (data: FeatureCollection<Point>) => void;
  readonly spec: { readonly data: FeatureCollection<Point>; readonly type: string };
  readonly written: FeatureCollection<Point>[];
}

/** What a pass asked the renderer for. */
interface FakeQuery {
  readonly filter?: FilterSpecification;
  readonly layers?: readonly string[];
  readonly validate?: boolean;
}

/**
 * FakeMap models the slice of a MapLibre map the engine drives: the style's layers and sources,
 * the features a query of the screen answers, a camera to unproject the screen's corners with,
 * and whether a source's tiles are all in.
 */
class FakeMap {
  readonly layers = new Map<string, AddLayerObject>();
  readonly sources = new Map<string, FakeSource>();
  readonly queries: FakeQuery[] = [];
  readonly triggerRepaint = vi.fn();
  features: { geometry: Polygon; properties: Record<string, unknown> | null }[] = [];
  loaded = true;
  center: [number, number] = [7.008, 46.003];
  zoom = 13.3;
  width = 800;
  height = 600;
  /** When set, every corner unprojects to this one place: a view the corners do not outline. */
  collapsed: [number, number] | null = null;

  /** The visibility each layer was set to, by id: a layer with none stated is visible. */
  readonly visibility = new Map<string, "none" | "visible">();

  getLayer(id: string): (AddLayerObject & { visibility?: "none" | "visible" }) | undefined {
    const layer = this.layers.get(id);

    return layer === undefined ? undefined : { ...layer, visibility: this.visibility.get(id) };
  }

  addLayer(layer: AddLayerObject): void {
    this.layers.set(layer.id, layer);
  }

  removeLayer(id: string): void {
    this.layers.delete(id);
  }

  getSource(id: string): FakeSource | undefined {
    return this.sources.get(id);
  }

  /**
   * Whether the style is a new one still loading, as it is between a base-map switch's
   * `setStyle` and its `style.load`: MapLibre refuses a source added or removed then.
   */
  styleLoading = false;

  addSource(id: string, spec: FakeSource["spec"]): void {
    this.refuseWhileLoading();
    const written: FeatureCollection<Point>[] = [];
    this.sources.set(id, { setData: (data) => written.push(data), spec, written });
  }

  removeSource(id: string): void {
    this.refuseWhileLoading();
    this.sources.delete(id);
  }

  private refuseWhileLoading(): void {
    if (this.styleLoading) {
      throw new Error("Style is not done loading.");
    }
  }

  /** switchStyle stands in for a base-map switch on its way: a new style, empty and loading. */
  switchStyle(): void {
    this.styleLoading = true;
    this.sources.clear();
    this.layers.clear();
  }

  /** loadStyle ends the switch: the new style holds the zones' source and layer again. */
  loadStyle(): void {
    this.styleLoading = false;
    this.addSource("zones", { data: { features: [], type: "FeatureCollection" }, type: "vector" });
    this.addLayer({ id: "zone-fills", source: "zones", type: "fill" });
  }

  isSourceLoaded(): boolean {
    return this.loaded;
  }

  getCanvas(): { clientHeight: number; clientWidth: number } {
    return { clientHeight: this.height, clientWidth: this.width };
  }

  queryRenderedFeatures(query: FakeQuery): FakeMap["features"] {
    this.queries.push(query);

    return this.features;
  }

  private get scale(): number {
    return TILE_PX * 2 ** this.zoom;
  }

  /**
   * A cone of relief under the middle of the screen, or null for flat ground: a place is drawn
   * `lift` pixels higher at the middle, and less the further it stands from it, down to none at
   * `radius` pixels and beyond. Its slope stays under one, so no pixel shows two places.
   */
  relief: { lift: number; radius: number } | null = null;

  /** How much the relief is exaggerated, as the terrain states it. */
  exaggeration = 1;

  getTerrain(): { exaggeration: number; source: string } | null {
    return this.relief === null ? null : { exaggeration: this.exaggeration, source: "relief" };
  }

  /** How many pixels the relief lifts a place flat ground draws at a pixel. */
  private liftAt([x, y]: [number, number]): number {
    if (this.relief === null) {
      return 0;
    }

    const distance = Math.hypot(x - this.width / 2, y - this.height / 2);

    return this.relief.lift * Math.max(0, 1 - distance / this.relief.radius);
  }

  /** Where flat ground draws a place, in pixels of the screen. */
  private flatAt([lng, lat]: readonly number[]): [number, number] {
    return [
      (worldX(lng ?? 0) - worldX(this.center[0])) * this.scale + this.width / 2,
      (worldY(lat ?? 0) - worldY(this.center[1])) * this.scale + this.height / 2,
    ];
  }

  unproject([x, y]: [number, number]): { lat: number; lng: number } {
    if (this.collapsed) {
      return { lat: this.collapsed[1], lng: this.collapsed[0] };
    }

    // The flat pixel whose place the relief lifts onto this one.
    let flat: [number, number] = [x, y];
    for (let step = 0; step < 60; step += 1) {
      flat = [x, y + this.liftAt(flat)];
    }

    return {
      lat: latOf((worldY(this.center[1]) * this.scale + flat[1] - this.height / 2) / this.scale),
      lng: lngOf((worldX(this.center[0]) * this.scale + flat[0] - this.width / 2) / this.scale),
    };
  }

  project(lngLat: readonly number[]): { x: number; y: number } {
    const [x, y] = this.drawnAt(lngLat);

    return { x, y };
  }

  /** Where the screen draws a place, relief included, in pixels. */
  drawnAt(lngLat: readonly number[]): [number, number] {
    const flat = this.flatAt(lngLat);

    return [flat[0], flat[1] - this.liftAt(flat)];
  }

  getBounds(): {
    getEast: () => number;
    getNorth: () => number;
    getSouth: () => number;
    getWest: () => number;
  } {
    const collapsed = this.collapsed;
    this.collapsed = null;
    const topLeft = this.unproject([0, 0]);
    const bottomRight = this.unproject([this.width, this.height]);
    this.collapsed = collapsed;

    return {
      getEast: () => bottomRight.lng,
      getNorth: () => topLeft.lat,
      getSouth: () => bottomRight.lat,
      getWest: () => topLeft.lng,
    };
  }

  /** boxOn writes one piece of a zone as the screen rectangle it covers under the camera. */
  boxOn(id: string, left: number, top: number, right: number, bottom: number): void {
    const corner = (x: number, y: number): [number, number] => {
      const { lat, lng } = this.unproject([x, y]);

      return [lng, lat];
    };
    this.features.push({
      geometry: {
        coordinates: [
          [
            corner(left, top),
            corner(right, top),
            corner(right, bottom),
            corner(left, bottom),
            corner(left, top),
          ],
        ],
        type: "Polygon",
      },
      properties: { id },
    });
  }
}

/** FakeEvents holds the listeners the engine attaches, so a test fires the renderer's events. */
class FakeEvents {
  readonly listeners = new Map<string, Set<(event: unknown) => void>>();

  on(type: string, listener: (event: unknown) => void): () => void {
    const held = this.listeners.get(type) ?? new Set();
    this.listeners.set(type, held);
    held.add(listener);

    return () => {
      held.delete(listener);
    };
  }

  fire(type: string, event: unknown = {}): void {
    for (const listener of [...(this.listeners.get(type) ?? [])]) {
      listener(event);
    }
  }

  get attached(): number {
    return [...this.listeners.values()].reduce((count, held) => count + held.size, 0);
  }

  /** Whether a base-map switch is on its way: work asked for the style waits for the new one. */
  reloading = false;

  private readonly held: (() => void)[] = [];

  afterStyleLoad(fn: () => void): void {
    if (this.letGo) {
      return;
    }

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

  /** Whether the engine is let go of: it runs nothing it is asked to after that. */
  letGo = false;
}

const BADGE_SOURCE = "zone-clock-badges";
const BADGE_LAYER = "zone-clock-badges-icon";
const FILTER: FilterSpecification = ["!", ["has", "active"]];
const zonesTarget: ZoneBadgeTarget = {
  filter: FILTER,
  layerIds: ["zone-fills"],
  sourceIds: ["zones"],
};

describe("ZoneBadgeEngine", () => {
  let fake: FakeMap;
  let events: FakeEvents;
  let ranks: Map<string, number>;
  let engine: ZoneBadgeEngine;

  /** The document the badge source holds: the last one written, or the one it was added with. */
  const drawn = (): FeatureCollection<Point> | undefined => {
    const source = fake.sources.get(BADGE_SOURCE);

    return source?.written[source.written.length - 1] ?? source?.spec.data;
  };

  /** Where the badge of a zone is drawn on the fake's screen. */
  const badgeOn = (id: string): [number, number] => {
    const feature = drawn()?.features.find((badge) => badge.properties?.id === id);
    if (!feature) {
      throw new Error(`zone ${id} has no badge`);
    }

    return fake.drawnAt(feature.geometry.coordinates);
  };

  const writes = (): number => fake.sources.get(BADGE_SOURCE)?.written.length ?? 0;

  beforeEach(() => {
    // A clock that stands still: a frame places every zone, whatever the machine running the
    // suite. The cases about a frame's budget move it themselves.
    vi.stubGlobal("performance", { now: () => 0 });
    fake = new FakeMap();
    events = new FakeEvents();
    ranks = new Map();
    // The zone source and the layer the badges are read off, so a pass finds both in the style.
    fake.addSource("zones", { data: { features: [], type: "FeatureCollection" }, type: "vector" });
    fake.addLayer({ id: "zone-fills", source: "zones", type: "fill" });
    engine = new ZoneBadgeEngine(
      fake as unknown as MapLibreMap,
      {
        addLayerOrdered: (layer, rank) => {
          fake.addLayer(layer);
          ranks.set(layer.id, rank);
        },
        forgetLayerRank: (id) => {
          fake.removeLayer(id);
          ranks.delete(id);
        },
      },
      events as unknown as MapEventEngine,
    );
  });

  test("attaches no listener and draws nothing until it is given zone layers", () => {
    expect(events.attached).toBe(0);
    expect(fake.sources.has(BADGE_SOURCE)).toBe(false);
    expect(fake.layers.has(BADGE_LAYER)).toBe(false);
  });

  test("draws the badges on one source of its own, in one symbol layer above every zone layer", () => {
    engine.draw(zonesTarget);

    expect(fake.sources.get(BADGE_SOURCE)?.spec.type).toBe("geojson");
    expect(fake.layers.get(BADGE_LAYER)).toMatchObject({
      layout: { "icon-allow-overlap": true, "icon-image": "zone-clock" },
      source: BADGE_SOURCE,
      type: "symbol",
    });
    // No source-layer: the badge is a point of its own, never a symbol laid out per tile piece.
    expect(fake.layers.get(BADGE_LAYER)).not.toHaveProperty("source-layer");
    expect(ranks.get(BADGE_LAYER)).toBeGreaterThan(LayerRank.ZONE);
    expect(ranks.get(BADGE_LAYER)).toBeLessThan(LayerRank.ITINERARY_LINE);
  });

  test("places the badges in the frame after it is asked, never in the call", () => {
    fake.boxOn("a", 100, 100, 700, 500);
    engine.draw(zonesTarget);

    expect(fake.queries).toEqual([]);
    expect(fake.triggerRepaint).toHaveBeenCalled();

    events.fire("render");

    expect(fake.queries).toEqual([{ filter: FILTER, layers: ["zone-fills"], validate: false }]);
    expect(drawn()?.features).toHaveLength(1);
    const [x, y] = badgeOn("a");
    expect(Math.abs(x - 400)).toBeLessThan(8);
    expect(Math.abs(y - 300)).toBeLessThan(8);
  });

  test("draws one badge for a zone in several tile pieces, and one per zone", () => {
    fake.boxOn("a", -500, -500, 300, 1100);
    fake.boxOn("a", 300, -500, 1300, 1100);
    fake.boxOn("b", 600, 400, 760, 560);
    engine.draw(zonesTarget);
    events.fire("render");

    expect(drawn()?.features.map((badge) => badge.properties?.id)).toEqual(["a", "b"]);
  });

  test("runs one pass a frame however many zone tiles arrived in it, and none in a frame nothing asked for", () => {
    engine.draw(zonesTarget);
    events.fire("render");
    fake.queries.length = 0;

    for (let tile = 0; tile < 5; tile += 1) {
      events.fire("sourcedata", { sourceId: "zones" });
    }
    events.fire("render");
    expect(fake.queries).toHaveLength(1);

    events.fire("render");
    events.fire("render");
    expect(fake.queries).toHaveLength(1);
  });

  test("runs no pass in a frame for the data of a source that is no zones', its own included", () => {
    engine.draw(zonesTarget);
    events.fire("render");
    fake.queries.length = 0;

    events.fire("sourcedata", { sourceId: "base-map" });
    events.fire("sourcedata", { sourceId: BADGE_SOURCE });
    events.fire("render");

    expect(fake.queries).toEqual([]);
  });

  test("places again once the camera comes to rest", () => {
    engine.draw(zonesTarget);
    events.fire("render");
    fake.queries.length = 0;

    events.fire("moveend");
    events.fire("render");

    expect(fake.queries).toHaveLength(1);
  });

  test("reads the zones under the newest filter", () => {
    const next: FilterSpecification = ["!=", ["get", "id"], "edited"];
    engine.draw(zonesTarget);
    events.fire("render");

    engine.draw({ ...zonesTarget, filter: next });
    events.fire("render");

    expect(fake.queries[fake.queries.length - 1]?.filter).toEqual(next);
  });

  test("runs no pass for another source's data, as a draw tool writes its own at every frame of a drag", () => {
    fake.boxOn("a", 100, 100, 700, 500);
    engine.draw(zonesTarget);
    events.fire("render");
    expect(fake.queries).toHaveLength(1);

    // A drag: the draw tool's source takes new data, the map draws it and goes idle, again and
    // again. Nothing the zones show changes, so nothing is read.
    for (let frame = 0; frame < 5; frame += 1) {
      events.fire("sourcedata", { sourceId: "td-polygon" });
      events.fire("styledata");
      events.fire("render");
      events.fire("idle");
    }

    expect(fake.queries).toHaveLength(1);
    expect(writes()).toBe(1);
  });

  test("reads the zones again in the frame a zone layer is hidden or shown, before the map can go idle", () => {
    fake.boxOn("a", 100, 100, 700, 500);
    engine.draw(zonesTarget);
    events.fire("render");
    expect(fake.queries).toHaveLength(1);

    fake.visibility.set("zone-fills", "none");
    events.fire("render");
    expect(fake.queries).toHaveLength(2);

    // Nothing changed since: no pass.
    events.fire("render");
    expect(fake.queries).toHaveLength(2);

    fake.visibility.set("zone-fills", "visible");
    events.fire("render");
    expect(fake.queries).toHaveLength(3);
  });

  test("writes the source only when a badge moved, so an idle map stays idle", () => {
    fake.boxOn("a", 100, 100, 700, 500);
    engine.draw(zonesTarget);
    events.fire("render");
    expect(writes()).toBe(1);

    events.fire("render");
    events.fire("idle");
    events.fire("moveend");
    events.fire("render");

    expect(writes()).toBe(1);
  });

  test("keeps a badge where it is through a pan that leaves it on screen", () => {
    fake.boxOn("a", 100, 100, 700, 500);
    engine.draw(zonesTarget);
    events.fire("render");
    const before = drawn();

    const { lat, lng } = fake.unproject([520, 360]);
    fake.center = [lng, lat];
    events.fire("moveend");
    events.fire("render");

    expect(drawn()).toBe(before);
    expect(writes()).toBe(1);
  });

  test("places a badge again once a pan carries it off the screen while its zone still shows", () => {
    fake.boxOn("a", -3000, -3000, 3800, 3600);
    engine.draw(zonesTarget);
    events.fire("render");

    const { lat, lng } = fake.unproject([1300, 300]);
    fake.center = [lng, lat];
    events.fire("moveend");
    events.fire("render");

    const [x, y] = badgeOn("a");
    expect(Math.abs(x - 400)).toBeLessThan(8);
    expect(Math.abs(y - 300)).toBeLessThan(8);
  });

  test("keeps the badge placed from the first tile to arrive while the rest of its zone arrives", () => {
    fake.loaded = false;
    fake.boxOn("a", 0, 0, 200, 150);
    engine.draw(zonesTarget);
    events.fire("render");
    const stood = drawn()?.features[0]?.geometry.coordinates;
    expect(badgeOn("a")[0]).toBeLessThan(200);

    // Every tile more is a pass, and none of them places the badge again while it stays on its
    // zone and on screen: a long search would otherwise run again at each tile.
    fake.boxOn("a", 200, 0, 800, 600);
    events.fire("sourcedata", { sourceId: "zones" });
    events.fire("render");
    fake.loaded = true;
    events.fire("sourcedata", { sourceId: "zones" });
    events.fire("render");

    expect(drawn()?.features[0]?.geometry.coordinates).toEqual(stood);
    expect(writes()).toBe(1);
  });

  test("carries the zones a frame's budget leaves to the next frame, and ends with one badge per zone", () => {
    // Every reading of the clock is three milliseconds after the last: a frame places two zones.
    let clock = 0;
    vi.stubGlobal("performance", {
      now: () => {
        clock += 3;

        return clock;
      },
    });
    for (const [index, left] of [60, 200, 340, 480, 620].entries()) {
      fake.boxOn(`zone-${index}`, left, 100, left + 100, 500);
    }
    engine.draw(zonesTarget);
    const asked = fake.triggerRepaint.mock.calls.length;

    events.fire("render");
    expect(drawn()?.features).toHaveLength(2);
    // The next frame is asked of the renderer, and the badges placed so far are written: a source
    // with data on its way is what keeps the renderer from going idle with zones left to place.
    expect(fake.triggerRepaint.mock.calls.length).toBeGreaterThan(asked);
    expect(writes()).toBe(1);

    events.fire("render");
    expect(drawn()?.features).toHaveLength(4);
    expect(writes()).toBe(2);

    events.fire("render");
    expect(drawn()?.features.map((badge) => badge.properties?.id)).toEqual([
      "zone-0",
      "zone-1",
      "zone-2",
      "zone-3",
      "zone-4",
    ]);
    // The carried frames read the zones the pass began with, and ask the renderer nothing again.
    expect(fake.queries).toHaveLength(1);

    // Done: the next frame neither reads nor writes.
    const settledRepaints = fake.triggerRepaint.mock.calls.length;
    events.fire("render");
    expect(fake.queries).toHaveLength(1);
    expect(writes()).toBe(3);
    expect(fake.triggerRepaint.mock.calls.length).toBe(settledRepaints);
  });

  test("starts the pass again from the zones on screen when the camera comes to rest while a pass is carried", () => {
    let clock = 0;
    vi.stubGlobal("performance", {
      now: () => {
        clock += 3;

        return clock;
      },
    });
    for (const [index, left] of [60, 200, 340, 480, 620].entries()) {
      fake.boxOn(`zone-${index}`, left, 100, left + 100, 500);
    }
    engine.draw(zonesTarget);
    events.fire("render");
    expect(drawn()?.features).toHaveLength(2);

    events.fire("moveend");
    events.fire("render");
    events.fire("render");

    // A query for the pass begun at rest; the zones placed before stand, and the rest are placed.
    expect(fake.queries).toHaveLength(2);
    expect(drawn()?.features).toHaveLength(5);
  });

  test("draws a badge back where it stood once its zone's tiles have been fetched again", () => {
    // A zone wider than the screen: where a badge placed afresh stands depends on the camera.
    fake.boxOn("a", -3000, -3000, 3800, 3600);
    engine.draw(zonesTarget);
    events.fire("render");
    const stood = drawn()?.features[0]?.geometry.coordinates;

    // Moved, so a badge placed afresh would stand elsewhere, then the tiles are fetched again:
    // the zone leaves the screen for as long as that takes.
    const { lat, lng } = fake.unproject([450, 330]);
    fake.center = [lng, lat];
    const pieces = fake.features;
    fake.features = [];
    fake.loaded = false;
    events.fire("sourcedata", { sourceId: "zones" });
    events.fire("render");
    expect(drawn()?.features).toEqual([]);

    fake.features = pieces;
    fake.loaded = true;
    events.fire("sourcedata", { sourceId: "zones" });
    events.fire("render");

    expect(drawn()?.features[0]?.geometry.coordinates).toEqual(stood);
  });

  test("forgets the badge of a zone that is gone once the tiles are in", () => {
    // A zone wider than the screen: where a badge placed afresh stands depends on the camera.
    fake.boxOn("a", -3000, -3000, 3800, 3600);
    engine.draw(zonesTarget);
    events.fire("render");
    const stood = drawn()?.features[0]?.geometry.coordinates;

    const pieces = fake.features;
    fake.features = [];
    events.fire("sourcedata", { sourceId: "zones" });
    events.fire("render");
    expect(drawn()?.features).toEqual([]);

    // Back under a camera that has moved: it is a zone newly on screen, placed afresh.
    const { lat, lng } = fake.unproject([450, 330]);
    fake.center = [lng, lat];
    fake.features = pieces;
    events.fire("sourcedata", { sourceId: "zones" });
    events.fire("render");

    expect(drawn()?.features[0]?.geometry.coordinates).not.toEqual(stood);
  });

  test("asks the renderer about no layer that left the style, and draws no badge then", () => {
    fake.boxOn("a", 100, 100, 700, 500);
    engine.draw(zonesTarget);
    events.fire("render");
    fake.queries.length = 0;

    fake.removeLayer("zone-fills");
    events.fire("moveend");
    events.fire("render");

    expect(fake.queries).toEqual([]);
    expect(drawn()?.features).toEqual([]);
  });

  test("places a badge again where relief draws the place it stood out of the screen", () => {
    fake.boxOn("a", -3000, -3000, 3800, 3600);
    engine.draw(zonesTarget);
    events.fire("render");
    const stood = drawn()?.features[0]?.geometry.coordinates;

    // The camera tilts over a hill at the middle of the screen: the place the badge stood is
    // drawn 300 px higher, at the top edge, while the corners hardly move.
    fake.relief = { lift: 300, radius: 600 };
    expect(fake.drawnAt(stood ?? [0, 0])[1]).toBeLessThan(24);
    events.fire("moveend");
    events.fire("render");

    const [x, y] = badgeOn("a");
    expect(drawn()?.features[0]?.geometry.coordinates).not.toEqual(stood);
    expect(Math.abs(x - 400)).toBeLessThan(8);
    expect(Math.abs(y - 300)).toBeLessThan(8);
  });

  test("places a badge again in the frame relief is raised, made steeper or lowered, with no camera move", () => {
    fake.boxOn("a", -3000, -3000, 3800, 3600);
    engine.draw(zonesTarget);
    events.fire("render");
    const stood = drawn()?.features[0]?.geometry.coordinates;
    expect(fake.queries).toHaveLength(1);

    // Relief is raised under a still camera: the place the badge stood is drawn at the top edge.
    fake.relief = { lift: 300, radius: 600 };
    events.fire("render");
    expect(fake.queries).toHaveLength(2);
    expect(drawn()?.features[0]?.geometry.coordinates).not.toEqual(stood);
    const [x, y] = badgeOn("a");
    expect(Math.abs(x - 400)).toBeLessThan(8);
    expect(Math.abs(y - 300)).toBeLessThan(8);

    // Nothing changed since: no pass.
    events.fire("render");
    expect(fake.queries).toHaveLength(2);

    fake.exaggeration = 1.5;
    events.fire("render");
    expect(fake.queries).toHaveLength(3);

    fake.relief = null;
    events.fire("render");
    expect(fake.queries).toHaveLength(4);
  });

  test("places the badges again as the relief's own tiles arrive, which change where places are drawn", () => {
    fake.boxOn("a", 100, 100, 700, 500);
    fake.relief = { lift: 0, radius: 600 };
    engine.draw(zonesTarget);
    events.fire("render");
    expect(fake.queries).toHaveLength(1);

    events.fire("sourcedata", { sourceId: "relief" });
    events.fire("render");
    expect(fake.queries).toHaveLength(2);

    // Without relief the same source's data is no zone's, and asks for nothing.
    fake.relief = null;
    events.fire("render");
    events.fire("sourcedata", { sourceId: "relief" });
    events.fire("render");
    expect(fake.queries).toHaveLength(3);
  });

  test("takes its layer and its source off at once as it is disposed on a loaded style, though its event engine was let go of first", () => {
    fake.boxOn("a", 100, 100, 700, 500);
    engine.draw(zonesTarget);
    events.fire("render");
    expect(fake.sources.has(BADGE_SOURCE)).toBe(true);

    // The client sweeps its event scope before the overlay renderer it disposes.
    events.letGo = true;
    engine.dispose();

    expect(fake.layers.has(BADGE_LAYER)).toBe(false);
    expect(fake.sources.has(BADGE_SOURCE)).toBe(false);
  });

  test("reads the view off the map's bounds where the screen's corners outline none", () => {
    fake.boxOn("a", 100, 100, 700, 500);
    fake.collapsed = [7.008, 46.003];
    engine.draw(zonesTarget);
    events.fire("render");

    expect(drawn()?.features).toHaveLength(1);
  });

  test("leaves the badges as they are on a canvas with no size", () => {
    fake.boxOn("a", 100, 100, 700, 500);
    engine.draw(zonesTarget);
    events.fire("render");

    fake.width = 0;
    events.fire("moveend");
    events.fire("render");

    expect(drawn()?.features).toHaveLength(1);
    expect(writes()).toBe(1);
  });

  test("puts the badges back on the style a base-map switch brings in, where they stood", () => {
    fake.boxOn("a", 100, 100, 700, 500);
    engine.draw(zonesTarget);
    events.fire("render");
    const before = drawn();

    // A style swap takes every source and layer with it.
    fake.sources.clear();
    fake.layers.delete(BADGE_LAYER);
    engine.draw(zonesTarget);

    expect(fake.layers.has(BADGE_LAYER)).toBe(true);
    expect(fake.sources.get(BADGE_SOURCE)?.spec.data).toEqual(before);
    expect(events.attached).toBe(3);
  });

  test("writes nothing to a style still loading, and draws the badges back once it has loaded", () => {
    fake.boxOn("a", 100, 100, 700, 500);
    engine.draw(zonesTarget);
    events.fire("render");
    expect(writes()).toBe(1);

    // A base-map switch: the new style is empty and loading, and a time tick and the start of a
    // zone edit each state a new filter meanwhile.
    fake.switchStyle();
    events.reloading = true;
    const ticked: FilterSpecification = ["==", ["get", "id"], "ticked"];
    const edited: FilterSpecification = ["!=", ["get", "id"], "edited"];
    expect(() => engine.draw({ ...zonesTarget, filter: ticked })).not.toThrow();
    expect(() => engine.draw({ ...zonesTarget, filter: edited })).not.toThrow();
    expect(() => events.fire("render")).not.toThrow();
    expect(fake.sources.has(BADGE_SOURCE)).toBe(false);

    fake.loadStyle();
    events.styleLoaded();
    events.fire("render");

    expect(fake.layers.has(BADGE_LAYER)).toBe(true);
    expect(fake.queries[fake.queries.length - 1]?.filter).toEqual(edited);
    // The source comes back holding the badge where it stood, and the pass leaves it there.
    expect(drawn()?.features.map((badge) => badge.properties?.id)).toEqual(["a"]);
  });

  test("takes nothing off a style still loading, and leaves no badge on the one it brings", () => {
    fake.boxOn("a", 100, 100, 700, 500);
    engine.draw(zonesTarget);
    events.fire("render");

    fake.switchStyle();
    events.reloading = true;
    expect(() => engine.draw({ ...zonesTarget, layerIds: [], sourceIds: [] })).not.toThrow();

    fake.loadStyle();
    events.styleLoaded();
    events.fire("render");

    expect(fake.sources.has(BADGE_SOURCE)).toBe(false);
    expect(fake.layers.has(BADGE_LAYER)).toBe(false);
  });

  test("takes its layer and its source off the map, and its listeners with them, once no zone layer is left", () => {
    fake.boxOn("a", 100, 100, 700, 500);
    engine.draw(zonesTarget);
    events.fire("render");

    engine.draw({ ...zonesTarget, layerIds: [], sourceIds: [] });

    expect(fake.layers.has(BADGE_LAYER)).toBe(false);
    expect(fake.sources.has(BADGE_SOURCE)).toBe(false);
    expect(events.attached).toBe(0);

    // Shown again, it starts from no badge rather than from the ones it last drew.
    fake.features = [];
    engine.draw(zonesTarget);
    expect(fake.sources.get(BADGE_SOURCE)?.spec.data.features).toEqual([]);
  });

  test("takes everything off as it is disposed, and draws nothing afterwards", () => {
    engine.draw(zonesTarget);
    engine.dispose();

    expect(fake.layers.has(BADGE_LAYER)).toBe(false);
    expect(fake.sources.has(BADGE_SOURCE)).toBe(false);
    expect(events.attached).toBe(0);

    engine.draw(zonesTarget);
    expect(fake.sources.has(BADGE_SOURCE)).toBe(false);
    expect(events.attached).toBe(0);
  });
});
