import type { Map as MapLibreMap } from "maplibre-gl";
import { describe, expect, it, vi } from "vite-plus/test";

import type { TileSchema } from "@mountaya/client";

import { MAP_ZOOM_DEFAULT_CEILING, MAP_ZOOM_FLOOR } from "../compose/rules/viewOptions.js";
import { MountayaElementsError } from "../errors/rules/errors.js";
import { maxBoundsLongitudes } from "../geo/rules/camera.js";
import { LayerRank } from "../layers/rules/order.js";
import type { TileSpecification } from "../rules/types.js";
import { createMountayaMapDouble } from "./mountayaMap.js";

// The double builds its markers on the renderer's own class. No case here adds one, and the
// renderer itself needs a window this suite does not have.
vi.mock("maplibre-gl", () => ({
  LngLat: class {
    constructor(
      readonly lng: number,
      readonly lat: number,
    ) {}
  },
  Marker: class {},
}));

type Listener = () => void;

/**
 * The slice of a MapLibre map the double drives in these cases: the layer and source registries
 * a slot draws into, the three camera limits, and the events a mount waits on.
 *
 * The zoom window is held as MapLibre holds one, from the window a map is built with when it is
 * given none, and `written` lists the limits in the order they were set.
 *
 * `loaded` is what `isStyleLoaded` answers, so a case holds a mount at the style and releases it
 * with `load()`.
 */
class FakeMap {
  readonly layers = new Map<string, { id: string }>();
  readonly sources = new Map<string, unknown>();
  readonly written: string[] = [];
  readonly setMinZoom = vi.fn((zoom: number): void => {
    this.written.push("min");
    this.minZoom = zoom;
  });
  readonly setMaxZoom = vi.fn((zoom: number): void => {
    this.written.push("max");
    this.maxZoom = zoom;
  });
  readonly setMaxBounds = vi.fn((_bounds: unknown): void => {
    this.written.push("lock");
  });
  loaded = true;
  minZoom = MAP_ZOOM_FLOOR;
  maxZoom = MAP_ZOOM_DEFAULT_CEILING;

  private readonly listeners = new Map<string, Set<Listener>>();

  on(type: string, listener: Listener): this {
    const listeners = this.listeners.get(type) ?? new Set();
    listeners.add(listener);
    this.listeners.set(type, listeners);

    return this;
  }

  off(type: string, listener: Listener): this {
    this.listeners.get(type)?.delete(listener);

    return this;
  }

  /** Reports the style loaded and tells whoever waits on it. */
  load(): void {
    this.loaded = true;
    this.report("style.load");
  }

  /** Tells every listener of one event, as the renderer dispatches it. */
  report(type: string): void {
    for (const listener of [...(this.listeners.get(type) ?? [])]) {
      listener();
    }
  }

  isStyleLoaded(): boolean {
    return this.loaded;
  }

  getMinZoom(): number {
    return this.minZoom;
  }

  getMaxZoom(): number {
    return this.maxZoom;
  }

  getLayersOrder(): string[] {
    return [...this.layers.keys()];
  }

  getSource(id: string): unknown {
    return this.sources.get(id);
  }

  addSource(id: string, source: unknown): void {
    this.sources.set(id, source);
  }

  removeSource(id: string): void {
    this.sources.delete(id);
  }

  getLayer(id: string): { id: string } | undefined {
    return this.layers.get(id);
  }

  addLayer(layer: { id: string }): void {
    this.layers.set(layer.id, layer);
  }

  removeLayer(id: string): void {
    this.layers.delete(id);
  }
}

/** Hands the double the fake as its map: the cases here drive the slice `FakeMap` implements. */
const asMap = (fake: FakeMap): MapLibreMap => fake as unknown as MapLibreMap;

/** A specification of one vector source that draws one line layer under the given id. */
const specificationOf = (layerId: string): TileSpecification => {
  const layer: TileSchema.TileLayer = {
    id: layerId,
    key: layerId,
    layout: null,
    paint: { "line-color": "#ff0000" },
    source: `${layerId}-source`,
    source_layer: "lines",
    type: "line",
    zoom_max: 22,
    zoom_min: 0,
  };

  return {
    sources: [
      {
        id: `${layerId}-source`,
        layers: [layer],
        tiles: ["https://tiles.example.test/{z}/{x}/{y}"],
        type: "vector",
        zoom_max: 22,
        zoom_min: 0,
      },
    ],
  };
};

describe("createMountayaMapDouble, setConstraints", () => {
  it("hands the raw map the zoom limits a call names, and no lock it does not name", () => {
    const fake = new FakeMap();

    createMountayaMapDouble(asMap(fake)).setConstraints({ zoom: { max: 12, min: 3 } });

    expect(fake.setMinZoom).toHaveBeenCalledExactlyOnceWith(3);
    expect(fake.setMaxZoom).toHaveBeenCalledExactlyOnceWith(12);
    expect(fake.setMaxBounds).not.toHaveBeenCalled();
  });

  it("hands over a box drawn from its north-east corner ordered, as the map writes a lock", () => {
    const fake = new FakeMap();

    createMountayaMapDouble(asMap(fake)).setConstraints({ maxBounds: [7, 46, 5, 45] });

    expect(fake.setMaxBounds).toHaveBeenCalledExactlyOnceWith([5, 45, 7, 46]);
    expect(fake.setMinZoom).not.toHaveBeenCalled();
  });

  it("writes a lock a turn or more wide through the one rule that writes the whole world", () => {
    const fake = new FakeMap();

    createMountayaMapDouble(asMap(fake)).setConstraints({ maxBounds: [-200, -10, 200, 10] });

    const [west, east] = maxBoundsLongitudes(-200, 200);
    expect(fake.setMaxBounds).toHaveBeenCalledExactlyOnceWith([west, -10, east, 10]);
    expect(east - west).toBeLessThan(360);
  });

  it("lifts the lock for null", () => {
    const fake = new FakeMap();

    createMountayaMapDouble(asMap(fake)).setConstraints({ maxBounds: null });

    expect(fake.setMaxBounds).toHaveBeenCalledExactlyOnceWith(null);
  });

  it("refuses a lock with no width in the map's words, and applies nothing of the call", () => {
    const fake = new FakeMap();
    const double = createMountayaMapDouble(asMap(fake));

    const refuse = (): void =>
      double.setConstraints({ maxBounds: [5, 45, 5, 46], zoom: { min: 3 } });

    expect(refuse).toThrow(MountayaElementsError);
    expect(refuse).toThrow(/has no width/);
    expect(fake.setMinZoom).not.toHaveBeenCalled();
    expect(fake.setMaxBounds).not.toHaveBeenCalled();
  });

  it.each([
    [
      "a floor above the ceiling stated beside it",
      { max: 3, min: 5 },
      /zoom\.min is 5, above zoom\.max/,
    ],
    ["a floor that is no number", { min: Number.NaN }, /zoom\.min is NaN/],
    ["a floor under the lowest a map takes", { min: -3 }, /zoom\.min is -3/],
    [
      "a ceiling that is no finite number",
      { max: Number.POSITIVE_INFINITY },
      /zoom\.max is Infinity/,
    ],
    ["a floor alone, above the ceiling the map holds", { min: 23 }, /above the ceiling of 22/],
    ["a ceiling alone, under the floor the map holds", { max: -3 }, /under the floor of -2/],
  ])("refuses %s in the map's words, and applies nothing of the call", (_label, zoom, words) => {
    const fake = new FakeMap();
    const double = createMountayaMapDouble(asMap(fake));

    const refuse = (): void => double.setConstraints({ maxBounds: [5, 45, 7, 46], zoom });

    expect(refuse).toThrow(MountayaElementsError);
    expect(refuse).toThrow(/^setConstraints: /);
    expect(refuse).toThrow(words);
    expect(fake.written).toEqual([]);
  });

  it("raises the ceiling before the floor for a window above the one the map holds", () => {
    // MapLibre refuses a floor above the ceiling it holds, so the far limit is written first.
    const fake = new FakeMap();
    fake.maxZoom = 8;

    createMountayaMapDouble(asMap(fake)).setConstraints({ zoom: { max: 12, min: 10 } });

    expect(fake.written).toEqual(["max", "min"]);
    expect([fake.minZoom, fake.maxZoom]).toEqual([10, 12]);
  });

  it("writes the floor before the ceiling for every other window, and the lock last", () => {
    const fake = new FakeMap();

    createMountayaMapDouble(asMap(fake)).setConstraints({
      maxBounds: [5, 45, 7, 46],
      zoom: { max: 12, min: 3 },
    });

    expect(fake.written).toEqual(["min", "max", "lock"]);
  });

  it("releases a zoom limit stated as null to the window a map is built with", () => {
    const fake = new FakeMap();
    const double = createMountayaMapDouble(asMap(fake));
    double.setConstraints({ zoom: { max: 12, min: 3 } });

    double.setConstraints({ zoom: { max: null, min: null } });

    expect(fake.setMinZoom).toHaveBeenLastCalledWith(MAP_ZOOM_FLOOR);
    expect(fake.setMaxZoom).toHaveBeenLastCalledWith(MAP_ZOOM_DEFAULT_CEILING);
    expect([fake.minZoom, fake.maxZoom]).toEqual([-2, 22]);
  });

  it("releases one limit and keeps the other where a call states one as null", () => {
    const fake = new FakeMap();
    const double = createMountayaMapDouble(asMap(fake));
    double.setConstraints({ zoom: { max: 12, min: 3 } });

    double.setConstraints({ zoom: { min: null } });

    expect([fake.minZoom, fake.maxZoom]).toEqual([-2, 12]);
  });

  it("refuses a lock in one of MapLibre's own shapes by name, which a real map reads", () => {
    const fake = new FakeMap();
    const double = createMountayaMapDouble(asMap(fake));

    const refuse = (): void =>
      double.setConstraints({
        maxBounds: [
          [5, 45],
          [7, 46],
        ],
      });

    expect(refuse).toThrow(MountayaElementsError);
    expect(refuse).toThrow(/^createMountayaMapDouble: setConstraints/);
    expect(fake.setMaxBounds).not.toHaveBeenCalled();
  });
});

describe("createMountayaMapDouble, the language of a map given none", () => {
  const french = { transport: { requestLanguage: "fr-CA" } };

  it("is the client's, read by its primary subtag", () => {
    vi.stubGlobal("navigator", { language: "de-CH" });

    expect(createMountayaMapDouble(asMap(new FakeMap()), { client: french }).getLanguage()).toBe(
      "fr",
    );
  });

  it("is the environment's where the client sends none, and where no client is given", () => {
    vi.stubGlobal("navigator", { language: "de-CH" });
    const silent = { transport: { requestLanguage: undefined } };

    expect(createMountayaMapDouble(asMap(new FakeMap()), { client: silent }).getLanguage()).toBe(
      "de",
    );
    expect(createMountayaMapDouble(asMap(new FakeMap())).getLanguage()).toBe("de");
  });

  it("is English where neither names a language the tiles are labelled in", () => {
    vi.stubGlobal("navigator", { language: "pt-BR" });

    expect(createMountayaMapDouble(asMap(new FakeMap())).getLanguage()).toBe("en");

    vi.stubGlobal("navigator", undefined);

    expect(createMountayaMapDouble(asMap(new FakeMap())).getLanguage()).toBe("en");
  });

  it("yields to the language the double is built with", () => {
    vi.stubGlobal("navigator", { language: "de-CH" });

    expect(
      createMountayaMapDouble(asMap(new FakeMap()), {
        client: french,
        language: "it",
      }).getLanguage(),
    ).toBe("it");
  });
});

describe("createMountayaMapDouble, a mount superseded while it waits on the style", () => {
  it("draws nothing and runs no hook for a slot cleared before the style loads", async () => {
    const fake = new FakeMap();
    fake.loaded = false;
    const double = createMountayaMapDouble(asMap(fake));
    const onMounted = vi.fn();

    const mount = double.setSpecification("trail", specificationOf("first"), { onMounted });
    double.removeSpecification("trail");
    fake.load();
    await mount;

    expect([...fake.layers.keys()]).toEqual([]);
    expect([...fake.sources.keys()]).toEqual([]);
    expect(onMounted).not.toHaveBeenCalled();
    expect(double.getSpecifications()).toEqual([]);
  });

  it("draws the later request alone for a slot asked for again before the style loads", async () => {
    const fake = new FakeMap();
    fake.loaded = false;
    const double = createMountayaMapDouble(asMap(fake));
    const onFirst = vi.fn();
    const onSecond = vi.fn();

    const first = double.setSpecification("trail", specificationOf("first"), {
      onMounted: onFirst,
    });
    const second = double.setSpecification("trail", specificationOf("second"), {
      onMounted: onSecond,
    });
    fake.load();
    await Promise.all([first, second]);

    expect([...fake.layers.keys()]).toEqual(["second"]);
    expect(onFirst).not.toHaveBeenCalled();
    expect(onSecond).toHaveBeenCalledExactlyOnceWith({
      layerIds: ["second"],
      sourceIds: ["second-source"],
      specification: specificationOf("second"),
    });
  });

  it("draws a mount that still owns its slot, once", async () => {
    const fake = new FakeMap();
    fake.loaded = false;
    const double = createMountayaMapDouble(asMap(fake));
    const onMounted = vi.fn();

    const mount = double.setSpecification("trail", specificationOf("first"), { onMounted });
    fake.load();
    await mount;

    expect([...fake.layers.keys()]).toEqual(["first"]);
    expect(onMounted).toHaveBeenCalledOnce();
  });
});

describe("createMountayaMapDouble, a layer of the caller's own added before any style has parsed", () => {
  const corridor = { id: "corridor", source: "own", type: "line" } as const;

  it("waits for the first style that loads, as a MountayaMap holds it", () => {
    const fake = new FakeMap();
    fake.loaded = false;
    const double = createMountayaMapDouble(asMap(fake));

    double.addLayer(corridor, LayerRank.POI);

    expect([...fake.layers.keys()]).toEqual([]);

    fake.load();

    expect([...fake.layers.keys()]).toEqual(["corridor"]);
  });

  it("places the last of several adds of one id, once", () => {
    const fake = new FakeMap();
    fake.loaded = false;
    const double = createMountayaMapDouble(asMap(fake));
    const circle = { id: "corridor", source: "own", type: "circle" } as const;

    double.addLayer(corridor, LayerRank.POI);
    double.addLayer(circle, LayerRank.ZONE);
    fake.load();

    expect([...fake.layers.values()]).toEqual([circle]);
  });

  it("never places a layer removed while it waited", () => {
    const fake = new FakeMap();
    fake.loaded = false;
    const double = createMountayaMapDouble(asMap(fake));

    double.addLayer(corridor, LayerRank.POI);
    double.removeLayer("corridor");
    fake.load();

    expect([...fake.layers.keys()]).toEqual([]);
  });

  it("places a layer in the step of the call on a style that has parsed, while its tiles are in flight", () => {
    const fake = new FakeMap();
    const double = createMountayaMapDouble(asMap(fake));
    // The style reports unloaded again, as it does while a tile or a source is still loading.
    fake.loaded = false;

    double.addLayer(corridor, LayerRank.POI);

    expect([...fake.layers.keys()]).toEqual(["corridor"]);
  });
});

/**
 * A {@link FakeMap} that keeps its layers in draw order, as the renderer does: an add lands under
 * the layer it names, or on top, and a move takes a layer out and puts it back the same way.
 */
class OrderedFakeMap extends FakeMap {
  readonly order: string[] = [];
  readonly moves: string[] = [];

  override getLayersOrder(): string[] {
    return [...this.order];
  }

  override addLayer(layer: { id: string }, beforeId?: string): void {
    super.addLayer(layer);
    this.insert(layer.id, beforeId);
  }

  override removeLayer(id: string): void {
    super.removeLayer(id);
    this.order.splice(this.order.indexOf(id), 1);
  }

  moveLayer(id: string, beforeId?: string): void {
    this.moves.push(id);
    this.order.splice(this.order.indexOf(id), 1);
    this.insert(id, beforeId);
  }

  private insert(id: string, beforeId: string | undefined): void {
    const at = beforeId === undefined ? -1 : this.order.indexOf(beforeId);
    this.order.splice(at === -1 ? this.order.length : at, 0, id);
  }
}

describe("createMountayaMapDouble, a layer of the caller's own added again at another rank", () => {
  const under = { id: "under", source: "own", type: "line" } as const;
  const over = { id: "over", source: "own", type: "line" } as const;

  it("moves the layer to the rank it is added at again, as a MountayaMap does", () => {
    const fake = new OrderedFakeMap();
    const double = createMountayaMapDouble(asMap(fake));
    double.addLayer(under, LayerRank.OVERLAY);
    double.addLayer(over, LayerRank.POI);
    expect(fake.order).toEqual(["under", "over"]);

    double.addLayer(over, LayerRank.HILLSHADE);

    expect(fake.order).toEqual(["over", "under"]);
    // A layer added after the move is anchored by the rank the moved layer holds now.
    double.addLayer({ id: "between", source: "own", type: "line" }, LayerRank.HILLSHADE);
    expect(fake.order).toEqual(["over", "between", "under"]);
  });

  it("moves nothing for a layer added again at the rank it holds", () => {
    const fake = new OrderedFakeMap();
    const double = createMountayaMapDouble(asMap(fake));
    double.addLayer(under, LayerRank.OVERLAY);
    double.addLayer(over, LayerRank.POI);

    double.addLayer(over, LayerRank.POI);

    expect(fake.order).toEqual(["under", "over"]);
    expect(fake.moves).toEqual([]);
  });

  it("moves a layer to the top of a rank it shares with itself alone, anchored by no entry of its own", () => {
    const fake = new OrderedFakeMap();
    const double = createMountayaMapDouble(asMap(fake));
    double.addLayer(under, LayerRank.OVERLAY);
    double.addLayer(over, LayerRank.HILLSHADE);
    expect(fake.order).toEqual(["over", "under"]);

    double.addLayer(over, LayerRank.POI);

    expect(fake.order).toEqual(["under", "over"]);
  });
});

describe("createMountayaMapDouble, setStreetviewCoverage", () => {
  it("reads a paint member stated as undefined as left out, as a MountayaMap reads it", () => {
    const fake = new FakeMap();
    const double = createMountayaMapDouble(asMap(fake));

    double.setStreetviewCoverage(true, { "raster-contrast": 0.2, "raster-saturation": undefined });

    // Strictly: a member spread as written reaches the style as a property with no value.
    expect(fake.layers.get("sv-coverage-layer")).toStrictEqual({
      id: "sv-coverage-layer",
      paint: { "raster-contrast": 0.2, "raster-fade-duration": 0, "raster-opacity": 0.75 },
      source: "sv-coverage",
      type: "raster",
    });
  });
});

describe("createMountayaMapDouble, setStyle over a raw map that refuses the style", () => {
  it("rejects with an Error whose cause is what the raw map threw, a value no string can be made of included", async () => {
    const bare: object = Object.create(null);
    const fake = new FakeMap();
    const double = createMountayaMapDouble(
      asMap(
        Object.assign(fake, {
          setStyle: (): never => {
            throw bare;
          },
        }),
      ),
    );

    const refused = double.setStyle("https://example.test/style.json");

    await expect(refused).rejects.toBeInstanceOf(MountayaElementsError);
    await expect(refused).rejects.toMatchObject({ cause: bare });
    expect(double.events.isStyleReloading()).toBe(false);
  });
});

describe("createMountayaMapDouble, setStyle over a fake that answers no triggerRepaint", () => {
  it("throws nothing from an error the fake reports while the style is on its way, and settles on the idle after it", async () => {
    const fake = new FakeMap();
    const double = createMountayaMapDouble(
      asMap(Object.assign(fake, { setStyle: (): void => {} })),
    );

    const switching = double.setStyle("https://example.test/style.json");

    expect(() => fake.report("error")).not.toThrow();
    fake.report("idle");

    await expect(switching).resolves.toBeUndefined();
    expect(double.events.isStyleReloading()).toBe(false);
  });
});

describe("createMountayaMapDouble, a member outside the slice it models", () => {
  it("throws an error naming the member, and the slice it models", () => {
    const double = createMountayaMapDouble(asMap(new FakeMap()));

    // A layers picker over the double asks for the manifest, which the double does not model.
    expect(() => double.loadLayers()).toThrow(MountayaElementsError);
    expect(() => double.loadLayers()).toThrow(/loadLayers is outside it/);
    expect(() => double.loadLayers()).toThrow(/setStyle/);
  });

  it("keeps the members outside the slice out of what a printer enumerates", () => {
    const double = createMountayaMapDouble(asMap(new FakeMap()));

    expect(Object.keys(double)).not.toContain("loadLayers");
  });
});
