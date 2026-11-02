// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { ActivitySlug, ItinerarySegment, SpeedInfo } from "@mountaya/client";
import { createIconProvider } from "@mountaya/elements/icons";
import type { UnitFormatOptions } from "@mountaya/elements/profile";
import type { MapLanguage } from "@mountaya/elements/style";
import { MountayaElementsProvider } from "@mountaya/elements-react";
import type { StudioViewer } from "@mountaya/studio";

import { elementTranslations, studioTranslations } from "../../../test/studioLanguages.js";
import type { SegmentOption } from "../../segments/components/SegmentSelect.js";
import { itineraryFixture, makeLineSegment } from "../../testing/itinerary.js";
import { viewerWith } from "../../testing/viewer.js";

// globals:false in the vitest config, so cleanup is registered explicitly.
afterEach(cleanup);

/**
 * The host resolves its client, its cache and its activity catalog through the data family,
 * and dispatches studio.itinerary.activate on mount. None of the three is what this suite is
 * about (the tests drive the profile's props directly rather than the store), so the package
 * is stubbed at its own specifier, and the undefined itinerary keeps the activation a no-op.
 */
vi.mock("@mountaya/client-react", async () => {
  const actual =
    await vi.importActual<typeof import("@mountaya/client-react")>("@mountaya/client-react");

  return {
    ...actual,
    useActivities: () => ({ data: [] }),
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
  };
});

vi.mock("../../headless/providers/studio.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/providers/studio.js")>()),
  // The catalog is a context read rather than a query, so the override belongs to the
  // module that owns the context: on the data package it would name nothing.
  useStudioActivities: () => [],
}));

const { MountayaStudioHost } = await import("../../host/components/MountayaStudioHost.js");
const { StudioItineraryProfile } = await import("./StudioItineraryProfile.js");

/**
 * stubBrowserApis installs the matchMedia + ResizeObserver globals Mantine's responsive
 * props and its ScrollArea rely on. Nothing here is for the chart: the curve is drawn in a
 * stretched unit space and never measures itself, which is exactly why it renders correctly
 * under a DOM that reports every element as zero-sized.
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

const metricFormat: UnitFormatOptions = {
  language: "en",
  length: "metric",
  pace: "per-time",
  slope: "degrees",
  temperature: "celsius",
};

/**
 * enrichSegment adds the stored metrics + the index-ranged surface/way-type/slope
 * analysis the profile's two bars render, so both strips have data to show. The
 * trail-difficulty analysis rides along even though no bar draws it: it feeds the
 * hover readout's grade cell, and carrying it here is what lets the analysis stack
 * assert it stays a pair rather than passing for want of data. The fixture's
 * segments are 3-coordinate lines, so the index ranges reference indices 0–2.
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
  trail_difficulty_info: [{ from_index: 0, to_index: 2, value: "mountain-hiking" }],
  way_type_info: [{ from_index: 0, to_index: 2, value: "path" }],
});

const segments: ItinerarySegment[] = itineraryFixture.segments.map(enrichSegment);

const segmentOptions: SegmentOption[] = segments.map((segment) => ({
  label: segment.name,
  value: segment.id,
}));
vi.mock("../../cache/hooks/useStudioCache.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../cache/hooks/useStudioCache.js")>()),
  useStudioCache: () => ({ get: () => undefined, invalidate: () => {}, set: () => {} }),
}));

const ACTIVITY_SLUG = "hiking-and-trail" as ActivitySlug;

/**
 * The silhouette the characteristics row's activity badge draws.
 *
 * The artwork is a consumer's vocabulary rather than something this package ships, so a badge
 * with no installed marker renders nothing at all, which is what makes the badge assertion
 * below depend on this set existing rather than on the row's markup.
 */
const markerIcons = createIconProvider({
  markup: { [`activity-${ACTIVITY_SLUG}`]: '<path d="M2 16 L9 3 L16 16 Z" />' },
  name: "test-markers",
  paint: "fill",
});

const inert = () => undefined;

/** The props a case states over the mount's defaults. */
type ProfileOverrides = Partial<{
  collapsed: boolean;
  embedded: boolean;
  withInsights: boolean;
  published: boolean;
  segmentCount: number;
  segmentOptions: SegmentOption[];
  segments: ItinerarySegment[];
  onPaceKmhChange: (speedKmh: number | null) => void;
  paceKmh: number | null;
  paceSegments: ReadonlyMap<string, { duration: number | null; speed_info: SpeedInfo[] | null }>;
  showAnalysis: boolean;
  showCharacteristics: boolean;
  showElevation: boolean;
  showPaceControl: boolean;
}>;

/**
 * profileTree is the tree renderProfile mounts. A case that renders it again under other props
 * hands the same client and viewer each time, so the mount is the same one.
 */
const profileTree = (
  props: ProfileOverrides,
  viewer: StudioViewer,
  language: MapLanguage,
  client: QueryClient,
) => (
  <QueryClientProvider client={client}>
    <MantineProvider>
      {/*
        The language is stated at the mount rather than inferred: the profile reads
        `useStudioStrings`, so a French assertion depends on this value and on nothing else,
        and the dependency is visible at the call rather than three providers up.
      */}
      <MountayaElementsProvider
        language={language}
        markerIcons={markerIcons}
        translations={elementTranslations}
      >
        <MountayaStudioHost
          data={{ viewer: viewer }}
          i18n={{ language: language, studioTranslations }}
          itineraryId={itineraryFixture.id}
        >
          <StudioItineraryProfile
            activitySlug={ACTIVITY_SLUG}
            itineraryId={itineraryFixture.id}
            onHover={inert}
            onSegmentSelect={inert}
            onWaypointSelect={inert}
            organizationId={itineraryFixture.organization_id}
            published={false}
            segmentCount={segments.length}
            segmentOptions={segmentOptions}
            segments={segments}
            selectedSegmentId={null}
            unitFormat={metricFormat}
            waypoints={itineraryFixture.waypoints}
            withInsights
            {...props}
          />
        </MountayaStudioHost>
      </MountayaElementsProvider>
    </MantineProvider>
  </QueryClientProvider>
);

/**
 * renderProfile mounts the pure StudioItineraryProfile under the theme + copy + studio
 * providers (the header's actions menu dispatches) with an active itinerary
 * carrying elevation + analysis data. withInsights defaults to true so the analysis section
 * is eligible; the section flags are the props under test, and each defaults to true,
 * matching the in-app studio mount that passes none.
 *
 * The viewer defaults to an entitled one, so the analysis section is eligible for the cases
 * that do not state their own reader.
 */
const renderProfile = (
  props: ProfileOverrides = {},
  viewer: StudioViewer = viewerWith({ entitlements: ["profile-insights"] }),
  language: MapLanguage = "en",
) => render(profileTree(props, viewer, language, new QueryClient()));

test("renders the always-on sections by default; the analysis bars are hover-gated", () => {
  const { container } = renderProfile();

  // Characteristics row: the activity badge, the segment chooser, and the itinerary actions
  // menu all mount.
  expect(container.querySelector(".mtya-activity-badge")).toBeTruthy();
  expect(container.querySelector('[aria-label="Segment"]')).toBeTruthy();
  expect(screen.getByLabelText("Itinerary actions")).toBeTruthy();

  // Elevation: the chart commits its SVG root.
  expect(container.querySelector(".mtya-profile")).toBeTruthy();

  // Characteristics: the key-figures strip shows its localized stat labels.
  expect(screen.getByText("Distance")).toBeTruthy();
  expect(screen.getByText("Ascent")).toBeTruthy();

  // Analysis: the surface + way-type bars are an on-hover detail on both surfaces, so
  // with no cursor over the profile region they stay collapsed until hovered (the reveal
  // is asserted in the hover test below).
  expect(screen.queryByText("Surface")).toBeNull();
  expect(screen.queryByText("Way type")).toBeNull();
});

test("focus inside the profile region reveals the analysis bars, as a hover does", () => {
  // The chart keeps a keyboard path, and a reader on it has no pointer to hover with: the
  // bars would otherwise never be reached from the keyboard.
  renderProfile();
  expect(screen.queryByText("Surface")).toBeNull();

  const chart = screen.getByRole("slider", { name: "Elevation along the itinerary" });
  const flushFrames = queueFrames();

  // A focus the browser shows, which happy-dom answers for every focused element.
  act(() => chart.focus());
  flushFrames();

  expect(screen.getByText("Way type")).toBeTruthy();
  expect(screen.getByText("Surface")).toBeTruthy();

  // Focus that leaves the region takes the reveal with it.
  fireEvent.focusOut(chart, { relatedTarget: document.body });
  flushFrames();

  expect(screen.queryByText("Surface")).toBeNull();
});

/**
 * pressFocused makes an element answer `:focus-visible` as a browser does once a pointer press
 * has focused it: with no. happy-dom answers yes for every focused element, the keyboard's
 * case, and the answer is handed back so a case can say when the keyboard takes over.
 */
const pressFocused = (element: HTMLElement): { shown: boolean } => {
  const answer = { shown: false };
  const matches = element.matches.bind(element);
  vi.spyOn(element, "matches").mockImplementation((selector) =>
    selector === ":focus-visible" ? answer.shown : matches(selector),
  );

  return answer;
};

test("a pointer press on the chart reveals nothing by its focus", () => {
  // A press focuses the chart, a slider with a tab stop, and the browser shows no focus for it.
  // The pointer reveals the bars while it is over the region, and nothing holds them open once
  // it has left.
  renderProfile();
  const chart = screen.getByRole("slider", { name: "Elevation along the itinerary" });
  const flushFrames = queueFrames();
  pressFocused(chart);

  act(() => chart.focus());
  flushFrames();

  expect(screen.queryByText("Surface")).toBeNull();
});

test("a key pressed on a chart the pointer focused reveals the bars", () => {
  // The browser shows the focus from the first key on, and reports no focus event for it.
  renderProfile();
  const chart = screen.getByRole("slider", { name: "Elevation along the itinerary" });
  const flushFrames = queueFrames();
  const focus = pressFocused(chart);

  act(() => chart.focus());
  flushFrames();
  expect(screen.queryByText("Surface")).toBeNull();

  // A key that scrubs nothing, so the one "Surface" on screen is the bar's.
  focus.shown = true;
  fireEvent.keyDown(chart, { key: "Shift" });
  flushFrames();

  expect(screen.getByText("Surface")).toBeTruthy();
});

test("a chart that goes away while it holds focus takes the reveal with it", () => {
  // A floating panel collapses the profile to its characteristics row, which unmounts the
  // chart, and an element that unmounts while it holds focus reports no blur. Once the panel
  // closes, nothing in the region holds focus and no pointer is over it.
  const client = new QueryClient();
  const viewer = viewerWith({ entitlements: ["profile-insights"] });
  const view = render(profileTree({}, viewer, "en", client));
  const flushFrames = queueFrames();

  act(() => screen.getByRole("slider", { name: "Elevation along the itinerary" }).focus());
  flushFrames();
  expect(screen.getByText("Surface")).toBeTruthy();

  view.rerender(profileTree({ collapsed: true }, viewer, "en", client));
  flushFrames();
  expect(view.container.querySelector(".mtya-profile")).toBeNull();

  view.rerender(profileTree({ collapsed: false }, viewer, "en", client));
  flushFrames();

  expect(view.container.querySelector(".mtya-profile")).toBeTruthy();
  expect(screen.queryByText("Surface")).toBeNull();
});

test("a chart that keeps its focus through a collapse keeps the reveal", () => {
  // With no characteristics row to shrink to, a floating panel collapses the bars alone and
  // the chart stays mounted, so the reader on it is still on it when the panel closes.
  const client = new QueryClient();
  const viewer = viewerWith({ entitlements: ["profile-insights"] });
  const view = render(profileTree({ showCharacteristics: false }, viewer, "en", client));
  const flushFrames = queueFrames();

  act(() => {
    screen.getByRole("slider", { name: "Elevation along the itinerary" }).focus();
  });
  flushFrames();
  expect(screen.getByText("Surface")).toBeTruthy();

  view.rerender(profileTree({ collapsed: true, showCharacteristics: false }, viewer, "en", client));
  flushFrames();
  expect(screen.queryByText("Surface")).toBeNull();

  view.rerender(
    profileTree({ collapsed: false, showCharacteristics: false }, viewer, "en", client),
  );
  flushFrames();

  expect(screen.getByText("Surface")).toBeTruthy();
});

test("a region that goes away with its elevation takes the reveal with it", () => {
  // A route that carries no elevation drops the whole panel, and the chart that held focus
  // unmounts with it, reporting no blur. Once the elevation is back, nothing in the region
  // holds focus and no pointer is over it.
  const client = new QueryClient();
  const viewer = viewerWith({ entitlements: ["profile-insights"] });
  const view = render(profileTree({}, viewer, "en", client));
  const flushFrames = queueFrames();

  act(() => screen.getByRole("slider", { name: "Elevation along the itinerary" }).focus());
  flushFrames();
  expect(screen.getByText("Surface")).toBeTruthy();

  // The same chain over positions of two members: no leg carries an altitude.
  const flat = segments.map((segment, index) =>
    enrichSegment(
      makeLineSegment({
        color: "#3b82f6",
        coordinates: [
          [6.86 + index / 100, 45.83],
          [6.87 + index / 100, 45.84],
          [6.88 + index / 100, 45.85],
        ],
        id: segment.id,
        name: segment.name,
      }),
    ),
  );

  view.rerender(profileTree({ segments: flat }, viewer, "en", client));
  flushFrames();
  expect(view.container.querySelector(".mtya-profile")).toBeNull();

  view.rerender(profileTree({}, viewer, "en", client));
  flushFrames();

  expect(view.container.querySelector(".mtya-profile")).toBeTruthy();
  expect(screen.queryByText("Surface")).toBeNull();
});

test("the in-app studio reveals the analysis bars while the profile region is hovered", () => {
  // The analysis hover-reveal applies in the in-app studio exactly as on the embed: the
  // surface/way-type bars are hidden until the cursor is over the profile region, then
  // reveal with the same Collapse animation. A viewer holding `profile-insights` is eligible
  // for the bars (the withInsights enrichment gate), so the only thing keeping them hidden
  // here is the hover.
  const { container } = renderProfile();

  // Hidden until the region is hovered.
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

  // The way-type bar renders before the surface bar in the analysis stack (matching the
  // readout row order): DOCUMENT_POSITION_FOLLOWING is set when the surface bar follows
  // the way-type bar in document order.
  const waytype = screen.getByText("Way type");
  const surface = screen.getByText("Surface");
  expect(waytype).toBeTruthy();
  expect(surface).toBeTruthy();
  expect(waytype.compareDocumentPosition(surface) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

test("the analysis stack is the way-type and surface pair, even on graded ground", () => {
  // The analysis section carries exactly two strips. Every fixture segment is graded
  // (trail_difficulty_info is set), so a third row would appear here if one were drawn:
  // the grade belongs to the hover readout, which states it as a scale code, and never
  // to a colored band of its own.
  const { container } = renderProfile();

  const chartRoot = container.querySelector(".mtya-profile");
  const region = chartRoot?.closest(".mantine-Stack-root");
  if (!chartRoot || !region) {
    throw new Error("expected the elevation chart inside its hover region");
  }

  // The bars reveal through Mantine's Collapse, whose frames run once the hover commits.
  const flushFrames = queueFrames();

  fireEvent.mouseOver(chartRoot);
  flushFrames();

  const analysisStack = screen.getByText("Surface").closest(".mantine-Group-root")?.parentElement;
  if (!analysisStack) {
    throw new Error("expected the surface bar inside the analysis stack");
  }

  expect(analysisStack.children.length).toBe(2);
});

test("in French the way-type analysis bar shows the short 'Voie' legend", () => {
  // The analysis bar reads the shortened profile.waytypeLegend key ("Voie" in
  // French), distinct from the cursor readout's full "Type de voie"
  // (profile.waytypeLabel). English renders both keys as "Way type", so French is the
  // only place the split is observable; using the full-label key here would render
  // "Type de voie" and this exact-text lookup would miss.
  const { container } = renderProfile({}, viewerWith({ entitlements: ["profile-insights"] }), "fr");

  const chartRoot = container.querySelector(".mtya-profile");
  const region = chartRoot?.closest(".mantine-Stack-root");
  if (!chartRoot || !region) {
    throw new Error("expected the elevation chart inside its hover region");
  }

  // The bar reveals through Mantine's Collapse, whose frames run once the hover commits.
  const flushFrames = queueFrames();

  fireEvent.mouseOver(chartRoot);
  flushFrames();

  expect(screen.getByText("Voie")).toBeTruthy();
});

test("hides only the elevation chart when showElevation is false", () => {
  const { container } = renderProfile({ showElevation: false });

  // The chart root is gone.
  expect(container.querySelector(".mtya-profile")).toBeNull();

  // The characteristics row (segment chooser + stats) and the analysis bars stay.
  expect(container.querySelector('[aria-label="Segment"]')).toBeTruthy();
  expect(screen.getByText("Distance")).toBeTruthy();
  expect(screen.getByText("Surface")).toBeTruthy();
});

test("showCharacteristics false drops the whole first row (activity icon and stats included)", () => {
  const { container } = renderProfile({ showCharacteristics: false });

  // The first row is the characteristics row: the activity badge plus the key-figures
  // summary plus the segment chooser plus the actions menu. With characteristics off the
  // whole row drops, so the activity icon and the stat labels are both gone.
  expect(container.querySelector('[style*="2.25rem"]')).toBeNull();
  expect(screen.queryByText("Distance")).toBeNull();
  expect(screen.queryByText("Ascent")).toBeNull();
  expect(container.querySelector('[aria-label="Segment"]')).toBeNull();
  expect(screen.queryByLabelText("Itinerary actions")).toBeNull();

  // The chart still renders, so the panel is not empty (the analysis bars are hover-gated
  // and stay collapsed until the profile is hovered).
  expect(container.querySelector(".mtya-profile")).toBeTruthy();
  expect(screen.queryByText("Surface")).toBeNull();
});

test("hides only the analysis bars when showAnalysis is false", () => {
  const { container } = renderProfile({ showAnalysis: false });

  // The surface + way-type captions are gone.
  expect(screen.queryByText("Surface")).toBeNull();
  expect(screen.queryByText("Way type")).toBeNull();

  // The characteristics row, the chart, and the stats stay.
  expect(container.querySelector('[aria-label="Segment"]')).toBeTruthy();
  expect(container.querySelector(".mtya-profile")).toBeTruthy();
  expect(screen.getByText("Distance")).toBeTruthy();
});

test("showAnalysis gates the section independently of the withInsights enrichment gate", () => {
  // A viewer without insights never sees the analysis bars even with showAnalysis true: the
  // withInsights gate hides the enrichment-derived surface/way-type rows. The two gates are
  // orthogonal: showAnalysis decides whether the section exists, withInsights decides
  // whether its enrichment rows are visible to this viewer.
  const { container } = renderProfile({ withInsights: false, showAnalysis: true }, viewerWith());

  // The chart and characteristics render for that viewer; the analysis bars do not.
  expect(container.querySelector(".mtya-profile")).toBeTruthy();
  expect(screen.getByText("Distance")).toBeTruthy();
  expect(screen.queryByText("Surface")).toBeNull();
  expect(screen.queryByText("Way type")).toBeNull();
});

test("embed mode renders no three-dot actions menu beside the segment chooser", () => {
  const { container } = renderProfile({ embedded: true });

  // The public embed shows no owner-only actions menu (its download lives in a top-right
  // map control, not in the profile header); the segment chooser stands alone.
  expect(screen.queryByLabelText("Itinerary actions")).toBeNull();
  expect(container.querySelector('[aria-label="Segment"]')).toBeTruthy();
});

test("the actions menu offers Unpublish for a published itinerary, exactly as the sidenav does", async () => {
  // The profile mounts the SHARED itinerary menu, and the menu renders no item it cannot
  // answer for, so the profile has to answer the publication question: otherwise the one
  // verb that withdraws the published copy would be missing from the surface a reader is
  // most likely looking at.
  renderProfile({ published: true });

  fireEvent.click(screen.getByRole("button", { name: "Itinerary actions" }));
  const labels = (await screen.findAllByRole("menuitem")).map((item) => item.textContent);

  expect(labels).toContain("Unpublish itinerary");
});

test("a DRAFT still offers no Unpublish: there is nothing to withdraw", async () => {
  renderProfile({ published: false });

  fireEvent.click(screen.getByRole("button", { name: "Itinerary actions" }));
  const labels = (await screen.findAllByRole("menuitem")).map((item) => item.textContent);

  expect(labels).not.toContain("Unpublish itinerary");
  // The rest of the menu is untouched: this gates one item, not the band around it.
  expect(labels).toContain("Delete itinerary");
});

test("embed mode hover-gates the analysis bars (hidden until the profile is hovered)", () => {
  // On the embed the surface/way-type bars are an on-hover detail: with no cursor over
  // the profile region they collapse away (the in-app studio hover-gates them the same
  // way). The viewer-withInsights gate is still dropped here, and the publisher's showAnalysis
  // decides whether they can appear at all, but without a hover they stay hidden.
  renderProfile({ embedded: true, withInsights: false, showAnalysis: true }, viewerWith());

  expect(screen.queryByText("Surface")).toBeNull();
  expect(screen.queryByText("Way type")).toBeNull();
});

test("embed reveals the analysis bars while the profile region is hovered, and the reveal survives leaving the chart", () => {
  // The bars are revealed off a hover over the whole profile region (the chart wrapped
  // with the bars), not the chart alone, so the reveal does not oscillate as the cursor
  // crosses the gap from the chart onto the bars. The publisher's showAnalysis decides
  // whether they can appear; the viewer-withInsights gate is dropped on the embed.
  const { container } = renderProfile(
    { embedded: true, withInsights: false, showAnalysis: true },
    viewerWith(),
  );

  // Hidden until the region is hovered.
  expect(screen.queryByText("Surface")).toBeNull();

  // The chart sits inside the region wrapper (a Stack that also holds the bars).
  // Entering the region (here via the chart) reveals the surface + way-type bars.
  const chartRoot = container.querySelector(".mtya-profile");
  const region = chartRoot?.closest(".mantine-Stack-root");
  if (!chartRoot || !region) {
    throw new Error("expected the elevation chart inside its hover region");
  }

  // The bars reveal through Mantine's Collapse, whose frames run once the hover commits.
  // React derives onMouseEnter from native mouseover, so the hover is driven with
  // mouseOver/mouseOut.
  const flushFrames = queueFrames();

  fireEvent.mouseOver(chartRoot);
  flushFrames();
  expect(screen.getByText("Surface")).toBeTruthy();
  expect(screen.getByText("Way type")).toBeTruthy();

  // Moving off the chart toward the bars, its destination still inside the region,
  // does NOT collapse them: the chart body's own leave fires (clearing the cursor line),
  // but the region wrapper's leave never runs (relatedTarget is inside it), so the reveal
  // holds instead of flickering as the cursor crosses from the chart onto the bars.
  const chartBody = chartRoot.parentElement;
  if (chartBody) {
    fireEvent.mouseOut(chartBody, { relatedTarget: region });
  }

  expect(screen.getByText("Surface")).toBeTruthy();
  expect(screen.getByText("Way type")).toBeTruthy();
});

test("embed mode with analysis off hides the bars even though the viewer-withInsights gate is dropped", () => {
  renderProfile({ embedded: true, withInsights: false, showAnalysis: false }, viewerWith());

  expect(screen.queryByText("Surface")).toBeNull();
  expect(screen.queryByText("Way type")).toBeNull();
});

test("the segment chooser is hidden for a single-segment itinerary", () => {
  // A single-segment route has nothing to choose between, so the picker is suppressed
  // as the export dialog's chooser is. The chart and characteristics still
  // render.
  const oneSegment = segments.slice(0, 1);
  const oneOption = segmentOptions.slice(0, 1);
  const { container } = renderProfile({ segmentOptions: oneOption, segments: oneSegment });

  expect(container.querySelector('[aria-label="Segment"]')).toBeNull();
  expect(container.querySelector(".mtya-profile")).toBeTruthy();
  expect(screen.getByText("Distance")).toBeTruthy();
});

test("the segment chooser shows for a multi-segment itinerary", () => {
  // The default fixture carries multiple segments, so the chooser is offered.
  const { container } = renderProfile();

  expect(container.querySelector('[aria-label="Segment"]')).toBeTruthy();
});

test("embed collapses to the characteristics row when a floating panel is open", () => {
  // With a panel open over the embed, the docked profile shrinks to its characteristics
  // row so the panel (which drops under the top-right controls) does not collide with
  // the full-height profile: the chart and the analysis bars collapse (keepMounted false
  // unmounts them), the characteristics stay.
  const { container } = renderProfile({ collapsed: true, embedded: true });

  // Characteristics row stays.
  expect(screen.getByText("Distance")).toBeTruthy();
  expect(container.querySelector('[aria-label="Segment"]')).toBeTruthy();

  // Chart + analysis bars are collapsed away.
  expect(container.querySelector(".mtya-profile")).toBeNull();
  expect(screen.queryByText("Surface")).toBeNull();
  expect(screen.queryByText("Way type")).toBeNull();
});

test("embed restores the chart when the floating panel closes, but the analysis stays hover-gated", () => {
  // collapsed false (no panel open) restores the elevation chart and characteristics:
  // the restore side of the panel-driven collapse. The surface/way-type bars stay
  // hover-gated on the embed, so they remain hidden until the profile is hovered.
  const { container } = renderProfile({ collapsed: false, embedded: true });

  expect(container.querySelector(".mtya-profile")).toBeTruthy();
  expect(screen.getByText("Distance")).toBeTruthy();
  expect(screen.queryByText("Surface")).toBeNull();
  expect(screen.queryByText("Way type")).toBeNull();
});

test("embed with characteristics off collapses only the analysis bars, keeping the chart", () => {
  // No characteristics row to keep, but analysis is on: only the analysis bars collapse,
  // the chart stays (the panel-collapse leaves a visible summary rather than emptying
  // the panel).
  const { container } = renderProfile({
    collapsed: true,
    embedded: true,
    showCharacteristics: false,
  });

  expect(container.querySelector(".mtya-profile")).toBeTruthy();
  expect(screen.queryByText("Surface")).toBeNull();
  expect(screen.queryByText("Way type")).toBeNull();
});

test("honors collapsed on the in-app studio too (the collapse is not embed-gated)", () => {
  // A height-aware caller drives collapsed on both surfaces, so the in-app studio (embedded
  // false) shrinks to its characteristics row exactly like the embed: the elevation chart
  // and the analysis bars collapse away (keepMounted false unmounts them) while the
  // key-figures summary stays as the visible stat bar.
  const { container } = renderProfile({ collapsed: true, embedded: false });

  // Characteristics row stays.
  expect(screen.getByText("Distance")).toBeTruthy();
  expect(container.querySelector('[aria-label="Segment"]')).toBeTruthy();

  // Chart + analysis bars are collapsed away, just like the embed.
  expect(container.querySelector(".mtya-profile")).toBeNull();
  expect(screen.queryByText("Surface")).toBeNull();
  expect(screen.queryByText("Way type")).toBeNull();
});

/**
 * The pace control.
 *
 * Every case below drives the props rather than the store, which is the whole point of the
 * component being pure: what the server answers is the persisted adapter's business, and
 * what this component does with the answer is this suite's.
 */

/**
 * pacedSegments is the fixture with a COMMITTED timing on it: 4,200 m in 3,600 s each, which
 * is 4.2 km/h.
 *
 * The shared fixture carries no duration at all, and every assertion here is about a
 * duration: the placeholder states the pace the itinerary was committed at, and the overlay
 * is only observable against a figure that was there before it.
 *
 * 4.2 km/h is deliberately NOT the hiking catalog's own default, so a control that read the
 * activity rather than the itinerary fails here rather than agreeing by coincidence.
 */
const pacedSegments: ItinerarySegment[] = segments.map((segment) => ({
  ...segment,
  distance: 4200,
  duration: 3600,
}));

/** The Duration cell's rendered text, which is what a reader of the header actually sees. */
const durationCell = (container: HTMLElement): string =>
  container.querySelector(".mtya-profile-strip-row")?.textContent ?? "";

test("the pace control is off unless the surface offers it", () => {
  // The default, and the authenticated studio's mount. An owner edits committed rates
  // through the segment row's own control, and two competing rate fields on one surface is
  // the wrong product.
  renderProfile({ segments: pacedSegments });

  expect(screen.queryByLabelText("Speed")).toBeNull();
});

test("the pace control's resting placeholder states the ITINERARY's committed pace", () => {
  // At rest the profile is showing the author's numbers, so a field seeded from the activity
  // default would print "4.5 km/h (activity default)" beside a duration the author committed
  // at something else entirely, and the control would contradict the figures next to it.
  renderProfile({ onPaceKmhChange: inert, segments: pacedSegments, showPaceControl: true });

  expect(screen.getByPlaceholderText("4.2 km/h (author's pace)")).toBeTruthy();
});

test("the pace control reports the rate the reader entered, in km/h", () => {
  const onPaceKmhChange = vi.fn<(speedKmh: number | null) => void>();

  renderProfile({ onPaceKmhChange, segments: pacedSegments, showPaceControl: true });

  fireEvent.change(screen.getByLabelText("Speed"), { target: { value: "6" } });

  expect(onPaceKmhChange).toHaveBeenCalledWith(6);
});

test("emptying the field clears the override, and a visible control says so", () => {
  // Two ways back, and the second is the one that matters: emptying a field is not a
  // discoverable way to undo something, so an override always comes with a named action
  // beside it. The action is absent at rest, so the row carries one control until there
  // is something to undo.
  const onPaceKmhChange = vi.fn<(speedKmh: number | null) => void>();

  renderProfile({ onPaceKmhChange, segments: pacedSegments, showPaceControl: true });
  expect(screen.queryByLabelText("Use the author's pace")).toBeNull();

  cleanup();
  renderProfile({ onPaceKmhChange, paceKmh: 6, segments: pacedSegments, showPaceControl: true });

  // An icon rather than a labelled button, which is what a control row takes, so the
  // name reaches a reader through aria-label, the way the chooser beside it does.
  fireEvent.click(screen.getByLabelText("Use the author's pace"));
  expect(onPaceKmhChange).toHaveBeenCalledWith(null);

  onPaceKmhChange.mockClear();
  fireEvent.change(screen.getByLabelText("Speed"), { target: { value: "" } });
  expect(onPaceKmhChange).toHaveBeenCalledWith(null);
});

test("the re-timed durations reach the header, joined by segment id", () => {
  // The overlay's whole job. It is applied ABOVE everything the profile derives, so the
  // header duration the reader looks at and the resolved-speed cell under their cursor come
  // out of one server answer rather than two client guesses.
  //
  // The join is by ID rather than by position, which is what the payload carries ids for:
  // the entry below names the SECOND segment and leaves the first alone, so an
  // implementation that zipped the two arrays would re-time the wrong leg.
  const second = pacedSegments[1];
  if (!second) {
    throw new Error("the fixture must carry two segments for the id join to mean anything");
  }

  const committed = renderProfile({ segments: pacedSegments });
  const before = durationCell(committed.container);
  cleanup();

  const retimed = renderProfile({
    paceKmh: 2,
    paceSegments: new Map([[second.id, { duration: 99_000, speed_info: null }]]),
    segments: pacedSegments,
    showPaceControl: true,
  });

  expect(before, "the fixture must state a duration for the overlay to move").not.toBe("");
  expect(
    durationCell(retimed.container),
    "the re-timed segment did not reach the header duration",
  ).not.toBe(before);
});

test("an overlay that names no segment of this itinerary changes nothing", () => {
  // The other half of the id join, and the failure mode it protects against: a stale answer
  // for a different itinerary must leave the author's figures standing rather than silently
  // re-timing whichever segment happened to sit at the same index.
  const committed = renderProfile({ segments: pacedSegments });
  const before = durationCell(committed.container);
  cleanup();

  const stale = renderProfile({
    paceKmh: 2,
    paceSegments: new Map([
      ["a-segment-of-another-itinerary", { duration: 99_000, speed_info: null }],
    ]),
    segments: pacedSegments,
    showPaceControl: true,
  });

  expect(durationCell(stale.container)).toBe(before);
});

test("the pace control renders in the characteristics row, beside the segment chooser", () => {
  // Where it lives is part of what it is. The profile keeps the things a reader OPERATES
  // in the characteristics row's right-hand control group (the segment chooser, the
  // actions menu), and the figures the rate moves are in that same row. A band of its own
  // below the header would read as a form stapled to a panel.
  const { container } = renderProfile({
    onPaceKmhChange: inert,
    segments: pacedSegments,
    showPaceControl: true,
  });

  const field = screen.getByLabelText("Speed");
  const chooser = container.querySelector(".mtya-profile-segment-select");

  expect(
    chooser,
    "the fixture must be multi-segment for the adjacency to mean anything",
  ).toBeTruthy();
  expect(
    field.closest("[class*='mantine-Group-root']"),
    "the rate field is not in a group with the chooser",
  ).toBe(chooser?.closest("[class*='mantine-Group-root']"));
});

test("the pace control is withheld when the elevation chart is off", () => {
  // The rate is read AGAINST the curve: entering one re-times the figures the curve is
  // drawn from. With no curve on screen the field is a number box beside nothing that
  // moves, so the control follows the chart rather than the flag alone.
  renderProfile({
    onPaceKmhChange: inert,
    segments: pacedSegments,
    showElevation: false,
    showPaceControl: true,
  });

  expect(screen.queryByLabelText("Speed")).toBeNull();

  // The control: the same props WITH the chart render the field, so the case above is
  // about the chart rather than about the fixture failing to mount a control at all.
  cleanup();
  renderProfile({
    onPaceKmhChange: inert,
    segments: pacedSegments,
    showElevation: true,
    showPaceControl: true,
  });

  expect(screen.getByLabelText("Speed")).toBeTruthy();
});

test("the pace control is withheld when the characteristics row is off", () => {
  // The row it renders IN. With characteristics off the header row does not exist, so the
  // control has nowhere to sit, which is why the wizard refuses that pair rather than
  // letting a publisher configure a field nothing will draw.
  renderProfile({
    onPaceKmhChange: inert,
    segments: pacedSegments,
    showCharacteristics: false,
    showPaceControl: true,
  });

  expect(screen.queryByLabelText("Speed")).toBeNull();
});
