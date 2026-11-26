import { useMemo } from "react";

import {
  isWaypointEmail,
  isWaypointPhone,
  isWaypointPropertyKey,
  isWaypointWebUrl,
  WAYPOINT_SECTIONS,
  type WaypointDetailsDraft,
  type WaypointEditorSection,
  waypointPropertyValueMatchesFormat,
} from "@mountaya/studio";

import type { WaypointSectionNavEntry } from "../components/WaypointSectionNav.js";

/**
 * WaypointSectionForm is the part of an edit in progress the rows are read from: the two
 * answers the save plan gives about the name and the line, and the details draft.
 */
interface WaypointSectionForm {
  /** True while the line is longer than the contract accepts. */
  readonly descriptionInvalid: boolean;
  readonly draft: WaypointDetailsDraft;
  /** True for a name the bus refuses. */
  readonly nameInvalid: boolean;
}

/** What one section's row states: how much the section records, and whether a field is to correct. */
type SectionStatus = Pick<WaypointSectionNavEntry, "count" | "invalid">;

/** Whether a field holds a value its rule refuses. An empty field holds nothing to refuse. */
const filledAndRefused = (value: string, accepts: (value: string) => boolean): boolean =>
  value.trim() !== "" && !accepts(value.trim());

/** How many of the texts hold something once the white space around them is read past. */
const filled = (...values: readonly string[]): number =>
  values.filter((value) => value.trim() !== "").length;

/**
 * sectionStatuses reads what each section of the editor records and whether one of its fields
 * shows an error, by the fields each section of this editor lays out.
 *
 * Each error is the rule the field itself shows its error by, the published predicate of
 * `@mountaya/studio`, so a section is marked exactly while one of its own fields is. A web
 * address is checked wherever one is typed, since the contact's, a photo's and a link's stand
 * in two different sections.
 *
 * The figures are read off the draft as it stands, a half-filled row included: they say what
 * the reader has entered so far, and the save plan is what decides which rows a save keeps.
 * The section that names and marks the waypoint states none, since it is never empty.
 */
const sectionStatuses = ({
  descriptionInvalid,
  draft,
  nameInvalid,
}: WaypointSectionForm): Record<WaypointEditorSection, SectionStatus> => ({
  amenities: { count: draft.amenities.length, invalid: false },
  appearance: { count: 0, invalid: nameInvalid || descriptionInvalid },
  contact: {
    count: filled(
      draft.openingHours,
      draft.address,
      draft.phone,
      draft.email,
      draft.website,
      draft.bookingUrl,
    ),
    invalid:
      filledAndRefused(draft.phone, isWaypointPhone) ||
      filledAndRefused(draft.email, isWaypointEmail) ||
      filledAndRefused(draft.website, isWaypointWebUrl) ||
      filledAndRefused(draft.bookingUrl, isWaypointWebUrl),
  },
  media: {
    count: draft.photos.length + draft.links.length,
    invalid: [...draft.photos, ...draft.links].some((row) =>
      filledAndRefused(row.url, isWaypointWebUrl),
    ),
  },
  properties: {
    count: draft.properties.length,
    invalid: draft.properties.some(
      (property) =>
        filledAndRefused(property.key, isWaypointPropertyKey) ||
        !waypointPropertyValueMatchesFormat(property.value, property.format),
    ),
  },
  timing: {
    count: (draft.cutoffAt === null ? 0 : 1) + (draft.stopMinutes === null ? 0 : 1),
    invalid: false,
  },
});

/**
 * useWaypointSectionEntries lists the editor's sections as the rows its navigation draws: each
 * with the figure of what it records and the mark of a field to correct.
 *
 * The rows are the sections of `WAYPOINT_SECTIONS`, in its order, every one of them: an author
 * reaches a section that is still empty to fill it in.
 *
 * @param form The edit as it stands: the editor's own answers about the name and the line, and
 *   its details draft.
 * @returns One row per section.
 */
export const useWaypointSectionEntries = ({
  descriptionInvalid,
  draft,
  nameInvalid,
}: WaypointSectionForm): readonly WaypointSectionNavEntry[] =>
  useMemo(() => {
    const statuses = sectionStatuses({ descriptionInvalid, draft, nameInvalid });

    return WAYPOINT_SECTIONS.map((section) => ({ id: section.id, ...statuses[section.id] }));
  }, [descriptionInvalid, draft, nameInvalid]);
