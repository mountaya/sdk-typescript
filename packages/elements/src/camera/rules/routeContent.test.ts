import { expect, test } from "vite-plus/test";

import type { RouteGeometry } from "./plan.js";
import { holdsRouteContent, routeContentOf, sameRouteContent } from "./routeContent.js";

const line = (): [number, number][] => [
  [6, 45],
  [6.01, 45.01],
  [6.02, 45.02],
];

test("two route objects of one content are the same route", () => {
  expect(
    sameRouteContent(
      { elevations: [1, 2, 3], line: line() },
      { elevations: [1, 2, 3], line: line() },
    ),
  ).toBe(true);
  // A route that states no elevations holds the same content as one that states an empty list.
  expect(sameRouteContent({ line: line() }, { elevations: [], line: line() })).toBe(true);
});

test.each<[string, RouteGeometry]>([
  [
    "a middle vertex moved",
    {
      line: [
        [6, 45],
        [6.015, 45.01],
        [6.02, 45.02],
      ],
    },
  ],
  ["the line walked the other way", { line: line().reverse() }],
  ["one elevation changed", { elevations: [1, 9, 3], line: line() }],
  ["the jumps moved", { elevations: [1, 2, 3], jumps: [1], line: line() }],
  ["a vertex more", { elevations: [1, 2, 3], line: [...line(), [6.03, 45.03]] }],
])("a route whose %s is another route", (_change, other) => {
  expect(sameRouteContent({ elevations: [1, 2, 3], line: line() }, other)).toBe(false);
});

test("a route edited in place no longer holds the content read off it", () => {
  const route: RouteGeometry = { line: line() };
  const content = routeContentOf(route);

  expect(holdsRouteContent(route, content)).toBe(true);

  route.line.push([6.03, 45.03]);

  expect(holdsRouteContent(route, content)).toBe(false);
});
