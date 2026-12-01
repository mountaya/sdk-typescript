// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, onTestFinished, test, vi } from "vite-plus/test";

import type { ResourceRef } from "@mountaya/client";
import { MountayaElementsProvider } from "@mountaya/elements-react";
import type { ItineraryWithDetails } from "@mountaya/elements/data";
import type { ElevationPoint } from "@mountaya/elements/profile";
import type {
  Activity,
  CategoryActivities,
  StudioCache,
  StudioToolContext,
  ToolBus,
} from "@mountaya/studio";

import { useStudioToolContext } from "../../headless/providers/studio.js";
import { useStudioHostRegistry } from "../../host/providers/hostRegistry.js";
import { EDITOR_ROOT_ATTRIBUTE } from "../../internal/rules/editorRoot.js";
import {
  ACTIVITY_BADGE_BACKGROUND,
  ACTIVITY_GLYPH_COLOR,
} from "../../primitives/rules/activityBadge.js";
import { itineraryFixture } from "../../testing/itinerary.js";
import { viewerWith } from "../../testing/viewer.js";

/**
 * The window the profile's map marker is throttled to, as the studio's profile readout states
 * it: one write per window, the last hover of a burst written as the window ends.
 */
const MARKER_WINDOW_MS = 60;

// globals:false in the vitest config, so cleanup is registered explicitly.
afterEach(cleanup);

// The throttle cases below drive the scrub on a fake timer, so every test hands the real one back.
afterEach(() => {
  vi.useRealTimers();
});

/**
 * The host resolves its client, its cache and its catalog through the data family, so the
 * package is stubbed at its own specifier: the read answers the fixture and the cache answers
 * the same record, which is what makes the activation the host dispatches on mount land the
 * itinerary in the store rather than leaving the panel blank.
 */
vi.mock("@mountaya/client-react", async () => {
  const actual =
    await vi.importActual<typeof import("@mountaya/client-react")>("@mountaya/client-react");

  return {
    ...actual,
    useActivities: () => ({ data: [] }),
    useItinerary: () => ({ data: loadedItinerary }),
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
  };
});

/**
 * The itinerary every mock in this file answers with. A binding rather than a constant so one
 * test can publish it: the panel reads the publication status off the ACTIVE itinerary, and a
 * fixture that is only ever a draft would let a missing thread pass unnoticed.
 */
let loadedItinerary: ItineraryWithDetails = itineraryFixture;

/**
 * The cache the activation handler resolves its itinerary out of: the published `StudioCache`
 * in full, answering the one resource this suite seeds.
 *
 * A fake answering nothing would let every assertion below pass while proving only that the
 * panel rendered against an empty store, so the itinerary read has to be real.
 */
const studioCache: StudioCache = {
  get: <T,>(key: ResourceRef): T | undefined =>
    key.kind === "itinerary" && key.id === loadedItinerary.id
      ? (loadedItinerary as unknown as T)
      : undefined,
  invalidate: () => Promise.resolve(),
  set: () => {},
};

/**
 * activityIconUrl is the artwork seam a host installs, answering a URL per activity slug.
 *
 * The panel threads whatever it answers onto the follow-marker rather than shipping artwork of
 * its own, so the marker assertion below reads through the same function the host supplied.
 */
const activityIconUrl = (slug: string) => `/activities/${slug}.webp`;

/**
 * activityCatalog maps the fixture's immutable activity_id to a real slug, so the
 * panel's activityForId lookup resolves the follow-marker icon. The lookup reads
 * only id + slug, so the fixture names just those fields.
 */
const activityCatalog: readonly CategoryActivities[] = [
  {
    children: [{ id: itineraryFixture.activity_id, slug: "hiking-and-trail" } as Activity],
    id: "category-foot",
  } as CategoryActivities,
];

/**
 * CapturedProfileProps are the props the panel handed the (mocked) StudioItineraryProfile on
 * the latest render, so a test can read the threaded activitySlug/itineraryId, the chain it
 * plots under the chooser's pick, and drive the onHover callback directly. The recharts hover
 * chain is replaced by this seam.
 */
interface CapturedProfileProps {
  activitySlug: string | null;
  itineraryId: string | null;
  onHover: (point: ElevationPoint | null) => void;
  onWaypointSelect: (waypointId: string) => void;
  segments: readonly { readonly id: string }[];
  selectedSegmentId: string | null;
}

let capturedProps: CapturedProfileProps | null = null;

// Mock StudioItineraryProfile to a capturing stub: the panel→profile prop contract (the
// resolved activity, the persisted id, the plotted chain, and the hover callback)
// is exactly what these tests assert, so the real chart is swapped for a probe
// that records the props and renders nothing.
vi.mock("./StudioItineraryProfile.js", () => ({
  StudioItineraryProfile: (props: CapturedProfileProps) => {
    capturedProps = props;

    return null;
  },
}));
vi.mock("../../cache/hooks/useStudioCache.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../cache/hooks/useStudioCache.js")>()),
  useStudioCache: () => studioCache,
}));

const { MountayaStudioHost } = await import("../../host/components/MountayaStudioHost.js");

/**
 * busHandle exposes the StudioProvider's real bus to the test so it can spy on the
 * dispatch the hover callback drives. A passthrough child captures it from the
 * same context the panel reads.
 */
const busHandle: { current: ToolBus<StudioToolContext> | null } = { current: null };

/** ctxHandle exposes the same context the bus is dispatched with, for the assertions below. */
const ctxHandle: { current: StudioToolContext | null } = { current: null };

const CaptureBus = () => {
  const { bus } = useStudioHostRegistry();
  const ctx = useStudioToolContext<StudioToolContext>();
  busHandle.current = bus;
  ctxHandle.current = ctx;

  return null;
};

/**
 * renderPanel mounts the host (loading the mocked itinerary) over the panel. `itinerary`
 * overrides what every mock answers with, for the cases that need a record the shared fixture
 * is not: a published one, say.
 */
const renderPanel = async (itinerary: ItineraryWithDetails = itineraryFixture) => {
  capturedProps = null;
  busHandle.current = null;
  loadedItinerary = itinerary;
  const { ItineraryProfilePanel } = await import("./ItineraryProfilePanel.js");

  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MantineProvider>
        <MountayaElementsProvider>
          <MountayaStudioHost
            assets={{ activityIconUrl: activityIconUrl }}
            data={{ viewer: viewerWith({ entitlements: ["profile-insights"] }) }}
            itineraryId={loadedItinerary.id}
          >
            <CaptureBus />
            <ItineraryProfilePanel />
          </MountayaStudioHost>
        </MountayaElementsProvider>
      </MantineProvider>
    </QueryClientProvider>,
  );
};

/**
 * samplePoint is a resolved profile point the hover callback receives on a scrub. Distance is
 * in meters and the coordinate rides along as a pair: this is the element's own sample shape,
 * so a change to it breaks here rather than at the map.
 */
const samplePoint: ElevationPoint = {
  distance: 1200,
  elevation: 850,
  index: 12,
  lngLat: [6.1, 45.1],
};

test("the panel threads the resolved activity and the persisted id to the profile", async () => {
  await renderPanel();

  expect(capturedProps).not.toBeNull();
  expect(capturedProps?.activitySlug).toBe("hiking-and-trail");
  expect(capturedProps?.itineraryId).toBe(loadedItinerary.id);
});

test("the panel hands the profile nothing a menu would read: it mounts no itinerary menu", async () => {
  // The owner, the author, the publication and the segment count were what the profile's own
  // menu asked about. The itinerary's one menu stands in its editor's header, so none of them
  // travels to the profile, a published itinerary's included.
  await renderPanel({ ...itineraryFixture, status: "published" });

  for (const menuFact of ["createdById", "organizationId", "published", "segmentCount"]) {
    expect(capturedProps ?? {}, menuFact).not.toHaveProperty(menuFact);
  }
});

test("a segment the map's pointer rests on narrows nothing: the profile plots every segment", async () => {
  // A click on a closed itinerary's line opens it with nothing selected, and the pointer that
  // made the click still rests on that line: the map reports it as hovered, which lights the
  // segment's row and nothing more. The chooser reads the selection alone, so it stays on all
  // the segments, as it does for an itinerary opened from the list.
  await renderPanel();
  const chain = capturedProps?.segments.map((segment) => segment.id);
  const first = itineraryFixture.segments[0]?.id ?? "";

  act(() => {
    ctxHandle.current?.ui.getState().setHoveredEntity({ id: first, kind: "segment" });
  });

  expect(capturedProps?.selectedSegmentId).toBeNull();
  expect(capturedProps?.segments.map((segment) => segment.id)).toEqual(chain);
  expect(chain?.length).toBe(itineraryFixture.segments.length);
  expect(itineraryFixture.segments.length).toBeGreaterThan(1);
});

vi.mock("../../headless/providers/studio.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/providers/studio.js")>()),
  // The catalog is a context read rather than a query, so the override belongs to the
  // module that owns the context: on the data package it would name nothing.
  useStudioActivities: () => activityCatalog,
}));

/**
 * markerWrites reads the positions the follow-marker was written at, in order, off a spied bus.
 * A cleared marker reads as null.
 */
const markerWrites = (dispatch: { mock: { calls: unknown[][] } }): ([number, number] | null)[] =>
  dispatch.mock.calls
    .filter(([, name]) => name === "studio.itinerary.profileMarker.set")
    .map(([, , input]) => (input as { lngLat: [number, number] | null }).lngLat);

test("a hover over a point dispatches the follow-marker with the resolved activity icon", async () => {
  await renderPanel();

  const bus = busHandle.current;
  if (!bus || !capturedProps) {
    throw new Error("the test did not capture the bus or the profile props");
  }

  const dispatch = vi.spyOn(bus, "dispatch");
  capturedProps.onHover(samplePoint);

  // The marker dispatch carries the lngLat plus the activity icon built from the
  // resolved slug: the badge color pair + the activity silhouette url, so the
  // on-map pin matches the header badge.
  expect(dispatch).toHaveBeenCalledWith(ctxHandle.current, "studio.itinerary.profileMarker.set", {
    icon: {
      background: ACTIVITY_BADGE_BACKGROUND,
      color: ACTIVITY_GLYPH_COLOR,
      url: activityIconUrl("hiking-and-trail"),
    },
    lngLat: [samplePoint.lngLat[0], samplePoint.lngLat[1]],
  });
});

test("under the dark scheme the follow-marker's head is painted in the activity badge's dark pair", async () => {
  // The studio's root states the dark scheme's badge tokens. The head is painted with colours as
  // values, so it reads them off the root rather than wearing the light pair.
  const root = document.createElement("div");
  root.setAttribute(EDITOR_ROOT_ATTRIBUTE, "");
  root.style.setProperty("--mtya-activity-badge-bg", "rgb(255 255 255 / 6%)");
  root.style.setProperty("--mtya-activity-glyph-color", "#909296");
  document.body.append(root);
  onTestFinished(() => root.remove());
  await renderPanel();

  const bus = busHandle.current;
  if (!bus || !capturedProps) {
    throw new Error("the test did not capture the bus or the profile props");
  }

  const dispatch = vi.spyOn(bus, "dispatch");
  capturedProps.onHover(samplePoint);

  expect(dispatch).toHaveBeenCalledWith(ctxHandle.current, "studio.itinerary.profileMarker.set", {
    icon: {
      background: "rgb(255 255 255 / 6%)",
      color: "#909296",
      url: activityIconUrl("hiking-and-trail"),
    },
    lngLat: [samplePoint.lngLat[0], samplePoint.lngLat[1]],
  });
});

test("leaving the chart dispatches the follow-marker cleared, with a null icon", async () => {
  await renderPanel();

  const bus = busHandle.current;
  if (!bus || !capturedProps) {
    throw new Error("the test did not capture the bus or the profile props");
  }

  const dispatch = vi.spyOn(bus, "dispatch");
  capturedProps.onHover(samplePoint);
  capturedProps.onHover(null);

  // On leave both the position and the icon clear, so the map drops the marker
  // rather than leaving a stale pin behind.
  expect(dispatch).toHaveBeenLastCalledWith(
    ctxHandle.current,
    "studio.itinerary.profileMarker.set",
    { icon: null, lngLat: null },
  );
});

test("a leave over a chart that placed no marker writes nothing", async () => {
  // The marker's engine tells its listener when the marker moves. With none resting, a leave
  // moves nothing, so the panel has no write to make.
  await renderPanel();

  const bus = busHandle.current;
  if (!bus || !capturedProps) {
    throw new Error("the test did not capture the bus or the profile props");
  }

  const dispatch = vi.spyOn(bus, "dispatch");
  capturedProps.onHover(null);

  expect(dispatch).not.toHaveBeenCalled();
});

test("a second leave in a row writes the cleared marker once", async () => {
  await renderPanel();

  const bus = busHandle.current;
  if (!bus || !capturedProps) {
    throw new Error("the test did not capture the bus or the profile props");
  }

  const dispatch = vi.spyOn(bus, "dispatch");
  capturedProps.onHover(samplePoint);
  capturedProps.onHover(null);
  capturedProps.onHover(null);

  expect(markerWrites(dispatch)).toEqual([[samplePoint.lngLat[0], samplePoint.lngLat[1]], null]);
});

test("selecting a waypoint frames it on the map and resets the orientation to north", async () => {
  await renderPanel();

  const bus = busHandle.current;
  if (!bus || !capturedProps) {
    throw new Error("the test did not capture the bus or the profile props");
  }

  const dispatch = vi.spyOn(bus, "dispatch");
  // wp-a is the fixture's one waypoint, a GeometryCollection wrapping a Point at
  // [6.88, 45.85]; extractPoint flattens it to that coordinate.
  capturedProps.onWaypointSelect("wp-a");

  // The click flies to the waypoint's [lng, lat] at a close zoom and resets the
  // bearing/pitch, so a tilted map snaps back to a clean top-down view on the point.
  expect(dispatch).toHaveBeenCalledWith(ctxHandle.current, "studio.map.fitBoundsOrFly", {
    point: [6.88, 45.85],
    zoom: 15,
  });
  expect(dispatch).toHaveBeenCalledWith(ctxHandle.current, "studio.map.resetNorth", {});
});

test("selecting a waypoint's mark opens the place", async () => {
  await renderPanel();

  const bus = busHandle.current;
  if (!bus || !capturedProps) {
    throw new Error("the test did not capture the bus or the profile props");
  }

  const dispatch = vi.spyOn(bus, "dispatch");
  capturedProps.onWaypointSelect("wp-a");

  // The dialog is the answer to what the click asked: what is at this mark.
  expect(dispatch).toHaveBeenCalledWith(
    ctxHandle.current,
    "studio.itinerary.waypoint.detailsOpen",
    { waypointId: "wp-a" },
  );
});

test("selecting a mark whose waypoint the itinerary does not hold opens nothing and moves no camera", async () => {
  await renderPanel();

  const bus = busHandle.current;
  if (!bus || !capturedProps) {
    throw new Error("the test did not capture the bus or the profile props");
  }

  const dispatch = vi.spyOn(bus, "dispatch");
  // No waypoint carries this id: a mark drawn from a chain a collaborator's write has since
  // replaced. A dialog opened on it would resolve to no place, and there is no point to frame.
  capturedProps.onWaypointSelect("missing-waypoint");

  expect(dispatch).not.toHaveBeenCalled();
});

test("selecting a waypoint with no location opens the place and moves no camera", async () => {
  // A place with no point yet still has services and opening hours to read.
  const unplaced = {
    ...itineraryFixture,
    waypoints: itineraryFixture.waypoints.map((waypoint) =>
      waypoint.id === "wp-a"
        ? { ...waypoint, geojson: { geometries: [], type: "GeometryCollection" as const } }
        : waypoint,
    ),
  };
  await renderPanel(unplaced);

  const bus = busHandle.current;
  if (!bus || !capturedProps) {
    throw new Error("the test did not capture the bus or the profile props");
  }

  const dispatch = vi.spyOn(bus, "dispatch");
  capturedProps.onWaypointSelect("wp-a");

  expect(dispatch.mock.calls.map(([, name]) => name)).toEqual([
    "studio.itinerary.waypoint.detailsOpen",
  ]);
});

/** pointAt is {@link samplePoint} moved along the route, so each hover of a burst is its own. */
const pointAt = (distance: number, lng: number): ElevationPoint => ({
  ...samplePoint,
  distance,
  lngLat: [lng, 45.1],
});

/**
 * scrub mounts the panel, switches to a fake timer and hands back the hover callback with the
 * spied dispatch, so a case reads as the burst it drives.
 */
const scrub = async () => {
  await renderPanel();

  const bus = busHandle.current;
  if (!bus || !capturedProps) {
    throw new Error("the test did not capture the bus or the profile props");
  }

  vi.useFakeTimers();

  return { dispatch: vi.spyOn(bus, "dispatch"), onHover: capturedProps.onHover };
};

test("the last hover of a burst lands once the window has passed", async () => {
  const { dispatch, onHover } = await scrub();

  // Three hovers inside one window: the first is written at once, and the pointer comes to rest
  // on the third.
  onHover(pointAt(1000, 6.1));
  vi.advanceTimersByTime(10);
  onHover(pointAt(1100, 6.2));
  vi.advanceTimersByTime(10);
  onHover(pointAt(1200, 6.3));

  expect(markerWrites(dispatch)).toEqual([[6.1, 45.1]]);

  // The marker ends where the pointer does, and the hover in between is never written.
  vi.advanceTimersByTime(MARKER_WINDOW_MS);

  expect(markerWrites(dispatch)).toEqual([
    [6.1, 45.1],
    [6.3, 45.1],
  ]);
});

test("a scrub that keeps moving writes the marker once per window", async () => {
  const { dispatch, onHover } = await scrub();

  // A hover every 10 ms for three windows: one write at the start, then one as each window ends.
  for (let step = 0; step < 18; step += 1) {
    onHover(pointAt(1000 + step, 6 + step / 100));
    vi.advanceTimersByTime(10);
  }

  expect(markerWrites(dispatch)).toHaveLength(4);
});

test("a scrub reads the studio root's badge colours once as it enters, and again after a leave", async () => {
  const root = document.createElement("div");
  root.setAttribute(EDITOR_ROOT_ATTRIBUTE, "");
  document.body.append(root);
  onTestFinished(() => root.remove());
  const { dispatch, onHover } = await scrub();
  const styleReads = vi.spyOn(window, "getComputedStyle");

  for (let step = 0; step < 18; step += 1) {
    onHover(pointAt(1000 + step, 6 + step / 100));
    vi.advanceTimersByTime(10);
  }
  vi.advanceTimersByTime(MARKER_WINDOW_MS);

  expect(markerWrites(dispatch).length).toBeGreaterThan(1);
  expect(styleReads.mock.calls.filter(([element]) => element === root)).toHaveLength(1);

  onHover(null);
  vi.advanceTimersByTime(MARKER_WINDOW_MS);
  onHover(pointAt(2000, 6.5));

  expect(styleReads.mock.calls.filter(([element]) => element === root)).toHaveLength(2);
});

test("leaving the chart inside a window clears the marker at once and drops the held hover", async () => {
  const { dispatch, onHover } = await scrub();

  onHover(pointAt(1000, 6.1));
  vi.advanceTimersByTime(10);
  onHover(pointAt(1100, 6.2));
  onHover(null);

  expect(markerWrites(dispatch)).toEqual([[6.1, 45.1], null]);

  // The held hover is gone with the leave: a marker written after it would stay on the map with
  // no pointer over the chart.
  vi.advanceTimersByTime(MARKER_WINDOW_MS * 2);

  expect(markerWrites(dispatch)).toEqual([[6.1, 45.1], null]);
});

test("a hover after a leave is written at once", async () => {
  const { dispatch, onHover } = await scrub();

  onHover(pointAt(1000, 6.1));
  onHover(null);
  onHover(pointAt(1100, 6.2));

  expect(markerWrites(dispatch)).toEqual([[6.1, 45.1], null, [6.2, 45.1]]);
});

test("an unmount drops the held hover and clears the marker", async () => {
  // The profile of this suite is a stand-in that reports no leave as it unmounts, so the clear
  // is the panel's own: a marker with no chart under it would stay on the map.
  const { dispatch, onHover } = await scrub();

  onHover(pointAt(1000, 6.1));
  vi.advanceTimersByTime(10);
  onHover(pointAt(1100, 6.2));
  cleanup();
  vi.advanceTimersByTime(MARKER_WINDOW_MS * 2);

  expect(markerWrites(dispatch)).toEqual([[6.1, 45.1], null]);
});

test("an unmount with no marker resting writes nothing", async () => {
  const { dispatch } = await scrub();

  cleanup();
  vi.advanceTimersByTime(MARKER_WINDOW_MS * 2);

  expect(markerWrites(dispatch)).toEqual([]);
});
