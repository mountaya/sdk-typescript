import { describe, expect, test } from "vite-plus/test";

import {
  overlaySearchToolContracts,
  poiGroupIdSchema,
  setPoiDisplayInput,
  setPoiGroupInput,
} from "./overlay.js";

describe("what a model reads of the overlay verbs", () => {
  test.each(Object.entries(overlaySearchToolContracts))(
    "the description of %s holds no em dash",
    (_name, contract) => {
      expect(contract.description).not.toContain("\u{2014}");
    },
  );
});

test("poiGroupIdSchema accepts a canonical group id", () => {
  expect(poiGroupIdSchema.parse("water")).toBe("water");
  expect(poiGroupIdSchema.parse("health")).toBe("health");
});

test("poiGroupIdSchema rejects an id outside the canonical set", () => {
  expect(poiGroupIdSchema.safeParse("transit").success).toBe(false);
  // Case matters: the enum members are lowercase.
  expect(poiGroupIdSchema.safeParse("Water").success).toBe(false);
});

test("setPoiGroupInput accepts a group id paired with an enabled flag", () => {
  const parsed = setPoiGroupInput.parse({ enabled: true, group: "viewpoints" });

  expect(parsed.enabled).toBe(true);
  expect(parsed.group).toBe("viewpoints");
});

test("setPoiGroupInput rejects an unknown group, a missing flag, and a wrong flag type", () => {
  const unknownGroup = setPoiGroupInput.safeParse({ enabled: true, group: "transit" });
  expect(unknownGroup.success).toBe(false);
  if (!unknownGroup.success) {
    expect(unknownGroup.error.issues[0]?.path).toEqual(["group"]);
  }

  expect(setPoiGroupInput.safeParse({ group: "water" }).success).toBe(false);
  expect(setPoiGroupInput.safeParse({ enabled: "yes", group: "water" }).success).toBe(false);
});

test("setPoiDisplayInput accepts the all-groups flag", () => {
  expect(setPoiDisplayInput.parse({ enabled: false }).enabled).toBe(false);
});

test("setPoiDisplayInput rejects a missing or non-boolean flag", () => {
  expect(setPoiDisplayInput.safeParse({}).success).toBe(false);
  expect(setPoiDisplayInput.safeParse({ enabled: 1 }).success).toBe(false);
});
