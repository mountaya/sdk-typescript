import type { Map as MapLibreMap } from "maplibre-gl";
import { expect, test } from "vite-plus/test";

import { FakePlacement } from "../../../test/placementFake.js";
import { LayerRank } from "../../layers/rules/order.js";
import type { WaypointDraftSnapshot } from "../rules/types.js";
import { DraftWaypointMarker } from "./draftMarker.js";

/**
 * The draft marker owns exactly one GeoJSON source and one symbol layer and
 * mutates them through a handful of MapLibre map methods. FakeMap models just
 * those: a source registry whose GeoJSON entries carry a recording `setData`, a
 * layer registry tracking each layer's `icon-image`, and the add/remove/get
 * methods the marker calls. It lets the suite assert the marker stands the
 * source + layer up once, updates the feature in place on a re-apply, repaints
 * the icon on a style change, and tears both down, without a GL context.
 */
class FakeMap {
  // The data last handed to the source, via addSource or setData: the rendered
  // feature the marker is showing.
  sourceData: unknown = null;
  // The current icon-image of the symbol layer, written at addLayer and updated
  // by setLayoutProperty; null while no layer exists.
  layerIconImage: string | null = null;
  setDataCalls = 0;
  addSourceCalls = 0;
  addLayerCalls = 0;

  private hasSource = false;
  private hasLayer = false;

  getSource(id: string): { setData: (data: unknown) => void; type: "geojson" } | undefined {
    if (id !== "td-waypoint-draft-source" || !this.hasSource) {
      return undefined;
    }

    // A GeoJSON source states its type, as the renderer's does.
    return {
      type: "geojson",
      setData: (data: unknown) => {
        this.sourceData = data;
        this.setDataCalls += 1;
      },
    };
  }

  addSource(_id: string, source: { data: unknown }): void {
    this.hasSource = true;
    this.sourceData = source.data;
    this.addSourceCalls += 1;
  }

  removeSource(_id: string): void {
    this.hasSource = false;
  }

  getLayer(id: string): { id: string } | undefined {
    return id === "td-waypoint-draft-layer" && this.hasLayer ? { id } : undefined;
  }

  addLayer(layer: { id: string; layout: { "icon-image": string } }): void {
    this.hasLayer = true;
    this.layerIconImage = layer.layout["icon-image"];
    this.addLayerCalls += 1;
  }

  removeLayer(_id: string): void {
    this.hasLayer = false;
  }

  setLayoutProperty(_id: string, _name: string, value: string): void {
    this.layerIconImage = value;
  }

  /** wipeStyle drops the source + layer the way setStyle does on a base-map switch. */
  wipeStyle(): void {
    this.hasSource = false;
    this.hasLayer = false;
  }
}

const snapshot = (overrides: Partial<WaypointDraftSnapshot> = {}): WaypointDraftSnapshot => ({
  color: "#FF8800",
  icon: "pin",
  lngLat: [6.5, 45.2],
  ...overrides,
});

const build = (): { map: FakeMap; marker: DraftWaypointMarker; placement: FakePlacement } => {
  const map = new FakeMap();
  const placement = new FakePlacement(map);
  const marker = new DraftWaypointMarker(map as unknown as MapLibreMap, placement);

  return { map, marker, placement };
};

test("the first apply stands the source and symbol layer up once", () => {
  const { map, marker } = build();

  marker.apply(snapshot());

  expect(map.addSourceCalls).toBe(1);
  expect(map.addLayerCalls).toBe(1);
  expect(map.setDataCalls).toBe(0);
});

test("the symbol layer references the catalog sprite id for the icon and lowercased hex", () => {
  const { map, marker } = build();

  marker.apply(snapshot({ color: "#AABBCC", icon: "summit" }));

  // section-icon-<icon>-<lowercase-hex-without-#> mirrors the backend tile sprite
  // contract so the missing-image resolver rasterizes the same image.
  expect(map.layerIconImage).toBe("section-icon-summit-aabbcc");
});

test("a re-apply updates the feature in place rather than re-adding the source", () => {
  const { map, marker } = build();

  marker.apply(snapshot());
  marker.apply(snapshot({ lngLat: [7.1, 45.9] }));

  // The source is stood up once; the second placement flows through setData.
  expect(map.addSourceCalls).toBe(1);
  expect(map.setDataCalls).toBe(1);
  expect(map.sourceData).toMatchObject({
    geometry: { coordinates: [7.1, 45.9], type: "Point" },
  });
});

test("setStyle repaints the existing marker's icon without re-applying", () => {
  const { map, marker } = build();

  marker.apply(snapshot({ color: "#FF8800", icon: "pin" }));
  marker.setStyle({ color: "#00FF00", icon: "flag" });

  expect(map.layerIconImage).toBe("section-icon-flag-00ff00");
  // No new placement landed, so the source was not re-fed.
  expect(map.setDataCalls).toBe(0);
});

test("setStyle before any placement is a no-op", () => {
  const { map, marker } = build();

  marker.setStyle({ color: "#00FF00", icon: "flag" });

  expect(map.addLayerCalls).toBe(0);
  expect(map.layerIconImage).toBeNull();
});

test("read returns the latest snapshot and null once cleared", () => {
  const { marker } = build();

  marker.apply(snapshot({ icon: "summit" }));
  expect(marker.read()).toEqual(snapshot({ icon: "summit" }));

  marker.clear();
  expect(marker.read()).toBeNull();
});

test("clear removes the layer and source and is idempotent", () => {
  const { map, marker } = build();

  marker.apply(snapshot());
  marker.clear();

  // Both are gone, so a re-apply has to stand them up fresh again.
  expect(map.getLayer("td-waypoint-draft-layer")).toBeUndefined();
  expect(map.getSource("td-waypoint-draft-source")).toBeUndefined();

  // A second clear with nothing standing is a no-op rather than a throw.
  expect(() => marker.clear()).not.toThrow();
});

test("replay re-adds the marker after a base-map switch wiped the style", () => {
  const { map, marker } = build();

  marker.apply(snapshot({ lngLat: [6.5, 45.2] }));
  map.wipeStyle();

  marker.replay();

  // The source + layer are stood up again (a second addSource/addLayer) seeded
  // with the last known draft, so the edit survives the terrain switch.
  expect(map.addSourceCalls).toBe(2);
  expect(map.addLayerCalls).toBe(2);
  expect(map.sourceData).toMatchObject({ geometry: { coordinates: [6.5, 45.2], type: "Point" } });
});

test("replay with no prior draft is a no-op", () => {
  const { map, marker } = build();

  marker.replay();

  expect(map.addSourceCalls).toBe(0);
  expect(map.addLayerCalls).toBe(0);
});

test("bands the draft symbol at CHROME so it stays above whatever arrives mid-drag", () => {
  // The marker is the thing the user is holding. Unranked it is invisible to the anchor
  // walk, and the next ranked insert lands on top of it: the waypoint vanishes under an
  // overlay while still being dragged, and nothing throws.
  const { marker, placement } = build();

  marker.apply(snapshot());

  expect(placement.ranks()).toEqual([LayerRank.CHROME]);
});
