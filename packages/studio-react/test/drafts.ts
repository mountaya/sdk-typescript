import type { LineString, Position } from "geojson";

import { buildGeometryCollection } from "@mountaya/elements/geo";
import type {
  ItineraryDraft,
  LiveSegmentRouteAnalysis,
  LiveSegmentRouteElevation,
  SuggestionCandidate,
} from "@mountaya/studio";

/** RoutedDraftParams is what a suite states of the one routed segment a staged draft carries. */
interface RoutedDraftParams {
  readonly activityId: string | null;
  readonly analysis: LiveSegmentRouteAnalysis | null;
  readonly color: string;
  readonly distanceMeters: number | null;
  readonly durationSeconds: number | null;
  readonly elevation: LiveSegmentRouteElevation | null;
  readonly name: string;
  readonly routedGeometry: LineString;
  readonly vias: Position[];
}

/**
 * routedDraft builds a staged draft of one directions segment, the shape the studio stages for
 * a suggestion a reader starts from: the directions candidate carries the routed line and the
 * vias it was seeded with, the linestring candidate the same line, and both the same elevation
 * and analysis.
 *
 * @param params - The segment's route, its metrics and its looks.
 * @returns A draft of that one segment, with no waypoint.
 */
export const routedDraft = (params: RoutedDraftParams): ItineraryDraft => {
  const candidate = (geojson: ReturnType<typeof buildGeometryCollection>) => ({
    analysis: params.analysis,
    ascent: params.elevation?.ascent ?? null,
    descent: params.elevation?.descent ?? null,
    distance: params.distanceMeters,
    duration: params.durationSeconds,
    elevation: params.elevation,
    geojson,
  });

  return {
    activityId: params.activityId,
    segments: [
      {
        color: params.color,
        directions: {
          ...candidate(
            buildGeometryCollection([
              params.routedGeometry,
              { coordinates: params.vias, type: "MultiPoint" },
            ]),
          ),
          mode: "directions",
        },
        id: "0",
        linestring: {
          ...candidate(buildGeometryCollection([params.routedGeometry])),
          mode: "linestring",
        },
        mode: "directions",
        name: params.name,
        recommendationReason: null,
        snapLocked: true,
        speed: null,
      },
    ],
    waypoints: [],
  };
};

/**
 * suggestionCandidate builds one candidate of a suggest session along `coordinates`, with a flat
 * elevation and the empty analysis a route with no sampled profile carries.
 *
 * @param seed - The candidate's seed, which the session keys it by.
 * @param coordinates - The candidate's line.
 * @param distanceMeters - The candidate's length.
 * @returns The candidate, unkept, painted `#fa5252`.
 */
export const suggestionCandidate = (
  seed: number,
  coordinates: [number, number][],
  distanceMeters = 0,
): SuggestionCandidate => ({
  analysis: {
    slopeInfo: [],
    speedInfo: [],
    surfaceInfo: [],
    trailDifficultyInfo: [],
    wayTypeInfo: [],
  },
  ascentMeters: 0,
  color: "#fa5252",
  descentMeters: 0,
  distanceMeters,
  durationSeconds: 0,
  elevation: {
    altitudeMax: 0,
    altitudeMin: 0,
    ascent: 0,
    descent: 0,
    gradientMax: 0,
    gradientMin: 0,
  },
  geometry: { coordinates, type: "LineString" },
  kept: false,
  seed,
  summary: "",
});
