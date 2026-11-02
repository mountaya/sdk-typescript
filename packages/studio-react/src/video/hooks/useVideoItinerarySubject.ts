import {
  type ItinerarySubject,
  useItinerarySubjectById,
} from "../../itinerary/hooks/useItinerarySubject.js";

/**
 * useVideoItinerarySubject reads the exported itinerary's header identity (the activity glyph,
 * the name, and its measurements), or null when it has not loaded yet.
 *
 * It reads the DRAFT surface, unlike the export and directions dialogs: the wizard names the
 * itinerary the publisher is WORKING ON, and this is the key useVideoPublication and
 * useVideoOrganizationId already share, so the three dedupe onto one fetch while the preview's
 * own reads take the publication. The query stays disabled without an id, so a wizard opened
 * without one simply reads null. Mounted once per open alongside the route sync (the wizard
 * subtree is keyed by itinerary id).
 */
export const useVideoItinerarySubject = (itineraryId: string | null): ItinerarySubject | null =>
  useItinerarySubjectById(itineraryId ?? undefined);
