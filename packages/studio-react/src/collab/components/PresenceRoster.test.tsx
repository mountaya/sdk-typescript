// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, render, screen, within } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { emailLocalPart, type PeerNameResolver } from "@mountaya/elements/collab";
import type { ItineraryWithDetails } from "@mountaya/elements/data";
import { type CollabResource, createUiStore, type UiStoreApi, type Zone } from "@mountaya/studio";

import { StudioProvider } from "../../headless/providers/studio.js";
import { PresenceRoster } from "./PresenceRoster.js";

/**
 * The directory a host supplies through the peer-name seam.
 *
 * It folds the display name over the email local part because that is the rule a host's own
 * binding applies (a member who has never set a name is still somebody the roster can name),
 * and the cases below assert both halves of it. Written out here rather than stubbed onto a
 * console read, so what is under test is the ROSTER rather than a stand-in for the lookup.
 */
const directory = { value: [] as { email: string; id: string; name?: string }[] };

const resolvePeerName = (): PeerNameResolver => (userId) => {
  const found = directory.value.find((entry) => entry.id === userId);

  return found ? (found.name ?? emailLocalPart(found.email)) : null;
};

// happy-dom runs no floating-ui, so the real Tooltip never mounts its label on
// hover; render the label inline beside its target so a test can read the resolved
// collaborator name, and echo the requested position onto that node so a test can
// assert placement. The rest of @mantine/core stays the real implementation.
vi.mock("@mantine/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@mantine/core")>();

  return {
    ...actual,
    Tooltip: ({
      children,
      label,
      position,
    }: {
      children: ReactNode;
      label: ReactNode;
      position?: string;
    }) => (
      <>
        {children}
        <span data-tooltip-position={position}>{label}</span>
      </>
    ),
  };
});

afterEach(cleanup);

beforeEach(() => {
  directory.value = [];
});

const member = (id: string, email: string, name?: string) => ({ email, id, name });

const itineraryFixture: ItineraryWithDetails = {
  activity_id: "act-1",
  ascent: null,
  count: { groups: 0, segments: 0, waypoints: 0 },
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

const zoneFixture: Zone = {
  created_at: new Date("2024-01-01T00:00:00Z"),
  created_by: { id: "user-self" },
  description: "Zone",
  end_at: null,
  etag: '"d1"',
  geojson: {
    geometry: {
      coordinates: [
        [
          [6, 45],
          [6.1, 45],
          [6.1, 45.1],
          [6, 45],
        ],
      ],
      type: "Polygon",
    },
    properties: {},
    type: "Feature",
  } as Zone["geojson"],
  has_unpublished_changes: false,
  id: "zone-1",
  is_private: true,
  level: "info",
  mode: "polygon",
  name: "Zone",
  organization_id: "org-1",
  published_at: null,
  revision: 1,
  source: null,
  start_at: null,
  status: "draft",
  updated_at: new Date("2024-01-01T00:00:00Z"),
};

// The itinerary fixture is id "it-1", the zone fixture id "zone-1"; each roster reads
// the peers under its own resource slot.
const itineraryResource: CollabResource = { id: "it-1", kind: "itineraries" };
const zoneResource: CollabResource = { id: "zone-1", kind: "zones" };

const renderRoster = (store: UiStoreApi, resource: CollabResource): ReactElement => (
  <MantineProvider>
    <StudioProvider behavior={{ resolvePeerName: resolvePeerName }} data={{ store: store }}>
      <PresenceRoster resource={resource} />
    </StudioProvider>
  </MantineProvider>
);

test("renders an avatar per peer with initials, palette color, and a name tooltip", () => {
  directory.value = [
    member("u1", "alice@example.com", "Alice Bright"),
    member("u2", "carol.dee@example.com"),
  ];
  const store = createUiStore();
  store.getState().setActiveItinerary(itineraryFixture);
  store.getState().collabApplyPresenceSnapshot(itineraryResource, [
    { connectedAt: 1, userId: "u1" },
    { connectedAt: 2, userId: "u2" },
  ]);

  const { container } = render(renderRoster(store, itineraryResource));

  // The slice holds only peers (never the local user), so exactly the two seeded
  // collaborators render, with no phantom self avatar.
  expect(container.querySelectorAll(".mantine-Avatar-root")).toHaveLength(2);

  // Initials come from the resolved display name; the name rides the tooltip label.
  expect(screen.getByText("AB")).toBeTruthy();
  expect(screen.getByText("Alice Bright")).toBeTruthy();
  // A member with no display name falls back to the email local-part.
  expect(screen.getByText("carol.dee")).toBeTruthy();

  // Each avatar paints in its own collaborator's palette color, written out: `u1` and `u2` sit
  // at two places of the palette, neither the first, so an avatar in the other's color, or both
  // in one, is a wrong one here. The rule read back would agree with any answer it gave.
  const painted = (initials: string): string =>
    screen.getByText(initials).closest(".mantine-Avatar-root")?.getAttribute("style") ?? "";
  expect(painted("AB")).toContain("#4c6ef5");
  expect(painted("AB")).not.toContain("#e64980");
  expect(painted("CA")).toContain("#e64980");
  expect(painted("CA")).not.toContain("#4c6ef5");
});

test("shows exactly two avatars and no overflow for two peers", () => {
  const store = createUiStore();
  store.getState().setActiveItinerary(itineraryFixture);
  store.getState().collabApplyPresenceSnapshot(itineraryResource, [
    { connectedAt: 1, userId: "u1" },
    { connectedAt: 2, userId: "u2" },
  ]);

  const { container } = render(renderRoster(store, itineraryResource));

  // Two peers sit exactly at the visible cap, so the roster stays at two avatars with no
  // "+N" overflow avatar.
  expect(container.querySelectorAll(".mantine-Avatar-root")).toHaveLength(2);
  expect(screen.queryByText(/^\+/)).toBeNull();
});

test("collapses a third peer into a +1 overflow avatar", () => {
  const store = createUiStore();
  store.getState().setActiveItinerary(itineraryFixture);
  store.getState().collabApplyPresenceSnapshot(itineraryResource, [
    { connectedAt: 1, userId: "u1" },
    { connectedAt: 2, userId: "u2" },
    { connectedAt: 3, userId: "u3" },
  ]);

  render(renderRoster(store, itineraryResource));

  // Two visible avatars plus a single "+1" overflow avatar for the third peer.
  expect(screen.getByText("+1")).toBeTruthy();
});

test("collapses everything past the first two peers into one +N overflow avatar", () => {
  const store = createUiStore();
  store.getState().setActiveItinerary(itineraryFixture);
  store.getState().collabApplyPresenceSnapshot(itineraryResource, [
    { connectedAt: 1, userId: "u1" },
    { connectedAt: 2, userId: "u2" },
    { connectedAt: 3, userId: "u3" },
    { connectedAt: 4, userId: "u4" },
    { connectedAt: 5, userId: "u5" },
  ]);

  const { container } = render(renderRoster(store, itineraryResource));

  // Two visible avatars plus one "+3" overflow avatar for the remaining three peers:
  // three Avatar roots in total, never one per hidden peer.
  expect(screen.getByText("+3")).toBeTruthy();
  expect(container.querySelectorAll(".mantine-Avatar-root")).toHaveLength(3);
});

test("renders nothing when no peer is present", () => {
  const store = createUiStore();
  store.getState().setActiveItinerary(itineraryFixture);

  const { container } = render(renderRoster(store, itineraryResource));

  expect(container.querySelector(".mantine-Avatar-root")).toBeNull();
});

test("renders the roster on an open zone surface with no itinerary loaded", () => {
  directory.value = [member("u1", "alice@example.com", "Alice Bright")];
  const store = createUiStore();
  // A zone open on its own (no active itinerary) still names collaborators, resolving
  // the org from the active zone (the collab org helper reads the zone before the
  // itinerary), so the presence roster reaches full parity on the zone panel.
  store.getState().setActiveZone(zoneFixture);
  store.getState().collabApplyPresenceSnapshot(zoneResource, [{ connectedAt: 1, userId: "u1" }]);

  render(renderRoster(store, zoneResource));

  expect(screen.getByText("Alice Bright")).toBeTruthy();
});

test("each roster avatar exposes the collaborator's name as its accessible name", () => {
  directory.value = [
    member("u1", "alice@example.com", "Alice Bright"),
    member("u2", "carol.dee@example.com"),
  ];
  const store = createUiStore();
  store.getState().setActiveItinerary(itineraryFixture);
  store.getState().collabApplyPresenceSnapshot(itineraryResource, [
    { connectedAt: 1, userId: "u1" },
    { connectedAt: 2, userId: "u2" },
  ]);

  render(renderRoster(store, itineraryResource));

  // role="img" + aria-label voice the collaborator's name directly to a screen reader,
  // not only through the hover tooltip.
  expect(screen.getByRole("img", { name: "Alice Bright" })).toBeTruthy();
  expect(screen.getByRole("img", { name: "carol.dee" })).toBeTruthy();
});

test("the +N overflow avatar names the hidden collaborators via tooltip and accessible name", () => {
  directory.value = [
    member("u1", "a@example.com", "Ada"),
    member("u2", "b@example.com", "Ben"),
    member("u3", "c@example.com", "Cara"),
    member("u4", "d@example.com", "Dan"),
    member("u5", "e@example.com", "Eve"),
    member("u6", "f@example.com", "Fay"),
  ];
  const store = createUiStore();
  store.getState().setActiveItinerary(itineraryFixture);
  store.getState().collabApplyPresenceSnapshot(itineraryResource, [
    { connectedAt: 1, userId: "u1" },
    { connectedAt: 2, userId: "u2" },
    { connectedAt: 3, userId: "u3" },
    { connectedAt: 4, userId: "u4" },
    { connectedAt: 5, userId: "u5" },
    { connectedAt: 6, userId: "u6" },
  ]);

  render(renderRoster(store, itineraryResource));

  // The four collaborators past the first two are named in the overflow copy (as the
  // tooltip label and as the avatar's own accessible name), so the "+4" is never
  // anonymous. Asserted by content (not join order) so it stays robust.
  expect(screen.getByText(/^4 more collaborators: /)).toBeTruthy();
  const overflow = screen.getByRole("img", { name: /^4 more collaborators: / });
  expect(overflow.getAttribute("aria-label")).toContain("Cara");
  expect(overflow.getAttribute("aria-label")).toContain("Dan");
  expect(overflow.getAttribute("aria-label")).toContain("Eve");
  expect(overflow.getAttribute("aria-label")).toContain("Fay");
});

test("every roster tooltip opens beneath its avatar", () => {
  directory.value = [
    member("u1", "a@example.com", "Ada"),
    member("u2", "b@example.com", "Ben"),
    member("u3", "c@example.com", "Cara"),
  ];
  const store = createUiStore();
  store.getState().setActiveItinerary(itineraryFixture);
  store.getState().collabApplyPresenceSnapshot(itineraryResource, [
    { connectedAt: 1, userId: "u1" },
    { connectedAt: 2, userId: "u2" },
    { connectedAt: 3, userId: "u3" },
  ]);

  const { container } = render(renderRoster(store, itineraryResource));

  // Both visible-avatar tooltips and the overflow tooltip open on the "bottom" edge, so a
  // label drops clear of the header the roster sits in rather than the themed "left".
  const tooltips = container.querySelectorAll("[data-tooltip-position]");
  expect(tooltips).toHaveLength(3);
  for (const tooltip of tooltips) {
    expect(tooltip.getAttribute("data-tooltip-position")).toBe("bottom");
  }
});

test("a concurrent itinerary and zone each show only their own resource's peers", () => {
  directory.value = [
    member("u1", "alice@example.com", "Alice Bright"),
    member("u2", "ben@example.com", "Ben Carter"),
  ];
  const store = createUiStore();
  // An itinerary AND a zone are open at once. Peer A joined the itinerary session, peer B
  // the zone session; each roster reads only ITS resource's peers, so neither shows the
  // other's collaborator (the isolation the per-resource slice delivers).
  store.getState().setActiveItinerary(itineraryFixture);
  store.getState().setActiveZone(zoneFixture);
  store
    .getState()
    .collabApplyPresenceSnapshot(itineraryResource, [{ connectedAt: 1, userId: "u1" }]);
  store.getState().collabApplyPresenceSnapshot(zoneResource, [{ connectedAt: 2, userId: "u2" }]);

  render(
    <MantineProvider>
      <StudioProvider behavior={{ resolvePeerName: resolvePeerName }} data={{ store: store }}>
        <div data-testid="itinerary-roster">
          <PresenceRoster resource={itineraryResource} />
        </div>
        <div data-testid="zone-roster">
          <PresenceRoster resource={zoneResource} />
        </div>
      </StudioProvider>
    </MantineProvider>,
  );

  const itineraryRoster = within(screen.getByTestId("itinerary-roster"));
  const zoneRoster = within(screen.getByTestId("zone-roster"));

  // The itinerary roster shows peer A and never peer B; the zone roster the reverse.
  expect(itineraryRoster.getByText("Alice Bright")).toBeTruthy();
  expect(itineraryRoster.queryByText("Ben Carter")).toBeNull();
  expect(zoneRoster.getByText("Ben Carter")).toBeTruthy();
  expect(zoneRoster.queryByText("Alice Bright")).toBeNull();
});
