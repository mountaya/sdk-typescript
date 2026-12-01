// @vitest-environment happy-dom

import { join } from "node:path";

import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { type ReactNode, useEffect, useState } from "react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { Mountaya, SessionTokenEngine } from "@mountaya/client/browser";
import type { Camera, Layers, MountayaMap } from "@mountaya/elements";
import { cameraPlanGenerators, type RouteGeometry } from "@mountaya/elements/camera";
import type { MapClient, TileRequestTransform } from "@mountaya/elements/editor";
import { createIconProvider } from "@mountaya/elements/icons";
import { createMapClientStub } from "@mountaya/elements/testing";
import {
  createUiStore,
  inertStudioUrlSeam,
  type StudioCache,
  type StudioUrlSeam,
  type StudioViewer,
  type ToolDispatchEvent,
  type UiStoreApi,
} from "@mountaya/studio";

import { moduleAt } from "../../../test/moduleReader.js";

/**
 * `MountayaStudio` is the whole editor, so what these tests hold is the CONTRACT rather than
 * the composition: the answers only a host has, and the defined absence behind every optional
 * seam. What the surfaces beneath it draw is each surface's own suite; what is checked here is
 * that a studio given the minimum still mounts, and that a studio given nothing extra behaves
 * the way the props table says it does.
 *
 * The canvas is the one thing replaced. The rest of the editor entry is the studio's
 * store-to-map bindings, and a stub that named them would have to grow an entry every time one
 * is adopted, while silently reporting the studio as working with none of them wired.
 */
const mapSeam = vi.hoisted(() => ({
  client: null as MapClient | null,
  map: null as MountayaMap | null,
  /** Whether each canvas built was asked to draw the tile credits. */
  attributionAtBuild: [] as Array<boolean | undefined>,
  /** The session token the map's client held each time a canvas was built. */
  tokensAtBuild: [] as Array<string | undefined>,
}));

vi.mock("@mountaya/elements-react/editor", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@mountaya/elements-react/editor")>()),
  // The canvas draws a marker and publishes NO client by default, deliberately. Every
  // store-to-map binding under it guards on the client, so an absent one leaves them inert,
  // and what this suite covers is the composition's contract rather than the bindings, each of
  // which has a suite of its own one package down. A double complete enough to satisfy them
  // would be another copy of `MapClient` to keep in step, bought for assertions that live
  // elsewhere. A test that needs a LIVE map seeds `mapSeam`, and gets exactly the two handbacks
  // a painted canvas makes, in an effect, because `onMapReady` sets state on an ancestor.
  EditorMapView: ({
    client,
    onClientReady,
    onMapReady,
    withAttribution,
  }: {
    client?: { readonly transport: { readonly mapCredential: { sessionToken?: string } } };
    onClientReady?: (client: MapClient) => void;
    onMapReady?: (map: MountayaMap | null) => void;
    withAttribution?: boolean;
  }) => {
    // A map reads its credential and its credit line when it is built, so both are recorded.
    useEffect(() => {
      mapSeam.tokensAtBuild.push(client?.transport.mapCredential.sessionToken);
      mapSeam.attributionAtBuild.push(withAttribution);
    }, [client, withAttribution]);

    useEffect(() => {
      if (mapSeam.client) {
        onClientReady?.(mapSeam.client);
      }

      if (mapSeam.map) {
        onMapReady?.(mapSeam.map);
      }
    }, [onClientReady, onMapReady]);

    return <div data-testid="canvas" />;
  },
}));

vi.mock("@mountaya/client-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@mountaya/client-react")>()),
  useActivities: () => ({ data: undefined }),
  useItinerary: () => ({ data: undefined }),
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
/**
 * The cache the host binds, one object until a test replaces it. The hook under it answers one
 * cache per query client, so a stub that built one per call would hand the host a tool context
 * of its own on every render.
 */
const cacheSeam = vi.hoisted(() => {
  const emptyCache = (): StudioCache => ({
    get: () => undefined,
    invalidate: async () => {},
    set: () => {},
  });

  return { current: emptyCache(), emptyCache };
});

vi.mock("../../cache/hooks/useStudioCache.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../cache/hooks/useStudioCache.js")>()),
  useStudioCache: () => cacheSeam.current,
}));

/** The error the layers panel throws on render while a case plants one, and none otherwise. */
const panelSeam = vi.hoisted(() => ({ layersFault: null as Error | null }));

vi.mock("../../panels/components/StudioLayersPanel.js", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("../../panels/components/StudioLayersPanel.js")>();
  type LayersPanelProps = Parameters<typeof original.StudioLayersPanel>[0];

  return {
    ...original,
    // The panel itself, unless a case plants a fault: then it throws on every render, as a
    // panel with a defect in its render does.
    StudioLayersPanel: (props: LayersPanelProps) => {
      if (panelSeam.layersFault) {
        throw panelSeam.layersFault;
      }

      return <original.StudioLayersPanel {...props} />;
    },
  };
});

/**
 * The two share sheets, each standing in as a mark of its own. What a sheet draws is its own
 * suite; what the studio decides is WHICH sheet a share target mounts.
 */
vi.mock("../../share/components/ShareModal.js", () => ({
  ShareModal: () => <div data-testid="itinerary-share" />,
}));
vi.mock("../../collections/components/ShareCollectionModal.js", () => ({
  ShareCollectionModal: () => <div data-testid="collection-share" />,
}));

/**
 * The studio's own elevation profile, standing in as a mark. What the profile draws is its own
 * suite; what the studio decides is that a host stating no panel gets this one in its dock.
 */
vi.mock("../../itinerary/components/ItineraryProfilePanel.js", () => ({
  ItineraryProfilePanel: () => <div data-testid="studio-profile" />,
}));

/**
 * The export-as-video wizard, standing in as a mark that records each render's props. What the
 * wizard draws is its own suite; what the studio decides is WHEN it mounts one and what it hands
 * it. The mark also says which itinerary the mounted instance was first rendered for, so a
 * wizard carried over to another export reads apart from one mounted for it.
 */
const wizardSeam = vi.hoisted(() => ({ renders: [] as Array<Record<string, unknown>> }));
vi.mock("../../video/components/VideoExportWizard.js", () => ({
  VideoExportWizard: (props: { readonly itineraryId: string }) => {
    wizardSeam.renders.push(props);
    const [mountedFor] = useState(props.itineraryId);

    return <div data-mounted-for={mountedFor} data-testid="video-wizard" />;
  },
}));

const {
  MountayaElementsProvider,
  useMountayaControlIcons,
  useMountayaMarkerIcons,
  useMountayaUiIcons,
} = await import("@mountaya/elements-react");
const { MountayaStudioHost } = await import("../../host/components/MountayaStudioHost.js");
type MountayaStudioHostProps =
  import("../../host/components/MountayaStudioHost.js").MountayaStudioHostProps;
const { MountayaStudio } = await import("./MountayaStudio.js");
type MountayaStudioProps = import("./MountayaStudio.js").MountayaStudioProps;
const { useStudioEditorRoot } = await import("../../internal/providers/studioEditorRoot.js");
const { makeItineraryFixture } = await import("../../testing/itinerary.js");
const { viewerWith } = await import("../../testing/viewer.js");

// The vitest config leaves `globals` off, so cleanup is registered explicitly. The seam is
// cleared with it, so a test that seeded a map cannot leave one standing for the next.
afterEach(() => {
  cleanup();
  mapSeam.client = null;
  mapSeam.map = null;
  cacheSeam.current = cacheSeam.emptyCache();
  panelSeam.layersFault = null;
  wizardSeam.renders.length = 0;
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

/**
 * A table per seam, distinguishable from the bundled ones AND from each other by identity alone.
 *
 * Distinct on purpose: a harness installing one table for every seam cannot tell an inherited
 * `uiIcons` from an inherited `markerIcons`, so a provider that quietly served one where the
 * other belongs would satisfy every assertion: the same vacuity a glyph oracle has when both
 * seams resolve to the same default.
 */
const namedTable = (name: string) =>
  createIconProvider({ markup: {}, name, paint: "stroke", strokeWidth: 1.5, viewBox: 24 });

const hostIcons = namedTable("host-controls");
const hostUiIcons = namedTable("host-ui");
const hostMarkers = namedTable("host-markers");

/**
 * A real client rather than a shape cast to one, handed to the HOST and nowhere else.
 *
 * The package's own never-rule forbids `new Mountaya` in SOURCE, because picking a credential
 * and a retry policy is the host's decision, and a test IS the host. Nothing is fetched
 * through it: the canvas is stubbed, so the map that would hold this never exists. Naming it
 * once is the point: the studio reads the host's client for its map and derives the tile
 * transform from the same transport. It carries a member's session, minted for
 * `studio-embedded`, the one an editor beneath a host rendering the Embedded Studio runs on.
 */
const client = new Mountaya({
  credential: {
    publishableKey: "pk_test_studio",
    sessionToken: `sess_${Buffer.from(
      JSON.stringify({ surface: "studio-embedded", user_id: "user_test_studio" }),
    ).toString("base64url")}.sig`,
  },
});

interface MountOptions {
  readonly modals?: ReactNode;
  readonly probe?: ReactNode;
  readonly viewer?: StudioViewer | undefined;
}

/**
 * mount renders the studio under the two providers it requires plus the host, with the outer
 * elements provider carrying a table of its own, which is what makes the inheritance
 * assertion below meaningful rather than a comparison of two defaults.
 */
const mount = ({ modals, probe, viewer }: MountOptions = {}) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MountayaElementsProvider
        controlIcons={hostIcons}
        markerIcons={hostMarkers}
        uiIcons={hostUiIcons}
      >
        <MantineProvider env="test">
          <MountayaStudioHost client={client} data={{ viewer }}>
            <MountayaStudio
              modals={
                <>
                  {modals}
                  {probe}
                </>
              }
            />
          </MountayaStudioHost>
        </MantineProvider>
      </MountayaElementsProvider>
    </QueryClientProvider>,
  );

test("a studio given nothing at all mounts and draws its canvas", async () => {
  // NOTHING is the whole ask: the client goes on the host, and `MountayaStudio` itself takes no
  // required prop. No map client, no tile transform, no url seam, no constraints, no
  // collaboration, no Google key, no terrain, no host modals: every one of those is an absence
  // with a behaviour, and none of them is a reason the studio cannot render. `mapClient` and
  // `transformRequest` are DERIVED from the host's client; `minimalMount.test.ts` holds that
  // floor structurally, and this is it running.
  mount();

  await waitFor(() => expect(screen.getByTestId("canvas")).toBeTruthy());
});

test("the modals slot is mounted inside the studio", async () => {
  mount({ modals: <div data-testid="host-modal" /> });

  await waitFor(() => expect(screen.getByTestId("host-modal")).toBeTruthy());
});

test("the studio's own provider inherits the host's glyph tables", async () => {
  // The studio publishes its map by nesting a second elements provider, and that provider
  // states the map and nothing else. A provider that REPLACED would put the bundled Lucide
  // tables back over a licensee's own: every glyph would still draw, in someone else's
  // marks, with nothing failing.
  const Seen = () => (
    <span data-testid="tables">
      {[useMountayaControlIcons(), useMountayaUiIcons(), useMountayaMarkerIcons()]
        .map((table) => table.name)
        .join("/")}
    </span>
  );

  mount({ probe: <Seen /> });

  // Each seam by NAME rather than "not the bundled one", because the failure being guarded is a
  // table arriving where a DIFFERENT table belongs, not only a table going missing.
  await waitFor(() =>
    expect(screen.getByTestId("tables").textContent).toBe("host-controls/host-ui/host-markers"),
  );
});

test("a map hook mounted by the studio resolves the studio's OWN map", async () => {
  // The twin of the assertion in `MountayaStudioViewer.test.tsx`, and the pair is the point:
  // both surfaces compose the same way (an outer component holding the map state and the
  // provider, a root below it holding the hooks), because a hook reads the context of whatever
  // RENDERS it, never the context its own JSX mounts. Fold either one back into a single body
  // and its map hooks resolve the HOST's provider, which carries no map: the catalogue is never
  // read, no base terrain resolves, and the map keeps the empty style it was constructed with,
  // with nothing failing to say so. Asserted on both so the split cannot reach one alone.
  const setBaseTerrain = vi.fn();
  const { map, reads } = layersMap();
  mapSeam.client = createMapClientStub({ setBaseTerrain });
  mapSeam.map = map;

  mount();

  await waitFor(() => expect(reads()).toBe(1));
  await waitFor(() => expect(setBaseTerrain).toHaveBeenCalledWith({ styleUrl: TOPO_STYLE_URL }));
});

/** One query client for a test that renders its tree more than once. */
const sharedQueryClient = new QueryClient();

/**
 * hostedStudio is the studio under a host that takes `props`, as an element a test renders and
 * renders again.
 */
const hostedStudio = (
  props: Omit<MountayaStudioHostProps, "children" | "client"> = {},
  studio: MountayaStudioProps = {},
) => (
  <QueryClientProvider client={sharedQueryClient}>
    <MountayaElementsProvider>
      <MantineProvider env="test">
        <MountayaStudioHost client={client} {...props}>
          <MountayaStudio {...studio} />
        </MountayaStudioHost>
      </MantineProvider>
    </MountayaElementsProvider>
  </QueryClientProvider>
);

test("a studio given no elevation panel docks its own profile under the itinerary in view", async () => {
  // The map studio always shows the profile. A host that never heard of `elevationPanel` gets
  // the same studio, not one with an empty dock.
  const store = createUiStore();
  render(hostedStudio({ data: { store } }));
  await waitFor(() => expect(screen.getByTestId("canvas")).toBeTruthy());
  expect(screen.queryByTestId("studio-profile")).toBeNull();

  act(() => store.getState().setActiveItinerary(makeItineraryFixture()));

  await waitFor(() => expect(screen.getByTestId("studio-profile")).toBeTruthy());
});

test("a host's elevation panel takes the studio's place, and one that draws nothing leaves the dock empty", async () => {
  const store = createUiStore();
  const { rerender } = render(
    hostedStudio({ data: { store } }, { elevationPanel: () => <div data-testid="host-profile" /> }),
  );
  act(() => store.getState().setActiveItinerary(makeItineraryFixture()));
  await waitFor(() => expect(screen.getByTestId("host-profile")).toBeTruthy());
  expect(screen.queryByTestId("studio-profile")).toBeNull();

  rerender(hostedStudio({ data: { store } }, { elevationPanel: () => null }));
  await act(async () => {});

  expect(screen.queryByTestId("host-profile")).toBeNull();
  expect(screen.queryByTestId("studio-profile")).toBeNull();
});

test("a map client of its own carrying a publishable key alone is refused before a tile is drawn", () => {
  // Its tiles would ride the key alone and be counted as the organization's own clients' are,
  // while everything else the studio asks rides the studio's own session.
  expect(() =>
    render(
      hostedStudio(
        {},
        { mapClient: new Mountaya({ credential: { publishableKey: "pk_test_studio_map" } }) },
      ),
    ),
  ).toThrow(
    "MountayaStudio's mapClient runs on a session token minted for `studio-embedded`, and its client carries a publishable key given no session token.",
  );
  expect(screen.queryByTestId("canvas")).toBeNull();
});

test("a map client of its own riding the browser's own session draws", async () => {
  // A signed-in studio may draw its tiles under the session cookie: no key rides with it, and the
  // tiles are recorded as Mountaya's web application's.
  render(hostedStudio({}, { mapClient: new Mountaya({ credential: { cookie: true } }) }));

  await waitFor(() => expect(screen.getByTestId("canvas")).toBeTruthy());
});

test("beneath a host rendering the hosted embed, a map client carrying a publishable key alone draws", async () => {
  render(
    hostedStudio(
      { data: { capabilities: ["embedding", "share"], surface: "embedding" } },
      { mapClient: new Mountaya({ credential: { publishableKey: "pk_test_studio_map" } }) },
    ),
  );

  await waitFor(() => expect(screen.getByTestId("canvas")).toBeTruthy());
});

/** A session token for the studio, laid out as the API mints one. */
const studioToken = `sess_${Buffer.from(JSON.stringify({ surface: "studio-embedded" })).toString("base64url")}.sig`;

/**
 * pendingMapClient is a map client of the studio's own whose session's first token is on its way,
 * and the call that lands it.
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
      credential: { publishableKey: "pk_test_studio_map", sessionToken: session },
    }),
    land: (token: string) => land(token),
  };
};

test("a map client of its own whose first token is on its way builds no map until the token lands", async () => {
  // The host's own client holds its token, so the host lets the studio mount. The map client's
  // session is its own: built now, the map would ask for its style and tiles under the key alone,
  // counted toward the organization's limits or refused.
  mapSeam.tokensAtBuild.length = 0;
  const pending = pendingMapClient();
  render(hostedStudio({}, { mapClient: pending.client }));

  await act(async () => {});
  expect(screen.queryByTestId("canvas")).toBeNull();
  expect(mapSeam.tokensAtBuild).toEqual([]);

  await act(async () => {
    pending.land(studioToken);
  });

  await waitFor(() => expect(screen.getByTestId("canvas")).toBeTruthy());
  // Built under the session, so every request it makes carries the token.
  expect(mapSeam.tokensAtBuild).toEqual([studioToken]);
});

test("a map client of its own holding its token builds the map at once", async () => {
  mapSeam.tokensAtBuild.length = 0;
  render(
    hostedStudio(
      {},
      {
        mapClient: new Mountaya({
          credential: { publishableKey: "pk_test_studio_map", sessionToken: studioToken },
        }),
      },
    ),
  );

  await waitFor(() => expect(screen.getByTestId("canvas")).toBeTruthy());
  expect(mapSeam.tokensAtBuild).toEqual([studioToken]);
});

test("an Embedded Studio's map draws the tile credits", async () => {
  // A map client carrying a publishable key is an integrator's page, which answers for the
  // licences of the tiles it shows by drawing their credits: the studio does not offer to drop
  // them there.
  mapSeam.attributionAtBuild.length = 0;
  render(
    hostedStudio(
      {},
      {
        mapClient: new Mountaya({
          credential: { publishableKey: "pk_test_studio_map", sessionToken: studioToken },
        }),
      },
    ),
  );

  await waitFor(() => expect(screen.getByTestId("canvas")).toBeTruthy());
  expect(mapSeam.attributionAtBuild).toEqual([true]);
});

test("a map riding the browser's own session draws no credit line", async () => {
  // No key rides with it: the map is drawn on Mountaya's own application, which credits the
  // tiles it shows itself.
  mapSeam.attributionAtBuild.length = 0;
  render(hostedStudio({}, { mapClient: new Mountaya({ credential: { cookie: true } }) }));

  await waitFor(() => expect(screen.getByTestId("canvas")).toBeTruthy());
  expect(mapSeam.attributionAtBuild).toEqual([false]);
});

test("an open edit survives a new tool context, and ends when the studio unmounts", async () => {
  const store = createUiStore();
  const { rerender, unmount } = render(hostedStudio({ data: { store } }));
  await waitFor(() => expect(screen.getByTestId("canvas")).toBeTruthy());

  act(() => store.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-1" }));

  // A new cache is a new tool context whose every other member is the one it was: the host
  // builds its context over what a surface renders from, and the cache is one of those.
  cacheSeam.current = cacheSeam.emptyCache();
  rerender(hostedStudio({ data: { store } }));

  expect(store.getState().segmentEditSession?.segmentId).toBe("seg-1");

  // Leaving the studio is what discards the session.
  unmount();

  expect(store.getState().segmentEditSession).toBeNull();
});

test("a new tool context frames the open itinerary no second time", async () => {
  const store = createUiStore();
  const fits: ToolDispatchEvent[] = [];
  const onDispatch = (event: ToolDispatchEvent) => {
    if (event.name === "studio.map.fitBoundsToSegment") {
      fits.push(event);
    }
  };
  mapSeam.client = createMapClientStub();

  const { rerender } = render(hostedStudio({ behavior: { onDispatch }, data: { store } }));
  await waitFor(() => expect(screen.getByTestId("canvas")).toBeTruthy());

  act(() => store.getState().setActiveItinerary(makeItineraryFixture()));
  await waitFor(() => expect(fits).toHaveLength(1));

  cacheSeam.current = cacheSeam.emptyCache();
  rerender(hostedStudio({ behavior: { onDispatch }, data: { store } }));
  await act(async () => {});

  // The reader's camera is theirs once the itinerary is framed: a context that changes under
  // the studio is no reason to take them back out to the whole itinerary.
  expect(fits).toHaveLength(1);
});

test("an itinerary handed to a new map lands at once, and one switched to later flies", async () => {
  // A map that has just mounted is still being given its zoom window, and a window applied under
  // a flight ends the flight wherever it was: the first framing is the one that must not fly.
  const store = createUiStore();
  const fitBounds = vi.fn();
  mapSeam.client = createMapClientStub({ fitBounds });

  render(hostedStudio({ data: { store } }));
  await waitFor(() => expect(screen.getByTestId("canvas")).toBeTruthy());

  act(() => store.getState().setActiveItinerary(makeItineraryFixture()));
  await waitFor(() => expect(fitBounds).toHaveBeenCalledTimes(1));
  expect(fitBounds.mock.calls[0]?.[3]).toBe(false);

  act(() => store.getState().setActiveItinerary({ ...makeItineraryFixture(), id: "itinerary-2" }));
  await waitFor(() => expect(fitBounds).toHaveBeenCalledTimes(2));
  expect(fitBounds.mock.calls[1]?.[3]).toBeUndefined();
});

test("the studio states the element it marks as its root to the surfaces beneath it", async () => {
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

/** A url seam whose address bar holds one terrain, and whose every other member is inert. */
const urlHolding = (terrain: string): StudioUrlSeam => ({
  ...inertStudioUrlSeam,
  readOnce: () => ({ terrain }),
});

/** The terrains a mount restores, read off the dispatches the host observes. */
const restoredTerrains = (events: readonly ToolDispatchEvent[]): number =>
  events.filter((event) => event.name === "studio.terrain.set").length;

test("a url seam stated on the host alone is the one the studio restores from", async () => {
  const events: ToolDispatchEvent[] = [];
  const onDispatch = (event: ToolDispatchEvent) => events.push(event);

  render(hostedStudio({ behavior: { onDispatch, url: urlHolding("topo") } }));

  // The verbs already write the address bar through the host's seam. A studio that read only
  // its own prop would write what it never reads back, and a reload would open on the defaults.
  await waitFor(() => expect(restoredTerrains(events)).toBe(1));
});

test("the studio's own url seam is read ahead of the host's", async () => {
  const hostRead = vi.fn(() => ({ terrain: "topo" }));
  const ownRead = vi.fn(() => ({ terrain: "satellite" }));
  const events: ToolDispatchEvent[] = [];

  render(
    hostedStudio(
      {
        behavior: {
          onDispatch: (event) => events.push(event),
          url: { ...inertStudioUrlSeam, readOnce: hostRead },
        },
      },
      { url: { ...inertStudioUrlSeam, readOnce: ownRead } },
    ),
  );

  await waitFor(() => expect(restoredTerrains(events)).toBe(1));
  expect(ownRead).toHaveBeenCalled();
  expect(hostRead).not.toHaveBeenCalled();
});

test("with no url seam anywhere the studio restores nothing", async () => {
  const events: ToolDispatchEvent[] = [];

  render(hostedStudio({ behavior: { onDispatch: (event) => events.push(event) } }));
  await waitFor(() => expect(screen.getByTestId("canvas")).toBeTruthy());
  await act(async () => {});

  expect(restoredTerrains(events)).toBe(0);
});

test("a panel that threw leaves with its error, and the next panel opens under a boundary of its own", async () => {
  // React reports each error a boundary catches on the console, and this case plants one.
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  const fault = new Error("the layers panel threw");
  panelSeam.layersFault = fault;

  const store = createUiStore();
  render(hostedStudio({ data: { store } }));
  await waitFor(() => expect(screen.getByTestId("canvas")).toBeTruthy());

  act(() => store.getState().setOpenPanel("layers"));
  expect(screen.getByRole("button", { name: "Reload panel" })).toBeTruthy();

  // The boundary is keyed by the panel it shows. One boundary for every panel would hold the
  // layers panel's error over the preferences, whose reader would be shown a retry card for a
  // surface that never threw.
  act(() => store.getState().setOpenPanel("preferences"));
  expect(screen.queryByRole("button", { name: "Reload panel" })).toBeNull();

  expect(consoleError).toHaveBeenCalled();
  const unplanted = consoleError.mock.calls.filter(
    (call) => !call.some((argument: unknown) => argument === fault),
  );
  expect(unplanted).toEqual([]);
});

test("the points-of-interest control is offered to a viewer who holds the points of interest", async () => {
  // The reader's own space holds `map-pois` and not `map-overlays`, and the control is theirs.
  const { container } = mount({ viewer: viewerWith({ entitlements: ["map-pois"] }) });

  await waitFor(() => expect(screen.getByTestId("canvas")).toBeTruthy());
  expect(container.querySelector('[data-studio-control="pois"]')).not.toBeNull();
});

test("the points-of-interest control is withheld from a viewer who does not hold them", async () => {
  const { container } = mount({ viewer: viewerWith({ entitlements: ["map-overlays"] }) });

  await waitFor(() => expect(screen.getByTestId("canvas")).toBeTruthy());
  expect(container.querySelector('[data-studio-control="pois"]')).toBeNull();
});

test.each([
  ["an itinerary", { id: "itin-1", kind: "itinerary" } as const, "itinerary-share"],
  ["a collection", { id: "col-1", kind: "collection" } as const, "collection-share"],
])("a share target naming %s mounts that entity's sheet alone", async (_what, target, sheet) => {
  const store = createUiStore();
  render(hostedStudio({ data: { store } }));
  await waitFor(() => expect(screen.getByTestId("canvas")).toBeTruthy());

  act(() => store.getState().setShare(target));

  expect(await screen.findByTestId(sheet)).toBeTruthy();
  expect(
    ["itinerary-share", "collection-share"].filter((id) => screen.queryByTestId(id) !== null),
  ).toEqual([sheet]);
});

test("the collection dialogs load behind the flags that open them", () => {
  // A dialog opened rarely is a second request, as every sibling dialog of the editor is: one
  // static import puts it in the first request of every page that mounts the editor.
  const read = moduleAt(join(import.meta.dirname, "MountayaStudio.tsx"));
  const dialogs = [
    "../../collections/components/EditCollectionModal.js",
    "../../collections/components/ManageCollectionsModal.js",
    "../../collections/components/NewCollectionModal.js",
  ];

  expect(
    read.statements
      .map(({ specifier }) => specifier)
      .filter((specifier) => dialogs.includes(specifier)),
  ).toEqual([]);
  expect(dialogs.filter((dialog) => !read.dynamicSpecifiers.includes(dialog))).toEqual([]);
});

/** A short two-point route, enough for the Smart generator to plan a flight over. */
const flightRoute: RouteGeometry = {
  line: [
    [6.86, 45.83],
    [6.9, 45.87],
  ],
};

/** openVideoExport writes an open export of an itinerary, as `studio.video.open` leaves one. */
const openVideoExport = (store: UiStoreApi, itineraryId: string): void =>
  store.getState().setVideoExport({
    itineraryId,
    plan: cameraPlanGenerators.smart(flightRoute, { targetDurationMs: 20_000 }),
    route: flightRoute,
    segmentId: null,
    status: { kind: "idle" },
    step: "format",
  });

test("the video wizard mounts once an export opens, drawing through the studio map's client", async () => {
  const store = createUiStore();
  const mapClient = new Mountaya({ credential: { cookie: true } });
  render(hostedStudio({ data: { store } }, { mapClient }));
  await waitFor(() => expect(screen.getByTestId("canvas")).toBeTruthy());

  // Nothing is mounted, or fetched, while no export is open.
  expect(screen.queryByTestId("video-wizard")).toBeNull();
  expect(wizardSeam.renders).toEqual([]);

  act(() => openVideoExport(store, "itin-video"));

  expect(await screen.findByTestId("video-wizard")).toBeTruthy();
  const handed = wizardSeam.renders.at(-1);
  expect(handed?.itineraryId).toBe("itin-video");
  // The preview reads under the credential the editor's map reads under.
  expect(handed?.mapClient).toBe(mapClient);
  // A host that states no video bindings leaves each to its absence: the wizard derives its
  // preview's transform from that client, and its director reads the playbook alone.
  expect(handed?.transformRequest).toBeUndefined();
  expect(handed?.recoveryAddendum).toBeUndefined();
  expect(handed?.invalidateAiConfig).toBeUndefined();
});

test("the host's video bindings reach the wizard the studio mounts", async () => {
  const store = createUiStore();
  const invalidateAiConfig = (_organizationId: string) => {};
  const recoveryAddendum = () => "Ask an owner of the organization to publish it.";
  const transformRequest: TileRequestTransform = (url) => ({ url });
  render(
    hostedStudio({
      behavior: { invalidateAiConfig, video: { recoveryAddendum, transformRequest } },
      data: { store },
    }),
  );
  await waitFor(() => expect(screen.getByTestId("canvas")).toBeTruthy());

  act(() => openVideoExport(store, "itin-video"));
  await screen.findByTestId("video-wizard");

  const handed = wizardSeam.renders.at(-1);
  expect(handed?.transformRequest).toBe(transformRequest);
  expect(handed?.recoveryAddendum).toBe(recoveryAddendum);
  // The director shares the co-pilot's answer to a stale AI configuration, stated once.
  expect(handed?.invalidateAiConfig).toBe(invalidateAiConfig);
});

test("a flight's progress renders the wizard no second time, and closing the export unmounts it", async () => {
  const store = createUiStore();
  render(hostedStudio({ data: { store } }));
  await waitFor(() => expect(screen.getByTestId("canvas")).toBeTruthy());

  act(() => openVideoExport(store, "itin-video"));
  await screen.findByTestId("video-wizard");
  const rendersAtOpen = wizardSeam.renders.length;

  // A preview writes the export's status at every frame of its flight, each write a new slice.
  // The mount reads the itinerary id alone, so none of them renders the wizard, its preview map
  // among it, again.
  act(() => {
    for (let frame = 1; frame <= 30; frame += 1) {
      store.getState().setVideoExportStatus({ fraction: frame / 30, kind: "previewing" });
    }
  });
  expect(wizardSeam.renders.length).toBe(rendersAtOpen);

  act(() => store.getState().setVideoExport(null));
  await waitFor(() => expect(screen.queryByTestId("video-wizard")).toBeNull());
  expect(wizardSeam.renders.length).toBe(rendersAtOpen);
});

test("an export of another itinerary mounts a wizard of its own", async () => {
  const store = createUiStore();
  render(hostedStudio({ data: { store } }));
  await waitFor(() => expect(screen.getByTestId("canvas")).toBeTruthy());

  act(() => openVideoExport(store, "itin-first"));
  expect((await screen.findByTestId("video-wizard")).dataset.mountedFor).toBe("itin-first");

  // Keyed on the id: the second export's wizard holds none of the first one's map or recording.
  act(() => openVideoExport(store, "itin-second"));
  await waitFor(() =>
    expect(screen.getByTestId("video-wizard").dataset.mountedFor).toBe("itin-second"),
  );
});

test("the video wizard loads behind the export that opens it", () => {
  // The wizard brings a second map and the encoder: one static import puts both in the first
  // request of every page that mounts the editor.
  const read = moduleAt(join(import.meta.dirname, "MountayaStudio.tsx"));
  const wizard = "../../video/components/VideoExportWizard.js";

  expect(read.statements.map(({ specifier }) => specifier)).not.toContain(wizard);
  expect(read.dynamicSpecifiers).toContain(wizard);
});
