import type { ZoneMode } from "../../data/rules/zones.js";

/**
 * ZoneEditMode is one zone authoring mode: a member of `ZONE_MODES`, the zone vocabulary
 * `./data` publishes, under the name a reader of an edit session reaches for.
 *
 * The segment and waypoint vocabularies, `SEGMENT_EDIT_MODES` and `WAYPOINT_EDIT_MODES`, are
 * declared in `./data` beside `ZONE_MODES`.
 */
export type ZoneEditMode = ZoneMode;
