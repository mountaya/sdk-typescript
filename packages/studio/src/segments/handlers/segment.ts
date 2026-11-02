import type { Geometry } from "geojson";

import { segmentsForSelection } from "@mountaya/elements/data";
import { convertProportion } from "@mountaya/elements/units";

import type { ToolFailure } from "../../bus/rules/types.js";
import type { StudioToolDefinition } from "../../viewer/rules/context.js";
import { hasFiniteCoordinates, pointAtFraction, segmentLengthMeters } from "../rules/metrics.js";

/**
 * cannotBeMeasured reports whether a segment's stored line states no finite length: it holds a
 * coordinate that is NaN, infinite or missing a member, or its length is no number.
 *
 * The second test is not the first one again. A line whose every coordinate is a finite number
 * passes the first, and still measures no number where two of its coordinates are so far apart
 * that their difference overflows a double (the largest double, east and west): the length is
 * then NaN, and the second test is what refuses the read.
 *
 * Asked of the whole line, whatever a read is about to take from it. A geometry with no line can
 * be measured: its length is 0, and a read that needs a line refuses it in words of its own.
 */
const cannotBeMeasured = (geometry: Geometry | null | undefined): boolean =>
  !hasFiniteCoordinates(geometry) || !Number.isFinite(segmentLengthMeters(geometry));

/**
 * unmeasurableLine answers the refusal of a read over a segment whose stored line
 * {@link cannotBeMeasured}.
 *
 * `internal`, since nothing the caller sent is wrong: the id names a segment, and the line the
 * studio holds for it cannot be measured. A segment the Data API answers never holds such a
 * line, so the message names the host that built one.
 */
const unmeasurableLine = (read: string, segmentId: string): ToolFailure => ({
  code: "internal",
  error: `${read}: segment ${segmentId} holds a line that cannot be measured (a coordinate is no finite [lng, lat], or lies outside the world), so nothing is answered. The host that set the itinerary states the line again with finite coordinates in range.`,
  ok: false,
});

/**
 * segmentLength returns the great-circle length of one segment's line in meters, read straight
 * from the segment's stored geometry in the active itinerary. It is deterministic and
 * geometry-only (it touches neither the map nor the network), so it answers length questions
 * ("how long is this segment") without a render. Returns a structured failure when no itinerary
 * is open or the segment id matches none, so the agent receives an outcome rather than a throw.
 * ctx is the first positional parameter.
 *
 * A line that states no finite length is refused with `internal` and no length is answered
 * ({@link unmeasurableLine}), so `data.meters` is always a finite number.
 */
export const segmentLength: StudioToolDefinition<"studio.segment.length"> = {
  handler: (ctx, input) => {
    const segment = segmentsForSelection(ctx.ui.getState().activeItinerary, input.segmentId)[0];
    if (!segment) {
      return { code: "not-found", error: `segment not found: ${input.segmentId}`, ok: false };
    }

    if (cannotBeMeasured(segment.geojson)) {
      return unmeasurableLine("segment length", input.segmentId);
    }

    const meters = segmentLengthMeters(segment.geojson);

    return {
      data: { meters },
      ok: true,
      summary: `Segment ${input.segmentId} is ${Math.round(meters)} m long.`,
    };
  },
};

/**
 * segmentPointAtFraction returns the [lng, lat] located at the given fraction (0 to 1) of a
 * segment's length, measured along the line by cumulative great-circle distance: a third (⅓) or
 * two-thirds (⅔) of the way lands at the true along-path location, not a straight-line midpoint
 * between endpoints. It is deterministic and geometry-only (no map, no network), reading the
 * segment's stored geometry from the active itinerary, so it powers "the first/second third"
 * prompts directly. Returns a structured failure when no itinerary is open, the segment id matches
 * none, or the segment carries no line. ctx is the first positional parameter.
 *
 * A line that states no finite location is refused with `internal` and no point is answered
 * ({@link unmeasurableLine}), so both members of `data.lngLat` are always finite numbers. The
 * line is tested whole, whatever the fraction, and ahead of the walk: `pointAtFraction` answers
 * null for such a line as it does for a segment with no line, and the two are refused apart.
 */
export const segmentPointAtFraction: StudioToolDefinition<"studio.segment.pointAtFraction"> = {
  handler: (ctx, input) => {
    const segment = segmentsForSelection(ctx.ui.getState().activeItinerary, input.segmentId)[0];
    if (!segment) {
      return { code: "not-found", error: `segment not found: ${input.segmentId}`, ok: false };
    }

    if (cannotBeMeasured(segment.geojson)) {
      return unmeasurableLine("segment point at fraction", input.segmentId);
    }

    const point = pointAtFraction(segment.geojson, input.fraction);
    if (!point) {
      return {
        code: "not-found",
        error: `segment ${input.segmentId} has no line geometry`,
        ok: false,
      };
    }

    return {
      data: { lngLat: point },
      ok: true,
      summary: `Point at ${Math.round(convertProportion(input.fraction, "ratio", "percent"))}% along segment ${input.segmentId}.`,
    };
  },
};
