import { act, renderHook } from "@testing-library/react";
// @vitest-environment happy-dom
// @vitest-environment happy-dom
// @vitest-environment happy-dom
// @vitest-environment happy-dom
import type { ReactNode } from "react";
import { beforeEach, expect, test, vi } from "vite-plus/test";

import type { Mountaya } from "@mountaya/client";
import type { ItineraryWithDetails, Layers } from "@mountaya/client";
import type { ItineraryEmphasis, MapClient } from "@mountaya/elements/editor";
import { createMapClientSpy } from "@mountaya/elements/testing";
import { createUiStore, type UiStoreApi, type VideoExport } from "@mountaya/studio";

import { StudioProvider } from "../../headless/providers/studio.js";

// The seed reads the manifest off the MAP and the exported itinerary's detail
// through useItinerary; hoisted holders back both mocks so each test sets the
// fetched values. The ctx carries the REST config so the useItinerary query is
// considered live (the hook builds its icon list + emphasis off the detail).
const layersData = vi.hoisted(() => ({ value: undefined as Layers | undefined }));
const detail = vi.hoisted(() => ({ value: undefined as ItineraryWithDetails | undefined }));

vi.mock("@mountaya/client-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@mountaya/client-react")>()),
  useItinerary: () => ({ data: detail.value }),
}));

// The client is only ever read for identity here (the hook decides whether there is anything
// to fetch, and the fetch itself is mocked), so a bare stand-in keeps the holder above the
// hoisted mock factory.
const _ctx = vi.hoisted(() => ({ api: { client: {} as Mountaya } }));

vi.mock("@mountaya/elements-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@mountaya/elements-react")>()),
  // The manifest is read off the MAP rather than through a query of its own, so the
  // override names the package that owns the facade: on the data package it would name
  // nothing and the surface would render against a null catalogue.
  useMountayaLayersManifest: () => ({ error: null, manifest: layersData.value }),
}));

const { useVideoPreviewSeed } = await import("./useVideoPreviewSeed.js");

/**
 * Recorder captures the per-itinerary render calls the seed drives directly on the
 * wizard client: the pre-warmed sprite list and the emphasis target. The base
 * terrain / language / sources / framing go through the same client but are not the
 * subject of these tests, so they are recorded as no-ops.
 */
interface Recorder {
  emphases: ItineraryEmphasis[];
  prewarmed: { color: string; icon: string }[][];
}

/**
 * fakeClient is a MapClient recording the prewarm + emphasis calls; the rest of the
 * surface is cast through unknown the way the map impl tests fake a map, since the
 * seed only exercises a handful of methods.
 */
const fakeClient = (recorder: Recorder): MapClient =>
  ({
    addTileSources: () => {},
    fitBounds: () => {},
    prewarmItineraryIcons: (icons: { color: string; icon: string }[]) => {
      recorder.prewarmed.push(icons);
    },
    setBaseTerrain: () => {},
    setItineraryEmphasis: (target: ItineraryEmphasis) => {
      recorder.emphases.push(target);
    },
    setMapLanguage: () => {},
  }) as unknown as MapClient;

/** layersWith assembles a minimal manifest the seed resolves a base terrain from. */
const layersWith = (): Layers =>
  ({
    itineraries: { sources: [] },
    overlays: [],
    terrains: [
      {
        slug: "topo",
        variants: { light: { style: { url: "https://styles.test/topo/light.json" } } },
      },
    ],
    zones: { sources: [] },
  }) as unknown as Layers;

/**
 * itineraryDetail builds an exported itinerary detail carrying one coloured
 * waypoint and one coloured segment, so the icon list has a waypoint glyph plus the
 * segment's flag-start / flag-end endpoints.
 */
const itineraryDetail = (id: string): ItineraryWithDetails =>
  ({
    id,
    segments: [{ color: "#00ff00", id: "seg-a" }],
    waypoints: [{ color: "#ff0000", icon: "camping", id: "wp-1" }],
  }) as unknown as ItineraryWithDetails;

/** seededVideo opens the wizard for the itinerary so the seed reads an itineraryId. */
const seededVideo = (itineraryId: string): VideoExport => ({
  itineraryId,
  plan: {
    mode: "smart",
    output: {
      aspect: "16:9",
      format: "mp4",
      fps: 30,
      preset: "widescreen",
      quality: "high",
      resolution: "1080p",
    },
    shots: [],
    targetDurationMs: 20_000,
    version: 1,
  },
  route: null,
  segmentId: null,
  status: { kind: "idle" },
  step: "format",
});

const newRecorder = (): Recorder => ({ emphases: [], prewarmed: [] });

// The seed reads the reader's map-label language off the viewer seam, which the studio
// provider carries: an unsettled viewer answers no preferences, and that is the state under
// test here: the language read is incidental to the prewarm and emphasis this suite drives.
const wrap =
  (store: UiStoreApi) =>
  ({ children }: { children: ReactNode }) => (
    <StudioProvider data={{ store: store }}>{children}</StudioProvider>
  );

beforeEach(() => {
  layersData.value = layersWith();
  detail.value = itineraryDetail("itin-1");
});

test("the seed pre-warms the exported itinerary's sprites and focuses it", () => {
  const store = createUiStore();
  store.getState().setVideoExport(seededVideo("itin-1"));
  const recorder = newRecorder();

  renderHook(() => useVideoPreviewSeed(fakeClient(recorder)), { wrapper: wrap(store) });

  // The pre-warm list carries the waypoint glyph plus the segment's flag endpoints,
  // the same sprites the itinerary tiles reference.
  expect(recorder.prewarmed).toHaveLength(1);
  expect(recorder.prewarmed[0]).toEqual([
    { color: "#ff0000", icon: "camping" },
    { color: "#00ff00", icon: "flag-start" },
    { color: "#00ff00", icon: "flag-end" },
  ]);
  // The emphasis focuses the exported itinerary by id (dimming the rest).
  expect(recorder.emphases).toContainEqual({ id: "itin-1", mode: "itinerary" });
});

test("the seed waits for the itinerary detail before pre-warming or focusing", () => {
  detail.value = undefined;
  const store = createUiStore();
  store.getState().setVideoExport(seededVideo("itin-1"));
  const recorder = newRecorder();

  renderHook(() => useVideoPreviewSeed(fakeClient(recorder)), { wrapper: wrap(store) });

  // No detail loaded yet, so neither the icon pre-warm nor the emphasis runs; they
  // re-run once the detail lands (the effect depends on it).
  expect(recorder.prewarmed).toHaveLength(0);
  expect(recorder.emphases).toHaveLength(0);
});

test("a null client seeds nothing", () => {
  const store = createUiStore();
  store.getState().setVideoExport(seededVideo("itin-1"));
  const recorder = newRecorder();

  renderHook(() => useVideoPreviewSeed(null), { wrapper: wrap(store) });

  expect(recorder.prewarmed).toHaveLength(0);
  expect(recorder.emphases).toHaveLength(0);
});

/** drawnLayers is a manifest that draws itineraries from one source, over the same base map. */
const drawnLayers = (): Layers =>
  ({
    ...layersWith(),
    itineraries: { sources: [{ id: "itineraries", layers: [], tiles: [], type: "vector" }] },
  }) as unknown as Layers;

/** A route for the wizard to fly, between two points. */
const flownRoute = (east: number): NonNullable<VideoExport["route"]> => ({
  line: [
    [6.86, 45.83],
    [east, 45.87],
  ],
});

test("what lands after the mount applies its own part alone: the base map is swapped once", () => {
  // The wizard opens ahead of the itinerary's detail and of its route, and each lands in a
  // render of its own. A base-map switch is a whole style document, fetched and laid out again.
  layersData.value = drawnLayers();
  detail.value = undefined;
  const store = createUiStore();
  store.getState().setVideoExport(seededVideo("itin-1"));
  const client = createMapClientSpy(vi.fn);

  const { rerender } = renderHook(() => useVideoPreviewSeed(client), { wrapper: wrap(store) });
  expect(client.setBaseTerrain).toHaveBeenCalledTimes(1);
  expect(client.addTileSources).toHaveBeenCalledTimes(1);
  expect(client.setMapLanguage).toHaveBeenCalledTimes(1);

  // The detail lands, then the route.
  detail.value = itineraryDetail("itin-1");
  rerender();
  act(() => {
    store.getState().setVideoExportRoute(flownRoute(6.9));
  });

  expect(client.setBaseTerrain).toHaveBeenCalledTimes(1);
  expect(client.addTileSources).toHaveBeenCalledTimes(1);
  expect(client.setMapLanguage).toHaveBeenCalledTimes(1);
  expect(client.setItineraryEmphasis).toHaveBeenCalledTimes(1);
  expect(client.fitBounds).toHaveBeenCalledTimes(1);
});

test("a manifest read again with the same base map swaps no style, and frames nothing again", () => {
  layersData.value = drawnLayers();
  const store = createUiStore();
  store.getState().setVideoExport({ ...seededVideo("itin-1"), route: flownRoute(6.9) });
  const client = createMapClientSpy(vi.fn);
  const { rerender } = renderHook(() => useVideoPreviewSeed(client), { wrapper: wrap(store) });

  // The same catalogue as another object, as a refetch answers it.
  layersData.value = drawnLayers();
  rerender();

  expect(client.setBaseTerrain).toHaveBeenCalledTimes(1);
  expect(client.fitBounds).toHaveBeenCalledTimes(1);
  // The sources are the manifest's, so the manifest read again hands them over again.
  expect(client.addTileSources).toHaveBeenCalledTimes(2);
});

test("another base map in the studio is swapped onto the preview, and the route is not framed again", () => {
  layersData.value = {
    ...drawnLayers(),
    terrains: [
      ...(drawnLayers().terrains ?? []),
      {
        slug: "satellite",
        variants: { light: { style: { url: "https://styles.test/satellite/light.json" } } },
      },
    ],
  } as unknown as Layers;
  const store = createUiStore();
  store.getState().setVideoExport({ ...seededVideo("itin-1"), route: flownRoute(6.9) });
  const client = createMapClientSpy(vi.fn);
  renderHook(() => useVideoPreviewSeed(client), { wrapper: wrap(store) });

  act(() => {
    store.getState().setTerrain("satellite");
  });

  expect(client.setBaseTerrain).toHaveBeenCalledTimes(2);
  expect(client.setBaseTerrain).toHaveBeenLastCalledWith({
    styleUrl: "https://styles.test/satellite/light.json",
  });
  // The reader's camera on the preview is theirs: a base map is no reason to move it.
  expect(client.fitBounds).toHaveBeenCalledTimes(1);
});

test("another route is framed, and swaps nothing", () => {
  layersData.value = drawnLayers();
  const store = createUiStore();
  store.getState().setVideoExport({ ...seededVideo("itin-1"), route: flownRoute(6.9) });
  const client = createMapClientSpy(vi.fn);
  renderHook(() => useVideoPreviewSeed(client), { wrapper: wrap(store) });

  act(() => {
    store.getState().setVideoExportRoute(flownRoute(7.2));
  });

  expect(client.fitBounds).toHaveBeenCalledTimes(2);
  expect(client.setBaseTerrain).toHaveBeenCalledTimes(1);
  expect(client.addTileSources).toHaveBeenCalledTimes(1);
});

test("a base-map switch warms the itinerary's sprites again, on the style it brings", () => {
  layersData.value = {
    ...drawnLayers(),
    terrains: [
      ...(drawnLayers().terrains ?? []),
      {
        slug: "satellite",
        variants: { light: { style: { url: "https://styles.test/satellite/light.json" } } },
      },
    ],
  } as unknown as Layers;
  const store = createUiStore();
  store.getState().setVideoExport({ ...seededVideo("itin-1"), route: flownRoute(6.9) });
  const client = createMapClientSpy(vi.fn);
  renderHook(() => useVideoPreviewSeed(client), { wrapper: wrap(store) });
  expect(client.prewarmItineraryIcons).toHaveBeenCalledTimes(1);

  act(() => {
    store.getState().setTerrain("satellite");
  });

  // A style swap discards the map's image registry, and the client keeps no sprite to replay.
  expect(client.setBaseTerrain).toHaveBeenCalledTimes(2);
  expect(client.prewarmItineraryIcons).toHaveBeenCalledTimes(2);
  expect(client.prewarmItineraryIcons).toHaveBeenLastCalledWith([
    { color: "#ff0000", icon: "camping" },
    { color: "#00ff00", icon: "flag-start" },
    { color: "#00ff00", icon: "flag-end" },
  ]);
  // Behind the swap, so the sprites are registered on the incoming style.
  const swapped = vi.mocked(client.setBaseTerrain).mock.invocationCallOrder.at(-1) ?? 0;
  const warmed = vi.mocked(client.prewarmItineraryIcons).mock.invocationCallOrder.at(-1) ?? 0;
  expect(warmed).toBeGreaterThan(swapped);
  // The client replays the emphasis across the switch, so the seed states it once.
  expect(client.setItineraryEmphasis).toHaveBeenCalledTimes(1);
});

/** A manifest over the same base map whose elevation raster is the one given. */
const layersOverElevation = (url: string): Layers =>
  ({ ...drawnLayers(), elevation: { url } }) as unknown as Layers;

test("an elevation raster that changes under the same style swaps the style, and the sprites are warmed again behind it", () => {
  layersData.value = layersOverElevation("https://dem.test/a.json");
  detail.value = itineraryDetail("itin-1");
  const store = createUiStore();
  store.getState().setVideoExport(seededVideo("itin-1"));
  const client = createMapClientSpy(vi.fn);
  const { rerender } = renderHook(() => useVideoPreviewSeed(client), { wrapper: wrap(store) });
  expect(client.setBaseTerrain).toHaveBeenCalledTimes(1);
  expect(client.prewarmItineraryIcons).toHaveBeenCalledTimes(1);

  // The same style over another raster, as a manifest read again can state it.
  layersData.value = layersOverElevation("https://dem.test/b.json");
  rerender();

  // The client swaps the style whatever it is handed, and the swap discards the sprites.
  expect(client.setBaseTerrain).toHaveBeenCalledTimes(2);
  expect(client.setBaseTerrain).toHaveBeenLastCalledWith({
    demUrl: "https://dem.test/b.json",
    styleUrl: "https://styles.test/topo/light.json",
  });
  expect(client.prewarmItineraryIcons).toHaveBeenCalledTimes(2);
  const swapped = vi.mocked(client.setBaseTerrain).mock.invocationCallOrder.at(-1) ?? 0;
  const warmed = vi.mocked(client.prewarmItineraryIcons).mock.invocationCallOrder.at(-1) ?? 0;
  expect(warmed).toBeGreaterThan(swapped);
});

test("a manifest read again with the same base map warms no sprite again", () => {
  layersData.value = drawnLayers();
  const store = createUiStore();
  store.getState().setVideoExport({ ...seededVideo("itin-1"), route: flownRoute(6.9) });
  const client = createMapClientSpy(vi.fn);
  const { rerender } = renderHook(() => useVideoPreviewSeed(client), { wrapper: wrap(store) });

  layersData.value = drawnLayers();
  rerender();

  expect(client.prewarmItineraryIcons).toHaveBeenCalledTimes(1);
  expect(client.setItineraryEmphasis).toHaveBeenCalledTimes(1);
});
