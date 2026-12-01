// @vitest-environment happy-dom

// @vitest-environment happy-dom

import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, test, vi } from "vite-plus/test";

import type {
  CategoryOverlays,
  Layers,
  MountayaMap,
  TileLayer,
  TileSource,
} from "@mountaya/elements";
import { MountayaElementsProvider } from "@mountaya/elements-react";
import type { MapClient } from "@mountaya/elements/editor";
import { createMapClientSpy } from "@mountaya/elements/testing";
import {
  createStaticViewer,
  createUiStore,
  type StudioViewer,
  type UiStoreApi,
} from "@mountaya/studio";

import { StudioProvider } from "../../headless/providers/studio.js";

// The hook reads the manifest off the map and the active POI groups from the UI store. A
// hoisted holder backs the map's manifest; the groups come from a real store the wrapper
// provides, so the test drives per-layer visibility the same way the POI control does.
const layersData = vi.hoisted(() => ({ value: undefined as Layers | undefined }));

const { useStudioPoiLayers } = await import("./useStudioPoiLayers.js");

/**
 * VisibilityCall pairs a layer id with the visibility the hook set on it, so a
 * test asserts the exact per-layer commands the hook issued.
 */
interface VisibilityCall {
  id: string;
  visible: boolean;
}

/**
 * spyClient builds a MapClient spy whose setTileLayerVisibility records each
 * (id, visible) pair into the given sink. Every other command keeps the stub's
 * no-op default, so the test wires only what it asserts on.
 */
const spyClient = (sink: VisibilityCall[]): MapClient =>
  createMapClientSpy(vi.fn, {
    setTileLayerVisibility: (id: string, visible: boolean) => {
      sink.push({ id, visible });
    },
  });

/** tileLayer builds a complete TileLayer carrying the id + grouping key the hook reads. */
const tileLayer = (id: string, key: string): TileLayer => ({
  id,
  key,
  layout: null,
  paint: null,
  source_layer: key,
  type: "circle",
  zoom_max: 14,
  zoom_min: 0,
});

/** poisSource packs the given POI render-layers under one vector tile source. */
const poisSource = (id: string, layers: TileLayer[]): TileSource => ({
  id,
  layers,
  tiles: [],
  type: "vector",
  zoom_max: 14,
  zoom_min: 0,
});

/**
 * poisOverlay packs the given POI tile sources under the `pois` slug inside one
 * manifest category: the shape findOverlayBySlug walks to resolve the overlay.
 * The manifest fixtures carry only the fields the hook reads; the rest of the
 * Overlay/Layers shape is filled by the cast, the way the sibling hook suites
 * fake a manifest.
 */
const poisOverlay = (sources: TileSource[]): CategoryOverlays =>
  ({
    children: [{ slug: "pois", sources }],
    slug: "enrichment",
  }) as unknown as CategoryOverlays;

/** layersWith assembles a manifest carrying the given overlay categories. */
const layersWith = (overlays: CategoryOverlays[]): Layers =>
  ({
    itineraries: { sources: [] },
    overlays,
    terrains: [],
    zones: { sources: [] },
  }) as unknown as Layers;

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
      <StudioProvider data={{ store: store }}>{children}</StudioProvider>
    </MountayaElementsProvider>
  );
};

/**
 * mixedOverlay carries one layer per default-on group key (drinking-water,
 * toilets, viewpoints) plus the parking key on TWO layers (a concept drawn by
 * several render-layers) and one layer whose key belongs to no group, so a
 * single render exercises every branch of the visibility rule.
 */
const mixedOverlay = (): CategoryOverlays =>
  poisOverlay([
    poisSource("pois-src", [
      tileLayer("water-layer", "drinking-water"),
      tileLayer("toilets-layer", "toilets"),
      tileLayer("viewpoints-layer", "viewpoints"),
      tileLayer("parking-fill", "parking"),
      tileLayer("parking-symbol", "parking"),
      tileLayer("food-layer", "restaurants-cafes"),
      tileLayer("mystery-layer", "not_a_group_key"),
    ]),
  ]);

test("each POI layer's visibility follows whether its group is active", () => {
  layersData.value = layersWith([mixedOverlay()]);
  const store = createUiStore();
  // Show water + parking only; the rest of the groups are hidden.
  store.getState().setPoiGroups(["water", "parking"]);
  const calls: VisibilityCall[] = [];

  renderHook(() => useStudioPoiLayers(spyClient(calls)), { wrapper: wrap(store) });

  const byId = new Map(calls.map((call) => [call.id, call.visible]));
  expect(byId.get("water-layer")).toBe(true);
  expect(byId.get("toilets-layer")).toBe(false);
  expect(byId.get("viewpoints-layer")).toBe(false);
  // Both render-layers sharing the parking key follow the parking group.
  expect(byId.get("parking-fill")).toBe(true);
  expect(byId.get("parking-symbol")).toBe(true);
  expect(byId.get("food-layer")).toBe(false);
});

test("a layer whose key matches no group stays visible (forward-compatible)", () => {
  layersData.value = layersWith([mixedOverlay()]);
  const store = createUiStore();
  // Hide every group; the unknown-key layer must still be shown.
  store.getState().setPoiGroups([]);
  const calls: VisibilityCall[] = [];

  renderHook(() => useStudioPoiLayers(spyClient(calls)), { wrapper: wrap(store) });

  const byId = new Map(calls.map((call) => [call.id, call.visible]));
  expect(byId.get("mystery-layer")).toBe(true);
  // A known-group layer with its group off is hidden, proving the default-visible
  // path is unique to the unknown key rather than a blanket "everything visible".
  expect(byId.get("water-layer")).toBe(false);
});

test("flipping a group on re-runs and shows that group's layers", () => {
  layersData.value = layersWith([mixedOverlay()]);
  const store = createUiStore();
  store.getState().setPoiGroups(["water"]);
  const calls: VisibilityCall[] = [];

  renderHook(() => useStudioPoiLayers(spyClient(calls)), { wrapper: wrap(store) });

  act(() => {
    store.getState().setPoiGroup("toilets", true);
  });

  // The last command for the toilets layer reflects the post-toggle state.
  const toiletsCalls = calls.filter((call) => call.id === "toilets-layer");
  expect(toiletsCalls.at(-1)?.visible).toBe(true);
});

test("no client means no visibility commands", () => {
  layersData.value = layersWith([mixedOverlay()]);
  const store = createUiStore();
  store.getState().setPoiGroups(["water"]);
  const calls: VisibilityCall[] = [];
  // Touch the sink-bound spy so the helper is exercised even on the null path.
  void spyClient(calls);

  renderHook(() => useStudioPoiLayers(null), { wrapper: wrap(store) });

  expect(calls).toEqual([]);
});

test("a manifest without the pois overlay issues no commands", () => {
  // The manifest carries only a non-pois category, so findOverlayBySlug("pois")
  // resolves null and the hook short-circuits before any visibility command.
  layersData.value = layersWith([
    {
      children: [{ slug: "weather", sources: [] }],
      slug: "weather-category",
    } as unknown as CategoryOverlays,
  ]);
  const store = createUiStore();
  store.getState().setPoiGroups(["water"]);
  const calls: VisibilityCall[] = [];

  renderHook(() => useStudioPoiLayers(spyClient(calls)), { wrapper: wrap(store) });

  expect(calls).toEqual([]);
});

test("writes only the layers whose visibility actually moved", () => {
  // The effect depends on the whole manifest and on the group set, so one checkbox re-runs it
  // for every POI layer of every group, and each write reaches MapLibre's setLayoutProperty,
  // which marks the style dirty whether or not the value moved. One toggle should cost the
  // layers of one group, not a full-style repaint.
  //
  // The client is built ONCE here rather than inline in the render callback, which is what the
  // other tests do: the hook keys its record on the client identity, so a fresh spy per render
  // is a fresh map that legitimately has to be written again.
  layersData.value = layersWith([mixedOverlay()]);
  const store = createUiStore();
  store.getState().setPoiGroups(["water"]);
  const calls: VisibilityCall[] = [];
  const client = spyClient(calls);

  const view = renderHook(() => useStudioPoiLayers(client), { wrapper: wrap(store) });

  const initial = calls.length;
  expect(initial).toBeGreaterThan(0);

  // A re-render with nothing changed writes nothing at all.
  view.rerender();
  expect(calls).toHaveLength(initial);

  calls.length = 0;

  act(() => {
    store.getState().setPoiGroup("toilets", true);
  });

  // Exactly the one group's layer, and no restatement of the six that did not move.
  expect(calls).toEqual([{ id: "toilets-layer", visible: true }]);
});

test("writes every layer again for a second client, which knows nothing yet", () => {
  // The complement, and the reason the record is paired with the client that received it. A
  // style reload is replayed by the client itself; a NEW client (a remounted map) has no
  // record at all, so a hook that remembered only the values would leave it missing exactly
  // the overlays somebody had turned on.
  layersData.value = layersWith([mixedOverlay()]);
  const store = createUiStore();
  store.getState().setPoiGroups(["water"]);

  const first: VisibilityCall[] = [];
  const second: VisibilityCall[] = [];
  const firstClient = spyClient(first);
  const secondClient = spyClient(second);

  const view = renderHook(({ client }: { client: MapClient }) => useStudioPoiLayers(client), {
    initialProps: { client: firstClient },
    wrapper: wrap(store),
  });

  expect(first.length).toBeGreaterThan(0);

  view.rerender({ client: secondClient });

  expect(second).toEqual(first);
});

/**
 * A map double whose catalogue a case replaces, telling the hook as a map whose studio scope moved
 * tells it: `layerschange`, then the new manifest on the next read.
 */
const switchableMap = () => {
  const changes = new Set<() => void>();
  const map = {
    getLayers: () => layersData.value,
    loadLayers: () => Promise.resolve(layersData.value),
    on: (_event: string, listener: () => void) => {
      changes.add(listener);

      return () => {
        changes.delete(listener);
      };
    },
  } as unknown as MountayaMap;

  return {
    map,
    replace: (layers: Layers) => {
      layersData.value = layers;
      for (const listener of changes) {
        listener();
      }
    },
  };
};

/**
 * switchableViewer is a viewer whose `map-pois` grant a case turns on and off, telling the studio
 * as a host's viewer does when the scope in view moves to one that holds it or not.
 */
const switchableViewer = (granted: boolean) => {
  let held = granted;
  const listeners = new Set<() => void>();
  const viewer = createStaticViewer({
    hasEntitlement: (entitlement) => held && entitlement === "map-pois",
    subscribe: (listener) => {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },
  });

  return {
    grant: (next: boolean) => {
      held = next;
      for (const listener of listeners) {
        listener();
      }
    },
    viewer,
  };
};

/** wrapDrawn renders the hook for a viewer who holds the points of interest, over `map`. */
const wrapDrawn = (
  store: UiStoreApi,
  map: MountayaMap = mapWithLayers(),
  viewer: StudioViewer = createStaticViewer({
    hasEntitlement: (entitlement) => entitlement === "map-pois",
  }),
) => {
  const context = { capabilities: new Set<string>(), viewer };

  return ({ children }: { children: ReactNode }) => (
    <MountayaElementsProvider map={map}>
      <StudioProvider data={{ context, store }}>{children}</StudioProvider>
    </MountayaElementsProvider>
  );
};

/** Every layer of {@link mixedOverlay} as the map has to be told it with water alone on. */
const waterAlone = new Map([
  ["water-layer", true],
  ["toilets-layer", false],
  ["viewpoints-layer", false],
  ["parking-fill", false],
  ["parking-symbol", false],
  ["food-layer", false],
  ["mystery-layer", true],
]);

test("an overlay switched off and back on is told every layer again", () => {
  // Switching the last group off takes the overlay off the map, and a map forgets the
  // visibility of every layer it takes off. Switching one group back on draws the overlay
  // again, and a hook that wrote only the group that moved would leave every other layer at its
  // default: shown, whatever the menu says.
  layersData.value = layersWith([mixedOverlay()]);
  const store = createUiStore();
  store.getState().setPoiGroups(["water", "toilets"]);
  const calls: VisibilityCall[] = [];
  const client = spyClient(calls);

  renderHook(() => useStudioPoiLayers(client), { wrapper: wrapDrawn(store) });

  act(() => {
    store.getState().setPoiGroups([]);
  });
  calls.length = 0;

  act(() => {
    store.getState().setPoiGroup("water", true);
  });

  expect(new Map(calls.map((call) => [call.id, call.visible]))).toEqual(waterAlone);
  expect(calls).toHaveLength(waterAlone.size);
});

test("another manifest draws the overlay again, and is told every layer again", () => {
  // A scope switch hands the map that scope's manifest, and so does opening an itinerary of
  // another organization, which moves the scope. The overlay is drawn again from it with every
  // layer at its default, even where the new manifest names the layers as the old one did.
  layersData.value = layersWith([mixedOverlay()]);
  const store = createUiStore();
  store.getState().setPoiGroups(["water"]);
  const calls: VisibilityCall[] = [];
  const client = spyClient(calls);
  const { map, replace } = switchableMap();

  renderHook(() => useStudioPoiLayers(client), { wrapper: wrapDrawn(store, map) });
  calls.length = 0;

  act(() => {
    replace(layersWith([mixedOverlay()]));
  });

  expect(new Map(calls.map((call) => [call.id, call.visible]))).toEqual(waterAlone);
});

test("an overlay drawn again for a viewer who holds it again is told every layer again", () => {
  // A viewer who stops holding `map-pois` has the overlay removed, and one who holds it again has
  // it drawn again: the same forgetting as a switch of the groups, from the other gate.
  layersData.value = layersWith([mixedOverlay()]);
  const store = createUiStore();
  store.getState().setPoiGroups(["water"]);
  const calls: VisibilityCall[] = [];
  const client = spyClient(calls);
  const { grant, viewer } = switchableViewer(true);

  renderHook(() => useStudioPoiLayers(client), {
    wrapper: wrapDrawn(store, mapWithLayers(), viewer),
  });

  act(() => grant(false));
  calls.length = 0;

  act(() => grant(true));

  expect(new Map(calls.map((call) => [call.id, call.visible]))).toEqual(waterAlone);
});
