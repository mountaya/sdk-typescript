import type { Geometry, Position } from "geojson";
import { describe, expect, test } from "vite-plus/test";

import type { ItineraryWithDetails } from "@mountaya/client";
import { DEFAULT_WAYPOINT_COLOR } from "@mountaya/elements/icons";
import { zoneLevelColors } from "@mountaya/elements/layers";
import { DEFAULT_SEGMENT_COLOR } from "@mountaya/elements/style";

import { makeItinerary, makeSegment } from "../../../test/itineraryTestHelpers.js";
import type { ZonePreview } from "../../zones/stores/zoneEdit.js";
import type { ItineraryDraft, ItineraryDraftSegment } from "./import.js";
import {
  chosenAndOther,
  draftGeometries,
  draftToPreviewRender,
  endpointMarkers,
  itineraryExclusions,
  itineraryToPreviewRender,
  type PreviewGlyphs,
  zoneBandsToPreviewRender,
} from "./previewRender.js";

const glyphs: PreviewGlyphs = {
  activityMarkerIcon: () => null,
  WAYPOINT_FALLBACK_ICON: "pin",
};

const nothingArmed = { segmentId: null, waypointId: null };

/** A segment recorded as two tracks, the `MultiLineString` most GPX converters write. */
const trackLines: Position[][] = [
  [
    [6, 45],
    [6.01, 45],
  ],
  [
    [6.02, 45],
    [6.03, 45],
  ],
];

const tracks: Geometry = { coordinates: trackLines, type: "MultiLineString" };

const line = (from: number): Geometry => ({
  coordinates: [
    [from, 45],
    [from + 0.01, 45],
  ],
  type: "LineString",
});

/** The coordinates of a `LineString` fixture, as a preview line carries them. */
const coordinatesOf = (geometry: Geometry): Position[] =>
  geometry.type === "LineString" ? geometry.coordinates : [];

const candidate = (
  geojson: Geometry,
  mode: ItineraryDraftSegment["mode"] = "linestring",
): ItineraryDraftSegment["linestring"] => ({
  analysis: null,
  ascent: null,
  descent: null,
  distance: 100,
  duration: 60,
  elevation: null,
  geojson,
  mode,
});

const draftSegment = (
  id: string,
  overrides: Partial<ItineraryDraftSegment> = {},
): ItineraryDraftSegment => ({
  color: "#ff0000",
  directions: null,
  id,
  linestring: candidate(line(6)),
  mode: "linestring",
  name: `Segment ${id}`,
  recommendationReason: null,
  snapLocked: false,
  speed: null,
  ...overrides,
});

const draftOf = (segments: ItineraryDraftSegment[]): ItineraryDraft => ({
  activityId: null,
  segments,
  waypoints: [],
});

const itineraryOf = (
  segments: ItineraryWithDetails["segments"],
  waypoints: ItineraryWithDetails["waypoints"] = [],
): ItineraryWithDetails => ({ ...makeItinerary(), segments, waypoints });

describe("chosenAndOther", () => {
  test("a directions segment with a routed candidate paints it solid and the freehand line muted", () => {
    const routed = candidate(line(7), "directions");
    const segment = draftSegment("0", { directions: routed, mode: "directions" });

    expect(chosenAndOther(segment)).toEqual({
      chosen: routed.geojson,
      other: segment.linestring.geojson,
    });
  });

  test("a freehand segment that can route paints its line solid and the routed candidate muted", () => {
    const routed = candidate(line(7), "directions");
    const segment = draftSegment("0", { directions: routed });

    expect(chosenAndOther(segment)).toEqual({
      chosen: segment.linestring.geojson,
      other: routed.geojson,
    });
  });

  test("a directions segment with no routed candidate paints its freehand line alone", () => {
    const segment = draftSegment("0", { mode: "directions" });

    expect(chosenAndOther(segment)).toEqual({ chosen: segment.linestring.geojson, other: null });
  });
});

describe("draftToPreviewRender", () => {
  test("draws every line of a segment recorded as a MultiLineString, and flags its two ends", () => {
    const draft = draftOf([draftSegment("0", { linestring: candidate(tracks) })]);

    const render = draftToPreviewRender(glyphs, draft, nothingArmed);

    expect(render.lines.map((entry) => entry.coordinates)).toEqual(trackLines);
    expect(render.waypoints).toEqual([
      { color: "#ff0000", icon: "flag-start", lngLat: [6, 45] },
      { color: "#ff0000", icon: "flag-end", lngLat: [6.03, 45] },
    ]);
  });

  test("paints the chosen candidate solid and the other dashed, in the segment's colour", () => {
    const routed = candidate(line(7), "directions");
    const draft = draftOf([draftSegment("0", { directions: routed, mode: "directions" })]);

    const render = draftToPreviewRender(glyphs, draft, nothingArmed);

    expect(render.lines).toEqual([
      { color: "#ff0000", coordinates: coordinatesOf(routed.geojson), dashed: false },
      { color: "#ff0000", coordinates: coordinatesOf(line(6)), dashed: true },
    ]);
  });

  test("leaves the segment under a geometry edit to the engine: no line and no flag of its own", () => {
    const draft = draftOf([
      draftSegment("0"),
      draftSegment("1", { linestring: candidate(line(8)) }),
    ]);

    const render = draftToPreviewRender(glyphs, draft, { segmentId: "0", waypointId: null });

    expect(render.lines).toHaveLength(1);
    expect(render.waypoints).toEqual([{ color: "#ff0000", icon: "flag-end", lngLat: [8.01, 45] }]);
  });

  test("paints a draft waypoint in the default waypoint colour with the fallback glyph, under the flags", () => {
    const draft: ItineraryDraft = {
      ...draftOf([draftSegment("0")]),
      waypoints: [
        {
          geojson: { coordinates: [6.5, 45.5], type: "Point" },
          icon: null,
          id: "0",
          mode: "point",
          name: "Hut",
        },
      ],
    };

    const render = draftToPreviewRender(glyphs, draft, nothingArmed);

    expect(render.waypoints[0]).toEqual({
      color: DEFAULT_WAYPOINT_COLOR,
      icon: "pin",
      lngLat: [6.5, 45.5],
    });
    expect(render.waypoints.map((entry) => entry.icon)).toEqual(["pin", "flag-start", "flag-end"]);
  });

  test("draws the routed line of a directions candidate and none of its via points", () => {
    const routed = candidate(
      {
        geometries: [
          line(7),
          {
            coordinates: [
              [7, 45],
              [7.01, 45],
            ],
            type: "MultiPoint",
          },
        ],
        type: "GeometryCollection",
      },
      "directions",
    );
    const draft = draftOf([draftSegment("0", { directions: routed, mode: "directions" })]);

    const render = draftToPreviewRender(glyphs, draft, nothingArmed);

    expect(render.lines).toEqual([
      { color: "#ff0000", coordinates: coordinatesOf(line(7)), dashed: false },
      { color: "#ff0000", coordinates: coordinatesOf(line(6)), dashed: true },
    ]);
  });

  test("paints a draft waypoint's own glyph, and leaves the one under an edit to the engine", () => {
    const draft: ItineraryDraft = {
      ...draftOf([]),
      waypoints: [
        {
          geojson: { coordinates: [6.5, 45.5], type: "Point" },
          icon: "hut",
          id: "0",
          mode: "point",
          name: "Hut",
        },
        {
          geojson: { coordinates: [6.6, 45.6], type: "Point" },
          icon: "camping",
          id: "1",
          mode: "point",
          name: "Summit",
        },
      ],
    };

    const render = draftToPreviewRender(glyphs, draft, { segmentId: null, waypointId: "1" });

    expect(render.waypoints).toEqual([
      { color: DEFAULT_WAYPOINT_COLOR, icon: "hut", lngLat: [6.5, 45.5] },
    ]);
  });

  test("a draft waypoint whose geometry holds no point paints no marker", () => {
    const draft: ItineraryDraft = {
      ...draftOf([]),
      waypoints: [{ geojson: line(6), icon: "hut", id: "0", mode: "point", name: "Hut" }],
    };

    expect(draftToPreviewRender(glyphs, draft, nothingArmed)).toEqual({ lines: [], waypoints: [] });
  });

  test("a draft waypoint whose point states no finite pair paints no marker", () => {
    const draft: ItineraryDraft = {
      ...draftOf([]),
      waypoints: [
        {
          geojson: { coordinates: [6.5], type: "Point" },
          icon: "hut",
          id: "0",
          mode: "point",
          name: "Hut",
        },
        {
          geojson: { coordinates: [Number.NaN, 45.5], type: "Point" },
          icon: "hut",
          id: "1",
          mode: "point",
          name: "Summit",
        },
      ],
    };

    // A pin at 0, 0, or at a coordinate that is no number, would stand where the place is not.
    expect(draftToPreviewRender(glyphs, draft, nothingArmed)).toEqual({ lines: [], waypoints: [] });
  });
});

describe("endpointMarkers", () => {
  test("an empty draft has no ends to flag", () => {
    expect(endpointMarkers(draftOf([]), nothingArmed)).toEqual([]);
  });

  test("flags the head of the first segment and the tail of the last, each in its own colour", () => {
    const draft = draftOf([
      draftSegment("0"),
      draftSegment("1", { color: "#00ff00", linestring: candidate(line(8)) }),
    ]);

    expect(endpointMarkers(draft, nothingArmed)).toEqual([
      { color: "#ff0000", icon: "flag-start", lngLat: [6, 45] },
      { color: "#00ff00", icon: "flag-end", lngLat: [8.01, 45] },
    ]);
  });

  test("a draft of one segment under a geometry edit takes neither flag", () => {
    const draft = draftOf([draftSegment("0")]);

    expect(endpointMarkers(draft, { segmentId: "0", waypointId: null })).toEqual([]);
  });

  test("a segment whose chosen candidate holds no line takes no flag", () => {
    const draft = draftOf([
      draftSegment("0", { linestring: candidate({ coordinates: [6, 45], type: "Point" }) }),
      draftSegment("1", { linestring: candidate(line(8)) }),
    ]);

    expect(endpointMarkers(draft, nothingArmed)).toEqual([
      { color: "#ff0000", icon: "flag-end", lngLat: [8.01, 45] },
    ]);
  });

  test("a segment whose line starts with an incomplete position takes no start flag", () => {
    const draft = draftOf([
      draftSegment("0", {
        linestring: candidate({
          coordinates: [[6], [6.01, 45]],
          type: "LineString",
        }),
      }),
    ]);

    // A flag at 0, 0 would stand in the Gulf of Guinea, which is worse than no flag.
    expect(endpointMarkers(draft, nothingArmed)).toEqual([
      { color: "#ff0000", icon: "flag-end", lngLat: [6.01, 45] },
    ]);
  });

  test("flags the ends of the chosen candidate, not of the muted one", () => {
    const routed = candidate(line(7), "directions");
    const draft = draftOf([draftSegment("0", { directions: routed, mode: "directions" })]);

    expect(endpointMarkers(draft, nothingArmed).map((entry) => entry.lngLat)).toEqual([
      [7, 45],
      [7.01, 45],
    ]);
  });
});

describe("itineraryToPreviewRender", () => {
  test("draws every line of a segment stored as a MultiLineString, and flags its two ends", () => {
    const itinerary = itineraryOf([{ ...makeSegment("seg-a"), color: "#ff0000", geojson: tracks }]);

    const render = itineraryToPreviewRender(glyphs, itinerary, nothingArmed);

    expect(render.lines).toEqual(
      trackLines.map((coordinates) => ({ color: "#ff0000", coordinates, dashed: false })),
    );
    expect(render.waypoints).toEqual([
      { color: "#ff0000", icon: "flag-start", lngLat: [6, 45] },
      { color: "#ff0000", icon: "flag-end", lngLat: [6.03, 45] },
    ]);
  });

  test("a segment with no colour of its own takes the default segment colour, line and flags", () => {
    const itinerary = itineraryOf([
      { ...makeSegment("seg-a"), color: null, geojson: line(6) },
      { ...makeSegment("seg-b"), color: null, geojson: line(7) },
    ]);

    const render = itineraryToPreviewRender(glyphs, itinerary, nothingArmed);

    expect(render.lines.map((entry) => entry.color)).toEqual([
      DEFAULT_SEGMENT_COLOR,
      DEFAULT_SEGMENT_COLOR,
    ]);
    expect(render.waypoints).toEqual([
      { color: DEFAULT_SEGMENT_COLOR, icon: "flag-start", lngLat: [6, 45] },
      { color: DEFAULT_SEGMENT_COLOR, icon: "flag-end", lngLat: [7.01, 45] },
    ]);
  });

  test("a waypoint with no colour of its own keeps the default waypoint colour", () => {
    const [waypoint] = makeItinerary().waypoints;
    const itinerary = itineraryOf(
      [],
      waypoint
        ? [
            {
              ...waypoint,
              color: null,
              geojson: { coordinates: [6.5, 45.5], type: "Point" },
              icon: null,
            },
          ]
        : [],
    );

    const render = itineraryToPreviewRender(glyphs, itinerary, nothingArmed);

    expect(render.waypoints).toEqual([
      { color: DEFAULT_WAYPOINT_COLOR, icon: "pin", lngLat: [6.5, 45.5] },
    ]);
  });

  test("leaves the segment and the waypoint under an edit to the engine", () => {
    const base = makeItinerary();
    const itinerary = itineraryOf(
      [
        { ...makeSegment("seg-a"), color: "#ff0000", geojson: line(6) },
        { ...makeSegment("seg-b"), color: "#00ff00", geojson: line(7) },
      ],
      base.waypoints,
    );
    const armedWaypoint = base.waypoints[0]?.id ?? null;

    const render = itineraryToPreviewRender(glyphs, itinerary, {
      segmentId: "seg-b",
      waypointId: armedWaypoint,
    });

    expect(render.lines).toHaveLength(1);
    expect(render.waypoints.filter((entry) => entry.icon === "flag-end")).toEqual([]);
    expect(render.waypoints.filter((entry) => entry.icon === "flag-start")).toHaveLength(1);
    expect(render.waypoints).toHaveLength(base.waypoints.length - 1 + 1);
  });

  test("a waypoint whose point states no finite pair paints no marker", () => {
    const [waypoint] = makeItinerary().waypoints;
    const itinerary = itineraryOf(
      [],
      waypoint ? [{ ...waypoint, geojson: { coordinates: [6.5], type: "Point" } }] : [],
    );

    expect(itinerary.waypoints).toHaveLength(1);
    expect(itineraryToPreviewRender(glyphs, itinerary, nothingArmed).waypoints).toEqual([]);
  });

  test("a waypoint keeps its own colour and glyph", () => {
    const [waypoint] = makeItinerary().waypoints;
    const itinerary = itineraryOf(
      [],
      waypoint ? [{ ...waypoint, color: "#123456", icon: "hut" }] : [],
    );

    expect(itineraryToPreviewRender(glyphs, itinerary, nothingArmed).waypoints).toEqual([
      { color: "#123456", icon: "hut", lngLat: [6, 45] },
    ]);
  });

  test("a segment that stores no geometry draws no line and takes no flag", () => {
    const itinerary = itineraryOf([
      { ...makeSegment("seg-a"), color: "#ff0000", geojson: null },
      { ...makeSegment("seg-b"), color: "#00ff00", geojson: line(7) },
    ]);

    const render = itineraryToPreviewRender(glyphs, itinerary, nothingArmed);

    expect(render.lines).toEqual([
      { color: "#00ff00", coordinates: coordinatesOf(line(7)), dashed: false },
    ]);
    expect(render.waypoints).toEqual([{ color: "#00ff00", icon: "flag-end", lngLat: [7.01, 45] }]);
  });

  test("an itinerary with no segment and no waypoint paints nothing", () => {
    expect(itineraryToPreviewRender(glyphs, itineraryOf([], []), nothingArmed)).toEqual({
      lines: [],
      waypoints: [],
    });
  });
});

describe("zoneBandsToPreviewRender", () => {
  /** A band whose polygon holds an outer ring and one hole. */
  const outer: Position[] = [
    [6, 45],
    [6.1, 45],
    [6.1, 45.1],
    [6, 45],
  ];
  const hole: Position[] = [
    [6.02, 45.01],
    [6.04, 45.01],
    [6.04, 45.02],
    [6.02, 45.01],
  ];
  const far: Position[] = [
    [5.9, 44.9],
    [6.2, 44.9],
    [6.2, 45.2],
    [5.9, 44.9],
  ];

  const previewOf = (overrides: Partial<ZonePreview> = {}): ZonePreview => ({
    activity: "hiking-and-trail",
    bands: [
      { geometry: { coordinates: [outer, hole], type: "Polygon" }, value: 900 },
      { geometry: { coordinates: [far], type: "Polygon" }, value: 1800 },
    ],
    level: "warning",
    origin: [6.05, 45.05],
    queryKey: "key",
    ...overrides,
  });

  test("draws every ring of every band as a solid line in the level's colour, in band order", () => {
    const render = zoneBandsToPreviewRender(glyphs, previewOf());

    expect(render.lines).toEqual(
      [outer, hole, far].map((coordinates) => ({
        color: zoneLevelColors.warning,
        coordinates,
        dashed: false,
      })),
    );
  });

  test("each level paints in its own colour, lines and origin alike", () => {
    for (const level of ["danger", "info", "resolved", "warning"] as const) {
      const render = zoneBandsToPreviewRender(glyphs, previewOf({ level }));

      expect(render.lines.map((entry) => entry.color)).toEqual(
        render.lines.map(() => zoneLevelColors[level]),
      );
      expect(render.waypoints.map((entry) => entry.color)).toEqual([zoneLevelColors[level]]);
    }
  });

  test("marks the origin with the glyph of the activity the bands were computed for", () => {
    const asked: (string | null | undefined)[] = [];
    const withActivity: PreviewGlyphs = {
      activityMarkerIcon: (activity) => {
        asked.push(activity);
        return "activity-hiking";
      },
      WAYPOINT_FALLBACK_ICON: "pin",
    };

    const render = zoneBandsToPreviewRender(withActivity, previewOf());

    expect(asked).toEqual(["hiking-and-trail"]);
    expect(render.waypoints).toEqual([
      { color: zoneLevelColors.warning, icon: "activity-hiking", lngLat: [6.05, 45.05] },
    ]);
  });

  test("an activity with no glyph marks the origin with the fallback pin", () => {
    expect(zoneBandsToPreviewRender(glyphs, previewOf()).waypoints).toEqual([
      { color: zoneLevelColors.warning, icon: "pin", lngLat: [6.05, 45.05] },
    ]);
  });

  test("a preview with no origin paints its bands alone and asks for no glyph", () => {
    const asked: (string | null | undefined)[] = [];
    const recording: PreviewGlyphs = {
      activityMarkerIcon: (activity) => {
        asked.push(activity);
        return null;
      },
      WAYPOINT_FALLBACK_ICON: "pin",
    };

    const render = zoneBandsToPreviewRender(recording, previewOf({ origin: null }));

    expect(render.waypoints).toEqual([]);
    expect(render.lines).toHaveLength(3);
    expect(asked).toEqual([]);
  });

  test("a preview with no band paints its origin alone", () => {
    const render = zoneBandsToPreviewRender(glyphs, previewOf({ bands: [] }));

    expect(render.lines).toEqual([]);
    expect(render.waypoints).toHaveLength(1);
  });
});

describe("itineraryExclusions and draftGeometries", () => {
  test("itineraryExclusions names every segment and waypoint of the itinerary", () => {
    const itinerary = makeItinerary();

    expect(itineraryExclusions(itinerary)).toEqual({
      segmentIds: itinerary.segments.map((segment) => segment.id),
      waypointIds: itinerary.waypoints.map((waypoint) => waypoint.id),
    });
  });

  test("draftGeometries frames the chosen candidate of each segment and each waypoint's point", () => {
    const routed = candidate(line(7), "directions");
    const point: Geometry = { coordinates: [6.5, 45.5], type: "Point" };
    const draft: ItineraryDraft = {
      ...draftOf([draftSegment("0", { directions: routed, mode: "directions" })]),
      waypoints: [{ geojson: point, icon: null, id: "0", mode: "point", name: "Hut" }],
    };

    expect(draftGeometries(draft)).toEqual([routed.geojson, point]);
  });
});
