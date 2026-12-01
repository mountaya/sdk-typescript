// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { emptyLocales } from "@mountaya/elements/testing";
import {
  type ActivityCapabilities,
  type CategoryActivities,
  createUiStore,
  type StudioCapability,
  type StudioToolContext,
  type UiStore,
  type UiStoreApi,
} from "@mountaya/studio";
import { fakeStudioToolContext, studioToolBus } from "@mountaya/studio/testing";

import { StudioProvider } from "../../headless/providers/studio.js";
import { ItineraryAddSegmentButton } from "./ItineraryAddSegmentButton.js";

afterEach(cleanup);

// Mantine's Menu reads matchMedia, which happy-dom omits.
beforeEach(() => {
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
});

afterEach(() => vi.unstubAllGlobals());

type BoundItinerary = NonNullable<Parameters<UiStore["setActiveItinerary"]>[0]>;

const ACTIVITY_ID = "activity-1";
const mintedAt = new Date("2026-01-01T00:00:00.000Z");

/** An open itinerary of the bound activity that holds no segment yet. */
const emptyItinerary: BoundItinerary = {
  activity_id: ACTIVITY_ID,
  ascent: null,
  count: { groups: 0, segments: 0, waypoints: 0 },
  created_at: mintedAt,
  created_by: { id: "00000000-0000-0000-0000-000000000001" },
  description: null,
  distance: null,
  groups: [],
  has_unpublished_changes: false,
  id: "itin-1",
  is_private: true,
  is_verified: false,
  name: "Traverse",
  organization_id: "org-1",
  published_at: null,
  revision: 1,
  etag: '"d1"',
  segments: [],
  status: "draft",
  updated_at: mintedAt,
  waypoints: [],
};

/** A one-activity catalog whose activity holds the given capabilities. */
const catalogOf = (capabilities: ActivityCapabilities): readonly CategoryActivities[] => [
  {
    children: [
      {
        capabilities,
        id: ACTIVITY_ID,
        locales: { ...emptyLocales, en: { name: "Activity" } },
        slug: "hiking-and-trail",
      },
    ],
    id: "category-1",
    locales: { ...emptyLocales, en: { name: "Category" } },
    slug: "category",
  },
];

const bus = studioToolBus();
let store: UiStoreApi;
let context: StudioToolContext;
let dispatch = vi.spyOn(bus, "dispatch");

beforeEach(() => {
  // The runner takes every spy off before each test, so the spy on the bus is set per test.
  dispatch = vi.spyOn(bus, "dispatch");
  store = createUiStore();
  store.getState().setActiveItinerary(emptyItinerary);
  context = fakeStudioToolContext({
    bus,
    capabilities: new Set<StudioCapability>(["authenticated", "editor", "embedding"]),
    ui: store,
  });
});

const mountBound = (activities: readonly CategoryActivities[]) =>
  render(
    <MantineProvider env="test">
      <StudioProvider data={{ activities, bus: bus, context: context, store: store }}>
        <ItineraryAddSegmentButton />
      </StudioProvider>
    </MantineProvider>,
  );

test("an activity no engine serves gets no add control", () => {
  const { container } = mountBound(
    catalogOf({ analysis: true, default_speed: 5, directions: false, linestring: false }),
  );

  expect(container.querySelector("button")).toBeNull();
});

test("an activity one engine serves appends in that engine", async () => {
  mountBound(catalogOf({ analysis: true, default_speed: 5, directions: false, linestring: true }));

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Add segment" }));
  });

  expect(store.getState().segmentEditSession).toMatchObject({
    activitySlug: "hiking-and-trail",
    draftName: "Segment #1",
    mode: "linestring",
  });
});

test("a catalog that has not resolved still offers a freehand draw", () => {
  mountBound([]);

  expect(screen.getByRole("button", { name: "Add segment" })).toBeTruthy();
});

test("a begin the studio refuses is said in the map alert, under the insert sentence", async () => {
  // A routed begin with no map to route on is refused before anything is taken, and the press
  // would read as missed if the control dropped the answer.
  mountBound(catalogOf({ analysis: true, default_speed: 5, directions: true, linestring: false }));

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Add segment" }));
  });

  expect(store.getState().segmentEditSession).toBeNull();
  expect(dispatch).toHaveBeenCalledWith(
    context,
    "studio.alert.show",
    expect.objectContaining({
      level: "error",
      message: expect.stringContaining("A segment could not be inserted here."),
    }),
  );
});
