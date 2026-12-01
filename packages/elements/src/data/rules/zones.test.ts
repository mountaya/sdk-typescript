import { expect, expectTypeOf, test } from "vite-plus/test";

import type { RestSchema } from "@mountaya/client";

import * as dataEntry from "../index.js";
import { ZONE_LEVELS, ZONE_MODES, type ZoneLevel, type ZoneMode } from "./zones.js";

test("the zone modes are listed in the order a mode picker draws them", () => {
  // The tuple's type states this order, and the value is read off a record's keys: the two are
  // one order only while this holds.
  expect(ZONE_MODES).toEqual(["circle", "polygon", "sector", "sensor", "freehand"]);
  expectTypeOf(ZONE_MODES).toEqualTypeOf<
    readonly ["circle", "polygon", "sector", "sensor", "freehand"]
  >();
});

test("the zone levels are listed from the mildest to the most severe, with resolved second", () => {
  expect(ZONE_LEVELS).toEqual(["info", "resolved", "warning", "danger"]);
  expectTypeOf(ZONE_LEVELS).toEqualTypeOf<readonly ["info", "resolved", "warning", "danger"]>();
});

test("each vocabulary is the contract's own, member for member", () => {
  expectTypeOf<ZoneMode>().toEqualTypeOf<RestSchema.ZoneMode>();
  expectTypeOf<ZoneLevel>().toEqualTypeOf<RestSchema.ZoneLevel>();
});

test("the data entry publishes the two tuples as they are declared", () => {
  expect(dataEntry.ZONE_MODES).toBe(ZONE_MODES);
  expect(dataEntry.ZONE_LEVELS).toBe(ZONE_LEVELS);
});
