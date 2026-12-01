// @vitest-environment happy-dom

// @vitest-environment happy-dom

import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, test, vi } from "vite-plus/test";

import type { CategoryOverlays, Layers, MountayaMap, TileSource } from "@mountaya/elements";
import { MountayaElementsProvider } from "@mountaya/elements-react";
import type { MapClient } from "@mountaya/elements/editor";
import {
  createStaticViewer,
  createUiStore,
  type StudioViewer,
  type UiStoreApi,
} from "@mountaya/studio";

import { StudioProvider } from "../../headless/providers/studio.js";

// The hook reads the manifest off the map and the selected overlay slug from the UI store.
// A hoisted holder backs the map's manifest; the slug comes from a real store the wrapper
// provides, so the test drives the selection the same way the overlay select does.
const layersData = vi.hoisted(() => ({ value: undefined as Layers | undefined }));

const { useStudioOverlay } = await import("./useStudioOverlay.js");

/**
 * recorder captures every overlay handed to the category slot (by slug, or null
 * for a clear) and every query-layer scope the hook sets, so a test can assert
 * the drawn overlay and the right-click query scope track the selection together.
 */
interface Recorder {
  mounted: (string | null)[];
  queryLayers: string[][];
}

/**
 * fakeClient is a MapClient whose category-overlay slot and overlay-query-scope
 * setter record their arguments; the hook touches no other command, so the rest of
 * the surface is cast through unknown the way the map impl tests fake a map.
 *
 * `ensureOverlayInZoomRange` is deliberately absent. The camera ease belongs to the
 * slot the overlay is mounted into, not to this hook, so a hook that reached for it
 * would call an undefined method and fail here rather than quietly easing twice.
 */
const fakeClient = (recorder: Recorder): MapClient =>
  ({
    setCategoryOverlay: (overlay: { slug: string } | null) => {
      recorder.mounted.push(overlay === null ? null : overlay.slug);
    },
    setOverlayQueryLayers: (ids: string[]) => {
      recorder.queryLayers.push(ids);
    },
  }) as unknown as MapClient;

/**
 * vectorSource builds a vector tile source whose layer ids are the right-click
 * query scope the hook derives for an active vector overlay.
 */
const vectorSource = (id: string, layerIds: string[]): TileSource =>
  ({
    id,
    layers: layerIds.map((layerId) => ({ id: layerId, source_layer: layerId })),
    tiles: [],
    type: "vector",
    zoom_max: 14,
    zoom_min: 0,
  }) as unknown as TileSource;

/** rasterSource builds a raster overlay source, which carries no vector query layers. */
const rasterSource = (id: string): TileSource =>
  ({
    id,
    layers: [],
    tiles: [],
    type: "raster",
    zoom_max: 14,
    zoom_min: 0,
  }) as TileSource;

/**
 * overlay packs the given sources under a slug inside one manifest category, the
 * shape findOverlayBySlug walks to resolve the active selection.
 */
const overlay = (slug: string, sources: TileSource[]): CategoryOverlays =>
  ({
    children: [{ slug, sources }],
    slug: `${slug}-category`,
  }) as unknown as CategoryOverlays;

/** layersWith assembles a manifest carrying the given overlay categories. */
const layersWith = (overlays: CategoryOverlays[]): Layers =>
  ({
    itineraries: { sources: [] },
    overlays,
    terrains: [],
    zones: { sources: [] },
  }) as unknown as Layers;

const newRecorder = (): Recorder => ({ mounted: [], queryLayers: [] });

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

/** A viewer that holds `map-overlays`, an organization member's. */
const memberViewer = createStaticViewer({
  hasEntitlement: (entitlement) => entitlement === "map-overlays",
});

/** A viewer outside every organization, who holds no entitlement. */
const outsiderViewer = createStaticViewer();

/** wrap renders the hook over `store`, for `viewer` (a member by default, none when null). */
const wrap = (store: UiStoreApi, viewer: StudioViewer | null = memberViewer) => {
  const context = viewer === null ? undefined : { capabilities: new Set<string>(), viewer };

  return ({ children }: { children: ReactNode }) => (
    <MountayaElementsProvider map={mapWithLayers()}>
      <StudioProvider data={{ context, store }}>{children}</StudioProvider>
    </MountayaElementsProvider>
  );
};

test("an active vector overlay mounts into the category slot and scopes the query to its vector layers", () => {
  layersData.value = layersWith([
    overlay("slopes", [vectorSource("slopes-src", ["slopes-fill", "slopes-line"])]),
  ]);
  const store = createUiStore();
  store.getState().setActiveOverlay("slopes");
  const recorder = newRecorder();

  renderHook(() => useStudioOverlay(fakeClient(recorder)), { wrapper: wrap(store) });

  // The whole overlay rides the slot, not its bare source list: the slot is what
  // makes the next selection replace this one and a terrain switch replay it.
  expect(recorder.mounted).toEqual(["slopes"]);
  // The right-click overlay-feature query is scoped to the overlay's vector
  // layers so a click reads that overlay's feature under the cursor.
  expect(recorder.queryLayers).toEqual([["slopes-fill", "slopes-line"]]);
});

test("an active raster overlay mounts but leaves the query scope empty", () => {
  layersData.value = layersWith([overlay("satellite", [rasterSource("satellite-src")])]);
  const store = createUiStore();
  store.getState().setActiveOverlay("satellite");
  const recorder = newRecorder();

  renderHook(() => useStudioOverlay(fakeClient(recorder)), { wrapper: wrap(store) });

  // The raster overlay still draws, but it carries no vector layers, so the
  // overlay-feature query stays a no-op.
  expect(recorder.mounted).toEqual(["satellite"]);
  expect(recorder.queryLayers).toEqual([[]]);
});

test("no active overlay clears the slot and the query scope", () => {
  layersData.value = layersWith([overlay("slopes", [vectorSource("slopes-src", ["slopes-fill"])])]);
  const store = createUiStore();
  const recorder = newRecorder();

  renderHook(() => useStudioOverlay(fakeClient(recorder)), { wrapper: wrap(store) });

  // activeOverlay is null, so no overlay resolves: the slot is cleared and the
  // query scope reset to empty rather than leaking a previous overlay's layers.
  expect(recorder.mounted).toEqual([null]);
  expect(recorder.queryLayers).toEqual([[]]);
});

test("changing the selection replaces the mounted overlay", () => {
  layersData.value = layersWith([
    overlay("slopes", [vectorSource("slopes-src", ["slopes-fill"])]),
    overlay("aspect", [vectorSource("aspect-src", ["aspect-fill"])]),
  ]);
  const store = createUiStore();
  store.getState().setActiveOverlay("slopes");
  const recorder = newRecorder();

  renderHook(() => useStudioOverlay(fakeClient(recorder)), { wrapper: wrap(store) });

  act(() => {
    store.getState().setActiveOverlay("aspect");
  });

  // The effect cleanup clears the slot before the new selection mounts into it,
  // and the query scope re-targets the new overlay's layers on the same schedule.
  expect(recorder.mounted).toEqual(["slopes", null, "aspect"]);
  expect(recorder.queryLayers).toEqual([["slopes-fill"], [], ["aspect-fill"]]);
});

test("clearing the selection clears the slot and resets the query scope", () => {
  layersData.value = layersWith([overlay("slopes", [vectorSource("slopes-src", ["slopes-fill"])])]);
  const store = createUiStore();
  store.getState().setActiveOverlay("slopes");
  const recorder = newRecorder();

  renderHook(() => useStudioOverlay(fakeClient(recorder)), { wrapper: wrap(store) });

  act(() => {
    store.getState().setActiveOverlay(null);
  });

  // The writes are: slopes mounted, the effect-cleanup clear, then the
  // no-overlay run's own clear, and the query scope tracks the same three steps.
  expect(recorder.mounted).toEqual(["slopes", null, null]);
  expect(recorder.queryLayers).toEqual([["slopes-fill"], [], []]);
});

test("unmount clears the category slot and the query scope", () => {
  layersData.value = layersWith([overlay("slopes", [vectorSource("slopes-src", ["slopes-fill"])])]);
  const store = createUiStore();
  store.getState().setActiveOverlay("slopes");
  const recorder = newRecorder();

  const { unmount } = renderHook(() => useStudioOverlay(fakeClient(recorder)), {
    wrapper: wrap(store),
  });
  unmount();

  expect(recorder.mounted).toEqual(["slopes", null]);
  // The final query-scope write on cleanup is the empty reset.
  expect(recorder.queryLayers.at(-1)).toEqual([]);
});

test("no client means nothing is mounted and no query scope is set", () => {
  layersData.value = layersWith([overlay("slopes", [vectorSource("slopes-src", ["slopes-fill"])])]);
  const store = createUiStore();
  store.getState().setActiveOverlay("slopes");
  const recorder = newRecorder();

  renderHook(() => useStudioOverlay(null), { wrapper: wrap(store) });

  expect(recorder.mounted).toEqual([]);
  expect(recorder.queryLayers).toEqual([]);
});

test("an overlay mounts nothing for a viewer outside an organization, and mounts for a member", () => {
  layersData.value = layersWith([overlay("wind", [rasterSource("wind-src")])]);
  const store = createUiStore();
  store.getState().setActiveOverlay("wind");

  // The active slug can arrive without touching the panel (a `?overlay=` link, an embed prop
  // or an agent tool call all land here), so this seam, not the picker, keeps an overlay off
  // the map of a viewer outside an organization. The gate runs before the mount, so the tile
  // API is never asked for something it would refuse (403).
  const outsider = newRecorder();
  renderHook(() => useStudioOverlay(fakeClient(outsider)), {
    wrapper: wrap(store, outsiderViewer),
  });

  expect(outsider.mounted).toEqual([null]);
  expect(outsider.queryLayers).toEqual([[]]);

  // The very same slug draws for a member.
  const member = newRecorder();
  renderHook(() => useStudioOverlay(fakeClient(member)), { wrapper: wrap(store) });

  expect(member.mounted).toEqual(["wind"]);

  // A studio whose context states no viewer draws none, as the API would answer.
  const unknown = newRecorder();
  renderHook(() => useStudioOverlay(fakeClient(unknown)), { wrapper: wrap(store, null) });

  expect(unknown.mounted).toEqual([null]);
});
