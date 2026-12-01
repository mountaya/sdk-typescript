import { expect, expectTypeOf, test } from "vite-plus/test";

import type {
  SearchRow,
  SearchRowPayload,
  SearchSection,
  SearchSnapshot,
  SearchTargetName,
} from "./types.js";
import { SECTION_ORDER } from "./types.js";

/**
 * The row model's two closed vocabularies.
 *
 * `SearchTargetName` is read off the request type, and `SearchRowPayload` is discriminated on
 * `kind`, so both grow the moment the Data API grows a branch. Neither growth is a
 * type error on its own: a new target that never reaches `SECTION_ORDER` is a section that
 * simply does not render, and a new payload variant with no section behind it is a row that
 * has nowhere to appear. The `Record` tables below are what turn each of those into one.
 */

test("SECTION_ORDER lists every target the API can be asked for, exactly once", () => {
  // A target added to the contract must reach the render order, and the Record below is what
  // makes forgetting it a type error rather than a section that silently never appears.
  const targets: Record<SearchTargetName, true> = {
    collections: true,
    itineraries: true,
    places: true,
    pois: true,
    ways: true,
    zones: true,
  };

  expect([...SECTION_ORDER].sort()).toEqual(Object.keys(targets).sort());
  expect(new Set(SECTION_ORDER).size).toBe(SECTION_ORDER.length);
});

test("SECTION_ORDER leads with a destination and trails with a container", () => {
  // The two ends carry the rationale the docblock states: itineraries lead because they are
  // the answer to "where can I go", and collections trail because a collection is a container
  // rather than a destination. Only the ends are pinned. The middle is a judgement about
  // relative usefulness that may be re-tuned, and freezing it here would make a deliberate
  // reorder look like a regression.
  expect(SECTION_ORDER[0]).toBe("itineraries");
  expect(SECTION_ORDER[SECTION_ORDER.length - 1]).toBe("collections");
});

test("SECTION_ORDER puts places before ways", () => {
  // A place a query names is the reading a reader most often meant, and a way sharing its name
  // the second one: a list that opens on its first section with rows opens on the place.
  expect(SECTION_ORDER.indexOf("places")).toBeLessThan(SECTION_ORDER.indexOf("ways"));
});

test("every payload kind has a section to render in, and every section a payload", () => {
  // The two vocabularies are declared independently: `SearchTargetName` is read off the
  // request type, `SearchRowPayload` off the mappers' return. This table is the only place
  // they are stated as one, and it is total in both directions, so adding a payload variant
  // without a target, or a target without a payload variant, fails to compile here rather
  // than shipping as a row nothing draws.
  //
  // Written as a mapping rather than as a fixture on purpose: the pairing is singular-to-
  // plural, which is exactly the kind of correspondence a reader assumes and a typo breaks.
  const kinds: Record<SearchRowPayload["kind"], SearchTargetName> = {
    collection: "collections",
    itinerary: "itineraries",
    place: "places",
    poi: "pois",
    way: "ways",
    zone: "zones",
  };

  expect(Object.values(kinds).sort()).toEqual([...SECTION_ORDER].sort());
});

test("a snapshot is typed read-only at every level, since the engine hands out what it holds", () => {
  expectTypeOf<SearchSnapshot>().toEqualTypeOf<Readonly<SearchSnapshot>>();
  expectTypeOf<SearchSnapshot["sections"]>().toEqualTypeOf<readonly SearchSection[]>();
  expectTypeOf<SearchSection>().toEqualTypeOf<Readonly<SearchSection>>();
  expectTypeOf<SearchSection["results"]>().toEqualTypeOf<readonly SearchRow[]>();
  expectTypeOf<SearchRow>().toEqualTypeOf<Readonly<SearchRow>>();
});
