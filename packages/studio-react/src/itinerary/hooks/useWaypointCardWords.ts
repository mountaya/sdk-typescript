import { useMemo } from "react";

import type { WaypointCardStrings } from "@mountaya/elements-react/elements";

import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";

/** The sections these words come from. */
const SECTIONS = ["waypointDetails"] as const;

/**
 * useWaypointCardWords words a waypoint's card in the studio's own words for a waypoint.
 *
 * The card is an element, and an element names a section and a fact in the elements' words. The
 * studio's editor names the same sections and the same fields in its own, and the two bundles
 * are written apart: the editor's rail says "Custom fields" where the card would head the same
 * list "Custom". So wherever the studio draws a card's facts beside or instead of the form that
 * fills them, it hands the card the editor's words, and an author and a reader meet one name for
 * each thing.
 *
 * Only the words that name a section or a fact are handed over. The sentences the card assembles
 * its summary from stay the element's own.
 *
 * @returns The override, for `<WaypointCard strings>` and for `useWaypointCard`. One object for
 *   as long as the studio's words stand.
 */
export const useWaypointCardWords = (): Pick<WaypointCardStrings, "waypointCard"> => {
  const { waypointDetails: copy } = useStudioScopedStrings(SECTIONS);

  return useMemo(
    () => ({
      waypointCard: {
        address: copy.addressLabel,
        amenities: copy.amenitiesSection,
        booking: copy.bookingUrlLabel,
        contact: copy.contactSection,
        cutoff: copy.cutoffAtLabel,
        email: copy.emailLabel,
        empty: copy.emptyTitle,
        emptyHint: copy.emptyDescription,
        media: copy.mediaSection,
        openingHours: copy.openingHoursLabel,
        phone: copy.phoneLabel,
        properties: copy.propertiesSection,
        stop: copy.stopLabel,
        timing: copy.timingSection,
        website: copy.websiteLabel,
      },
    }),
    [copy],
  );
};
