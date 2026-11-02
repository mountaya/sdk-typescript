/**
 * Projecting a freshly routed line onto the segment an elevation panel reads.
 *
 * A directions or freehand edit emits a `SegmentRoute` as the vias move; the panel beside the map
 * reads an `ItinerarySegment`. This is the one place the two meet. It is the studio's rule rather
 * than a binding's because a second binding driving the same edit session has to make exactly this
 * projection, and deriving it again is how two studios come to disagree about what a live preview
 * shows.
 */

import type { ItinerarySegment, SegmentEditMode } from "@mountaya/elements/data";
import type { SegmentRoute } from "@mountaya/elements/seams";

import { buildLiveSegment } from "../../itinerary/rules/liveSegment.js";
import { synthesizeDraftSegment } from "../stores/segmentEdit.js";

/**
 * buildLiveSegmentForDraft projects a route an edit resolved onto the segment the elevation panel
 * and the segment's row read while the edit is open.
 *
 * The base is the saved segment where there is one, and its identity (id, name, colour, mode)
 * stands. A segment drawn from scratch has no saved segment for the edit's id yet, so a stub seeded
 * with the draft's name, colour, mode and itinerary stands in under that id, and the site that
 * swaps the live segment in finds an entry to replace. The route's geometry, metrics and analysis
 * bands are laid over the base, as {@link buildLiveSegment} does.
 *
 * @param base The saved segment the edit reshapes, or undefined for a segment drawn from scratch.
 * @param segmentId The id the edit stands for, which the stub takes.
 * @param itineraryId The itinerary the segment belongs to, which the stub takes.
 * @param mode The engine the edit authors in, which the stub takes.
 * @param route The route the edit's engine resolved.
 * @param draftName The name a segment drawn from scratch carries, or null.
 * @param draftColor The colour a segment drawn from scratch is drawn in, or null.
 * @returns The segment to read while the edit is open. A preview, never a source to persist.
 */
export const buildLiveSegmentForDraft = (
  base: ItinerarySegment | undefined,
  segmentId: string,
  itineraryId: string,
  mode: SegmentEditMode,
  route: SegmentRoute,
  draftName: string | null,
  draftColor: string | null,
): ItinerarySegment =>
  buildLiveSegment(
    base ??
      synthesizeDraftSegment({
        draftColor,
        draftName,
        itineraryId,
        mode,
        segmentId,
      }),
    route,
  );
