import { expect, test } from "vite-plus/test";

import { POINT_ZOOM } from "../../camera/rules/zoom.js";
import { pickTarget } from "./pick.js";

const bounds: [number, number, number, number] = [6.8, 45.8, 6.9, 45.9];

test("an extent is framed, and the result marked at its point", () => {
  expect(pickTarget({ bounds, kind: "place", point: [6.86, 45.83] })).toEqual({
    camera: { bounds, kind: "fit" },
    mark: { kind: "place", point: [6.86, 45.83] },
  });
});

test("a bare point is flown to at the zoom every surface flies to a point at", () => {
  expect(pickTarget({ category: "HUT", kind: "poi", point: [6.85, 45.84] })).toEqual({
    camera: { center: [6.85, 45.84], kind: "fly", zoom: POINT_ZOOM },
    mark: { category: "HUT", kind: "poi", point: [6.85, 45.84] },
  });
});

test("a way is marked as itself, its line and its extent with it", () => {
  const coordinates = [
    [6.8, 45.8],
    [6.9, 45.9],
  ];

  expect(pickTarget({ anchor: [6.86, 45.83], bounds, coordinates, kind: "way" })).toEqual({
    camera: { bounds, kind: "fit" },
    mark: { anchor: [6.86, 45.83], bounds, coordinates, kind: "way" },
  });
  // Members a way does not state are none of its mark's either.
  expect(pickTarget({ anchor: [6.86, 45.83], kind: "way" }).mark).toStrictEqual({
    anchor: [6.86, 45.83],
    kind: "way",
  });
});

test("an itinerary is marked at its start and a zone at its point, as a place is", () => {
  expect(
    pickTarget({ bounds, itineraryId: "it-1", kind: "itinerary", start: [6.82, 45.82] }).mark,
  ).toEqual({ kind: "place", point: [6.82, 45.82] });
  expect(pickTarget({ kind: "zone", point: [6.88, 45.88], zoneId: "zone-1" })).toEqual({
    camera: { center: [6.88, 45.88], kind: "fly", zoom: POINT_ZOOM },
    mark: { kind: "place", point: [6.88, 45.88] },
  });
});

test("an extent with no point is framed and marks nothing", () => {
  expect(pickTarget({ bounds, itineraryId: "it-1", kind: "itinerary" })).toEqual({
    camera: { bounds, kind: "fit" },
    mark: null,
  });
});

test("a result with neither an extent nor a point moves nothing and marks nothing", () => {
  expect(
    pickTarget({
      collectionId: "col-1",
      description: null,
      isPrivate: false,
      kind: "collection",
      name: "Alpine Classics",
    }),
  ).toEqual({ camera: null, mark: null });
  expect(pickTarget({ itineraryId: "it-1", kind: "itinerary" })).toEqual({
    camera: null,
    mark: null,
  });
});

test("a pick hands back copies, so a caller that changes one changes no row", () => {
  const point: [number, number] = [6.86, 45.83];
  const { camera, mark } = pickTarget({ bounds, kind: "place", point });

  expect(camera?.kind === "fit" && camera.bounds).not.toBe(bounds);
  expect(mark?.kind === "place" && mark.point).not.toBe(point);
});
