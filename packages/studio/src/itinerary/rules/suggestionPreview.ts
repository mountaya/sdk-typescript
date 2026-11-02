import { extractLines } from "@mountaya/elements/geo";
import { ITINERARY_ENDPOINT_ICONS } from "@mountaya/elements/layers";
import type {
  ItineraryPreviewRender,
  ItineraryPreviewWaypoint,
} from "@mountaya/elements/map-client";

import type { WaypointIcon } from "../../rules/types.js";
import type { SuggestionCandidate, SuggestRouteType } from "./suggest.js";

/**
 * SUGGESTION_PREVIEW_COLOR is the neutral hue the suggestion preview's endpoint
 * pins draw in. It is Mantine blue-6, the same blue the editing cursor + tooltip
 * use, so the start/finish flags read as a system draft (the provisional thing the
 * user is auditing). The pins are shared across all candidates (they mark the one
 * start/end the whole batch is generated between, not any single route), so they
 * stay one neutral color while the previewed route LINE takes that candidate's own
 * distinct color (so the line matches its row swatch and one route reads at a time).
 *
 * Turning a suggestion into the shapes a map should paint (the line, the two flags, the
 * colour) is a projection over data that names no React, so it lives here and not in
 * `@mountaya/studio-react`; the binding's job is to hand the result to a renderer. A Flutter
 * or Swift studio paints its own and needs exactly this derivation.
 */
export const SUGGESTION_PREVIEW_COLOR = "#228be6";

/**
 * SUGGESTION_START_ICON is the glyph the start pin of a suggestion preview paints: `flag-start`,
 * which reads as a planted start flag, beside {@link SUGGESTION_END_ICON}'s `flag-end`, a
 * finish/goal marker. The suggestion's endpoints read with the same start-vs-finish cue the
 * rest of the app uses for route ends, distinct from a generic waypoint pin.
 *
 * Both are read off {@link ITINERARY_ENDPOINT_ICONS}, the tile contract's own pair, so the pins
 * a suggestion previews and the flags the tiles stamp once it is created are one vocabulary.
 */
export const SUGGESTION_START_ICON = ITINERARY_ENDPOINT_ICONS[0] satisfies WaypointIcon;
/**
 * SUGGESTION_END_ICON is the glyph the end pin of a point-to-point suggestion preview paints:
 * the finish flag of {@link ITINERARY_ENDPOINT_ICONS}, as {@link SUGGESTION_START_ICON} is
 * its start.
 */
export const SUGGESTION_END_ICON = ITINERARY_ENDPOINT_ICONS[1] satisfies WaypointIcon;

/**
 * SuggestionPreviewInputs is the slice of the open suggest session the preview paint reads,
 * kept narrow (not the whole session) so the pure builder below is trivially testable and a
 * binding can feed it from narrow store selectors. The `candidates`/`selectedSeed` pair resolve
 * the one previewed route through {@link selectedCandidate}; `start`/`end`/`routeType` place the
 * endpoint pins.
 */
export interface SuggestionPreviewInputs {
  candidates: SuggestionCandidate[];
  end: [number, number] | null;
  routeType: SuggestRouteType;
  selectedSeed: number | null;
  start: [number, number] | null;
}

/**
 * suggestionPreviewRender builds the ItineraryPreviewRender the suggest preview
 * overlay paints from the session slice. It is pure (no map, no store) so the
 * policy it encodes is unit-testable apart from the DOM:
 *
 * - lines: ONLY the SELECTED candidate, painted solid in THAT
 *   candidate's own distinct color (the same hue its results-row swatch shows, so
 *   the map and the row agree). The other candidates are never drawn: a single
 *   previewed route is the product decision, so the list reads one-at-a-time. The
 *   candidate geometry is a plain LineString on the wire, and it is read through
 *   `extractLines` as every segment's is, so a line wrapped in a GeometryCollection
 *   and each line of a MultiLineString paint alike. No selection, or a
 *   `selectedSeed` not in the list (a regenerate dropped a fresh-but-unkept
 *   candidate), paints no line.
 * - waypoints: a start pin whenever `start` is set, and an end pin only for a
 *   point-to-point route with `end` set (a loop returns to its start, so it has
 *   no distinct end). Both pins paint in the neutral SUGGESTION_PREVIEW_COLOR with
 *   the start/finish endpoint glyphs: the endpoints are shared by every candidate
 *   (the one start/end the batch is generated between), so they do not take any
 *   single route's color.
 *
 * The map renderer paints exactly what it is handed; all the "what shows" policy
 * lives here.
 */
export const suggestionPreviewRender = (
  inputs: SuggestionPreviewInputs,
): ItineraryPreviewRender => {
  const { candidates, end, routeType, selectedSeed, start } = inputs;

  // Resolve the previewed candidate by its selected seed: the same route a
  // "start from this itinerary" hand-off would seed (selectedCandidate resolves it
  // identically off the session). A null seed, or a seed not in the list, resolves to
  // null and paints no line.
  const candidate =
    selectedSeed === null
      ? null
      : (candidates.find((entry) => entry.seed === selectedSeed) ?? null);

  // The previewed line takes the selected candidate's own color so it matches the
  // hue its results-row swatch shows; the endpoint pins below stay neutral.
  const lines = candidate
    ? extractLines(candidate.geometry).map((line) => ({
        color: candidate.color,
        coordinates: line.coordinates,
        dashed: false,
      }))
    : [];

  const waypoints: ItineraryPreviewWaypoint[] = [];
  if (start) {
    waypoints.push({ color: SUGGESTION_PREVIEW_COLOR, icon: SUGGESTION_START_ICON, lngLat: start });
  }

  // The end pin is point-to-point only: a loop has no distinct end, so even a
  // stale `end` left from a prior point-to-point pick is not drawn under a loop.
  if (routeType === "point_to_point" && end) {
    waypoints.push({ color: SUGGESTION_PREVIEW_COLOR, icon: SUGGESTION_END_ICON, lngLat: end });
  }

  return { lines, waypoints };
};
