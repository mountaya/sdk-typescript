import { describe, expect, it } from "vite-plus/test";

import type { RestSchema } from "@mountaya/client";

import { lucideIconProvider } from "./lucideMarkers.gen.js";
import { createIconProvider } from "./provider.js";
import {
  DEFAULT_WAYPOINT_COLOR,
  DEFAULT_WAYPOINT_ICON,
  USER_WAYPOINT_ICONS,
  type UserWaypointIcon,
  WAYPOINT_FALLBACK_GLYPH,
  WAYPOINT_GLYPHS,
  WAYPOINT_ICON_GROUPS,
  type WaypointGlyph,
} from "./waypoints.js";

/**
 * Equals resolves to `true` only when A and B are mutually assignable in both directions, so a
 * member added to one side and not the other stops compiling.
 */
type Equals<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

/** expectTrue forces its type argument to be the literal `true`, so a `false` fails to compile. */
const expectTrue = <T extends true>(): T => true as T;

describe("WAYPOINT_GLYPHS", () => {
  it("is the wire's waypoint icons, and no other name", () => {
    // Both directions at once, in the type-check: a list that grew a name the API never emits,
    // or that missed one the API gained, stops this file compiling. The record the list is read
    // off states the same at its declaration, and this probe holds the type a consumer names.
    expectTrue<Equals<WaypointGlyph, NonNullable<RestSchema.ItineraryWaypoint["icon"]>>>();
    expectTrue<Equals<WaypointGlyph, RestSchema.WaypointIcon>>();
  });

  it("is answered in full by the bundled marker set", () => {
    const unanswered = WAYPOINT_GLYPHS.filter((glyph) => !lucideIconProvider.has(glyph));

    expect(unanswered).toEqual([]);
  });

  it("resolves each name to distinct markup", () => {
    // The failure this catches is not a missing glyph but a table that answers every name with
    // the same shape, which is exactly what a chart drawing a row of identical pins looks like
    // from the outside, and what `has` alone would report as healthy.
    const markup = WAYPOINT_GLYPHS.map((glyph) => lucideIconProvider.markup(glyph));

    expect(new Set(markup).size).toBe(WAYPOINT_GLYPHS.length);
  });

  it("lists no name twice", () => {
    expect(new Set(WAYPOINT_GLYPHS).size).toBe(WAYPOINT_GLYPHS.length);
  });

  it("names a fallback the set answers", () => {
    expect(lucideIconProvider.has(WAYPOINT_FALLBACK_GLYPH)).toBe(true);
  });

  it("lets a licensed set answer the same names", () => {
    // The seam's whole claim: a consumer keys their own table by these names and every pin
    // follows, with no element changing. A set covering the vocabulary reports so.
    const licensed = createIconProvider({
      markup: Object.fromEntries(WAYPOINT_GLYPHS.map((glyph) => [glyph, '<circle r="1" />'])),
      name: "licensed",
      paint: "fill",
      viewBox: 24,
    });

    expect(WAYPOINT_GLYPHS.every((glyph) => licensed.has(glyph))).toBe(true);
  });
});

describe("USER_WAYPOINT_ICONS", () => {
  it("is exactly the full vocabulary minus the two endpoint glyphs", () => {
    // `USER_WAYPOINT_ICONS` is written out as a record of its own, never derived with
    // `.filter()`: a contract that validates an icon reads the members where they are declared.
    // The record's key type holds the relationship a filter would have guaranteed, and it is
    // asserted here as well, in both directions, because each failure has a different symptom:
    // a glyph the wire added and nobody listed here is a glyph the picker never offers, and an
    // entry the wire dropped is a picker option whose write the backend refuses.
    expectTrue<Equals<UserWaypointIcon, Exclude<WaypointGlyph, "flag-end" | "flag-start">>>();
    expect([...USER_WAYPOINT_ICONS].sort()).toEqual(
      WAYPOINT_GLYPHS.filter((glyph) => glyph !== "flag-start" && glyph !== "flag-end").sort(),
    );
  });

  it("excludes the endpoint glyphs a user may not claim", () => {
    // Stated on its own rather than left to the set comparison above, because it is the RULE
    // and that is an equality. The backend auto-emits these at the head and tail of a segment
    // chain; a waypoint carrying one draws as an endpoint it is not.
    expect(USER_WAYPOINT_ICONS).not.toContain("flag-start");
    expect(USER_WAYPOINT_ICONS).not.toContain("flag-end");
  });

  it("names a default the user is allowed to pick", () => {
    expect(USER_WAYPOINT_ICONS).toContain(DEFAULT_WAYPOINT_ICON);
  });

  it("is partitioned exhaustively and disjointly by the picker's groups", () => {
    // TypeScript cannot express "these arrays union to exactly this set", so the partition is
    // pinned here. A new icon that lands in no group disappears from the picker; one that lands
    // in two renders twice. Neither fails to compile.
    const grouped = WAYPOINT_ICON_GROUPS.flatMap((group) => group.icons);

    expect(new Set(grouped).size, "an icon appears in two groups").toBe(grouped.length);
    expect([...grouped].sort()).toEqual([...USER_WAYPOINT_ICONS].sort());
  });

  it("draws every grouped icon from the bundled marker set", () => {
    const unanswered = USER_WAYPOINT_ICONS.filter((icon) => !lucideIconProvider.has(icon));

    expect(unanswered).toEqual([]);
  });
});

describe("DEFAULT_WAYPOINT_COLOR", () => {
  it("is a raw six-digit hex rather than a custom property", () => {
    // Load-bearing rather than stylistic: this seeds MapLibre paint, and paint expressions do
    // not resolve CSS variables. Spelled `var(--…)`, it renders as nothing on the map while
    // looking correct in the swatch beside it.
    expect(DEFAULT_WAYPOINT_COLOR).toMatch(/^#[0-9a-f]{6}$/);
  });
});
