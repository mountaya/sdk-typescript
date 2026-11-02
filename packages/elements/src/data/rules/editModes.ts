/**
 * How an edit session is authored: which engine a draft arms, for a segment and for a waypoint.
 *
 * Closed sets, stated as `as const` tuples and nothing else, so the engines of the editor, which
 * arm a draw mode and never validate anything, name the mode they arm without zod.
 * `@mountaya/studio` builds `z.enum(...)` from them at the tool seam, where a mode arrives from an
 * agent or a control. A Dart or Swift port copies the tuples, not a schema.
 *
 * They are in `./data` beside `ZONE_MODES` rather than in `./editor`, because a tuple of strings
 * is not an editor: a consumer reads the vocabulary without the imperative map surface.
 */

import type { RestSchema } from "@mountaya/client";

/**
 * segmentEditModes is every way the contract gives a segment to be authored, each keyed by
 * itself, in the order {@link SEGMENT_EDIT_MODES} lists them.
 *
 * The `satisfies` clause ties it to the generated `SegmentMode` in both directions: a mode the
 * contract adds leaves a missing key, and one it does not declare is an excess property of the
 * literal, so `tsc` fails at this declaration either way.
 */
const segmentEditModes = {
  directions: "directions",
  linestring: "linestring",
} as const satisfies { [K in RestSchema.SegmentMode]: K };

/**
 * SEGMENT_EDIT_MODES is how a segment's geometry is authored: `directions` routes between vias
 * server-side, `linestring` is a freehand drawn line.
 *
 * Read off the keys of a record the contract's own type keys, as `ZONE_MODES` is, so a mode the
 * contract adds or drops fails to compile here. The assertion states the order the record is
 * written in, which a key list's type does not carry.
 */
export const SEGMENT_EDIT_MODES: readonly ["directions", "linestring"] = Object.keys(
  segmentEditModes,
) as ["directions", "linestring"];

/** SegmentEditMode is how one segment's geometry is authored. */
export type SegmentEditMode = (typeof SEGMENT_EDIT_MODES)[number];

/**
 * WAYPOINT_EDIT_MODES names the two engines a waypoint authoring session arms: `point` drops a
 * fresh waypoint at the next map click, `poi-pick` captures the POI feature under the next click,
 * its icon, colour and name defaulting from the POI's category contract.
 */
export const WAYPOINT_EDIT_MODES = ["point", "poi-pick"] as const;

/** WaypointEditMode names one waypoint authoring engine. */
export type WaypointEditMode = (typeof WAYPOINT_EDIT_MODES)[number];
