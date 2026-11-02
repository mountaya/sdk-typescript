import type { ItineraryWithDetails } from "@mountaya/client";

/** Revised is the part of an itinerary's entity that says which copy of it is the later one. */
interface Revised {
  readonly id: string;
  readonly revision: number;
}

/**
 * isOlderItinerary reports whether one copy of an itinerary is older than another: a lower
 * revision on the itinerary itself, or on a segment, a waypoint or a group both copies hold.
 *
 * A write that answers with the whole itinerary answers with it as it stood when the write was
 * applied. Two writes' answers can land out of order, and the earlier one's copy installed over
 * the later one's rolls the view back past a change the reader already saw. An entity only one
 * copy holds decides nothing: it was added or removed between the two, which a revision does not
 * order.
 *
 * @param record The copy that arrived, as a write echoed it or a read answered it.
 * @param view The copy it would replace.
 * @returns Whether `record` is behind `view` anywhere the two can be compared. False for two
 * copies at the same revisions.
 */
export const isOlderItinerary = (
  record: ItineraryWithDetails,
  view: ItineraryWithDetails,
): boolean => {
  const behind = (theirs: readonly Revised[], ours: readonly Revised[]): boolean => {
    const revisions = new Map(theirs.map((entity) => [entity.id, entity.revision]));

    return ours.some((entity) => (revisions.get(entity.id) ?? entity.revision) < entity.revision);
  };

  return (
    record.revision < view.revision ||
    behind(record.segments, view.segments) ||
    behind(record.waypoints, view.waypoints) ||
    behind(record.groups, view.groups)
  );
};
