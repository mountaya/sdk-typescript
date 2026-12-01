import { expect, test } from "vite-plus/test";

import { contextMenuReadout } from "./contextMenuReadout.js";

test("states altitude, slope, aspect and the steepness class, in that order", () => {
  // The sample's own key order is the reverse of the reading order, so the order asserted here
  // is the rule's and not the object's.
  const rows = contextMenuReadout([
    { steepness_class: "30-35", aspect: 135, slope: 32, elevation: 1840 },
  ]);

  expect(rows).toEqual([
    { key: "elevation", value: 1840 },
    { key: "slope", value: 32 },
    { key: "aspect", value: 135 },
    { key: "steepness_class", value: "30-35" },
  ]);
});

test("a vector overlay's band bounds and metadata never become rows", () => {
  const rows = contextMenuReadout([
    { isLowestContour: false, maxValue: 4, minValue: 0, unit: "celsius" },
    { elevation: 1840 },
  ]);

  expect(rows).toEqual([{ key: "elevation", value: 1840 }]);
});

test("a reading is taken from the first feature that holds it, once", () => {
  const rows = contextMenuReadout([
    { elevation: null, slope: 12 },
    { elevation: 900 },
    { elevation: 1200 },
  ]);

  expect(rows).toEqual([
    { key: "elevation", value: 900 },
    { key: "slope", value: 12 },
  ]);
});

test("a reading of zero is a reading", () => {
  expect(contextMenuReadout([{ aspect: 0, elevation: 0, slope: 0 }])).toEqual([
    { key: "elevation", value: 0 },
    { key: "slope", value: 0 },
    { key: "aspect", value: 0 },
  ]);
});

test("no terrain under the cursor states nothing", () => {
  expect(contextMenuReadout([])).toEqual([]);
  expect(contextMenuReadout([{ elevation: null }])).toEqual([]);
  expect(contextMenuReadout([{ maxValue: 4, minValue: 0 }])).toEqual([]);
});
