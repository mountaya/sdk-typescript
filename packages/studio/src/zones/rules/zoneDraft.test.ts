import type { Polygon } from "geojson";
import { expect, test } from "vite-plus/test";

import type { ZoneDraft } from "@mountaya/elements/map-client";

import { createUiStore, type UiStoreApi } from "../../chrome/stores/uiStore.js";
import { recordZoneDraftChange } from "./zoneDraft.js";

/**
 * What one zone draft the map reports does to the open zone edit: the disposition every draft
 * family shares, and the zone's own phase routing into its history.
 */

/** boxOf is a closed square ring whose side grows with the step, one frame of a reshape. */
const boxOf = (step: number): Polygon => ({
  coordinates: [
    [
      [6, 45],
      [6.1 + step / 1000, 45],
      [6.1 + step / 1000, 45.1],
      [6, 45.1],
      [6, 45],
    ],
  ],
  type: "Polygon",
});

/** draftOf is one zone draft of the given phase and origin. */
const draftOf = (step: number, phase: ZoneDraft["phase"], programmatic = false): ZoneDraft => ({
  geometry: boxOf(step),
  mode: "polygon",
  phase,
  programmatic,
});

/** opened is a store holding a zone create with no shape yet. */
const opened = (): UiStoreApi => {
  const store = createUiStore();
  store.getState().beginZoneEdit({
    intent: "create",
    level: "warning",
    mode: "polygon",
    zoneId: "zone-1",
  });

  return store;
};

test("a live frame moves the draft and records nothing", () => {
  const store = opened();

  expect(recordZoneDraftChange(store, draftOf(1, "live"))).toBe("record");

  expect(store.getState().zoneEditSession?.draft).toEqual(boxOf(1));
  expect(store.getState().zoneEditSession?.past).toEqual([]);
});

test("the settled draft closing a drag records the drag as one step", () => {
  const store = opened();
  // A create's first shape is no step, and the drag starts from it.
  recordZoneDraftChange(store, draftOf(0, "settled"));

  for (let step = 1; step <= 60; step += 1) {
    recordZoneDraftChange(store, draftOf(step, "live"));
  }
  expect(recordZoneDraftChange(store, draftOf(60, "settled"))).toBe("record");

  const session = store.getState().zoneEditSession;
  expect(session?.past).toHaveLength(1);
  expect(session?.past[0]?.geometry).toEqual(boxOf(0));
  expect(session?.draft).toEqual(boxOf(60));
});

test("the drag that draws a create's first shape records no step back to the empty draft", () => {
  const store = opened();

  for (let step = 1; step <= 60; step += 1) {
    recordZoneDraftChange(store, draftOf(step, "live"));
  }
  expect(recordZoneDraftChange(store, draftOf(60, "settled"))).toBe("record");

  const session = store.getState().zoneEditSession;
  expect(session?.past).toEqual([]);
  expect(session?.draft).toEqual(boxOf(60));
});

test("a programmatic draft is previewed and writes nothing", () => {
  const store = opened();
  const before = store.getState().zoneEditSession;

  expect(recordZoneDraftChange(store, draftOf(1, "settled", true))).toBe("preview");

  expect(store.getState().zoneEditSession).toBe(before);
});

test("a person's draft while the co-pilot drives is dropped and writes nothing", () => {
  const store = opened();
  store.getState().setAgentDriving(true);
  const before = store.getState().zoneEditSession;

  expect(recordZoneDraftChange(store, draftOf(1, "settled"))).toBe("drop");

  expect(store.getState().zoneEditSession).toBe(before);
});

test("the co-pilot's own draft while it drives is previewed", () => {
  const store = opened();
  store.getState().setAgentDriving(true);

  expect(recordZoneDraftChange(store, draftOf(1, "settled", true))).toBe("preview");
});

/** squareFrom is a closed square ring five degrees wide, from the given western longitude. */
const squareFrom = (west: number): Polygon => ({
  coordinates: [
    [
      [west, -17],
      [west + 5, -17],
      [west + 5, -16],
      [west, -16],
      [west, -17],
    ],
  ],
  type: "Polygon",
});

test("a settled draft dragged whole past 180 is recorded inside the range", () => {
  const store = opened();

  recordZoneDraftChange(store, {
    geometry: squareFrom(184),
    mode: "polygon",
    phase: "settled",
    programmatic: false,
  });

  expect(store.getState().zoneEditSession?.draft).toEqual(squareFrom(-176));
});

test("a live frame dragged whole below -180 moves the draft inside the range", () => {
  const store = opened();

  recordZoneDraftChange(store, {
    geometry: squareFrom(-189),
    mode: "polygon",
    phase: "live",
    programmatic: false,
  });

  expect(store.getState().zoneEditSession?.draft).toEqual(squareFrom(171));
});

test("a draft astride the antimeridian is recorded as the editor answers it", () => {
  const store = opened();
  const astride = squareFrom(178);

  recordZoneDraftChange(store, {
    geometry: astride,
    mode: "polygon",
    phase: "settled",
    programmatic: false,
  });

  expect(store.getState().zoneEditSession?.draft).toBe(astride);
});
