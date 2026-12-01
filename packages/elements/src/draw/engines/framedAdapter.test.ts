// @vitest-environment happy-dom

import type { FeatureCollection, Polygon } from "geojson";
import type { Map as MapLibreMap } from "maplibre-gl";
import { TerraDraw, TerraDrawPolygonMode } from "terra-draw";
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";

import type { DrawFrame } from "../rules/drawFrame.js";
import { FramedMapLibreAdapter } from "./framedAdapter.js";

/**
 * The framed adapter is TerraDraw's MapLibre adapter with a frame between the library and the
 * map, so these cases stand a recording map under the real adapter and, for what reaches a
 * source, the real TerraDraw over it. The map projects a degree to ten pixels around its centre,
 * as a renderer does: the centre is the middle of the container, whichever copy it sits on.
 */

/** PIXELS_PER_DEGREE is the scale of the recording map. */
const PIXELS_PER_DEGREE = 10;

/** recordingMap is the slice of a MapLibre map the adapter reads and writes, with what it was handed. */
const recordingMap = (centerLongitude: number) => {
  const center = { lat: 0, lng: centerLongitude };
  // Whether the renderer holds a style at all, which it does not while its WebGL context is
  // lost: MapLibre drops the style, answers no source and no layer, and throws from a removal,
  // which it makes through the style it no longer holds.
  const style = { lost: false };
  const sources = new Map<string, FeatureCollection[]>();
  const layers = new Set<string>();
  const removed: string[] = [];
  /** heldStyle is the style a removal goes through, or MapLibre's own failure without one. */
  const heldStyle = (member: string): void => {
    if (style.lost) {
      throw new TypeError(`Cannot read properties of null (reading '${member}')`);
    }
  };
  const projected: Array<{ lat: number; lng: number }> = [];
  const canvas = document.createElement("canvas");
  const container = document.createElement("div");
  const handler = { disable: () => {}, enable: () => {}, isEnabled: () => true };

  const map = {
    addLayer: (layer: { id: string }) => {
      layers.add(layer.id);
    },
    addSource: (id: string) => {
      sources.set(id, []);
    },
    doubleClickZoom: handler,
    dragPan: handler,
    dragRotate: handler,
    getCanvas: () => canvas,
    getCenter: () => ({ ...center }),
    getContainer: () => container,
    getLayer: (id: string) => (style.lost || !layers.has(id) ? undefined : { id }),
    getSource: (id: string) =>
      style.lost || !sources.has(id)
        ? undefined
        : {
            setData: (data: FeatureCollection) => {
              sources.get(id)?.push(data);
            },
          },
    project: (lngLat: { lat: number; lng: number }) => {
      projected.push(lngLat);

      return {
        x: (lngLat.lng - center.lng) * PIXELS_PER_DEGREE,
        y: (center.lat - lngLat.lat) * PIXELS_PER_DEGREE,
      };
    },
    // MapLibre reports a layer it does not hold as an error event, and throws for a source.
    removeLayer: (id: string) => {
      heldStyle("removeLayer");
      if (layers.delete(id)) {
        removed.push(id);
      }
    },
    removeSource: (id: string) => {
      heldStyle("removeSource");
      if (!sources.delete(id)) {
        throw new Error(`There is no source with this ID=${id}`);
      }

      removed.push(id);
    },
    unproject: (point: { x: number; y: number }) => ({
      lat: center.lat - point.y / PIXELS_PER_DEGREE,
      lng: center.lng + point.x / PIXELS_PER_DEGREE,
    }),
    version: "5.0.0",
  } as unknown as MapLibreMap;

  return { center, layers, map, projected, removed, sources, style };
};

/** heldRing is the ring from 179.4 to 180.6 as the library holds it in the frame at 180. */
const heldRing: Polygon = {
  coordinates: [
    [
      [-0.6, -17],
      [0.6, -17],
      [0.6, -16],
      [-0.6, -16],
      [-0.6, -17],
    ],
  ],
  type: "Polygon",
};

/** drawnLongitudes reads the longitudes of the last polygon a source was handed. */
const drawnLongitudes = (written: FeatureCollection[] | undefined): number[] => {
  const geometry = written?.at(-1)?.features[0]?.geometry;

  return geometry?.type === "Polygon"
    ? (geometry.coordinates[0] ?? []).map(([lng = Number.NaN]) => lng)
    : [];
};

beforeEach(() => {
  // The adapter renders on the next animation frame. Run at once, a write reaches its source
  // inside the call that made it.
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    callback(0);

    return 1;
  });
  vi.stubGlobal("cancelAnimationFrame", () => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("what reaches the map's source", () => {
  /** startDraw starts the real TerraDraw over the framed adapter, with one polygon mode. */
  const startDraw = (frame: DrawFrame) => {
    const { map, sources } = recordingMap(179.9);
    const draw = new TerraDraw({
      adapter: new FramedMapLibreAdapter({ map, prefixId: "td-framed" }, frame),
      idStrategy: { getId: () => "drawn", isValidId: (id) => typeof id === "string" },
      modes: [new TerraDrawPolygonMode()],
    });
    draw.start();

    return { draw, sources };
  };

  test("a ring held in the frame at 180 is drawn at its world longitudes, past 180", () => {
    const { draw, sources } = startDraw({ longitude: 180 });

    draw.addFeatures([
      { geometry: heldRing, id: "zone-1", properties: { mode: "polygon" }, type: "Feature" },
    ]);

    expect(drawnLongitudes(sources.get("td-framed-polygon"))).toEqual([
      179.4, 180.6, 180.6, 179.4, 179.4,
    ]);
    // The library's own copy stays as it holds it.
    expect(draw.getSnapshotFeature("zone-1")?.geometry).toEqual(heldRing);
  });

  test("in the frame at zero the map is handed what the library holds", () => {
    const { draw, sources } = startDraw({ longitude: 0 });

    draw.addFeatures([
      { geometry: heldRing, id: "zone-1", properties: { mode: "polygon" }, type: "Feature" },
    ]);

    expect(drawnLongitudes(sources.get("td-framed-polygon"))).toEqual([-0.6, 0.6, 0.6, -0.6, -0.6]);
  });

  test("a frame that moves is the frame of the next render", () => {
    const frame: DrawFrame = { longitude: 0 };
    const { draw, sources } = startDraw(frame);
    draw.addFeatures([
      { geometry: heldRing, id: "zone-1", properties: { mode: "polygon" }, type: "Feature" },
    ]);

    frame.longitude = -180;
    draw.updateFeatureGeometry("zone-1", heldRing);

    expect(drawnLongitudes(sources.get("td-framed-polygon"))).toEqual([
      -180.6, -179.4, -179.4, -180.6, -180.6,
    ]);
  });
});

describe("between the library and the screen", () => {
  test("a held position lands on the pixel its world longitude is drawn at", () => {
    const { map, projected } = recordingMap(179.9);
    const adapter = new FramedMapLibreAdapter({ map, prefixId: "td-framed" }, { longitude: 180 });

    const pixel = adapter.project(0.6, -17);

    expect(projected.at(-1)).toEqual({ lat: -17, lng: 180.6 });
    expect(pixel.x).toBeCloseTo(7, 9);
  });

  test("a pixel reads the longitude the library holds for the place under it", () => {
    const { map } = recordingMap(179.9);
    const adapter = new FramedMapLibreAdapter({ map, prefixId: "td-framed" }, { longitude: 180 });

    // Seven pixels east of a centre at 179.9 is the meridian at 180.6, held as 0.6.
    expect(adapter.unproject(7, 0).lng).toBeCloseTo(0.6, 9);
    expect(adapter.unproject(7, 0).lat).toBe(0);
  });

  test("with the map's centre across the line the same place is under the same pointer", () => {
    // The renderer keeps its centre within one turn, so east of the line the centre reads
    // -179.9 and the meridian at 180.6 is on screen as -179.4.
    const { map, projected } = recordingMap(-179.9);
    const adapter = new FramedMapLibreAdapter({ map, prefixId: "td-framed" }, { longitude: 180 });

    const pixel = adapter.project(0.6, -17);

    expect(projected.at(-1)?.lng).toBeCloseTo(-179.4, 9);
    expect(pixel.x).toBeCloseTo(5, 9);
    expect(adapter.unproject(5, 0).lng).toBeCloseTo(0.6, 9);
  });

  test("a pointer event is read through the frame", () => {
    const { map } = recordingMap(179.9);
    const adapter = new FramedMapLibreAdapter({ map, prefixId: "td-framed" }, { longitude: 180 });

    const position = adapter.getLngLatFromEvent(
      new MouseEvent("pointermove", { clientX: 7, clientY: 0 }),
    );

    expect(position?.lng).toBeCloseTo(0.6, 9);
  });

  test("a projection and its inverse agree in every frame, wherever the centre sits", () => {
    for (const frameLongitude of [-180, 0, 180]) {
      for (const centerLongitude of [-179.9, -90, 0, 90, 179.9]) {
        const { map } = recordingMap(centerLongitude);
        const adapter = new FramedMapLibreAdapter(
          { map, prefixId: "td-framed" },
          { longitude: frameLongitude },
        );
        const { x, y } = adapter.project(12.5, 3);

        expect(adapter.unproject(x, y).lng).toBeCloseTo(12.5, 9);
        expect(adapter.unproject(x, y).lat).toBeCloseTo(3, 9);
      }
    }
  });

  test("in the frame at zero the map is asked for what the library asked, and its centre is not read", () => {
    const { map, projected } = recordingMap(120);
    const getCenter = vi.spyOn(map, "getCenter");
    const adapter = new FramedMapLibreAdapter({ map, prefixId: "td-framed" }, { longitude: 0 });

    adapter.project(121, 3);
    const read = adapter.unproject(10, 0);

    expect(projected.at(-1)).toEqual({ lat: 3, lng: 121 });
    expect(read.lng).toBe(121);
    expect(getCenter).not.toHaveBeenCalled();
  });
});

describe("a write while the map holds none of the edit's sources", () => {
  test("is drawn nowhere and throws nothing, in the frame of the write or in a clear", () => {
    const { map, sources, style } = recordingMap(0);
    const draw = new TerraDraw({
      adapter: new FramedMapLibreAdapter({ map, prefixId: "td-framed" }, { longitude: 0 }),
      idStrategy: { getId: () => "drawn", isValidId: (id) => typeof id === "string" },
      modes: [new TerraDrawPolygonMode()],
    });
    draw.start();
    const written = [...sources.values()].map((list) => list.length);

    style.lost = true;
    expect(() => {
      draw.addFeatures([{ geometry: heldRing, properties: { mode: "polygon" }, type: "Feature" }]);
      draw.clear();
    }).not.toThrow();

    expect([...sources.values()].map((list) => list.length)).toEqual(written);
  });
});

describe("the library stopped as its edit ends", () => {
  /** startedDraw starts the real TerraDraw over the framed adapter on a recording map. */
  const startedDraw = () => {
    const recorded = recordingMap(0);
    const draw = new TerraDraw({
      adapter: new FramedMapLibreAdapter(
        { map: recorded.map, prefixId: "td-framed" },
        { longitude: 0 },
      ),
      idStrategy: { getId: () => "drawn", isValidId: (id) => typeof id === "string" },
      modes: [new TerraDrawPolygonMode()],
    });
    draw.start();

    return { ...recorded, draw };
  };

  test("takes each of its layers and sources off the map that holds them", () => {
    const { draw, layers, removed, sources } = startedDraw();
    const added = [...layers, ...sources.keys()].sort();

    draw.stop();

    expect(removed.sort()).toEqual(added);
    expect([...layers, ...sources.keys()]).toEqual([]);
  });

  test("throws nothing on a map that holds no style, and takes nothing off it", () => {
    // MapLibre holds no style while the renderer's WebGL context is lost, and a client disposed
    // then ends its edits on that map. The style kept aside for the context's return goes with
    // the map: nothing of the edit is left on a style the map draws.
    const { draw, removed, style } = startedDraw();
    style.lost = true;

    expect(() => draw.stop()).not.toThrow();
    expect(removed).toEqual([]);
    expect(draw.enabled).toBe(false);
  });

  test("throws nothing for a layer or a source the map no longer holds", () => {
    const { draw, layers, removed, sources } = startedDraw();
    const [layer] = [...layers];
    const [source] = [...sources.keys()];
    if (layer === undefined || source === undefined) {
      throw new Error("the library drew no layer and no source");
    }
    layers.delete(layer);
    sources.delete(source);

    expect(() => draw.stop()).not.toThrow();
    expect(removed).not.toContain(layer);
    expect(removed).not.toContain(source);
    expect([...layers, ...sources.keys()]).toEqual([]);
  });
});
