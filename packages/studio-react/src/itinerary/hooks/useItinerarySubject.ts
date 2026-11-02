import type { ActivitySlug, ItinerarySegment, ItineraryWithDetails } from "@mountaya/client";
import {
  formatDistance,
  formatElevation,
  type UnitFormatOptions,
} from "@mountaya/elements/profile";
import { activityForId } from "@mountaya/studio";

import { useStudioUnits } from "../../headless/hooks/useStudioUnits.js";
import { useStudioActivities } from "../../headless/providers/studio.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { useStudioItinerary } from "./useStudioItinerary.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["subject"] as const;

/**
 * ItinerarySubject is the identity a dialog header states about the itinerary it acts
 * on: the activity glyph's slug (null while the catalog is unresolved or refused), the
 * name, and the two measurements already formatted in the viewer's units, the empty
 * string for an absent metric, which is the contract DialogSubject and RowMetadata read.
 */
export interface ItinerarySubject {
  ascent: string;
  distance: string;
  name: string;
  slug: ActivitySlug | null;
}

/**
 * useItinerarySubject derives a header subject from an itinerary record the caller
 * ALREADY HOLDS.
 *
 * It takes the record rather than an id on purpose: every surface that shows a subject
 * reads its itinerary for its own reasons, and WHICH copy it read is a decision only
 * that surface can make. The export and directions dialogs act on the PUBLICATION and
 * must name it; the embed and video wizards configure the DRAFT and must name that. A
 * hook that fetched by id would silently pick one and make half the headers name a copy
 * their body will not hand over.
 *
 * The measurements are the record's own stored totals, never the editor's in-flight
 * ones. A subject line is a receipt: it has to agree with what the dialog hands over,
 * and these dialogs open for ANY itinerary, not only the one being edited. The editor's
 * own chrome keeps live totals, because that chrome describes the buffer.
 *
 * Returns null when there is nothing to say (no record and nothing in flight), so a
 * caller passes `description={subject ? <DialogSubject {...subject} /> : fallback}` and
 * the header states a sentence rather than a subject it cannot confirm. While the read
 * is in flight it returns the loading sentence with no glyph and no measurements, so
 * the header holds its slot instead of jumping a row when the record lands.
 */
export const useItinerarySubject = (
  itinerary: ItineraryWithDetails | null | undefined,
  loading = false,
): ItinerarySubject | null => {
  const words = useStudioScopedStrings(SECTIONS);
  // The catalog is a static, config-independent query the studio already warms, so this
  // is a cache hit wherever the studio is mounted. On the public share surface it may be
  // refused outright, which resolves the slug to null and leaves the rest of the line
  // intact rather than collapsing it.
  const categories = useStudioActivities();
  const unitFormat = useStudioUnits();

  if (!itinerary) {
    return loading ? { ascent: "", distance: "", name: words.subject.loading, slug: null } : null;
  }

  return {
    ascent: formatElevation(itinerary.ascent, unitFormat),
    distance: formatDistance(itinerary.distance, unitFormat),
    name: itinerary.name,
    slug: activityForId(categories, itinerary.activity_id)?.slug ?? null,
  };
};

/**
 * useItinerarySubjectById is the same derivation for a surface that holds no itinerary
 * of its own: the manage-collections dialog, whose target is a bare
 * `{ entity, entityId }` tool input. The read rides the per-itinerary cache entry the
 * studio, the sidenav listing, and every other dialog already write to, so it is a cache
 * hit whenever the itinerary has been touched this session and a single gated GET
 * otherwise.
 */
export const useItinerarySubjectById = (
  itineraryId: string | undefined,
): ItinerarySubject | null => {
  const { data, isLoading } = useStudioItinerary(itineraryId);

  return useItinerarySubject(data, isLoading);
};

/**
 * scopeSubjectToSegment narrows a subject to one segment of its itinerary: the segment's
 * name becomes the qualifier, and the measurements follow the scope because they are
 * what the artifact will actually contain.
 *
 * The itinerary stays named rather than being replaced. A segment name identifies
 * nothing on its own (segments are named locally within an itinerary), and the file
 * that lands is named for the pair, which is exactly what buildExportFilename composes.
 * Returns the unscoped subject when no segment is selected.
 */
export const scopeSubjectToSegment = (
  subject: ItinerarySubject | null,
  segment: ItinerarySegment | null,
  unitFormat: UnitFormatOptions,
): (ItinerarySubject & { qualifier?: string | undefined }) | null => {
  if (!subject || !segment) {
    return subject;
  }

  return {
    ...subject,
    ascent: formatElevation(segment.ascent, unitFormat),
    distance: formatDistance(segment.distance, unitFormat),
    qualifier: segment.name,
  };
};
