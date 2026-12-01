import { expect, test } from "vite-plus/test";
import { createStore } from "zustand/vanilla";

import {
  createWaypointDetailsSlice,
  selectWaypointDetails,
  type WaypointDetailsSliceActions,
  type WaypointDetailsSliceState,
  type WaypointDetailsTarget,
  waypointDetailsInitialState,
} from "./waypointDetails.js";

/** The waypoint details slice composed alone: the slot the details dialog is bound to. */
const detailsStore = () =>
  createStore<WaypointDetailsSliceActions & WaypointDetailsSliceState>()((...args) => ({
    ...waypointDetailsInitialState,
    ...createWaypointDetailsSlice(...args),
  }));

test("the details dialog starts closed", () => {
  expect(selectWaypointDetails(detailsStore().getState())).toBeNull();
});

test("setWaypointDetailsDialog opens the dialog on a waypoint, and the selector answers the slot by reference", () => {
  const store = detailsStore();
  const target: WaypointDetailsTarget = { waypointId: "wp-a" };

  store.getState().setWaypointDetailsDialog(target);

  expect(selectWaypointDetails(store.getState())).toBe(target);
  expect(selectWaypointDetails(store.getState())).toBe(store.getState().waypointDetailsDialog);
});

test("opening it on another waypoint replaces the slot, and a null closes it", () => {
  const store = detailsStore();
  store.getState().setWaypointDetailsDialog({ waypointId: "wp-a" });

  store.getState().setWaypointDetailsDialog({ waypointId: "wp-b" });
  expect(selectWaypointDetails(store.getState())).toEqual({ waypointId: "wp-b" });

  store.getState().setWaypointDetailsDialog(null);
  expect(selectWaypointDetails(store.getState())).toBeNull();
});
