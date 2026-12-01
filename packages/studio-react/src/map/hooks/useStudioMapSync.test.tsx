// @vitest-environment happy-dom

import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, expect, test, vi } from "vite-plus/test";

import type { ItineraryWithDetails, Layers, MountayaMap, Terrain } from "@mountaya/elements";
import { MountayaElementsProvider } from "@mountaya/elements-react";
import type { BaseTerrainConfig, MapClient } from "@mountaya/elements/editor";
import type { ToolBusContext, ToolBusDispatch } from "@mountaya/studio";
import { createUiStore, type UiStoreApi } from "@mountaya/studio";

import { StudioProvider } from "../../headless/providers/studio.js";

// The hook reads the manifest off the map and the bus and context from the published studio
// provider, and renders the store onto the map. A hoisted holder backs the map's manifest; a
// recording bus captures each emphasis dispatch so the test asserts the highlight routes
// through the one bus path; the store reads come from a real store the wrapper provides.
const layersData = vi.hoisted(() => ({ value: undefined as Layers | undefined }));
const dispatch = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => ({ ok: true })));
// The published provider types its context as ToolBusContext, so the stub names the
// one member the bus itself reads. Nothing here exercises the gate.
const ctx = vi.hoisted(() => ({ capabilities: new Set<string>() }));

// The provider types its bus generically over every registered tool name, so the spy is
// wrapped rather than passed raw: these two forward to it and answer ok, which is the whole
// of what these tests read off the bus.
const stubBus: ToolBusDispatch<ToolBusContext> = {
  dispatch: async (busCtx, name, input) => {
    await dispatch(busCtx, name, input);

    return { ok: true, summary: "" };
  },
  dispatchUnsafe: async (busCtx, name, input) => {
    await dispatch(busCtx, name, input);

    return { ok: true, summary: "" };
  },
};

const { useStudioMapSync } = await import("./useStudioMapSync.js");

/**
 * recorder captures the base-terrain configs the hook applies so a test can
 * assert a terrain switch ran (or, by its absence, that a selection change did
 * not needlessly reload the style).
 */
interface Recorder {
  /** How many times the snap lines were handed to the client. */
  snapLines: number;
  terrains: BaseTerrainConfig[];
}

/**
 * fakeClient is a MapClient recording the base-terrain configs applied to it; the
 * emphasis goes through the (mocked) bus, not the client, so the rest of the
 * surface is cast through unknown the way the map impl tests fake a map.
 */
const fakeClient = (recorder: Recorder): MapClient =>
  ({
    prewarmItineraryIcons: () => {},
    setActiveItinerarySegments: () => {
      recorder.snapLines += 1;
    },
    setBaseTerrain: (config: BaseTerrainConfig) => {
      recorder.terrains.push(config);
    },
  }) as unknown as MapClient;

/**
 * terrain builds a manifest terrain whose light + dark variants resolve to
 * distinct style URLs, the URL resolveBaseTerrain reads for the chosen variant.
 */
const terrain = (slug: string): Terrain =>
  ({
    slug,
    variants: {
      dark: { style: { url: `https://styles.test/${slug}/dark.json` } },
      light: { style: { url: `https://styles.test/${slug}/light.json` } },
    },
  }) as unknown as Terrain;

/**
 * layersWith assembles a manifest carrying the given terrains, and optionally the
 * elevation raster a consumer that wires no DEM of its own falls back to.
 */
const layersWith = (terrains: Terrain[], elevationUrl?: string): Layers =>
  ({
    ...(elevationUrl === undefined ? {} : { elevation: { tile_size: 512, url: elevationUrl } }),
    itineraries: { sources: [] },
    overlays: [],
    terrains,
    zones: { sources: [] },
  }) as unknown as Layers;

/** itinerary builds the minimal active-itinerary slot the emphasis derivation reads (just the id). */
const itinerary = (id: string): ItineraryWithDetails => ({ id }) as unknown as ItineraryWithDetails;

const newRecorder = (): Recorder => ({ snapLines: 0, terrains: [] });

// wrap renders the hook under a StudioProvider bound to the given store, so the
// hook reads (and the test mutates) one UI store instance.
/**
 * A façade stand-in answering the catalogue, through both of the reads the hook uses.
 *
 * `getLayers` is the map's "what I hold right now" reader (it never fetches), so a seeded
 * fixture is visible in the very first render, with no await and no act, exactly as a warm
 * second mount is in a studio. `loadLayers()` is the cold path beside it, and it is modelled
 * rather than stubbed to a resolved value: an unseeded fixture returns a promise that never
 * settles, which is what "the manifest has not arrived" looks like. A double that resolved
 * undefined would instead be a manifest that arrived empty, and those are two different
 * states with two different renders.
 */
const mapWithLayers = () =>
  ({
    getLayers: () => layersData.value,
    loadLayers: () =>
      layersData.value === undefined ? new Promise(() => {}) : Promise.resolve(layersData.value),
    on: () => () => {},
  }) as unknown as MountayaMap;

const wrap = (store: UiStoreApi) => {
  return ({ children }: { children: ReactNode }) => (
    <MountayaElementsProvider map={mapWithLayers()}>
      <StudioProvider data={{ bus: stubBus, context: ctx, store: store }}>
        {children}
      </StudioProvider>
    </MountayaElementsProvider>
  );
};

beforeEach(() => {
  dispatch.mockClear();
  layersData.value = layersWith([terrain("topo"), terrain("winter")]);
});

test("the resolved base terrain is applied and an itinerary emphasis is dispatched on mount", () => {
  const store = createUiStore();
  store.getState().setActiveItinerary(itinerary("itin-1"));
  const recorder = newRecorder();

  const client = fakeClient(recorder);
  renderHook(() => useStudioMapSync(client), { wrapper: wrap(store) });

  // The default terrain (topo/light) resolves to its light style url and is applied once.
  // The elevation raster is asserted in cases of its own.
  expect(recorder.terrains).toHaveLength(1);
  expect(recorder.terrains[0]?.styleUrl).toBe("https://styles.test/topo/light.json");
  // With an itinerary open and nothing selected, the whole itinerary is the focus.
  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.itinerary.emphasis.set", {
    id: "itin-1",
    mode: "itinerary",
  });
});

test("a segment selection focuses that segment through the bus", () => {
  const store = createUiStore();
  store.getState().setActiveItinerary(itinerary("itin-1"));
  store.getState().select({ id: "seg-3", kind: "segment" });
  const recorder = newRecorder();

  const client = fakeClient(recorder);
  renderHook(() => useStudioMapSync(client), { wrapper: wrap(store) });

  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.itinerary.emphasis.set", {
    id: "seg-3",
    mode: "segment",
  });
});

test("a waypoint selection focuses that waypoint through the bus", () => {
  const store = createUiStore();
  store.getState().setActiveItinerary(itinerary("itin-1"));
  store.getState().select({ id: "wp-2", kind: "waypoint" });
  const recorder = newRecorder();

  const client = fakeClient(recorder);
  renderHook(() => useStudioMapSync(client), { wrapper: wrap(store) });

  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.itinerary.emphasis.set", {
    id: "wp-2",
    mode: "waypoint",
  });
});

test("no open itinerary and no selection clears the emphasis", () => {
  const store = createUiStore();
  const recorder = newRecorder();

  const client = fakeClient(recorder);
  renderHook(() => useStudioMapSync(client), { wrapper: wrap(store) });

  // Nothing is open or focused, so the emphasis resets to none.
  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.itinerary.emphasis.set", { mode: "none" });
});

test("changing only the selection re-dispatches the emphasis without reloading the terrain", () => {
  const store = createUiStore();
  store.getState().setActiveItinerary(itinerary("itin-1"));
  const recorder = newRecorder();

  const client = fakeClient(recorder);
  renderHook(() => useStudioMapSync(client), { wrapper: wrap(store) });
  expect(recorder.terrains).toHaveLength(1);
  dispatch.mockClear();

  act(() => {
    store.getState().select({ id: "seg-3", kind: "segment" });
  });

  // The selection changed but the terrain did not, so the style is not reloaded
  // (the guard ref skips it) while the emphasis re-dispatches for the new focus.
  expect(recorder.terrains).toHaveLength(1);
  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.itinerary.emphasis.set", {
    id: "seg-3",
    mode: "segment",
  });
});

test("a write that replaces the open itinerary keeps the emphasis another surface set", () => {
  // A save landing or a collaborator's change hands the store a new itinerary object under the
  // same id. The emphasis reads only the id, so it is not reset to the selection over an emphasis
  // a split pick or a row hover still owns.
  const store = createUiStore();
  store.getState().setActiveItinerary(itinerary("itin-1"));
  const client = fakeClient(newRecorder());
  renderHook(() => useStudioMapSync(client), { wrapper: wrap(store) });
  dispatch.mockClear();

  act(() => {
    store.getState().setActiveItinerary({ ...itinerary("itin-1"), name: "Renamed" });
  });

  expect(dispatch).not.toHaveBeenCalledWith(
    ctx,
    "studio.itinerary.emphasis.set",
    expect.anything(),
  );
});

test("a selection change hands the client the snap lines no second time", () => {
  const store = createUiStore();
  store.getState().setActiveItinerary(itinerary("itin-1"));
  const recorder = newRecorder();
  const client = fakeClient(recorder);
  renderHook(() => useStudioMapSync(client), { wrapper: wrap(store) });
  const handed = recorder.snapLines;

  act(() => {
    store.getState().select({ id: "seg-3", kind: "segment" });
  });

  expect(recorder.snapLines).toBe(handed);
});

test("switching the terrain variant reloads the base style with the new variant url", () => {
  const store = createUiStore();
  const recorder = newRecorder();

  const client = fakeClient(recorder);
  renderHook(() => useStudioMapSync(client), { wrapper: wrap(store) });

  act(() => {
    store.getState().setTerrainVariant("dark");
  });

  // A real terrain switch reloads the style; the dark variant resolves to its own
  // url, applied as the second config.
  expect(recorder.terrains.map((config) => config.styleUrl)).toEqual([
    "https://styles.test/topo/light.json",
    "https://styles.test/topo/dark.json",
  ]);
});

test("a terrain switch warms the open itinerary's sprites again on the style it brings", () => {
  // A style swap discards the map's images and the client keeps none to replay, so the sprites
  // are registered again behind the swap.
  const store = createUiStore();
  store.getState().setActiveItinerary({
    id: "itin-1",
    waypoints: [{ color: "#ff0000", icon: "flag" }],
  } as unknown as ItineraryWithDetails);
  const calls: string[] = [];
  const client = {
    prewarmItineraryIcons: () => {
      calls.push("sprites");
    },
    setActiveItinerarySegments: () => {},
    setBaseTerrain: (config: BaseTerrainConfig) => {
      calls.push(`terrain ${config.styleUrl}`);
    },
  } as unknown as MapClient;
  renderHook(() => useStudioMapSync(client), { wrapper: wrap(store) });

  act(() => {
    store.getState().setTerrainVariant("dark");
  });

  expect(calls).toEqual([
    "terrain https://styles.test/topo/light.json",
    "sprites",
    "terrain https://styles.test/topo/dark.json",
    "sprites",
  ]);
});

test("a terrain switch hands the client the snap lines no second time", () => {
  const store = createUiStore();
  store.getState().setActiveItinerary(itinerary("itin-1"));
  const recorder = newRecorder();
  const client = fakeClient(recorder);
  renderHook(() => useStudioMapSync(client), { wrapper: wrap(store) });
  const handed = recorder.snapLines;

  act(() => {
    store.getState().setTerrainVariant("dark");
  });

  expect(recorder.snapLines).toBe(handed);
});

test("no terrain is applied while the manifest is still loading, but the emphasis still dispatches", () => {
  layersData.value = undefined;
  const store = createUiStore();
  store.getState().setActiveItinerary(itinerary("itin-1"));
  const recorder = newRecorder();

  const client = fakeClient(recorder);
  renderHook(() => useStudioMapSync(client), { wrapper: wrap(store) });

  // With no manifest the base terrain cannot resolve, so it is not applied; the
  // emphasis does not depend on the manifest and still goes through the bus.
  expect(recorder.terrains).toEqual([]);
  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.itinerary.emphasis.set", {
    id: "itin-1",
    mode: "itinerary",
  });
});

test("no client applies no terrain and dispatches no emphasis", () => {
  const store = createUiStore();
  store.getState().setActiveItinerary(itinerary("itin-1"));

  renderHook(() => useStudioMapSync(null), { wrapper: wrap(store) });

  expect(dispatch).not.toHaveBeenCalled();
});

test("the active itinerary's segment LineStrings flow into the client so the magnet has candidates", () => {
  const itineraryWithSegments = {
    id: "itin-1",
    segments: [
      {
        geojson: {
          geometries: [
            {
              coordinates: [
                [6, 45],
                [6.01, 45.01],
              ],
              type: "LineString" as const,
            },
          ],
          type: "GeometryCollection" as const,
        },
      },
      {
        geojson: {
          geometries: [
            {
              coordinates: [
                [6.01, 45.01],
                [6.02, 45.02],
              ],
              type: "LineString" as const,
            },
          ],
          type: "GeometryCollection" as const,
        },
      },
    ],
  } as unknown as ItineraryWithDetails;

  const store = createUiStore();
  store.getState().setActiveItinerary(itineraryWithSegments);
  const recorder = newRecorder();

  const segments: unknown[] = [];
  const client = {
    prewarmItineraryIcons: () => {},
    setActiveItinerarySegments: (lines: readonly unknown[]) => {
      segments.push(...lines);
    },
    setBaseTerrain: (config: BaseTerrainConfig) => {
      recorder.terrains.push(config);
    },
  } as unknown as MapClient;

  renderHook(() => useStudioMapSync(client), { wrapper: wrap(store) });

  expect(segments).toEqual([
    [
      [6, 45],
      [6.01, 45.01],
    ],
    [
      [6.01, 45.01],
      [6.02, 45.02],
    ],
  ]);
});

test("a host that names an elevation raster has it baked in over the manifest's", () => {
  // A host that names one pays for that account and may serve heights Mountaya does not
  // publish, so the manifest's own does not replace it.
  layersData.value = layersWith([terrain("topo")], "https://dem.test/manifest.json");
  const store = createUiStore();
  const recorder = newRecorder();

  renderHook(() => useStudioMapSync(fakeClient(recorder), "https://dem.test/host.json"), {
    wrapper: wrap(store),
  });

  expect(recorder.terrains[0]?.demUrl).toBe("https://dem.test/host.json");
});

test("a studio with no elevation raster at all renders flat, with no address to request", () => {
  layersData.value = layersWith([terrain("topo")]);
  const store = createUiStore();
  const recorder = newRecorder();

  const client = fakeClient(recorder);
  renderHook(() => useStudioMapSync(client), { wrapper: wrap(store) });

  expect(recorder.terrains).toHaveLength(1);
  expect(recorder.terrains[0]).not.toHaveProperty("demUrl");
});

test("a consumer wiring no DEM still gets the manifest's relief baked in", () => {
  // Every seam is optional, so an unwired studio would look like a working one with a flat map
  // and nothing logged: the manifest's raster stands in for the host's.
  layersData.value = layersWith([terrain("topo")], "https://dem.test/manifest.json");
  const store = createUiStore();
  const recorder = newRecorder();

  const client = fakeClient(recorder);
  renderHook(() => useStudioMapSync(client), { wrapper: wrap(store) });

  expect(recorder.terrains[0]?.demUrl).toBe("https://dem.test/manifest.json");
});

test("a map that replaces another in one commit is given the base terrain", () => {
  const store = createUiStore();
  const first = newRecorder();
  const second = newRecorder();
  const firstClient = fakeClient(first);
  const secondClient = fakeClient(second);

  const { rerender } = renderHook(({ client }: { client: MapClient }) => useStudioMapSync(client), {
    initialProps: { client: firstClient },
    wrapper: wrap(store),
  });
  expect(first.terrains).toHaveLength(1);

  // The terrain is as it was, and the second map has never been handed it.
  rerender({ client: secondClient });

  expect(second.terrains.map((config) => config.styleUrl)).toEqual([
    "https://styles.test/topo/light.json",
  ]);
  expect(first.terrains).toHaveLength(1);
});

test("the map it was applied to is not handed the same terrain again", () => {
  const store = createUiStore();
  const recorder = newRecorder();
  const client = fakeClient(recorder);

  const { rerender } = renderHook(() => useStudioMapSync(client), { wrapper: wrap(store) });
  rerender();
  act(() => {
    store.getState().select({ id: "seg-1", kind: "segment" });
  });

  expect(recorder.terrains).toHaveLength(1);
});

test("an elevation raster that changes is baked in again", () => {
  layersData.value = layersWith([terrain("topo")]);
  const store = createUiStore();
  const recorder = newRecorder();
  const client = fakeClient(recorder);

  const { rerender } = renderHook(
    ({ demUrl }: { demUrl: string }) => useStudioMapSync(client, demUrl),
    { initialProps: { demUrl: "https://dem.test/one.json" }, wrapper: wrap(store) },
  );
  rerender({ demUrl: "https://dem.test/two.json" });

  // The raster is part of the style the terrain is built into, so a new address is a new one.
  expect(recorder.terrains.map((config) => config.demUrl)).toEqual([
    "https://dem.test/one.json",
    "https://dem.test/two.json",
  ]);
});
