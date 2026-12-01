import { describe, expect, test } from "vite-plus/test";

import { CLIMB_CATEGORIES } from "@mountaya/elements/profile";

import { climbCategorySchema, routeProfilePointSchema } from "./profileSchemas.js";

/** The profile shapes a video's overlay is handed, as the schemas a tool input parses them with. */

describe("routeProfilePointSchema", () => {
  const point = { distanceKm: 1.2, elevation: 1450, lat: 45.85, lng: 6.88, segmentId: "seg-a" };

  test("takes a point that states where it is, how far along, how high, and on which segment", () => {
    expect(routeProfilePointSchema.parse(point)).toEqual(point);
  });

  test.each(["distanceKm", "elevation", "lat", "lng", "segmentId"] as const)(
    "refuses a point that leaves %s out",
    (member) => {
      const { [member]: _left, ...short } = point;

      expect(routeProfilePointSchema.safeParse(short).success).toBe(false);
    },
  );

  test("refuses a member of another type, and a segment that is null", () => {
    expect(routeProfilePointSchema.safeParse({ ...point, elevation: "1450" }).success).toBe(false);
    expect(routeProfilePointSchema.safeParse({ ...point, segmentId: null }).success).toBe(false);
    expect(routeProfilePointSchema.safeParse({ ...point, distanceKm: Number.NaN }).success).toBe(
      false,
    );
  });

  test("drops a member it does not name", () => {
    expect(routeProfilePointSchema.parse({ ...point, slope: 12 })).toEqual(point);
  });
});

describe("climbCategorySchema", () => {
  test("takes the categories the elements publish, each one and no other", () => {
    // By members and not by order: an enum of members that read as whole numbers lists them in
    // numeric order, whatever order its tuple states them in.
    expect([...climbCategorySchema.options].sort()).toEqual([...CLIMB_CATEGORIES].sort());
    for (const category of CLIMB_CATEGORIES) {
      expect(climbCategorySchema.safeParse(category).success).toBe(true);
    }
    expect(climbCategorySchema.safeParse("category-nine").success).toBe(false);
    expect(climbCategorySchema.safeParse(1).success).toBe(false);
  });
});
