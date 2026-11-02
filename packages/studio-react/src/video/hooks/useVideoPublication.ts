import { type PublicationState, publicationStateOf } from "@mountaya/studio/strings";

import { useStudioItinerary } from "../../itinerary/hooks/useStudioItinerary.js";

/**
 * useVideoPublication reports whether the exported itinerary has a publication to
 * record, and whether the editor has moved past it.
 *
 * A video is a published artifact, so the wizard previews and records the PUBLISHED snapshot, which
 * leaves two states the shell must show rather than silently produce an empty file: never published
 * (the stage swaps for the publish panel and Record stands down) and a draft ahead of the
 * publication (the preview stage carries the caveat). Only the DRAFT detail can report either, so
 * this reads the draft deliberately, on the same key the name + organization hooks already share: a
 * free cache hit, and the one read that still answers "what is the editor holding?" while
 * everything else in the wizard reads the publication. Reads null-safely: without an id the query
 * stays disabled and the state holds at "loading".
 *
 * A REFUSED fetch is reported as "error" rather than left at "loading". The wizard
 * has nothing else to wait on (this read and the route read share one key, so a
 * failure here means the stage will never resolve), and a spinner that cannot finish
 * is the one outcome the shell must not produce.
 */
export const useVideoPublication = (itineraryId: string | null): PublicationState => {
  // Without an itinerary there is nothing to fetch, so the query stays disabled and the
  // state reads "loading".
  const { data, isError } = useStudioItinerary(itineraryId ?? undefined);

  return publicationStateOf(data, isError);
};
