// @vitest-environment happy-dom

import { cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import type { ItinerarySegment, ItineraryWithDetails } from "@mountaya/elements/data";
import { createUiStore, type UiStoreApi, type VideoExport } from "@mountaya/studio";

import { StudioProvider } from "../../headless/providers/studio.js";

/**
 * What the video wizard's stage can show of the exported itinerary: still loading, refused,
 * nothing to fly along, or a route.
 */

// The read is published, so the override names the package that owns it. Each case sets what
// the read answers, and the mock records the id and the surface the hook asked for.
const itineraryRead = vi.hoisted(() => ({
  asked: [] as [string | undefined, string | undefined][],
  data: undefined as ItineraryWithDetails | undefined,
  isError: false,
}));

vi.mock("@mountaya/client-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@mountaya/client-react")>()),
  useItinerary: (
    itineraryId: string | undefined,
    options?: { readonly surface?: string | undefined },
  ) => {
    itineraryRead.asked.push([itineraryId, options?.surface]);

    return { data: itineraryRead.data, isError: itineraryRead.isError };
  },
}));

const { useVideoRouteReady } = await import("./useVideoRouteReady.js");

afterEach(cleanup);

beforeEach(() => {
  itineraryRead.asked.length = 0;
  itineraryRead.data = undefined;
  itineraryRead.isError = false;
});

/** The wizard's state, open on `itin-1`, on the whole itinerary or on one segment of it. */
const openWizard = (segmentId: string | null = null): VideoExport => ({
  itineraryId: "itin-1",
  plan: {
    mode: "smart",
    output: {
      aspect: "16:9",
      format: "mp4",
      fps: 30,
      preset: "widescreen",
      quality: "high",
      resolution: "1080p",
    },
    shots: [],
    targetDurationMs: 20_000,
    version: 1,
  },
  route: null,
  segmentId,
  status: { kind: "idle" },
  step: "format",
});

/** A segment of `itin-1` with the line it was drawn with, or with none. */
const segment = (id: string, coordinates: [number, number][] | null): ItinerarySegment =>
  ({
    geojson: coordinates === null ? null : { coordinates, type: "LineString" },
    id,
    itinerary_id: "itin-1",
    mode: "linestring",
    name: id,
    revision: 1,
  }) as unknown as ItinerarySegment;

const detailOf = (...segments: ItinerarySegment[]): ItineraryWithDetails =>
  ({ id: "itin-1", name: "Tour", segments, waypoints: [] }) as unknown as ItineraryWithDetails;

const drawn = segment("seg-drawn", [
  [6, 45],
  [6.02, 45.01],
]);
const undrawn = segment("seg-undrawn", null);

const mount = (store: UiStoreApi) =>
  renderHook(() => useVideoRouteReady(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <StudioProvider data={{ store }}>{children}</StudioProvider>
    ),
  });

const wizardOn = (segmentId: string | null = null): UiStoreApi => {
  const store = createUiStore();
  store.getState().setVideoExport(openWizard(segmentId));

  return store;
};

test("reads the published surface of the itinerary the wizard exports", () => {
  mount(wizardOn());

  expect(itineraryRead.asked).toEqual([["itin-1", "published"]]);
});

test("is loading until the detail arrives", () => {
  expect(mount(wizardOn()).result.current).toBe("loading");
});

test("is an error when the read was refused, and never a wait that cannot end", () => {
  itineraryRead.isError = true;

  expect(mount(wizardOn()).result.current).toBe("error");
});

test("is ready for a detail that flattens to a line", () => {
  itineraryRead.data = detailOf(drawn);

  expect(mount(wizardOn()).result.current).toBe("ready");
});

test("is empty for a detail with no segment, and for one whose segments hold no line", () => {
  itineraryRead.data = detailOf();
  expect(mount(wizardOn()).result.current).toBe("empty");

  itineraryRead.data = detailOf(undrawn);
  expect(mount(wizardOn()).result.current).toBe("empty");
});

test("a detail that arrived wins over a refusal reported beside it", () => {
  // A refetch that fails keeps the detail the first read answered: there is a route to show.
  itineraryRead.data = detailOf(drawn);
  itineraryRead.isError = true;

  expect(mount(wizardOn()).result.current).toBe("ready");
});

test("the wizard's segment decides emptiness: the same detail is ready for one and empty for another", () => {
  itineraryRead.data = detailOf(drawn, undrawn);

  expect(mount(wizardOn("seg-drawn")).result.current).toBe("ready");
  expect(mount(wizardOn("seg-undrawn")).result.current).toBe("empty");
  expect(mount(wizardOn("seg-gone")).result.current).toBe("empty");
});
