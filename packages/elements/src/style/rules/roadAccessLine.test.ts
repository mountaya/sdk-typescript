import { expect, test } from "vitest";

import { ROAD_ACCESS_KINDS } from "../../data/rules/roadAccess.js";
import { lucideIconProvider } from "../../icons/rules/lucideMarkers.gen.js";
import { ITINERARY_LINE_WIDTH_STOPS } from "../../layers/rules/itineraries.js";
import { zoomInterpolatedWidth } from "./itineraryLine.js";
import { roadAccessColors, roadAccessGlyph } from "./roadAccessColors.js";
import {
  ROAD_ACCESS_STRIPE_OPACITY,
  roadAccessIconImageId,
  roadAccessIconSpec,
  roadAccessStripeImageId,
  roadAccessStripeSpec,
} from "./roadAccessLine.js";

test("every kind is drawn in a colour of its own", () => {
  const colors = ROAD_ACCESS_KINDS.map((kind) => roadAccessColors[kind]);

  // Two kinds sharing a colour would draw two different restrictions as one.
  expect(new Set(colors).size).toBe(ROAD_ACCESS_KINDS.length);
  for (const color of colors) {
    expect(color).toMatch(/^#[0-9a-f]{6}$/);
  }
});

test("a kind's images are named from the kind, its icon as the marker sprite of its glyph", () => {
  expect(roadAccessStripeImageId("private")).toBe("road-access-stripe-private");
  expect(roadAccessGlyph("local-access")).toBe("road-access-local-access");
  // The waypoint sprite id, so the resolver that answers a waypoint's marker answers it too.
  expect(roadAccessIconImageId("private")).toBe(
    `section-icon-road-access-private-${roadAccessColors.private.slice(1)}`,
  );
});

test("the bundled glyph set draws the icon of every kind", () => {
  for (const kind of ROAD_ACCESS_KINDS) {
    expect(lucideIconProvider.has(roadAccessGlyph(kind)), kind).toBe(true);
  }
});

test("the stripe layer paints each feature's kind, and a kind it does not know as restricted", () => {
  const spec = roadAccessStripeSpec({ id: "stripes", source: "live" });

  expect(spec).toEqual({
    id: "stripes",
    layout: { "line-cap": "round", "line-join": "round" },
    paint: {
      "line-opacity": ROAD_ACCESS_STRIPE_OPACITY,
      "line-pattern": [
        "match",
        ["get", "kind"],
        ...ROAD_ACCESS_KINDS.flatMap((kind) => [kind, `road-access-stripe-${kind}`]),
        "road-access-stripe-restricted",
      ],
      // The route's own width, so the stripes cover the line they mark.
      "line-width": zoomInterpolatedWidth(ITINERARY_LINE_WIDTH_STOPS),
    },
    source: "live",
    type: "line",
  });
});

test("the stripe layer takes the tiles' source-layer, zoom bounds and the line's width when given", () => {
  const spec = roadAccessStripeSpec({
    id: "stripes",
    maxzoom: 18,
    minzoom: 5,
    source: "itinerary",
    sourceLayer: "itinerary_restrictions",
    width: 4,
  });

  expect(spec.maxzoom).toBe(18);
  expect(spec.minzoom).toBe(5);
  expect(spec["source-layer"]).toBe("itinerary_restrictions");
  expect(spec.paint?.["line-width"]).toBe(4);
});

test("the icon layer stamps each kind's sprite at the stretch's middle, upright, giving way where icons crowd", () => {
  const spec = roadAccessIconSpec({ id: "icons", source: "live" });

  expect(spec.type).toBe("symbol");
  expect(spec.layout).toMatchObject({
    "icon-allow-overlap": false,
    "icon-image": [
      "match",
      ["get", "kind"],
      ...ROAD_ACCESS_KINDS.flatMap((kind) => [kind, roadAccessIconImageId(kind)]),
      roadAccessIconImageId("restricted"),
    ],
    "icon-rotation-alignment": "viewport",
    // At the center, so a stretch shorter than the icon on screen keeps its warning.
    "symbol-placement": "line-center",
  });
  expect(spec).not.toHaveProperty("source-layer");
});

test("a warning icon is drawn as large as a waypoint's marker", () => {
  const spec = roadAccessIconSpec({ id: "icons", source: "live" });

  expect(spec.layout?.["icon-size"]).toBe(0.7);
});
