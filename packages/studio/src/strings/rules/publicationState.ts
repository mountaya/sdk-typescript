import type { Zone } from "@mountaya/client";
import type { ItineraryWithDetails } from "@mountaya/elements/data";

import type { StudioStrings } from "./en.js";

/**
 * PublicationState is the one question every publication surface asks: what does the
 * PUBLIC see right now? Never published, published and current, or published and
 * behind the editor. "loading" is a state of its own so neither wizard flashes the
 * never-published panel in the frame between opening and the detail landing, and
 * "error" is its own so a detail that will NEVER land is not shown as one that has
 * not landed YET: a spinner that cannot resolve is the worst of the four.
 */
export type PublicationState = "dirty" | "error" | "loading" | "published" | "unpublished";

/**
 * publicationStateOf folds the two publication fields an itinerary's detail or a zone
 * already carries into the single state every publication surface branches on. A zone
 * is published as an itinerary is, so the two read alike.
 *
 * It must be given the DRAFT. A publication snapshot reports itself as published and
 * never as behind, so the draft is the only surface that can answer "has the editor
 * moved past what is live?", which is also why the wizards keep reading the draft for
 * this while their preview reads the publication.
 *
 * `failed` separates the two reasons the record can be missing. A caller reading it
 * off a query passes that query's own error flag, so a refused or unreachable fetch
 * resolves to "error" instead of parking on "loading" for as long as the surface
 * stays open. It defaults to false for the callers that hold the record already (the
 * store's active itinerary or zone), where absence can only ever mean "not yet".
 *
 * @param resource The DRAFT itinerary detail or zone, or undefined while it has not landed.
 * @param failed Whether the read of the record was refused.
 * @default failed false
 * @returns The state every publication surface branches on.
 */
export const publicationStateOf = (
  resource: ItineraryWithDetails | Zone | undefined,
  failed = false,
): PublicationState => {
  if (!resource) {
    return failed ? "error" : "loading";
  }

  if (resource.status !== "published") {
    return "unpublished";
  }

  return resource.has_unpublished_changes ? "dirty" : "published";
};

/**
 * PublicationCopy is the slice of the copy bundle that names a publication state.
 */
export type PublicationCopy = StudioStrings["publish"];

/**
 * publicationLabel names a state in one word, read off the `publish` section of the copy.
 *
 * One word on purpose: it is read at a glance beside a coloured mark, and the sentence that
 * explains the state belongs in the hint next to it. A longer label truncates, in French first,
 * and the state is unreadable exactly when it matters.
 *
 * Every state has its own word. A detail that has not landed reads as loading and never as a
 * draft, so a badge painted before the detail arrives does not tell the owner of a published
 * itinerary that the public sees nothing.
 *
 * It lives here and not in a surface that paints it, so the editor's status line and the
 * unpublished panel's badge call one state one thing. The copy is read by property, so a word
 * that moves is a compile error here and not a blank badge.
 *
 * @param copy The `publish` section of the language the label reads in.
 * @param state The publication state to name.
 * @returns The state's word.
 */
export const publicationLabel = (copy: PublicationCopy, state: PublicationState): string =>
  ({
    dirty: copy.dirty,
    error: copy.unavailable,
    loading: copy.loading,
    published: copy.published,
    unpublished: copy.draft,
  })[state];

/**
 * publicationColor is the one place a publication state becomes a colour. Every
 * surface that paints the state reads it here rather than deciding it again, so a badge in
 * the editor and a notice on a wizard preview cannot drift into saying the same thing
 * in two hues. Grey for never published (inert, nothing is live), orange for behind
 * (the state that needs an act), teal for current (settled). "loading" borrows grey
 * because it renders nothing until the detail lands; "error" is red, the one state
 * that is a fault rather than a stage of the publication.
 */
export const publicationColor: Record<PublicationState, string> = {
  dirty: "orange",
  error: "red",
  loading: "gray",
  published: "teal",
  unpublished: "gray",
};
