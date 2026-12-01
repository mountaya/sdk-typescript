import { cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test } from "vite-plus/test";

import type { UiStore, UiStoreApi } from "@mountaya/studio";
import { createUiStore } from "@mountaya/studio";

import { StudioProvider } from "../providers/studio.js";
import { useWaypointList } from "./useWaypointList.js";

/**
 * The list model a host draws its own waypoint rows from, held to the one promise a consumer
 * memoises against: outside a create session the saved chain flows back BY REFERENCE.
 *
 * That is the whole reason the derivation is a hook rather than a function called during render.
 * The store carries a session object whose fields move on every keystroke of a name being typed
 * somewhere else, and a host rendering a row per waypoint renders all of them again if this
 * hands back a new array each time: a list that grows sluggish as an unrelated field is edited,
 * with nothing in the consumer's own code to point at.
 */

afterEach(cleanup);

type StoreItinerary = NonNullable<Parameters<UiStore["setActiveItinerary"]>[0]>;
type StoreWaypoint = StoreItinerary["waypoints"][number];

const waypoint = (id: string): StoreWaypoint =>
  ({
    color: "#1971c2",
    geojson: { coordinates: [6, 45], type: "Point" },
    icon: "water",
    id,
    mode: "point",
    name: null,
  }) as unknown as StoreWaypoint;

const wrap = (store: UiStoreApi) => {
  return ({ children }: { children: ReactNode }) => (
    <StudioProvider data={{ store: store }}>{children}</StudioProvider>
  );
};

test("hands back the saved chain itself when no create session is open", () => {
  const store = createUiStore();
  const waypoints = [waypoint("a"), waypoint("b")];

  const { result, rerender } = renderHook(
    () => useWaypointList({ itineraryId: "itin-1", waypoints }),
    { wrapper: wrap(store) },
  );

  expect(result.current.rows).toBe(waypoints);
  expect(result.current.draftWaypointId).toBeNull();

  rerender();
  expect(result.current.rows).toBe(waypoints);
});

test("holds no lock entry for a waypoint nobody holds", () => {
  // The map is resolved once for the list rather than per row, so an empty answer has to be an
  // empty MAP: a host reading `lockHolderIds.get(id)` on every row would otherwise crash on the
  // common case, which is every waypoint free.
  const store = createUiStore();
  const waypoints = [waypoint("a")];

  const { result } = renderHook(() => useWaypointList({ itineraryId: "itin-1", waypoints }), {
    wrapper: wrap(store),
  });

  expect(result.current.lockHolderIds.size).toBe(0);
});

test("names the peer holding a locked waypoint", () => {
  const store = createUiStore();
  const waypoints = [waypoint("a"), waypoint("b")];

  store.getState().collabSetLock({ id: "itin-1", kind: "itineraries" }, "waypoint", "a", "u2");

  const { result } = renderHook(() => useWaypointList({ itineraryId: "itin-1", waypoints }), {
    wrapper: wrap(store),
  });

  expect(result.current.lockHolderIds.get("a")).toBe("u2");
  expect(result.current.lockHolderIds.has("b")).toBe(false);
});
