import { expect, test, vi } from "vite-plus/test";

import type { WaypointEngineDraftChange } from "@mountaya/elements/map-client";

import { createUiStore, type UiStoreApi } from "../../chrome/stores/uiStore.js";
import { recordWaypointDraftChange } from "./waypointDraft.js";

/**
 * What one placement the waypoint engine reports does to the open waypoint edit: it moves the
 * draft through `studio.itinerary.waypoint.editSetPosition`, unless the co-pilot is driving or no
 * waypoint edit is open.
 */

/** opened is a store holding a waypoint create on an open itinerary. */
const opened = (mode: "point" | "poi-pick" = "point"): UiStoreApi => {
  const store = createUiStore();
  store.getState().beginWaypointEdit({
    initialColor: "#1d4ed8",
    initialIcon: "map-pin",
    initialLngLat: null,
    initialName: "",
    intent: "create",
    mode,
    waypointId: "waypoint-1",
  });

  return store;
};

/**
 * busOf is the dispatch a placement goes through, as a spy.
 *
 * Untyped: the slot answers each verb by that verb's own data, which no one function written
 * here does for every name, and the rule reads nothing of what its dispatch answers.
 */
const busOf = () => ({
  dispatch: vi.fn().mockResolvedValue({ ok: true, summary: "" }),
});

test("a placement moves the open waypoint's draft, with no seed for a point", () => {
  const bus = busOf();
  const context = { ui: opened() };

  expect(recordWaypointDraftChange(bus, context, { lngLat: [6.5, 45.5], poiSeed: null })).toBe(
    "record",
  );

  expect(bus.dispatch).toHaveBeenCalledExactlyOnceWith(
    context,
    "studio.itinerary.waypoint.editSetPosition",
    { lngLat: [6.5, 45.5], poiSeed: null, waypointId: "waypoint-1" },
  );
});

test("a poi-pick placement carries the point of interest it captured to the tool", () => {
  const bus = busOf();
  const context = { ui: opened("poi-pick") };
  const change: WaypointEngineDraftChange = {
    lngLat: [6.5, 45.5],
    poiSeed: { category: "RESTAURANT", name: "Le Vieux Sapin", sourceFeatureId: null },
  };

  recordWaypointDraftChange(bus, context, change);

  expect(bus.dispatch).toHaveBeenCalledExactlyOnceWith(
    context,
    "studio.itinerary.waypoint.editSetPosition",
    { ...change, waypointId: "waypoint-1" },
  );
});

test("a person's placement while the co-pilot drives is dropped", () => {
  const bus = busOf();
  const store = opened();
  store.getState().setAgentDriving(true);

  expect(
    recordWaypointDraftChange(bus, { ui: store }, { lngLat: [6.5, 45.5], poiSeed: null }),
  ).toBe("drop");

  expect(bus.dispatch).not.toHaveBeenCalled();
});

test("a placement the bus rejects leaves no rejection unhandled, and the draft where it was", async () => {
  const store = opened();
  const before = store.getState().waypointEditSession?.draft;
  const unhandled: unknown[] = [];
  const record = (reason: unknown): void => {
    unhandled.push(reason);
  };
  process.on("unhandledRejection", record);

  // A plain function and no spy: a spy reads the promise it returns to record how it settled,
  // which handles the very rejection this case is about.
  const rejecting = (): Promise<never> => Promise.reject(new Error("the bus is down"));

  try {
    const disposition = recordWaypointDraftChange(
      { dispatch: rejecting },
      { ui: store },
      { lngLat: [6.5, 45.5], poiSeed: null },
    );
    // The runtime reports a rejection after the turn that left it unhandled.
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });

    expect(disposition).toBe("record");
    expect(unhandled).toEqual([]);
    expect(store.getState().waypointEditSession?.draft).toBe(before);
  } finally {
    process.off("unhandledRejection", record);
  }
});

test("a placement over a bus whose dispatch answers no promise is recorded and throws nothing", () => {
  // A double written over a bare spy answers undefined where a bus answers a promise.
  const bus = { dispatch: vi.fn() };

  expect(
    recordWaypointDraftChange(bus, { ui: opened() }, { lngLat: [6.5, 45.5], poiSeed: null }),
  ).toBe("record");
  expect(bus.dispatch).toHaveBeenCalledTimes(1);
});

test("a placement with no waypoint edit open is dropped", () => {
  const bus = busOf();

  expect(
    recordWaypointDraftChange(bus, { ui: createUiStore() }, { lngLat: [6.5, 45.5], poiSeed: null }),
  ).toBe("drop");

  expect(bus.dispatch).not.toHaveBeenCalled();
});
