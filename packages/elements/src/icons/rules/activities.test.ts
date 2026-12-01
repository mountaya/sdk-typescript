import { expect, test } from "vite-plus/test";

import { activityMarkerIcon } from "./activities.js";
import { lucideIconProvider } from "./lucideMarkers.gen.js";
import { createIconProvider } from "./provider.js";

/**
 * Resolving an activity glyph is a question about the PROVIDER, not about the activity.
 *
 * A licensee's Nucleo set carries a silhouette for every activity the platform ships; the
 * bundled Lucide set carries far fewer. Both are correct, and the difference is exactly why
 * this returns null instead of guessing.
 */

const withGlyphs = (...glyphs: string[]) =>
  createIconProvider({
    markup: Object.fromEntries(glyphs.map((glyph) => [glyph, "<path/>"])),
    name: "test",
    paint: "fill",
  });

test("resolves a slug the provider carries", () => {
  expect(activityMarkerIcon(withGlyphs("activity-hiking"), "hiking")).toBe("activity-hiking");
});

test("returns null for a slug the provider does not carry", () => {
  // An activity added to the API before its artwork ships takes this path, as does any
  // slug a partial licensed set does not cover. The caller draws its own generic pin.
  expect(activityMarkerIcon(withGlyphs("activity-hiking"), "packrafting")).toBeNull();
});

test("returns null for a missing slug rather than resolving the bare prefix", () => {
  // Without the guard these would look up "activity-", which a set could plausibly carry
  // as a generic marker, and every unknown activity would silently paint the same glyph.
  const provider = withGlyphs("activity-");

  expect(activityMarkerIcon(provider, undefined)).toBeNull();
  expect(activityMarkerIcon(provider, null)).toBeNull();
  expect(activityMarkerIcon(provider, "")).toBeNull();
});

test("namespaces the lookup so an activity cannot collide with another glyph", () => {
  // A waypoint icon named "hiking" must not answer a lookup for the hiking ACTIVITY, or
  // one marker silently becomes another.
  expect(activityMarkerIcon(withGlyphs("hiking"), "hiking")).toBeNull();
});

test("the bundled provider answers honestly about what it does not carry", () => {
  // Not an assertion about Lucide's contents: an assertion that the default provider
  // participates in the same contract, so a consumer who ships no glyph set still gets a
  // null they can handle rather than a name that renders nothing.
  const resolved = activityMarkerIcon(lucideIconProvider, "ski-touring");

  expect(resolved === null || lucideIconProvider.has(resolved)).toBe(true);
});
