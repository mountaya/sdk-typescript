import type { FriendlyNameCopy } from "@mountaya/studio";

import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["itineraryForm"] as const;

/**
 * FriendlyNameBanks is what `generateFriendlyName` draws a name from: the adjective and noun
 * banks of the active language, and the function that writes one name out of a word of each in
 * that language's own order. It is the studio's `FriendlyNameCopy`, under this hook's name.
 */
export type FriendlyNameBanks = FriendlyNameCopy;

/**
 * useFriendlyNameBanks reads the copy a generated itinerary name is drawn from, so the itinerary
 * form and the start-from-suggestion row name an itinerary in the reader's language, with the
 * words in that language's order.
 *
 * It answers the `itineraryForm` section of the active copy bundle as it stands, which is one
 * `FriendlyNameCopy` and keeps its identity until the language or an override changes.
 *
 * @returns The copy to hand `generateFriendlyName`.
 */
export const useFriendlyNameBanks = (): FriendlyNameBanks =>
  useStudioScopedStrings(SECTIONS).itineraryForm;
