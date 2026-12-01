// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";

// The component is a thin composition: it reads the segments off the itinerary
// view, overlays the in-flight segment edit through useLiveAwareSegments,
// aggregates the result's totals with profileCharacteristics, formats them, and
// renders the shared RowMetadata line. The data seams are mocked so the test asserts
// the wiring + reactivity in isolation: a controllable view source, a controllable
// live-aware overlay and fixed formatters, so no Intl output is needed. The aggregator
// is the real one: it sums the distance and ascent each segment carries, so the totals
// are known without an elevation fixture.
const view = {
  current: {
    source: { segments: [] as Array<{ ascent: number | null; distance: number | null }> },
  },
};

vi.mock("../providers/ItineraryViewProvider.js", () => ({
  useItineraryView: () => view.current,
}));

// useLiveAwareSegments is the seam under test: the header must feed its live-aware
// output (not the raw view segments) into profileCharacteristics. The mock returns
// a controllable overlay so a test can prove the header sums what the hook returns,
// that is, that an in-flight edit reaches the totals.
const liveAware = { current: [] as Array<{ ascent: number | null; distance: number | null }> };

vi.mock("../../headless/hooks/useLiveAwareSegments.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/hooks/useLiveAwareSegments.js")>()),
  useLiveAwareSegments: () => liveAware.current,
}));

// The two formatters are stubbed and the rest of the entry is passed through, the aggregator
// with it. A whole-module replacement would delete everything else the render reads from
// `./profile`, `UNIT_LENGTHS` among it.
vi.mock("@mountaya/elements/profile", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@mountaya/elements/profile")>()),
  formatDistance: (meters: number | null) => (meters == null ? "" : `${meters} m total`),
  formatElevation: (meters: number | null) => (meters == null ? "" : `${meters} m gain`),
}));

const { ItineraryHeaderMeta } = await import("./ItineraryHeaderMeta.js");

// globals:false in the vitest config, so cleanup is registered explicitly.
afterEach(cleanup);

const renderMeta = () =>
  render(
    <MantineProvider>
      <ItineraryHeaderMeta />
    </MantineProvider>,
  );

test("renders the distance and ascent aggregated from the live-aware segments", () => {
  view.current = { source: { segments: [] } };
  liveAware.current = [
    { ascent: 100, distance: 1000 },
    { ascent: 100, distance: 1000 },
  ];

  renderMeta();

  // Two segments → 2000 m / 200 m through the real aggregator and the stubbed formatters,
  // shown as the shared RowMetadata line (distance, then the ascent value).
  expect(screen.getByText("2000 m total")).toBeTruthy();
  expect(screen.getByText("200 m gain")).toBeTruthy();
});

test("shows a 'No segment' placeholder when the itinerary has no segment", () => {
  // With no segment there are no totals to summarize; the header holds the slot with a
  // dimmed placeholder so its bottom divider stays flush with the co-pilot header's,
  // rather than collapsing to nothing.
  view.current = { source: { segments: [] } };
  liveAware.current = [];

  renderMeta();

  expect(screen.getByText("No segment")).toBeTruthy();
  // The metadata line is not rendered: there is no distance or ascent to show.
  expect(screen.queryByText(/m total/)).toBeNull();
});

test("keeps the 'No segment' placeholder while the first segment is drawn but has no geometry yet", () => {
  // A from-scratch first segment surfaces as a synthetic draft with null metrics until
  // its geometry resolves. It carries no distance, so the header holds the placeholder
  // rather than collapsing to an empty metadata line the moment the draft appears.
  view.current = { source: { segments: [] } };
  liveAware.current = [{ ascent: null, distance: null }];

  renderMeta();

  expect(screen.getByText("No segment")).toBeTruthy();
  expect(screen.queryByText(/m total/)).toBeNull();
});

test("recomputes the totals when the segment set changes", () => {
  view.current = { source: { segments: [] } };
  liveAware.current = [{ ascent: 100, distance: 1000 }];

  const { rerender } = renderMeta();
  expect(screen.getByText("1000 m total")).toBeTruthy();

  liveAware.current = [
    { ascent: 100, distance: 1000 },
    { ascent: 100, distance: 1000 },
    { ascent: 100, distance: 1000 },
  ];
  rerender(
    <MantineProvider>
      <ItineraryHeaderMeta />
    </MantineProvider>,
  );

  // The header tracks the live segments: adding two more re-aggregates to 3000 m.
  expect(screen.getByText("3000 m total")).toBeTruthy();
  expect(screen.getByText("300 m gain")).toBeTruthy();
});

test("the header total reflects a live edit's distance and ascent, not the committed values", () => {
  // The committed chain carries one segment at 1000 m / 100 m, but an in-flight edit
  // has reshaped it to 4200 m / 240 m. useLiveAwareSegments hands the header the
  // live-aware overlay, so the totals show the edit live rather than the stale
  // persisted figures.
  view.current = { source: { segments: [{ ascent: 100, distance: 1000 }] } };
  liveAware.current = [{ ascent: 240, distance: 4200 }];

  renderMeta();

  expect(screen.getByText("4200 m total")).toBeTruthy();
  expect(screen.getByText("240 m gain")).toBeTruthy();
});
