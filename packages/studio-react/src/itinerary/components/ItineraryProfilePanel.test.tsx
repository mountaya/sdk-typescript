// oxlint-disable-next-line no-use-before-define -- Vitest hoists the call above the imports.
vi.mock("../../cache/hooks/useStudioCache.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../cache/hooks/useStudioCache.js")>()),
  useStudioCache: () => studioCache,
}));

// @vitest-environment happy-dom

// @vitest-environment happy-dom

// @vitest-environment happy-dom

// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import type { ResourceRef } from "@mountaya/client";
import { MountayaElementsProvider } from "@mountaya/elements-react";
import type { ItinerarySegment, ItineraryWithDetails } from "@mountaya/elements/data";
import { createIconProvider } from "@mountaya/elements/icons";
import type {
  Activity,
  CategoryActivities,
  ItineraryDraft,
  StudioCache,
  StudioViewer,
} from "@mountaya/studio";
import { ItineraryPaceEngine } from "@mountaya/studio/engines";

import { routedDraft } from "../../../test/drafts.js";
import { itineraryFixture } from "../../testing/itinerary.js";
import { viewerWith } from "../../testing/viewer.js";

// globals:false in the vitest config, so cleanup is registered explicitly.
afterEach(cleanup);

/**
 * The host resolves its client, its cache and its activity catalog through the data family,
 * so the package is stubbed at its own specifier: the read answers whichever fixture the test
 * selected, and the cache answers the same record, which is what makes the activation the
 * host dispatches on mount land the itinerary in the store rather than leaving the panel blank.
 */
vi.mock("@mountaya/client-react", async () => {
  const actual =
    await vi.importActual<typeof import("@mountaya/client-react")>("@mountaya/client-react");
  return {
    ...actual,
    // The host resolves the activity catalog for the whole tree; the catalog these tests read
    // is installed on the studio context instead, by the override below.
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
 * The cache the activation handler resolves its itinerary out of: the published `StudioCache`
 * in full, answering whichever fixture the running test selected.
 *
 * Read through the mutable handle rather than closed over one record, because each case swaps
 * the loaded itinerary before it renders; a fake pinned to one of them would answer the
 * previous test's fixture, and a fake answering nothing at all would let the "renders nothing"
 * cases pass for the wrong reason.
 */
const studioCache: StudioCache = {
  get: <T,>(key: ResourceRef): T | undefined =>
    key.kind === "itinerary" && key.id === loadedItinerary?.id
      ? (loadedItinerary as unknown as T)
      : undefined,
  invalidate: () => Promise.resolve(),
  set: () => {},
};

/**
 * stubBrowserApis installs the matchMedia + ResizeObserver globals Mantine charts
 * (recharts' ResponsiveContainer) rely on; the observer reports a fixed size so the
 * chart commits a real SVG rather than collapsing to zero.
 */
const stubBrowserApis = () => {
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      addEventListener: vi.fn(),
      addListener: vi.fn(),
      dispatchEvent: vi.fn(),
      matches: false,
      media: query,
      onchange: null,
      removeEventListener: vi.fn(),
      removeListener: vi.fn(),
    })),
  );
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private readonly callback: ResizeObserverCallback) {}
      disconnect() {}
      observe() {
        this.callback(
          [{ contentRect: { height: 160, width: 920 } } as ResizeObserverEntry],
          this as unknown as ResizeObserver,
        );
      }
      unobserve() {}
    },
  );
};

beforeEach(stubBrowserApis);

/**
 * Queues the animation frames a render asks for, and returns what runs them.
 *
 * Mantine's Collapse, which reveals the analysis bars, measures and advances inside
 * `requestAnimationFrame` and commits each step with `flushSync`. A queued frame runs after the
 * commit that asked for it, as it does in a browser. Run on the spot, it would run inside that
 * commit's effect, where React cannot flush and says so on `console.error`.
 *
 * A frame the document queued before this went in stays the document's to cancel: an unmount
 * that could not cancel it would leave it to fire after the file, into a torn-down window.
 */
const queueFrames = () => {
  const frames = new Map<number, FrameRequestCallback>();
  const cancelDocumentFrame = globalThis.cancelAnimationFrame;
  // Handles count down from -1, so none is mistaken for one the document handed out.
  let next = 0;

  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    next -= 1;
    frames.set(next, callback);

    return next;
  });
  vi.stubGlobal("cancelAnimationFrame", (handle: number) => {
    if (!frames.delete(handle)) {
      cancelDocumentFrame(handle);
    }
  });

  // Runs every queued frame, and the frames those ask for in turn, inside `act`.
  return () => {
    act(() => {
      while (frames.size > 0) {
        const due = [...frames.values()];
        frames.clear();

        for (const callback of due) {
          callback(0);
        }
      }
    });
  };
};

vi.mock("../../headless/providers/studio.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/providers/studio.js")>()),
  // The catalog is a context read rather than a query, so the override belongs to the
  // module that owns the context: on the data package it would name nothing.
  useStudioActivities: () => activityCatalog,
}));

/**
 * enrichSegment adds the stored metrics + the index-ranged surface/way-type/slope
 * analysis the profile renders, so the characteristics row and both bars have data to
 * draw. The fixture's segments are 3-coordinate lines, so the index ranges reference
 * indices 0–2.
 */
const enrichSegment = (segment: ItinerarySegment): ItinerarySegment => ({
  ...segment,
  ascent: 815,
  descent: 0,
  distance: 4200,
  gradient_max: 18,
  gradient_min: -3,
  slope_info: [
    { from_index: 0, to_index: 1, value: 12 },
    { from_index: 1, to_index: 2, value: -4 },
  ],
  surface_info: [{ from_index: 0, to_index: 2, value: "gravel" }],
  speed_info: [],
  way_type_info: [{ from_index: 0, to_index: 2, value: "path" }],
});

const enrichedItinerary: ItineraryWithDetails = {
  ...itineraryFixture,
  segments: itineraryFixture.segments.map(enrichSegment),
};

/** flatSegment is a linestring segment with 2D coordinates, so it carries no elevation. */
const flatSegment: ItinerarySegment = {
  ...itineraryFixture.segments[0],
  geojson: {
    geometries: [
      {
        coordinates: [
          [6, 45],
          [6.01, 45],
        ],
        type: "LineString",
      },
    ],
    type: "GeometryCollection",
  },
  id: "flat-a",
} as ItinerarySegment;

const flatItinerary: ItineraryWithDetails = {
  ...itineraryFixture,
  id: "flat-itin",
  segments: [flatSegment],
  waypoints: [],
};

// The panel loads its itinerary through the host's own useItinerary; the per-test fixture is
// swapped via this mutable handle so each render mounts the itinerary the test wants.
let loadedItinerary: ItineraryWithDetails | null = enrichedItinerary;

/**
 * activityCatalog maps the fixture's immutable activity_id to a real slug, so the
 * panel's activityForId lookup resolves the activity badge + the follow-marker's
 * icon. The lookup reads only id + slug, so the fixture names just those fields.
 */
const activityCatalog: readonly CategoryActivities[] = [
  {
    children: [{ id: itineraryFixture.activity_id, slug: "hiking-and-trail" } as Activity],
    id: "category-foot",
  } as CategoryActivities,
];

const { MountayaStudioHost } = await import("../../host/components/MountayaStudioHost.js");

/**
 * The marker table a host installs: the header's activity badge resolves its silhouette
 * through the seam, and the default carries none.
 */
const markerIcons = createIconProvider({
  markup: { "activity-hiking-and-trail": '<path d="M2 16 L9 3 L16 16 Z" />' },
  name: "test-markers",
  paint: "fill",
});

/**
 * renderPanel mounts the host (which loads the mocked itinerary) over the panel.
 *
 * The viewer defaults to one holding `profile-insights`, so the panel's entitled
 * follow-marker path is active in the render.
 */
const renderPanel = (
  children: ReactNode,
  viewer: StudioViewer = viewerWith({ entitlements: ["profile-insights"] }),
) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MantineProvider>
        <MountayaElementsProvider markerIcons={markerIcons}>
          <MountayaStudioHost data={{ viewer: viewer }} itineraryId={loadedItinerary?.id}>
            {children}
          </MountayaStudioHost>
        </MountayaElementsProvider>
      </MantineProvider>
    </QueryClientProvider>,
  );

test("renders nothing when no itinerary is open", async () => {
  loadedItinerary = null;
  const { ItineraryProfilePanel } = await import("./ItineraryProfilePanel.js");
  const { container } = renderPanel(<ItineraryProfilePanel />);

  expect(container.querySelector(".mtya-profile")).toBeNull();
});

test("invites the first points when the open itinerary has no segments", async () => {
  // A brand-new itinerary and one whose id is simply not set read the same by measurement
  // (both are empty chains), so a panel that leaves on measurement leaves for both, and a
  // reader who has just created an itinerary meets a map with nowhere for the profile to
  // appear. Only the second is "no itinerary in scope"; the first has one, and the profile
  // stays to invite the drawing.
  loadedItinerary = emptyItinerary;
  const { ItineraryProfilePanel } = await import("./ItineraryProfilePanel.js");
  renderPanel(<ItineraryProfilePanel />);

  expect(await screen.findByText("Your elevation profile starts here")).toBeTruthy();
});

test("the empty profile offers the segment list's own add affordance", async () => {
  // The SAME control as the foot of the segment list, not a lookalike: a reader facing an
  // itinerary with no segments is facing two empty surfaces, and both have to offer the one way
  // out of it, with the same engine menu, and the same tooltips when the segment limit or an
  // agent run makes it inert.
  loadedItinerary = emptyItinerary;
  const { ItineraryProfilePanel } = await import("./ItineraryProfilePanel.js");
  renderPanel(<ItineraryProfilePanel />);

  expect(await screen.findByText("Your elevation profile starts here")).toBeTruthy();
  expect(screen.getAllByRole("button", { name: "Add segment" }).length).toBeGreaterThan(0);
});

test("the empty profile drops the activity badge", async () => {
  // The badge labels the figures beside it, and with nothing drawn there are none. Left in, it
  // reads as a header for content that is not there.
  loadedItinerary = emptyItinerary;
  const { ItineraryProfilePanel } = await import("./ItineraryProfilePanel.js");
  const { container } = renderPanel(<ItineraryProfilePanel />);

  expect(await screen.findByText("Your elevation profile starts here")).toBeTruthy();
  expect(container.querySelector(".mtya-activity-badge")).toBeNull();
});

test("renders nothing when the open itinerary has no elevation data", async () => {
  loadedItinerary = flatItinerary;
  const { ItineraryProfilePanel } = await import("./ItineraryProfilePanel.js");
  const { container } = renderPanel(<ItineraryProfilePanel />);

  expect(container.querySelector(".mtya-profile")).toBeNull();
});

test("renders the chart and the characteristics summary for an itinerary with elevation", async () => {
  loadedItinerary = enrichedItinerary;
  const { ItineraryProfilePanel } = await import("./ItineraryProfilePanel.js");
  const { container } = renderPanel(<ItineraryProfilePanel />);

  expect(container.querySelector(".mtya-profile")).toBeTruthy();
  // The characteristics row shows the localized labels for the stored metrics.
  expect(screen.getByText("Distance")).toBeTruthy();
  expect(screen.getByText("Ascent")).toBeTruthy();
  expect(screen.getByText("Altitude")).toBeTruthy();
});

test("the chart renders no x-axis tick labels", async () => {
  // The x-axis still renders (it pins the x domain and reserves a thin baseline),
  // but its ticks are hidden (tick: false + an empty tickFormatter + no tick/axis
  // lines), so a distance label like a "12.6" tick value never appears under the
  // curve. recharts paints tick labels as `.recharts-cartesian-axis-tick-value`
  // text nodes inside the x-axis group; the x-axis emitting none proves the labels
  // are gone while the rest of the chart still drew.
  loadedItinerary = enrichedItinerary;
  const { ItineraryProfilePanel } = await import("./ItineraryProfilePanel.js");
  const { container } = renderPanel(<ItineraryProfilePanel />);

  expect(container.querySelector(".mtya-profile")).toBeTruthy();
  const xAxisTickLabels = container.querySelectorAll(
    ".recharts-xAxis .recharts-cartesian-axis-tick-value",
  );
  expect(xAxisTickLabels).toHaveLength(0);
});

test("a persisted itinerary renders the activity badge in the header, and no itinerary menu", async () => {
  loadedItinerary = enrichedItinerary;
  const { ItineraryProfilePanel } = await import("./ItineraryProfilePanel.js");
  const { container } = renderPanel(<ItineraryProfilePanel />);

  // The activity badge renders at the panel's larger size: its inline custom property
  // carries the 2.25rem badge size the header passes.
  const badge = container.querySelector(".mtya-activity-badge");
  expect(badge).toBeTruthy();

  // The itinerary's one menu stands in its editor's header, so the profile repeats none.
  expect(screen.queryByLabelText("Itinerary actions")).toBeNull();
});

test("renders the surface and way-type bars from the segments' analysis for a viewer with insights", async () => {
  loadedItinerary = enrichedItinerary;
  const { ItineraryProfilePanel } = await import("./ItineraryProfilePanel.js");
  const { container } = renderPanel(<ItineraryProfilePanel />);

  // The surface/way-type bars are an on-hover detail: they stay collapsed until the
  // cursor is over the profile region (the chart, the bars, or the gap between them),
  // so they are absent on mount and reveal once the region is hovered.
  expect(screen.queryByText("Surface")).toBeNull();

  const chartRoot = container.querySelector(".mtya-profile");
  const region = chartRoot?.closest(".mantine-Stack-root");
  if (!chartRoot || !region) {
    throw new Error("expected the elevation chart inside its hover region");
  }

  // The bars reveal through Mantine's Collapse, whose frames run once the hover commits.
  // React derives onMouseEnter from native mouseover.
  const flushFrames = queueFrames();

  fireEvent.mouseOver(chartRoot);
  flushFrames();

  // The bar row captions prove the surface/way-type strips mounted; slope has no
  // bar of its own (the data drives the tooltip dot instead).
  expect(screen.getByText("Surface")).toBeTruthy();
  expect(screen.getByText("Way type")).toBeTruthy();

  // The bands carry their localized value in a hover tooltip rather than a title
  // attribute. The fixture's single gravel surface band fills the whole bar, so
  // hovering it surfaces "Gravel: 100%"; the path way-type band does the same.
  // happy-dom keeps the palette hex as the literal inline backgroundColor.
  const gravelCell = Array.from(container.querySelectorAll<HTMLElement>("div")).find(
    (el) => el.style.backgroundColor === "#d4a574",
  );
  const pathCell = Array.from(container.querySelectorAll<HTMLElement>("div")).find(
    (el) => el.style.backgroundColor === "#22c55e",
  );
  if (!gravelCell || !pathCell) {
    throw new Error("expected the surface and way-type band cells to render");
  }

  // Each band is hovered without leaving the previous one. The leave is incidental to
  // what is asserted (that a band surfaces its own label), and it cannot be driven
  // here: under @mantine/core 9.6 a closed Tooltip in happy-dom never releases, so the
  // NEXT band's tooltip stays shut however long the test waits, and no event pair
  // (mouseOut, pointerLeave) reopens it. Real Chromium is unaffected, checked against
  // 9.5.2 and 9.6.1 directly: hover, leave, hover again all resolve correctly there.
  // Each tooltip opens through a Mantine transition, whose frames run once the hover commits.
  fireEvent.mouseEnter(gravelCell);
  flushFrames();
  expect((await screen.findAllByText("Gravel: 100%")).length).toBeGreaterThan(0);

  fireEvent.mouseEnter(pathCell);
  flushFrames();
  expect((await screen.findAllByText("Path: 100%")).length).toBeGreaterThan(0);
});

test("a viewer without insights sees the chart and the segment chooser but no enrichment bars", async () => {
  // The follow-marker is open to every viewer; the enrichment-derived rows and bars
  // (surface, way type, slope) need `profile-insights`. A viewer without it still gets the
  // chart, the characteristics row, and the compact segment chooser.
  loadedItinerary = enrichedItinerary;
  const { ItineraryProfilePanel } = await import("./ItineraryProfilePanel.js");
  const { container } = renderPanel(<ItineraryProfilePanel />, viewerWith());

  expect(container.querySelector(".mtya-profile")).toBeTruthy();
  // The segment chooser sits in the first row; it carries no visible label (it
  // aligns with the actions menu) but exposes its name via aria-label.
  expect(container.querySelector('[aria-label="Segment"]')).toBeTruthy();
  // The surface and way-type captions are absent because their bars are hidden.
  expect(screen.queryByText("Surface")).toBeNull();
  expect(screen.queryByText("Way type")).toBeNull();
});

/**
 * emptyItinerary is a brand-new itinerary: no segments, no waypoints. It is the state the
 * FIRST segment is drawn from, and the one a measurement-only panel unmounts on.
 */
const emptyItinerary: ItineraryWithDetails = {
  ...itineraryFixture,
  id: "empty-itin",
  segments: [],
  waypoints: [],
};

/**
 * openEditWith mounts the panel, opens a segment edit on the captured store, and seeds the
 * live slot with `segment`. It is the harness the two first-segment cases share: both need an
 * edit OPEN (that is what `pending` reads) over an itinerary with nothing persisted.
 */
const openEditWith = async (segment: ItinerarySegment) => {
  const { ItineraryProfilePanel } = await import("./ItineraryProfilePanel.js");
  const { useUiStore } = await import("../../headless/hooks/useUiStore.js");

  let setLive: ((segment: ItinerarySegment | null) => void) | null = null;
  let beginSegmentEdit: ((begin: { mode: "directions"; segmentId: string }) => void) | null = null;
  const CaptureStoreActions = () => {
    setLive = useUiStore((state) => state.setSegmentEditLiveSegment);
    beginSegmentEdit = useUiStore((state) => state.beginSegmentEdit);

    return null;
  };

  const rendered = renderPanel(
    <>
      <CaptureStoreActions />
      <ItineraryProfilePanel />
    </>,
  );

  if (!setLive || !beginSegmentEdit) {
    throw new Error("the test did not capture the store actions");
  }

  const begin = beginSegmentEdit as unknown as (b: {
    mode: "directions";
    segmentId: string;
  }) => void;
  const live = setLive as unknown as (s: ItinerarySegment | null) => void;
  act(() => {
    begin({ mode: "directions", segmentId: segment.id });
    live(segment);
  });

  return rendered;
};

test("the panel stays mounted while the FIRST segment of a new itinerary is drawn", async () => {
  // A brand-new itinerary's first segment. `projected` is the PERSISTED chain and a brand-new
  // itinerary has none, so a bail on its length would unmount the whole panel the moment
  // drawing starts and keep it unmounted until the edit commits. `segments` (the live chain)
  // already carries the appended draft, which is what the render actually uses.
  //
  // From the SECOND segment onward `projected` is non-empty, which is exactly why the first
  // one is the case asserted.
  loadedItinerary = emptyItinerary;

  const liveSegment: ItinerarySegment = {
    ...enrichSegment(itineraryFixture.segments[0] as ItinerarySegment),
    geojson: {
      geometries: [
        {
          coordinates: [
            [6, 45, 100],
            [6.5, 45.5, 600],
            [7, 46, 999],
          ],
          type: "LineString",
        },
      ],
      type: "GeometryCollection",
    },
    id: "draft-0",
  };

  const { container } = await openEditWith(liveSegment);

  expect(container.querySelector(".mtya-profile")).toBeTruthy();
});

test("the panel invites the first points when nothing has been drawn", async () => {
  // The same frame one guard further down. A from-scratch draft is seeded with a null
  // geojson, so a panel that bailed on `!model.hasElevation` would mount and immediately
  // render nothing: the same disappearance. `pending` holds the frame instead, and the
  // characteristics row fills in as the route resolves.
  //
  // What the held frame SAYS matters too: with no line yet there is no profile to wait for,
  // so it carries the studio's EmptyState inviting the first points rather than an ellipsis
  // promising something that is not coming.
  loadedItinerary = emptyItinerary;

  const draft: ItinerarySegment = {
    ...(itineraryFixture.segments[0] as ItinerarySegment),
    ascent: null,
    descent: null,
    distance: null,
    geojson: null,
    id: "draft-0",
  } as ItinerarySegment;

  await openEditWith(draft);

  expect(screen.getByText("Your elevation profile starts here")).toBeTruthy();
  expect(screen.queryByText("Drawing the elevation profile\u2026")).toBeNull();
});

test("the panel says it is drawing once a line exists without elevation yet", async () => {
  // The other side of the same branch: a line IS on the map and its altitude is still being
  // sampled, so there is a real wait and the wording names it. Swapping the two would tell a
  // reader who has already drawn to start drawing.
  loadedItinerary = emptyItinerary;

  const flat: ItinerarySegment = {
    ...(itineraryFixture.segments[0] as ItinerarySegment),
    ascent: null,
    descent: null,
    // A 2D line: it has length, so something is drawn, but it carries no altitude yet.
    geojson: {
      geometries: [
        {
          coordinates: [
            [6, 45],
            [6.5, 45.5],
          ],
          type: "LineString",
        },
      ],
      type: "GeometryCollection",
    },
    id: "draft-0",
  } as ItinerarySegment;

  await openEditWith(flat);

  expect(screen.getByText("Drawing the elevation profile\u2026")).toBeTruthy();
  expect(screen.queryByText("Your elevation profile starts here")).toBeNull();
});

test("a live edit segment replaces the persisted one so the chart redraws from the in-flight edit", async () => {
  loadedItinerary = enrichedItinerary;
  const { ItineraryProfilePanel } = await import("./ItineraryProfilePanel.js");

  // Pick the first persisted segment and craft a live variant with a different
  // distance + a fresh geometry. The store's segmentEditSession.liveSegment carries
  // this projected segment while an edit is open; ItineraryProfilePanel reads it
  // through the same useUiStore selector and the swap lands inside the model
  // memo.
  const baseSegment = enrichedItinerary.segments[0];
  if (!baseSegment) {
    throw new Error("the enriched fixture must carry at least one segment");
  }

  const liveSegment: ItinerarySegment = {
    ...baseSegment,
    altitude_max: 999,
    altitude_min: 100,
    ascent: 1500,
    descent: 200,
    distance: 12500,
    geojson: {
      geometries: [
        {
          coordinates: [
            [6, 45, 100],
            [6.5, 45.5, 600],
            [7, 46, 999],
          ],
          type: "LineString",
        },
      ],
      type: "GeometryCollection",
    },
  };

  // Mount the panel through the same StudioProvider helper the rest of the
  // ItineraryProfilePanel tests use, then open an edit + seed the live slot via the
  // store the panel reads from. The StudioProvider creates its own UiStore; a
  // tiny passthrough child captures that store so the test can mutate it.
  const { useUiStore } = await import("../../headless/hooks/useUiStore.js");
  let setLive: ((segment: ItinerarySegment | null) => void) | null = null;
  let beginSegmentEdit: ((begin: { mode: "directions"; segmentId: string }) => void) | null = null;
  const CaptureStoreActions = () => {
    setLive = useUiStore((state) => state.setSegmentEditLiveSegment);
    beginSegmentEdit = useUiStore((state) => state.beginSegmentEdit);

    return null;
  };
  const { container } = renderPanel(
    <>
      <CaptureStoreActions />
      <ItineraryProfilePanel />
    </>,
  );

  // Open the edit + write the live segment through the panel's own store.
  if (!setLive || !beginSegmentEdit) {
    throw new Error("the test did not capture the store actions");
  }
  // The cast widens the captured handle to its real type; both selectors are
  // pure action references with a stable identity. The act() wrapper flushes
  // the subscription updates so the assertion sees the redrawn characteristics.
  const begin = beginSegmentEdit as unknown as (b: {
    mode: "directions";
    segmentId: string;
  }) => void;
  const live = setLive as unknown as (segment: ItinerarySegment | null) => void;
  act(() => {
    begin({ mode: "directions", segmentId: liveSegment.id });
    live(liveSegment);
  });

  // The chart paints (the live geometry has elevation), and the characteristics
  // row reflects the live distance: the swapped segment contributes 12500 m
  // and the two unswapped fixture segments contribute 4200 m each, so the
  // aggregate reads "20.9 km" (with a localized non-breaking space). The
  // pre-live aggregate would be "12.6 km", so the assertion proves the swap
  // landed.
  expect(container.querySelector(".mtya-profile")).toBeTruthy();
  expect(screen.getByText(/20[.,]9\s*km/)).toBeTruthy();
});

test("the elevation model recomputes when editDirtyTick bumps even if the segments array stays stable", async () => {
  // Rapid undo/redo and the throttled live-segment writer can leave the segments
  // array reference stable across a mutation that nonetheless changes the
  // model's underlying inputs. editDirtyTick is the monotonic counter the panel
  // subscribes to so the inner model useMemo re-runs anyway. The probe drives
  // the recompute through the same path a live mutation would: it opens an
  // edit so a synthetic liveSegment owns the chain, then mutates the
  // liveSegment's metrics in place (bypassing React's identity-change signal)
  // and bumps the tick. With the tick in the memo deps the recompute reads the
  // mutated metrics and the visible aggregate updates; without the tick the
  // memo holds the pre-mutation value because nothing in its dep array changed.
  loadedItinerary = enrichedItinerary;
  const { ItineraryProfilePanel } = await import("./ItineraryProfilePanel.js");

  const baseSegment = enrichedItinerary.segments[0];
  if (!baseSegment) {
    throw new Error("the enriched fixture must carry at least one segment");
  }

  // The mutable liveSegment lets the test flip its distance after the panel
  // has mounted with the original value. The same reference is fed to
  // setSegmentEditLiveSegment, so the store's liveSegment slot points at the object
  // the test mutates.
  const liveSegment: ItinerarySegment = {
    ...baseSegment,
    altitude_max: 999,
    altitude_min: 100,
    ascent: 1500,
    descent: 200,
    distance: 12500,
    geojson: {
      geometries: [
        {
          coordinates: [
            [6, 45, 100],
            [6.5, 45.5, 600],
            [7, 46, 999],
          ],
          type: "LineString",
        },
      ],
      type: "GeometryCollection",
    },
  };

  const { useUiStore } = await import("../../headless/hooks/useUiStore.js");
  let setLive: ((segment: ItinerarySegment | null) => void) | null = null;
  let beginSegmentEdit: ((begin: { mode: "directions"; segmentId: string }) => void) | null = null;
  let bumpEditDirtyTick: (() => void) | null = null;
  const CaptureActions = () => {
    setLive = useUiStore((state) => state.setSegmentEditLiveSegment);
    beginSegmentEdit = useUiStore((state) => state.beginSegmentEdit);
    bumpEditDirtyTick = useUiStore((state) => state.bumpEditDirtyTick);

    return null;
  };

  renderPanel(
    <>
      <CaptureActions />
      <ItineraryProfilePanel />
    </>,
  );

  await act(() => Promise.resolve());

  if (!setLive || !beginSegmentEdit || !bumpEditDirtyTick) {
    throw new Error("the test did not capture the store actions");
  }
  const begin = beginSegmentEdit as unknown as (b: {
    mode: "directions";
    segmentId: string;
  }) => void;
  const live = setLive as unknown as (segment: ItinerarySegment | null) => void;
  const bump = bumpEditDirtyTick as unknown as () => void;

  // Seed the live slot with the initial liveSegment; the aggregate reflects
  // its 12500 m + the two unswapped fixture segments at 4200 m each.
  act(() => {
    begin({ mode: "directions", segmentId: liveSegment.id });
    live(liveSegment);
  });
  expect(screen.getByText(/20[.,]9\s*km/)).toBeTruthy();

  // Mutate the liveSegment's metrics in place. The store's reference is
  // unchanged, so a re-subscribe sees the same slot value; React's identity
  // check finds no diff. With editDirtyTick in the memo deps the model
  // recomputes anyway when the bump fires.
  liveSegment.distance = 25000;
  act(() => {
    bump();
  });

  // 25000 + 4200 + 4200 = 33400 m → "33.4 km" (with the localized non-breaking
  // space). The pre-bump aggregate would still read "20.9 km" because the
  // segments array reference never changed.
  expect(screen.getByText(/33[.,]4\s*km/)).toBeTruthy();
});

test("removing the segment under edit drops the live ghost so the chart no longer carries the deleted segment", async () => {
  // The live slot owns the projected segment that the chart paints in place of
  // the persisted entry while an edit is open. When the persisted segment goes
  // away under the live slot (a remove dispatched against the segment under
  // edit), the swap-in branch in the panel's inner segments memo loses its
  // anchor and falls through to "append at the tail" instead, painting the
  // deleted segment as a ghost. The store closes the edit session as part of
  // the remove so the live slot clears in the same set(), the inner memo
  // recomputes from the persisted-only base, and the chart drops the ghost.
  loadedItinerary = enrichedItinerary;
  const { ItineraryProfilePanel } = await import("./ItineraryProfilePanel.js");

  const baseSegment = enrichedItinerary.segments[0];
  if (!baseSegment) {
    throw new Error("the enriched fixture must carry at least one segment");
  }

  const liveSegment: ItinerarySegment = {
    ...baseSegment,
    distance: 50000,
  };

  const { useUiStore } = await import("../../headless/hooks/useUiStore.js");
  let setLive: ((segment: ItinerarySegment | null) => void) | null = null;
  let beginSegmentEdit: ((begin: { mode: "directions"; segmentId: string }) => void) | null = null;
  let removeSegment: ((segmentId: string) => void) | null = null;
  const CaptureActions = () => {
    setLive = useUiStore((state) => state.setSegmentEditLiveSegment);
    beginSegmentEdit = useUiStore((state) => state.beginSegmentEdit);
    removeSegment = useUiStore((state) => state.removeSegment);

    return null;
  };

  renderPanel(
    <>
      <CaptureActions />
      <ItineraryProfilePanel />
    </>,
  );

  await act(() => Promise.resolve());

  if (!setLive || !beginSegmentEdit || !removeSegment) {
    throw new Error("the test did not capture the store actions");
  }
  const begin = beginSegmentEdit as unknown as (b: {
    mode: "directions";
    segmentId: string;
  }) => void;
  const live = setLive as unknown as (segment: ItinerarySegment | null) => void;
  const remove = removeSegment as unknown as (segmentId: string) => void;

  act(() => {
    begin({ mode: "directions", segmentId: baseSegment.id });
    live(liveSegment);
  });
  // With the live slot armed and the live distance at 50000, the aggregate is
  // 50000 + 4200 + 4200 = 58400 m → "58.4 km".
  expect(screen.getByText(/58[.,]4\s*km/)).toBeTruthy();

  act(() => {
    remove(baseSegment.id);
  });

  // The persisted-only chain is the two remaining fixture segments: 4200 + 4200
  // = 8400 m → "8.4 km". A store that left the ghost in the live slot would make the
  // swap-in branch miss its id and the tail-append branch fire, and the aggregate would
  // still reflect the 50000 m ghost ("58.4 km").
  expect(screen.getByText(/8[.,]4\s*km/)).toBeTruthy();
});

/**
 * line3d builds a 3D LineString with the given distance baked into its altitude
 * spread, so a draft preview's profile renders (the chart needs elevation) and the
 * test can tell two drafts apart by their aggregate distance.
 */
const line3d = (lng: number): { coordinates: number[][]; type: "LineString" } => ({
  coordinates: [
    [lng, 45, 100],
    [lng + 0.5, 45.5, 600],
    [lng + 1, 46, 999],
  ],
  type: "LineString",
});

/**
 * suggestDraft builds a started-from suggest draft carrying one directions segment
 * (id "0") at the given distance, the shape the suggest start-from seeds. Its 3D
 * geometry makes the preview profile render so the live-follow swap is observable.
 */
const suggestDraft = (distanceMeters: number, lng: number): ItineraryDraft =>
  routedDraft({
    activityId: itineraryFixture.activity_id,
    analysis: null,
    color: "#1c7ed6",
    distanceMeters,
    durationSeconds: 1800,
    elevation: {
      altitudeMax: 999,
      altitudeMin: 100,
      ascent: 700,
      descent: 200,
      gradientMax: 14,
      gradientMin: -6,
    },
    name: "Suggested leg",
    routedGeometry: line3d(lng),
    vias: [
      [lng, 45],
      [lng + 1, 46],
    ],
  });

test("a preview draft live-follows the directions edit, swapping in the live segment", async () => {
  // A started-from suggestion is the active draft, so useItineraryView renders it
  // as a preview. The preview chain honors the live slot, so opening an edit + writing
  // a live segment for the draft segment id ("0") makes the preview profile track the
  // routed drag.
  loadedItinerary = null;
  const { ItineraryProfilePanel } = await import("./ItineraryProfilePanel.js");

  const { useUiStore } = await import("../../headless/hooks/useUiStore.js");
  let openSuggest: (() => void) | null = null;
  let showSurface: ((content: "suggest") => void) | null = null;
  let setSuggestDraft: ((draft: ItineraryDraft | null) => void) | null = null;
  let setLive: ((segment: ItinerarySegment | null) => void) | null = null;
  let beginSegmentEdit: ((begin: { mode: "directions"; segmentId: string }) => void) | null = null;
  const CaptureActions = () => {
    openSuggest = useUiStore((state) => state.openSuggest);
    showSurface = useUiStore((state) => state.setOpenContent);
    setSuggestDraft = useUiStore((state) => state.setSuggestDraft);
    setLive = useUiStore((state) => state.setSegmentEditLiveSegment);
    beginSegmentEdit = useUiStore((state) => state.beginSegmentEdit);

    return null;
  };

  renderPanel(
    <>
      <CaptureActions />
      <ItineraryProfilePanel />
    </>,
  );

  await act(() => Promise.resolve());

  if (!openSuggest || !setSuggestDraft || !setLive || !beginSegmentEdit) {
    throw new Error("the test did not capture the store actions");
  }
  const openSession = openSuggest as unknown as () => void;
  const show = showSurface as unknown as ((content: "suggest") => void) | null;
  // A staged draft answers for the panel while its surface shows.
  const open = (): void => {
    openSession();
    show?.("suggest");
  };
  const setDraft = setSuggestDraft as unknown as (draft: ItineraryDraft | null) => void;
  const begin = beginSegmentEdit as unknown as (b: {
    mode: "directions";
    segmentId: string;
  }) => void;
  const live = setLive as unknown as (segment: ItinerarySegment | null) => void;

  // Open the suggest shell and seed a started-from draft at 6000 m: the preview
  // profile renders the draft segment, so the aggregate reads "6 km".
  act(() => {
    open();
    setDraft(suggestDraft(6000, 6));
  });
  expect(screen.getByText(/6\s*km/)).toBeTruthy();

  // Open an edit on the draft segment ("0") and write a live segment at 18000 m;
  // the preview chain swaps it in (matching id), so the aggregate flips to
  // "18 km": the live-follow the directions drag drives. The live segment carries
  // the draft segment's id ("0") and a 3D geometry so the swap lands and the chart
  // redraws.
  const liveSegment: ItinerarySegment = {
    altitude_max: 999,
    altitude_min: 100,
    ascent: 1500,
    color: "#1c7ed6",
    created_at: new Date(0),
    created_by: { id: "" },
    descent: 200,
    description: null,
    distance: 18000,
    duration: 3600,
    geojson: { geometries: [line3d(7)], type: "GeometryCollection" },
    gradient_max: 14,
    gradient_min: -6,
    group_id: null,
    id: "0",
    itinerary_id: "",
    mode: "directions",
    name: "Suggested leg",
    position: 0,
    revision: 0,
    road_access_info: null,
    slope_info: [],
    speed: null,
    start_at: null,
    steps: [],
    surface_info: [],
    trail_difficulty_info: [],
    speed_info: [],
    way_type_info: [],
  };
  act(() => {
    begin({ mode: "directions", segmentId: "0" });
    live(liveSegment);
  });
  expect(screen.getByText(/18\s*km/)).toBeTruthy();
});

test("a preview draft with no open edit is a no-op (the live swap leaves the source unchanged)", async () => {
  // Without an open edit the live slot is null, so substituteLiveSegment returns
  // the preview chain unchanged: the draft preview plots its own static geometry.
  loadedItinerary = null;
  const { ItineraryProfilePanel } = await import("./ItineraryProfilePanel.js");

  const { useUiStore } = await import("../../headless/hooks/useUiStore.js");
  let openSuggest: (() => void) | null = null;
  let showSurface: ((content: "suggest") => void) | null = null;
  let setSuggestDraft: ((draft: ItineraryDraft | null) => void) | null = null;
  const CaptureActions = () => {
    openSuggest = useUiStore((state) => state.openSuggest);
    showSurface = useUiStore((state) => state.setOpenContent);
    setSuggestDraft = useUiStore((state) => state.setSuggestDraft);

    return null;
  };

  renderPanel(
    <>
      <CaptureActions />
      <ItineraryProfilePanel />
    </>,
  );

  await act(() => Promise.resolve());

  if (!openSuggest || !setSuggestDraft) {
    throw new Error("the test did not capture the store actions");
  }
  const openSession = openSuggest as unknown as () => void;
  const show = showSurface as unknown as ((content: "suggest") => void) | null;
  // A staged draft answers for the panel while its surface shows.
  const open = (): void => {
    openSession();
    show?.("suggest");
  };
  const setDraft = setSuggestDraft as unknown as (draft: ItineraryDraft | null) => void;

  // Seed a 6000 m draft with NO edit open: the chart paints the draft's own
  // distance, proving the null live slot is a no-op.
  act(() => {
    open();
    setDraft(suggestDraft(6000, 6));
  });
  expect(screen.getByText(/6\s*km/)).toBeTruthy();
});

test("the follow-marker is cleared when the panel goes away under the pointer", async () => {
  // The chart reports a leave when it unmounts with its cursor on a point, and the panel
  // writes that leave: a marker with no chart under it would stay on the map.
  loadedItinerary = enrichedItinerary;
  const { ItineraryProfilePanel } = await import("./ItineraryProfilePanel.js");
  const { useStudioHostRegistry } = await import("../../host/providers/hostRegistry.js");

  // The host's own bus, handed out of the tree so the case can spy on it.
  const handle: { bus: ReturnType<typeof useStudioHostRegistry>["bus"] | null } = { bus: null };
  const CaptureBus = () => {
    handle.bus = useStudioHostRegistry().bus;

    return null;
  };

  const view = renderPanel(
    <>
      <CaptureBus />
      <ItineraryProfilePanel />
    </>,
  );
  if (handle.bus === null) {
    throw new Error("the test did not capture the bus");
  }

  const dispatch = vi.spyOn(handle.bus, "dispatch");
  const markerWrites = (): unknown[] =>
    dispatch.mock.calls
      .filter(([, name]) => name === "studio.itinerary.profileMarker.set")
      .map(([, , input]) => input);

  const [slice] = Array.from(document.querySelectorAll(".mtya-profile-hit"));
  if (!slice) {
    throw new Error("expected the chart's hit layer");
  }

  fireEvent.pointerMove(slice);
  expect(markerWrites()).toHaveLength(1);
  expect(markerWrites()[0]).toMatchObject({ lngLat: expect.any(Array) });

  view.unmount();

  expect(markerWrites().at(-1)).toEqual({ icon: null, lngLat: null });
});

test("the reader's pace re-times the snapshot the panel is handed", async () => {
  // A preview authenticates as the owner, so a re-time that names no surface re-times the
  // draft, and the total under the published profile differs from the one a visitor is shown.
  loadedItinerary = enrichedItinerary;
  const configure = vi.spyOn(ItineraryPaceEngine.prototype, "configure");
  const { ItineraryProfilePanel } = await import("./ItineraryProfilePanel.js");

  try {
    renderPanel(<ItineraryProfilePanel embedded showPaceControl surface="published" />);

    await waitFor(() =>
      expect(configure).toHaveBeenCalledWith(
        expect.objectContaining({ itineraryId: enrichedItinerary.id, surface: "published" }),
      ),
    );
    // The control: no question of this mount ever named another surface.
    expect(configure.mock.calls.every(([config]) => config.surface === "published")).toBe(true);

    // Omitted, no surface is named, and the credential decides.
    cleanup();
    configure.mockClear();
    renderPanel(<ItineraryProfilePanel embedded showPaceControl />);

    await waitFor(() =>
      expect(configure).toHaveBeenCalledWith(
        expect.objectContaining({ itineraryId: enrichedItinerary.id, surface: undefined }),
      ),
    );
    expect(configure.mock.calls.every(([config]) => config.surface === undefined)).toBe(true);

    // A panel offering no pace control asks about no itinerary, whatever surface it is handed.
    cleanup();
    configure.mockClear();
    renderPanel(<ItineraryProfilePanel embedded surface="published" />);

    await waitFor(() => expect(configure).toHaveBeenCalled());
    expect(configure.mock.calls.every(([config]) => config.itineraryId === null)).toBe(true);
  } finally {
    configure.mockRestore();
  }
});
