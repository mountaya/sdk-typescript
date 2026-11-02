import * as z from "zod";

import type { StudioToolContext } from "../../viewer/rules/context.js";
import { cameraPlanSchema } from "../contracts/cameraSchemas.js";

/**
 * videoSnapshotItinerarySchema is the compact itinerary summary the director run starts with:
 * the id of the itinerary the wizard exports, and its name and its segment and waypoint counts
 * where the studio holds a record that states them.
 *
 * The director composes a camera flight over the route, so it needs to know the route exists
 * and its rough shape (how many segments and waypoints), not the full per-segment geometry the
 * studio agent reads. The id is always there, since an open wizard always holds one. The three
 * other members come together or not at all: a run started for an itinerary the studio holds no
 * record of is told the id alone, and never a name or a count read off another itinerary, which
 * would describe a route the director is not flying.
 */
const videoSnapshotItinerarySchema = z.object({
  id: z.string(),
  name: z.string().optional(),
  segmentCount: z.number().optional(),
  waypointCount: z.number().optional(),
});

/** The itinerary summary of a {@link VideoSnapshot}. */
type VideoSnapshotItinerary = z.infer<typeof videoSnapshotItinerarySchema>;

/**
 * detailSummarySchema is what the summary reads off an itinerary's detail: its name, and the two
 * lists it counts. A cache holds what its writer put there, so the read is parsed and an entry
 * that states less describes nothing.
 */
const detailSummarySchema = z.object({
  name: z.string(),
  segments: z.array(z.unknown()),
  waypoints: z.array(z.unknown()),
});

/**
 * summarizeItinerary answers the summary of the itinerary a wizard exports, from the records the
 * studio already holds, and never fetches.
 *
 * The first record that states a name and both lists is the one read, most exact first:
 *
 * 1. the published detail in the studio's cache, which is the route a flight records and the
 *    record the wizard loads for its own map;
 * 2. the itinerary open in the editor, when it is the wizard's;
 * 3. the draft detail in the cache.
 *
 * A listing is no source: it is read a page at a time under the filters of whoever read it, so
 * no one entry of the cache holds every itinerary a wizard may be opened on.
 *
 * With none of them, the answer is the id alone.
 */
const summarizeItinerary = (
  ctx: StudioToolContext,
  itineraryId: string,
): VideoSnapshotItinerary => {
  const cache = ctx.api?.cache;
  const active = ctx.ui.getState().activeItinerary;
  const details = [
    cache?.get({ id: itineraryId, kind: "itinerary", surface: "published" }),
    active?.id === itineraryId ? active : undefined,
    cache?.get({ id: itineraryId, kind: "itinerary" }),
  ];
  for (const candidate of details) {
    const detail = detailSummarySchema.safeParse(candidate);
    if (detail.success) {
      return {
        id: itineraryId,
        name: detail.data.name,
        segmentCount: detail.data.segments.length,
        waypointCount: detail.data.waypoints.length,
      };
    }
  }

  return { id: itineraryId };
};

/**
 * videoSnapshotSchema is the point-in-time context the in-wizard director run
 * starts with: the authoritative Camera Plan it is about to edit (mode, output,
 * the keyframe list, the target duration) plus the compact itinerary summary the
 * flight runs along, and the wizard's optional single-segment focus. It mirrors
 * the studio snapshot's role (a read-only system message the server seeds the
 * transcript with) but scoped to what a camera director needs, so the model
 * starts knowing the current shots and the route rather than reading them again.
 * Zod-first: the type is derived with z.infer and buildVideoSnapshot validates
 * its output with .parse before it crosses the run-context boundary.
 */
export const videoSnapshotSchema = z.object({
  itinerary: videoSnapshotItinerarySchema,
  plan: cameraPlanSchema,
  segmentId: z.string().nullable(),
});

/**
 * VideoSnapshot is the director run's point-in-time context, derived from
 * videoSnapshotSchema.
 */
export type VideoSnapshot = z.infer<typeof videoSnapshotSchema>;

/**
 * buildVideoSnapshot assembles the director run's context from the open video wizard: the
 * current Camera Plan, the compact summary of the itinerary the wizard exports, and the
 * wizard's single-segment focus when one is set.
 *
 * It is synchronous: the plan and the focus read off the UI store and the summary off records
 * the studio already holds ({@link summarizeItinerary}), with no fetch, because the director's
 * context is the plan and the route it edits, not the overlay catalog the studio agent needs.
 * The result is validated with `videoSnapshotSchema.parse`, so a malformed snapshot fails here
 * and not on the server.
 *
 * The summary names the wizard's own itinerary and never another. A wizard is opened from a
 * list row, for an itinerary that need not be the one the editor holds, and its slot keeps the
 * id, the route and the segment, not the name or the counts. So the name and the counts are read
 * by that id, off the studio's cache and off the editor when it holds the same itinerary, and a
 * run for an id nothing describes is told the id alone.
 *
 * @param ctx The tool context whose UI store holds the wizard.
 * @returns The snapshot, or null when the wizard is not open: there is no plan to seed a run
 * with, and the caller starts the run with no context.
 */
export const buildVideoSnapshot = (ctx: StudioToolContext): VideoSnapshot | null => {
  const video = ctx.ui.getState().videoExport;
  if (!video) {
    return null;
  }

  return videoSnapshotSchema.parse({
    itinerary: summarizeItinerary(ctx, video.itineraryId),
    plan: video.plan,
    segmentId: video.segmentId,
  });
};
