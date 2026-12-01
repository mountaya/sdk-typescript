// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import type { ItineraryWaypoint, ItineraryWithDetails } from "@mountaya/elements/data";
import {
  createUiStore,
  type StudioCapability,
  type StudioToolContext,
  type StudioUrlSeam,
  type ToolBus,
  type UiStoreApi,
} from "@mountaya/studio";

import {
  type StudioOrganizations,
  StudioOrganizationsProvider,
} from "../../headless/providers/organizations.js";
import { StudioProvider } from "../../headless/providers/studio.js";
import { viewerWith } from "../../testing/viewer.js";

/**
 * The waypoint menu's "Reachability from here", apart from the list's own suite: the item is
 * the zone editor's door from a waypoint, so what it reads is the roster and the space browsed
 * rather than anything of the list.
 */

// The grant each case renders under, and the space its address bar names: hoisted holders,
// because a module mock is evaluated before any test body runs.
const held = vi.hoisted(() => ({
  agentDriving: false,
  capabilities: new Set<string>(["authenticated", "editor"]),
  url: null as StudioUrlSeam | null,
}));

const dispatch = vi.hoisted(() =>
  vi.fn(async (..._args: unknown[]) => ({ ok: true as const, summary: "" }) as unknown),
);

vi.mock("../../headless/hooks/useStudioDispatch.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/hooks/useStudioDispatch.js")>()),
  useStudioDispatch: () => ({ dispatch, pending: false }),
}));

vi.mock("../../headless/providers/studio.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/providers/studio.js")>()),
  useCapability: (capability: string) => held.capabilities.has(capability),
}));

vi.mock("../../headless/hooks/useAgentDriving.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/hooks/useAgentDriving.js")>()),
  useAgentDriving: () => held.agentDriving,
}));

vi.mock("../../headless/hooks/useStudioUrl.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("../../headless/hooks/useStudioUrl.js")>();

  return {
    ...original,
    useStudioUrl: () => {
      // The host's own seam is read on every render, as the hook it stands in for reads it.
      const hosted = original.useStudioUrl();

      return held.url ?? hosted;
    },
  };
});

const { ItineraryWaypointList } = await import("./ItineraryWaypointList.js");

beforeEach(() => {
  dispatch.mockClear();
  dispatch.mockImplementation(async () => ({ ok: true as const, summary: "" }));
  held.agentDriving = false;
  held.capabilities = new Set(["authenticated", "editor"]);
  held.url = null;
});

afterEach(cleanup);

/** browsing mirrors an address bar that names the space the reader browses. */
const browsing = (organizationId: string | undefined): StudioUrlSeam => {
  const slice = organizationId === undefined ? {} : { organization_id: organizationId };

  return { read: () => slice, readOnce: () => slice, subscribe: () => () => {}, write: () => {} };
};

/** A roster whose one organization keeps zones, and whose personal space keeps none. */
const roster = (overrides: Partial<StudioOrganizations> = {}): StudioOrganizations => ({
  isPersonalScope: (organizationId) => organizationId == null,
  readable: { isPending: false, options: [] },
  writable: {
    defaultOrganizationId: "org-1",
    options: [{ id: "org-1", label: "Trail Team", role: "owner" }],
    writableOrgIds: new Set(["org-1"]),
  },
  writeRefusal: (resource, organizationId) =>
    resource === "zone" && organizationId == null ? "personal" : null,
  ...overrides,
});

const waypoint: ItineraryWaypoint = {
  amenities: [],
  color: "#2196f3",
  contact: null,
  created_at: new Date("2024-01-01T00:00:00Z"),
  created_by: { id: "user-1" },
  description: null,
  geojson: { coordinates: [6.86, 45.83], type: "Point" },
  icon: "droplet",
  id: "wp-a",
  itinerary_id: "itin-1",
  media: null,
  mode: "point",
  name: "Mountain Spring",
  position: 0,
  properties: null,
  revision: 1,
  timing: null,
};

/** The reader `viewerWith` signs in, who wrote the itinerary, so a personal one is theirs to edit. */
const READER_ID = "00000000-0000-0000-0000-000000000001";

const itinerary = (organizationId: string | null): ItineraryWithDetails => ({
  activity_id: "activity-1",
  ascent: 0,
  count: { groups: 0, segments: 0, waypoints: 1 },
  created_at: new Date("2024-01-01T00:00:00Z"),
  created_by: { id: READER_ID },
  description: null,
  distance: 0,
  etag: '"d1"',
  groups: [],
  has_unpublished_changes: false,
  id: "itin-1",
  is_private: true,
  is_verified: false,
  name: "Test itinerary",
  organization_id: organizationId,
  published_at: null,
  revision: 1,
  segments: [],
  status: "draft",
  updated_at: new Date("2024-01-01T00:00:00Z"),
  waypoints: [waypoint],
});

const bus = { dispatch, dispatchUnsafe: dispatch } as unknown as ToolBus<StudioToolContext>;

/**
 * renderList mounts the open itinerary's waypoint list under a roster, opens the row's menu, and
 * answers its items: none where the row offers no menu, as a row the reader may not edit does.
 */
const renderList = async (
  organizationId: string | null,
  organizations: StudioOrganizations = roster(),
): Promise<string[]> => {
  const ui: UiStoreApi = createUiStore();
  ui.getState().setActiveItinerary(itinerary(organizationId));
  const context = {
    capabilities: new Set<StudioCapability>(["authenticated", "editor"]),
    viewer: viewerWith({ entitlements: [] }),
  } as unknown as StudioToolContext;

  render(
    <StudioProvider data={{ bus, context, store: ui }}>
      <StudioOrganizationsProvider organizations={organizations}>
        <MantineProvider>
          <ItineraryWaypointList />
        </MantineProvider>
      </StudioOrganizationsProvider>
    </StudioProvider>,
  );

  // A row a run or a peer holds keeps its trigger, disabled: it opens nothing.
  const trigger = screen.queryByRole("button", { name: /^Waypoint actions/ });
  if (
    trigger === null ||
    trigger.getAttribute("aria-disabled") === "true" ||
    trigger.hasAttribute("disabled")
  ) {
    return [];
  }

  fireEvent.click(trigger);

  return (await screen.findAllByRole("menuitem")).map((item) => item.textContent ?? "");
};

test("a waypoint of an organization that keeps zones offers Reachability from here, among the editors", async () => {
  const items = await renderList("org-1");

  // It opens an editor, so it stands in the editor band: after the details and before the move.
  expect(items).toEqual([
    "Rename",
    "Edit details",
    "Reachability from here",
    "Move on map",
    "Delete",
  ]);
});

test("Reachability from here opens the zone editor measuring from the waypoint", async () => {
  await renderList("org-1");

  fireEvent.click(screen.getByText("Reachability from here"));

  await waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith("studio.zone.createBegin", {
      method: "reachability",
      origin: [6.86, 45.83],
    }),
  );
  expect(dispatch).not.toHaveBeenCalledWith("studio.alert.show", expect.anything());
});

test("a refused start is told on the map alert, and a kept edit is told nothing", async () => {
  dispatch.mockImplementation(async (...args: unknown[]) =>
    args[0] === "studio.zone.createBegin"
      ? { code: "edit-in-progress", error: "zone create: an edit is armed", ok: false }
      : { ok: true as const, summary: "" },
  );
  await renderList("org-1");

  fireEvent.click(screen.getByText("Reachability from here"));

  await waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith(
      "studio.alert.show",
      expect.objectContaining({ level: "info" }),
    ),
  );

  cleanup();
  dispatch.mockClear();
  dispatch.mockImplementation(async (...args: unknown[]) =>
    args[0] === "studio.zone.createBegin"
      ? { code: "confirmation-denied", error: "kept the open edit", ok: false }
      : { ok: true as const, summary: "" },
  );
  await renderList("org-1");

  fireEvent.click(screen.getByText("Reachability from here"));

  await waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith("studio.zone.createBegin", expect.anything()),
  );
  expect(dispatch).not.toHaveBeenCalledWith("studio.alert.show", expect.anything());
});

test("a personal itinerary is offered no reachability: it names no organization to keep the zone in", async () => {
  const items = await renderList(null);

  // The row is the reader's to edit, so the menu stands, without the item.
  expect(items).toContain("Edit details");
  expect(items).not.toContain("Reachability from here");
});

test("an organization whose agreement keeps no zone is offered none", async () => {
  const items = await renderList(
    "org-1",
    roster({ writeRefusal: (resource) => (resource === "zone" ? "agreement" : null) }),
  );

  expect(items).not.toContain("Reachability from here");
});

test("an organization where the reader holds no write role is offered none", async () => {
  const items = await renderList(
    "org-2",
    roster({
      readable: {
        isPending: false,
        options: [{ id: "org-2", label: "Guides", role: "viewer" }],
      },
    }),
  );

  expect(items).not.toContain("Reachability from here");
});

test("browsing the personal space, an organization's waypoint is offered no reachability", async () => {
  held.url = browsing(undefined);

  const items = await renderList("org-1");

  expect(items).not.toContain("Reachability from here");
});

test("browsing the organization's space, its waypoint is offered reachability", async () => {
  held.url = browsing("org-1");

  const items = await renderList("org-1");

  expect(items).toContain("Reachability from here");
});

test("no reachability is offered while the co-pilot drives, nor to a surface that cannot edit zones", async () => {
  held.agentDriving = true;
  expect(await renderList("org-1")).not.toContain("Reachability from here");
  expect(screen.queryByText("Reachability from here")).toBeNull();

  cleanup();
  held.agentDriving = false;
  held.capabilities = new Set(["authenticated"]);
  // A surface without the editor capability gets no row menu to look in at all, or one without
  // the item.
  const ui: UiStoreApi = createUiStore();
  ui.getState().setActiveItinerary(itinerary("org-1"));
  render(
    <StudioProvider
      data={{
        bus,
        context: {
          capabilities: new Set(["authenticated"]),
          viewer: viewerWith({ entitlements: [] }),
        } as unknown as StudioToolContext,
        store: ui,
      }}
    >
      <StudioOrganizationsProvider organizations={roster()}>
        <MantineProvider>
          <ItineraryWaypointList />
        </MantineProvider>
      </StudioOrganizationsProvider>
    </StudioProvider>,
  );
  expect(screen.queryByText("Reachability from here")).toBeNull();
});
