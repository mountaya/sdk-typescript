import { describe, expect, it } from "vite-plus/test";

import type { ItinerarySegmentRow, ItineraryWaypointRow } from "./sections.js";
import {
  DEFAULT_SEGMENT_TABLE_COLUMNS,
  DEFAULT_WAYPOINT_TABLE_COLUMNS,
  segmentRowCell,
  waypointRowCell,
} from "./tableCells.js";

const segment: ItinerarySegmentRow = {
  color: "#e8590c",
  from: 16_100,
  id: "s3",
  index: 2,
  key: "s3",
  metrics: {
    altitudeMax: 1850,
    altitudeMin: 1035,
    ascent: 1531,
    descent: 1408,
    difficulty: "T3",
    distance: 24_300,
    duration: 32_400,
    sectionAscent: 595,
    sectionDescent: 34,
    sectionDistance: 8200,
  },
  name: "Col de la Seigne",
  to: 24_300,
};

const place: ItineraryWaypointRow = {
  details: {
    amenities: ["water", "hot-meal"],
    properties: [{ format: "distance", key: "next-water", label: "Next water", value: "3600" }],
    timing: { cutoffAt: "2026-08-29T10:30:00Z" },
  },
  from: 9400,
  glyph: "hut",
  id: "refuge",
  index: 3,
  key: "refuge#0",
  metrics: {
    altitude: 2102,
    ascent: 1250,
    descent: 310,
    distance: 14_600,
    sectionAscent: 640,
    sectionDescent: 25,
    sectionDistance: 5200,
  },
  name: "Refuge Elisabetta",
  to: 14_600,
};

const units = { language: "en", length: "metric" } as const;

describe("segmentRowCell", () => {
  it("states the default columns of a leg", () => {
    expect(DEFAULT_SEGMENT_TABLE_COLUMNS.map((column) => segmentRowCell(segment, column))).toEqual([
      { column: "segment", name: "Col de la Seigne" },
      { color: "#e8590c", column: "profile", lit: { from: 16_100, to: 24_300 } },
      { column: "distance", leg: 8200, total: 24_300 },
      { ascent: 595, column: "elevation", descent: 34, totalAscent: 1531 },
    ]);
  });

  it("states a band where both its ends are known, and the one end known otherwise", () => {
    expect(segmentRowCell(segment, "altitude")).toEqual({
      band: { max: 1850, min: 1035 },
      column: "altitude",
      single: null,
    });
    expect(
      segmentRowCell(
        { ...segment, metrics: { ...segment.metrics, altitudeMin: null } },
        "altitude",
      ),
    ).toEqual({ band: null, column: "altitude", single: 1850 });
  });

  it("lights a leg with no colour of its own in the table's", () => {
    expect(segmentRowCell({ ...segment, color: undefined }, "profile")).toMatchObject({
      color: null,
    });
  });
});

describe("waypointRowCell", () => {
  const options = { icons: { has: (glyph: string) => glyph === "hut" }, units: units };

  it("marks a place with its glyph and its name, or the pin and the word for an unnamed place", () => {
    expect(DEFAULT_WAYPOINT_TABLE_COLUMNS[0]).toBe("waypoint");
    expect(waypointRowCell(place, "waypoint", options)).toEqual({
      column: "waypoint",
      glyph: "hut",
      label: { name: "Refuge Elisabetta" },
    });
    expect(
      waypointRowCell({ ...place, glyph: "summit", name: undefined }, "waypoint", options),
    ).toEqual({ column: "waypoint", glyph: "map-pin", label: { word: "unlabelledWaypoint" } });
  });

  it("states a cut-off only through the caller's formatter", () => {
    expect(waypointRowCell(place, "cutoff", options)).toEqual({ column: "cutoff", moment: null });
    expect(waypointRowCell(place, "cutoff", { ...options, formatCutoffAt: () => "12:30" })).toEqual(
      {
        column: "cutoff",
        moment: "12:30",
      },
    );
  });

  it("writes a custom field by its declared format", () => {
    expect(waypointRowCell(place, "properties", options)).toEqual({
      column: "properties",
      fields: [{ key: "next-water", label: "Next water", value: "3.6 km" }],
    });
  });

  it("states the services in their order, and none for a place that records none", () => {
    expect(waypointRowCell(place, "amenities", options)).toEqual({
      column: "amenities",
      services: ["water", "hot-meal"],
    });
    expect(waypointRowCell({ ...place, details: undefined }, "amenities", options)).toEqual({
      column: "amenities",
      services: [],
    });
  });
});
