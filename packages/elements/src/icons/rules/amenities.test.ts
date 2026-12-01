import { readFileSync } from "node:fs";
import { join } from "node:path";

import ts from "@typescript/typescript6";
import { expect, test } from "vite-plus/test";

import type { RestSchema } from "@mountaya/client";

import {
  AMENITY_GLYPHS,
  type AmenityGlyph,
  amenityGlyph,
  WAYPOINT_AMENITIES,
  WAYPOINT_AMENITY_GROUPS,
} from "./amenities.js";
import { lucideIconProvider } from "./lucideMarkers.gen.js";

/**
 * Equals resolves to `true` only when A and B are mutually assignable in both directions, so a
 * member added to one side and not the other stops compiling.
 */
type Equals<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

/** expectTrue forces its type argument to be the literal `true`, so a `false` fails to compile. */
const expectTrue = <T extends true>(): T => true as T;

/** The amenity a waypoint carries on the wire, read off the generated schema. */
type WireAmenity = RestSchema.ItineraryWaypoint["amenities"][number];

test("the badge set is the wire's amenities, each under its glyph prefix, and no other name", () => {
  // Both directions at once, in the type-check: a list that grew a name the API never emits, or
  // that missed one the API gained, stops this file compiling. It is a probe here and no
  // binding in the module, so nothing of the claim reaches a consumer's bundle.
  expectTrue<Equals<AmenityGlyph, `amenity-${WireAmenity}`>>();
  expectTrue<Equals<(typeof WAYPOINT_AMENITIES)[number], WireAmenity>>();
});

test("the vocabulary modules hold their claim in types, and cast nothing to state it", () => {
  for (const module of ["amenities.ts", "waypoints.ts"]) {
    const source = readFileSync(join(import.meta.dirname, module), "utf8");

    expect(source, module).not.toMatch(/\bas unknown as\b/);
    expect(source, module).not.toMatch(/^void _/m);
  }
});

/** Reads a declaration of one of the two vocabulary modules, by the name it is declared under. */
const declarationIn = (module: string, name: string): ts.VariableDeclaration | undefined => {
  const path = join(import.meta.dirname, module);
  const source = ts.createSourceFile(
    path,
    readFileSync(path, "utf8"),
    ts.ScriptTarget.ESNext,
    true,
  );

  return source.statements
    .filter(ts.isVariableStatement)
    .flatMap((statement) => [...statement.declarationList.declarations])
    .find((declaration) => ts.isIdentifier(declaration.name) && declaration.name.text === name);
};

/** An expression past every assertion, `satisfies` clause and pair of parentheses around it. */
const unwrapped = (expression: ts.Expression | undefined): ts.Expression | undefined =>
  expression !== undefined &&
  (ts.isAsExpression(expression) ||
    ts.isSatisfiesExpression(expression) ||
    ts.isParenthesizedExpression(expression))
    ? unwrapped(expression.expression)
    : expression;

test.each([
  ["amenities.ts", "WAYPOINT_AMENITIES", "RestSchema.WaypointAmenity"],
  ["amenities.ts", "WAYPOINT_PROPERTY_FORMATS", "RestSchema.WaypointPropertyFormat"],
  ["waypoints.ts", "WAYPOINT_GLYPHS", "RestSchema.WaypointIcon"],
  ["waypoints.ts", "USER_WAYPOINT_ICONS", "Exclude<RestSchema.WaypointIcon, EndpointGlyph>"],
])(
  "%s: %s is the keys of a record keyed by the contract's own type, %s, each value its own key",
  (module, name, keyedBy) => {
    // A tuple held to the contract by `satisfies readonly T[]` proves each member is one the
    // contract declares and says nothing of the members it lacks. A record keyed by the
    // contract's type fails to compile on a member the contract adds, on one it drops, and on a
    // value that names another member, so the list is the contract's in both directions.
    const list = unwrapped(declarationIn(module, name)?.initializer);
    const read =
      list !== undefined &&
      ts.isCallExpression(list) &&
      list.expression.getText() === "Object.keys" &&
      list.arguments.length === 1
        ? list.arguments[0]
        : undefined;
    expect(
      read !== undefined && ts.isIdentifier(read),
      `${name} reads Object.keys of a record`,
    ).toBe(true);

    const record = declarationIn(module, read?.getText() ?? "");
    const tie =
      record?.initializer !== undefined && ts.isSatisfiesExpression(record.initializer)
        ? record.initializer.type
        : undefined;
    expect(tie !== undefined && ts.isMappedTypeNode(tie), "the record states a mapped type").toBe(
      true,
    );
    if (tie === undefined || !ts.isMappedTypeNode(tie)) {
      return;
    }

    expect(tie.typeParameter.constraint?.getText()).toBe(keyedBy);
    expect(tie.type?.getText()).toBe(tie.typeParameter.name.text);
    expect(tie.questionToken).toBeUndefined();

    const literal = unwrapped(record?.initializer);
    const members =
      literal !== undefined && ts.isObjectLiteralExpression(literal) ? literal.properties : [];
    expect(members.length).toBeGreaterThan(1);
    for (const member of members) {
      const key =
        ts.isPropertyAssignment(member) &&
        (ts.isIdentifier(member.name) || ts.isStringLiteral(member.name))
          ? member.name.text
          : null;
      const value =
        ts.isPropertyAssignment(member) && ts.isStringLiteral(member.initializer)
          ? member.initializer.text
          : null;

      expect(value, member.getText()).toBe(key);
    }
  },
);

test("the picker groups hold every amenity of the vocabulary exactly once", () => {
  // TypeScript cannot say that these arrays union to exactly the vocabulary, so the suite
  // does: an amenity in no group is missing from the picker, and one in two is drawn twice.
  const grouped = WAYPOINT_AMENITY_GROUPS.flatMap((group) => group.amenities);

  expect([...grouped].sort()).toEqual([...WAYPOINT_AMENITIES].sort());
  expect(new Set(grouped).size).toBe(grouped.length);
  expect(new Set(WAYPOINT_AMENITY_GROUPS.map((group) => group.id)).size).toBe(
    WAYPOINT_AMENITY_GROUPS.length,
  );
  for (const group of WAYPOINT_AMENITY_GROUPS) {
    expect(group.amenities.length, group.id).toBeGreaterThan(0);
  }
});

test("every amenity in the vocabulary has a glyph in the badge set", () => {
  // The type-check holds this too, through the probe above. It is asserted again here as a
  // value, because a glyph missing at run time renders a blank badge.
  for (const amenity of WAYPOINT_AMENITIES) {
    expect(AMENITY_GLYPHS).toContain(amenityGlyph(amenity));
  }
});

test("the badge set carries no glyph the vocabulary does not name", () => {
  const named = new Set(WAYPOINT_AMENITIES.map((amenity) => amenityGlyph(amenity)));

  for (const glyph of AMENITY_GLYPHS) {
    expect(named.has(glyph)).toBe(true);
  }
});

test("AMENITY_GLYPHS has one entry per amenity, with no duplicates", () => {
  expect(new Set(AMENITY_GLYPHS).size).toBe(AMENITY_GLYPHS.length);
  expect(AMENITY_GLYPHS).toHaveLength(WAYPOINT_AMENITIES.length);
});

test("the bundled marker set answers every badge in the vocabulary", () => {
  // A provider has no fallback of its own, so a name it cannot draw falls to whatever the call
  // site passed: for a badge that is the service's first letter. A row of initials over data the
  // itinerary genuinely carries is the failure this closes, and nothing anywhere reports it.
  const unanswered = AMENITY_GLYPHS.filter((glyph) => !lucideIconProvider.has(glyph));

  expect(unanswered).toEqual([]);
});

test("resolves each badge to distinct markup", () => {
  // `has` alone would call a table that answers every name with one shape healthy, and a row of
  // identical badges over a chart is precisely what a reader cannot tell from a bug.
  const markup = AMENITY_GLYPHS.map((glyph) => lucideIconProvider.markup(glyph));

  expect(new Set(markup).size).toBe(AMENITY_GLYPHS.length);
});

test("amenity glyphs are prefixed so they never collide with a waypoint icon name", () => {
  // `picnic`, `shop`, `parking` and `cable-car` exist in BOTH vocabularies and
  // want different artwork: a badge is flat and monochrome at 12px, a pin is
  // detailed at 24px. The prefix is what lets one provider answer both.
  for (const glyph of AMENITY_GLYPHS) {
    expect(glyph.startsWith("amenity-")).toBe(true);
  }

  expect(amenityGlyph("picnic")).toBe("amenity-picnic");
  expect(amenityGlyph("shop")).toBe("amenity-shop");
});
