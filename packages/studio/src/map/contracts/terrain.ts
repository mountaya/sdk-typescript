/**
 * The base terrain, and reading elevation off it.
 *
 * One namespace per module, assembled in {@link studioToolContracts}. The split is not filing: a
 * namespace is the unit a consumer adopts and the unit a reviewer reads, and a single table of
 * every verb in the studio is neither.
 *
 * Two shapes live here. `set` is a display verb: it swaps the base layer, and an anonymous
 * embed drives it, hence `embedding`. The samplers READ the DEM the browser already holds, which
 * is what separates them from the Data API's terrain operations: they answer instantly off the
 * GPU and are blind to ground the map has not drawn.
 */

import * as z from "zod";

import { lngLatSchema, toolNoDataSchema } from "../../bus/contracts/shared.js";
import { terrainVariantSchema } from "../../search/rules/params.js";
import { worldBoundingBoxSchema, worldLngLatSchema } from "../rules/coordinates.js";
import { overlaySampleResultSchema } from "../rules/terrainReading.js";

/**
 * SAMPLES_MIN / MAX bound how many points a sample along a segment reads.
 *
 * The floor is what makes a sample a profile rather than a reading. The ceiling is a cost: each
 * point is its own DEM read on the main thread, so an unbounded count turns one call into an
 * unbounded amount of work. The contract bounds the count and does not default it: how closely
 * to read a route when the caller did not say is a HANDLER's judgement. The overlay contract's
 * sample along a segment reads the same bounds.
 */
export const SAMPLES_MIN = 2;
export const SAMPLES_MAX = 50;

/**
 * AREA_GRID_MIN / AREA_GRID_MAX bound a single axis of the area-sample grid (columns or rows).
 *
 * At least 2 along an axis so the grid spans the bbox edges; the per-axis cap keeps the request
 * describable. The TOTAL cell count is capped separately by whoever samples, because how many
 * DEM reads one frame can afford is a property of the sampler and not of the request.
 */
export const AREA_GRID_MIN = 2;
const AREA_GRID_MAX = 64;

/**
 * The two halves of a sampled point, spread into each reading's own members: a point the DEM
 * covers states its `sample`, and one it does not states `loaded: false` and no reading.
 *
 * `loaded` is the member a reader branches on, in a point's answer, in a segment's samples and
 * in an area's cells alike.
 */
const loadedReading = { loaded: z.literal(true), sample: overlaySampleResultSchema };
const unloadedReading = { loaded: z.literal(false) };

/**
 * terrainPointSampleSchema is what `studio.terrain.sampleAt` answers: the point as named, with
 * its surface reading, or with the reason there is none where the terrain is not loaded.
 */
const terrainPointSampleSchema = z.discriminatedUnion("loaded", [
  z.strictObject({ lngLat: worldLngLatSchema, ...loadedReading }),
  z.strictObject({ lngLat: worldLngLatSchema, reason: z.string(), ...unloadedReading }),
]);

/**
 * terrainSegmentSamplesSchema is what `studio.terrain.sampleAlongSegment` answers: the segment
 * read, and one sample per point in the order of the line, each at its `fraction` of the
 * line's length from 0 to 1.
 */
const terrainSegmentSamplesSchema = z.strictObject({
  samples: z.array(
    z.discriminatedUnion("loaded", [
      z.strictObject({ fraction: z.number(), lngLat: lngLatSchema, ...loadedReading }),
      z.strictObject({ fraction: z.number(), lngLat: lngLatSchema, ...unloadedReading }),
    ]),
  ),
  segmentId: z.string(),
});

/** A cell's place in an area's grid: its column from the west and its row from the south. */
const areaCell = { col: z.number().int(), lngLat: lngLatSchema, row: z.number().int() };

/**
 * terrainAreaSamplesSchema is what `studio.terrain.sampleArea` answers: the box as named, the
 * grid that was read, and its cells row by row from the south-west corner.
 *
 * `cols` and `rows` are the grid read, which is the grid asked for unless `clamped` is true:
 * a grid past the sampler's cell cap is read at a smaller one of the same proportions.
 */
const terrainAreaSamplesSchema = z.strictObject({
  bbox: worldBoundingBoxSchema,
  cells: z.array(
    z.discriminatedUnion("loaded", [
      z.strictObject({ ...areaCell, ...loadedReading }),
      z.strictObject({ ...areaCell, ...unloadedReading }),
    ]),
  ),
  clamped: z.boolean(),
  cols: z.number().int(),
  rows: z.number().int(),
});

/** Every `studio.terrain` verb a consumer can drive, keyed by the name the bus dispatches. */
export const terrainToolContracts = {
  "studio.terrain.sampleAlongSegment": {
    capability: "authenticated",
    description:
      "Sample the surface (elevation, slope, aspect, and steepness band) at evenly-spaced points along an itinerary segment from the terrain DEM. Returns each sample's fraction along the line, its [lng, lat], and the surface reading (or loaded:false where terrain is not loaded).",
    // The endpoints are always included, so the sample spans the full segment.
    input: z.object({
      samples: z.number().int().min(SAMPLES_MIN).max(SAMPLES_MAX).optional(),
      segmentId: z.string(),
    }),
    output: terrainSegmentSamplesSchema,
  },
  "studio.terrain.sampleArea": {
    capability: "authenticated",
    description:
      "Sample the surface (elevation in m, slope in degrees, aspect 0–360° downhill, and the steepness band) over a [west, south, east, north] bbox on a cols × rows grid of evenly-spaced points from the terrain DEM. Returns each cell's row/col, [lng, lat], and surface reading (or loaded:false where terrain is not loaded). Threshold or contour the grid to build an area zone (slope band, aspect sector, elevation band). The total cell count is capped; an oversized grid is clamped and the clamp is reported.",
    // The refine is what rejects a zero-area or inverted box at the boundary, where the tuple
    // alone would accept one and the sampler would answer with an empty grid.
    input: z
      .object({
        bbox: worldBoundingBoxSchema,
        cols: z.number().int().min(AREA_GRID_MIN).max(AREA_GRID_MAX).optional(),
        rows: z.number().int().min(AREA_GRID_MIN).max(AREA_GRID_MAX).optional(),
      })
      .refine((input) => input.bbox[0] < input.bbox[2] && input.bbox[1] < input.bbox[3], {
        message: "bbox must be [west, south, east, north] with west < east and south < north",
      }),
    output: terrainAreaSamplesSchema,
  },
  "studio.terrain.sampleAt": {
    capability: "authenticated",
    description:
      "Sample the surface at a single [lng, lat] from the terrain DEM: elevation (m), slope (degrees), aspect (0–360° compass bearing, downhill), and the steepness band (25-30..45+, derived from slope; absent below 25°). Use it for surface analysis (steepness, aspect, steepness exposure) and the steepness/aspectslope overlays. Returns loaded:false when terrain is not loaded at the point.",
    // A sample point is a coordinate a caller named, so it is held to the world.
    input: z.object({ lngLat: worldLngLatSchema }),
    output: terrainPointSampleSchema,
  },
  "studio.terrain.set": {
    capability: "embedding",
    description:
      "Switch the studio base layer to a terrain by slug (e.g. topo, satellite), optionally setting its light/dark tint.",
    // The terrain is a slug resolved against the layers manifest at render time, so it is a
    // free non-empty string rather than a fixed enum. The optional variant is the base layer's
    // light/dark tint: present, it is set alongside the slug (an embed seeds the organization's
    // configured terrain AND its tint through this one verb); omitted, the tint is left as is.
    input: z.object({
      terrain: z.string().min(1),
      variant: terrainVariantSchema.optional(),
    }),
    output: toolNoDataSchema,
  },
} as const;
