import { useMemo } from "react";

import type { ItinerarySegment, ItineraryWaypoint } from "@mountaya/elements/data";
import { extractPoint } from "@mountaya/elements/geo";
import {
  committedPaceOf,
  profileCharacteristics,
  projectMarkers,
} from "@mountaya/elements/profile";

import type { WaypointMark } from "../components/WaypointMarkers.js";
import { type PaceSegmentOverlay, profileModelOf } from "../rules/profileModel.js";

/** ProfileSeriesInput is what {@link useProfileSeries} derives a profile's series from. */
interface ProfileSeriesInput {
  readonly paceSegments: ReadonlyMap<string, PaceSegmentOverlay> | null;
  readonly segmentColor: string | undefined;
  readonly segments: ItinerarySegment[];
  readonly waypoints: ItineraryWaypoint[];
}

/**
 * useProfileSeries derives everything the profile draws from its segments and its waypoints,
 * each part memoized on what it reads.
 */
export const useProfileSeries = ({
  paceSegments,
  segmentColor,
  segments,
  waypoints,
}: ProfileSeriesInput) => {
  // The segments everything below is derived from, with the reader's own pace
  // overlaid when they have one.
  //
  // It sits ABOVE the model and the characteristics rather than beside them, which
  // is what makes the header duration, the per-segment figures and the hover
  // strip's resolved-speed cell follow from one server answer. Overlaying only the
  // duration and the speed band is deliberate: a pace does not move the geometry,
  // the surface under it, its way types or its trail grade, so re-timing must not
  // look like it did.
  const timedSegments = useMemo(() => {
    if (!paceSegments) {
      return segments;
    }

    return segments.map((segment) => {
      const retimed = paceSegments.get(segment.id);

      return retimed === undefined
        ? segment
        : { ...segment, duration: retimed.duration, speed_info: retimed.speed_info };
    });
  }, [paceSegments, segments]);

  const committedPaceKmh = useMemo(() => committedPaceOf(segments), [segments]);

  const model = useMemo(
    () => profileModelOf(timedSegments, segmentColor),
    [segmentColor, timedSegments],
  );

  // The summary strip's own memo, DELIBERATELY not folded into the model above.
  //
  // It is the one part of the model that reads the waypoints: they carry the time planned AT
  // a stop, which the summary sums beside the moving time. Folding it in would put `waypoints`
  // in the model's dependency list, and the model is the expensive half: every geometry
  // flattened, every span cut, every info band built. A waypoint being renamed or dragged
  // would redo all of it to re-add a few numbers.
  const characteristics = useMemo(
    () => profileCharacteristics(timedSegments, waypoints),
    [timedSegments, waypoints],
  );

  // Waypoints placed on the element's own distance axis, projected in one pass over the
  // geometry rather than once per waypoint. A route that doubles back past a waypoint marks
  // it once per close pass, which is why one waypoint can yield several marks.
  const waypointMarks = useMemo<WaypointMark[]>(() => {
    const toProject = waypoints.flatMap((waypoint) => {
      // A GeoJSON position is an unbounded number[], so destructure the first two and guard:
      // a waypoint with no location yet is left off rather than projected from a hole.
      const [lng, lat] = extractPoint(waypoint.geojson)?.coordinates ?? [];

      return lng === undefined || lat === undefined
        ? []
        : [{ id: waypoint.id, lngLat: [lng, lat] satisfies [number, number] }];
    });

    return projectMarkers(model.geojson, toProject).map((projection) => ({
      distance: projection.distance,
      waypointId: projection.id,
    }));
  }, [model.geojson, waypoints]);

  return { characteristics, committedPaceKmh, model, waypointMarks };
};
