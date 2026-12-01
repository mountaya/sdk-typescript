import { expect, test, vi } from "vite-plus/test";

import { MountayaElementsError } from "../../errors/rules/errors.js";
import type { TileLayer, TileSource, TileSpecification } from "../../rules/types.js";
import {
  applySpecification,
  removeSpecification,
  type StyleTarget,
  tileLayerSpec,
  tileSourceSpec,
} from "./apply.js";

/**
 * Translating a Tile API specification into MapLibre state.
 *
 * The translation itself is mechanical (the spec is authored to be passed through), so what
 * these cover is the four things a hand-rolled loop gets wrong, each of which fails silently
 * rather than throwing: paint order, duplicate registration, removal order, and the
 * difference between an absent key and a null one.
 */

/** A recording stand-in for the slice of the MapLibre map this module touches. */
const styleTarget = () => {
  const sources = new Map<string, unknown>();
  const layers = new Map<string, unknown>();
  const addOrder: string[] = [];
  const anchors: Array<string | undefined> = [];
  const removed: string[] = [];

  const target: StyleTarget = {
    addLayer: (layer, before) => {
      const spec = layer as { id: string };
      layers.set(spec.id, layer);
      addOrder.push(spec.id);
      anchors.push(before);

      return undefined as never;
    },
    addSource: (id, spec) => {
      sources.set(id, spec);

      return undefined as never;
    },
    getLayer: (id) => layers.get(id) as never,
    getSource: (id) => sources.get(id) as never,
    removeLayer: (id) => {
      if (!layers.has(id)) {
        throw new Error(`removeLayer on an absent layer: ${id}`);
      }
      layers.delete(id);
      removed.push(id);

      return undefined as never;
    },
    removeSource: (id) => {
      // MapLibre's own refusal, reproduced: a source cannot go while a layer still
      // draws from it. Without this the layers-first ordering would be untestable.
      for (const layer of layers.values()) {
        if ((layer as { source?: string }).source === id) {
          throw new Error(`removeSource on a source that still has layers: ${id}`);
        }
      }
      sources.delete(id);
      removed.push(id);

      return undefined as never;
    },
  };

  return { addOrder, anchors, layers, removed, sources, target };
};

const layer = (overrides: Partial<TileLayer> & Pick<TileLayer, "id">): TileLayer => ({
  key: overrides.id,
  layout: null,
  paint: null,
  source_layer: "",
  type: "line",
  zoom_max: 18,
  zoom_min: 0,
  ...overrides,
});

const source = (overrides: Partial<TileSource> & Pick<TileSource, "id">): TileSource => ({
  layers: [],
  tiles: [`https://tiles.example/${overrides.id}/{z}/{x}/{y}.pbf`],
  type: "vector",
  zoom_max: 18,
  zoom_min: 0,
  ...overrides,
});

const specification = (sources: TileSource[]): TileSpecification => ({ sources });

test("applySpecification registers every source and layer the specification lists", () => {
  const { sources, target } = styleTarget();
  const spec = specification([
    source({ id: "slopes", layers: [layer({ id: "slopes-fill", type: "fill" })] }),
  ]);

  const registered = applySpecification(target, spec);

  expect(registered).toEqual({ layerIds: ["slopes-fill"], sourceIds: ["slopes"] });
  expect(sources.get("slopes")).toMatchObject({
    maxzoom: 18,
    minzoom: 0,
    tiles: ["https://tiles.example/slopes/{z}/{x}/{y}.pbf"],
    type: "vector",
  });
});

test("applySpecification adds layers in the order the specification lists them", () => {
  // Order IS the paint order: the specification lists back-to-front. Sorting the layers,
  // or iterating an object rather than the array, paints the casing over the line it was
  // meant to sit under, and nothing reports it.
  const { addOrder, target } = styleTarget();
  const spec = specification([
    source({
      id: "itinerary",
      layers: [layer({ id: "casing" }), layer({ id: "line" }), layer({ id: "points" })],
    }),
  ]);

  applySpecification(target, spec);

  expect(addOrder).toEqual(["casing", "line", "points"]);
});

test("applySpecification leaves an already-registered id alone rather than re-adding it", () => {
  // A style reload racing a specification fetch calls this twice. MapLibre throws on a
  // duplicate source id, so the second call has to be a no-op, and it must still report
  // the ids, or the caller's undo would forget half of what is on the map.
  const { addOrder, target } = styleTarget();
  const addSource = vi.spyOn(target, "addSource");
  const spec = specification([source({ id: "slopes", layers: [layer({ id: "slopes-fill" })] })]);

  const first = applySpecification(target, spec);
  const second = applySpecification(target, spec);

  expect(second).toEqual(first);
  expect(addOrder).toEqual(["slopes-fill"]);
  expect(addSource).toHaveBeenCalledTimes(1);
});

test("a null paint or layout is omitted rather than passed through as null", () => {
  // Null on the wire means "use the style defaults". MapLibre wants the key ABSENT for
  // that; handed an explicit null it does not default, and the layer paints wrong with no
  // error. Coercing to `{}` is the same mistake in a different shape.
  const { layers, target } = styleTarget();

  applySpecification(
    target,
    specification([
      source({ id: "s", layers: [layer({ id: "bare", layout: null, paint: null })] }),
    ]),
  );

  const spec = layers.get("bare") as Record<string, unknown>;

  expect("paint" in spec).toBe(false);
  expect("layout" in spec).toBe(false);
});

/**
 * A render-layer as an answer that leaves `paint` and `layout` out arrives: read off the wire
 * text rather than built from {@link layer}, whose type states both members, so the absence is
 * the answer's own and not a member a fixture spread over.
 */
const wireLayerWithoutPaintOrLayout = (id: string): TileLayer => {
  const parsed: unknown = JSON.parse(
    JSON.stringify({ id, key: id, source_layer: "", type: "line", zoom_max: 18, zoom_min: 0 }),
  );

  // The cast is the wire boundary's, as it is in the module under test: the answer is what the
  // Tile API sent, and the members it omits are the case.
  return parsed as TileLayer;
};

test("a paint or layout the answer omits is left out, as a null one is", () => {
  // An older server, or a proxy that strips nulls, answers with neither member. Carried through
  // as `paint: undefined`, the layer is one MapLibre's validator refuses outright, so the overlay
  // never draws and nothing reports it.
  const omitted = wireLayerWithoutPaintOrLayout("bare");

  // The control: the fixture holds neither member, so the assertions below are about absence.
  expect("paint" in omitted).toBe(false);
  expect("layout" in omitted).toBe(false);

  const spec = tileLayerSpec(omitted, "s") as unknown as Record<string, unknown>;

  expect("paint" in spec).toBe(false);
  expect("layout" in spec).toBe(false);
  expect(spec).toEqual({ id: "bare", maxzoom: 18, minzoom: 0, source: "s", type: "line" });

  // Through the loop as well, which is what a map applying a specification runs.
  const { layers, target } = styleTarget();
  applySpecification(target, specification([source({ id: "s", layers: [omitted] })]));
  const added = layers.get("bare") as Record<string, unknown>;

  expect("paint" in added).toBe(false);
  expect("layout" in added).toBe(false);
});

test("a hidden layer whose answer omits its layout is laid out with its visibility alone", () => {
  // Hiding adds to the layout the wire declared, and a declared nothing is no layout at all: the
  // visibility is the whole of it, and no paint key rides along.
  const spec = tileLayerSpec(
    wireLayerWithoutPaintOrLayout("hidden-bare"),
    "s",
    true,
  ) as unknown as Record<string, unknown>;

  expect(spec.layout).toStrictEqual({ visibility: "none" });
  expect("paint" in spec).toBe(false);

  // The same through the loop, from the set a caller holds its visibility in.
  const { layers, target } = styleTarget();
  applySpecification(
    target,
    specification([source({ id: "s", layers: [wireLayerWithoutPaintOrLayout("poi_food")] })]),
    { hidden: new Set(["poi_food"]) },
  );
  const added = layers.get("poi_food") as Record<string, unknown>;

  expect(added.layout).toStrictEqual({ visibility: "none" });
  expect("paint" in added).toBe(false);
});

test("omits source-layer and filter for a layer that reads a raster source", () => {
  // MapLibre does not ignore either on a raster layer: its style validator rejects the
  // layer outright ("requires a vector source"), which takes the whole overlay down rather
  // than the one property. A hillshade or raster enrichment carrying a stray sub-layer from
  // the manifest is the case, and it fails as a missing overlay with no error at the map.
  const { layers, target } = styleTarget();

  applySpecification(
    target,
    specification([
      source({
        id: "s",
        layers: [
          layer({
            filter: ["==", "x", 1],
            id: "relief",
            source_layer: "hillshade",
            type: "hillshade",
          }),
          layer({ filter: ["==", "x", 1], id: "sat", source_layer: "imagery", type: "raster" }),
        ],
      }),
    ]),
  );

  for (const id of ["relief", "sat"]) {
    const spec = layers.get(id) as Record<string, unknown>;

    expect("source-layer" in spec).toBe(false);
    expect("filter" in spec).toBe(false);
  }
});

test("keeps source-layer and filter for every vector layer kind the wire declares", () => {
  // Gated by a DENY list of the two raster kinds rather than an allow list of the four
  // vector ones, because the failure is asymmetric: a missed raster kind emits a field
  // MapLibre refuses, loudly, where a missed vector kind would silently drop the sub-layer
  // that binds it to its data and render nothing.
  const { layers, target } = styleTarget();

  applySpecification(
    target,
    specification([
      source({
        id: "s",
        layers: [
          layer({ id: "pts", source_layer: "poi", type: "circle" }),
          layer({ filter: ["==", "x", 1], id: "labels", source_layer: "poi", type: "symbol" }),
          layer({ id: "area", source_layer: "zones", type: "fill" }),
          layer({ id: "route", source_layer: "itineraries", type: "line" }),
        ],
      }),
    ]),
  );

  expect(layers.get("pts")).toMatchObject({ "source-layer": "poi" });
  expect(layers.get("labels")).toMatchObject({ filter: ["==", "x", 1], "source-layer": "poi" });
  expect(layers.get("area")).toMatchObject({ "source-layer": "zones" });
  expect(layers.get("route")).toMatchObject({ "source-layer": "itineraries" });
});

test("a hidden layer is born hidden rather than added and then corrected", () => {
  // Visibility is intent a caller holds, because a style swap wipes the layers the answer
  // would otherwise live on. Applying it after the add paints one frame of a layer that has
  // already been switched off, which is a visible flash on every mount into a decided state.
  const { layers, target } = styleTarget();

  applySpecification(
    target,
    specification([
      source({
        id: "s",
        layers: [layer({ id: "poi_food", layout: null }), layer({ id: "poi_water", layout: null })],
      }),
    ]),
    { hidden: new Set(["poi_food"]) },
  );

  expect(layers.get("poi_food")).toMatchObject({ layout: { visibility: "none" } });
  expect("layout" in (layers.get("poi_water") as Record<string, unknown>)).toBe(false);
});

test("hiding a layer keeps the layout the wire declared for it", () => {
  // The visibility is added TO the layout, not instead of it. Replacing it would drop the
  // line cap or the icon placement the layer needs the moment it is shown again.
  const { layers, target } = styleTarget();

  applySpecification(
    target,
    specification([
      source({ id: "s", layers: [layer({ id: "capped", layout: { "line-cap": "round" } })] }),
    ]),
    { hidden: new Set(["capped"]) },
  );

  expect(layers.get("capped")).toMatchObject({
    layout: { "line-cap": "round", visibility: "none" },
  });
});

test("a declared paint and layout are carried through verbatim", () => {
  const { layers, target } = styleTarget();

  applySpecification(
    target,
    specification([
      source({
        id: "s",
        layers: [
          layer({
            id: "painted",
            layout: { "line-cap": "round" },
            paint: { "line-color": "#1c7ed6" },
          }),
        ],
      }),
    ]),
  );

  expect(layers.get("painted")).toMatchObject({
    layout: { "line-cap": "round" },
    paint: { "line-color": "#1c7ed6" },
  });
});

test("source-layer is emitted under MapLibre's spelling, and only when the wire names one", () => {
  // The wire spells it with an underscore where MapLibre spells it with a hyphen, and an
  // empty string is how the wire says "this source has no sub-layer". Sending
  // `"source-layer": ""` binds the layer to a sub-layer that does not exist, so it renders
  // nothing: the failure this gates is a blank overlay, not an error.
  const { layers, target } = styleTarget();

  applySpecification(
    target,
    specification([
      source({
        id: "s",
        layers: [layer({ id: "named", source_layer: "fills" }), layer({ id: "bare" })],
      }),
    ]),
  );

  expect(layers.get("named")).toMatchObject({ "source-layer": "fills" });
  expect("source-layer" in (layers.get("bare") as Record<string, unknown>)).toBe(false);
});

test("a layer binds to its own source when it names one, and to its parent otherwise", () => {
  const { layers, target } = styleTarget();

  applySpecification(
    target,
    specification([
      source({
        id: "parent",
        layers: [layer({ id: "borrowed", source: "elsewhere" }), layer({ id: "own" })],
      }),
    ]),
  );

  expect(layers.get("borrowed")).toMatchObject({ source: "elsewhere" });
  expect(layers.get("own")).toMatchObject({ source: "parent" });
});

test("tileSize rides along for a raster source and is absent when the wire omits it", () => {
  // `size` is a raster concern. Sending it on a vector source is not an error MapLibre
  // reports: it is ignored, which is worse, because the wrong value looks like it took.
  const { sources, target } = styleTarget();

  applySpecification(
    target,
    specification([
      source({ id: "hillshade", size: 512, type: "raster-dem" }),
      source({ id: "vector" }),
    ]),
  );

  expect(sources.get("hillshade")).toMatchObject({ tileSize: 512 });
  expect("tileSize" in (sources.get("vector") as Record<string, unknown>)).toBe(false);
});

test("a source is stated as MapLibre's specification for its kind, member by member", () => {
  // Each kind is built under its own narrowed type and checked against MapLibre's type for it, so
  // a member MapLibre does not take for a kind is one the translation cannot write.
  const { sources, target } = styleTarget();

  applySpecification(
    target,
    specification([
      source({ attribution: "© Example", id: "tiles" }),
      source({ id: "imagery", size: 256, type: "raster" }),
      source({ id: "relief", type: "raster-dem" }),
      // A size on a vector source is no member of a vector source, and reaches none.
      source({ id: "sized-vector", size: 512 }),
    ]),
  );

  expect(Object.keys(sources.get("tiles") ?? {}).sort()).toEqual([
    "attribution",
    "maxzoom",
    "minzoom",
    "tiles",
    "type",
  ]);
  expect(sources.get("imagery")).toMatchObject({ tileSize: 256, type: "raster" });
  expect(Object.keys(sources.get("relief") ?? {}).sort()).toEqual([
    "maxzoom",
    "minzoom",
    "tiles",
    "type",
  ]);
  expect(Object.keys(sources.get("sized-vector") ?? {})).not.toContain("tileSize");
});

test("a source of a kind the contract does not declare is refused, and nothing is drawn", () => {
  // A kind a newer version of the Tile API adds is refused by its name. Written as a kind this
  // package knows, its tiles would be fetched and decoded as what they are not, with nothing
  // reported; and refused only as the renderer reached it, the sources listed before it would
  // stay drawn.
  const { layers, sources, target } = styleTarget();
  const newer: TileSource = Object.assign(source({ id: "contours" }), { type: "geojson" });
  const drawn = source({ id: "slopes", layers: [layer({ id: "slopes-fill", type: "fill" })] });

  expect(() => applySpecification(target, specification([drawn, newer]))).toThrow(
    MountayaElementsError,
  );
  expect(() => tileSourceSpec(newer)).toThrow(
    'tileSourceSpec: type is "geojson" for the source "contours"',
  );
  expect([...sources.keys(), ...layers.keys()]).toEqual([]);
});

test("attribution rides along when the source declares one", () => {
  // Tile licences require visible credit, and this is the only place the string survives
  // the translation. Dropping it silently under-credits somebody's data.
  const { sources, target } = styleTarget();

  applySpecification(
    target,
    specification([source({ attribution: "© OpenStreetMap", id: "osm" })]),
  );

  expect(sources.get("osm")).toMatchObject({ attribution: "© OpenStreetMap" });
});

test("anchorFor resolves an insertion anchor per layer and overrides a fixed before", () => {
  // This is how MountayaMap places each layer at its LayerRank rather than at the end of
  // the style. It has to win over `before`, or a ranked insert would land wherever the
  // caller's blanket anchor pointed.
  const { anchors, target } = styleTarget();

  applySpecification(
    target,
    specification([source({ id: "s", layers: [layer({ id: "a" }), layer({ id: "b" })] })]),
    { anchorFor: (candidate) => `anchor-${candidate.id}`, before: "ignored" },
  );

  expect(anchors).toEqual(["anchor-a", "anchor-b"]);
});

test("anchorFor runs before the layer is added, so a registry can record it from inside", () => {
  // A caller maintaining its own rank registry writes the layer down from inside this
  // callback. That only works because the layer is not in the live style yet: otherwise
  // it could anchor against itself and land in its own position, which is a no-op that
  // reads as the ranking silently not working.
  const { target } = styleTarget();
  const presentWhenAsked: boolean[] = [];

  applySpecification(target, specification([source({ id: "s", layers: [layer({ id: "a" })] })]), {
    anchorFor: (candidate) => {
      presentWhenAsked.push(target.getLayer(candidate.id) !== undefined);

      return undefined;
    },
  });

  expect(presentWhenAsked).toEqual([false]);
});

test("a fixed before applies to every layer when no anchorFor is given", () => {
  const { anchors, target } = styleTarget();

  applySpecification(
    target,
    specification([source({ id: "s", layers: [layer({ id: "a" }), layer({ id: "b" })] })]),
    { before: "waypoints" },
  );

  expect(anchors).toEqual(["waypoints", "waypoints"]);
});

test("removeSpecification takes the layers down before the sources they draw from", () => {
  // MapLibre refuses to remove a source that still has layers, and its error names the
  // SOURCE rather than the layer holding it, which sends people looking in the wrong
  // place. The stand-in reproduces that refusal, so a sources-first order throws here.
  const { removed, target } = styleTarget();
  const spec = specification([
    source({ id: "s", layers: [layer({ id: "a" }), layer({ id: "b" })] }),
  ]);
  const registered = applySpecification(target, spec);

  removeSpecification(target, registered);

  expect(removed).toEqual(["a", "b", "s"]);
});

test("removeSpecification leaves the style empty of what it registered", () => {
  const { layers, sources, target } = styleTarget();
  const spec = specification([
    source({ id: "one", layers: [layer({ id: "one-fill" })] }),
    source({ id: "two", layers: [layer({ id: "two-fill" })] }),
  ]);

  removeSpecification(target, applySpecification(target, spec));

  expect([...sources.keys()]).toEqual([]);
  expect([...layers.keys()]).toEqual([]);
});

test("removeSpecification skips an id the style no longer carries", () => {
  // A style reload wipes every source and layer, so the ids a caller recorded before it
  // are gone by the time it undoes them. Removing blind throws; this has to be a no-op.
  const { removed, target } = styleTarget();

  removeSpecification(target, { layerIds: ["gone"], sourceIds: ["also-gone"] });

  expect(removed).toEqual([]);
});
