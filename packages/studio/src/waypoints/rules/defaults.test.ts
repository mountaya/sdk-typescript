import { expect, test } from "vite-plus/test";

import { DEFAULT_WAYPOINT_COLOR, DEFAULT_WAYPOINT_ICON } from "@mountaya/elements/icons";

import { sequentialStudioIds } from "../../seams/rules/ids.js";
import { makeWaypointId } from "./defaults.js";

test("the default waypoint icon is the pin glyph the tile-overlay POI markers reference", () => {
  // The pin is the catalog glyph safe across every activity, so a fresh draft and
  // the right-click create-here action seed the same starting icon.
  expect(DEFAULT_WAYPOINT_ICON).toBe("map-pin");
});

test("the default waypoint color is a concrete hex a fresh draft carries until an edit overwrites it", () => {
  expect(DEFAULT_WAYPOINT_COLOR).toBe("#3b82f6");
  // It is a real #rrggbb so the color input and the marker style read a definite
  // swatch rather than an empty value.
  expect(DEFAULT_WAYPOINT_COLOR).toMatch(/^#[0-9a-f]{6}$/);
});

test("makeWaypointId answers with the seam it is handed", () => {
  // The whole of what this rule decides. Where the id COMES FROM is `StudioIds`' question, tested
  // beside the seam; this one is only that a caller who supplies a seam gets it used, which is what
  // makes a server-side frame render or a replay reproducible.
  expect(makeWaypointId(sequentialStudioIds("wp"))).toBe("wp-1");
});

test("makeWaypointId mints a fresh id on each call so two authoring sessions never collide", () => {
  // No seam passed, so this exercises the default end to end and proves the handle is unique.
  const first = makeWaypointId();
  const second = makeWaypointId();

  expect(first).not.toBe(second);
});

test("two seams never hand out each other's ids", () => {
  // The property a shared counter would break, and the reason `sequentialStudioIds` is a factory
  // rather than a constant: two studios rendered in one process (a batch of frame renders) each
  // start from one.
  expect(makeWaypointId(sequentialStudioIds())).toBe(makeWaypointId(sequentialStudioIds()));
});
