import type {
  ItinerarySegment,
  ItineraryWaypoint,
  ItineraryWithDetails,
} from "@mountaya/elements/data";

/**
 * ItineraryViewSource is the minimal render-model the studio's segment list,
 * waypoint list, and elevation panel read from: an itinerary's identity, its
 * activity scope, and its two entity lists. It is a structural SUBSET of the
 * persisted ItineraryWithDetails (the same `segments` / `waypoints` element
 * shapes), so a persisted itinerary satisfies it directly, while an in-flight
 * import preview can synthesize one without faking the wire envelope's other
 * fields (timestamps, sharing, the owning collection). The id and activity are
 * nullable because a preview has neither until it is confirmed: the editor reads
 * them defensively, never assuming a server id is present.
 */
export interface ItineraryViewSource {
  activity_id: string | null;
  id: string | null;
  segments: ItinerarySegment[];
  waypoints: ItineraryWaypoint[];
}

/**
 * ItineraryViewMode names where the view's source came from: `persisted` is an
 * itinerary loaded from the server (it carries real ids, the editor's writes go
 * to the tool bus), `preview` is an unconfirmed import projection (its ids are
 * client-only, the editor's writes mutate the import draft in place). The editor
 * components branch on this to decide which write surface a row's controls drive.
 */
export type ItineraryViewMode = "persisted" | "preview";

/**
 * ItineraryView is a render-model the studio editor consumes regardless of
 * provenance: the entity lists to draw plus the mode that says how edits to them
 * are persisted. Pairing the two lets the segment list, waypoint list, and
 * elevation panel render a persisted itinerary and an import preview through one
 * shape, without each component reaching for the full ItineraryWithDetails or
 * the import draft.
 */
export interface ItineraryView {
  mode: ItineraryViewMode;
  source: ItineraryViewSource;
}

/**
 * persistedItineraryView wraps a loaded ItineraryWithDetails as a `persisted`
 * view. The wire envelope already satisfies ItineraryViewSource structurally, so
 * this is the canonical adapter that narrows it to the render-model the editor
 * reads, keeping every component off the full detail type and on the subset.
 */
export const persistedItineraryView = (itinerary: ItineraryWithDetails): ItineraryView => ({
  mode: "persisted",
  source: {
    activity_id: itinerary.activity_id,
    id: itinerary.id,
    segments: itinerary.segments,
    waypoints: itinerary.waypoints,
  },
});
