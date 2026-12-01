// @vitest-environment happy-dom

// @vitest-environment happy-dom

import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, test, vi } from "vite-plus/test";

import type { Layers, MountayaMap, TileSource } from "@mountaya/elements";
import { MountayaElementsProvider } from "@mountaya/elements-react";
import type { MapClient } from "@mountaya/elements/map-client";

// The hook reads the GET /v1/tile-layers manifest off the map; a hoisted holder backs it so each
// test seeds the manifest (or its loading-null) the map answers. The rest of the api surface
// is untouched.
const layersData = vi.hoisted(() => ({ value: undefined as Layers | undefined }));

const { useTileLayers } = await import("./useTileLayers.js");

/**
 * recorder captures the source-id lists the hook adds and removes so a test can
 * assert which overlays were drawn and that cleanup removed exactly them.
 */
interface Recorder {
  added: string[][];
  removed: string[][];
}

/**
 * fakeClient is a MapClient whose tile add/remove record their source ids; the
 * hook touches no other command, so the rest of the surface is cast through
 * unknown the way the map impl tests fake a map.
 */
const fakeClient = (recorder: Recorder): MapClient =>
  ({
    addTileSources: (sources: TileSource[]) => {
      recorder.added.push(sources.map((source) => source.id));
    },
    removeTileSources: (ids: string[]) => {
      recorder.removed.push(ids);
    },
  }) as unknown as MapClient;

/** tileSource builds a minimal vector tile source carrying just the id the hook reads. */
const tileSource = (id: string): TileSource =>
  ({
    id,
    layers: [],
    tiles: [],
    type: "vector",
    zoom_max: 14,
    zoom_min: 0,
  }) as TileSource;

/**
 * layersWith assembles a manifest with the given itineraries + zones sources.
 * Only the two always-on overlays the hook draws are populated; the rest of the
 * manifest is irrelevant to this hook and cast in at the openapi boundary.
 */
const layersWith = (itineraries: TileSource[], zones: TileSource[]): Layers =>
  ({
    itineraries: { sources: itineraries },
    overlays: [],
    terrains: [],
    zones: { sources: zones },
  }) as unknown as Layers;

const newRecorder = (): Recorder => ({ added: [], removed: [] });

/**
 * A façade stand-in answering the catalogue, through both of the reads the hook uses.
 *
 * `getLayers` is the map's "what I hold right now" reader (it never fetches), so a seeded
 * fixture is visible in the very first render, with no await and no act, exactly as a warm
 * second mount is in the application. `loadLayers()` is the cold path beside it, and it is modelled
 * rather than stubbed to a resolved value: an unseeded fixture returns a promise that never
 * settles, which is what "the manifest has not arrived" actually looks like. A double that
 * resolved undefined would instead be a manifest that arrived empty, and those are two
 * different states with two different renders.
 */
const mapWithLayers = () =>
  ({
    getLayers: () => layersData.value,
    loadLayers: () =>
      layersData.value === undefined ? new Promise(() => {}) : Promise.resolve(layersData.value),
    on: () => () => {},
  }) as unknown as MountayaMap;

const wrap = ({ children }: { children: ReactNode }) => (
  <MountayaElementsProvider map={mapWithLayers()}>{children}</MountayaElementsProvider>
);

test("the itineraries and zones sources are added once both the manifest and a client are present", () => {
  layersData.value = layersWith([tileSource("itineraries-src")], [tileSource("zones-src")]);
  const recorder = newRecorder();

  renderHook(() => useTileLayers(fakeClient(recorder)), { wrapper: wrap });

  // Both always-on overlays draw in one add call so z-order is resolved together.
  expect(recorder.added).toEqual([["itineraries-src", "zones-src"]]);
});

test("nothing is drawn while the manifest is still loading", () => {
  layersData.value = undefined;
  const recorder = newRecorder();

  renderHook(() => useTileLayers(fakeClient(recorder)), { wrapper: wrap });

  // The query has not resolved, so the hook holds off rather than adding an empty
  // or partial set.
  expect(recorder.added).toEqual([]);
});

test("nothing is drawn when there is no client yet", () => {
  layersData.value = layersWith([tileSource("itineraries-src")], [tileSource("zones-src")]);
  const recorder = newRecorder();

  renderHook(() => useTileLayers(null), { wrapper: wrap });

  // With no live map the hook declares no sources; tools dispatched before the map
  // mounts are no-ops the same way.
  expect(recorder.added).toEqual([]);
});

test("a manifest with no always-on sources adds nothing", () => {
  layersData.value = layersWith([], []);
  const recorder = newRecorder();

  renderHook(() => useTileLayers(fakeClient(recorder)), { wrapper: wrap });

  // Neither overlay carries a source, so there is nothing to draw and no empty add.
  expect(recorder.added).toEqual([]);
});

test("the added sources are removed on unmount", () => {
  layersData.value = layersWith([tileSource("itineraries-src")], [tileSource("zones-src")]);
  const recorder = newRecorder();

  const { unmount } = renderHook(() => useTileLayers(fakeClient(recorder)), {
    wrapper: wrap,
  });
  unmount();

  // Cleanup removes exactly the ids it added, so a remount re-adds a clean set.
  expect(recorder.removed).toEqual([["itineraries-src", "zones-src"]]);
});

test("a client swap removes the old client's sources and adds them to the new one", () => {
  layersData.value = layersWith([tileSource("itineraries-src")], [tileSource("zones-src")]);
  const first = newRecorder();
  const second = newRecorder();

  const { rerender } = renderHook(({ client }) => useTileLayers(client), {
    wrapper: wrap,
    initialProps: { client: fakeClient(first) as MapClient | null },
  });
  rerender({ client: fakeClient(second) });

  // The effect re-runs on the new client: the old one has its sources removed and
  // the new one draws a fresh set (terrain reload / remount give a clean overlay).
  expect(first.removed).toEqual([["itineraries-src", "zones-src"]]);
  expect(second.added).toEqual([["itineraries-src", "zones-src"]]);
});
