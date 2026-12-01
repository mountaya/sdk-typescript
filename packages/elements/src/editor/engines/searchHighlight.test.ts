// @vitest-environment happy-dom

import type { Feature } from "geojson";
import type { AddLayerObject, Map as MapLibreMap, SourceSpecification } from "maplibre-gl";
import { describe, expect, test, vi } from "vite-plus/test";

import type { MapEventEngine } from "../../compose/engines/events.js";
import { poiIconImageId } from "../../compose/rules/markerSprite.js";
import { DEFAULT_ACCENT } from "../../editing/rules/accent.js";
import type { LayerPlacement } from "../../editing/rules/placement.js";
import { MountayaElementsError } from "../../errors/rules/errors.js";
import { lucideIconProvider } from "../../icons/rules/lucideMarkers.gen.js";
import type { IconProvider } from "../../icons/rules/provider.js";
import { poiCategoryStyles } from "../../layers/rules/pois.js";
import { loadPoiIcon } from "../rules/icons.js";
import { SearchHighlightLayer } from "./searchHighlight.js";

/**
 * harness builds a SearchHighlightLayer over doubles of the seams it is handed: a map that
 * keeps its sources and reports every sprite as registered, mounted in a container that declares
 * `accent` when one is given, a placement that keeps the layers it is asked to add, and an event
 * engine whose style is always loaded.
 */
const harness = (icons: IconProvider = lucideIconProvider, accent?: string) => {
  const sources = new Map<string, SourceSpecification>();
  const layers: AddLayerObject[] = [];
  // Attached, since a detached element computes no style.
  const container = document.createElement("div");
  if (accent !== undefined) {
    container.style.setProperty("--mtya-accent", accent);
  }
  document.body.append(container);

  const map = {
    addImage: vi.fn(),
    addSource: (id: string, source: SourceSpecification) => {
      sources.set(id, source);
    },
    getContainer: () => container,
    getSource: (id: string) => sources.get(id),
    hasImage: () => true,
    removeSource: (id: string) => {
      sources.delete(id);
    },
  } as unknown as MapLibreMap;
  const placement: LayerPlacement = {
    addLayerOrdered: (spec) => {
      layers.push(spec);
    },
    forgetLayerRank: (layerId) => {
      const index = layers.findIndex((layer) => layer.id === layerId);
      if (index !== -1) {
        layers.splice(index, 1);
      }
    },
  };
  const events = {
    afterStyleLoad: (fn: () => void) => {
      fn();
    },
  } as unknown as MapEventEngine;
  const build = () => new SearchHighlightLayer(map, placement, events, icons);

  return { build, layers, sources };
};

/** providerWith answers the bundled set with some of its numbers replaced. */
const providerWith = (numbers: Partial<Pick<IconProvider, "strokeWidth" | "viewBox">>) => ({
  ...lucideIconProvider,
  ...numbers,
});

describe("a glyph set whose numbers no sprite can be drawn with", () => {
  test.each([Number.NaN, Number.POSITIVE_INFINITY, -24, 0])(
    "a view box of %s is refused by name at construction",
    (viewBox) => {
      const { build } = harness(providerWith({ viewBox }));

      expect(build).toThrow(MountayaElementsError);
      expect(build).toThrow(`SearchHighlightLayer: icons.viewBox is ${String(viewBox)}`);
    },
  );

  test.each([Number.NaN, Number.POSITIVE_INFINITY, -2, 0])(
    "a stroke width of %s under a stroke set is refused by name at construction",
    (strokeWidth) => {
      const { build } = harness(providerWith({ strokeWidth }));

      expect(build).toThrow(MountayaElementsError);
      expect(build).toThrow(`SearchHighlightLayer: icons.strokeWidth is ${String(strokeWidth)}`);
    },
  );

  test("a fill set that states a stroke width of 0 is taken, since a fill reads none", () => {
    const { build } = harness({ ...providerWith({ strokeWidth: 0 }), paint: "fill" });

    expect(build).not.toThrow();
  });

  test("the bundled set is taken", () => {
    const { build } = harness();

    expect(build).not.toThrow();
  });
});

/** featuresOf reads the features of the collection a highlight's source holds. */
const featuresOf = (source: SourceSpecification | undefined): Feature[] => {
  if (source?.type !== "geojson" || typeof source.data === "string") {
    return [];
  }

  const { data } = source;

  return data.type === "FeatureCollection" ? data.features : [];
};

/** pointOf reads the point a highlight's source holds. */
const pointOf = (source: SourceSpecification | undefined): unknown => {
  const [feature] = featuresOf(source);

  return feature?.geometry.type === "Point" ? feature.geometry.coordinates : undefined;
};

/** paintOf reads one paint property of a layer, whatever the layer's type. */
const paintOf = (layer: AddLayerObject | undefined, name: string): unknown => {
  if (layer === undefined || !("paint" in layer) || layer.paint === undefined) {
    return undefined;
  }

  return Object.entries(layer.paint).find(([key]) => key === name)?.[1];
};

/** ringOf reads the outer ring of the polygon a highlight's source holds. */
const ringOf = (source: SourceSpecification | undefined): unknown => {
  const [feature] = featuresOf(source);

  return feature?.geometry.type === "Polygon" ? feature.geometry.coordinates[0] : undefined;
};

describe("a way with no line to trace", () => {
  test("is traced as the dashed rectangle of its bounds", () => {
    const { build, layers, sources } = harness();

    build().set({ anchor: [6.5, 45.5], bounds: [6, 45, 7, 46], kind: "way" });

    expect(layers.map((layer) => layer.id)).toEqual([
      "search-highlight-bounds-fill",
      "search-highlight-bounds",
    ]);
    expect(ringOf(sources.get("search-highlight"))).toEqual([
      [6, 45],
      [7, 45],
      [7, 46],
      [6, 46],
      [6, 45],
    ]);
  });

  test("is traced across the antimeridian when its bounds are written west of east", () => {
    const { build, layers, sources } = harness();

    // Fiji's side of the line: one degree wide, from 179.5 east to 179.5 west.
    build().set({ anchor: [179.9, -16.5], bounds: [179.5, -17, -179.5, -16], kind: "way" });

    expect(layers.map((layer) => layer.id)).toEqual([
      "search-highlight-bounds-fill",
      "search-highlight-bounds",
    ]);
    // The east edge is written a turn further east, so the ring runs one degree across the line
    // and never the long way around the world.
    expect(ringOf(sources.get("search-highlight"))).toEqual([
      [179.5, -17],
      [180.5, -17],
      [180.5, -16],
      [179.5, -16],
      [179.5, -17],
    ]);
  });

  test.each<{ bounds: [number, number, number, number]; name: string }>([
    { bounds: [6, 45, 6, 46], name: "no width" },
    { bounds: [6, 45, 7, 45], name: "no height" },
    { bounds: [6, 46, 7, 45], name: "its south edge north of its north edge" },
    { bounds: [Number.NaN, 45, 7, 46], name: "an edge that is no number" },
    { bounds: [6, 45, Number.POSITIVE_INFINITY, 46], name: "an edge at an infinity" },
    // Written as a box across the antimeridian, and one meridian all the same: the line under
    // both of its names, then a meridian and the same one a turn further west.
    { bounds: [180, 45, -180, 46], name: "its two meridians one, written 180 and -180" },
    { bounds: [190, 45, -170, 46], name: "its two meridians one, written a turn apart" },
    // A turn further east the east edge still lies west of the west edge, so no ring runs
    // eastward from one to the other.
    { bounds: [200, 45, -170, 46], name: "its east edge more than a turn west of its west edge" },
  ])("falls back to the pin at its anchor for bounds with $name", ({ bounds }) => {
    const { build, layers, sources } = harness();

    build().set({ anchor: [6.5, 45.5], bounds, kind: "way" });

    expect(layers.map((layer) => layer.id)).toEqual(["search-highlight-place"]);
    expect(pointOf(sources.get("search-highlight"))).toEqual([6.5, 45.5]);
  });
});

/**
 * iconImageOf reads the image a layer's layout names, whatever the layer's type: the union a
 * placement is handed does not narrow to a symbol layer's layout by its `type` alone.
 */
const iconImageOf = (layer: AddLayerObject | undefined): unknown => {
  if (layer === undefined || !("layout" in layer) || layer.layout === undefined) {
    return undefined;
  }

  return Object.entries(layer.layout).find(([name]) => name === "icon-image")?.[1];
};

describe("a POI result", () => {
  test("is drawn with the image the sprite loader registers for its category", async () => {
    const { build, layers } = harness();
    const style = poiCategoryStyles.VIEWPOINT;

    build().set({ category: "VIEWPOINT", kind: "poi", point: [6.5, 45.5] });

    expect(layers.map((layer) => layer.id)).toEqual(["search-highlight-poi"]);
    // One builder for the id: the layer names it and the loader registers under it.
    const registered = { hasImage: () => true } as unknown as Parameters<typeof loadPoiIcon>[0];
    expect(iconImageOf(layers[0])).toBe(poiIconImageId(style.icon, style.color));
    expect(iconImageOf(layers[0])).toBe(
      await loadPoiIcon(registered, style.icon, style.color, lucideIconProvider),
    );
  });
});

describe("a place result", () => {
  test("is the POI's own pin in the accent, carrying the point glyph", () => {
    const { build, layers, sources } = harness();

    build().set({ kind: "place", point: [6.86, 45.83] });

    expect(layers.map((layer) => layer.id)).toEqual(["search-highlight-place"]);
    expect(iconImageOf(layers[0])).toBe(poiIconImageId("point", DEFAULT_ACCENT));
    expect(pointOf(sources.get("search-highlight"))).toEqual([6.86, 45.83]);
  });

  test("takes the accent the map's container is drawn under", () => {
    const { build, layers } = harness(lucideIconProvider, "#E8590C");

    build().set({ kind: "place", point: [6.86, 45.83] });

    expect(iconImageOf(layers[0])).toBe(poiIconImageId("point", "#e8590c"));
  });

  test("falls back to the map pin under a glyph set with no point", () => {
    const icons: IconProvider = {
      ...lucideIconProvider,
      has: (name) => name !== "point" && lucideIconProvider.has(name),
    };
    const { build, layers } = harness(icons);

    build().set({ kind: "place", point: [6.86, 45.83] });

    expect(iconImageOf(layers[0])).toBe(poiIconImageId("map-pin", DEFAULT_ACCENT));
  });
});

describe("a way with a line", () => {
  const line: [number, number][] = [
    [6.8, 45.8],
    [6.85, 45.82],
    [6.9, 45.85],
  ];

  test("is drawn as a halo, a white casing and the line in the accent, with its two ends", () => {
    const { build, layers, sources } = harness(lucideIconProvider, "#e8590c");

    build().set({ anchor: [6.85, 45.82], coordinates: line, kind: "way" });

    expect(layers.map((layer) => layer.id)).toEqual([
      "search-highlight-halo",
      "search-highlight-casing",
      "search-highlight-line",
      "search-highlight-endpoints",
    ]);
    expect(paintOf(layers[0], "line-color")).toBe("#e8590c");
    expect(paintOf(layers[1], "line-color")).toBe("#ffffff");
    expect(paintOf(layers[2], "line-color")).toBe("#e8590c");
    expect(paintOf(layers[3], "circle-color")).toBe("#e8590c");

    // One source: the line, then its two ends as points, which the dots alone read.
    expect(featuresOf(sources.get("search-highlight")).map(({ geometry }) => geometry)).toEqual([
      { coordinates: line, type: "LineString" },
      { coordinates: [6.8, 45.8], type: "Point" },
      { coordinates: [6.9, 45.85], type: "Point" },
    ]);
  });

  test("is no longer orange", () => {
    const { build, layers } = harness();

    build().set({ anchor: [6.85, 45.82], coordinates: line, kind: "way" });

    for (const layer of layers) {
      expect(paintOf(layer, "line-color")).not.toBe("#FF6B00");
    }
    expect(paintOf(layers[2], "line-color")).toBe(DEFAULT_ACCENT);
  });

  test("leaves nothing behind once the highlight is cleared", () => {
    const { build, layers, sources } = harness();
    const highlight = build();

    highlight.set({ anchor: [6.85, 45.82], coordinates: line, kind: "way" });
    highlight.set(null);

    expect(layers).toEqual([]);
    expect([...sources.keys()]).toEqual([]);
  });
});
