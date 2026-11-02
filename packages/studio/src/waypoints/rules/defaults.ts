import type { StudioIds } from "../../seams/rules/ids.js";
import { studioSeamAbsences } from "../../seams/rules/seams.js";

/**
 * makeWaypointId mints the client id a fresh waypoint authoring session is keyed on.
 *
 * The id is only the session handle (the API mints its own on commit), which is what makes the
 * `ids` seam the right shape for it: a handle that lives as long as an authoring session can be a
 * UUID in a browser and a counter in a frame render, and no surface carrying it can tell the
 * difference.
 *
 * The seam is a PARAMETER with a default rather than a required argument, because the default is
 * right for every application mounting the studio in a page and the override matters to the few
 * that are not one. What the parameter buys is that the rule is reproducible: the same reach made
 * inline (`crypto.randomUUID`, falling back to `Date.now` and `Math.random`) is a rule a second
 * language cannot copy and a fixture cannot pin.
 *
 * The default is the absence `studioSeamAbsences` states for the ids seam, read from there and
 * chosen nowhere else, so a tool context that names no ids and a caller that passes none are
 * answered alike.
 *
 * It is the whole of this module. The two DEFAULTS a reader expects beside it (the pin glyph and
 * the color a fresh waypoint carries) live in `@mountaya/elements/icons`, beside the vocabulary
 * they are drawn from: both are facts about what a waypoint LOOKS like, and a consumer drawing
 * their own markers needs them without a store to put a draft in. A session id is the opposite: it
 * exists only because there is an authoring session, so it is the studio's.
 *
 * @param ids The ids seam the id is drawn from. Defaults to `studioSeamAbsences.ids`.
 * @returns The minted id, as `ids.next()` answers it.
 */
export const makeWaypointId = (ids: StudioIds = studioSeamAbsences.ids): string => ids.next();
