import { expect, test } from "vite-plus/test";
import { createStore } from "zustand/vanilla";

import {
  createDirectionsSlice,
  type DirectionsSliceActions,
  type DirectionsSliceState,
  type DirectionsTarget,
  directionsInitialState,
  directionsTargetSchema,
  selectDirections,
} from "./directions.js";

/** The directions slice composed alone: the slot the turn-by-turn panel is bound to. */
const directionsStore = () =>
  createStore<DirectionsSliceActions & DirectionsSliceState>()((...args) => ({
    ...directionsInitialState,
    ...createDirectionsSlice(...args),
  }));

test("the directions panel starts closed", () => {
  expect(selectDirections(directionsStore().getState())).toBeNull();
});

test("setDirections binds the panel to a target, and selectDirections answers the slot by reference", () => {
  const store = directionsStore();
  const whole: DirectionsTarget = { itineraryId: "itin-1", segmentId: null };

  store.getState().setDirections(whole);

  expect(selectDirections(store.getState())).toBe(whole);
  expect(selectDirections(store.getState())).toBe(store.getState().directionsTarget);
});

test("a second target replaces the slot, and a null closes the panel", () => {
  const store = directionsStore();
  store.getState().setDirections({ itineraryId: "itin-1", segmentId: null });

  store.getState().setDirections({ itineraryId: "itin-1", segmentId: "seg-a" });
  expect(selectDirections(store.getState())).toEqual({ itineraryId: "itin-1", segmentId: "seg-a" });

  store.getState().setDirections(null);
  expect(selectDirections(store.getState())).toBeNull();
});

test("directionsTargetSchema takes an itinerary with a segment or with null", () => {
  expect(directionsTargetSchema.safeParse({ itineraryId: "itin-1", segmentId: null }).success).toBe(
    true,
  );
  expect(
    directionsTargetSchema.safeParse({ itineraryId: "itin-1", segmentId: "seg-a" }).success,
  ).toBe(true);
});

test("directionsTargetSchema refuses a target that names no itinerary, or leaves the segment unstated", () => {
  expect(directionsTargetSchema.safeParse({ segmentId: "seg-a" }).success).toBe(false);
  expect(directionsTargetSchema.safeParse({ segmentId: null }).success).toBe(false);
  expect(directionsTargetSchema.safeParse({ itineraryId: null, segmentId: null }).success).toBe(
    false,
  );
  // The whole itinerary is a null segment, stated: an absent member is refused.
  expect(directionsTargetSchema.safeParse({ itineraryId: "itin-1" }).success).toBe(false);
});
