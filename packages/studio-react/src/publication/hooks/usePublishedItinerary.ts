import type { ItineraryWithDetails } from "@mountaya/elements/data";
import { type PublicationState, publicationStateOf } from "@mountaya/studio/strings";

import { useStudioItinerary } from "../../itinerary/hooks/useStudioItinerary.js";

/**
 * PublishedItinerary is what a surface acting on the publication needs to know: the
 * published copy itself, whether either read is still in flight, whether the published
 * one was refused, and which publication state the surface is in, which decides
 * whether it warns, blocks, or says nothing.
 */
export interface PublishedItinerary {
  /** The published read was attempted and refused. */
  failed: boolean;
  /** The PUBLISHED copy: the version every one of these surfaces acts on. */
  itinerary: ItineraryWithDetails | null;
  /** Either read is still in flight, so the surface cannot yet decide. */
  loading: boolean;
  /**
   * The DRAFT's owning organization: null for a personal itinerary, which belongs to none, and
   * undefined until the draft read has answered. The two are different facts, and a surface
   * that gates on the owner holds for the second and answers the first.
   *
   * Read off the draft rather than the publication, and costing no extra request: the draft is
   * already read above to compute the publication state, and it is the copy that exists in
   * every state. An itinerary with no publication has no published copy to read an owner off.
   *
   * It is here because every surface that consumes this hook gates on the same fact, whether
   * an organization owns the itinerary, and each of them reaching for the draft again would be
   * one more chance to reach for the wrong copy.
   */
  organizationId: string | null | undefined;
  publication: PublicationState;
}

/**
 * usePublishedItinerary reads the copy of an itinerary that the public is served, plus
 * the state that says how far the editor has moved past it.
 *
 * Every surface that hands an itinerary to somebody else (the share link, the exported
 * file, the printed directions, the embed snippet, the recorded video) acts on the
 * publication and must warn about the same thing in the same way. Left to themselves,
 * each would repeat the same steps, which is one chance per surface to get it
 * wrong by reading the DRAFT and saying nothing about it.
 *
 * TWO reads, and which is which is the whole point:
 *
 * - The publication state can only be computed from the DRAFT. A published snapshot
 *   reports itself as published with no unpublished changes, by construction, so asking
 *   it whether the editor has moved ahead always answers "no".
 * - The CONTENT comes from the publication, because that is the thing being handed over.
 *
 * The published read is GATED on the state rather than fired alongside the draft. An
 * itinerary with no publication answers that read with a 404, so an ungated version
 * would make every never-published surface flash an error on its way to the blocked
 * state it was always going to show.
 *
 * Both reads ride the provider's credential, so a surface rendered inside an embed or a
 * share subtree reads the publication that credential is entitled to rather than the
 * signed-in viewer's.
 *
 * @param itineraryId The itinerary whose publication is read. While it is undefined neither
 * read is made, and the state stays `loading`.
 * @returns The published copy and the publication state, as {@link PublishedItinerary} states
 * them.
 */
export const usePublishedItinerary = (itineraryId: string | undefined): PublishedItinerary => {
  const draft = useStudioItinerary(itineraryId);
  const publication = publicationStateOf(draft.data, draft.isError);

  // The two states that HAVE a publication to read. "unpublished" has none, "loading"
  // does not know yet, and "error" could not find out.
  const live = publication === "dirty" || publication === "published";
  const published = useStudioItinerary(live ? itineraryId : undefined, "published");

  return {
    failed: published.isError,
    itinerary: published.data ?? null,
    loading: publication === "loading" || (live && published.isLoading),
    organizationId: draft.data?.organization_id,
    publication,
  };
};
