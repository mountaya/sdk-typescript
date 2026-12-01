/**
 * What decoding a large response's instants costs, measured on a multi-megabyte itinerary.
 *
 * Three readings of one body: `JSON.parse` alone, the floor; `parseJsonWithDates` with the mask
 * `getItinerary` states, which is what a caller pays; and `JSON.parse` with a reviver that returns
 * every value unchanged, which is the least a decoder built on a reviver pays, since the parser
 * calls it once for every value in the body, coordinates included.
 *
 * Run it from `packages/client` with `npx vitest bench --run bench/dates.bench.ts`. It is opt-in
 * and runs in no gate: a timing is a property of the machine it ran on, so it informs a change
 * rather than failing one.
 */

import { test } from "vite-plus/test";

import { parseJsonWithDates } from "../src/core/rules/dates.js";
import { itineraryWithDetailsDates } from "../src/rest/dates.gen.js";

/** The segments the fixture itinerary holds. */
const SEGMENT_COUNT = 120;

/** The coordinates each segment's line holds, as `[longitude, latitude, elevation]`. */
const POINTS_PER_SEGMENT = 2_500;

/** The waypoints the fixture itinerary holds. */
const WAYPOINT_COUNT = 200;

/** A fixed instant, so every run parses the same bytes. */
const CREATED_AT = "2026-08-25T12:34:56.789Z";

/**
 * lineOf builds one segment's line: a walk northeast from a start point, with an elevation that
 * rises and falls, rounded as the API rounds coordinates.
 */
const lineOf = (segment: number): number[][] =>
  Array.from({ length: POINTS_PER_SEGMENT }, (_, point) => [
    Math.round((6.8 + segment * 0.01 + point * 0.000_01) * 1e6) / 1e6,
    Math.round((45.8 + segment * 0.01 + point * 0.000_008) * 1e6) / 1e6,
    Math.round(1_000 + 400 * Math.sin((segment * POINTS_PER_SEGMENT + point) / 300)),
  ]);

/**
 * itineraryText is the body `getItinerary` answers for a long itinerary: the envelope, its
 * segments with their lines, and its waypoints, one of whose properties is a free-form value
 * written as a timestamp.
 */
const itineraryText = (): string =>
  JSON.stringify({
    data: {
      activity_id: "5f1c0b7e-2d4a-4c36-9a8e-0b6d2f4e1a73",
      created_at: CREATED_AT,
      description: "A long crossing, measured.",
      groups: [],
      id: "8e2b6c14-5a7d-4f09-b3e1-2c9d7a6f0b58",
      name: "Grande Traversée",
      published_at: null,
      segments: Array.from({ length: SEGMENT_COUNT }, (_, segment) => ({
        created_at: CREATED_AT,
        geojson: { coordinates: lineOf(segment), type: "LineString" },
        id: `segment-${segment}`,
        name: `Stage ${segment + 1}`,
        start_at: null,
      })),
      updated_at: CREATED_AT,
      waypoints: Array.from({ length: WAYPOINT_COUNT }, (_, waypoint) => ({
        created_at: CREATED_AT,
        id: `waypoint-${waypoint}`,
        name: `Refuge ${waypoint + 1}`,
        properties: [{ format: "date", key: "opens", label: "Opens", value: CREATED_AT }],
      })),
    },
  });

const text = itineraryText();

/** The mask `getItinerary` states for its success body. */
const mask = { data: itineraryWithDetailsDates };

test(`a ${Math.round(text.length / 1e6)} MB itinerary`, async ({ bench }) => {
  await bench.compare(
    bench("JSON.parse alone", () => {
      JSON.parse(text);
    }),
    bench("parseJsonWithDates with getItinerary's mask", () => {
      parseJsonWithDates(text, mask);
    }),
    bench("JSON.parse with a reviver that changes nothing", () => {
      JSON.parse(text, (_key, value: unknown) => value);
    }),
  );
});
