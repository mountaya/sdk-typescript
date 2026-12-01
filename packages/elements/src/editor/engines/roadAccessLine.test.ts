// @vitest-environment happy-dom

import type { Map as MapLibreMap } from "maplibre-gl";
import { beforeEach, describe, expect, test } from "vite-plus/test";

import { FakePlacement } from "../../../test/placementFake.js";
import { roadAccessFeatures } from "../../data/rules/roadAccess.js";
import { lucideIconProvider } from "../../icons/rules/lucideMarkers.gen.js";
import { LayerRank } from "../../layers/rules/order.js";
import { RoadAccessLineEngine } from "./roadAccessLine.js";

/**
 * FakeMap models the slice of the MapLibre map the live stretches touch: a source registry whose
 * GeoJSON sources take `setData`, a layer registry, and an image registry that already holds
 * every image, so the warm pass the first draw starts registers nothing and draws no canvas.
 */
class FakeMap {
  readonly sources = new Map<string, { data: unknown; setData: (data: unknown) => void }>();
  readonly layers = new Map<string, { id: string; source: string; type: string }>();
  addSourceCalls = 0;
  addLayerCalls = 0;

  getSource(id: string): unknown {
    return this.sources.get(id);
  }

  addSource(id: string, source: { data: unknown; type: string }): void {
    this.addSourceCalls += 1;
    const stored = {
      ...source,
      setData: (data: unknown) => {
        stored.data = data;
      },
    };
    this.sources.set(id, stored);
  }

  removeSource(id: string): void {
    this.sources.delete(id);
  }

  getLayer(id: string): unknown {
    return this.layers.get(id);
  }

  addLayer(layer: { id: string; source: string; type: string }): void {
    this.addLayerCalls += 1;
    this.layers.set(layer.id, layer);
  }

  removeLayer(id: string): void {
    this.layers.delete(id);
  }

  hasImage(): boolean {
    return true;
  }
}

const asMap = (fake: FakeMap): MapLibreMap => fake as unknown as MapLibreMap;

const SOURCE = "itinerary-road-access-source";
const STRIPE_LAYER = "itinerary-road-access-stripe";
const ICON_LAYER = "itinerary-road-access-icon";

/** A routed line of four positions, its middle two over a private way. */
const routedLine = {
  coordinates: [
    [6.8, 45.9],
    [6.81, 45.9],
    [6.82, 45.9],
    [6.83, 45.9],
  ],
  type: "LineString" as const,
};

const privateStretch = roadAccessFeatures(routedLine, [
  { from_index: 1, to_index: 2, values: ["private"] },
]);

describe("RoadAccessLineEngine", () => {
  let fake: FakeMap;
  let placement: FakePlacement;
  let engine: RoadAccessLineEngine;

  beforeEach(() => {
    fake = new FakeMap();
    placement = new FakePlacement(fake);
    engine = new RoadAccessLineEngine(asMap(fake), placement, lucideIconProvider);
  });

  test("the first apply stands the source up with the stripes under the icons, at the CHROME rank", () => {
    engine.apply(privateStretch);

    expect(fake.sources.get(SOURCE)?.data).toEqual({
      features: privateStretch,
      type: "FeatureCollection",
    });
    // The icons are added after the stripes, so they sit on them, and both belong to the edit
    // in progress, so an overlay toggled on mid-edit lands under them.
    expect(placement.added).toEqual([
      { id: STRIPE_LAYER, rank: LayerRank.CHROME },
      { id: ICON_LAYER, rank: LayerRank.CHROME },
    ]);
    // GeoJSON, not the tiles: the live line names no source-layer.
    expect(fake.layers.get(STRIPE_LAYER)).not.toHaveProperty("source-layer");
  });

  test("a second apply moves the stretches with setData and adds nothing", () => {
    engine.apply(privateStretch);
    const forbidden = roadAccessFeatures(routedLine, [
      { from_index: 0, to_index: 1, values: ["no"] },
    ]);

    engine.apply(forbidden);

    expect(fake.addSourceCalls).toBe(1);
    expect(fake.addLayerCalls).toBe(2);
    expect(fake.sources.get(SOURCE)?.data).toEqual({
      features: forbidden,
      type: "FeatureCollection",
    });
  });

  test("applying no stretch takes the layers and the source off", () => {
    engine.apply(privateStretch);

    engine.apply([]);

    expect(fake.sources.has(SOURCE)).toBe(false);
    expect(fake.layers.size).toBe(0);
  });

  test("clear takes the layers off before the source, and a second clear does nothing", () => {
    engine.apply(privateStretch);

    engine.clear();
    engine.clear();

    expect(fake.sources.has(SOURCE)).toBe(false);
    expect(fake.layers.size).toBe(0);
    expect(placement.forgotten).toEqual([STRIPE_LAYER, ICON_LAYER, STRIPE_LAYER, ICON_LAYER]);
  });

  test("replay draws the last stretches again on a style a base-map switch wiped", () => {
    engine.apply(privateStretch);
    // The switch takes every source and layer the client added off the style.
    fake.sources.clear();
    fake.layers.clear();

    engine.replay();

    expect(fake.sources.get(SOURCE)?.data).toEqual({
      features: privateStretch,
      type: "FeatureCollection",
    });
    expect(fake.layers.has(STRIPE_LAYER)).toBe(true);
    expect(fake.layers.has(ICON_LAYER)).toBe(true);
  });

  test("replay draws nothing after a clear, or after the stretches were forgotten", () => {
    engine.apply(privateStretch);
    engine.clear();
    engine.replay();

    expect(fake.sources.has(SOURCE)).toBe(false);

    engine.apply(privateStretch);
    fake.sources.clear();
    fake.layers.clear();
    engine.forgetFeatures();
    engine.replay();

    expect(fake.sources.has(SOURCE)).toBe(false);
    expect(fake.layers.size).toBe(0);
  });
});
