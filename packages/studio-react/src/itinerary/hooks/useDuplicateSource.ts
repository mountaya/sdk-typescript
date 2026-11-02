import { useMemo } from "react";

import type { ItineraryWithDetails } from "@mountaya/elements/data";
import { mapRestError } from "@mountaya/studio/strings";

import { useUiStore } from "../../headless/hooks/useUiStore.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { useItinerarySubject } from "./useItinerarySubject.js";
import { useStudioItinerary } from "./useStudioItinerary.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["duplicate", "formError"] as const;

/** DuplicateSource is the itinerary a copy is made of, as the duplicate form reads it. */
interface DuplicateSource {
  /** The source's segments, in chain order; empty while it is read. */
  readonly chain: ItineraryWithDetails["segments"];
  /** The source, or null while it is read or where its read failed. */
  readonly itinerary: ItineraryWithDetails | null;
  /** The sentence a failed read is said in, or null while no read failed. */
  readonly readFailure: string | null;
  /** The source's identity line, or null while it is read. */
  readonly subject: ReturnType<typeof useItinerarySubject>;
  /** The source's waypoints; empty while it is read. */
  readonly waypoints: ItineraryWithDetails["waypoints"];
}

/**
 * useDuplicateSource reads the itinerary a copy is made of.
 *
 * The source is the itinerary the form was OPENED for, which is not always the one the studio
 * has open: every row in the itinerary list offers Duplicate. When the two are the same the
 * store wins, since it holds the live chain the confirm's contiguity check reads; otherwise the
 * saved record is fetched, which is what the server copies anyway.
 *
 * @param itineraryId The itinerary the form was opened for.
 */
export const useDuplicateSource = (itineraryId: string): DuplicateSource => {
  const words = useStudioScopedStrings(SECTIONS);
  const activeItinerary = useUiStore((state) => state.activeItinerary);
  const isActive = activeItinerary?.id === itineraryId;
  const { data: fetched, error: readError } = useStudioItinerary(
    isActive ? undefined : itineraryId,
  );
  const itinerary = isActive ? activeItinerary : (fetched ?? null);

  // A read that failed is no read still on its way: the dialog says the source could not be
  // read, in the form-error family's words, where it would otherwise say it is loading for as
  // long as it stays open. Cancel is the way out.
  const readFailure =
    isActive || fetched !== undefined || readError == null
      ? null
      : (mapRestError(readError, { copy: words.formError, resource: "itinerary" }).formError ??
        words.formError.generic);

  const chain = useMemo(() => itinerary?.segments ?? [], [itinerary]);
  const waypoints = useMemo(() => itinerary?.waypoints ?? [], [itinerary]);

  // The source's identity line carries the same parts the itinerary list row does (the
  // activity glyph, the name, and the distance and ascent), so the itinerary is recognisable
  // here as the object the reader picked it from. The record is in hand, so the subject is
  // derived from it rather than read again.
  const subject = useItinerarySubject(
    itinerary,
    !isActive && fetched === undefined && readFailure === null,
  );

  return { chain, itinerary, readFailure, subject, waypoints };
};
