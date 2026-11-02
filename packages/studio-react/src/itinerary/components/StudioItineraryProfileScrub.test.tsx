// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { ActivitySlug, ItinerarySegment, ItineraryWaypoint } from "@mountaya/client";
import type { UnitFormatOptions } from "@mountaya/elements/profile";
import { MountayaElementsProvider } from "@mountaya/elements-react";

import type { SegmentOption } from "../../segments/components/SegmentSelect.js";
import { itineraryFixture, makeLineSegment, makePoiWaypoint } from "../../testing/itinerary.js";
import { viewerWith } from "../../testing/viewer.js";

/**
 * What a scrub costs the studio's profile.
 *
 * The header readout and the analysis bars are drawn from the hovered point, and each reads it
 * for itself, so a sample the pointer resolves renders those two and not the wrapper. Everything
 * else the wrapper mounts has the same answer at the next sample: the waypoint marks over the
 * curve, the segment chooser, the rate field and the actions menu. A wrapper that held the point
 * would render at pointer rate, and one that hands any of them a new identity per render draws
 * all of them again, and takes the element's own memo boundaries down with it, since the marks
 * are the element's children.
 *
 * Nothing a query can see changes when that happens, so this suite counts. Each surface is
 * wrapped, under its own module specifier, in a function that counts a render and then makes it,
 * and the element's two path builders are counted the same way through the entry they are
 * imported from.
 */

const tally = vi.hoisted(() => {
  const counts = new Map<string, number>();
  const count = (name: string): void => {
    counts.set(name, (counts.get(name) ?? 0) + 1);
  };

  const seen = new Map<string, Set<unknown>>();

  return {
    count,
    /** How many different values `name` has been handed since the last reset. */
    distinct: (name: string): number => seen.get(name)?.size ?? 0,
    /** Records one value handed under `name`, by identity. */
    hand: (name: string, value: unknown): void => {
      seen.set(name, (seen.get(name) ?? new Set()).add(value));
    },
    /** Wraps a component, so each render of it is counted under `name` and then made. */
    counted:
      <Props,>(name: string, Part: (props: Props) => ReactNode) =>
      (props: Props): ReactNode => {
        count(name);

        return Part(props);
      },
    /** How many times `name` has been counted since the last reset. */
    of: (name: string): number => counts.get(name) ?? 0,
    reset: (): void => {
      counts.clear();
      seen.clear();
    },
  };
});

vi.mock("@mountaya/elements/profile", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@mountaya/elements/profile")>();

  return {
    ...actual,
    profileAreaPath: (...args: Parameters<typeof actual.profileAreaPath>) => {
      tally.count("curve path");

      return actual.profileAreaPath(...args);
    },
    profilePolyline: (...args: Parameters<typeof actual.profilePolyline>) => {
      tally.count("curve path");

      return actual.profilePolyline(...args);
    },
  };
});

vi.mock("./WaypointMarkers.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./WaypointMarkers.js")>();

  return { ...actual, WaypointMarkers: tally.counted("WaypointMarkers", actual.WaypointMarkers) };
});

vi.mock("./CursorReadout.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./CursorReadout.js")>();

  return { ...actual, CursorReadout: tally.counted("CursorReadout", actual.CursorReadout) };
});

vi.mock("./ProfileBar.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./ProfileBar.js")>();

  return {
    ...actual,
    // A bar memoizes its band cells on the two resolvers it is handed, so their identities are
    // what says whether the cells were rebuilt.
    ProfileBar: (props: Parameters<typeof actual.ProfileBar>[0]) => {
      tally.count("ProfileBar");
      tally.hand("bar resolvers", props.colorOf);
      tally.hand("bar resolvers", props.labelOf);

      return actual.ProfileBar(props);
    },
  };
});

vi.mock("./ItineraryActionsMenu.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./ItineraryActionsMenu.js")>();

  return {
    ...actual,
    ItineraryActionsMenu: tally.counted("ItineraryActionsMenu", actual.ItineraryActionsMenu),
  };
});

// The wrapper reads its header region once per render and nothing else does, so the read counts
// the wrapper's own renders.
vi.mock("../../headless/hooks/usePluginSlot.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../headless/hooks/usePluginSlot.js")>();

  return {
    ...actual,
    usePluginSlot: ((...args: Parameters<typeof actual.usePluginSlot>) => {
      if (args[0] === "profile.header") {
        tally.count("wrapper");
      }

      return actual.usePluginSlot(...args);
    }) as typeof actual.usePluginSlot,
  };
});

vi.mock("../../segments/components/SegmentSelect.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../segments/components/SegmentSelect.js")>();

  return { ...actual, SegmentSelect: tally.counted("SegmentSelect", actual.SegmentSelect) };
});

vi.mock("../../primitives/components/SpeedInput.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../primitives/components/SpeedInput.js")>();

  return { ...actual, SpeedInput: tally.counted("SpeedInput", actual.SpeedInput) };
});

/**
 * The host resolves its client, its cache and its activity catalog through the data family.
 * None of them is what this suite is about, since the profile is handed its segments as props,
 * so the package is stubbed at its own specifier.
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
    // The host probes for an inherited client through the nullable twin before it decides
    // whether to mount a provider, so a stub of one without the other is a tree with a client
    // for its reads and none for its host.
    useMountayaOrNull: () => ({}),
  };
});

vi.mock("../../headless/providers/studio.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/providers/studio.js")>()),
  useStudioActivities: () => [],
}));

vi.mock("../../cache/hooks/useStudioCache.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../cache/hooks/useStudioCache.js")>()),
  useStudioCache: () => ({ get: () => undefined, invalidate: () => {}, set: () => {} }),
}));

const { MountayaStudioHost } = await import("../../host/components/MountayaStudioHost.js");
const { StudioItineraryProfile } = await import("./StudioItineraryProfile.js");

/** Mantine's responsive props and its ScrollArea read these two; the chart reads neither. */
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
      disconnect() {}
      observe() {}
      unobserve() {}
    },
  );
};

beforeEach(stubBrowserApis);

afterEach(() => {
  cleanup();
  tally.reset();
});

/** How many samples the pointer visits: a second of scrubbing at a display's frame rate. */
const POSITIONS = 60;

/**
 * How many times a scrub may render the profile's wrapper: never. The hovered point is held
 * outside the wrapper's state, so a sample renders the two surfaces that read it.
 */
const SCRUB_WRAPPER_BUDGET = 0;

/** The surfaces a scrub leaves as they were: none of them reads the hovered point. */
const UNMOVED = ["WaypointMarkers", "SegmentSelect", "SpeedInput", "ItineraryActionsMenu"] as const;

/** The vertices one leg of the route carries. */
const LEG_VERTICES = 161;

/**
 * One leg of a rolling route, with a sample under every bucket of the chart's hit grid.
 *
 * Long enough that two neighbouring buckets never resolve the same sample, which is what makes
 * every position below a real move of the cursor: a pointer that stayed on one sample would
 * re-render nothing and prove nothing.
 */
const leg = (id: string, name: string, from: number, color: string): ItinerarySegment => ({
  ...makeLineSegment({
    color,
    coordinates: Array.from({ length: LEG_VERTICES }, (_, step) => {
      const index = from + step;

      return [6.86, 45.83 + index * 0.0005, 1400 + Math.round(300 * Math.sin(index / 24))];
    }),
    id,
    name,
  }),
  // Two stretches of each, so each analysis bar has band cells to draw.
  surface_info: [
    { from_index: 0, to_index: 80, value: "gravel" },
    { from_index: 80, to_index: LEG_VERTICES - 1, value: "dirt" },
  ],
  way_type_info: [
    { from_index: 0, to_index: 80, value: "path" },
    { from_index: 80, to_index: LEG_VERTICES - 1, value: "track" },
  ],
});

const segments: ItinerarySegment[] = [
  leg("seg-a", "The Climb", 0, "#e8590c"),
  leg("seg-b", "The Ridge", 160, "#2f9e44"),
  leg("seg-c", "The Descent", 320, "#1971c2"),
];

const segmentOptions: SegmentOption[] = segments.map((segment) => ({
  label: segment.name,
  value: segment.id,
}));

/** Places standing on the route, so each projects to a mark over the curve. */
const waypoints: ItineraryWaypoint[] = [60, 200, 400].map((index, position) =>
  makePoiWaypoint({
    color: "#9c36b5",
    coordinate: [6.86, 45.83 + index * 0.0005],
    icon: "camping",
    id: `wp-${position}`,
    name: `Place ${position}`,
    position,
  }),
);

const metricFormat: UnitFormatOptions = {
  language: "en",
  length: "metric",
  pace: "per-time",
  slope: "degrees",
  temperature: "celsius",
};

const ACTIVITY_SLUG = "hiking-and-trail" as ActivitySlug;

const inert = () => undefined;

/**
 * The profile as the in-app studio mounts it: every header control on, and marks on the curve.
 *
 * `analysis` adds the two analysis bars, on the compact layout, where they stay open without
 * the pointer having to be over the profile first.
 */
const renderProfile = ({ analysis = false }: { readonly analysis?: boolean } = {}) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MantineProvider>
        <MountayaElementsProvider>
          <MountayaStudioHost
            data={{ viewer: viewerWith({ entitlements: analysis ? ["profile-insights"] : [] }) }}
            itineraryId={itineraryFixture.id}
          >
            <StudioItineraryProfile
              activitySlug={ACTIVITY_SLUG}
              compact={analysis}
              itineraryId={itineraryFixture.id}
              onHover={inert}
              onPaceKmhChange={inert}
              onSegmentSelect={inert}
              onWaypointSelect={inert}
              organizationId={itineraryFixture.organization_id}
              published={false}
              segmentCount={segments.length}
              segmentOptions={segmentOptions}
              segments={segments}
              selectedSegmentId={null}
              showAnalysis={analysis}
              showPaceControl
              unitFormat={metricFormat}
              waypoints={waypoints}
              withInsights={analysis}
            />
          </MountayaStudioHost>
        </MountayaElementsProvider>
      </MantineProvider>
    </QueryClientProvider>,
  );

const chart = () => screen.getByRole("slider", { name: "Elevation along the itinerary" });

/** Every `step`-th bucket of the chart's hit grid, `POSITIONS` of them. */
const scrubTargets = (): Element[] => {
  const slices = Array.from(document.querySelectorAll(".mtya-profile-hit"));
  const step = Math.floor(slices.length / POSITIONS);

  return Array.from({ length: POSITIONS }, (_, position) => slices[position * step]).filter(
    (slice): slice is Element => slice !== undefined,
  );
};

test("a scrub over sixty positions rebuilds no curve path and re-renders nothing the cursor does not move", () => {
  renderProfile();
  const targets = scrubTargets();
  expect(targets).toHaveLength(POSITIONS);

  // Every surface drew once before the pointer arrived, so a zero below is a surface that was
  // skipped, not one that was never mounted.
  for (const surface of UNMOVED) {
    expect(tally.of(surface), surface).toBeGreaterThan(0);
  }
  expect(tally.of("curve path")).toBeGreaterThan(0);

  // The first position swaps the header's summary for the readout, which is a change of its
  // own. The count starts on a cursor already over the curve.
  const [first, ...rest] = targets;
  fireEvent.pointerMove(first as Element);

  tally.reset();
  const visited = new Set<string | null>();
  for (const target of rest) {
    fireEvent.pointerMove(target);
    visited.add(chart().getAttribute("aria-valuenow"));
  }

  // The control: the cursor stood on a different sample at every position, and the one surface
  // a scrub does move, the header readout, was drawn for each of them.
  expect(visited.size).toBe(rest.length);
  expect(tally.of("CursorReadout")).toBe(rest.length);

  expect(tally.of("curve path"), "curve paths rebuilt").toBe(0);
  expect(
    Object.fromEntries(UNMOVED.map((surface) => [surface, tally.of(surface)])),
    "re-renders of the surfaces a scrub does not move",
  ).toEqual(Object.fromEntries(UNMOVED.map((surface) => [surface, 0])));
});

test("hot-path budget scrub-wrapper: a scrub never renders the profile's wrapper", () => {
  // The hovered point is held outside the wrapper and read by the two surfaces that draw it,
  // the header readout and the bars. A wrapper that held it would run its own body, with the
  // layout shells it mounts, for the live point and again for the deferred one.
  renderProfile({ analysis: true });
  const targets = scrubTargets();
  expect(tally.of("wrapper")).toBeGreaterThan(0);

  const [first, ...rest] = targets;
  fireEvent.pointerMove(first as Element);

  tally.reset();
  for (const target of rest) {
    fireEvent.pointerMove(target);
  }

  // The work the budget is about still happened: the readout was drawn for every position.
  expect(tally.of("CursorReadout")).toBe(rest.length);
  expect(tally.of("wrapper"), "renders of the wrapper over the scrub").toBe(SCRUB_WRAPPER_BUDGET);
});

test("each analysis bar follows the cursor once per position, with the cells it already drew", () => {
  renderProfile({ analysis: true });
  const targets = scrubTargets();
  expect(targets).toHaveLength(POSITIONS);

  // Both bars are up, each with its two resolvers, before the pointer arrives.
  const BARS = 2;
  expect(tally.of("ProfileBar")).toBeGreaterThanOrEqual(BARS);
  expect(tally.distinct("bar resolvers")).toBe(BARS * 2);

  const [first, ...rest] = targets;
  fireEvent.pointerMove(first as Element);

  tally.reset();
  for (const target of rest) {
    fireEvent.pointerMove(target);
  }

  // The cursor line of each bar moved at every position, which is the one render a bar owes a
  // scrub. A second one per position is the urgent pass drawing a bar whose cursor has not
  // moved yet, which is what deferring the bars exists to avoid.
  expect(tally.of("ProfileBar")).toBe(BARS * rest.length);
  // And the resolvers each bar memoizes its band cells on kept their identity throughout, so
  // no cell was rebuilt for a cursor that only moves the line over them.
  expect(tally.distinct("bar resolvers")).toBe(BARS * 2);
});
