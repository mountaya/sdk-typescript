// @vitest-environment happy-dom

import type { FeatureCollection } from "geojson";
import type { Map as MapLibreMap } from "maplibre-gl";
import { beforeEach, expect, test } from "vite-plus/test";

import { FakePlacement } from "../../../test/placementFake.js";
import {
  ITINERARY_CASING_COLOR,
  ITINERARY_CASING_OPACITY,
  ITINERARY_CASING_WIDTH_STOPS,
  ITINERARY_LINE_WIDTH_STOPS,
  itineraryLineLayout,
} from "../../layers/rules/itineraries.js";
import { LayerRank } from "../../layers/rules/order.js";
import type { ItineraryPreviewRender } from "../rules/contract.js";
import { draftIconImageId, ItineraryPreviewLayer } from "./itineraryPreview.js";

/**
 * FakeMap models the slice of the MapLibre map the preview layer touches: a
 * source registry whose geojson sources expose setData (so an upsert replaces the
 * data in place, exactly as the renderer does), a layer registry honoring the
 * remove-before-source ordering, and getStyle for completeness. It records the
 * full layer specs so a test can read each layer's filter + paint + layout, and
 * counts addSource calls so an idempotent re-apply is observable.
 */
class FakeMap {
  readonly sources = new Map<string, { data: unknown; setData?: (data: unknown) => void }>();
  readonly layers = new Map<string, FakeLayer>();
  addSourceCalls = 0;
  addLayerCalls = 0;

  getSource(id: string): unknown {
    return this.sources.get(id);
  }

  addSource(id: string, source: { data: unknown; type: string }): void {
    this.addSourceCalls += 1;
    const stored = source as { data: unknown; setData?: (data: unknown) => void };
    stored.setData = (data: unknown) => {
      stored.data = data;
    };
    this.sources.set(id, stored);
  }

  getLayer(id: string): unknown {
    return this.layers.get(id);
  }

  addLayer(layer: FakeLayer): void {
    this.addLayerCalls += 1;
    this.layers.set(layer.id, layer);
  }

  removeLayer(id: string): void {
    this.layers.delete(id);
  }

  removeSource(id: string): void {
    this.sources.delete(id);
  }

  getStyle(): { layers: FakeLayer[] } {
    return { layers: [...this.layers.values()] };
  }
}

interface FakeLayer {
  filter?: unknown;
  id: string;
  layout?: Record<string, unknown>;
  paint?: Record<string, unknown>;
  source: string;
  type: string;
}

const asMap = (fake: FakeMap): MapLibreMap => fake as unknown as MapLibreMap;

const SOURCE_ID = "itinerary-preview-source";
const CASING_LAYER = "itinerary-preview-line-casing";
const SOLID_LAYER = "itinerary-preview-line-solid";
const DASHED_LAYER = "itinerary-preview-line-dashed";
const SYMBOL_LAYER = "itinerary-preview-symbol";

/**
 * sourceData reads the FeatureCollection currently held by the preview source, so
 * a test asserts the painted features without reaching through the layer.
 */
const sourceData = (fake: FakeMap): FeatureCollection =>
  fake.sources.get(SOURCE_ID)?.data as FeatureCollection;

/**
 * ramp is the MapLibre zoom interpolation a shared width stop table becomes. Spelled
 * out here rather than imported from the renderer so the assertion states the shape
 * the SDK receives, and a change to how the expression is assembled has to be
 * restated deliberately.
 */
const ramp = (stops: readonly number[]): unknown[] => [
  "interpolate",
  ["linear"],
  ["zoom"],
  ...stops,
];

/** preview builds a render DTO with the given lines + waypoints. */
const preview = (
  lines: ItineraryPreviewRender["lines"],
  waypoints: ItineraryPreviewRender["waypoints"] = [],
): ItineraryPreviewRender => ({ lines, waypoints });

let fake: FakeMap;
let placement: FakePlacement;
let layer: ItineraryPreviewLayer;

beforeEach(() => {
  fake = new FakeMap();
  placement = new FakePlacement(fake);
  layer = new ItineraryPreviewLayer(asMap(fake), placement);
});

test("the first apply stands the source and the casing, solid, dashed, and symbol layers up", () => {
  layer.apply(
    preview(
      [
        {
          color: "#ff0000",
          coordinates: [
            [6, 45],
            [6.01, 45.01],
          ],
          dashed: false,
        },
      ],
      [{ color: "#00ff00", icon: "camping", lngLat: [6, 45] }],
    ),
  );

  expect(fake.addSourceCalls).toBe(1);
  expect(fake.layers.has(CASING_LAYER)).toBe(true);
  expect(fake.layers.has(SOLID_LAYER)).toBe(true);
  expect(fake.layers.has(DASHED_LAYER)).toBe(true);
  expect(fake.layers.has(SYMBOL_LAYER)).toBe(true);
});

test("the preview stroke is the itinerary tile stroke: casing, zoom ramp, round joins", () => {
  layer.apply(
    preview([
      { color: "#aa0000", coordinates: [[6, 45]], dashed: false },
      { color: "#aa0000", coordinates: [[6, 45]], dashed: true },
    ]),
  );

  // A draft is the itinerary it is one confirm away from becoming, so both line
  // layers take the tile contract's zoom ramp and round caps/joins rather than a
  // flat preview width. These are the SAME constants the backend manifest mirrors.
  for (const id of [SOLID_LAYER, DASHED_LAYER]) {
    expect(fake.layers.get(id)?.paint?.["line-width"]).toEqual(ramp(ITINERARY_LINE_WIDTH_STOPS));
    expect(fake.layers.get(id)?.layout).toEqual({ ...itineraryLineLayout });
  }

  // The casing is what carries the route over a busy base map. It is the same
  // near-white stroke, at the same wider ramp, the tiles paint beneath their lines.
  const casing = fake.layers.get(CASING_LAYER);
  expect(casing?.paint?.["line-color"]).toBe(ITINERARY_CASING_COLOR);
  expect(casing?.paint?.["line-opacity"]).toBe(ITINERARY_CASING_OPACITY);
  expect(casing?.paint?.["line-width"]).toEqual(ramp(ITINERARY_CASING_WIDTH_STOPS));
  expect(casing?.layout).toEqual({ ...itineraryLineLayout });

  // Filtered to the CHOSEN geometry, the one divergence from the tiles, whose
  // casing serves both line layers. Haloing the alternative would give the option
  // the reader did not take the visual weight of the one they did.
  expect(casing?.filter).toEqual([
    "all",
    ["==", ["geometry-type"], "LineString"],
    ["==", ["get", "dashed"], false],
  ]);
  // And never a dash: a dasharray is measured in line widths, so copied onto the
  // wider casing it would run long and drift out of phase with the line's own.
  expect(casing?.paint?.["line-dasharray"]).toBeUndefined();
});

test("a second apply upserts via setData rather than re-adding the source or layers", () => {
  const first = preview([{ color: "#ff0000", coordinates: [[6, 45]], dashed: false }]);
  layer.apply(first);

  const addSourceAfterFirst = fake.addSourceCalls;
  const addLayerAfterFirst = fake.addLayerCalls;

  layer.apply(
    preview([
      {
        color: "#0000ff",
        coordinates: [
          [7, 46],
          [7.01, 46.01],
        ],
        dashed: false,
      },
    ]),
  );

  // No new source/layer adds: the upsert is a single setData on the existing
  // geojson source.
  expect(fake.addSourceCalls).toBe(addSourceAfterFirst);
  expect(fake.addLayerCalls).toBe(addLayerAfterFirst);
  // The features reflect the latest apply, not the first.
  expect(sourceData(fake).features).toHaveLength(1);
  expect(sourceData(fake).features[0]?.geometry).toEqual({
    coordinates: [
      [7, 46],
      [7.01, 46.01],
    ],
    type: "LineString",
  });
});

test("a chosen line paints solid and a non-chosen line paints dashed, both carrying their color", () => {
  layer.apply(
    preview([
      {
        color: "#aa0000",
        coordinates: [
          [6, 45],
          [6.1, 45.1],
        ],
        dashed: false,
      },
      {
        color: "#aa0000",
        coordinates: [
          [6, 45],
          [6.2, 45.2],
        ],
        dashed: true,
      },
    ]),
  );

  const features = sourceData(fake).features;
  expect(features).toHaveLength(2);

  // Both line features carry their color (a data-driven line-color reads it) and
  // the dashed flag (the two line layers filter on it to split solid vs. dashed).
  expect(features[0]?.properties).toEqual({ color: "#aa0000", dashed: false });
  expect(features[1]?.properties).toEqual({ color: "#aa0000", dashed: true });

  // The solid layer filters to dashed === false, the dashed layer to dashed ===
  // true, so MapLibre routes each feature to exactly one line layer.
  expect(fake.layers.get(SOLID_LAYER)?.filter).toEqual([
    "all",
    ["==", ["geometry-type"], "LineString"],
    ["==", ["get", "dashed"], false],
  ]);
  expect(fake.layers.get(DASHED_LAYER)?.filter).toEqual([
    "all",
    ["==", ["geometry-type"], "LineString"],
    ["==", ["get", "dashed"], true],
  ]);

  // line-color is data-driven on both layers; only the dashed layer carries the
  // dash pattern (line-dasharray is not data-driven, hence the two-layer split).
  expect(fake.layers.get(SOLID_LAYER)?.paint?.["line-color"]).toEqual(["get", "color"]);
  expect(fake.layers.get(DASHED_LAYER)?.paint?.["line-color"]).toEqual(["get", "color"]);
  expect(fake.layers.get(SOLID_LAYER)?.paint?.["line-dasharray"]).toBeUndefined();
  expect(fake.layers.get(DASHED_LAYER)?.paint?.["line-dasharray"]).toEqual([2, 2]);
});

test("a waypoint paints a Point feature whose icon-image is the shared draft sprite id", () => {
  layer.apply(preview([], [{ color: "#3B82F6", icon: "camping", lngLat: [6.88, 45.85] }]));

  const features = sourceData(fake).features;
  expect(features).toHaveLength(1);
  expect(features[0]?.geometry).toEqual({ coordinates: [6.88, 45.85], type: "Point" });

  // The sprite id is the SAME contract the draft marker + the itinerary tiles
  // reference, so the missing-image resolver rasterizes one shared sprite. The
  // hex is lowercased and the leading # stripped.
  const expectedImage = draftIconImageId("camping", "#3B82F6");
  expect(expectedImage).toBe("section-icon-camping-3b82f6");
  expect(features[0]?.properties).toEqual({ iconImage: expectedImage });

  // The symbol layer reads the per-feature sprite via a data-driven icon-image,
  // scoped to Point features so it never stamps a line vertex.
  expect(fake.layers.get(SYMBOL_LAYER)?.layout?.["icon-image"]).toEqual(["get", "iconImage"]);
  expect(fake.layers.get(SYMBOL_LAYER)?.filter).toEqual(["==", ["geometry-type"], "Point"]);
});

test("clear takes every layer and the source off, and a second clear finds nothing to take", () => {
  layer.apply(preview([{ color: "#ff0000", coordinates: [[6, 45]], dashed: false }]));
  expect(fake.sources.has(SOURCE_ID)).toBe(true);

  layer.clear();

  expect(fake.sources.has(SOURCE_ID)).toBe(false);
  expect(fake.layers.has(CASING_LAYER)).toBe(false);
  expect(fake.layers.has(SOLID_LAYER)).toBe(false);
  expect(fake.layers.has(DASHED_LAYER)).toBe(false);
  expect(fake.layers.has(SYMBOL_LAYER)).toBe(false);
  expect(layer.read()).toBeNull();

  // A second clear with nothing on screen is a no-op (no throw on the missing
  // source/layers).
  expect(() => layer.clear()).not.toThrow();
});

test("clear before any apply is a no-op", () => {
  expect(() => layer.clear()).not.toThrow();
  expect(fake.sources.size).toBe(0);
  expect(fake.layers.size).toBe(0);
});

test("replay re-adds the source and re-seeds the last preview after a style reload", () => {
  const lastPreview = preview(
    [
      {
        color: "#123456",
        coordinates: [
          [6, 45],
          [6.5, 45.5],
        ],
        dashed: false,
      },
    ],
    [{ color: "#abcdef", icon: "flag-start", lngLat: [6, 45] }],
  );
  layer.apply(lastPreview);

  // Model a base-map switch: setStyle wipes every source + layer the client owns,
  // but the layer's lastPreview field still remembers what was painted.
  fake.sources.clear();
  fake.layers.clear();

  layer.replay();

  // The source + all four layers are back, re-seeded with the last preview's
  // features, so a terrain swap mid-preview keeps the draft on screen.
  expect(fake.sources.has(SOURCE_ID)).toBe(true);
  expect(fake.layers.has(CASING_LAYER)).toBe(true);
  expect(fake.layers.has(SOLID_LAYER)).toBe(true);
  expect(fake.layers.has(DASHED_LAYER)).toBe(true);
  expect(fake.layers.has(SYMBOL_LAYER)).toBe(true);
  expect(sourceData(fake).features).toHaveLength(2);
});

test("replay with no held preview is a no-op", () => {
  layer.replay();

  expect(fake.sources.size).toBe(0);
  expect(fake.layers.size).toBe(0);
});

test("replay after a clear is a no-op (the cleared preview is not resurrected)", () => {
  layer.apply(preview([{ color: "#ff0000", coordinates: [[6, 45]], dashed: false }]));
  layer.clear();

  fake.sources.clear();
  fake.layers.clear();

  layer.replay();

  expect(fake.sources.size).toBe(0);
  expect(fake.layers.size).toBe(0);
});

test("the preview bands with the itinerary ranks instead of on top of everything", () => {
  layer.apply(
    preview(
      [
        { color: "#ff0000", coordinates: [[6, 45]], dashed: false },
        { color: "#ff0000", coordinates: [[6, 45]], dashed: true },
      ],
      [{ color: "#ff0000", icon: "summit", lngLat: [6, 45] }],
    ),
  );

  // Every layer goes through the shared registry: an unranked add would land on
  // top of POIs, zones and overlays regardless of what it is.
  expect(placement.added.map((entry) => entry.rank)).toEqual([
    LayerRank.ITINERARY_LINE,
    LayerRank.ITINERARY_LINE,
    LayerRank.ITINERARY_LINE,
    LayerRank.ITINERARY_POINT,
  ]);
});

test("the casing sits under both lines and the chosen line paints over the alternative", () => {
  layer.apply(
    preview([
      { color: "#ff0000", coordinates: [[6, 45]], dashed: false },
      { color: "#ff0000", coordinates: [[6, 45]], dashed: true },
    ]),
  );

  const order = placement.added.map((entry) => entry.id);
  const casingAt = order.indexOf(CASING_LAYER);
  const dashedAt = order.indexOf(DASHED_LAYER);
  const solidAt = order.indexOf(SOLID_LAYER);

  // The three line layers share a rank, so they stack in add order. The casing is
  // the halo, so it goes down first or it paints over what it exists to outline.
  // Then the alternative, then the chosen geometry: the chosen one is the
  // deliverable and the alternative is the evidence beside it.
  expect(casingAt).toBe(0);
  expect(dashedAt).toBeGreaterThan(casingAt);
  expect(solidAt).toBeGreaterThan(dashedAt);
});

test("clear forgets every rank it claimed", () => {
  layer.apply(preview([{ color: "#ff0000", coordinates: [[6, 45]], dashed: false }]));
  layer.clear();

  // A layer left in the registry after removal would keep anchoring later
  // inserts against something no longer on the map.
  expect(placement.forgotten).toEqual(
    expect.arrayContaining([CASING_LAYER, SOLID_LAYER, DASHED_LAYER, SYMBOL_LAYER]),
  );
});
