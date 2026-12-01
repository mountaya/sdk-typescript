import { expect, test } from "vite-plus/test";

import {
  DEFAULT_ENABLED_POI_GROUP_IDS,
  POI_GROUP_COUNT,
  POI_GROUP_IDS,
  POI_GROUPS,
  poiGroupSchema,
} from "./poiGroups.js";

test("every POI group parses against poiGroupSchema and carries at least one layer key", () => {
  for (const group of POI_GROUPS) {
    expect(poiGroupSchema.parse(group)).toEqual(group);
    expect(group.layerKeys.length).toBeGreaterThanOrEqual(1);
  }
});

test("POI_GROUP_IDS mirrors POI_GROUPS in order and is unique", () => {
  expect(POI_GROUP_IDS).toEqual(POI_GROUPS.map((group) => group.id));
  expect(new Set(POI_GROUP_IDS).size).toBe(POI_GROUP_IDS.length);
});

test("POI_GROUP_COUNT is the number of groups", () => {
  expect(POI_GROUP_COUNT).toBe(POI_GROUPS.length);
});

test("a fresh studio shows the water and the toilets, and no other group", () => {
  // The two a hiker plans a day around. Parking is a trailhead question, asked once and on
  // purpose, so it waits for the reader to switch it on rather than crowd every map.
  expect(DEFAULT_ENABLED_POI_GROUP_IDS).toEqual(["water", "toilets"]);
});

test("the default-enabled group ids are all real groups", () => {
  const ids = new Set<string>(POI_GROUP_IDS);
  for (const id of DEFAULT_ENABLED_POI_GROUP_IDS) {
    expect(ids.has(id)).toBe(true);
  }
});

test("the lodging group gathers the four accommodation layer keys under one toggle", () => {
  const lodging = POI_GROUPS.find((group) => group.id === "lodging");
  expect(lodging?.layerKeys).toEqual([
    "refuges-huts",
    "accommodation-hotels",
    "campsite",
    "caravan-site",
  ]);
});

test("layer keys are unique across groups so a single layer maps to one group", () => {
  const allKeys = POI_GROUPS.flatMap((group) => group.layerKeys);
  expect(new Set(allKeys).size).toBe(allKeys.length);
});
