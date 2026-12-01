import { expect, test } from "vite-plus/test";

import { MountayaElementsError, MountayaElementsNotFoundError } from "../../errors/rules/errors.js";
import {
  markersAdded,
  markersEdited,
  markersRemoved,
  type PinnedMarker,
} from "./markerRegistry.js";

/** The ids and positions pinned, in the order they stack. */
const read = (pinned: readonly PinnedMarker[]) =>
  pinned.map(({ lngLat, marker }) => [marker.id, lngLat, marker.color]);

test("an add pins on top, and an id in use replaces the marker pinned under it", () => {
  let pinned = markersAdded([], { id: "a", lngLat: [6.86, 45.83] });
  pinned = markersAdded(pinned, { id: "b", lngLat: [6.9, 45.9] });
  pinned = markersAdded(pinned, { color: "#123456", id: "a", lngLat: [6.95, 45.95] });

  expect(read(pinned)).toEqual([
    ["b", [6.9, 45.9], undefined],
    ["a", [6.95, 45.95], "#123456"],
  ]);
});

test("an edit keeps each member it does not state, and the marker's place", () => {
  let pinned = markersAdded([], { color: "#123456", id: "a", lngLat: [6.86, 45.83] });
  pinned = markersAdded(pinned, { id: "b", lngLat: [6.9, 45.9] });
  pinned = markersEdited(pinned, "a", { color: undefined, lngLat: [7, 46, 1200] });

  expect(read(pinned)).toEqual([
    ["a", [7, 46], "#123456"],
    ["b", [6.9, 45.9], undefined],
  ]);
});

test("an edit of an id nothing is pinned under is refused, and a removal of one changes nothing", () => {
  const pinned = markersAdded([], { id: "a", lngLat: [6.86, 45.83] });

  expect(() => markersEdited(pinned, "z", { color: "#000000" })).toThrow(
    MountayaElementsNotFoundError,
  );
  expect(markersRemoved(pinned, "z")).toBe(pinned);
  expect(markersRemoved(pinned, "a")).toEqual([]);
});

test("a position the renderer cannot hold is refused, a third number being an altitude", () => {
  expect(() => markersAdded([], { id: "a", lngLat: [0, 100] })).toThrow(MountayaElementsError);
  expect(() => markersAdded([], { id: "a", lngLat: [0, 91, 10] })).toThrow(MountayaElementsError);
  expect(read(markersAdded([], { id: "a", lngLat: [0, 89, 10] }))).toEqual([
    ["a", [0, 89], undefined],
  ]);
});
