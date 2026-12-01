import { expect, test } from "vite-plus/test";

import { makeItinerary, makeSegment } from "../../../test/itineraryTestHelpers.js";
import { isOlderItinerary } from "./itineraryEcho.js";

test("two copies at the same revisions are neither older than the other", () => {
  expect(isOlderItinerary(makeItinerary(), makeItinerary())).toBe(false);
});

test("a copy whose itinerary revision is lower is older", () => {
  const view = { ...makeItinerary(), revision: 4 };

  expect(isOlderItinerary(makeItinerary(), view)).toBe(true);
  expect(isOlderItinerary(view, makeItinerary())).toBe(false);
});

test("a copy holding a segment at a lower revision than the view's is older", () => {
  const view = {
    ...makeItinerary(),
    segments: [makeSegment("seg-a"), { ...makeSegment("seg-b"), revision: 3 }],
  };

  expect(isOlderItinerary(makeItinerary(), view)).toBe(true);
});

test("a copy holding a waypoint or a group at a lower revision than the view's is older", () => {
  const base = makeItinerary();
  const [waypoint] = base.waypoints;
  if (!waypoint) {
    throw new Error("the test itinerary holds a waypoint");
  }

  const group = {
    color: "#e8590c",
    created_at: new Date("2024-01-01T00:00:00Z"),
    created_by: { id: "user-1" },
    id: "grp-1",
    itinerary_id: "itin-1",
    name: "Day 1",
    revision: 1,
    speed: null,
  };

  expect(isOlderItinerary(base, { ...base, waypoints: [{ ...waypoint, revision: 2 }] })).toBe(true);
  expect(
    isOlderItinerary(
      { ...base, groups: [group] },
      { ...base, groups: [{ ...group, revision: 2 }] },
    ),
  ).toBe(true);
});

test("an entity only one copy holds decides nothing", () => {
  // A split's echo carries a segment the view has never seen, and lacks none the view holds at a
  // later revision.
  const echo = {
    ...makeItinerary(),
    segments: [makeSegment("seg-a"), makeSegment("seg-a-2"), makeSegment("seg-b")],
  };

  expect(isOlderItinerary(echo, makeItinerary())).toBe(false);
  expect(isOlderItinerary(makeItinerary(), echo)).toBe(false);
});
