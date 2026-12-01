/**
 * The zone vocabulary the renderer publishes, held against the one the contract generates.
 *
 * `@mountaya/elements` declares the closed sets a zone edit is armed with: the draw modes, the
 * severity levels, and the palette each level paints in. `@mountaya/client` generates the wire
 * enums those sets exist to mirror. Between them there is a cast: the studio hands a value that
 * came off the wire straight into `beginZoneEdit`, and structural typing has nothing to say
 * about it, because two unions of string literals are compatible exactly when their members
 * happen to agree and silently incompatible the moment one of them changes.
 *
 * Neither package can hold that assertion. `@mountaya/elements` takes `@mountaya/client` as a
 * type-only PEER, so a suite inside it resolves the neighbour through `exports` (whose `types`
 * condition points at `dist/`) and would compare this tree's vocabulary against whatever the
 * last build of the client happened to hold. Comparing the two trees as a consumer sees them is
 * what this directory is for, and it is the only place the comparison means anything.
 *
 * The failure is silent: a mode added to the contract's enum and not to the renderer's set arms
 * an edit whose mode the renderer does not recognise, and nothing between the two says so.
 */

import { expect, test } from "vite-plus/test";

import type { DataSchema, RestSchema } from "@mountaya/client";
import { zoneLevelColors } from "@mountaya/elements";
import { ZONE_LEVELS, ZONE_MODES, type ZoneLevel, type ZoneMode } from "@mountaya/elements/editor";
import type { DataZoneLevel } from "@mountaya/elements/search";

/**
 * Equals resolves to `true` only when A and B are mutually assignable in BOTH directions.
 *
 * One-way assignability is what makes this relation worth an identity trick: a renderer set
 * that lost a member is still assignable to the generated union, and every ordinary
 * `extends` check goes on passing while a real mode has stopped being drawable.
 */
type Equals<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

/** asserted refuses anything but the literal `true`, so a broken relation fails to compile. */
const asserted = <T extends true>(_probe: T): void => undefined;

test("the renderer's zone modes are exactly the modes the contract generates", () => {
  // Compile-time, because a union has no runtime form to compare. A mode added to the contract
  // and not here is the live failure: the studio hands it across the seam and the renderer arms
  // a draw mode it has no builder for.
  asserted<Equals<ZoneMode, RestSchema.ZoneMode>>(true);

  // And the runtime set beside it, because `ZONE_MODES` is what the Zod schemas at the bus
  // boundary enumerate: a type that agrees with the contract while the array it is derived
  // from does not would pass the line above and reject every dispatch.
  expect([...ZONE_MODES].sort()).toEqual(["circle", "freehand", "polygon", "sector", "sensor"]);
});

test("the renderer's zone levels are exactly the levels the contract generates", () => {
  asserted<Equals<ZoneLevel, RestSchema.ZoneLevel>>(true);

  // `resolved`, not `success`. The two are the same idea under two words, and a set that used
  // the other one would still be four strings of the right shape.
  expect([...ZONE_LEVELS].sort()).toEqual(["danger", "info", "resolved", "warning"]);
});

test("the Data API's screaming spelling is the same vocabulary, related rather than equal", () => {
  // The REST contract spells these lowercase and the Data API screams them, so the two unions
  // are NOT mutually assignable and must not be made so: asserting equality here would be
  // asserting the wire is something it is not. What is assertable is the relation, and a level
  // added on one side without the other breaks it.
  asserted<Equals<Uppercase<ZoneLevel>, DataZoneLevel>>(true);
  asserted<Equals<DataZoneLevel, DataSchema.ZoneLevel>>(true);

  expect([...ZONE_LEVELS].map((level) => level.toUpperCase()).sort()).toEqual([
    "DANGER",
    "INFO",
    "RESOLVED",
    "WARNING",
  ]);
});

test("every level the renderer publishes has a colour, and every colour is a colour", () => {
  // The palette is what a live draft paints in, and the tiles paint a persisted zone from the
  // platform's own copy of the same hexes, so a level with no entry here is a draft that draws
  // in nothing while its saved twin draws correctly, which is the pair of states hardest to
  // read as one bug.
  expect(Object.keys(zoneLevelColors).sort()).toEqual([...ZONE_LEVELS].sort());

  for (const level of ZONE_LEVELS) {
    expect(zoneLevelColors[level], `${level} has no usable colour`).toMatch(/^#[0-9a-f]{6}$/i);
  }
});
