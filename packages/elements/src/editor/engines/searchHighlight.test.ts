// @vitest-environment happy-dom

import type { AddLayerObject, Map as MapLibreMap, SourceSpecification } from "maplibre-gl";
import { describe, expect, test, vi } from "vitest";

import type { MapEventEngine } from "../../compose/engines/events.js";
import type { MarkerOptions } from "../../compose/rules/types.js";
import type { LayerPlacement } from "../../editing/rules/placement.js";
import { MountayaElementsError } from "../../errors/rules/errors.js";
import { lucideIconProvider } from "../../icons/rules/lucideMarkers.gen.js";
import type { IconProvider } from "../../icons/rules/provider.js";
import { poiCategoryStyles } from "../../layers/rules/pois.js";
import { loadPoiIcon, poiIconImageId } from "../rules/icons.js";
import type { MarkerPlacement } from "../rules/markerPlacement.js";
import { SearchHighlightLayer } from "./searchHighlight.js";

/**
 * harness builds a SearchHighlightLayer over doubles of the seams it is handed: a map that
 * keeps its sources and reports every sprite as registered, a placement that keeps the layers it
 * is asked to add, an event engine whose style is always loaded, and a marker registry.
 */
const harness = (icons: IconProvider = lucideIconProvider) => {
  const sources = new Map<string, SourceSpecification>();
  const layers: AddLayerObject[] = [];
  const markers: MarkerOptions[] = [];

  const map = {
    addImage: vi.fn(),
    addSource: (id: string, source: SourceSpecification) => {
      sources.set(id, source);
    },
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
  const markerPlacement: MarkerPlacement = {
    add: (marker) => {
      markers.push(marker);
    },
    remove: (id) => {
      const index = markers.findIndex((marker) => marker.id === id);
      if (index !== -1) {
        markers.splice(index, 1);
      }
    },
  };

  const build = () => new SearchHighlightLayer(map, placement, events, markerPlacement, icons);

  return { build, layers, markers, sources };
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

/** ringOf reads the outer ring of the polygon a highlight's source holds. */
const ringOf = (source: SourceSpecification | undefined): unknown => {
  if (source?.type !== "geojson" || typeof source.data === "string") {
    return undefined;
  }

  const { data } = source;
  if (data.type !== "Feature" || data.geometry.type !== "Polygon") {
    return undefined;
  }

  return data.geometry.coordinates[0];
};

describe("a way with no line to trace", () => {
  test("is traced as the dashed rectangle of its bounds", () => {
    const { build, layers, markers, sources } = harness();

    build().set({ anchor: [6.5, 45.5], bounds: [6, 45, 7, 46], kind: "way" });

    expect(layers.map((layer) => layer.id)).toEqual(["search-highlight-bounds"]);
    expect(ringOf(sources.get("search-highlight"))).toEqual([
      [6, 45],
      [7, 45],
      [7, 46],
      [6, 46],
      [6, 45],
    ]);
    expect(markers).toEqual([]);
  });

  test("is traced across the antimeridian when its bounds are written west of east", () => {
    const { build, layers, markers, sources } = harness();

    // Fiji's side of the line: one degree wide, from 179.5 east to 179.5 west.
    build().set({ anchor: [179.9, -16.5], bounds: [179.5, -17, -179.5, -16], kind: "way" });

    expect(layers.map((layer) => layer.id)).toEqual(["search-highlight-bounds"]);
    // The east edge is written a turn further east, so the ring runs one degree across the line
    // and never the long way around the world.
    expect(ringOf(sources.get("search-highlight"))).toEqual([
      [179.5, -17],
      [180.5, -17],
      [180.5, -16],
      [179.5, -16],
      [179.5, -17],
    ]);
    expect(markers).toEqual([]);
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
    const { build, layers, markers } = harness();

    build().set({ anchor: [6.5, 45.5], bounds, kind: "way" });

    expect(layers).toEqual([]);
    expect(markers).toEqual([{ id: "search-place-pin", lngLat: [6.5, 45.5] }]);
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
