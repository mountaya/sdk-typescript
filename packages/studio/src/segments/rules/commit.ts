import type { SegmentEditMode } from "@mountaya/elements/data";

import type { StudioToolInputs } from "../../bus/contracts/studioTools.js";

/**
 * SegmentEditCommitInput is the `studio.itinerary.segment.editCommit` input both
 * the on-map Save cluster and the editing keyboard build: a from-scratch CREATE
 * (a `name` + `color`, no `segmentId`) or an existing-segment UPDATE (a
 * `segmentId`, no name). The discriminated `mode` carries the mode-correct
 * geometry: directions `vias` or freehand `line`. `itineraryId` may be null or
 * left out, and the commit then saves to the itinerary open in the editor or to the
 * staged draft that shows. It is the contract's own input type, so the builder and
 * the verb cannot drift, and it is the single shape both commit paths produce so a
 * key press and a click cannot drift either.
 */
export type SegmentEditCommitInput = StudioToolInputs["studio.itinerary.segment.editCommit"];

/**
 * BuildSegmentEditCommitParams is the active edit session's commit-relevant slice: the authoring
 * `mode`, the draft `coordinates` read off the map, the `itineraryId` scope (null while only an
 * import draft is open), the session's `segmentId`, and the `draftName` + `draftColor`. The draft
 * name + color are set ONLY for a from-scratch segment (the create form and the add-segment control
 * seed them); an existing-segment edit leaves them null.
 */
export interface BuildSegmentEditCommitParams {
  coordinates: [number, number][];
  draftColor: string | null;
  draftName: string | null;
  itineraryId: string | null;
  mode: SegmentEditMode;
  segmentId: string;
}

/**
 * buildSegmentEditCommitInput shapes the segment editCommit input from the active session. A
 * from-scratch segment is identified by a non-null `draftName` (the "Segment #N" label the create +
 * add-segment flows seed, present only until a persisted entry exists): it commits as a CREATE,
 * where the name + color ride and the client `segmentId` is OMITTED, so the mutation sink POSTs a
 * new segment. An existing-segment edit (no draftName) commits as an UPDATE keyed on the
 * `segmentId`, so the sink PUTs the new geometry (or rewrites the import-draft entry). Both the
 * Save button and the Enter key build the input here so the two paths cannot diverge.
 */
export const buildSegmentEditCommitInput = ({
  coordinates,
  draftColor,
  draftName,
  itineraryId,
  mode,
  segmentId,
}: BuildSegmentEditCommitParams): SegmentEditCommitInput => {
  // A from-scratch segment carries the "Segment #N" draft name; commit it as a create so the sink
  // POSTs (the client segmentId is never sent: the API assigns it). The color rides so the new
  // segment persists its lively hue.
  if (draftName !== null) {
    return mode === "directions"
      ? {
          color: draftColor ?? undefined,
          itineraryId,
          mode: "directions",
          name: draftName,
          vias: coordinates,
        }
      : {
          color: draftColor ?? undefined,
          itineraryId,
          line: coordinates,
          mode: "linestring",
          name: draftName,
        };
  }

  // An existing-segment edit commits as an update keyed on the segmentId.
  return mode === "directions"
    ? { itineraryId, mode: "directions", segmentId, vias: coordinates }
    : { itineraryId, line: coordinates, mode: "linestring", segmentId };
};
