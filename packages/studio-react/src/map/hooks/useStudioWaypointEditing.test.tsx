// @vitest-environment happy-dom

import { act, cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import type {
  CategoryOverlays,
  ItineraryWithDetails,
  Layers,
  MountayaMap,
  TileSource,
} from "@mountaya/elements";
import { MountayaElementsProvider } from "@mountaya/elements-react";
import type {
  MapClient,
  MapPointerMove,
  WaypointEngineDraftChange,
} from "@mountaya/elements/editor";
import { createMapClientSpy } from "@mountaya/elements/testing";
import {
  createUiStore,
  type ToolBusContext,
  type ToolBusDispatch,
  type ToolResult,
  type UiStoreApi,
} from "@mountaya/studio";

import { studioCopy, studioTranslations } from "../../../test/studioLanguages.js";
import { StudioProvider } from "../../headless/providers/studio.js";
import { useStudioWaypointEditing } from "./useStudioWaypointEditing.js";

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

/**
 * What a waypoint edit does with the placements its map reports, seen through the hook a studio
 * mounts, and where a `poi-pick` session eases the camera.
 *
 * A placement reaches the session through `studio.itinerary.waypoint.editSetPosition`, dispatched
 * through the bus's checked `dispatch`. A person's placement while the co-pilot drives is dropped.
 */

/** The waypoint every case edits. */
const WAYPOINT_ID = "waypoint-1";

// Arming dispatches nothing: the bus is reached only once the engine reports a placement. The
// studio's bus validates a checked dispatch through the unchecked one, and this one does the
// same, so a placement is read off `dispatchUnsafe` whichever of the two carried it.
const dispatchUnsafe = vi.fn(async (..._args: unknown[]): Promise<ToolResult> => ({
  ok: true,
  summary: "",
}));
const bus: ToolBusDispatch<ToolBusContext> = {
  dispatch: (...args: unknown[]) => dispatchUnsafe(...args),
  dispatchUnsafe,
};

/**
 * poisSource is the points-of-interest source as the layers manifest describes it: tiles served
 * over `served`, overzoomed past its ceiling, and one layer drawn over each window in `painted`.
 */
const poisSource = (
  served: readonly [number, number],
  ...painted: ReadonlyArray<readonly [number, number]>
): TileSource =>
  ({
    id: "pois",
    layers: painted.map(([zoom_min, zoom_max], index) => ({
      id: `pois-${index}`,
      source_layer: "poi",
      zoom_max,
      zoom_min,
    })),
    tiles: [],
    type: "vector",
    zoom_max: served[1],
    zoom_min: served[0],
  }) as unknown as TileSource;

/** layersWith assembles a manifest whose one category holds the `pois` overlay. */
const layersWith = (sources: TileSource[]): Layers =>
  ({
    itineraries: { sources: [] },
    overlays: [
      {
        children: [{ slug: "pois", sources }],
        slug: "enrichment",
      },
    ] as unknown as CategoryOverlays[],
    terrains: [],
    zones: { sources: [] },
  }) as unknown as Layers;

/**
 * A façade stand-in holding the catalogue, so the first render reads it with no await, as a warm
 * mount does in the application.
 */
const mapWithLayers = (layers: Layers) =>
  ({
    getLayers: () => layers,
    loadLayers: () => Promise.resolve(layers),
    on: () => () => {},
  }) as unknown as MountayaMap;

/** storeWith is a store with an itinerary open and a waypoint session armed on it, or none. */
const storeWith = (mode: "point" | "poi-pick" | null): UiStoreApi => {
  const store = createUiStore();
  store.getState().setActiveItinerary({ id: "itinerary-1" } as unknown as ItineraryWithDetails);
  if (mode !== null) {
    store.getState().beginWaypointEdit({
      initialColor: "#1d4ed8",
      initialIcon: "map-pin",
      initialLngLat: null,
      initialName: "",
      intent: "create",
      mode,
      waypointId: WAYPOINT_ID,
    });
  }

  return store;
};

/** Harness is one mounted edit and the handles a case drives it through. */
interface Harness {
  readonly client: MapClient;
  readonly context: ToolBusContext;
  /** Delivers a placement to the listener the hook subscribed last. */
  readonly place: (change: WaypointEngineDraftChange) => void;
  /** Whether the hook subscribed to the map's placements at all. */
  readonly listening: () => boolean;
  /** How many times the component holding the hook has rendered. */
  readonly renders: () => number;
  /** Hands the provider another map façade, holding `next` as its manifest. */
  readonly swapLayers: (next: Layers) => void;
}

/**
 * arrange renders the hook over a map double, under the given store and layers manifest.
 * `members` replaces members of the double, for a case that drives another of its seams.
 */
const arrange = (
  store: UiStoreApi,
  layers: Layers = layersWith([]),
  members: Partial<MapClient> = {},
  language: "en" | "fr" = "en",
): Harness => {
  dispatchUnsafe.mockClear();
  let listener: ((change: WaypointEngineDraftChange) => void) | null = null;
  const client = createMapClientSpy(vi.fn, {
    ...members,
    onWaypointDraftChange: (subscriber) => {
      listener = subscriber;

      return () => {
        listener = null;
      };
    },
  });
  const context = { capabilities: new Set<string>(), map: client, ui: store };
  let map = mapWithLayers(layers);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <MountayaElementsProvider map={map}>
      <StudioProvider data={{ bus, context, store }} i18n={{ language, studioTranslations }}>
        {children}
      </StudioProvider>
    </MountayaElementsProvider>
  );
  let renders = 0;
  const { rerender } = renderHook(
    () => {
      renders += 1;
      useStudioWaypointEditing(client);
    },
    { wrapper },
  );

  return {
    client,
    context,
    listening: () => listener !== null,
    place: (change) => listener?.(change),
    renders: () => renders,
    swapLayers: (next) => {
      map = mapWithLayers(next);
      rerender();
    },
  };
};

test("a poi-pick session eases into the window the POI layers paint, past the tiles' own zoom", () => {
  // The points-of-interest shape: tiles served from 7 to 15 and overzoomed from there, layers
  // drawn from 7 to 22. The window handed to the map is the layers' one, so a camera at 18 sits
  // inside it and is left where it is. Read off the source, the window stopped at 15 and pulled
  // that camera back out of a map that was painting every feature the user came to click.
  const { client } = arrange(storeWith("poi-pick"), layersWith([poisSource([7, 15], [7, 22])]));

  expect(client.beginWaypointEdit).toHaveBeenCalledOnce();
  expect(client.ensureOverlayInZoomRange).toHaveBeenCalledExactlyOnceWith({
    maxzoom: 22,
    minzoom: 7,
    slug: "pois",
  });
});

test("a poi-pick session leaves the camera alone when no POI layer paints at any zoom", () => {
  // A source with no layer is served somewhere and drawn nowhere, so there is no window to ease
  // into, whatever zooms the source itself declares.
  const { client } = arrange(storeWith("poi-pick"), layersWith([poisSource([7, 15])]));

  expect(client.beginWaypointEdit).toHaveBeenCalledOnce();
  expect(client.ensureOverlayInZoomRange).not.toHaveBeenCalled();
});

test("a placement moves the draft through editSetPosition, with no seed for a point", () => {
  const { context, place } = arrange(storeWith("point"));

  place({ lngLat: [6.5, 45.5], poiSeed: null });

  expect(dispatchUnsafe).toHaveBeenCalledExactlyOnceWith(
    context,
    "studio.itinerary.waypoint.editSetPosition",
    { lngLat: [6.5, 45.5], poiSeed: null, waypointId: WAYPOINT_ID },
  );
});

test("a poi-pick placement carries its point of interest through to editSetPosition", () => {
  const { context, place } = arrange(storeWith("poi-pick"));
  const change: WaypointEngineDraftChange = {
    lngLat: [6.5, 45.5],
    poiSeed: { category: "RESTAURANT", name: "Le Vieux Sapin", sourceFeatureId: null },
  };

  place(change);

  expect(dispatchUnsafe).toHaveBeenCalledExactlyOnceWith(
    context,
    "studio.itinerary.waypoint.editSetPosition",
    { ...change, waypointId: WAYPOINT_ID },
  );
});

test("a person's placement while the co-pilot drives is dropped", () => {
  const store = storeWith("point");
  const { place } = arrange(store);
  store.getState().setAgentDriving(true);

  place({ lngLat: [6.5, 45.5], poiSeed: null });

  expect(dispatchUnsafe).not.toHaveBeenCalled();
});

test("a placement within the session never re-arms the engine", () => {
  const store = storeWith("point");
  const { client, place } = arrange(store);

  place({ lngLat: [6.5, 45.5], poiSeed: null });
  store.getState().setWaypointDraftPosition([6.5, 45.5], null);

  expect(client.beginWaypointEdit).toHaveBeenCalledOnce();
  expect(client.endWaypointEdit).not.toHaveBeenCalled();
});

test("placements, an icon and a colour within the session render the component holding the hook no more", () => {
  // The studio's host holds this hook, so a render per placement would render the whole host.
  const store = storeWith("point");
  const { renders } = arrange(store);
  const armed = renders();

  act(() => store.getState().setWaypointDraftPosition([6.5, 45.5], null));
  act(() => store.getState().setWaypointDraftPosition([6.6, 45.6], null));
  act(() => store.getState().setWaypointDraftIcon("flag"));
  act(() => store.getState().setWaypointDraftColor("#e03131"));

  expect(renders()).toBe(armed);
});

test("a manifest handed again during a poi-pick neither eases the camera again nor re-arms the lifecycle", () => {
  const pois = (): Layers => layersWith([poisSource([7, 15], [7, 22])]);
  const { client, swapLayers } = arrange(storeWith("poi-pick"), pois());

  swapLayers(pois());

  expect(client.ensureOverlayInZoomRange).toHaveBeenCalledOnce();
  expect(client.lockCursor).toHaveBeenCalledOnce();
});

test.each([["en"], ["fr"]] as const)(
  "Enter over a save that left the waypoint open says the edit is still open, in %s",
  async (language) => {
    // The pin moved while the write was out: the commit landed, answered `closed: false` and kept
    // the session, which from the keyboard reads as the key not having registered.
    arrange(storeWith("point"), layersWith([]), {}, language);
    dispatchUnsafe.mockImplementation(async (...args: unknown[]) =>
      args[1] === "studio.itinerary.waypoint.editCommit"
        ? { data: { closed: false }, ok: true, summary: "Saved." }
        : { ok: true, summary: "" },
    );

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));

    await vi.waitFor(() =>
      expect(dispatchUnsafe).toHaveBeenCalledWith(expect.anything(), "studio.alert.show", {
        level: "warning",
        message: studioCopy[language].editing.changedWhileSaving,
      }),
    );
  },
);

test("Enter over a waypoint save that closed its edit, or was refused, raises nothing", async () => {
  // The family states no sentence for a refused save from the keyboard, so its press stays
  // silent there: the notice is for the edit left open alone.
  arrange(storeWith("point"));
  dispatchUnsafe.mockImplementationOnce(async () => ({
    data: { closed: true },
    ok: true,
    summary: "Saved.",
  }));
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
  await vi.waitFor(() => expect(dispatchUnsafe).toHaveBeenCalled());

  dispatchUnsafe.mockImplementationOnce(async () => ({
    code: "internal",
    error: "the API is down",
    ok: false,
  }));
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
  await vi.waitFor(() => expect(dispatchUnsafe).toHaveBeenCalledTimes(2));
  await Promise.resolve();

  expect(dispatchUnsafe).not.toHaveBeenCalledWith(
    expect.anything(),
    "studio.alert.show",
    expect.anything(),
  );
});

test("with no waypoint edit open the hook arms nothing and listens to nothing", () => {
  const { client, listening } = arrange(storeWith(null));

  expect(client.beginWaypointEdit).not.toHaveBeenCalled();
  expect(client.lockCursor).not.toHaveBeenCalled();
  expect(listening()).toBe(false);
});

test("a poi-pick session's tooltip asks to capture the POI its engine reports under the pointer", () => {
  // The tooltip mounts into the studio root and writes its line on an animation frame.
  const root = document.createElement("div");
  root.setAttribute("data-studio-root", "");
  document.body.append(root);
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => frames.push(callback));
  vi.stubGlobal("cancelAnimationFrame", () => {});
  let pointer: ((move: MapPointerMove) => void) | null = null;
  const { client } = arrange(storeWith("poi-pick"), layersWith([]), {
    onPointerMove: (subscriber) => {
      pointer = subscriber;

      return () => {};
    },
  });
  /** Moves the pointer, runs the frame the tooltip waits on, and answers the line it reads. */
  const lineAfterMove = (): string => {
    pointer?.({ lngLat: [6.5, 45.5], point: [120, 60] });
    for (const frame of frames.splice(0)) {
      frame(0);
    }

    return root.querySelector("[data-edit-tooltip]")?.firstElementChild?.textContent ?? "";
  };
  const report = vi.mocked(client.beginWaypointEdit).mock.calls[0]?.[0].onPoiHoverChange;

  expect(lineAfterMove()).toBe("Click a POI to capture it");

  // The engine reports its hover through the seam the edit began with, and reaches no element
  // of the page for it.
  report?.(true);

  expect(lineAfterMove()).toBe("Click to capture this POI");

  report?.(false);

  expect(lineAfterMove()).toBe("Click a POI to capture it");
});

test("a point session arms with no hover seam, which a point edit never reads", () => {
  const { client } = arrange(storeWith("point"));

  expect(vi.mocked(client.beginWaypointEdit).mock.calls[0]?.[0]).toEqual({
    initialColor: "#1d4ed8",
    initialIcon: "map-pin",
    initialLngLat: null,
    mode: "point",
    waypointId: WAYPOINT_ID,
  });
});
