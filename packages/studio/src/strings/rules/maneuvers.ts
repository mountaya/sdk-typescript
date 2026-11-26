import {
  type NavigationInstruction,
  type ManeuverType as NavigationManeuver,
  stepInstruction,
} from "@mountaya/elements/navigation";

import type { ManeuverType } from "../../rules/types.js";
import type { StudioStrings } from "./en.js";

/**
 * ManeuverCopy is the `maneuver` section this module reads: one entry per maneuver, plus a
 * `Plain` twin for the case where the router named no road.
 *
 * The named entries take the road name, so they are FUNCTIONS rather than strings with a
 * token in them, which is what lets a language put the name somewhere English does not.
 */
export type ManeuverCopy = StudioStrings["maneuver"];

/**
 * ManeuverGlyph is the vector shape a maneuver renders as on the directions sheet:
 * a set of 24x24 stroke paths and an optional clockwise rotation (degrees) applied
 * about the icon center. Most maneuvers are one upward arrow rotated to the turn
 * direction; the destination gets its own flag.
 */
export interface ManeuverGlyph {
  paths: string[];
  rotate?: number | undefined;
}

// A single upward arrow (shaft + head) in a 24x24 box, stroked in the outline icon
// style. Rotating it about the center (12, 12) yields every turn direction, so the
// left/right/slight/sharp/keep maneuvers are one shape at different angles.
const ARROW: string[] = ["M12 19V6", "m6 12 6-6 6 6"];

// A destination flag for the arrival step, distinct from the directional arrows so
// the end of the route reads at a glance.
const FLAG: string[] = ["M5 21V4", "M5 4h12l-2.5 3.5L17 11H5"];

/**
 * maneuverIcon maps each ManeuverType to its glyph. It is exhaustive over
 * ManeuverType (`Record<ManeuverType, …>`), so a maneuver added to the enum fails
 * the type here until it is given a glyph. The turn family reuses ARROW at a compass
 * angle (clockwise from straight up); depart/continue, the roundabout entries, and
 * unknown fall back to a forward arrow with the instruction text carrying the nuance;
 * goal is the flag.
 */
export const maneuverIcon: Record<ManeuverType, ManeuverGlyph> = {
  continue: { paths: ARROW },
  depart: { paths: ARROW },
  "enter-roundabout": { paths: ARROW },
  "exit-roundabout": { paths: ARROW },
  goal: { paths: FLAG },
  "keep-left": { paths: ARROW, rotate: 330 },
  "keep-right": { paths: ARROW, rotate: 30 },
  "sharp-left": { paths: ARROW, rotate: 225 },
  "sharp-right": { paths: ARROW, rotate: 135 },
  "slight-left": { paths: ARROW, rotate: 315 },
  "slight-right": { paths: ARROW, rotate: 45 },
  "turn-left": { paths: ARROW, rotate: 270 },
  "turn-right": { paths: ARROW, rotate: 90 },
  unknown: { paths: ARROW },
  uturn: { paths: ARROW, rotate: 180 },
};

/**
 * namesTheWay reports whether an instruction is said with its maneuver's own key, the one that
 * takes the way's name: a routing maneuver's, or the waypoint's an itinerary's route says.
 */
const namesTheWay = (
  instruction: NavigationInstruction,
): instruction is Extract<NavigationInstruction, { readonly key: NavigationManeuver }> =>
  "name" in instruction.arguments && !("exit" in instruction.arguments);

/**
 * maneuverText resolves the localized instruction for a step from its maneuver
 * type, way name, and (for a roundabout) the exit to take.
 *
 * Which sentence is said is the geo layer's rule, `stepInstruction` of
 * `@mountaya/elements/navigation`, and this resolves the copy key it answers with the arguments
 * it names. When the step names a way (not empty and not the "-" the router writes for an
 * unnamed one) it reads the named sentence, `copy[type](name)` ("Turn left onto Main Street");
 * otherwise the nameless variant ("Turn left"). A roundabout carrying an exit number surfaces it
 * through the shared `roundaboutExit` pair ("At the roundabout, take exit 2 onto Main Street").
 * The keys live under `maneuver.*`, one pair (`<TYPE>` / `<TYPE>Plain`) per ManeuverType, so
 * every maneuver has both forms in every language.
 *
 * @param exitNumber The roundabout exit to take. 0, the default, names none.
 */
export const maneuverText = (
  copy: ManeuverCopy,
  type: ManeuverType,
  name: string,
  exitNumber = 0,
): string => {
  const instruction = stepInstruction({ exitNumber, maneuver: type, name });

  switch (instruction.key) {
    case "roundaboutExit":
      return copy.roundaboutExit(instruction.arguments.exit, instruction.arguments.name);
    case "roundaboutExitPlain":
      return copy.roundaboutExitPlain(instruction.arguments.exit);
    default:
      return namesTheWay(instruction)
        ? copy[instruction.key](instruction.arguments.name)
        : copy[instruction.key];
  }
};
