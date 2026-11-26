/**
 * When an engine that speaks announces each maneuver of the route it follows.
 *
 * This is the contract's `geo.navigation.prompts`. A route's prompts are laid out once, when it is
 * followed, and the prompt due where the traveller stands is read off them at each position, from
 * the progress `navigationProgressAt` reads. The step a prompt is read on is the one progress
 * names, never one a navigation library advances by conditions of its own, so two SDKs following
 * one route announce each maneuver at the same meter. Which of the prompts due an engine says, each
 * once per route and only while it is `navigating`, is the engine's, and so is the voice it says
 * them in.
 *
 * No engine of this package speaks, and no entry point publishes these: the rule is stated here so
 * the meters an engine that speaks announces at are the contract's, and the contract's cases hold
 * it.
 */

// The rules module rather than the `./geo` barrel: a barrel import inside one package reaches
// every module it names, and the bundler chunks by which entries reach what.
import { cumulativeMeters } from "../../geo/rules/geodesy.js";
import { type NavigationInstruction, stepInstruction } from "./instructions.js";
import type { NavigationProgress } from "./progress.js";
import type { FollowedRoute } from "./types.js";

/**
 * PROMPT_METERS is how far before the end of a step the maneuver ending it is announced, in
 * meters: about half a minute ahead at a walker's pace, and ten seconds at a cyclist's. A step
 * shorter than that announces the maneuver as it begins.
 */
export const PROMPT_METERS = 50;

/**
 * PROMPT_SLACK_METERS is how far short of its trigger a prompt already falls due, in meters, so a
 * prompt read a little early is said rather than missed between two positions.
 */
export const PROMPT_SLACK_METERS = 5;

/** GuidancePrompt is one maneuver announced before the traveller reaches it. */
export interface GuidancePrompt {
  /** The prompt's place among every prompt of its route, counted from 0 in travel order. */
  readonly id: number;
  /** The maneuver announced, as {@link stepInstruction} says the step it begins. */
  readonly instruction: NavigationInstruction;
  /** How far before the end of its step the prompt falls due, in meters: its trigger. */
  readonly trigger: number;
}

/**
 * GuidanceStep is one step of a followed route as its prompts are laid out: how long it is, and
 * the prompts announced along it.
 */
export interface GuidanceStep {
  /**
   * The step's length in meters, the great-circle length of the route from the step's first vertex
   * to its last, so a step over vertices standing on one place has none, whatever its range.
   */
  readonly length: number;
  /** The prompts announced along the step, in travel order: the farthest from its end first. */
  readonly prompts: readonly GuidancePrompt[];
}

/** LaidPrompt is a prompt as it is laid out on a step, before it is numbered. */
interface LaidPrompt {
  /** Whether it announces the route's departure, the first step's own maneuver. */
  readonly departure: boolean;
  /** The maneuver announced. */
  readonly instruction: NavigationInstruction;
  /** How far before the end of the step holding it the prompt falls due, in meters. */
  readonly trigger: number;
}

/** LaidStep is a step's length and the prompts laid out on it. */
interface LaidStep {
  /** The step's measured length, in meters. */
  readonly length: number;
  /** The prompts laid out on it, in travel order. */
  readonly prompts: readonly LaidPrompt[];
}

/**
 * placedOnLength answers the prompts each step announces once a step of no length keeps none, the
 * route holding a step of length, `first` the earliest.
 *
 * A step of no length after a step of length hands its prompts to the nearest such step before it,
 * after that step's own and after any handed there before them, each due as that step ends. The
 * steps of no length opening the route hand theirs to `first`, before its own and in travel order,
 * each due as it begins, all but the departure, which covers no ground and is dropped.
 */
const placedOnLength = (laid: readonly LaidStep[], first: number): LaidPrompt[][] => {
  const placed = laid.map((): LaidPrompt[] => []);
  const firstLength = laid[first]?.length ?? 0;
  let holder = first;

  for (const [index, { length, prompts }] of laid.entries()) {
    if (length > 0) {
      holder = index;
      placed[index]?.push(...prompts);
    } else if (index < first) {
      placed[first]?.push(
        ...prompts
          .filter(({ departure }) => !departure)
          .map((prompt) => ({ ...prompt, trigger: firstLength })),
      );
    } else {
      placed[holder]?.push(...prompts.map((prompt) => ({ ...prompt, trigger: 0 })));
    }
  }

  return placed;
};

/**
 * guidancePlanOf lays out the prompts a followed route's maneuvers are announced with: one entry for
 * each of its steps, in travel order, with the step's length and the prompts announced along it.
 *
 * Each maneuver is announced from the step that leads to it, {@link PROMPT_METERS} before that
 * step's end, or as the step begins where it is shorter. The first step announces its own maneuver,
 * the departure, as it begins, ahead of the maneuver that ends it, and the last step announces
 * nothing.
 *
 * A step of no length is never where a traveller covers ground, so where the route holds a step of
 * length, one of no length keeps no prompt, whatever step progress names. The prompts it would hold
 * go to the nearest earlier step of length, after that step's own, each due as that step ends, its
 * trigger 0. Where steps of no length open the route, the departure is dropped and the rest go to
 * the first step of length, before its own and in travel order, each due as that step begins, its
 * trigger the step's whole length. A route with no step of length keeps every prompt where it is
 * laid. The prompts are numbered from 0 in travel order once placed.
 *
 * Since the last of a step's prompts due wins ({@link duePrompt}) and an engine says each once, two
 * maneuvers on one vertex are both announced, the first {@link PROMPT_METERS} out and the second at
 * the vertex, and of three or more the first and the last.
 *
 * @param route The route followed, as {@link followedRouteOf} answers it: its steps tile its line.
 * @returns Each step's length and the prompts announced along it, in travel order.
 */
export const guidancePlanOf = (route: FollowedRoute): readonly GuidanceStep[] => {
  const { line, steps } = route;
  const measured = cumulativeMeters(line);

  // Each step's prompts as they are laid out where every step has length: the departure on the
  // first step, and on each step but the last the maneuver of the step after it.
  const laid = steps.map((step, index): LaidStep => {
    const length = (measured[step.toIndex] ?? 0) - (measured[step.fromIndex] ?? 0);
    const after = steps[index + 1];
    const prompts: LaidPrompt[] = [];

    if (index === 0) {
      prompts.push({ departure: true, instruction: stepInstruction(step), trigger: length });
    }

    if (after !== undefined) {
      prompts.push({
        departure: false,
        instruction: stepInstruction(after),
        trigger: Math.min(PROMPT_METERS, length),
      });
    }

    return { length, prompts };
  });

  const first = laid.findIndex(({ length }) => length > 0);
  const placed = first < 0 ? laid.map(({ prompts }) => [...prompts]) : placedOnLength(laid, first);
  const plan: GuidanceStep[] = [];
  let id = 0;

  for (const [index, { length }] of laid.entries()) {
    const prompts: GuidancePrompt[] = [];

    for (const { instruction, trigger } of placed[index] ?? []) {
      prompts.push({ id, instruction, trigger });
      id += 1;
    }

    plan.push({ length, prompts });
  }

  return plan;
};

/**
 * duePrompt answers the prompt due where the traveller stands, or null where none is.
 *
 * The step read is the one `progress` names, or the first before any position is read; the
 * distance read is what is left to that step's end, `toManeuver.distance`, or the whole step before
 * any position, where the traveller stands at the route's start. A prompt of that step is due where
 * that distance less its trigger is {@link PROMPT_SLACK_METERS} or less, and of the step's prompts
 * due, the last wins: a step lists its prompts the farthest from its end first, so the one standing
 * is the one nearest the maneuver. A step the plan does not hold, and a distance that is no number,
 * have nothing due.
 *
 * @param plan The route's prompts, as {@link guidancePlanOf} lays them out.
 * @param progress Where the traveller stands on the same route, as `navigationProgressAt` reads
 * it, or null before any position is read on it.
 * @returns The prompt due, or null.
 */
export const duePrompt = (
  plan: readonly GuidanceStep[],
  progress: NavigationProgress | null,
): GuidancePrompt | null => {
  const step = plan[progress === null ? 0 : progress.step];

  if (step === undefined) {
    return null;
  }

  const left = progress === null ? step.length : progress.toManeuver.distance;

  for (let index = step.prompts.length - 1; index >= 0; index -= 1) {
    const prompt = step.prompts[index];

    if (prompt !== undefined && left - prompt.trigger <= PROMPT_SLACK_METERS) {
      return prompt;
    }
  }

  return null;
};
