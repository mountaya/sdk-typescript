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

// The hook reads the manifest off the map and the active enrichment slugs from the UI
// store. A hoisted holder backs the map's manifest; the slugs come from a real store the
// wrapper provides, so the test drives the enrichment stack the same way the layers panel
// does.
const layersData = vi.hoisted(() => ({ value: undefined as Layers | undefined }));

const { useStudioEnrichment } = await import("./useStudioEnrichment.js");

/**
 * recorder captures the slugs added to and removed from the enrichment stack
 * across the hook's lifetime, so a test can assert the stack swaps in and out
 * without leaking when slugs change or the hook unmounts, and that a slug
 * already drawn is left exactly where it is.
 */
interface Recorder {
  added: string[];
  removed: string[];
}

/**
 * fakeClient is a MapClient whose enrichment add/remove record their slugs. The
 * hook touches no other command, so the rest of the surface is cast through
 * unknown the way the map impl tests fake a map.
 *
 * `ensureOverlayInZoomRange` is deliberately absent. The camera ease belongs to the
 * slot each enrichment is mounted into, not to this hook, so a hook that reached for
 * it would call an undefined method and fail here rather than quietly easing twice.
 */
const fakeClient = (recorder: Recorder): MapClient =>
  ({
    addEnrichmentOverlay: (overlay: { slug: string }) => {
      recorder.added.push(overlay.slug);
    },
    removeEnrichmentOverlay: (slug: string) => {
      recorder.removed.push(slug);
    },
  }) as unknown as MapClient;

/** vectorSource builds a vector tile source whose ids the recorder reads back. */
const vectorSource = (id: string, layerIds: string[]): TileSource =>
  ({
    id,
    layers: layerIds.map((layerId) => ({ id: layerId, source_layer: layerId })),
    tiles: [],
    type: "vector",
    zoom_max: 14,
    zoom_min: 0,
  }) as unknown as TileSource;

/**
 * overlay packs the given sources under a slug inside one manifest category,
 * the shape findOverlayBySlug walks to resolve an active enrichment.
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

const newRecorder = (): Recorder => ({ added: [], removed: [] });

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

/**
 * A viewer in the scope of an organization whose agreement includes Map Studio, who holds the
 * overlays and the points of interest.
 */
const memberViewer = createStaticViewer({
  hasEntitlement: (entitlement) => entitlement === "map-overlays" || entitlement === "map-pois",
});

/** A viewer in their own space, who holds the points of interest and no other overlay. */
const personalViewer = createStaticViewer({
  hasEntitlement: (entitlement) => entitlement === "map-pois",
});

/** A viewer outside every organization, who holds no entitlement. */
const outsiderViewer = createStaticViewer();

/**
 * switchableViewer is a viewer whose `map-overlays` grant a case turns on and off, telling the
 * studio as a host's viewer does.
 */
const switchableViewer = (granted: boolean) => {
  let held = granted;
  const listeners = new Set<() => void>();
  const viewer = createStaticViewer({
    hasEntitlement: (entitlement) => held && entitlement === "map-overlays",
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

/** wrap renders the hook over `store`, for `viewer` (a member by default, none when null). */
const wrap = (store: UiStoreApi, viewer: StudioViewer | null = memberViewer) => {
  const context = viewer === null ? undefined : { capabilities: new Set<string>(), viewer };

  return ({ children }: { children: ReactNode }) => (
    <MountayaElementsProvider map={mapWithLayers()}>
      <StudioProvider data={{ context, store }}>{children}</StudioProvider>
    </MountayaElementsProvider>
  );
};

test("an active enrichment slug mounts its overlay from the manifest", () => {
  layersData.value = layersWith([
    overlay("hillshade", [vectorSource("hillshade-src", ["hillshade-layer"])]),
  ]);
  const store = createUiStore();
  store.getState().setEnrichment("hillshade", true);
  const recorder = newRecorder();
  const client = fakeClient(recorder);

  renderHook(() => useStudioEnrichment(client), { wrapper: wrap(store) });

  expect(recorder.added).toEqual(["hillshade"]);
});

test("reads the catalogue off the map rather than fetching one of its own", () => {
  // Which credential the catalogue was read with is a property of the MAP, not of this hook:
  // the map was constructed with a client and caches what that client answered. A hook that
  // fetched for itself would be a second read under a second credential, and the two disagree
  // exactly where it matters: an embed inside a signed-in host, where the surface's key and the
  // viewer's are different keys.
  //
  // Asserted by giving two maps two catalogues: what the hook draws follows the map it was
  // mounted under, which is only true if it never went and got one.
  const recorder = newRecorder();
  const store = createUiStore();
  store.getState().setEnrichment("hillshade", true);

  layersData.value = layersWith([]);
  renderHook(() => useStudioEnrichment(fakeClient(recorder)), { wrapper: wrap(store) });
  expect(recorder.added).toEqual([]);

  layersData.value = layersWith([
    overlay("hillshade", [vectorSource("hillshade-src", ["hillshade-layer"])]),
  ]);
  const second = newRecorder();
  renderHook(() => useStudioEnrichment(fakeClient(second)), { wrapper: wrap(store) });
  expect(second.added).toEqual(["hillshade"]);
});

test("no active enrichment leaves the stack untouched", () => {
  layersData.value = layersWith([
    overlay("hillshade", [vectorSource("hillshade-src", ["hillshade-layer"])]),
  ]);
  const store = createUiStore();
  const recorder = newRecorder();
  const client = fakeClient(recorder);

  renderHook(() => useStudioEnrichment(client), { wrapper: wrap(store) });

  expect(recorder.added).toEqual([]);
  expect(recorder.removed).toEqual([]);
});

test("toggling an enrichment off removes exactly the slug it added", () => {
  layersData.value = layersWith([
    overlay("hillshade", [vectorSource("hillshade-src", ["hillshade-layer"])]),
  ]);
  const store = createUiStore();
  store.getState().setEnrichment("hillshade", true);
  const recorder = newRecorder();
  const client = fakeClient(recorder);

  renderHook(() => useStudioEnrichment(client), { wrapper: wrap(store) });

  act(() => {
    store.getState().setEnrichment("hillshade", false);
  });

  expect(recorder.added).toEqual(["hillshade"]);
  expect(recorder.removed).toEqual(["hillshade"]);
});

test("unmount removes the active enrichment", () => {
  layersData.value = layersWith([
    overlay("hillshade", [vectorSource("hillshade-src", ["hillshade-layer"])]),
  ]);
  const store = createUiStore();
  store.getState().setEnrichment("hillshade", true);
  const recorder = newRecorder();
  const client = fakeClient(recorder);

  const { unmount } = renderHook(() => useStudioEnrichment(client), {
    wrapper: wrap(store),
  });
  unmount();

  expect(recorder.removed).toEqual(["hillshade"]);
});

test("no client means no draw", () => {
  layersData.value = layersWith([
    overlay("hillshade", [vectorSource("hillshade-src", ["hillshade-layer"])]),
  ]);
  const store = createUiStore();
  store.getState().setEnrichment("hillshade", true);
  const recorder = newRecorder();

  renderHook(() => useStudioEnrichment(null), { wrapper: wrap(store) });

  expect(recorder.added).toEqual([]);
});

test("adding a second enrichment leaves the one already drawn where it is", () => {
  layersData.value = layersWith([
    overlay("pois", [vectorSource("pois-src", ["pois-layer"])]),
    overlay("hillshade", [vectorSource("hillshade-src", ["hillshade-layer"])]),
  ]);
  const store = createUiStore();
  store.getState().setEnrichment("pois", true);
  const recorder = newRecorder();
  const client = fakeClient(recorder);

  renderHook(() => useStudioEnrichment(client), { wrapper: wrap(store) });

  act(() => {
    store.getState().setEnrichment("hillshade", true);
  });

  // Only the newcomer is mounted. Restating the whole set would tear the POI
  // layers down and re-draw them (and ease the camera back into the POI zoom
  // window the user may have deliberately left) for a toggle that never
  // concerned them.
  expect(recorder.added).toEqual(["pois", "hillshade"]);
  expect(recorder.removed).toEqual([]);
});

test("an unknown slug resolves to nothing and mounts no enrichment", () => {
  layersData.value = layersWith([
    overlay("hillshade", [vectorSource("hillshade-src", ["hillshade-layer"])]),
  ]);
  const store = createUiStore();
  store.getState().setEnrichment("mystery", true);
  const recorder = newRecorder();
  const client = fakeClient(recorder);

  renderHook(() => useStudioEnrichment(client), { wrapper: wrap(store) });

  expect(recorder.added).toEqual([]);
});

test("an enrichment draws nothing for a viewer outside an organization, and draws for a member", () => {
  // The panel offers no switch to a viewer outside an organization, but a link or an agent
  // call can still turn the slug on, so the draw itself refuses it. The gate runs before the
  // mount, so the tile API is never asked for something it would refuse (403).
  layersData.value = layersWith([
    overlay("hillshade", [vectorSource("hillshade-src", ["hillshade-layer"])]),
  ]);
  const store = createUiStore();
  store.getState().setEnrichment("hillshade", true);

  const outsider = newRecorder();
  renderHook(() => useStudioEnrichment(fakeClient(outsider)), {
    wrapper: wrap(store, outsiderViewer),
  });

  expect(outsider.added).toEqual([]);

  const member = newRecorder();
  renderHook(() => useStudioEnrichment(fakeClient(member)), { wrapper: wrap(store) });

  expect(member.added).toEqual(["hillshade"]);

  // A studio whose context states no viewer draws none, as the API would answer.
  const unknown = newRecorder();
  renderHook(() => useStudioEnrichment(fakeClient(unknown)), { wrapper: wrap(store, null) });

  expect(unknown.added).toEqual([]);
});

test("the points of interest are drawn in the personal space, and no other enrichment is", () => {
  // The reader's own space holds `map-pois` and not `map-overlays`: the points of interest stay
  // on the map and the hillshade a link named is drawn for nobody.
  layersData.value = layersWith([
    overlay("pois", [vectorSource("pois-src", ["pois-layer"])]),
    overlay("hillshade", [vectorSource("hillshade-src", ["hillshade-layer"])]),
  ]);
  const store = createUiStore();
  store.getState().setEnrichment("pois", true);
  store.getState().setEnrichment("hillshade", true);
  const recorder = newRecorder();

  renderHook(() => useStudioEnrichment(fakeClient(recorder)), {
    wrapper: wrap(store, personalViewer),
  });

  expect(recorder.added).toEqual(["pois"]);
});

test("another manifest draws the whole stack again from it", () => {
  // A scope switch hands the map another scope's manifest, whose tile URLs name that scope: what
  // was drawn from the previous one goes, and every permitted slug is drawn from the new one.
  layersData.value = layersWith([
    overlay("pois", [vectorSource("pois-src", ["pois-layer"])]),
    overlay("hillshade", [vectorSource("hillshade-src", ["hillshade-layer"])]),
  ]);
  const store = createUiStore();
  store.getState().setEnrichment("pois", true);
  store.getState().setEnrichment("hillshade", true);
  const recorder = newRecorder();
  const client = fakeClient(recorder);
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
  const context = { capabilities: new Set<string>(), viewer: memberViewer };
  renderHook(() => useStudioEnrichment(client), {
    wrapper: ({ children }) => (
      <MountayaElementsProvider map={map}>
        <StudioProvider data={{ context, store }}>{children}</StudioProvider>
      </MountayaElementsProvider>
    ),
  });
  expect(recorder.added).toEqual(["pois", "hillshade"]);

  act(() => {
    layersData.value = layersWith([
      overlay("pois", [vectorSource("pois-src-2", ["pois-layer"])]),
      overlay("hillshade", [vectorSource("hillshade-src-2", ["hillshade-layer"])]),
    ]);
    for (const listener of changes) {
      listener();
    }
  });

  expect(recorder.removed).toEqual(["pois", "hillshade"]);
  expect(recorder.added).toEqual(["pois", "hillshade", "pois", "hillshade"]);
});

test("the same manifest read again draws nothing again", () => {
  // A `layerschange` that leaves the map holding the same catalogue is no reason to redraw.
  layersData.value = layersWith([
    overlay("hillshade", [vectorSource("hillshade-src", ["hillshade-layer"])]),
  ]);
  const store = createUiStore();
  store.getState().setEnrichment("hillshade", true);
  const recorder = newRecorder();
  const client = fakeClient(recorder);
  const { rerender } = renderHook(() => useStudioEnrichment(client), { wrapper: wrap(store) });

  rerender();

  expect(recorder.added).toEqual(["hillshade"]);
  expect(recorder.removed).toEqual([]);
});

test("losing the overlay entitlement removes an enrichment already drawn", () => {
  // The gate is a diff input, not just an entry check: a surface whose viewer stops holding
  // `map-overlays` drops what it drew rather than leave it painting.
  layersData.value = layersWith([
    overlay("hillshade", [vectorSource("hillshade-src", ["hillshade-layer"])]),
  ]);
  const store = createUiStore();
  store.getState().setEnrichment("hillshade", true);
  const recorder = newRecorder();
  const client = fakeClient(recorder);

  const { grant, viewer } = switchableViewer(true);
  renderHook(() => useStudioEnrichment(client), { wrapper: wrap(store, viewer) });

  act(() => grant(false));

  expect(recorder.added).toEqual(["hillshade"]);
  expect(recorder.removed).toEqual(["hillshade"]);
});
