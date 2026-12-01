import { describe, expect, test } from "vite-plus/test";

import { MountayaElementsError } from "../../errors/rules/errors.js";
import {
  MAP_ZOOM_DEFAULT_CEILING,
  MAP_ZOOM_FLOOR,
  readCameraPose,
  readFit,
  readFitBoundsOptions,
  readLngLat,
  readMarkerLngLat,
  readZoomLimits,
  refuseNonFiniteAmong,
  zoomWindowAfter,
} from "./viewOptions.js";

/** The window a map is built with when it is given none. */
const untouched = { max: MAP_ZOOM_DEFAULT_CEILING, min: MAP_ZOOM_FLOOR };

describe("readCameraPose", () => {
  test("answers the stated members alone, a zero and a centre past the antimeridian included", () => {
    expect(
      readCameraPose(
        { bearing: undefined, center: [197.5, 0], pitch: 0, zoom: undefined },
        "jumpTo",
      ),
    ).toStrictEqual({ center: [197.5, 0], pitch: 0 });
    expect(readCameraPose({}, "jumpTo")).toStrictEqual({});
  });

  test("takes the poles themselves, and a negative zoom, bearing and pitch", () => {
    const pose = { bearing: -90, center: [0, -90] as [number, number], pitch: -1, zoom: -1 };

    expect(readCameraPose(pose, "flyTo")).toStrictEqual(pose);
    expect(readCameraPose({ center: [0, 90] }, "flyTo")).toStrictEqual({ center: [0, 90] });
  });

  test.each([
    [{ center: [Number.NaN, 45] }, "easeTo: center is [NaN,45]; pass [longitude, latitude]"],
    [{ center: [6, Number.POSITIVE_INFINITY] }, "easeTo: center is [6,Infinity]"],
    [{ center: [6, 90.0001] }, "easeTo: center is [6,90.0001]"],
    [{ center: [6] }, "easeTo: center is [6]"],
    [{ center: "6,45" }, 'easeTo: center is "6,45"'],
    [{ zoom: Number.NaN }, "easeTo: zoom is NaN; pass a finite number, or leave it out."],
    [{ zoom: "4" }, 'easeTo: zoom is "4"'],
    [{ zoom: null }, "easeTo: zoom is null"],
    [{ bearing: Number.NEGATIVE_INFINITY }, "easeTo: bearing is -Infinity"],
    [{ pitch: Number.NaN }, "easeTo: pitch is NaN"],
  ])("refuses %j by name", (pose, message) => {
    const read = () => readCameraPose(pose as never, "easeTo");

    expect(read).toThrow(MountayaElementsError);
    expect(read).toThrow(message);
  });
});

describe("readFitBoundsOptions", () => {
  test("answers the stated members alone", () => {
    expect(
      readFitBoundsOptions({ duration: 0, maxZoom: undefined, padding: 0 }, "fitBounds"),
    ).toStrictEqual({ duration: 0, padding: 0 });
    expect(
      readFitBoundsOptions(
        { maxZoom: 14, padding: { bottom: 240, left: 0, right: 0, top: 16 } },
        "fitBounds",
      ),
    ).toStrictEqual({ maxZoom: 14, padding: { bottom: 240, left: 0, right: 0, top: 16 } });
  });

  test.each([
    [{ maxZoom: Number.NaN }, "fitBounds: maxZoom is NaN"],
    [{ duration: -1 }, "fitBounds: duration is -1"],
    [{ duration: Number.POSITIVE_INFINITY }, "fitBounds: duration is Infinity"],
    [{ padding: -4 }, "fitBounds: padding is -4"],
    [{ padding: null }, "fitBounds: padding is null"],
    [
      { padding: { bottom: 0, left: Number.NaN, right: 0, top: 0 } },
      'fitBounds: padding is {"bottom":0,"left":NaN,"right":0,"top":0}',
    ],
    [
      { padding: { bottom: 0, left: 0, right: 0 } },
      'fitBounds: padding is {"bottom":0,"left":0,"right":0}',
    ],
  ])("refuses %j by name", (options, message) => {
    const read = () => readFitBoundsOptions(options as never, "fitBounds");

    expect(read).toThrow(MountayaElementsError);
    expect(read).toThrow(message);
  });
});

describe("readZoomLimits", () => {
  test("keeps both limits when none is stated", () => {
    expect(readZoomLimits(undefined, untouched, "setConstraints")).toEqual({
      ceilingFirst: false,
      max: undefined,
      min: undefined,
    });
    expect(readZoomLimits({ max: undefined, min: undefined }, untouched, "setConstraints")).toEqual(
      { ceilingFirst: false, max: undefined, min: undefined },
    );
  });

  test("writes the ceiling first for a window above the one the map holds, and the floor first otherwise", () => {
    // MapLibre refuses a floor above the ceiling it holds, and a ceiling under the floor it holds.
    expect(readZoomLimits({ max: 12, min: 8 }, { max: 5, min: 2 }, "setConstraints")).toEqual({
      ceilingFirst: true,
      max: 12,
      min: 8,
    });
    expect(readZoomLimits({ max: 5, min: 2 }, { max: 12, min: 8 }, "setConstraints")).toEqual({
      ceilingFirst: false,
      max: 5,
      min: 2,
    });
    expect(readZoomLimits({ max: 9, min: 9 }, { max: 9, min: 9 }, "setConstraints")).toEqual({
      ceilingFirst: false,
      max: 9,
      min: 9,
    });
  });

  test("takes one limit alone when the map's other limit holds it", () => {
    expect(readZoomLimits({ min: 5 }, { max: 5, min: 2 }, "setConstraints").min).toBe(5);
    expect(readZoomLimits({ max: 2 }, { max: 5, min: 2 }, "setConstraints").max).toBe(2);
    expect(readZoomLimits({ min: MAP_ZOOM_FLOOR }, untouched, "setConstraints").min).toBe(
      MAP_ZOOM_FLOOR,
    );
  });

  test.each([
    [{ min: Number.NaN }, untouched, "setConstraints: zoom.min is NaN; pass a finite number"],
    [
      { min: -3 },
      untouched,
      "setConstraints: zoom.min is -3, under the renderer's floor of -2; pass a floor from -2 up",
    ],
    [{ max: Number.POSITIVE_INFINITY }, untouched, "setConstraints: zoom.max is Infinity"],
    [{ max: "12" }, untouched, 'setConstraints: zoom.max is "12"'],
    [
      { max: 5, min: 8 },
      untouched,
      "setConstraints: zoom.min is 8, above zoom.max, which is 5; pass a floor at or under the ceiling.",
    ],
    [
      { min: 23 },
      untouched,
      "setConstraints: zoom.min is 23, above the ceiling of 22 the map holds; pass zoom.max beside it, or a floor at or under 22.",
    ],
    [
      { max: 3 },
      { max: 12, min: 8 },
      "setConstraints: zoom.max is 3, under the floor of 8 the map holds; pass zoom.min beside it, or a ceiling at or above 8.",
    ],
  ])("refuses %j over %j by name", (zoom, held, message) => {
    const read = () => readZoomLimits(zoom as never, held, "setConstraints");

    expect(read).toThrow(MountayaElementsError);
    expect(read).toThrow(message);
  });
});

describe("readZoomLimits, a limit released", () => {
  test("reads null as the limit a map is built with when it is given none", () => {
    expect(readZoomLimits({ max: null, min: null }, { max: 12, min: 8 }, "setConstraints")).toEqual(
      { ceilingFirst: false, max: MAP_ZOOM_DEFAULT_CEILING, min: MAP_ZOOM_FLOOR },
    );
    expect(readZoomLimits({ min: null }, { max: 12, min: 8 }, "setConstraints")).toEqual({
      ceilingFirst: false,
      max: undefined,
      min: MAP_ZOOM_FLOOR,
    });
    expect(readZoomLimits({ max: null }, { max: 12, min: 8 }, "setConstraints")).toEqual({
      ceilingFirst: false,
      max: MAP_ZOOM_DEFAULT_CEILING,
      min: undefined,
    });
  });

  test("releases one limit beside a new value for the other", () => {
    expect(readZoomLimits({ max: null, min: 14 }, { max: 12, min: 8 }, "setConstraints")).toEqual({
      ceilingFirst: true,
      max: MAP_ZOOM_DEFAULT_CEILING,
      min: 14,
    });
  });

  test("releases each limit to the renderer's own, as another renderer states them", () => {
    // MapLibre Native draws nothing under 0 and builds a map with a ceiling of 25.5.
    const native = { ceiling: 25.5, floor: 0 };

    expect(
      readZoomLimits({ max: null, min: null }, { max: 12, min: 8 }, "setConstraints", native),
    ).toEqual({ ceilingFirst: false, max: 25.5, min: 0 });
    expect(() =>
      readZoomLimits({ min: -1 }, { max: 25.5, min: 0 }, "setConstraints", native),
    ).toThrow("setConstraints: zoom.min is -1, under the renderer's floor of 0");
  });

  test("refuses a ceiling released under a floor the map holds above it, and says what null stands for", () => {
    const read = () => readZoomLimits({ max: null }, { max: 24, min: 23 }, "setConstraints");

    expect(read).toThrow(MountayaElementsError);
    expect(read).toThrow(
      "setConstraints: zoom.max is null, which lifts the ceiling to 22, under the floor of 23 " +
        "the map holds; pass zoom.min beside it, or a ceiling at or above 23.",
    );
  });
});

describe("zoomWindowAfter", () => {
  test("lays each stated limit over the window held, and says the window moved", () => {
    expect(zoomWindowAfter({ max: 22, min: -2 }, { ceilingFirst: false, max: 12, min: 8 })).toEqual(
      { moved: true, window: { max: 12, min: 8 } },
    );
    expect(
      zoomWindowAfter({ max: 12, min: 8 }, { ceilingFirst: false, max: 14, min: undefined }),
    ).toEqual({ moved: true, window: { max: 14, min: 8 } });
  });

  test("answers a window restated, and one no limit is stated for, as one that did not move", () => {
    expect(zoomWindowAfter({ max: 12, min: 8 }, { ceilingFirst: false, max: 12, min: 8 })).toEqual({
      moved: false,
      window: { max: 12, min: 8 },
    });
    expect(
      zoomWindowAfter({ max: 12, min: 8 }, { ceilingFirst: false, max: undefined, min: undefined }),
    ).toEqual({ moved: false, window: { max: 12, min: 8 } });
  });
});

describe("readFit", () => {
  test("answers no fit for an option left out, stated as undefined or switched off", () => {
    expect(readFit(undefined, "setItinerary({ fit })")).toBeUndefined();
    expect(readFit(false, "setItinerary({ fit })")).toBeUndefined();
  });

  test("answers a fit with no option stated for true, and the stated ones for an object", () => {
    expect(readFit(true, "setItinerary({ fit })")).toEqual({});
    expect(
      readFit({ duration: 0, maxZoom: undefined, padding: 48 }, "setItinerary({ fit })"),
    ).toEqual({ duration: 0, padding: 48 });
  });

  test("refuses options the renderer cannot frame with, naming the call it was handed", () => {
    const read = () => readFit({ padding: -1 }, "setItinerary({ fit })");

    expect(read).toThrow(MountayaElementsError);
    expect(read).toThrow("setItinerary({ fit }): padding is -1");
  });

  test.each([
    [null, "setItinerary({ fit }): fit is null; pass true, false or the options to frame with"],
    [1, "setItinerary({ fit }): fit is 1; pass true, false or the options to frame with"],
    ["yes", 'setItinerary({ fit }): fit is "yes"; pass true, false or the options to frame with'],
    [[48], "setItinerary({ fit }): fit is [48]; pass true, false or the options to frame with"],
  ])("refuses a fit of %j, which is neither a boolean nor options, by name", (fit, message) => {
    const read = () => readFit(fit as never, "setItinerary({ fit })");

    expect(read).toThrow(MountayaElementsError);
    expect(read).toThrow(message);
  });
});

describe("refuseNonFiniteAmong", () => {
  test.each([
    ["a member", { maxPitch: Number.NaN }, "maplibre.maxPitch"],
    ["a member of a list", { center: [6.86, Number.NaN] }, "maplibre.center[1]"],
    [
      "a member of an object under a member",
      { fitBoundsOptions: { maxZoom: Number.NaN } },
      "maplibre.fitBoundsOptions.maxZoom",
    ],
    [
      "a member of a list under a list",
      {
        maxBounds: [
          [5, 45],
          [Number.NaN, 46],
        ],
      },
      "maplibre.maxBounds[1][0]",
    ],
  ])("refuses %s that is NaN by the path a caller wrote it at", (_what, options, path) => {
    const read = () => refuseNonFiniteAmong(options, "new MountayaMap", "maplibre");

    expect(read).toThrow(MountayaElementsError);
    expect(read).toThrow(
      `new MountayaMap: ${path} is NaN; pass a finite number, or leave it out. Every other rule ` +
        "of an option under maplibre is MapLibre's own.",
    );
  });

  test.each([
    ["an infinity", { bearing: Number.POSITIVE_INFINITY }, "maplibre.bearing is Infinity"],
    [
      "a negative infinity",
      { minPitch: Number.NEGATIVE_INFINITY },
      "maplibre.minPitch is -Infinity",
    ],
    [
      "an infinity under a member",
      { fitBoundsOptions: { maxZoom: Number.POSITIVE_INFINITY } },
      "maplibre.fitBoundsOptions.maxZoom is Infinity",
    ],
  ])("refuses %s by its path, as it refuses NaN", (_what, options, message) => {
    const read = () => refuseNonFiniteAmong(options, "new MountayaMap", "maplibre");

    expect(read).toThrow(MountayaElementsError);
    expect(read).toThrow(`new MountayaMap: ${message}; pass a finite number, or leave it out.`);
  });

  test("names the first number that is not finite in the order the members are written", () => {
    expect(() =>
      refuseNonFiniteAmong(
        { bearing: Number.NaN, zoom: Number.POSITIVE_INFINITY },
        "new MountayaMap",
        "maplibre",
      ),
    ).toThrow("maplibre.bearing is NaN");
  });

  test.each([
    ["no options", undefined],
    ["options that state no number", { attributionControl: false, hash: "view" }],
    ["a member stated as undefined or null", { maxPitch: undefined, maxTileCacheSize: null }],
    ["a function", { transformCameraUpdate: () => ({}) }],
  ])("takes %s", (_what, options) => {
    expect(() => refuseNonFiniteAmong(options, "new MountayaMap", "maplibre")).not.toThrow();
  });

  test("reads past a value that is no list and no plain object, and past one that holds itself", () => {
    class Held {
      readonly lng = Number.NaN;
    }
    const loop: { again?: unknown; zoom: number } = { zoom: 3 };
    loop.again = loop;

    expect(() =>
      refuseNonFiniteAmong({ held: new Held() }, "new MountayaMap", "maplibre"),
    ).not.toThrow();
    expect(() => refuseNonFiniteAmong({ loop }, "new MountayaMap", "maplibre")).not.toThrow();
  });
});

describe("readLngLat", () => {
  test("answers two finite numbers with a latitude from -90 to 90, a longitude past the antimeridian included", () => {
    expect(readLngLat([190, -90], "addMarker", "lngLat")).toEqual([190, -90]);
  });

  test.each([
    [[0, 100], "[0,100]"],
    [[6.86, Number.NaN], "[6.86,NaN]"],
    [[Number.POSITIVE_INFINITY, 45], "[Infinity,45]"],
    [[6.86], "[6.86]"],
    ["6.86,45", '"6.86,45"'],
  ])("refuses %j by the call and the member", (lngLat, quoted) => {
    const read = () => readLngLat(lngLat, "addMarker", "lngLat");

    expect(read).toThrow(MountayaElementsError);
    expect(read).toThrow(
      `addMarker: lngLat is ${quoted}; pass [longitude, latitude] as two finite numbers, the ` +
        "latitude from -90 to 90.",
    );
  });

  test("refuses a third number: a camera's centre has no altitude", () => {
    expect(() => readLngLat([6.86, 45.83, 1035], "jumpTo", "center")).toThrow(
      MountayaElementsError,
    );
  });
});

describe("readMarkerLngLat", () => {
  test("answers the longitude and the latitude, an altitude after them ignored", () => {
    expect(readMarkerLngLat([6.86, 45.83], "addMarker", "lngLat")).toEqual([6.86, 45.83]);
    expect(readMarkerLngLat([6.86, 45.83, 1035], "addMarker", "lngLat")).toEqual([6.86, 45.83]);
  });

  test.each([
    [[0, 100, 10], "[0,100,10]"],
    [[6.86, Number.NaN, 10], "[6.86,NaN,10]"],
    [[6.86, 45.83, "high"], '[6.86,45.83,"high"]'],
    [[6.86, 45.83, 1035, 0], "[6.86,45.83,1035,0]"],
  ])("refuses %j by the call and the member", (lngLat, quoted) => {
    expect(() => readMarkerLngLat(lngLat, "editMarker", "lngLat")).toThrow(
      `editMarker: lngLat is ${quoted}; pass [longitude, latitude] as two finite numbers, the ` +
        "latitude from -90 to 90, with its altitude after them if you hold one.",
    );
  });
});
