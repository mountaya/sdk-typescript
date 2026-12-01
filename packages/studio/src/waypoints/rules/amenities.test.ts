import { expect, test } from "vite-plus/test";

import { WAYPOINT_AMENITIES, WAYPOINT_AMENITY_GROUPS } from "@mountaya/elements/icons";

import { waypointAmenitySchema } from "./amenities.js";

test("waypointAmenitySchema accepts the vocabulary the contract declares", () => {
  expect(waypointAmenitySchema.parse("water")).toBe("water");
  expect(waypointAmenitySchema.parse("hot-meal")).toBe("hot-meal");
  expect(waypointAmenitySchema.parse("timing-checkpoint")).toBe("timing-checkpoint");
});

test("waypointAmenitySchema rejects a value outside the vocabulary", () => {
  expect(() => waypointAmenitySchema.parse("helipad")).toThrow();
  expect(() => waypointAmenitySchema.parse("")).toThrow();
});

test("waypointAmenitySchema does not accept a waypoint ICON name", () => {
  // The two vocabularies overlap in meaning and never in spelling: an icon is
  // the picture an author chose, an amenity is a fact about the place. Values
  // that exist in both (`picnic`, `shop`, `cable-car`) are the ones most likely
  // to be crossed by hand, so the ones that are not shared are asserted here.
  expect(() => waypointAmenitySchema.parse("map-pin")).toThrow();
  expect(() => waypointAmenitySchema.parse("droplet")).toThrow();
  expect(() => waypointAmenitySchema.parse("medical-cross")).toThrow();
  expect(() => waypointAmenitySchema.parse("flag-start")).toThrow();
});

test("WAYPOINT_AMENITY_GROUPS partition the vocabulary exhaustively and without overlap", () => {
  // A picker renders nothing but these groups, so an amenity in no group is
  // unreachable and one in two renders twice. TypeScript cannot express either
  // constraint over a union of arrays, which is why it is asserted here.
  const grouped = WAYPOINT_AMENITY_GROUPS.flatMap((group) => group.amenities);

  expect(new Set(grouped).size).toBe(grouped.length);
  expect(new Set(grouped)).toEqual(new Set(WAYPOINT_AMENITIES));
  expect(grouped).toHaveLength(WAYPOINT_AMENITIES.length);
});

test("every grouped amenity is one the schema accepts", () => {
  for (const group of WAYPOINT_AMENITY_GROUPS) {
    for (const amenity of group.amenities) {
      expect(waypointAmenitySchema.parse(amenity)).toBe(amenity);
    }
  }
});

test("group ids are unique", () => {
  const ids = WAYPOINT_AMENITY_GROUPS.map((group) => group.id);

  expect(new Set(ids).size).toBe(ids.length);
});
