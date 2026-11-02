import { useMemo } from "react";

import { useCollections, useZone } from "@mountaya/client-react";
import {
  type CollectionsTarget,
  type EntityCollection,
  projectEntityCollections,
} from "@mountaya/studio";

import { useStudioItinerary } from "../../itinerary/hooks/useStudioItinerary.js";
import { useEveryPage } from "./useEveryPage.js";

/**
 * EntityCollections is what {@link useEntityCollections} answers: the collections a reader can
 * file one itinerary or one zone into, and the organization that resource belongs to.
 *
 * Two reads stand behind it and settle apart. `data`, `isPending`, `isError` and `refetch` are the
 * membership listing's. `organizationId`, `organizationPending` and `organizationError` are the
 * read of the resource's own record. A surface gates its rows on the first and its create action
 * on the second, so one pair of flags for both would read a listing that has loaded under a
 * scope that has not as nothing to create here.
 */
export interface EntityCollections {
  /**
   * The collections the reader can see, each with whether it holds the resource. `undefined`
   * until the listing answers.
   */
  data: EntityCollection[] | undefined;
  /** Whether the membership listing failed. */
  isError: boolean;
  /** Whether the membership listing has not answered yet. */
  isPending: boolean;
  /**
   * Whether the read of the resource's record failed before it answered. Waiting changes
   * nothing then: a surface says so and offers no create.
   */
  organizationError: boolean;
  /**
   * The organization the resource belongs to, which is the scope a new collection is created
   * in: `null` for a personal resource, which no organization owns, and `undefined` until the
   * record answers. The two are different answers. A personal resource takes a create in the
   * personal scope, and a record that has not answered takes none.
   */
  organizationId: string | null | undefined;
  /** Whether the resource's record has not answered yet and its read has not failed. */
  organizationPending: boolean;
  /**
   * Runs the membership listing again, so a surface that showed its failure offers a way out.
   * It is a read and goes to the query cache: the tool bus is for mutations.
   */
  refetch: () => void;
}

/**
 * useEntityCollections loads the membership rows for the target entity, projecting them onto
 * the shared EntityCollection shape, and resolves the organization the target itself belongs
 * to. Two listings stand behind the rows, each read to its last page: every collection the
 * reader can see, and the collections holding the target (`itinerary_id` or `zone_id`), which
 * set each row's has-flag. Both wait for the target's id, so nothing is read for a picker that
 * names none. It is the shared loader the manage-collections modal and the in-form picker both
 * read, so the two stay in sync on the projection and on the scope.
 *
 * organizationId comes off the RESOURCE record (the itinerary's or the zone's own
 * `organization_id`), never from a caller-supplied value, because that field is what
 * the API filters and authorizes on: a collection only ever holds resources from
 * its own organization, so a create that guessed a different scope would produce a
 * collection the resource cannot be added to. It is `undefined` until the record resolves,
 * which is why every caller withholds its create action until it does, and `null` for a
 * personal resource, whose record is a resolved one that names no organization.
 *
 * The read rides the per-resource cache entry that the studio and the dialogs write, so
 * it is a hit whenever the resource has been opened this session, and the manage dialog
 * needs that same entry for its subject line anyway, so the two share one request rather
 * than each paying for it. It is NOT written by the sidenav listing, which caches the
 * grouped tree under its own scoped key: opening this from a sidenav row for a resource
 * untouched this session is a cold fetch.
 *
 * @param target The itinerary or the zone whose collections are read.
 * @returns The listing and the scope, as {@link EntityCollections} states them.
 */
export const useEntityCollections = (target: CollectionsTarget): EntityCollections => {
  const itineraryId = target.entity === "itinerary" ? target.entityId : undefined;
  const zoneId = target.entity === "zone" ? target.entityId : undefined;

  const named = target.entityId !== "";
  const listing = useCollections(undefined, { enabled: named });
  const holding = useCollections(
    target.entity === "zone" ? { zone_id: target.entityId } : { itinerary_id: target.entityId },
    { enabled: named },
  );
  useEveryPage(listing);
  useEveryPage(holding);

  const itineraryRecord = useStudioItinerary(itineraryId);
  const zoneRecord = useZone(zoneId);

  const record = target.entity === "zone" ? zoneRecord : itineraryRecord;

  const data = useMemo<EntityCollection[] | undefined>(
    () =>
      listing.data === undefined || holding.data === undefined
        ? undefined
        : projectEntityCollections(listing.data, holding.data),
    [holding.data, listing.data],
  );

  // The record is what resolves the scope, never the id it names: a personal resource's record
  // has answered and names no organization, which is `null` on the wire.
  const resolved = record.data !== undefined;
  const organizationId = resolved ? (record.data.organization_id ?? null) : undefined;

  return {
    data,
    isError: listing.isError || holding.isError,
    isPending: data === undefined && !(listing.isError || holding.isError),
    // Both read the record's absence: its read is the one thing still on its way while it has
    // not answered, and a failed read is the case where waiting is pointless.
    organizationError: !resolved && record.isError,
    organizationId,
    organizationPending: !resolved && !record.isError,
    refetch: () => {
      void listing.refetch();
      void holding.refetch();
    },
  };
};
