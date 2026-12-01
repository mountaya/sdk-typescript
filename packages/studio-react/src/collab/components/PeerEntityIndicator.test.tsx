// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import type { PeerNameResolver } from "@mountaya/elements/collab";
import type { ItineraryWithDetails } from "@mountaya/elements/data";
import { type CollabResource, createUiStore, type UiStoreApi } from "@mountaya/studio";

import { StudioProvider } from "../../headless/providers/studio.js";
import { PeerEntityIndicator } from "./PeerEntityIndicator.js";

/**
 * The directory a host supplies through the peer-name seam. Written out rather than stubbed
 * onto a member read, so what is under test is the indicator rather than a stand-in for the
 * lookup, and so a studio with no directory at all is expressible, which is the case the
 * name-less sentences below cover.
 */
const directory = { value: new Map<string, string>() };
const resolvePeerName = (): PeerNameResolver => (userId) => directory.value.get(userId) ?? null;

// happy-dom runs no floating-ui; render each tooltip's label inline so a test can
// read the "{name} is viewing / editing" copy without a hover.
vi.mock("@mantine/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@mantine/core")>();

  return {
    ...actual,
    Tooltip: ({ children, label }: { children: ReactNode; label: ReactNode }) => (
      <>
        {children}
        <span>{label}</span>
      </>
    ),
  };
});

afterEach(cleanup);

beforeEach(() => {
  directory.value = new Map([
    ["u1", "Alice Bright"],
    ["u2", "Ben Carter"],
  ]);
});

const itineraryFixture: ItineraryWithDetails = {
  activity_id: "act-1",
  ascent: null,
  count: { groups: 0, segments: 1, waypoints: 0 },
  created_at: new Date("2024-01-01T00:00:00Z"),
  created_by: { id: "user-self" },
  description: null,
  distance: null,
  groups: [],
  has_unpublished_changes: false,
  id: "it-1",
  is_private: true,
  is_verified: false,
  name: "Itinerary",
  organization_id: "org-1",
  published_at: null,
  revision: 1,
  etag: '"d1"',
  segments: [],
  status: "draft",
  updated_at: new Date("2024-01-01T00:00:00Z"),
  waypoints: [],
};

// The itinerary fixture is id "it-1"; the indicator reads segment/waypoint live state
// under that itinerary resource's slot.
const itineraryResource: CollabResource = { id: "it-1", kind: "itineraries" };

const renderIndicator = (
  store: UiStoreApi,
  kind: "segment" | "waypoint",
  id: string,
): ReactElement => (
  <MantineProvider>
    <StudioProvider behavior={{ resolvePeerName: resolvePeerName }} data={{ store: store }}>
      <PeerEntityIndicator id={id} kind={kind} />
    </StudioProvider>
  </MantineProvider>
);

test("shows a viewing avatar for a peer whose selection matches the entity", () => {
  const store = createUiStore();
  store.getState().setActiveItinerary(itineraryFixture);
  store
    .getState()
    .collabApplyPresenceSnapshot(itineraryResource, [{ connectedAt: 1, userId: "u1" }]);
  store
    .getState()
    .collabSetPeerSelection(itineraryResource, "u1", { id: "seg-1", kind: "segment" });

  render(renderIndicator(store, "segment", "seg-1"));

  expect(screen.getByText("Alice Bright is viewing.")).toBeTruthy();
  // role="img" + aria-label voice the "is viewing" awareness to a screen reader, not
  // only through the hover tooltip.
  expect(screen.getByRole("img", { name: "Alice Bright is viewing." })).toBeTruthy();
});

test("shows a lock badge naming the collaborator editing the entity", () => {
  const store = createUiStore();
  store.getState().setActiveItinerary(itineraryFixture);
  store.getState().collabSetLock(itineraryResource, "segment", "seg-1", "u2");

  const { container } = render(renderIndicator(store, "segment", "seg-1"));

  expect(screen.getByText("Ben Carter is editing this. Try again when they're done.")).toBeTruthy();
  // The pencil badge's wrapping element owns the accessible name (role="img" + aria-label), so
  // a screen reader hears WHO is editing rather than a nameless icon, and that named
  // element is what carries the badge glyph.
  const badge = screen.getByRole("img", {
    name: "Ben Carter is editing this. Try again when they're done.",
  });
  expect(badge.querySelector("svg")).toBeTruthy();
  // The badge is the only chrome an uncontested-but-locked row grows: no viewer avatar.
  expect(container.querySelector(".mantine-Avatar-root")).toBeNull();
});

test("ignores a peer selection or lock on a different entity", () => {
  const store = createUiStore();
  store.getState().setActiveItinerary(itineraryFixture);
  store
    .getState()
    .collabApplyPresenceSnapshot(itineraryResource, [{ connectedAt: 1, userId: "u1" }]);
  store
    .getState()
    .collabSetPeerSelection(itineraryResource, "u1", { id: "seg-1", kind: "segment" });
  store.getState().collabSetLock(itineraryResource, "segment", "seg-1", "u2");

  // A different segment id has no viewer and no lock, so the indicator is empty.
  render(renderIndicator(store, "segment", "seg-2"));

  // No named awareness badge at all: neither a viewer avatar nor the lock badge.
  expect(screen.queryAllByRole("img")).toHaveLength(0);
  expect(screen.queryByText("Alice Bright is viewing.")).toBeNull();
});

test("renders nothing when no peer views or holds the entity", () => {
  const store = createUiStore();
  store.getState().setActiveItinerary(itineraryFixture);

  const { container } = render(renderIndicator(store, "waypoint", "wp-1"));

  // The indicator renders its Group wrapper only when contested; an uncontested
  // entity emits no chrome at all.
  expect(container.querySelector(".mantine-Group-root")).toBeNull();
  expect(container.querySelector(".mantine-Avatar-root")).toBeNull();
  expect(screen.queryAllByRole("img")).toHaveLength(0);
});

test("a viewer or lock in a concurrently-open zone never badges an itinerary row", () => {
  const store = createUiStore();
  store.getState().setActiveItinerary(itineraryFixture);
  // The zone session's slice slot carries a peer focused on an id that matches an
  // itinerary segment, plus a lock keyed the same "{kind}/{id}" vocabulary. The indicator
  // scopes to the OPEN ITINERARY resource, so neither the zone's viewer nor its lock ever
  // reaches a segment row: the cross-contamination the per-resource slice rules out.
  const zoneResource: CollabResource = { id: "zone-1", kind: "zones" };
  store.getState().collabApplyPresenceSnapshot(zoneResource, [{ connectedAt: 1, userId: "u1" }]);
  store.getState().collabSetPeerSelection(zoneResource, "u1", { id: "seg-1", kind: "segment" });
  store.getState().collabSetLock(zoneResource, "segment", "seg-1", "u2");

  const { container } = render(renderIndicator(store, "segment", "seg-1"));

  // No viewer avatar and no lock badge: the zone session's live picture stays in the zone
  // panel and never contaminates an itinerary row.
  expect(container.querySelector(".mantine-Avatar-root")).toBeNull();
  expect(screen.queryAllByRole("img")).toHaveLength(0);
});
