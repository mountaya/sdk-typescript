// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import type { ActivitySlug, ItinerarySegment } from "@mountaya/client";
import { formatProportion, type UnitFormatOptions } from "@mountaya/elements/profile";
import { MountayaElementsProvider } from "@mountaya/elements-react";

import type { SegmentOption } from "../../segments/components/SegmentSelect.js";
import { itineraryFixture } from "../../testing/itinerary.js";

/**
 * The hover readout (CursorReadout) only resolves on a scrub, so these tests scrub the real
 * chart, with no stub anywhere. The curve is drawn in a stretched unit space and the pointer is
 * read from a grid of transparent rectangles whose geometry is declared in that same space,
 * so a scrub resolves deterministically under a DOM that measures nothing. Kept apart from
 * StudioItineraryProfile.test.tsx, which asserts which sections mount rather than what they read.
 */

// globals:false in the vitest config, so cleanup is registered explicitly.
afterEach(cleanup);

/**
 * The host resolves its client, its cache and its activity catalog through the data family.
 * None of them is what this suite is about (the chart is handed its segments as props), so the
 * package is stubbed at its own specifier, which is what keeps a failed assertion here about the
 * readout rather than about a transport.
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

const { MountayaStudioHost } = await import("../../host/components/MountayaStudioHost.js");
const { StudioItineraryProfile } = await import("./StudioItineraryProfile.js");

const metricFormat: UnitFormatOptions = {
  language: "en",
  length: "metric",
  pace: "per-time",
  slope: "degrees",
  temperature: "celsius",
};
const imperialFormat: UnitFormatOptions = {
  language: "en",
  length: "imperial",
  pace: "per-time",
  slope: "degrees",
  temperature: "celsius",
};

/**
 * The two resolved speeds the fixture's terrain produces, seeded on the SAME index windows
 * the slope bands use: the +12° climb crawls, the -4° descent runs. They are what the
 * travel-time model resolved along the line, so the readout must state one or the other
 * depending on which stretch the cursor is over.
 */
const CLIMB_SPEED_KMH = 2.4;
const DESCENT_SPEED_KMH = 6.8;

/**
 * FLAT_PACE_KMH is the segment's own `speed`: the level-ground pace the model STARTS from,
 * which is a different quantity from either resolved speed above and must never reach the
 * cell. Deliberately far from both, so showing it could not be mistaken for a rounding.
 */
const FLAT_PACE_KMH = 12;

const CLIMB_LABEL = "2.4 km/h";
const DESCENT_LABEL = "6.8 km/h";
const FLAT_PACE_LABEL = "12 km/h";

/**
 * enrichSegment adds the index-ranged surface/way-type/slope/trail-difficulty/speed
 * analysis the readout cells render, so a hover over the segment resolves real
 * values rather than empty cells. The SAC grade is "mountain-hiking", which the
 * readout states as its scale code, T2.
 *
 * The speed bands share the slope bands' windows, which is what makes the speed cell
 * testable as TERRAIN rather than as a per-leg constant: the same hover that reads +12°
 * reads the climbing speed, and the one that reads -4° reads the descending speed.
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
  speed: FLAT_PACE_KMH,
  speed_info: [
    { from_index: 0, to_index: 1, value: CLIMB_SPEED_KMH },
    { from_index: 1, to_index: 2, value: DESCENT_SPEED_KMH },
  ],
  surface_info: [{ from_index: 0, to_index: 2, value: "gravel" }],
  trail_difficulty_info: [{ from_index: 0, to_index: 2, value: "mountain-hiking" }],
  way_type_info: [{ from_index: 0, to_index: 2, value: "path" }],
});

vi.mock("../../headless/providers/studio.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/providers/studio.js")>()),
  // The catalog is a context read rather than a query, so the override belongs to the
  // module that owns the context: on the data package it would name nothing.
  useStudioActivities: () => [],
}));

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

const inert = () => undefined;

const renderProfile = (
  props: Partial<{
    embedded: boolean;
    withInsights: boolean;
    segments: ItinerarySegment[];
    showAnalysis: boolean;
    unitFormat: UnitFormatOptions;
  }>,
) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MantineProvider>
        <MountayaElementsProvider>
          <MountayaStudioHost>
            <StudioItineraryProfile
              activitySlug={ACTIVITY_SLUG}
              itineraryId={null}
              onHover={inert}
              onSegmentSelect={inert}
              onWaypointSelect={inert}
              organizationId={null}
              published={false}
              segmentCount={segments.length}
              segmentOptions={segmentOptions}
              segments={segments}
              selectedSegmentId={null}
              unitFormat={metricFormat}
              waypoints={[]}
              withInsights={false}
              {...props}
            />
          </MountayaStudioHost>
        </MountayaElementsProvider>
      </MantineProvider>
    </QueryClientProvider>,
  );

/**
 * hoverMidRoute scrubs the chart's first bucket, which lands in the opening stretch of the
 * route (inside the enriched index range), so the readout resolves surface/way-type/slope.
 * The buckets are the transparent rectangles the chart reads a pointer against, laid at
 * declared positions, so this is the real hover path, not a stand-in.
 */
const hoverMidRoute = () => {
  const [slice] = Array.from(document.querySelectorAll(".mtya-profile-hit"));
  if (!slice) {
    throw new Error("expected the chart's hit layer");
  }

  fireEvent.pointerMove(slice);
};

/**
 * hoverBucket scrubs one numbered bucket of the chart's hit layer, so a test can put the
 * cursor over a CHOSEN stretch of the axis rather than only over its opening. The buckets
 * are evenly spaced along the whole route, so walking them walks the terrain.
 */
const hoverBucket = (index: number) => {
  const slices = Array.from(document.querySelectorAll(".mtya-profile-hit"));
  const slice = slices[index];
  if (!slice) {
    throw new Error(`expected bucket ${index} of ${slices.length} in the chart's hit layer`);
  }

  fireEvent.pointerMove(slice);
};

/**
 * bucketCount is how many buckets the chart laid down, read off the DOM rather than assumed,
 * so a change to the chart's resolution reshapes the scan instead of breaking it.
 */
const bucketCount = (): number => document.querySelectorAll(".mtya-profile-hit").length;

/**
 * speedLabelsAcrossRoute scrubs the route end to end and collects every distinct speed the
 * cell states. A scan rather than two chosen indices: the point is that the value CHANGES
 * with the ground, and pinning two magic bucket numbers would encode this fixture's leg
 * lengths into the assertion instead.
 */
const speedLabelsAcrossRoute = (candidates: readonly string[]): Set<string> => {
  const seen = new Set<string>();
  const total = bucketCount();
  const step = Math.max(1, Math.floor(total / 40));

  for (let index = 0; index < total; index += step) {
    hoverBucket(index);
    for (const candidate of candidates) {
      if (screen.queryByText(candidate) !== null) {
        seen.add(candidate);
      }
    }
  }

  return seen;
};

test("embed mode shows the readout's surface and way-type cells to a viewer without insights", () => {
  // An anonymous embed visitor (no entitlement) with the publisher's analysis enabled:
  // the hover readout exposes the enrichment cells, mirroring the analysis bars.
  renderProfile({ embedded: true, withInsights: false, showAnalysis: true });

  hoverMidRoute();

  // The readout swapped in for the characteristics strip, carrying the enrichment cells,
  // with the way-type cell before the surface cell: DOCUMENT_POSITION_FOLLOWING is set
  // when the surface value follows the way-type value in document order.
  const waytype = screen.getByText("Path");
  const surface = screen.getByText("Gravel");
  expect(waytype).toBeTruthy();
  expect(surface).toBeTruthy();
  expect(waytype.compareDocumentPosition(surface) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

test("an embed with analysis disabled hides the readout's surface and way-type cells", () => {
  // The publisher turned analysis off (with_profile_analysis false → showAnalysis false):
  // even an embed viewer, who normally sees the enrichment cells, must get none of them.
  // The readout omits surface, way type, and the slope/aspect they gate, mirroring the
  // hidden analysis bars, so the embed never leaks analysis the publisher disabled.
  renderProfile({ embedded: true, withInsights: false, showAnalysis: false });

  hoverMidRoute();

  // The readout still swapped in: the always-open altitude cell is present...
  expect(screen.getByText("Altitude")).toBeTruthy();
  // ...but the enrichment cells are gated off, so their localized values are absent.
  expect(screen.queryByText("Gravel")).toBeNull();
  expect(screen.queryByText("Path")).toBeNull();
});

test("studio mode still hides the readout enrichment cells from a viewer without insights", () => {
  // The in-app studio keeps the withInsights gate: such a viewer hovering sees no
  // surface/way-type readout cells, whatever the embed gate says.
  renderProfile({ embedded: false, withInsights: false, showAnalysis: true });

  hoverMidRoute();

  // The readout renders (progress/altitude are open to everyone) but the enrichment
  // cells stay empty, so their localized values are absent.
  expect(screen.queryByText("Gravel")).toBeNull();
  expect(screen.queryByText("Path")).toBeNull();
});

test("studio mode shows the readout enrichment cells for a viewer with insights", () => {
  // The in-app viewer holding `profile-insights` keeps the full readout, so the embed
  // gate leaves the withInsights path whole.
  renderProfile({ embedded: false, withInsights: true, showAnalysis: true });

  hoverMidRoute();

  expect(screen.getByText("Gravel")).toBeTruthy();
  expect(screen.getByText("Path")).toBeTruthy();
});

test("the readout states the hovered grade as its scale code", () => {
  // The grade reads in the notation it is published in ("mountain-hiking" is T2 on
  // the SAC scale), matching the characteristics row the readout swaps with, so the
  // cell keeps one vocabulary across the swap.
  renderProfile({ embedded: true, withInsights: false, showAnalysis: true });

  hoverMidRoute();

  expect(screen.getByText("Difficulty")).toBeTruthy();
  expect(screen.getByText("T2")).toBeTruthy();
});

test("the readout drops an unknown grade, keeping the difficulty cell off untagged ground", () => {
  // An untagged way carries no grade, so the panel empties the value and the Stat drops
  // the whole cell: the strip states what the ground IS and never asserts "Unclassified".
  const ungraded: ItinerarySegment[] = segments.map((segment) => ({
    ...segment,
    trail_difficulty_info: [{ from_index: 0, to_index: 2, value: "unknown" }],
  }));

  renderProfile({ embedded: true, withInsights: false, segments: ungraded, showAnalysis: true });

  hoverMidRoute();

  expect(screen.queryByText("Difficulty")).toBeNull();
});

test("the readout drops an unknown surface while the way-type cell still shows", () => {
  // An "unknown" surface carries no useful terrain information, so the readout empties its
  // value and the Stat drops the whole cell (its label and value both go). The way-type
  // cell is not unknown-gated, so it still resolves: a known surface renders as asserted
  // above, and only the unknown case is suppressed here.
  const unknownSurface: ItinerarySegment[] = segments.map((segment) => ({
    ...segment,
    surface_info: [{ from_index: 0, to_index: 2, value: "unknown" }],
  }));

  renderProfile({
    embedded: true,
    withInsights: false,
    segments: unknownSurface,
    showAnalysis: true,
  });

  hoverMidRoute();

  // The way-type cell still resolves for the same hover.
  expect(screen.getByText("Path")).toBeTruthy();
  // The unknown surface cell is dropped, so its "Surface" label is absent.
  expect(screen.queryByText("Surface")).toBeNull();
});

test("the readout's speed cell tracks the terrain rather than the leg's flat pace", () => {
  // A cell stating `segment.speed` would state one number for a whole leg, and the pace the
  // model STARTS from rather than the one anything travels at. The fixture's speed bands sit
  // on the same windows as its slope bands, so a climbing stretch and a descending stretch
  // resolve different speeds, and a cell reading the leg's own figure would state one value
  // for every hover on the route.
  renderProfile({ embedded: true, withInsights: false, showAnalysis: true });

  const seen = speedLabelsAcrossRoute([CLIMB_LABEL, DESCENT_LABEL, FLAT_PACE_LABEL]);

  // Both resolved speeds are reached, so the value CHANGED with the ground under the cursor.
  expect(seen.has(CLIMB_LABEL)).toBe(true);
  expect(seen.has(DESCENT_LABEL)).toBe(true);
  // And the leg's own flat pace is never what the cell states, at any point on the route.
  expect(seen.has(FLAT_PACE_LABEL)).toBe(false);
});

test("the readout's speed cell states the climbing speed over the opening climb", () => {
  // The scan above proves the cell varies; this pins WHICH stretch reads which value, so a
  // projection that banded the speeds in the wrong order could not satisfy both tests. The
  // route opens on "The Climb", whose first window is the +12° ascent.
  renderProfile({ embedded: true, withInsights: false, showAnalysis: true });

  hoverBucket(0);

  expect(screen.getByText("Speed")).toBeTruthy();
  expect(screen.getByText(CLIMB_LABEL)).toBeTruthy();
  expect(screen.queryByText(DESCENT_LABEL)).toBeNull();
});

test("the readout converts the resolved speed for an imperial reader", () => {
  // The cell respects the reader's length preference exactly as the distance and altitude
  // cells beside it do: a speed is a length over an hour. 2.4 km/h is 1.5 mph, and the
  // km/h the wire stated never reaches the screen.
  renderProfile({
    embedded: true,
    withInsights: false,
    showAnalysis: true,
    unitFormat: imperialFormat,
  });

  hoverBucket(0);

  expect(screen.getByText("1.5 mph")).toBeTruthy();
  expect(screen.queryByText(CLIMB_LABEL)).toBeNull();
});

test("the readout drops the speed cell on a segment with no speed analysis", () => {
  // A segment with no computed speed bands states nothing about the pace at any point on it,
  // and must not fall back to the leg's flat pace, which is a different quantity under the
  // same label. The Stat drops the whole cell rather than rendering an empty value under a
  // "Speed" caption. The flat pace is still SET here, so this also proves the absence of the
  // fallback rather than merely the absence of data.
  const unanalyzed: ItinerarySegment[] = segments.map((segment) => ({
    ...segment,
    speed_info: [],
  }));

  renderProfile({ embedded: true, withInsights: false, segments: unanalyzed, showAnalysis: true });

  hoverBucket(0);

  // The readout is up (the always-open altitude cell proves the hover resolved)...
  expect(screen.getByText("Altitude")).toBeTruthy();
  // ...and the speed cell is not.
  expect(screen.queryByText("Speed")).toBeNull();
  expect(screen.queryByText(FLAT_PACE_LABEL)).toBeNull();
});

/**
 * The whole percents the readout states across the fixture's route, one per sample of its line:
 * the scrub resolves to the nearest sample, and each sample's share of the route is rounded.
 */
const PROGRESS_STOPS = [0, 15, 29, 44, 72, 100];

/**
 * progressAcrossRoute scrubs the route end to end and collects the progress the readout states
 * at each bucket, as the whole percent it prints between brackets.
 */
const progressAcrossRoute = (): number[] => {
  const seen: number[] = [];
  const total = bucketCount();

  for (let index = 0; index < total; index += 1) {
    hoverBucket(index);
    const stated = /\((\d+)%\)/.exec(document.body.textContent ?? "");
    if (!stated?.[1]) {
      throw new Error(`expected a progress percent at bucket ${index}`);
    }

    seen.push(Number(stated[1]));
  }

  return seen;
};

test("the readout states the cursor's progress along the route as a whole percent", () => {
  renderProfile({ embedded: true, withInsights: false, showAnalysis: false });

  const progress = progressAcrossRoute();

  // From the route's start to its end, never backwards, and never a fraction of a percent.
  expect(progress.length).toBeGreaterThan(100);
  expect(progress[0]).toBe(0);
  expect(progress.at(-1)).toBe(100);
  expect(
    progress.every((percent, index) => index === 0 || percent >= (progress[index - 1] ?? 0)),
  ).toBe(true);
  // A change of rounding, or of the scale a share is stated in, moves the list.
  expect([...new Set(progress)]).toEqual(PROGRESS_STOPS);
});

test("the readout states the progress as a percent in the reader's language", () => {
  // Where the sign sits and what separates it from the figure are facts of the language: a
  // French reader is shown the figure, a space that does not break, then the sign.
  const french: UnitFormatOptions = { ...metricFormat, language: "fr" };
  renderProfile({ embedded: true, withInsights: false, showAnalysis: false, unitFormat: french });

  hoverBucket(bucketCount() - 1);

  const whole = formatProportion(1, french);
  expect(whole).not.toBe("100%");
  expect(document.body.textContent).toContain(`(${whole})`);
});
