/**
 * The copy key a step's instruction is said with, and the arguments that key takes: never the
 * sentence.
 *
 * This is the contract's `geo.navigation.instruction-keys`. A rule that answered words would
 * answer them in one language, or carry every language's grammar; a key leaves the words to the
 * strings that resolve it, and a language puts the way's name where its own grammar does. The keys
 * are the ones a studio's `maneuver` copy already holds, so that copy resolves them as they are.
 */

import { NAVIGATION_MANEUVERS, stepManeuverOf, wayName } from "./steps.js";
import type { ManeuverType, NavigationStep } from "./types.js";

/**
 * NavigationInstruction is the copy key a step is said with, and the arguments the key takes, by
 * name.
 *
 * Each maneuver has two keys: its own member, which takes the way's `name`, and the member
 * followed by `Plain`, which takes nothing and is said where no way is named. A roundabout entered
 * or left with an exit greater than 0 is said with a shared pair instead: `roundaboutExit`, which
 * takes the `exit` and the `name`, and `roundaboutExitPlain`, which takes the `exit` alone.
 */
export type NavigationInstruction =
  | { readonly arguments: { readonly name: string }; readonly key: ManeuverType }
  | { readonly arguments: Readonly<Record<never, never>>; readonly key: `${ManeuverType}Plain` }
  | {
      readonly arguments: { readonly exit: number; readonly name: string };
      readonly key: "roundaboutExit";
    }
  | { readonly arguments: { readonly exit: number }; readonly key: "roundaboutExitPlain" };

/** NavigationInstructionKey is every key an instruction is said with. */
export type NavigationInstructionKey = NavigationInstruction["key"];

/**
 * NAVIGATION_INSTRUCTION_KEYS is every key an instruction is said with: each maneuver's own key
 * and its `Plain` twin, `waypoint` and `waypointPlain` among them, then the roundabout exit pair.
 * Strings that hold a sentence for each key say every instruction there is.
 */
export const NAVIGATION_INSTRUCTION_KEYS: readonly NavigationInstructionKey[] = [
  ...NAVIGATION_MANEUVERS.flatMap((maneuver) => [maneuver, `${maneuver}Plain` as const]),
  "roundaboutExit",
  "roundaboutExitPlain",
];

/**
 * stepInstruction answers the copy key a step's instruction is said with, and the arguments the
 * key takes.
 *
 * A way is named where `name` is a string other than the empty one and `-`, the API's word for an
 * unnamed way. A roundabout, `enter-roundabout` or `exit-roundabout`, with an exit greater than 0
 * is said with the exit, since the exit is what a traveller needs there; an exit on any other
 * maneuver, and one of 0 or less, names nothing. A `waypoint` is said by the same rule, its name
 * the waypoint's. A maneuver outside the vocabulary is said as `unknown`.
 *
 * @param step The step's maneuver, the name of the way it follows, and its roundabout exit.
 * @returns The key and its arguments, by name.
 *
 * @example
 * ```ts
 * import { stepInstruction } from "@mountaya/elements/navigation";
 *
 * stepInstruction({ exitNumber: null, maneuver: "turn-left", name: "Rue du Docteur Paccard" });
 * // { arguments: { name: "Rue du Docteur Paccard" }, key: "turn-left" }
 * stepInstruction({ exitNumber: 2, maneuver: "enter-roundabout", name: null });
 * // { arguments: { exit: 2 }, key: "roundaboutExitPlain" }
 * ```
 */
export const stepInstruction = (
  step: Pick<NavigationStep, "exitNumber" | "maneuver" | "name">,
): NavigationInstruction => {
  const maneuver = stepManeuverOf(step.maneuver);
  const name = wayName(step.name);
  const exit = step.exitNumber;

  if (
    (maneuver === "enter-roundabout" || maneuver === "exit-roundabout") &&
    exit !== null &&
    exit > 0
  ) {
    return name === null
      ? { arguments: { exit }, key: "roundaboutExitPlain" }
      : { arguments: { exit, name }, key: "roundaboutExit" };
  }

  return name === null
    ? { arguments: {}, key: `${maneuver}Plain` }
    : { arguments: { name }, key: maneuver };
};
