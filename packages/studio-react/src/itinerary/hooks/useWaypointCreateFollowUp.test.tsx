// @vitest-environment happy-dom

import { act, cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test } from "vite-plus/test";

import type { ItineraryWaypoint, ItineraryWithDetails } from "@mountaya/elements/data";
import {
  createUiStore,
  registerStudioTools,
  type StudioToolContext,
  type UiStoreApi,
} from "@mountaya/studio";
import { createStudioHandlers, overrideStudioHandler } from "@mountaya/studio/handlers";
import {
  emptyStudioToolBus,
  type FakeStudioBus,
  fakeStudioToolContext,
} from "@mountaya/studio/testing";

import { StudioProvider } from "../../headless/providers/studio.js";
import { useWaypointCreateFollowUp } from "./useWaypointCreateFollowUp.js";

const ITINERARY_ID = "itin-1";

afterEach(cleanup);

const waypoint = (id: string): ItineraryWaypoint =>
  ({
    amenities: [],
    color: "#2196f3",
    contact: null,
    created_at: new Date("2024-01-01T00:00:00Z"),
    created_by: { id: "user-1" },
    description: null,
    geojson: { coordinates: [6, 45], type: "Point" },
    icon: "droplet",
    id,
    itinerary_id: ITINERARY_ID,
    media: null,
    mode: "point",
    name: null,
    position: 0,
    properties: null,
    revision: 1,
    timing: null,
  }) as ItineraryWaypoint;

const itinerary = (waypoints: ItineraryWaypoint[]): ItineraryWithDetails =>
  ({
    activity_id: "activity-1",
    ascent: 0,
    count: { groups: 0, segments: 0, waypoints: waypoints.length },
    created_at: new Date("2024-01-01T00:00:00Z"),
    created_by: { id: "user-1" },
    description: null,
    distance: 0,
    groups: [],
    has_unpublished_changes: false,
    id: ITINERARY_ID,
    is_private: true,
    is_verified: false,
    name: "Test itinerary",
    organization_id: "org-1",
    published_at: null,
    revision: 1,
    etag: '"d1"',
    segments: [],
    status: "draft",
    updated_at: new Date("2024-01-01T00:00:00Z"),
    waypoints,
  }) as ItineraryWithDetails;

/** What a case drives: the store, and the two ways a create session ends. */
interface Harness {
  /** Closes the open session the way its own verb does, with no save. */
  readonly cancel: () => Promise<void>;
  /** Saves the open session, which closes it. The saved place arrives with the next read. */
  readonly commit: () => Promise<void>;
  /** The waypoint the details dialog is open on, or null. */
  readonly opened: () => string | null;
  readonly ui: UiStoreApi;
}

/**
 * mount renders the hook over the checking bus with every studio tool registered, which is what
 * tells the hook a commit from a cancel: it observes the dispatches. The commit is stood in,
 * since the real one writes through a client: it closes the session as the handler does once
 * its write has landed, and answers `closed`.
 */
const mount = ({ observable = true }: { readonly observable?: boolean } = {}): Harness => {
  const ui = createUiStore();
  ui.getState().setActiveItinerary(itinerary([]));

  const bus: FakeStudioBus = emptyStudioToolBus();
  registerStudioTools(
    bus,
    overrideStudioHandler(
      createStudioHandlers(),
      "studio.itinerary.waypoint.editCommit",
      () => (ctx) => {
        ctx.ui.getState().commitWaypointEdit();

        return { data: { closed: true }, ok: true, summary: "Saved." };
      },
    ),
  );
  const context: StudioToolContext = fakeStudioToolContext({
    bus,
    capabilities: new Set(["authenticated", "editor", "embedding"]),
    ui,
  });

  // The bus's dispatch slice holds its two dispatch methods and no `observe`.
  const wrapper = ({ children }: { children: ReactNode }) => (
    <StudioProvider data={{ bus: observable ? bus : bus.dispatcher, context, store: ui }}>
      {children}
    </StudioProvider>
  );

  renderHook(() => useWaypointCreateFollowUp(), { wrapper });

  return {
    cancel: () =>
      act(async () => {
        await bus.dispatch(context, "studio.itinerary.waypoint.editCancel", {});
      }),
    commit: () =>
      act(async () => {
        const session = ui.getState().waypointEditSession;
        await bus.dispatch(context, "studio.itinerary.waypoint.editCommit", {
          itineraryId: ITINERARY_ID,
          waypointId: session?.waypointId ?? "",
        });
      }),
    opened: () => ui.getState().waypointDetailsDialog?.waypointId ?? null,
    ui,
  };
};

/**
 * Lets the work the last store write started run to its end: the hook dispatches from an
 * effect, and `act` flushes effects and the microtasks after them, so a dispatch that has not
 * happened when this resolves never will.
 */
const settle = () => act(async () => {});

/** Writes the open itinerary as a refetch would, and lets the hook answer it. */
const arrive = async (ui: UiStoreApi, waypoints: ItineraryWaypoint[]): Promise<void> => {
  act(() => {
    ui.getState().setActiveItinerary(itinerary(waypoints));
  });
  await settle();
};

/** Arms a create session for `id`, the state the add control leaves behind. */
const beginCreate = (ui: UiStoreApi, id: string): void => {
  act(() => {
    ui.getState().beginWaypointEdit({
      initialColor: "#3b82f6",
      initialIcon: "map-pin",
      initialLngLat: [6, 45],
      initialName: "",
      intent: "create",
      mode: "point",
      waypointId: id,
    });
  });
};

test("a committed create opens the details dialog on the id the SERVER assigned", async () => {
  // A persisted create POSTs the draft's attributes and the server mints the id, so the
  // session's own id is never seen again, and the store cannot show that on its own. A hook
  // that waited for it would wait for ever, and the dialog would silently never open.
  const { commit, opened, ui } = mount();
  beginCreate(ui, "wp-client-minted");

  await commit();
  await arrive(ui, [waypoint("wp-server-assigned")]);

  expect(opened()).toBe("wp-server-assigned");
});

test("a draft sink keeps the client id, and that one is preferred", async () => {
  // The other half of the same question. An import draft commits into the store rather than over
  // REST and keys on the id the session was opened with, so the place that lands IS the session's,
  // and preferring it is what keeps a peer's concurrent create from being picked up instead.
  const { commit, opened, ui } = mount();
  await arrive(ui, [waypoint("wp-existing")]);
  beginCreate(ui, "wp-client-minted");

  await commit();
  await arrive(ui, [waypoint("wp-existing"), waypoint("wp-client-minted"), waypoint("wp-peer")]);

  expect(opened()).toBe("wp-client-minted");
});

test("a cancelled create opens nothing", async () => {
  const { cancel, opened, ui } = mount();
  beginCreate(ui, "wp-abandoned");

  await cancel();
  await settle();

  expect(opened()).toBeNull();
});

test("a cancelled create opens nothing on a place that arrives later from elsewhere", async () => {
  // A commit and a cancel close the session the same way, so the itinerary alone cannot tell
  // them apart: after a cancel, the next place a collaborator or the co-pilot adds is no place
  // of this reader's, and a dialog over it answers a question nobody asked.
  const { cancel, opened, ui } = mount();
  beginCreate(ui, "wp-abandoned");

  await cancel();
  await arrive(ui, [waypoint("wp-from-a-peer")]);

  expect(opened()).toBeNull();
});

test("a create session torn down with no save opens nothing on a later place", async () => {
  // A discard on the way out of the editor closes the session through no verb of its own.
  const { opened, ui } = mount();
  beginCreate(ui, "wp-abandoned");

  act(() => {
    ui.getState().cancelWaypointEdit();
  });
  await arrive(ui, [waypoint("wp-from-a-peer")]);

  expect(opened()).toBeNull();
});

test("a MOVE that commits opens nothing, because the place already says what it says", async () => {
  const { commit, opened, ui } = mount();
  await arrive(ui, [waypoint("wp-existing")]);
  act(() => {
    ui.getState().beginWaypointEdit({
      initialColor: "#3b82f6",
      initialIcon: "map-pin",
      initialLngLat: [6, 45],
      initialName: "",
      intent: "update",
      mode: "point",
      waypointId: "wp-existing",
    });
  });

  await commit();
  await arrive(ui, [waypoint("wp-existing"), waypoint("wp-from-a-peer")]);

  expect(opened()).toBeNull();
});

test("a create abandoned for a move is not followed up when the move commits", async () => {
  const { cancel, commit, opened, ui } = mount();
  await arrive(ui, [waypoint("wp-existing")]);
  beginCreate(ui, "wp-abandoned");
  await cancel();

  act(() => {
    ui.getState().beginWaypointEdit({
      initialColor: "#3b82f6",
      initialIcon: "map-pin",
      initialLngLat: [6, 45],
      initialName: "",
      intent: "update",
      mode: "point",
      waypointId: "wp-existing",
    });
  });
  await commit();
  await arrive(ui, [waypoint("wp-existing"), waypoint("wp-from-a-peer")]);

  expect(opened()).toBeNull();
});

test("the dialog opens once, not on every later itinerary write", async () => {
  const { commit, opened, ui } = mount();
  beginCreate(ui, "wp-client-minted");

  await commit();
  await arrive(ui, [waypoint("wp-new")]);
  expect(opened()).toBe("wp-new");

  act(() => {
    ui.getState().setWaypointDetailsDialog(null);
  });
  await arrive(ui, [waypoint("wp-new"), waypoint("wp-other")]);

  expect(opened()).toBeNull();
});

test("a committed create is not followed up on another itinerary", async () => {
  const { commit, opened, ui } = mount();
  beginCreate(ui, "wp-client-minted");
  await commit();

  // The reader opened another itinerary before the saved place was read back.
  act(() => {
    ui.getState().setActiveItinerary({ ...itinerary([waypoint("wp-theirs")]), id: "itin-2" });
  });
  await settle();

  expect(opened()).toBeNull();
});

test("over a bus that reports no dispatch, a create is awaited from the moment it opens", async () => {
  // With nothing to observe, a commit cannot be told from a cancel, and the place a create
  // session leaves behind is followed up as it lands.
  const { commit, opened, ui } = mount({ observable: false });
  beginCreate(ui, "wp-client-minted");

  await commit();
  await arrive(ui, [waypoint("wp-server-assigned")]);

  expect(opened()).toBe("wp-server-assigned");
});
