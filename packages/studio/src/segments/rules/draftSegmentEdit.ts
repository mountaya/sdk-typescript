import type { SegmentEditMode } from "@mountaya/elements/data";
import { DIRECTIONS_VIA_MAX, extractVias, segmentLineCoordinates } from "@mountaya/elements/geo";
import { DEFAULT_SEGMENT_COLOR } from "@mountaya/elements/style";

import type { StudioToolInputs } from "../../bus/contracts/studioTools.js";
import type { ToolResult } from "../../bus/rules/types.js";
import type { ItineraryDraftSegment } from "../../itinerary/rules/import.js";
import { hexColorSchema } from "./colors.js";
import { clampSeedPoint, type SegmentEditSeed, seedFromCoordinates } from "./engine.js";
import { simplifyToVias } from "./viaSimplify.js";

/**
 * DraftSegmentEditAnchor is what a draft row knows about its segment's place in the draft chain,
 * which is everything a begin-edit reads from the rest of the chain.
 */
export interface DraftSegmentEditAnchor {
  /** Whether the segment is the chain's first entry, which has nothing before it to anchor to. */
  isFirst: boolean;
  /**
   * The previous entry's chosen-geometry end as `[lng, lat]`, or null when it has none. Every
   * entry after the first pins its start here, so the draft stays continuous for the confirm snap.
   */
  previousEnd: [number, number] | null;
}

/**
 * draftSeed derives the begin-edit coordinates from a draft segment's candidate in its current
 * mode, or null when that candidate carries no usable geometry.
 *
 * A snapped segment seeds from its directions candidate's vias, the MultiPoint leaf, since the
 * canonical directions geometry is the routed LineString plus that MultiPoint; with no MultiPoint
 * it falls back to the routed line, reduced by {@link simplifyToVias} to the vias the router
 * takes, since every coordinate of a seed is a point the route is made to pass through. A snapped
 * segment with no directions candidate has nothing to seed a directions edit from. An exact
 * segment seeds from its linestring candidate's coordinates. A candidate drawn as several lines
 * is read whole, its lines end to end.
 */
const draftSeed = (segment: ItineraryDraftSegment): SegmentEditSeed | null => {
  if (segment.mode === "directions") {
    if (!segment.directions) {
      return null;
    }

    const vias = extractVias(segment.directions.geojson);
    const rawSeed =
      vias.length > 0
        ? vias
        : simplifyToVias(segmentLineCoordinates(segment.directions.geojson), DIRECTIONS_VIA_MAX);

    return rawSeed.length > 0 ? seedFromCoordinates(rawSeed) : null;
  }

  const line = segmentLineCoordinates(segment.linestring.geojson);

  return line.length > 0 ? seedFromCoordinates(line) : null;
};

/**
 * beginDraftSegmentEdit arms the geometry editor for one segment of an import or suggest draft,
 * through the bus's `studio.itinerary.segment.editBegin` tool.
 *
 * A draft chain lives in the draft slice rather than in the open itinerary, so the begin payload
 * is assembled from what the row knows: the chosen candidate's geometry seeds the edit, the
 * previous entry's chosen end pins this one's start, and the draft activity's slug routes a
 * snapped edit. A draft's colour is any string, and the begin takes a hex colour alone: a segment
 * whose colour is no hex colour, the empty one a source with no colour leaves included, draws in
 * {@link DEFAULT_SEGMENT_COLOR}.
 *
 * `dispatch` is the one bus call this makes, with the tool's own input. A bus bound to its
 * context fits (`(name, input) => bus.dispatch(ctx, name, input)`), and so does a binding's own
 * dispatch that is checked against every tool.
 *
 * Resolves to null, dispatching nothing, when the chosen candidate carries no usable geometry or
 * a snapped segment carries no directions candidate at all: there is nothing to open, and a
 * caller that reports a refusal has nothing to report. Otherwise it resolves to the tool's
 * result, which is a refusal for a snapped edit with no `activitySlug` to route for.
 *
 * A persisted segment reopens through a binding's own begin-edit, which assembles the same payload
 * from the open itinerary's stored chain and seeds it with {@link seedFromPersistedSegment}. The
 * two differ in where the chain is read from, which is why they are separate rather than one
 * function with a mode flag.
 *
 * @example
 * ```ts
 * declare const draft: ItineraryDraft;
 *
 * const segment = draft.segments[1];
 * if (segment) {
 *   await beginDraftSegmentEdit(
 *     (name, input) => bus.dispatch(ctx, name, input),
 *     segment,
 *     { isFirst: false, previousEnd: [6.87, 45.92] },
 *     "hiking",
 *   );
 * }
 * ```
 */
export const beginDraftSegmentEdit = (
  dispatch: (
    name: "studio.itinerary.segment.editBegin",
    input: StudioToolInputs["studio.itinerary.segment.editBegin"],
  ) => Promise<ToolResult>,
  segment: ItineraryDraftSegment,
  anchor: DraftSegmentEditAnchor,
  activitySlug: string | null,
): Promise<ToolResult | null> => {
  const mode: SegmentEditMode = segment.mode;
  const seed = draftSeed(segment);
  if (!seed) {
    return Promise.resolve(null);
  }

  // The first draft segment has no previous end to anchor to, so its start is left unpinned and
  // freely editable. The previous end is read straight off stored geometry (it does not flow
  // through seedFromCoordinates), so it is clamped to the precision the seed vias carry: the
  // freehand head-lock guard compares the pin against the first via exactly, and an unclamped
  // pin past nine decimals would never equal the clamped head.
  const previousPin = anchor.previousEnd ? clampSeedPoint(anchor.previousEnd) : null;
  const pinnedStart = anchor.isFirst ? undefined : (previousPin ?? seed.pinnedStart);

  return dispatch("studio.itinerary.segment.editBegin", {
    activitySlug: activitySlug ?? undefined,
    color: hexColorSchema.safeParse(segment.color).success ? segment.color : DEFAULT_SEGMENT_COLOR,
    mode,
    pinnedStart,
    seedVias: seed.seedVias,
    segmentId: segment.id,
  });
};
