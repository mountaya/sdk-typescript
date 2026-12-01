import { expect, test } from "vite-plus/test";

import { amenityGlyph } from "@mountaya/elements/icons";
import { waypointAmenitySchema } from "@mountaya/studio";

import { amenityGlyphs } from "./amenityGlyphs.js";

test("amenityGlyphs spans the service vocabulary and carries nothing else", () => {
  // Both directions at once, and both hold by construction rather than by upkeep: the table is
  // built FROM the schema, so its keys and the contract cannot drift apart. Asserted anyway,
  // because construction is a property of ONE expression, and a service with no badge renders
  // its own first letter over a chart rather than failing anything.
  expect(Object.keys(amenityGlyphs).sort()).toEqual([...waypointAmenitySchema.options].sort());

  // The positive control: an empty options list would satisfy that equality over nothing.
  expect(waypointAmenitySchema.options.length).toBeGreaterThan(20);
});

test("amenityGlyphs gives every service its own component", () => {
  // One adapter per service, so React sees a stable and distinct component type per badge. A
  // table that reused one entry would draw the right shape and remount the wrong chips.
  //
  // Whether two services draw two SHAPES is a question about the installed set rather than about
  // this table, and `@mountaya/elements`'s amenity suite answers that for the bundled marker set.
  const components = new Set(Object.values(amenityGlyphs));

  expect(components.size).toBe(Object.keys(amenityGlyphs).length);
});

test("amenityGlyphs is keyed by the service, never by its prefixed glyph name", () => {
  // The two vocabularies meet in this table and only one of them is a key. `picnic`, `shop`,
  // `parking` and `cable-car` are also waypoint icon names, so the `amenity-` prefix is what
  // keeps a badge and a pin from asking the set for one shape; it belongs on the GLYPH the
  // table resolves and never on the amenity a caller looks up.
  expect(Object.keys(amenityGlyphs).some((key) => key.startsWith("amenity-"))).toBe(false);
  expect(amenityGlyphs.picnic).toBeDefined();
  expect(amenityGlyph("picnic")).toBe("amenity-picnic");
});
