// @vitest-environment happy-dom

import type { ItineraryWithDetails } from "@mountaya/elements/data";
import { createIconProvider } from "@mountaya/elements/icons";

/** A marker set carrying artwork for the activity these fixtures name. */
const markerIcons = createIconProvider({
  markup: { "activity-hiking-and-trail": '<path d="M2 16 L9 3 L16 16 Z" />' },
  name: "test-markers",
  paint: "fill",
});

import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";
import { emptyLocales } from "@mountaya/elements/testing";
import type { CategoryActivities } from "@mountaya/studio";
import { createUiStore, type UiStoreApi } from "@mountaya/studio";

import { StudioProvider } from "../../headless/providers/studio.js";
import { ItineraryHeaderIdentity } from "./ItineraryHeaderIdentity.js";

// The measurements read the itinerary view and the live-edit overlay. Neither says
// anything about the activity this file is about, and both are covered by their own
// suites, so they are stubbed to an itinerary with no geometry: the state where the
// line is the activity alone.
vi.mock("../providers/ItineraryViewProvider.js", () => ({
  useItineraryView: () => ({ source: { segments: [] } }),
}));
vi.mock("../../headless/hooks/useLiveAwareSegments.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/hooks/useLiveAwareSegments.js")>()),
  useLiveAwareSegments: () => [],
}));

vi.mock("../../headless/providers/studio.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/providers/studio.js")>()),
  // The catalog is a context read rather than a query, so the override belongs to the
  // module that owns the context: on the data package it would name nothing.
  useStudioActivities: () => activities,
}));

// The catalog arrives on the studio's own seam, reassigned per test so one case resolves the
// chip and another leaves it unresolved. The seam is ALWAYS an array (a host whose query is
// in flight hands down no catalog and the provider substitutes an empty one), so unresolved
// is spelled `[]`.
let activities: readonly CategoryActivities[] = [];
vi.mock("@mountaya/client-react", async () => {
  const actual =
    await vi.importActual<typeof import("@mountaya/client-react")>("@mountaya/client-react");

  return { ...actual };
});

/** makeItinerary is the open itinerary the header describes. */
const makeItinerary = (overrides: Partial<ItineraryWithDetails> = {}): ItineraryWithDetails =>
  ({
    activity_id: "activity-1",
    ascent: null,
    count: { groups: 0, segments: 0, waypoints: 0 },
    created_at: new Date("2024-01-01T00:00:00Z"),
    created_by: { id: "user-1" },
    description: null,
    distance: null,
    groups: [],
    has_unpublished_changes: false,
    id: "itin-1",
    is_private: true,
    is_verified: false,
    name: "Alpine crossing",
    organization_id: "org-1",
    published_at: null,
    revision: 1,
    etag: '"d1"',
    segments: [],
    status: "draft",
    updated_at: new Date("2024-01-01T00:00:00Z"),
    waypoints: [],
    ...overrides,
  }) satisfies ItineraryWithDetails;

const mount = (itinerary: ItineraryWithDetails) => {
  const ui: UiStoreApi = createUiStore();
  ui.getState().setActiveItinerary(itinerary);

  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={new QueryClient()}>
      <StudioProvider data={{ store: ui }}>
        <MantineProvider>
          {/* The badge resolves its silhouette through the marker seam, and the published
              default carries no activity artwork, so the harness installs a table that
              answers, or the badge renders nothing and this suite measures an absence. */}
          <MountayaElementsProvider markerIcons={markerIcons}>{children}</MountayaElementsProvider>
        </MantineProvider>
      </StudioProvider>
    </QueryClientProvider>
  );

  return render(<ItineraryHeaderIdentity />, { wrapper });
};

afterEach(() => {
  activities = [];
  cleanup();
});

test("names the activity the itinerary is routed for, and says it cannot change", () => {
  // The catalog is a list of CATEGORIES, each holding the activities themselves:
  // activityForId walks the children, not the top level.
  activities = [
    {
      children: [
        {
          capabilities: { analysis: true, default_speed: 4, directions: true, linestring: true },
          id: "activity-1",
          locales: { ...emptyLocales, en: { name: "Hiking" } },
          slug: "hiking-and-trail",
        },
        {
          capabilities: { analysis: true, default_speed: 4, directions: true, linestring: true },
          id: "activity-2",
          locales: { ...emptyLocales, en: { name: "Ski touring" } },
          slug: "ski-touring",
        },
      ],
      id: "category-1",
      locales: { de: null, en: null, es: null, fr: null, it: null, ja: null, zh: null },
      slug: "onfoot",
    },
  ];
  mount(makeItinerary());

  // The activity is fixed at creation because it drives routing and recommendations,
  // so it is a readout and never a control. It carries no padlock (a padlock earns
  // its place beside a control someone might try to use, and there is none here), but
  // the reason itself stays reachable without a pointer.
  expect(screen.getByText("Hiking")).not.toBeNull();
  expect(
    screen.getByText(
      "The activity drives smart routing and recommendations and can't be changed after creation.",
    ),
  ).not.toBeNull();
});

test("leads the line with the activity silhouette, sized to it rather than to a list row", () => {
  activities = [
    {
      children: [
        {
          capabilities: { analysis: true, default_speed: 4, directions: true, linestring: true },
          id: "activity-1",
          locales: { ...emptyLocales, en: { name: "Hiking" } },
          slug: "hiking-and-trail",
        },
      ],
      id: "category-1",
      locales: { de: null, en: null, es: null, fr: null, it: null, ja: null, zh: null },
      slug: "onfoot",
    },
  ];
  const { container } = mount(makeItinerary());

  // The glyph is the mark the reader recognises before they read the word: the same
  // one the list row they arrived from wore. It is the zone source badge's reduced
  // step, not the list's full one, because this rides inline with xs text.
  const badge = container.querySelector<HTMLElement>("[style*='--mtya-activity-badge-size']");
  expect(badge).not.toBeNull();
  expect(badge?.style.getPropertyValue("--mtya-activity-badge-size")).toBe("1.1rem");
  expect(badge?.style.getPropertyValue("--mtya-activity-glyph-size")).toBe("0.7rem");
});

test("stands the activity down while the catalog is unresolved", () => {
  const { container } = mount(makeItinerary());

  // A name still loading shows nothing rather than an empty slot with a reason
  // attached to it, and no orphan glyph beside the missing word.
  expect(screen.queryByText("Hiking")).toBeNull();
  expect(container.querySelector("[style*='--mtya-activity-badge-size']")).toBeNull();
  expect(
    screen.queryByText(
      "The activity drives smart routing and recommendations and can't be changed after creation.",
    ),
  ).toBeNull();
});

test("says nothing about publication", () => {
  mount(
    makeItinerary({
      has_unpublished_changes: true,
      published_at: new Date("2026-07-01T09:00:00Z"),
      status: "published",
    }),
  );

  // Publication is a statement about a second copy of the itinerary that other people
  // see, not about the thing being edited. It has its own band directly below (see
  // ItinerarySubHeader), and naming the state in both is how the two drift into
  // disagreeing, so the header must not carry the badge or its sentence at all.
  expect(screen.queryByText("Modified")).toBeNull();
  expect(screen.queryByText("Draft")).toBeNull();
  expect(screen.queryByText("Edited since you last published.")).toBeNull();
});
