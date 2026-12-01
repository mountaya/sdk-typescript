// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import type { CategoryOverlays, Layers, Overlay } from "@mountaya/client";
import type { ItineraryWithDetails } from "@mountaya/elements/data";
import type { MapClient } from "@mountaya/elements/editor";
import { STREETVIEW_MIN_ZOOM } from "@mountaya/elements/layers";
import type { ContextMenu, ItineraryDraft, StudioUrlSeam } from "@mountaya/studio";
import { type Clock, manualClock } from "@mountaya/studio/seams";

import { studioTranslations } from "../../../test/studioLanguages.js";
import {
  type StudioOrganizations,
  StudioOrganizationsProvider,
} from "../../headless/providers/organizations.js";
import { StudioProvider } from "../../headless/providers/studio.js";
import { ContextMenuPopup } from "./ContextMenuPopup.js";

// The package's Vitest config leaves globals off, so cleanup is registered explicitly. Reset
// the overlay-readout inputs between tests so one test's active overlay does not leak into the
// next.
afterEach(() => {
  cleanup();
  overlay.current = { activeEnrichments: [], activeOverlay: null, overlayTimestamp: null };
  studio.current = { activeItinerary: null, segmentEditSession: null, waypointEditSession: null };
  streetViewCovered.current = true;
  capabilities.current = ["authenticated", "editor", "embedding"];
  withInsights.current = true;
  unitLength.current = null;
  unitTemperature.current = null;
  layers.current = emptyLayers;
  zoom.current = STREETVIEW_MIN_ZOOM + 1;
  zoomThresholds.length = 0;
  browsedUrl.current = null;
});

beforeEach(() => {
  // Re-arm the probe each test so call assertions start clean; it resolves the
  // pinned coverage flag.
  coverageProbe.mockReset();
  coverageProbe.mockImplementation(async () => streetViewCovered.current);
});

// The popup reads the bus from useStudio and the open menu + overlay-readout
// inputs from the UI store. A recording bus captures the tools it dispatches
// (close + street view); the UI store reports a fixed open slot plus the active
// overlay/enrichments and overlay timestamp the datetime row reads. The entitlement is
// pinned to true so the Google Maps + Street View actions are visible (the
// entitlement gate sits on the footer's action buttons).
const dispatch = vi.hoisted(() => vi.fn(async () => ({ ok: true })));
const contextMenu = vi.hoisted(() => ({ current: null as ContextMenu | null }));
const overlay = vi.hoisted(() => ({
  current: {
    activeEnrichments: [] as string[],
    activeOverlay: null as string | null,
    overlayTimestamp: null as string | null,
  },
}));
const studio = vi.hoisted(
  (): {
    current: {
      activeItinerary: {
        id: string;
        organization_id?: string | null;
        segments?: { geojson?: GeoJSON.Geometry | null }[];
        waypoints?: { icon: string | null }[];
      } | null;
      agentDriving?: boolean;
      segmentEditSession: { mode: string; segmentId: string } | null;
      waypointEditSession: { mode: string; waypointId: string } | null;
    };
  } => ({
    current: { activeItinerary: null, segmentEditSession: null, waypointEditSession: null },
  }),
);
/** The waypoints of an import draft the store shows, or null when no draft shows. */
const stagedWaypoints = vi.hoisted(() => ({ current: null as ItineraryDraft["waypoints"] | null }));
const withInsights = vi.hoisted(() => ({ current: true }));
// Street View coverage is probed on open; pin it covered so the action shows, and
// flip it off for the no-coverage case.
const streetViewCovered = vi.hoisted(() => ({ current: true }));
// The coverage probe is a hoisted spy so a test can assert it was NOT called when
// the Street View control is off or an embed right-click falls outside the corridor.
const coverageProbe = vi.hoisted(() => vi.fn());
// The surface capabilities the popup reads to decide whether the (editor-only)
// add-waypoint action shows. Defaults to the authenticated studio set; the embed case
// flips it to the "embedding"-only grant so the action is hidden.
const capabilities = vi.hoisted(() => ({ current: ["authenticated", "editor", "embedding"] }));
// The viewer's length preference the unit formatters read. Null reads as metric
// (the resolver's default); the band-unit test flips it to "imperial".
const unitLength = vi.hoisted(() => ({ current: null as string | null }));
// The viewer's temperature SCALE, held separately from the length because the two are
// independent preferences: formatTemperature reads this one, and deriving it from
// the length instead is what makes the stored scale unreadable.
const unitTemperature = vi.hoisted(() => ({ current: null as string | null }));
// The layers manifest the popup resolves the active overlay from (its content type,
// localized name, and band readout). The popup reads only `overlays`, so the fixture
// is narrowed to that slice. Default is an empty manifest; the band tests install a
// manifest carrying the active overlay.
const emptyLayers = vi.hoisted(() => ({ overlays: [] }) as Pick<Layers, "overlays">);
const layers = vi.hoisted(() => ({ current: { overlays: [] } as Pick<Layers, "overlays"> }));
// The map's zoom the menu opened at, read through the published threshold hook the pegman reads
// too. Close in by default, so a test states the zoomed-out menu rather than meeting it; each
// threshold the menu asks about is recorded, so a test can hold it to the pegman's.
const zoom = vi.hoisted(() => ({ current: 14 }));
const zoomThresholds = vi.hoisted((): number[] => []);
// The address bar the studio mirrors, which names the space the reader browses. Null for a host
// that mirrors none, which names no space at all.
const browsedUrl = vi.hoisted(() => ({ current: null as StudioUrlSeam | null }));

// Every seam the popup reads lives in the published headless entry (who the viewer is, what
// they may reach, in what units, and what the studio is showing), so one stand-in drives all
// four.
vi.mock("../../headless/hooks/useAgentDriving.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/hooks/useAgentDriving.js")>()),
  useAgentDriving: () => studio.current.agentDriving ?? false,
}));

// What the surface may reach comes off the capability seam rather than off a context object,
// so the holder drives the published hook: the same seam the bus gates on.
vi.mock("../../headless/providers/studio.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/providers/studio.js")>()),
  useCapability: (capability: string) => capabilities.current.includes(capability),
}));

// The studio's own dispatch, which is what every surface here reaches for: the published
// hook over the provider's bus, so the spy records `(name, input)` (the verb and its
// payload) rather than a context nothing asserts on.
vi.mock("../../headless/hooks/useStudioDispatch.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/hooks/useStudioDispatch.js")>()),
  useStudioDispatch: () => ({ dispatch, pending: false }),
}));

// Both of these come off the VIEWER seam, not this application's identity store, so the
// holders drive the published hooks: the popup reads what a consumer's viewer says, and this
// test says it where a consumer would.
//
// The units are resolved through the PUBLISHED resolver rather than by restating its defaults:
// the holder says only what the viewer set (undefined for "has not said"), and the same
// function the real hook calls turns that into units. A stub that hard-coded "metric" would go
// on passing if the default changed. The entitlement gate reads the seam the tool handlers
// gate on, so what this test says a viewer may reach is what the bus would accept, rather than
// an agreement re-derived from this application's own store, which would let the two disagree.
// Two calls, because the two hooks are two modules. One `vi.mock` per specifier: two on the
// same one would keep only the last.
vi.mock("../../headless/hooks/useStudioEntitlement.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/hooks/useStudioEntitlement.js")>()),
  useStudioEntitlement: (entitlement: string) =>
    entitlement === "context-menu-insights" && withInsights.current,
}));

vi.mock("../../headless/hooks/useStudioUnits.js", async (importOriginal) => {
  // Imported INSIDE the factory: `vi.mock` is hoisted above the import block, so a top-level
  // binding is not defined yet when this runs.
  const { resolveViewerUnits } = await import("@mountaya/studio");

  return {
    ...(await importOriginal<typeof import("../../headless/hooks/useStudioUnits.js")>()),
    useStudioUnits: () =>
      resolveViewerUnits({
        language: "en",
        length: unitLength.current === "imperial" ? "imperial" : undefined,
        temperature: unitTemperature.current === "fahrenheit" ? "fahrenheit" : undefined,
      }),
  };
});

vi.mock("../../headless/hooks/useUiStore.js", async (importOriginal) => {
  const { createUiStore } = await import("@mountaya/studio");
  // The store HANDLE the popup takes its call-time reads through. A real store, seeded per
  // read from the same holders the selector stubs answer from, so the live read and the
  // rendered slice cannot disagree.
  const liveStore = createUiStore();
  const { importSession, openContent } = liveStore.getState();

  return {
    ...(await importOriginal<typeof import("../../headless/hooks/useUiStore.js")>()),
    useUiStore: (selector: (state: PopupState) => unknown) => selector(popupState()),
    useUiStoreApi: () => {
      liveStore.setState({
        activeItinerary: studio.current.activeItinerary as ItineraryWithDetails | null,
        contextMenu: contextMenu.current,
        importSession,
        openContent,
      });
      // An import draft shows while its surface is open.
      if (stagedWaypoints.current !== null) {
        liveStore.getState().openImport("gpx");
        liveStore.getState().setOpenContent("import");
        liveStore.getState().setImportDraft({
          activityId: null,
          segments: [],
          waypoints: stagedWaypoints.current,
        });
      }

      return liveStore;
    },
  };
});

// Stubbed beside the plain hook rather than through it: memoising is pointless here, nothing
// subscribes, so both answer from the same pinned state.
vi.mock("../../headless/hooks/useUiStoreShallow.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/hooks/useUiStoreShallow.js")>()),
  useUiStoreShallow: (selector: (state: PopupState) => unknown) => selector(popupState()),
}));

vi.mock("@mountaya/elements-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@mountaya/elements-react")>()),
  // The coverage probe answers whether Google holds a panorama at the right-clicked point. The
  // check and the Maps JS API bootstrap share a module in `@mountaya/elements-react`, so the
  // process-global `setOptions` has one guard. The popup reaches it through the published entry
  // like any other consumer, so that entry is where the override belongs.
  checkStreetViewCoverage: (lngLat: readonly [number, number], apiKey: string) =>
    coverageProbe(lngLat, apiKey),
  // The manifest is read off the MAP rather than through a query of its own, so the override
  // names the package that owns the facade: on the data package it would name nothing and the
  // surface would render against a null catalogue.
  useMountayaLayersManifest: () => ({ error: null, manifest: layers.current }),
  // The camera is the map's, which the published hook reads through the elements' provider: the
  // holder says how far in the map stands.
  useZoomAtLeast: (threshold: number) => {
    zoomThresholds.push(threshold);

    return zoom.current >= threshold;
  },
}));

vi.mock("../../headless/hooks/useStudioUrl.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("../../headless/hooks/useStudioUrl.js")>();

  return {
    ...original,
    useStudioUrl: () => {
      // The host's own seam is read on every render, as the hook it stands in for reads it.
      const hosted = original.useStudioUrl();

      return browsedUrl.current ?? hosted;
    },
  };
});

/** browsing mirrors an address bar that names the space the reader browses. */
const browsing = (organizationId: string | undefined): StudioUrlSeam => {
  const slice = organizationId === undefined ? {} : { organization_id: organizationId };

  return {
    read: () => slice,
    readOnce: () => slice,
    subscribe: () => () => {},
    write: () => {},
  };
};

/**
 * popupState assembles the pinned slice both selector stubs answer from, so the two cannot drift.
 */
const popupState = (): PopupState => ({
  ...overlay.current,
  ...studio.current,
  // Every itinerary the store holds names its author, which the itinerary's edit gate reads.
  activeItinerary:
    studio.current.activeItinerary === null
      ? null
      : { created_by: { id: "user-1" }, ...studio.current.activeItinerary },
  contextMenu: contextMenu.current,
});

/** PopupState is the slice of the studio store this popup reads, pinned by the refs above. */
interface PopupState {
  activeEnrichments: string[];
  activeItinerary: {
    created_by: { id: string };
    id: string;
    organization_id?: string | null;
  } | null;
  activeOverlay: string | null;
  contextMenu: ContextMenu | null;
  overlayTimestamp: string | null;
  segmentEditSession: { mode: string; segmentId: string } | null;
  waypointEditSession: { mode: string; waypointId: string } | null;
}

// The popup reads the layers manifest for the active overlay's content type, its band readout
// and its localized name, so the installed manifest is what a test seeds. The name itself is
// resolved by the published `localizedName`, running for real: it is a pure fallback chain over
// the locales the fixture carries, so standing in for it would only restate it.

/**
 * captured holds the camera-move subscriber {@link fakeClient} records through its
 * onViewportChange, so a test can fire a camera move (the auto-close trigger) without a real map.
 */
const captured: { onMove: (() => void) | null } = { onMove: null };
const fakeClient = (): MapClient =>
  ({
    onViewportChange: (cb: () => void) => {
      captured.onMove = cb;

      return () => {};
    },
  }) as unknown as MapClient;

/** The Maps key every mount states, so the coverage probe has a key to ask with. */
const MAPS_KEY = "maps-key";

const renderPopup = (
  props: {
    embedded?: boolean;
    googleMapsApiKey?: string;
    organizations?: StudioOrganizations;
    withStreetviewControl?: boolean;
  } = {},
) => {
  const popup = (
    <MantineProvider>
      <ContextMenuPopup
        client={fakeClient()}
        embedded={props.embedded}
        googleMapsApiKey={"googleMapsApiKey" in props ? props.googleMapsApiKey : MAPS_KEY}
        withStreetviewControl={props.withStreetviewControl ?? true}
      />
    </MantineProvider>
  );

  return render(
    props.organizations === undefined ? (
      popup
    ) : (
      <StudioOrganizationsProvider organizations={props.organizations}>
        {popup}
      </StudioOrganizationsProvider>
    ),
  );
};

const namedMenu: ContextMenu = {
  lngLat: [6.88, 45.85],
  overlayFeatures: [],
  point: [320, 240],
  pois: [{ category: "restaurant", id: null, name: "Refuge du Goûter" }],
};

// buildLayers wraps a single overlay (its slug, English name, and content type) in
// the category structure findOverlayBySlug walks, so the popup resolves the active
// overlay from the installed manifest. The content type decides the vector gate:
// "application/x-protobuf" shows the band block, a raster type keeps the plain line.
const buildLayers = (slug: string, name: string, contentType: Overlay["content_type"]): Layers => {
  const overlayEntry: Overlay = {
    capabilities: { client: { timestamp: false }, server: { timestamp: false } },
    content_type: contentType,
    id: `overlay-${slug}`,
    locales: { de: null, en: { name }, es: null, fr: null, it: null, ja: null, zh: null },
    slug,
    sources: [],
  };
  const category: CategoryOverlays = {
    children: [overlayEntry],
    id: "category-weather",
    locales: {
      de: null,
      en: { name: "Weather" },
      es: null,
      fr: null,
      it: null,
      ja: null,
      zh: null,
    },
    slug: "weather",
  };

  return { overlays: [category] } as unknown as Layers;
};

test("renders nothing when the context-menu slot is closed", () => {
  contextMenu.current = null;

  renderPopup();

  expect(screen.queryByText("Open in Google Maps")).toBeNull();
});

test("always shows the coordinate and a Google Maps + Street View action", async () => {
  contextMenu.current = { lngLat: [6.88, 45.85], overlayFeatures: [], point: [10, 20], pois: [] };

  renderPopup();

  // Latitude first, each with its hemisphere: the deterministic floor shown even with no POI.
  expect(screen.getByText("45.8500°N 6.8800°E")).toBeTruthy();
  expect(screen.getByText("Open in Google Maps")).toBeTruthy();
  // The Street View button mounts once the on-open coverage probe resolves.
  expect(await screen.findByRole("button", { name: "Open in Street View" })).toBeTruthy();
});

test("reads a point south of the equator and west of Greenwich with both hemispheres", () => {
  contextMenu.current = { lngLat: [-70.25, -33.5], overlayFeatures: [], point: [10, 20], pois: [] };

  renderPopup();

  expect(screen.getByText("33.5000°S 70.2500°W")).toBeTruthy();
});

test("copies the coordinate as a bare lat, lng pair a map or a GPS reads back", async () => {
  // The readout is for a person; the copied value is pasted into another tool, where a
  // hemisphere letter cannot be read back, so it stays signed decimals with an ASCII mark.
  const writeText = vi.fn(async (_text: string) => undefined);
  const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  try {
    contextMenu.current = { lngLat: [6.88, 45.85], overlayFeatures: [], point: [10, 20], pois: [] };
    renderPopup();

    fireEvent.click(screen.getByRole("button", { name: "Copy coordinates" }));

    await waitFor(() => expect(writeText).toHaveBeenCalledWith("45.85000, 6.88000"));
  } finally {
    if (clipboard === undefined) {
      Reflect.deleteProperty(navigator, "clipboard");
    } else {
      Object.defineProperty(navigator, "clipboard", clipboard);
    }
  }
});

test("shows the POI name and category when one was resolved under the cursor", () => {
  contextMenu.current = namedMenu;

  renderPopup();

  // The branded header names the place; the category reads humanized; the coordinate
  // floor still shows in the body.
  expect(screen.getByText("Refuge du Goûter")).toBeTruthy();
  expect(screen.getByText("Restaurant")).toBeTruthy();
  expect(screen.getByText("45.8500°N 6.8800°E")).toBeTruthy();
});

test.each([
  ["en", "Water source"],
  ["fr", "Point d'eau"],
] as const)(
  "a point of interest's category reads in the reader's language, in %s",
  (language, word) => {
    contextMenu.current = {
      lngLat: [6.88, 45.85],
      overlayFeatures: [],
      point: [320, 240],
      pois: [{ category: "drinking_water", id: null, name: null }],
    };

    render(
      <StudioProvider i18n={{ language, studioTranslations }}>
        <MantineProvider>
          <ContextMenuPopup
            client={fakeClient()}
            googleMapsApiKey={MAPS_KEY}
            withStreetviewControl
          />
        </MantineProvider>
      </StudioProvider>,
    );

    // The tile's category is the vocabulary the studio's copy words, member by member. The tile's
    // own spelling, which is English, is not shown beside it.
    expect(screen.getByText(word)).toBeTruthy();
    expect(screen.queryByText("Drinking water")).toBeNull();
  },
);

test("a category outside the vocabulary the copy words reads as the tile spells it", () => {
  contextMenu.current = {
    lngLat: [6.88, 45.85],
    overlayFeatures: [],
    point: [320, 240],
    pois: [{ category: "ice_rink", id: null, name: null }],
  };

  renderPopup();

  // No word of the copy names it, so the tag itself is titled: underscores become spaces.
  expect(screen.getByText("Ice rink")).toBeTruthy();
});

test("a named POI links Google Maps to a search at the coordinate", () => {
  contextMenu.current = namedMenu;

  renderPopup();

  const link = screen.getByText("Open in Google Maps").closest("a");
  expect(link?.getAttribute("href")).toBe(
    "https://www.google.com/maps/search/Refuge%20du%20Go%C3%BBter/@45.85,6.88,17z",
  );
  // The new tab is opened safely.
  expect(link?.getAttribute("target")).toBe("_blank");
  expect(link?.getAttribute("rel")).toBe("noreferrer");
});

test("an unnamed point links Google Maps to the coordinate directly", () => {
  contextMenu.current = { lngLat: [6.88, 45.85], overlayFeatures: [], point: [10, 20], pois: [] };

  renderPopup();

  const link = screen.getByText("Open in Google Maps").closest("a");
  expect(link?.getAttribute("href")).toBe("https://www.google.com/maps/@45.85,6.88,17z");
});

test("Open in Street View dispatches the street-view tool and closes the menu", async () => {
  contextMenu.current = namedMenu;
  dispatch.mockClear();

  renderPopup();
  fireEvent.click(await screen.findByRole("button", { name: "Open in Street View" }));

  // The action reuses the pegman's open path through the bus, then closes itself.
  await waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith("studio.streetview.open", {
      lat: 45.85,
      lng: 6.88,
    }),
  );
  expect(dispatch).toHaveBeenCalledWith("studio.contextmenu.close", {});
});

test("hides the Street View action when the spot has no coverage", async () => {
  contextMenu.current = namedMenu;
  streetViewCovered.current = false;

  renderPopup();

  // Google Maps still shows for an entitled viewer, so awaiting it confirms the footer
  // settled; with no imagery the Street View button never appears.
  expect(await screen.findByText("Open in Google Maps")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Open in Street View" })).toBeNull();
});

// A route segment whose line passes through the fixed right-click coordinate, so an
// embed right-click on it lands inside the corridor.
const segmentsThroughClick: { geojson: GeoJSON.GeometryCollection }[] = [
  {
    geojson: {
      geometries: [
        {
          coordinates: [
            [6.87, 45.84],
            [6.88, 45.85],
          ],
          type: "LineString",
        },
      ],
      type: "GeometryCollection",
    },
  },
];

// A route ~111 km north of the fixed right-click, so a right-click there falls far
// outside the corridor.
const segmentsFarFromClick: { geojson: GeoJSON.GeometryCollection }[] = [
  {
    geojson: {
      geometries: [
        {
          coordinates: [
            [6.86, 46.83],
            [6.88, 46.85],
          ],
          type: "LineString",
        },
      ],
      type: "GeometryCollection",
    },
  },
];

test("hides the Street View action and skips the coverage probe when the control is off", async () => {
  contextMenu.current = namedMenu;

  renderPopup({ withStreetviewControl: false });

  // Google Maps still settles the footer (an in-app entitled viewer), so awaiting it
  // confirms the effect ran; with the control off the probe never fires and the
  // Street View button never appears.
  expect(await screen.findByText("Open in Google Maps")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Open in Street View" })).toBeNull();
  expect(coverageProbe).not.toHaveBeenCalled();
});

test("with no Maps key the Street View action stays withdrawn and nothing is probed", async () => {
  contextMenu.current = namedMenu;

  renderPopup({ googleMapsApiKey: undefined });

  expect(await screen.findByText("Open in Google Maps")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Open in Street View" })).toBeNull();
  expect(coverageProbe).not.toHaveBeenCalled();
});

test("the coverage probe is asked at the menu's point, longitude first, with the Maps key", async () => {
  contextMenu.current = namedMenu;

  renderPopup();

  expect(await screen.findByRole("button", { name: "Open in Street View" })).toBeTruthy();
  expect(coverageProbe).toHaveBeenCalledWith([6.88, 45.85], MAPS_KEY);
});

test("an embed right-click outside the route corridor hides Street View without probing", async () => {
  capabilities.current = ["embedding"];
  studio.current = {
    activeItinerary: { id: "itin-1", segments: segmentsFarFromClick },
    segmentEditSession: null,
    waypointEditSession: null,
  };
  contextMenu.current = namedMenu;

  renderPopup({ embedded: true });

  // The right-click is far from the route, so the corridor gate rejects it: no
  // billable probe and no Street View button.
  await waitFor(() => expect(screen.getByText("45.8500°N 6.8800°E")).toBeTruthy());
  expect(coverageProbe).not.toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: "Open in Street View" })).toBeNull();
});

test("an embed right-click inside the corridor offers Street View but never Google Maps", async () => {
  capabilities.current = ["embedding"];
  studio.current = {
    activeItinerary: { id: "itin-1", segments: segmentsThroughClick },
    segmentEditSession: null,
    waypointEditSession: null,
  };
  contextMenu.current = namedMenu;

  renderPopup({ embedded: true });

  // In-corridor: the probe runs and the Street View button shows. Google Maps is an
  // in-app affordance the embed never offers.
  expect(await screen.findByRole("button", { name: "Open in Street View" })).toBeTruthy();
  expect(coverageProbe).toHaveBeenCalled();
  expect(screen.queryByText("Open in Google Maps")).toBeNull();
});

test("an editor is offered the reachability action", async () => {
  contextMenu.current = namedMenu;

  renderPopup();

  expect(await screen.findByRole("button", { name: "Reachability from here" })).toBeTruthy();
});

test("the reachability action needs no entitlement, only a scope that takes a zone", async () => {
  // An organization whose agreement covers no insights creates zones like any other, so the
  // entry point is offered with the insights entitlement off. What that entitlement still gates
  // is the external place link beside it.
  withInsights.current = false;
  contextMenu.current = namedMenu;

  renderPopup();

  expect(await screen.findByRole("button", { name: "Reachability from here" })).toBeTruthy();
  expect(screen.queryByText("Open in Google Maps")).toBeNull();
});

test("a reader whose every scope refuses a zone is not offered the reachability action", async () => {
  // The personal space holds no zone, and a reader with no organization that takes one has
  // nowhere to keep the zone the action would build.
  contextMenu.current = namedMenu;

  renderPopup({
    organizations: {
      isPersonalScope: (organizationId) => organizationId == null,
      readable: { isPending: false, options: [] },
      writable: { defaultOrganizationId: null, options: [], writableOrgIds: new Set<string>() },
      writeRefusal: (resource, organizationId) =>
        resource === "zone" && organizationId == null ? "personal" : null,
    },
  });

  await waitFor(() => expect(screen.getByText("45.8500°N 6.8800°E")).toBeTruthy());
  expect(screen.queryByRole("button", { name: "Reachability from here" })).toBeNull();
});

test("a reader with an organization that takes a zone is offered the reachability action", async () => {
  contextMenu.current = namedMenu;

  renderPopup({
    organizations: {
      isPersonalScope: (organizationId) => organizationId == null,
      readable: { isPending: false, options: [] },
      writable: {
        defaultOrganizationId: "org-1",
        options: [{ id: "org-1", label: "Trail Team", role: "owner" }],
        writableOrgIds: new Set(["org-1"]),
      },
      writeRefusal: (resource, organizationId) =>
        resource === "zone" && organizationId == null ? "personal" : null,
    },
  });

  expect(await screen.findByRole("button", { name: "Reachability from here" })).toBeTruthy();
});

test("a surface that cannot edit is never offered the reachability action", async () => {
  capabilities.current = ["embedding"];
  contextMenu.current = namedMenu;

  renderPopup({ embedded: true });

  // The readout above it is untouched: the popup still measures the point for everyone.
  await waitFor(() => expect(screen.getByText("45.8500°N 6.8800°E")).toBeTruthy());
  expect(screen.queryByRole("button", { name: "Reachability from here" })).toBeNull();
});

test("a camera move closes the menu through the bus", async () => {
  contextMenu.current = namedMenu;
  dispatch.mockClear();

  renderPopup();
  captured.onMove?.();

  await waitFor(() => expect(dispatch).toHaveBeenCalledWith("studio.contextmenu.close", {}));
});

test("Escape closes the menu through the bus", async () => {
  contextMenu.current = namedMenu;
  dispatch.mockClear();

  renderPopup();
  fireEvent.keyDown(window, { key: "Escape" });

  await waitFor(() => expect(dispatch).toHaveBeenCalledWith("studio.contextmenu.close", {}));
});

test("an outside click closes the menu but a click inside it does not", async () => {
  contextMenu.current = namedMenu;
  dispatch.mockClear();

  renderPopup();

  // A click inside the popup (its copy/action surface) leaves the menu open.
  fireEvent.pointerDown(screen.getByText("Refuge du Goûter"));
  expect(dispatch).not.toHaveBeenCalledWith("studio.contextmenu.close", {});

  // A click outside it dismisses the menu.
  fireEvent.pointerDown(document.body);
  await waitFor(() => expect(dispatch).toHaveBeenCalledWith("studio.contextmenu.close", {}));
});

// The same locale + format the popup uses, so the expected label is computed in
// the test's own timezone rather than hardcoded to one zone.
const expectedInstantLabel = (iso: string): string =>
  new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));

test("the overlay-time row is absent when neither an overlay nor hillshade is active", () => {
  contextMenu.current = namedMenu;

  renderPopup();

  // No time-aware context, so the readout's datetime line never renders.
  expect(screen.queryByText(/^As of/)).toBeNull();
});

test("the standalone overlay-time row shows for a vector overlay with no band under the cursor", () => {
  contextMenu.current = namedMenu;
  overlay.current = {
    activeEnrichments: [],
    activeOverlay: "temperature-actual",
    overlayTimestamp: "2024-06-01T12:00:00.000Z",
  };
  // A vector overlay is active, but nothing under the cursor carries a band, so the
  // band block cannot render and the standalone datetime line stands in.
  layers.current = buildLayers("temperature-actual", "Temperature", "application/x-protobuf");

  renderPopup();

  // The vector overlay turns the datetime line on; the instant is the stored
  // timestamp, formatted in the user's locale and local timezone, shown after the
  // "As of" label on one line.
  expect(
    screen.getByText(`As of ${expectedInstantLabel("2024-06-01T12:00:00.000Z")}`),
  ).toBeTruthy();
});

test("the standalone overlay-time row is absent for a raster overlay", () => {
  contextMenu.current = namedMenu;
  overlay.current = {
    activeEnrichments: [],
    activeOverlay: "precipitation",
    overlayTimestamp: "2024-06-01T12:00:00.000Z",
  };
  // A raster overlay carries no reading in the popup for a datetime to sit beside,
  // so the dangling standalone line is suppressed.
  layers.current = buildLayers("precipitation", "Precipitation", "image/webp");

  renderPopup();

  expect(screen.queryByText(/^As of/)).toBeNull();
});

test("the standalone overlay-time row is absent when only hillshade shading is active", () => {
  contextMenu.current = namedMenu;
  overlay.current = {
    activeEnrichments: ["hillshade"],
    activeOverlay: null,
    overlayTimestamp: null,
  };

  renderPopup();

  // Hillshade shading carries no selected overlay and no reading in the popup, so
  // the standalone datetime line never renders (only a vector overlay's own band
  // block, or its fallback standalone line, shows a time).
  expect(screen.queryByText(/^As of/)).toBeNull();
});

test("a vector overlay's band metadata never renders as raw stat rows", () => {
  // The meteoblue vector feature carries its band bounds plus metadata (unit,
  // isLowestContour) under the cursor. Only the DEM surface keys reach the Stat
  // strip, so none of that leaks in as a bare "MinValue / Unit / IsLowestContour"
  // tile: the humanized band sentence carries the reading instead.
  contextMenu.current = {
    lngLat: [6.88, 45.85],
    overlayFeatures: [{ isLowestContour: false, maxValue: 4, minValue: 0, unit: "celsius" }],
    point: [320, 240],
    pois: [],
  };
  overlay.current = {
    activeEnrichments: [],
    activeOverlay: "temperature-actual",
    overlayTimestamp: "2024-06-01T12:00:00.000Z",
  };
  layers.current = buildLayers("temperature-actual", "Temperature", "application/x-protobuf");

  renderPopup();

  // The reading is surfaced through the humanized band value row...
  expect(screen.getByText(hasNormalizedText("Between 0°C and 4°C"))).toBeTruthy();
  // ...while the raw bounds and metadata never appear as Stat tiles.
  expect(screen.queryByText("MinValue")).toBeNull();
  expect(screen.queryByText("MaxValue")).toBeNull();
  expect(screen.queryByText("Unit")).toBeNull();
  expect(screen.queryByText("IsLowestContour")).toBeNull();
});

test("the characteristics strip orders surface readouts altitude, slope, aspect like the profile", () => {
  contextMenu.current = {
    lngLat: [6.88, 45.85],
    // The DEM sample arrives keyed aspect/elevation/slope; the strip must reorder it.
    overlayFeatures: [{ aspect: 135, elevation: 2400, slope: 28 }],
    point: [320, 240],
    pois: [],
  };

  renderPopup();

  // elevation/slope/aspect reuse the profile's labels and read in the profile's order
  // (Altitude → Slope → Aspect), regardless of the feature's own key order.
  const labels = screen.getAllByText(/^(?:Altitude|Slope|Aspect)$/);
  expect(labels.map((label) => label.textContent)).toEqual(["Altitude", "Slope", "Aspect"]);
});

test("the aspect readout reads the elevation profile's full-word direction", () => {
  contextMenu.current = {
    lngLat: [6.88, 45.85],
    overlayFeatures: [{ aspect: 135 }],
    point: [320, 240],
    pois: [],
  };

  renderPopup();

  // 135° buckets to SE → the profile's localized full name, not the "SE" abbreviation.
  expect(screen.getByText("South-East")).toBeTruthy();
  expect(screen.queryByText("SE")).toBeNull();
});

test("overlay-feature rows are absent when the slot carries no overlay features", () => {
  contextMenu.current = namedMenu;
  overlay.current = { activeEnrichments: [], activeOverlay: "weather", overlayTimestamp: null };

  renderPopup();

  // An active overlay with nothing under the cursor renders no feature rows.
  expect(screen.queryByText("Wind speed")).toBeNull();
});

test("the zone section is absent when the right-click did not land inside a zone", () => {
  contextMenu.current = namedMenu;

  renderPopup();

  // No zone resolved under the cursor, so the zone label header never renders and the
  // POI and coordinate readout stands as it is.
  expect(screen.queryByText("Zone")).toBeNull();
});

test("a zone under the cursor renders its label, level, name, description, and active window", () => {
  // A fully-bounded danger zone; start_at/end_at are EPOCH SECONDS on the tile.
  contextMenu.current = {
    lngLat: [6.88, 45.85],
    overlayFeatures: [],
    point: [320, 240],
    pois: [],
    zone: {
      description: "Avalanche danger",
      endAt: 1_700_003_600,
      id: "zone-1",
      level: "danger",
      name: "Couloir Nord",
      organizationId: "org-1",
      startAt: 1_700_000_000,
    },
  };

  renderPopup();

  // The zone section shows the section label, the localized level badge, the zone's
  // name and description, and the active window formatted from the epoch-second bounds.
  expect(screen.getByText("Zone")).toBeTruthy();
  expect(screen.getByText("Danger")).toBeTruthy();
  expect(screen.getByText("Couloir Nord")).toBeTruthy();
  expect(screen.getByText("Avalanche danger")).toBeTruthy();
  const windowLabel = `Active ${expectedInstantLabel(
    new Date(1_700_000_000 * 1000).toISOString(),
  )} to ${expectedInstantLabel(new Date(1_700_003_600 * 1000).toISOString())}`;
  expect(screen.getByText(windowLabel)).toBeTruthy();
});

test("an unbounded zone renders its details without an active-window row", () => {
  contextMenu.current = {
    lngLat: [6.88, 45.85],
    overlayFeatures: [],
    point: [320, 240],
    pois: [],
    zone: {
      description: "",
      endAt: null,
      id: "zone-2",
      level: "info",
      name: "Quiet area",
      organizationId: null,
      startAt: null,
    },
  };

  renderPopup();

  // A personal zone with no description and no window shows its label and name,
  // and neither a description line nor the active window row (the "Active …" copy
  // never renders).
  expect(screen.getByText("Zone")).toBeTruthy();
  expect(screen.getByText("Info")).toBeTruthy();
  expect(screen.getByText("Quiet area")).toBeTruthy();
  expect(screen.queryByText(/^Active /)).toBeNull();
});

test("the create-waypoint action is absent when no itinerary is open", () => {
  contextMenu.current = namedMenu;

  renderPopup();

  // No active itinerary, so the one-tap waypoint actions never render.
  expect(screen.queryByText("Create waypoint here")).toBeNull();
  expect(screen.queryByText("Add POI to waypoints")).toBeNull();
});

test("the create-waypoint action is hidden while a waypoint edit session is in progress", () => {
  contextMenu.current = namedMenu;
  studio.current = {
    activeItinerary: { id: "itin-1" },
    segmentEditSession: null,
    waypointEditSession: { mode: "point", waypointId: "wp-x" },
  };

  renderPopup();

  // One authoring session at a time: the in-flight waypoint edit hides the action.
  expect(screen.queryByText("Add POI to waypoints")).toBeNull();
  expect(screen.queryByText("Create waypoint here")).toBeNull();
});

test("the create-waypoint action is hidden while a directions segment edit holds the canvas", () => {
  contextMenu.current = namedMenu;
  studio.current = {
    activeItinerary: { id: "itin-1" },
    segmentEditSession: { mode: "directions", segmentId: "seg-x" },
    waypointEditSession: null,
  };

  renderPopup();

  // A directions/linestring segment edit locks the waypoint action, mirroring the
  // sidenav add-button's cross-family lock.
  expect(screen.queryByText("Add POI to waypoints")).toBeNull();
  expect(screen.queryByText("Create waypoint here")).toBeNull();
});

test("the create-waypoint action is withheld while the co-pilot drives, but the readouts stay", () => {
  contextMenu.current = namedMenu;
  studio.current = {
    activeItinerary: { id: "itin-1" },
    agentDriving: true,
    segmentEditSession: null,
    waypointEditSession: null,
  };

  renderPopup();

  // While the run drives, the popup still reads out the POI and the coordinate (the view verbs,
  // close and Street View, stay live), but the mutating add-waypoint action is withheld so a
  // click cannot mutate the itinerary mid-run.
  expect(screen.getByText("Refuge du Goûter")).toBeTruthy();
  expect(screen.queryByText("Add POI to waypoints")).toBeNull();
  expect(screen.queryByText("Create waypoint here")).toBeNull();
});

test("Create waypoint here commits a point waypoint at the click when an itinerary is open", async () => {
  contextMenu.current = { lngLat: [6.88, 45.85], overlayFeatures: [], point: [320, 240], pois: [] };
  studio.current = {
    activeItinerary: { id: "itin-1" },
    segmentEditSession: null,
    waypointEditSession: null,
  };
  dispatch.mockClear();

  renderPopup();
  fireEvent.click(screen.getByRole("button", { name: "Create waypoint here" }));

  // The one-shot create tool persists a point waypoint at the click, with no
  // editBegin/editCommit session round-trip.
  await waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith(
      "studio.itinerary.waypoint.create",
      expect.objectContaining({
        color: "#3b82f6",
        icon: "map-pin",
        itineraryId: "itin-1",
        lngLat: [6.88, 45.85],
        mode: "point",
        name: "",
      }),
    ),
  );
});

/**
 * rosterWriting is a roster the host states, in which the reader holds a write role (an owner,
 * an admin or a contributor) in the organizations `writableOrgIds` names.
 */
const rosterWriting = (writableOrgIds: readonly string[]): StudioOrganizations => ({
  isPersonalScope: (organizationId) => organizationId == null,
  readable: { isPending: false, options: [] },
  writable: { defaultOrganizationId: null, options: [], writableOrgIds: new Set(writableOrgIds) },
});

test("a member whose role reads only is offered no waypoint to create, and keeps the readouts", () => {
  contextMenu.current = {
    lngLat: [6.88, 45.85],
    overlayFeatures: [],
    point: [320, 240],
    pois: [{ category: "drinking_water", id: null, name: "Fontaine" }],
  };
  studio.current = {
    activeItinerary: { id: "itin-1", organization_id: "org-1" },
    segmentEditSession: null,
    waypointEditSession: null,
  };

  renderPopup({ organizations: rosterWriting([]) });

  expect(screen.queryByText("Create waypoint here")).toBeNull();
  expect(screen.queryByText("Add POI to waypoints")).toBeNull();
  expect(screen.getByText("45.8500°N 6.8800°E")).toBeTruthy();
});

test("a member who holds a write role in the owning organization is offered the waypoint", () => {
  contextMenu.current = { lngLat: [6.88, 45.85], overlayFeatures: [], point: [320, 240], pois: [] };
  studio.current = {
    activeItinerary: { id: "itin-1", organization_id: "org-1" },
    segmentEditSession: null,
    waypointEditSession: null,
  };

  renderPopup({ organizations: rosterWriting(["org-1"]) });

  expect(screen.getByRole("button", { name: "Create waypoint here" })).toBeTruthy();
});

test("Add POI to waypoints commits a poi waypoint seeded from the POI category", async () => {
  contextMenu.current = {
    lngLat: [6.88, 45.85],
    overlayFeatures: [],
    point: [320, 240],
    pois: [{ category: "drinking_water", id: null, name: "Fontaine" }],
  };
  studio.current = {
    activeItinerary: { id: "itin-1" },
    segmentEditSession: null,
    waypointEditSession: null,
  };
  dispatch.mockClear();

  renderPopup();
  fireEvent.click(screen.getByRole("button", { name: "Add POI to waypoints" }));

  // drinking_water maps to WATER_SOURCE → droplet @ #2196f3; the POI name seeds the
  // waypoint; the one-shot create tool persists it as a poi-mode waypoint.
  await waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith(
      "studio.itinerary.waypoint.create",
      expect.objectContaining({
        color: "#2196f3",
        icon: "droplet",
        itineraryId: "itin-1",
        lngLat: [6.88, 45.85],
        mode: "poi",
        name: "Fontaine",
      }),
    ),
  );
});

test("Add POI to waypoints names a POI that has none after its icon, numbered past the saved ones", async () => {
  // A point of interest is always created with a name, so a POI the map knows no name
  // for takes the default the studio gives every unnamed waypoint.
  contextMenu.current = {
    lngLat: [6.88, 45.85],
    overlayFeatures: [],
    point: [320, 240],
    pois: [{ category: "drinking_water", id: null, name: null }],
  };
  studio.current = {
    activeItinerary: { id: "itin-1", waypoints: [{ icon: "droplet" }, { icon: "hut" }] },
    segmentEditSession: null,
    waypointEditSession: null,
  };
  dispatch.mockClear();

  renderPopup();
  fireEvent.click(screen.getByRole("button", { name: "Add POI to waypoints" }));

  await waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith(
      "studio.itinerary.waypoint.create",
      expect.objectContaining({ icon: "droplet", mode: "poi", name: "Water #2" }),
    ),
  );
});

test("Add POI to waypoints over a staged draft numbers its name past the draft's waypoints", async () => {
  // The waypoint joins the draft that shows, so the draft's waypoints are the ones it follows,
  // not those of the itinerary open behind it.
  contextMenu.current = {
    lngLat: [6.88, 45.85],
    overlayFeatures: [],
    point: [320, 240],
    pois: [{ category: "drinking_water", id: null, name: null }],
  };
  studio.current = {
    activeItinerary: { id: "itin-1", waypoints: [] },
    segmentEditSession: null,
    waypointEditSession: null,
  };
  stagedWaypoints.current = ["staged-1", "staged-2"].map((id) => ({
    geojson: { coordinates: [6, 45], type: "Point" },
    icon: "droplet",
    id,
    mode: "point",
    name: "",
  }));
  dispatch.mockClear();

  try {
    renderPopup();
    fireEvent.click(screen.getByRole("button", { name: "Add POI to waypoints" }));

    await waitFor(() =>
      expect(dispatch).toHaveBeenCalledWith(
        "studio.itinerary.waypoint.create",
        expect.objectContaining({ icon: "droplet", mode: "poi", name: "Water #3" }),
      ),
    );
  } finally {
    stagedWaypoints.current = null;
  }
});

test("Add POI to waypoints fits a long POI name to the name rule", async () => {
  contextMenu.current = {
    lngLat: [6.88, 45.85],
    overlayFeatures: [],
    point: [320, 240],
    pois: [
      { category: "drinking_water", id: null, name: "Fontaine du Refuge des Cosmiques et du Col" },
    ],
  };
  studio.current = {
    activeItinerary: { id: "itin-1" },
    segmentEditSession: null,
    waypointEditSession: null,
  };
  dispatch.mockClear();

  renderPopup();
  fireEvent.click(screen.getByRole("button", { name: "Add POI to waypoints" }));

  // Cut back to the last whole word within 30 characters, rather than refused.
  await waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith(
      "studio.itinerary.waypoint.create",
      expect.objectContaining({ mode: "poi", name: "Fontaine du Refuge des" }),
    ),
  );
});

test("the embed surface (no editor capability) hides the add-waypoint action but keeps the readouts", () => {
  // The public embed holds only the "embedding" capability. Even with an active itinerary
  // and a POI under the cursor (the exact state that offers the action in the
  // authenticated studio), the add-waypoint button is hidden, because creating a
  // waypoint is an editor-only mutation. The read-only readouts (the coordinate) still
  // render, so the embed menu shows information without any way to mutate the itinerary.
  capabilities.current = ["embedding"];
  studio.current = {
    activeItinerary: { id: "itin-1" },
    segmentEditSession: null,
    waypointEditSession: null,
  };
  contextMenu.current = {
    lngLat: [6.88, 45.85],
    overlayFeatures: [],
    point: [320, 240],
    pois: [{ category: "drinking_water", id: null, name: "Fontaine" }],
  };

  renderPopup();

  // No authoring action under the embed capability.
  expect(screen.queryByText("Create waypoint here")).toBeNull();
  expect(screen.queryByText("Add POI to waypoints")).toBeNull();

  // The read-only readout (the coordinate) still shows.
  expect(screen.getByText("45.8500°N 6.8800°E")).toBeTruthy();
});

// Intl renders the band values and the instant with narrow no-break spaces;
// normalizing every Unicode space to an ASCII space lets a text matcher compare the
// rendered sentence against a plainly-written expectation.
const normalizeSpaces = (value: string): string => value.replace(/\s/g, " ");

// hasNormalizedText matches an element whose normalized text equals the expected
// string, so a band sentence carrying Intl's no-break spaces matches a literal one.
const hasNormalizedText =
  (expected: string) =>
  (_content: string, element: Element | null): boolean =>
    element?.textContent != null && normalizeSpaces(element.textContent) === expected;

test("a vector overlay with a band renders the overlay name header and a humanized sentence", () => {
  // A vector temperature overlay (application/x-protobuf) with a min/max band under
  // the cursor: the readout shows the localized overlay name plus a sentence reading
  // the band in the viewer's unit, as of the overlay instant.
  contextMenu.current = {
    lngLat: [6.88, 45.85],
    overlayFeatures: [{ maxValue: 4, minValue: 0 }],
    point: [320, 240],
    pois: [],
  };
  overlay.current = {
    activeEnrichments: [],
    activeOverlay: "temperature-actual",
    overlayTimestamp: "2024-06-01T12:00:00.000Z",
  };
  layers.current = buildLayers("temperature-actual", "Temperature", "application/x-protobuf");

  renderPopup();

  // The header names the overlay (localized); the band reads on its own row (the
  // metric 0°C–4°C), and the instant on the row below it.
  const instant = expectedInstantLabel("2024-06-01T12:00:00.000Z");
  expect(screen.getByText("Temperature")).toBeTruthy();
  expect(screen.getByText(hasNormalizedText("Between 0°C and 4°C"))).toBeTruthy();
  expect(screen.getByText(`As of ${instant}`)).toBeTruthy();
});

test("the band sentence reflects the viewer's unit preference", () => {
  contextMenu.current = {
    lngLat: [6.88, 45.85],
    overlayFeatures: [{ maxValue: 4, minValue: 0 }],
    point: [320, 240],
    pois: [],
  };
  overlay.current = {
    activeEnrichments: [],
    activeOverlay: "temperature-actual",
    overlayTimestamp: "2024-06-01T12:00:00.000Z",
  };
  layers.current = buildLayers("temperature-actual", "Temperature", "application/x-protobuf");
  // A viewer on the Fahrenheit scale sees the Celsius band converted: 0°C → 32°F,
  // 4°C → 39°F (4 × 9/5 + 32 = 39.2, rounded). The length is set imperial alongside it
  // to prove the two travel together when a reader asked for both; the case where they
  // DISAGREE is the one below.
  unitLength.current = "imperial";
  unitTemperature.current = "fahrenheit";

  renderPopup();

  expect(screen.getByText(hasNormalizedText("Between 32°F and 39°F"))).toBeTruthy();
  // The Celsius band string never renders for the Fahrenheit viewer.
  expect(screen.queryByText(hasNormalizedText("Between 0°C and 4°C"))).toBeNull();
});

test("the band sentence reads the temperature scale, not the measurement system", () => {
  contextMenu.current = {
    lngLat: [6.88, 45.85],
    overlayFeatures: [{ maxValue: 4, minValue: 0 }],
    point: [320, 240],
    pois: [],
  };
  overlay.current = {
    activeEnrichments: [],
    activeOverlay: "temperature-actual",
    overlayTimestamp: "2024-06-01T12:00:00.000Z",
  };
  layers.current = buildLayers("temperature-actual", "Temperature", "application/x-protobuf");
  // Imperial distances, Celsius kept: the formatter reads the stored temperature scale, not the
  // length preference.
  unitLength.current = "imperial";

  renderPopup();

  expect(screen.getByText(hasNormalizedText("Between 0°C and 4°C"))).toBeTruthy();
});

test("a raster overlay does not render the band block", () => {
  // The same band properties under the cursor, but the active overlay is raster
  // (image/webp): the vector gate rejects it, so no overlay-name header and no
  // sentence, and no standalone datetime line either (a raster overlay carries no
  // reading here for the time to sit beside).
  contextMenu.current = {
    lngLat: [6.88, 45.85],
    overlayFeatures: [{ maxValue: 4, minValue: 0 }],
    point: [320, 240],
    pois: [],
  };
  overlay.current = {
    activeEnrichments: [],
    activeOverlay: "precipitation",
    overlayTimestamp: "2024-06-01T12:00:00.000Z",
  };
  layers.current = buildLayers("precipitation", "Precipitation", "image/webp");

  renderPopup();

  // No band block for a raster overlay (no overlay-name header, no "Between …"
  // sentence) and no dangling standalone datetime line.
  expect(screen.queryByText("Precipitation")).toBeNull();
  expect(screen.queryByText(/^Between /)).toBeNull();
  expect(screen.queryByText(/^As of/)).toBeNull();
});

/** An open menu on a plain point of an open itinerary, which offers the create action. */
const openOnItinerary = (): void => {
  contextMenu.current = { lngLat: [6.88, 45.85], overlayFeatures: [], point: [320, 240], pois: [] };
  studio.current = {
    activeItinerary: { id: "itin-1" },
    segmentEditSession: null,
    waypointEditSession: null,
  };
  dispatch.mockClear();
};

/** The dispatches of one verb so far, each as its input. */
const dispatchesOf = (verb: string): unknown[] =>
  (dispatch.mock.calls as unknown[][]).filter(([name]) => name === verb).map(([, input]) => input);

test("a refused create tells the reader why on the map alert and closes the menu", async () => {
  openOnItinerary();
  // A collaborator holds the itinerary: the sink refuses the write, and the bus answers it.
  dispatch.mockImplementationOnce(async () => ({
    code: "collab-locked",
    error: "create waypoint: 409",
    ok: false,
  }));

  renderPopup();
  fireEvent.click(screen.getByRole("button", { name: "Create waypoint here" }));

  await waitFor(() =>
    expect(dispatchesOf("studio.alert.show")).toEqual([
      {
        level: "error",
        message: "This waypoint could not be created. Someone else is editing this right now.",
      },
    ]),
  );
  expect(dispatchesOf("studio.contextmenu.close")).toEqual([{}]);
});

test("a create that lands raises no alert", async () => {
  openOnItinerary();

  renderPopup();
  fireEvent.click(screen.getByRole("button", { name: "Create waypoint here" }));

  await waitFor(() => expect(dispatchesOf("studio.contextmenu.close")).toEqual([{}]));
  expect(dispatchesOf("studio.alert.show")).toEqual([]);
});

test("a second press while the create is out creates no second waypoint", async () => {
  openOnItinerary();
  // The first create stays out until the case lets it answer.
  let answer: (result: { ok: true }) => void = () => undefined;
  dispatch.mockImplementationOnce(
    () =>
      new Promise<{ ok: true }>((resolve) => {
        answer = resolve;
      }),
  );

  renderPopup();
  const button = screen.getByRole("button", { name: "Create waypoint here" });
  fireEvent.click(button);
  fireEvent.click(button);

  expect(dispatchesOf("studio.itinerary.waypoint.create")).toHaveLength(1);

  // Each create mints its own id, so two requests are two waypoints at one point.
  answer({ ok: true });
  await waitFor(() => expect(dispatchesOf("studio.contextmenu.close")).toEqual([{}]));
  expect(dispatchesOf("studio.itinerary.waypoint.create")).toHaveLength(1);
});

test("a create that answers after the menu moved to another point leaves the newer menu open", async () => {
  openOnItinerary();
  let answer: (result: { ok: true }) => void = () => undefined;
  dispatch.mockImplementationOnce(
    () =>
      new Promise<{ ok: true }>((resolve) => {
        answer = resolve;
      }),
  );

  const { rerender } = renderPopup();
  fireEvent.click(screen.getByRole("button", { name: "Create waypoint here" }));
  expect(dispatchesOf("studio.itinerary.waypoint.create")).toHaveLength(1);

  // The reader right-clicks elsewhere while the create is out: the menu moves without closing,
  // and its action waits on the create that is out.
  contextMenu.current = { lngLat: [7.5, 46.2], overlayFeatures: [], point: [100, 300], pois: [] };
  rerender(
    <MantineProvider>
      <ContextMenuPopup client={fakeClient()} googleMapsApiKey={MAPS_KEY} withStreetviewControl />
    </MantineProvider>,
  );
  const moved = screen.getByRole("button", { name: "Create waypoint here" });
  expect(moved.hasAttribute("data-loading")).toBe(true);

  answer({ ok: true });
  await waitFor(() => expect(moved.hasAttribute("data-loading")).toBe(false));

  // The menu on screen is the second point's, and the first point's create does not close it.
  expect(dispatchesOf("studio.contextmenu.close")).toEqual([]);
});

test("the Street View action is withdrawn while a menu moved to another point is probed", async () => {
  contextMenu.current = { lngLat: [6.88, 45.85], overlayFeatures: [], point: [10, 20], pois: [] };
  const { rerender } = renderPopup();
  expect(await screen.findByRole("button", { name: "Open in Street View" })).toBeTruthy();

  // The menu opens again elsewhere without closing, and that point's probe has not answered.
  coverageProbe.mockImplementation(() => new Promise<boolean>(() => undefined));
  contextMenu.current = { lngLat: [7.5, 46.2], overlayFeatures: [], point: [10, 20], pois: [] };
  rerender(
    <MantineProvider>
      <ContextMenuPopup client={fakeClient()} googleMapsApiKey={MAPS_KEY} withStreetviewControl />
    </MantineProvider>,
  );

  // The answer on screen was the first point's, and says nothing of this one.
  await waitFor(() =>
    expect(screen.queryByRole("button", { name: "Open in Street View" })).toBeNull(),
  );
});

/** renderUnderClock renders the popup under a studio whose clock is the host's. */
const renderUnderClock = (clock: Clock) =>
  render(
    <MantineProvider>
      <StudioProvider behavior={{ seams: { clock } }}>
        <ContextMenuPopup client={fakeClient()} googleMapsApiKey={MAPS_KEY} withStreetviewControl />
      </StudioProvider>
    </MantineProvider>,
  );

/** A vector overlay active with no band under the cursor, so the standalone instant shows. */
const showOverlayInstant = (overlayTimestamp: string | null): void => {
  contextMenu.current = namedMenu;
  overlay.current = {
    activeEnrichments: [],
    activeOverlay: "temperature-actual",
    overlayTimestamp,
  };
  layers.current = buildLayers("temperature-actual", "Temperature", "application/x-protobuf");
};

test("with no instant pinned, the overlay's moment is the host clock's minute, as its tiles are", () => {
  showOverlayInstant(null);

  renderUnderClock(manualClock(Date.parse("2031-05-06T07:08:40.000Z")));

  // The tiles under the cursor were asked for the start of the clock's minute, so that is the
  // moment the reading is as of, whatever the machine's clock says.
  expect(
    screen.getByText(`As of ${expectedInstantLabel("2031-05-06T07:08:00.000Z")}`),
  ).toBeTruthy();
});

test("a pin that names no instant is read as no pin and the menu still opens", () => {
  showOverlayInstant("tomorrow");

  renderUnderClock(manualClock(Date.parse("2031-05-06T07:08:40.000Z")));

  expect(
    screen.getByText(`As of ${expectedInstantLabel("2031-05-06T07:08:00.000Z")}`),
  ).toBeTruthy();
});

test("a clock that reads no instant shows no moment, and the rest of the menu stands", () => {
  showOverlayInstant(null);

  renderUnderClock({ after: () => () => undefined, now: () => Number.NaN });

  expect(screen.queryByText(/^As of/)).toBeNull();
  expect(screen.getByText("45.8500°N 6.8800°E")).toBeTruthy();
});

/** A menu over a point of interest inside a zone, with the terrain read under it. */
const detailedMenu: ContextMenu = {
  lngLat: [6.88, 45.85],
  overlayFeatures: [{ aspect: 135, elevation: 2400, slope: 28 }],
  point: [320, 240],
  pois: [{ category: "restaurant", id: null, name: "Refuge du Goûter" }],
  zone: {
    description: "Avalanche danger",
    endAt: null,
    id: "zone-1",
    level: "danger",
    name: "Couloir Nord",
    organizationId: "org-1",
    startAt: null,
  },
};

test("the menu reads the zoom the pegman is aimed from, and no other", () => {
  contextMenu.current = namedMenu;

  renderPopup();

  // One threshold for the two surfaces: the pegman comes alive at it, and so does the menu.
  expect(zoomThresholds.length).toBeGreaterThan(0);
  expect(new Set(zoomThresholds)).toEqual(new Set([STREETVIEW_MIN_ZOOM]));
});

test("below the pegman's zoom the menu keeps the coordinate, says to zoom in, and names no place", async () => {
  zoom.current = STREETVIEW_MIN_ZOOM - 1;
  contextMenu.current = detailedMenu;
  studio.current = {
    activeItinerary: { id: "itin-1" },
    segmentEditSession: null,
    waypointEditSession: null,
  };

  renderPopup();

  // What holds at any zoom stays: the coordinate and its copy.
  expect(screen.getByText("45.8500°N 6.8800°E")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Copy coordinates" })).toBeTruthy();
  expect(screen.getByText("Zoom in to see more details.")).toBeTruthy();
  // What names a precise place waits: the point of interest, the terrain's reading, the zone.
  expect(screen.queryByText("Refuge du Goûter")).toBeNull();
  expect(screen.queryByText("Altitude")).toBeNull();
  expect(screen.queryByText("Couloir Nord")).toBeNull();
  // And so does every action at the point.
  for (const name of [
    "Add POI to waypoints",
    "Reachability from here",
    "Open in Street View",
    "Open in Google Maps",
  ]) {
    expect(screen.queryByRole("button", { name })).toBeNull();
  }
  expect(screen.queryByText("Open in Google Maps")).toBeNull();
  // A panorama the menu does not offer is not asked about: no billable lookup is made.
  await Promise.resolve();
  expect(coverageProbe).not.toHaveBeenCalled();
});

test("below the pegman's zoom an overlay's reading stays, since it holds for the area", () => {
  zoom.current = STREETVIEW_MIN_ZOOM - 1;
  contextMenu.current = {
    lngLat: [6.88, 45.85],
    overlayFeatures: [{ maxValue: 4, minValue: 0 }],
    point: [320, 240],
    pois: [],
  };
  overlay.current = {
    activeEnrichments: [],
    activeOverlay: "temperature-actual",
    overlayTimestamp: "2024-06-01T12:00:00.000Z",
  };
  layers.current = buildLayers("temperature-actual", "Temperature", "application/x-protobuf");

  renderPopup();

  expect(screen.getByText("Temperature")).toBeTruthy();
  expect(screen.getByText(hasNormalizedText("Between 0°C and 4°C"))).toBeTruthy();
  expect(screen.getByText("Zoom in to see more details.")).toBeTruthy();
});

test("at the pegman's zoom the menu names the place and offers its actions, with no hint", async () => {
  zoom.current = STREETVIEW_MIN_ZOOM;
  contextMenu.current = detailedMenu;

  renderPopup();

  expect(screen.getByText("Refuge du Goûter")).toBeTruthy();
  expect(screen.getByText("Altitude")).toBeTruthy();
  expect(screen.getByText("Couloir Nord")).toBeTruthy();
  expect(await screen.findByRole("button", { name: "Open in Street View" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Reachability from here" })).toBeTruthy();
  expect(screen.queryByText("Zoom in to see more details.")).toBeNull();
});

/** A roster whose personal space keeps no zone and whose one organization keeps them. */
const zonesInOrganization: StudioOrganizations = {
  isPersonalScope: (organizationId) => organizationId == null,
  readable: { isPending: false, options: [] },
  writable: {
    defaultOrganizationId: "org-1",
    options: [{ id: "org-1", label: "Trail Team", role: "owner" }],
    writableOrgIds: new Set(["org-1"]),
  },
  writeRefusal: (resource, organizationId) =>
    resource === "zone" && organizationId == null ? "personal" : null,
};

test("browsing the personal space, the menu shows nothing of zones", async () => {
  browsedUrl.current = browsing(undefined);
  contextMenu.current = detailedMenu;

  renderPopup({ organizations: zonesInOrganization });

  // The space draws no zone, so neither the advisory nor the reachability action stands, even
  // with an organization that keeps zones a form could pick.
  await waitFor(() => expect(screen.getByText("Refuge du Goûter")).toBeTruthy());
  expect(screen.queryByText("Zone")).toBeNull();
  expect(screen.queryByText("Couloir Nord")).toBeNull();
  expect(screen.queryByRole("button", { name: "Reachability from here" })).toBeNull();
});

test("browsing an organization's space, the menu reads the zone out and offers reachability", async () => {
  browsedUrl.current = browsing("org-1");
  contextMenu.current = detailedMenu;

  renderPopup({ organizations: zonesInOrganization });

  expect(await screen.findByRole("button", { name: "Reachability from here" })).toBeTruthy();
  expect(screen.getByText("Couloir Nord")).toBeTruthy();
});

test("a personal space that keeps zones offers them while it is browsed", async () => {
  browsedUrl.current = browsing(undefined);
  contextMenu.current = detailedMenu;

  // A host whose roster refuses nothing keeps zones in the personal space as well.
  renderPopup({
    organizations: { ...zonesInOrganization, writeRefusal: undefined },
  });

  expect(await screen.findByRole("button", { name: "Reachability from here" })).toBeTruthy();
  expect(screen.getByText("Couloir Nord")).toBeTruthy();
});

test("Reachability from here closes the menu and opens the zone editor at the point", async () => {
  contextMenu.current = namedMenu;
  dispatch.mockClear();

  renderPopup();
  fireEvent.click(await screen.findByRole("button", { name: "Reachability from here" }));

  await waitFor(() =>
    expect(dispatchesOf("studio.zone.createBegin")).toEqual([
      { method: "reachability", origin: [6.88, 45.85] },
    ]),
  );
  expect(dispatchesOf("studio.contextmenu.close")).toEqual([{}]);
  // The menu closes before the editor answers, so a question about unsaved work stands alone.
  const names = (dispatch.mock.calls as unknown[][]).map(([name]) => name);
  expect(names.indexOf("studio.contextmenu.close")).toBeLessThan(
    names.indexOf("studio.zone.createBegin"),
  );
  expect(dispatchesOf("studio.alert.show")).toEqual([]);
});

test("a refused reachability start is told on the map alert", async () => {
  contextMenu.current = namedMenu;
  dispatch.mockClear();
  // The spy is typed as the hook's dispatch with its arguments erased, so the verb is read off
  // the arguments it was handed.
  dispatch.mockImplementation(async (...args: unknown[]) =>
    args[0] === "studio.zone.createBegin"
      ? { code: "edit-in-progress", error: "zone create: a segment edit is armed", ok: false }
      : { ok: true },
  );

  renderPopup();
  fireEvent.click(await screen.findByRole("button", { name: "Reachability from here" }));

  await waitFor(() => expect(dispatchesOf("studio.alert.show")).toHaveLength(1));
  expect(dispatchesOf("studio.alert.show")[0]).toMatchObject({ level: "info" });
});

test("a reader who keeps their work over the reachability start is told nothing more", async () => {
  contextMenu.current = namedMenu;
  dispatch.mockClear();
  // The spy is typed as the hook's dispatch with its arguments erased, so the verb is read off
  // the arguments it was handed.
  dispatch.mockImplementation(async (...args: unknown[]) =>
    args[0] === "studio.zone.createBegin"
      ? { code: "confirmation-denied", error: "kept the open edit", ok: false }
      : { ok: true },
  );

  renderPopup();
  fireEvent.click(await screen.findByRole("button", { name: "Reachability from here" }));

  await waitFor(() => expect(dispatchesOf("studio.zone.createBegin")).toHaveLength(1));
  await Promise.resolve();
  expect(dispatchesOf("studio.alert.show")).toEqual([]);
});
