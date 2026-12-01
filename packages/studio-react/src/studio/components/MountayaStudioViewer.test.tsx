// @vitest-environment happy-dom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import ts from "@typescript/typescript6";
import { type ReactNode, useEffect } from "react";
import { afterEach, expect, test, vi } from "vite-plus/test";
import type { z } from "zod";

import { Mountaya, SessionTokenEngine } from "@mountaya/client/browser";
import type { Camera, Layers, MountayaMap } from "@mountaya/elements";
import type { MapClient } from "@mountaya/elements/editor";
import type { BoundingBox } from "@mountaya/elements/geo";
import { createIconProvider } from "@mountaya/elements/icons";
import { EMBED_PROFILE_ANCHOR_INSET, estimateProfileHeight } from "@mountaya/elements/profile";
import { createMapClientStub } from "@mountaya/elements/testing";
import {
  createUiStore,
  EMBED_COVER_MAX_MS,
  embedConfigSchema,
  type StudioToolContext,
  type UiStoreApi,
} from "@mountaya/studio";
import { manualClock } from "@mountaya/studio/seams";

import type { ViewerProfileOptions } from "./MountayaStudioViewer.js";

/**
 * `MountayaStudioViewer` is the studio read-only, so what these tests hold is the same thing
 * `MountayaStudio`'s do one file over: the answers only a host has, and the defined absence
 * behind every slot. What the surfaces beneath it draw is each surface's own suite.
 *
 * The canvas is replaced and publishes NO client by default, so every store-to-map binding
 * under it stays inert: each of those has a suite of its own one package down, and a double
 * complete enough to satisfy them would be another copy of `MapClient` to keep in step. A test
 * that needs a LIVE map seeds `mapSeam` and gets the handback a painted canvas makes.
 */
const mapSeam = vi.hoisted(() => ({
  client: null as MapClient | null,
  map: null as MountayaMap | null,
  /** The session token the map's client held each time a canvas was built. */
  tokensAtBuild: [] as Array<string | undefined>,
}));

/**
 * canvasDouble stands for a map surface: it replays the two handbacks a real canvas makes once
 * its style has loaded, in an effect because `onMapReady` sets state on an ancestor and a
 * render-phase call would be an update during another component's render. Seeded with nothing
 * it hands back nothing, which is the inert canvas every other test in this file mounts.
 */
const canvasDouble =
  (testId: string) =>
  ({
    client,
    onClientReady,
    onMapReady,
  }: {
    client?: { readonly transport: { readonly mapCredential: { sessionToken?: string } } };
    onClientReady?: (client: MapClient) => void;
    onMapReady?: (map: MountayaMap | null) => void;
  }) => {
    // A map reads its credential when it is built, so the token it is built under is recorded.
    useEffect(() => {
      mapSeam.tokensAtBuild.push(client?.transport.mapCredential.sessionToken);
    }, [client]);

    useEffect(() => {
      if (mapSeam.client) {
        onClientReady?.(mapSeam.client);
      }

      if (mapSeam.map) {
        onMapReady?.(mapSeam.map);
      }
    }, [onClientReady, onMapReady]);

    return <div data-testid={testId} />;
  };

vi.mock("@mountaya/elements-react/editor", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@mountaya/elements-react/editor")>()),
  // The editing surface marks itself apart, so a viewer that mounted it would be seen doing so.
  EditorMapView: canvasDouble("editor-canvas"),
  ViewerMapView: canvasDouble("canvas"),
}));

/**
 * collectionReads records each read of a collection's specification the viewer makes, and holds
 * the answer a case seeds for it: nothing has answered by default.
 */
const collectionReads = vi.hoisted(() => ({
  answer: undefined as { readonly bbox?: BoundingBox | null; readonly sources: [] } | undefined,
  calls: [] as unknown[][],
}));

vi.mock("@mountaya/client-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@mountaya/client-react")>()),
  useActivities: () => ({ data: undefined }),
  useCollectionSpecification: (...args: unknown[]) => {
    collectionReads.calls.push(args);

    return { data: collectionReads.answer, isError: false };
  },
  useItinerary: () => ({ data: undefined }),
  useItinerarySpecification: () => ({ data: undefined }),
  // A writing host asks its client at mount whether a session rides beside the key.
  useMountaya: () => ({
    transport: {
      actsAsMember: undefined,
      credentialScopePending: false,
      mapCredential: {},
      reachesSessionOperations: true,
      subscribeCredentialScope: () => () => {},
    },
  }),
  // The host PROBES for an inherited client through the nullable twin before it decides
  // whether to mount a provider, so a stub of one without the other is a tree with a
  // client for its reads and none for its host.
  useMountayaOrNull: () => ({}),
}));
vi.mock("../../cache/hooks/useStudioCache.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../cache/hooks/useStudioCache.js")>()),
  useStudioCache: () => ({ get: () => undefined, invalidate: () => {}, set: () => {} }),
}));

/**
 * framing records the cold-load coordination the viewer hands the constraints hook, so a test
 * can fire the settle callback the way a painted map would.
 *
 * The hook itself is a capturing no-op here: it waits on `client.waitForRender()`, and the
 * canvas above publishes no client, so the real one would never settle. Its own suite covers
 * what it computes; this one covers what the viewer DOES when it settles.
 */
const framing = vi.hoisted(() => ({
  /** How many times the viewer's body has rendered: the hook is called once per render. */
  renders: 0,
  value: null as {
    canvasRef?: { current: HTMLElement | null };
    canvasSize?: { height: number; width: number } | null;
    collection?: { bounds: BoundingBox; id: string } | null;
    configuredItineraryId?: string | null;
    expectsCollection?: boolean;
    onFramed: (bounds: BoundingBox | null) => void;
  } | null,
}));

vi.mock("../../map/hooks/useEmbedConstraints.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../map/hooks/useEmbedConstraints.js")>()),
  useEmbedConstraints: (
    _client: unknown,
    _zoomRange: unknown,
    _dispatchFit: unknown,
    _sections: unknown,
    options: {
      canvasRef?: { current: HTMLElement | null };
      canvasSize?: { height: number; width: number } | null;
      collection?: { bounds: BoundingBox; id: string } | null;
      configuredItineraryId?: string | null;
      expectsCollection?: boolean;
      onFramed: (bounds: BoundingBox | null) => void;
    },
  ) => {
    framing.renders += 1;
    framing.value = options;
  },
}));

const { MountayaElementsProvider, useMountayaMarkerIcons, useMountayaUiIcons } =
  await import("@mountaya/elements-react");
const { EDITOR_ROOT_ATTRIBUTE } = await import("../../internal/rules/editorRoot.js");
const { MountayaStudioHost } = await import("../../host/components/MountayaStudioHost.js");
const { MountayaStudioViewer } = await import("./MountayaStudioViewer.js");
const { useStudioEditorRoot } = await import("../../internal/providers/studioEditorRoot.js");
const { useStudioDispatch } = await import("../../headless/hooks/useStudioDispatch.js");
const { useStudioContext } = await import("../../headless/providers/studio.js");
type StudioDispatchFn = import("../../headless/hooks/useStudioDispatch.js").StudioDispatchFn;

// The vitest config leaves `globals` off, so cleanup is registered explicitly. The seam is
// cleared with it, so a test that seeded a map cannot leave one standing for the next.
afterEach(() => {
  cleanup();
  mapSeam.client = null;
  mapSeam.map = null;
  collectionReads.answer = undefined;
  collectionReads.calls.length = 0;
});

/** The style URL a resolved base terrain carries, and the only thing about it worth asserting. */
const TOPO_STYLE_URL = "https://tiles.example/topo-light.json";

/**
 * A map double that answers the catalogue read, counting the reads so a test can tell "resolved
 * the map" from "never asked".
 *
 * Cast the way `useMountayaLayersManifest`'s own suite casts it: `resolveBaseTerrain` reads a
 * slug and one variant's style URL, and a type-true `Layers` would be a hundred lines of ids,
 * locales and tile endpoints nothing under test looks at. Both reads are modelled because the
 * hook uses both: `loadLayers()` resolves once and `getLayers()` answers it synchronously after.
 */
const layersMap = () => {
  const manifest = {
    overlays: [],
    terrains: [{ slug: "topo", variants: { light: { style: { url: TOPO_STYLE_URL } } } }],
  } as unknown as Layers;

  let reads = 0;
  let resolved: Layers | undefined;

  const map = {
    // The camera the compass and the zoom-gated controls subscribe to. They mount beside the
    // hooks under test and read the same provider, so a double without these is a map that
    // resolves and then throws where the catalogue read was supposed to land.
    getCamera: (): Camera => ({ bearing: 0, center: [0, 0], pitch: 0, zoom: 0 }),
    getLayers: () => resolved,
    // The zoom window the zoom pair gates each half on, a map's own when it is given none.
    getZoomLimits: () => ({ max: 22, min: -2 }),
    loadLayers: async () => {
      reads += 1;
      resolved = manifest;

      return manifest;
    },
    on: () => () => {},
    setLayersOrganization: () => {},
  } as unknown as MountayaMap;

  return { map, reads: () => reads };
};

const namedTable = (name: string) =>
  createIconProvider({ markup: {}, name, paint: "stroke", strokeWidth: 1.5, viewBox: 24 });

const hostUiIcons = namedTable("host-ui");
const hostMarkers = namedTable("host-markers");

/** A session token laid out as the API mints one, its payload naming `surface` and nobody. */
const tokenFor = (surface: string): string =>
  `sess_${Buffer.from(JSON.stringify({ surface })).toString("base64url")}.sig`;

// A real client rather than a shape cast to one. The package's never-rule forbids
// `new Mountaya` in SOURCE, because picking a credential is the host's decision, and a test IS
// the host. Nothing is fetched through it: the canvas is stubbed, so no map ever holds it. It
// carries a viewer's session, minted for `studio-embedded` without `user_id`, the one a viewer
// beneath a host rendering the Embedded Studio draws under.
const client = new Mountaya({
  credential: { publishableKey: "pk_test_viewer", sessionToken: tokenFor("studio-embedded") },
});

/** One query client for a case that renders its tree more than once. */
const viewerQueryClient = new QueryClient();

/** A fully-enabled config, so every config-gated control the viewer offers actually renders. */
const fullEmbedConfig = embedConfigSchema.parse({
  activity: null,
  collectionId: null,
  embedded: true,
  enrichments: [],
  itineraryId: "itin-1",
  overlay: null,
  preferredLanguage: "en",
  preferredTheme: "light",
  preferredUnitLength: "metric",
  preferredUnitPace: "per-time",
  preferredUnitSlope: "degrees",
  preferredUnitTemperature: "celsius",
  // No tint: the line keeps the itinerary's own colours.
  segmentsColor: "",
  terrain: "topo",
  terrainVariant: "light",
  withAccessRestrictions: true,
  withCollectionItineraries: null,
  withCollectionZones: null,
  withDirectionsControl: true,
  withDownloadControl: true,
  withNavigationControl: true,
  withOverlays: [],
  withOverlaysControl: true,
  withPreferencesControl: true,
  withProfileAnalysis: true,
  withProfileCharacteristics: true,
  withProfileElevation: true,
  withProfilePaceControl: true,
  withStreetviewControl: false,
  withTerrains: [],
  // Held to the schema's input, so a key the schema no longer reads fails to compile rather than
  // being dropped by the parse in silence.
} satisfies z.input<typeof embedConfigSchema>);

interface MountOptions {
  readonly clock?: ReturnType<typeof manualClock>;
  readonly mapClient?: Mountaya;
  readonly cover?: (visible: boolean) => ReactNode;
  readonly elevationPanel?: ((options: ViewerProfileOptions) => ReactNode) | undefined;
  readonly embedConfig?: typeof fullEmbedConfig;
  readonly onReady?: (payload: { bounds: BoundingBox | null }) => void;
  readonly modals?: ReactNode;
  readonly probe?: ReactNode;
  readonly publishedSurface?: boolean;
  readonly surface?: "embedding" | "studio-embedded";
}

const mount = ({
  clock,
  cover,
  elevationPanel,
  embedConfig = fullEmbedConfig,
  mapClient = client,
  modals,
  onReady,
  probe,
  publishedSurface,
  surface,
}: MountOptions = {}) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MountayaElementsProvider markerIcons={hostMarkers} uiIcons={hostUiIcons}>
        <MantineProvider env="test">
          <MountayaStudioHost
            behavior={clock ? { seams: { clock } } : undefined}
            data={surface ? { surface } : undefined}
          >
            <MountayaStudioViewer
              cover={cover}
              elevationPanel={elevationPanel}
              embedConfig={embedConfig}
              mapClient={mapClient}
              modals={
                <>
                  {modals}
                  {probe}
                </>
              }
              onReady={onReady}
              publishedSurface={publishedSurface}
              transformRequest={(url) => ({ url })}
              zoomRange={{}}
            />
          </MountayaStudioHost>
        </MantineProvider>
      </MountayaElementsProvider>
    </QueryClientProvider>,
  );

test("a viewer given only the map answers and its content mounts", async () => {
  // No cover, no tiles overlay, no host modals, no terrain, no Google key: every
  // one of those is an absence with a behaviour, and none is a reason the viewer cannot render.
  mount();

  await waitFor(() => expect(screen.getByTestId("canvas")).toBeTruthy());
});

test("the viewer draws through the view-only map and mounts no editing surface", async () => {
  // The viewer is what an embed puts on a third party's page: a map nobody edits builds a client
  // that refuses every edit verb and loads none of the editing engines.
  mount();

  await waitFor(() => expect(screen.getByTestId("canvas")).toBeTruthy());
  expect(screen.queryByTestId("editor-canvas")).toBeNull();
});

test("the cover is told whether it should still be showing", async () => {
  // The studio owns the TIMING (the cover comes down when the initial view is framed), and the
  // host owns what is drawn until then, which is why it is a render prop rather than a node.
  const seen: boolean[] = [];
  mount({
    cover: (visible) => {
      seen.push(visible);

      return null;
    },
  });

  await waitFor(() => expect(seen.length).toBeGreaterThan(0));
  // Opaque on the first paint, so the map's default centre is never visible.
  expect(seen[0]).toBe(true);
});

test("the modals slot is mounted inside the viewer", async () => {
  mount({ modals: <div data-testid="host-modal" /> });

  await waitFor(() => expect(screen.getByTestId("host-modal")).toBeTruthy());
});

test("the viewer's own provider inherits the host's glyph tables", async () => {
  // The viewer publishes its map by nesting a second elements provider stating the map and
  // nothing else. A provider that REPLACED would put the bundled tables back over a licensee's
  // own, and over the read-only WORDING a host selects above this surface, which these routes
  // have no other way to state.
  const Seen = () => (
    <span data-testid="tables">
      {`${useMountayaUiIcons().name}/${useMountayaMarkerIcons().name}`}
    </span>
  );

  mount({ probe: <Seen /> });

  await waitFor(() =>
    expect(screen.getByTestId("tables").textContent).toBe("host-ui/host-markers"),
  );
});

test("posts the framed bounds to the host through onReady, once", async () => {
  // The embed's handshake with whoever framed it. A host that sizes its own iframe to the
  // route needs the bounds the viewer actually settled on, and it needs them ONCE: a second
  // post after a pan would resize the frame under the reader. The payload is this package's to
  // assemble, so it is asserted here.
  const onReady = vi.fn();
  mount({ onReady });

  await waitFor(() => expect(framing.value).not.toBeNull());
  act(() => {
    framing.value?.onFramed([1, 2, 3, 4]);
  });

  await waitFor(() => expect(onReady).toHaveBeenCalledTimes(1));
  expect(onReady).toHaveBeenCalledWith(
    expect.objectContaining({ bounds: [1, 2, 3, 4], error: null, itineraryId: null }),
  );
});

test("lifts the cover on a settle even when the host's onReady throws", async () => {
  // The settle arrives at the end of the promise a paint resolved, where nothing can catch a
  // throw from the host's handler: left to travel, it would be an unhandled rejection in the
  // page that embeds the viewer, and a cover that never said it lifted.
  const seen: boolean[] = [];
  const onReady = vi.fn(() => {
    throw new Error("the host's own handler failed");
  });
  mount({
    cover: (visible) => {
      seen.push(visible);

      return null;
    },
    onReady,
  });

  await waitFor(() => expect(framing.value).not.toBeNull());
  // The fault is raised on a microtask, where the page's own error handling sees it. Held
  // here, so the case reads what the task carries.
  const surfaced: (() => void)[] = [];
  vi.stubGlobal("queueMicrotask", (task: () => void) => {
    surfaced.push(task);
  });
  try {
    expect(() => {
      act(() => {
        framing.value?.onFramed([1, 2, 3, 4]);
      });
    }).not.toThrow();
  } finally {
    vi.unstubAllGlobals();
  }

  expect(onReady).toHaveBeenCalledTimes(1);
  expect(seen.at(-1)).toBe(false);
  expect(surfaced).toHaveLength(1);
  expect(() => surfaced[0]?.()).toThrow("the host's own handler failed");
});

test("a map hook mounted by the viewer resolves the viewer's OWN map", async () => {
  // The provider carrying the map sits ABOVE the component that mounts the map hooks, and that
  // placement is the whole point: a hook reads the context of whatever RENDERS it, never the
  // context its own JSX mounts. With the provider inside the same body the hooks would resolve
  // the HOST's provider, which carries no map: the catalogue is never read, no base terrain
  // resolves, `setBaseTerrain` never runs, and the map keeps the empty style it was constructed
  // with. The symptom is a blank canvas with nothing failing anywhere, which is why this is
  // asserted here and in `MountayaStudio.test.tsx`: the two compose the same way, and the split
  // cannot reach one of them without the other.
  const setBaseTerrain = vi.fn();
  const { map, reads } = layersMap();
  mapSeam.client = createMapClientStub({ setBaseTerrain });
  mapSeam.map = map;

  mount();

  await waitFor(() => expect(reads()).toBe(1));
  await waitFor(() => expect(setBaseTerrain).toHaveBeenCalledWith({ styleUrl: TOPO_STYLE_URL }));
});

test("lifts the cover at the studio's deadline when nothing frames, on the host's clock", async () => {
  // The deadline is a duration the product chose, so it waits on the clock seam the host hands
  // the studio: a host rendering an embed frame by frame moves it, the runtime's timer never does.
  const clock = manualClock();
  const seen: boolean[] = [];
  const onReady = vi.fn();
  mount({
    clock,
    cover: (visible) => {
      seen.push(visible);

      return null;
    },
    onReady,
  });

  await waitFor(() => expect(framing.value).not.toBeNull());
  act(() => clock.advance(EMBED_COVER_MAX_MS - 1));
  expect(seen.at(-1)).toBe(true);

  act(() => clock.advance(1));
  expect(seen.at(-1)).toBe(false);
  expect(onReady).toHaveBeenCalledWith(expect.objectContaining({ error: "timeout" }));
});

test("hands the constraints hook its root as the canvas to measure", async () => {
  // The pan lock holds the whole view the embed opens on only when the lock knows how big that
  // view is: the canvas fills the viewer's root, so the root is the element to measure.
  const { container } = mount();

  await waitFor(() => expect(framing.value).not.toBeNull());

  const root = container.querySelector(`[${EDITOR_ROOT_ATTRIBUTE}]`);
  expect(root).not.toBeNull();
  expect(framing.value?.canvasRef?.current).toBe(root);
  // One way in: the hook measures, and the viewer hands over no size of its own.
  expect(framing.value?.canvasSize).toBeUndefined();
});

test("hands the constraints hook the itinerary it is configured with", async () => {
  // The framing engine reads a content switch off the active itinerary and off whether one is
  // expected. A switch to an itinerary whose failure is already held changes neither, so the
  // configured id is what tells it the host asked for something else, and is owed a ready event.
  mount();
  await waitFor(() => expect(framing.value?.configuredItineraryId).toBe("itin-1"));

  // An embed of the base map alone states that too: null, where an id left out says nothing.
  cleanup();
  mount({ embedConfig: { ...fullEmbedConfig, itineraryId: null } });
  await waitFor(() => expect(framing.value?.configuredItineraryId).toBeNull());
});

test("reads a collection's specification on the surface its tiles are asked with", async () => {
  // The specification is read through the client, not through the map's transform, so the
  // published surface a transform puts on every tile has to be stated on this read too, or the
  // extent a collection embed opens on spans drafts the tiles never draw.
  const collectionEmbed = { ...fullEmbedConfig, collectionId: "col-1", itineraryId: null };
  mount({ embedConfig: collectionEmbed, publishedSurface: true });
  await waitFor(() => expect(collectionReads.calls.length).toBeGreaterThan(0));
  expect(collectionReads.calls.at(-1)).toEqual(["col-1", { query: { surface: "published" } }]);

  // The zones as the configuration resolved them ride beside it, and a surface that reads the
  // credential's own snapshot asks for no surface.
  cleanup();
  collectionReads.calls.length = 0;
  mount({ embedConfig: { ...collectionEmbed, withCollectionZones: false } });
  await waitFor(() => expect(collectionReads.calls.length).toBeGreaterThan(0));
  expect(collectionReads.calls.at(-1)).toEqual(["col-1", { query: { with_zones: false } }]);

  // The itineraries ride the same way: an organization whose rule withholds them from a visitor
  // has its preview, read under the publisher's session, ask for none, so the preview declares
  // no itinerary layer and frames on no extent a visitor's key would not be served.
  cleanup();
  collectionReads.calls.length = 0;
  mount({ embedConfig: { ...collectionEmbed, withCollectionItineraries: false } });
  await waitFor(() => expect(collectionReads.calls.length).toBeGreaterThan(0));
  expect(collectionReads.calls.at(-1)).toEqual(["col-1", { query: { with_itineraries: false } }]);

  // Both stated, on the published surface: all three ride the one read.
  cleanup();
  collectionReads.calls.length = 0;
  mount({
    embedConfig: {
      ...collectionEmbed,
      withCollectionItineraries: true,
      withCollectionZones: false,
    },
    publishedSurface: true,
  });
  await waitFor(() => expect(collectionReads.calls.length).toBeGreaterThan(0));
  expect(collectionReads.calls.at(-1)).toEqual([
    "col-1",
    { query: { surface: "published", with_itineraries: true, with_zones: false } },
  ]);

  // A collection framed on one of its itineraries still asks for the layer as resolved.
  cleanup();
  collectionReads.calls.length = 0;
  mount({
    embedConfig: { ...collectionEmbed, itineraryId: "itin-1", withCollectionItineraries: false },
  });
  await waitFor(() => expect(collectionReads.calls.length).toBeGreaterThan(0));
  expect(collectionReads.calls.at(-1)).toEqual(["col-1", { query: { with_itineraries: false } }]);

  // Neither stated is the bare read.
  cleanup();
  collectionReads.calls.length = 0;
  mount({ embedConfig: collectionEmbed });
  await waitFor(() => expect(collectionReads.calls.length).toBeGreaterThan(0));
  expect(collectionReads.calls.at(-1)).toEqual(["col-1", { query: undefined }]);
});

test("hands the docked profile the snapshot its own reads ask for", async () => {
  // A preview authenticates as the owner, so a pace re-time that names no surface would re-time
  // the draft and total a figure no visitor is shown. The profile is handed the surface the
  // viewer's other reads follow.
  const surfaces: Array<ViewerProfileOptions["surface"]> = [];
  const elevationPanel = (options: ViewerProfileOptions): ReactNode => {
    surfaces.push(options.surface);

    return null;
  };

  mount({ elevationPanel, publishedSurface: true });
  await waitFor(() => expect(surfaces.length).toBeGreaterThan(0));
  expect(new Set(surfaces)).toEqual(new Set(["published"]));

  // A viewer that reads the credential's own snapshot names none, so the credential decides.
  cleanup();
  surfaces.length = 0;
  mount({ elevationPanel });
  await waitFor(() => expect(surfaces.length).toBeGreaterThan(0));
  expect(new Set(surfaces)).toEqual(new Set([undefined]));

  // Stated off is the same as left out.
  cleanup();
  surfaces.length = 0;
  mount({ elevationPanel, publishedSurface: false });
  await waitFor(() => expect(surfaces.length).toBeGreaterThan(0));
  expect(new Set(surfaces)).toEqual(new Set([undefined]));
});

test("hands the constraints hook the collection's extent once it answers, and waits for it before", async () => {
  const collectionEmbed = { ...fullEmbedConfig, collectionId: "col-1", itineraryId: null };
  mount({ embedConfig: collectionEmbed });
  await waitFor(() => expect(framing.value?.expectsCollection).toBe(true));
  expect(framing.value?.collection).toBeNull();

  cleanup();
  collectionReads.answer = { bbox: [6, 45, 8, 47], sources: [] };
  mount({ embedConfig: collectionEmbed });
  await waitFor(() =>
    expect(framing.value?.collection).toEqual({ bounds: [6, 45, 8, 47], id: "col-1" }),
  );
  expect(framing.value?.expectsCollection).toBe(false);

  // An itinerary configured beside the collection is what frames.
  cleanup();
  mount({ embedConfig: { ...collectionEmbed, itineraryId: "itin-1" } });
  await waitFor(() => expect(framing.value?.configuredItineraryId).toBe("itin-1"));
  expect(framing.value?.collection).toBeNull();
  expect(framing.value?.expectsCollection).toBe(false);
});

test("renders nothing again when its root resizes", async () => {
  // The size of the canvas is the framing engine's to read, not a value this component draws
  // from: held in state, every resize of an embed's iframe would render the whole viewer again.
  const observers = new Set<() => void>();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      private readonly callback: () => void;

      constructor(callback: () => void) {
        this.callback = callback;
      }

      disconnect(): void {
        observers.delete(this.callback);
      }

      observe(): void {
        observers.add(this.callback);
      }

      unobserve(): void {}
    },
  );
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(800);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(480);

  // The profile is docked, so its visibility watches the root. Its anchor is measured into state
  // on purpose, since the fit clears it: the first round of observers settles that measurement,
  // and the second is the root resizing again with the anchor as it was.
  mount({ embedConfig: fullEmbedConfig });
  await waitFor(() => expect(framing.value).not.toBeNull());

  const tellEveryObserver = async (): Promise<void> => {
    await act(async () => {
      for (const observer of [...observers]) {
        observer();
      }

      await new Promise<void>((resolve) => {
        window.requestAnimationFrame(() => resolve());
      });
    });
  };
  await tellEveryObserver();
  const rendered = framing.renders;

  await tellEveryObserver();

  // The control: something was watching, or the count below says nothing.
  expect(observers.size).toBeGreaterThan(0);
  expect(framing.renders).toBe(rendered);
});

test("a root resize that collapses the docked profile renders the dock alone", async () => {
  // The profile's visibility follows the root's height. Measured in the dock rather than in the
  // viewer's body, a resize that moves the profile between its states renders the dock and
  // leaves the body, its map bindings and its framing as they were.
  const observers = new Set<() => void>();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      private readonly callback: () => void;

      constructor(callback: () => void) {
        this.callback = callback;
      }

      disconnect(): void {
        observers.delete(this.callback);
      }

      observe(): void {
        observers.add(this.callback);
      }

      unobserve(): void {}
    },
  );
  const sections = { showAnalysis: true, showCharacteristics: true, showElevation: true };
  // Tall enough for the full chart, then room for the stat bar alone. Only the root is sized,
  // so the dock's anchor keeps one height and hands nothing on to the body.
  let rootHeight = 4000;
  const barRoom = EMBED_PROFILE_ANCHOR_INSET + estimateProfileHeight(sections, { collapsed: true });
  function sized(this: HTMLElement): DOMRect {
    return new DOMRect(0, 0, 800, this.hasAttribute(EDITOR_ROOT_ATTRIBUTE) ? rootHeight : 0);
  }
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(sized);
  const collapsed: boolean[] = [];

  mount({
    elevationPanel: (options) => {
      collapsed.push(options.collapsed);

      return null;
    },
    embedConfig: fullEmbedConfig,
  });
  await waitFor(() => expect(framing.value).not.toBeNull());

  const tellEveryObserver = async (): Promise<void> => {
    await act(async () => {
      for (const observer of [...observers]) {
        observer();
      }

      await new Promise<void>((resolve) => {
        window.requestAnimationFrame(() => resolve());
      });
    });
  };
  await tellEveryObserver();
  expect(collapsed.at(-1)).toBe(false);
  const rendered = framing.renders;

  rootHeight = barRoom;
  await tellEveryObserver();

  // The control: the dock read the resize and collapsed to the stat bar.
  expect(collapsed.at(-1)).toBe(true);
  expect(framing.renders).toBe(rendered);
});

test("the viewer states the element it marks as its root to the surfaces beneath it", async () => {
  // Another studio's root, ahead of this one in the document.
  const other = document.createElement("div");
  other.setAttribute("data-studio-root", "");
  document.body.prepend(other);

  const stated: { root: HTMLElement | null } = { root: null };
  const ReadsRoot = () => {
    const rootRef = useStudioEditorRoot();
    useEffect(() => {
      stated.root = rootRef?.current ?? null;
    });

    return null;
  };

  try {
    mount({ probe: <ReadsRoot /> });
    await waitFor(() => expect(stated.root).not.toBeNull());

    expect(stated.root).not.toBe(other);
    expect(stated.root?.hasAttribute("data-studio-root")).toBe(true);
    expect(stated.root?.contains(screen.getByTestId("canvas"))).toBe(true);
  } finally {
    other.remove();
  }
});

test("a content command with a null itinerary switches to the base map and keeps the overrides", async () => {
  const held: { dispatch: StudioDispatchFn | null; ui: UiStoreApi | null } = {
    dispatch: null,
    ui: null,
  };
  const Commands = () => {
    held.dispatch = useStudioDispatch().dispatch;
    held.ui = useStudioContext<StudioToolContext>().context?.ui ?? null;

    return null;
  };

  mount({ probe: <Commands /> });
  await waitFor(() => expect(framing.value?.configuredItineraryId).toBe("itin-1"));
  expect(screen.getByRole("button", { name: "Preferences" })).toBeTruthy();

  // The host page states one override, then asks for the base map alone.
  await act(async () => {
    await held.dispatch?.("studio.embed.setContent", {
      itineraryId: "itin-1",
      withPreferencesControl: false,
    });
  });
  await act(async () => {
    await held.dispatch?.("studio.embed.setContent", { itineraryId: null });
  });

  // No itinerary is configured and none is active: the embed shows the base map.
  await waitFor(() => expect(framing.value?.configuredItineraryId).toBeNull());
  expect(held.ui?.getState().activeItinerary).toBeNull();
  expect(held.ui?.getState().embedContent).toEqual({
    itineraryId: null,
    overrides: { withPreferencesControl: false },
  });
  // The override stated before the switch still holds: null replaces the itinerary and
  // nothing else of what the host stated.
  expect(screen.queryByRole("button", { name: "Preferences" })).toBeNull();
  expect(screen.getByRole("button", { name: "Layers" })).toBeTruthy();
});

/**
 * The deferred surfaces the viewer may import statically: none.
 *
 * The export dialog and the context menu each load behind the flag that opens them. One static
 * import of either puts it in the first request of every page that embeds a viewer.
 */
const VIEWER_LAZY_DIALOGS_BUDGET = 0;

test("hot-path budget viewer-lazy-dialogs: the viewer imports at most VIEWER_LAZY_DIALOGS_BUDGET of the export dialog and the context menu statically, and reaches both through import()", () => {
  // The viewer is an iframe on somebody else's page: a visitor who never exports and never
  // right-clicks pays for neither surface. Read off the module's own statements, since what a
  // bundler splits is what the source imports dynamically.
  const source = ts.createSourceFile(
    "MountayaStudioViewer.tsx",
    readFileSync(resolve(import.meta.dirname, "MountayaStudioViewer.tsx"), "utf8"),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const imported: string[] = [];
  const requested: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      imported.push(node.moduleSpecifier.text);
    }

    const [specifier] = ts.isCallExpression(node) ? node.arguments : [];
    if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      specifier !== undefined &&
      ts.isStringLiteral(specifier)
    ) {
      requested.push(specifier.text);
    }

    ts.forEachChild(node, visit);
  };
  visit(source);

  const deferred = [
    "../../map/components/ContextMenuPopup.js",
    "../../modals/components/ExportModal.js",
  ];

  // The control: the reader finds the module's static imports at all.
  expect(imported).toContain("../../controls/components/StudioControls.js");
  expect(imported.filter((specifier) => deferred.includes(specifier))).toHaveLength(
    VIEWER_LAZY_DIALOGS_BUDGET,
  );
  expect(requested).toEqual(expect.arrayContaining(deferred));
});

test("the export dialog mounts when its target is set, and not before", async () => {
  const held: { ui: UiStoreApi | null } = { ui: null };
  const Reads = () => {
    held.ui = useStudioContext<StudioToolContext>().context?.ui ?? null;

    return null;
  };

  mount({ probe: <Reads /> });
  await waitFor(() => expect(held.ui).not.toBeNull());
  expect(screen.queryByText("Download itinerary")).toBeNull();

  act(() => held.ui?.getState().setExportTarget({ itineraryId: "itin-1", segmentId: null }));

  expect(await screen.findByText("Download itinerary")).toBeTruthy();
});

test("the directions dialog mounts when its target is set, and not before", async () => {
  // The directions map control opens it through the store slot, so a host that embeds a viewer
  // prints the directions with nothing of its own mounted.
  const held: { ui: UiStoreApi | null } = { ui: null };
  const Reads = () => {
    held.ui = useStudioContext<StudioToolContext>().context?.ui ?? null;

    return null;
  };

  mount({ probe: <Reads /> });
  await waitFor(() => expect(held.ui).not.toBeNull());
  expect(screen.queryByText("Print directions")).toBeNull();

  act(() => held.ui?.getState().setDirections({ itineraryId: "itin-1", segmentId: null }));

  // Found by its role and title: the button that generates the sheet says the same words.
  expect(await screen.findByRole("dialog", { name: "Print directions" })).toBeTruthy();
});

test("a new tool context activates the configured itinerary no second time", async () => {
  // The stub above answers a new cache on every render, so each render of the host hands the
  // viewer a new tool context, and with it a new dispatch.
  const activations: string[] = [];
  const tree = () => (
    <QueryClientProvider client={viewerQueryClient}>
      <MountayaElementsProvider>
        <MantineProvider env="test">
          <MountayaStudioHost
            behavior={{
              onDispatch: (event) => {
                if (event.name === "studio.itinerary.activate") {
                  activations.push(event.name);
                }
              },
            }}
          >
            <MountayaStudioViewer
              embedConfig={fullEmbedConfig}
              mapClient={client}
              transformRequest={(url) => ({ url })}
              zoomRange={{}}
            />
          </MountayaStudioHost>
        </MantineProvider>
      </MountayaElementsProvider>
    </QueryClientProvider>
  );

  const { rerender } = render(tree());
  await waitFor(() => expect(activations).toHaveLength(1));

  rerender(tree());
  await act(async () => {});

  // One activation for the id the viewer is configured with. The record never lands here, so
  // the second arm stays quiet, and a context that changes under the viewer asks for nothing.
  expect(activations).toHaveLength(1);
});

test("a store the host replaces is activated into, as the one before it was", async () => {
  // An activation writes the open itinerary to the store. A store the host replaces under a
  // mounted viewer holds none, so the viewer asks again for the id it is configured with.
  const activations: string[] = [];
  const first = createUiStore();
  const second = createUiStore();
  const tree = (store: UiStoreApi) => (
    <QueryClientProvider client={viewerQueryClient}>
      <MountayaElementsProvider>
        <MantineProvider env="test">
          <MountayaStudioHost
            behavior={{
              onDispatch: (event) => {
                if (event.name === "studio.itinerary.activate") {
                  activations.push(event.name);
                }
              },
            }}
            data={{ store }}
          >
            <MountayaStudioViewer
              embedConfig={fullEmbedConfig}
              mapClient={client}
              transformRequest={(url) => ({ url })}
              zoomRange={{}}
            />
          </MountayaStudioHost>
        </MantineProvider>
      </MountayaElementsProvider>
    </QueryClientProvider>
  );

  const { rerender } = render(tree(first));
  await waitFor(() => expect(activations).toHaveLength(1));

  rerender(tree(second));

  await waitFor(() => expect(activations).toHaveLength(2));
});

/** A client whose session token's payload names `surface`, laid out as the API mints one. */
const sessionClient = (surface: string): Mountaya =>
  new Mountaya({
    credential: { publishableKey: "pk_test_viewer", sessionToken: tokenFor(surface) },
  });

/** A client carrying a publishable key and no session token. */
const keyAlone = (): Mountaya => new Mountaya({ credential: { publishableKey: "pk_test_viewer" } });

test("a map client carrying a publishable key alone is refused before a tile is drawn", () => {
  // Its tiles would ride the key alone, and be counted as the organization's own clients' are.
  expect(() => mount({ mapClient: keyAlone() })).toThrow(
    "MountayaStudioViewer's mapClient runs on a session token minted for `studio-embedded`, and its client carries a publishable key given no session token.",
  );
});

test.each<[string, () => Mountaya]>([
  ["a share token", () => new Mountaya({ credential: { shareToken: "share_test_viewer" } })],
  ["the browser's own session", () => new Mountaya({ credential: { cookie: true } })],
])("a map client carrying %s draws, beneath a host stating nothing", (_, mapClient) => {
  // Neither carries a key: a share link's tiles are recorded under the link, and the browser's own
  // session's under Mountaya's web application.
  mount({ mapClient: mapClient() });

  expect(document.querySelector(`[${EDITOR_ROOT_ATTRIBUTE}]`)).not.toBeNull();
});

test("beneath a host rendering the hosted embed, a map client carrying a publishable key alone draws", () => {
  // The hosted embed is recorded by the origin it is served from, so its host asks a key for no
  // session.
  mount({ mapClient: keyAlone(), surface: "embedding" });

  expect(document.querySelector(`[${EDITOR_ROOT_ATTRIBUTE}]`)).not.toBeNull();
});

test("a map client carrying a token minted for another surface is refused before a tile is drawn", () => {
  // Its tiles would ride that token, and be counted toward the organization's limits.
  expect(() => mount({ mapClient: sessionClient("api") })).toThrow(
    "MountayaStudioViewer's mapClient runs on a session token minted for `studio-embedded`, and its client carries a session token minted for `api`.",
  );
});

test("a map client carrying the studio's own session draws", () => {
  mount({ mapClient: sessionClient("studio-embedded") });

  expect(document.querySelector(`[${EDITOR_ROOT_ATTRIBUTE}]`)).not.toBeNull();
});

test("beneath a host rendering the hosted embed, a map client carrying a session minted for another surface draws", () => {
  // The hosted embed is recorded by the origin it is served from, so its host reads no session token,
  // its viewer's map client's included.
  mount({ mapClient: sessionClient("api"), surface: "embedding" });

  expect(document.querySelector(`[${EDITOR_ROOT_ATTRIBUTE}]`)).not.toBeNull();
});

test("beneath a host stating the Embedded Studio, a map client carrying a session minted for `api` is refused", () => {
  expect(() => mount({ mapClient: sessionClient("api"), surface: "studio-embedded" })).toThrow(
    "MountayaStudioViewer's mapClient runs on a session token minted for `studio-embedded`",
  );
});

/**
 * pendingMapClient is a map client whose session's first token is on its way, and the call that
 * lands it.
 */
const pendingMapClient = () => {
  let land: (token: string) => void = () => {};
  const session = new SessionTokenEngine({
    mint: () =>
      new Promise((resolve) => {
        land = (token) =>
          resolve({ expires_at: new Date(Date.now() + 300_000), token, user_id: null });
      }),
  });

  return {
    client: new Mountaya({
      credential: { publishableKey: "pk_test_viewer", sessionToken: session },
    }),
    land: (token: string) => land(token),
  };
};

test("a map client whose first token is on its way builds no map, makes no read and reports no ready until it lands", async () => {
  // The host's own client holds its token; the map client's session is its own, which the host
  // never sees. Built now, the map would ask for its tiles under the key alone.
  mapSeam.tokensAtBuild.length = 0;
  collectionReads.calls.length = 0;
  const pending = pendingMapClient();
  const covers: boolean[] = [];
  const onReady = vi.fn();
  mount({
    cover: (visible) => {
      covers.push(visible);

      return null;
    },
    embedConfig: { ...fullEmbedConfig, collectionId: "col-1" },
    mapClient: pending.client,
    onReady,
  });

  await act(async () => {});
  expect(screen.queryByTestId("canvas")).toBeNull();
  expect(mapSeam.tokensAtBuild).toEqual([]);
  // The cover stands over the root, and nothing behind it reads or reports.
  expect(document.querySelector(`[${EDITOR_ROOT_ATTRIBUTE}]`)).not.toBeNull();
  expect(covers).not.toHaveLength(0);
  expect(covers.every(Boolean)).toBe(true);
  expect(collectionReads.calls).toEqual([]);
  expect(onReady).not.toHaveBeenCalled();

  await act(async () => {
    pending.land(tokenFor("studio-embedded"));
  });

  await waitFor(() => expect(screen.getByTestId("canvas")).toBeTruthy());
  // Built under the session, so every request the map makes carries the token.
  expect(mapSeam.tokensAtBuild).toEqual([tokenFor("studio-embedded")]);
  expect(collectionReads.calls).not.toEqual([]);
});

test("a map client whose first token is on its way is still refused for a token minted for another surface", () => {
  // The hold asks the session; the refusal reads the token the client carries, at every render.
  expect(() => mount({ mapClient: sessionClient("api"), surface: "studio-embedded" })).toThrow(
    "MountayaStudioViewer's mapClient runs on a session token minted for `studio-embedded`",
  );
});
