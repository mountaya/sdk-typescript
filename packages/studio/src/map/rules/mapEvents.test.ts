import { describe, expect, test } from "vite-plus/test";

import { featureHitSchema, overlayFeatureSchema, poiInfoSchema } from "./mapEvents.js";

/**
 * What a map hands a tool about the place a pointer met: a feature under it, a reading of an
 * overlay, a point of interest. Each schema is the flat shape a vector tile can carry.
 */

describe("featureHitSchema", () => {
  test("takes a feature whose id is text, a number or null", () => {
    for (const id of ["6f1c2a34", 42, null]) {
      expect(featureHitSchema.safeParse({ id, properties: {} }).success, String(id)).toBe(true);
    }
  });

  test("takes properties that are text, numbers, booleans or null, under any key", () => {
    const hit = { id: null, properties: { closed: true, id: "seg-a", level: null, rank: 3 } };

    expect(featureHitSchema.parse(hit)).toEqual(hit);
  });

  test("refuses a property that holds an object or a list: a tile property is flat", () => {
    expect(
      featureHitSchema.safeParse({ id: 1, properties: { owner: { id: "user-1" } } }).success,
    ).toBe(false);
    expect(featureHitSchema.safeParse({ id: 1, properties: { tags: ["a"] } }).success).toBe(false);
  });

  test("refuses a feature that states no id or no properties, and an id that is neither text nor a number", () => {
    expect(featureHitSchema.safeParse({ properties: {} }).success).toBe(false);
    expect(featureHitSchema.safeParse({ id: 1 }).success).toBe(false);
    expect(featureHitSchema.safeParse({ id: true, properties: {} }).success).toBe(false);
    expect(featureHitSchema.safeParse({ id: { value: 1 }, properties: {} }).success).toBe(false);
  });
});

describe("overlayFeatureSchema", () => {
  test("takes a reading of flat values, an empty one included", () => {
    const reading = { depth: 1.2, label: "deep", loaded: true, since: null };

    expect(overlayFeatureSchema.parse(reading)).toEqual(reading);
    expect(overlayFeatureSchema.parse({})).toEqual({});
  });

  test("refuses a reading with a value that holds an object, a list or nothing", () => {
    expect(overlayFeatureSchema.safeParse({ depth: { value: 1.2 } }).success).toBe(false);
    expect(overlayFeatureSchema.safeParse({ depths: [1.2] }).success).toBe(false);
    expect(overlayFeatureSchema.safeParse({ depth: undefined }).success).toBe(false);
  });

  test("refuses a reading that is no record", () => {
    expect(overlayFeatureSchema.safeParse(null).success).toBe(false);
    expect(overlayFeatureSchema.safeParse("depth").success).toBe(false);
    expect(overlayFeatureSchema.safeParse([1.2]).success).toBe(false);
  });
});

describe("poiInfoSchema", () => {
  test("takes a point of interest with a name and an id, and one whose name and id are null", () => {
    expect(poiInfoSchema.parse({ category: "water", id: "4021", name: "Source" })).toEqual({
      category: "water",
      id: "4021",
      name: "Source",
    });
    expect(poiInfoSchema.parse({ category: "water", id: null, name: null })).toEqual({
      category: "water",
      id: null,
      name: null,
    });
  });

  test("refuses one that states no category, or leaves the name or the id unstated", () => {
    expect(poiInfoSchema.safeParse({ id: null, name: "Source" }).success).toBe(false);
    expect(poiInfoSchema.safeParse({ category: "water", id: null }).success).toBe(false);
    expect(poiInfoSchema.safeParse({ category: "water", name: null }).success).toBe(false);
    expect(poiInfoSchema.safeParse({ category: 7, id: null, name: null }).success).toBe(false);
  });
});
