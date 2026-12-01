import type { Position } from "geojson";
import { describe, expect, it } from "vite-plus/test";

import { cumulativeMeters, METERS_PER_DEGREE_MEAN_SPHERE } from "../../geo/rules/geodesy.js";
import { followedRouteOf } from "./followedRoute.js";
import { type NavigationProgress, navigationProgressAt } from "./progress.js";
import {
  duePrompt,
  type GuidancePrompt,
  type GuidanceStep,
  guidancePlanOf,
  PROMPT_METERS,
  PROMPT_SLACK_METERS,
} from "./prompts.js";
import type { FollowedRoute, LngLat, ManeuverType, NavigationStep } from "./types.js";

const step = (
  maneuver: ManeuverType,
  fromIndex: number,
  toIndex: number,
  name: string | null = null,
): NavigationStep => ({
  distance: 0,
  duration: null,
  exitNumber: null,
  fromIndex,
  maneuver,
  name,
  toIndex,
});

/** The length of `line` from vertex `from` to vertex `to`, as the route is measured. */
const lengthAlong = (line: readonly Position[], from: number, to: number): number => {
  const measured = cumulativeMeters(line);

  return (measured[to] ?? Number.NaN) - (measured[from] ?? Number.NaN);
};

/** What each step announces, in order: each prompt's key and trigger. */
const announced = (plan: readonly GuidanceStep[]) =>
  plan.map(({ prompts }) => prompts.map(({ instruction, trigger }) => [instruction.key, trigger]));

/** The ids of each step's prompts, in order. */
const ids = (plan: readonly GuidanceStep[]) =>
  plan.map(({ prompts }) => prompts.map(({ id }) => id));

/** The id of a prompt, or null for none. */
const idOf = (prompt: GuidancePrompt | null): number | null => prompt?.id ?? null;

/**
 * Where a traveller stands on the step at `stepIndex`, `left` meters before its end: the figures
 * {@link duePrompt} reads.
 */
const standing = (stepIndex: number, left: number): NavigationProgress => ({
  along: 0,
  next: null,
  step: stepIndex,
  toArrival: { distance: left, duration: null },
  toManeuver: { distance: left, duration: null },
});

/** Two legs east along the equator, then two north: a left turn at vertex 2. */
const TURNING_LINE: LngLat[] = [
  [0, 0],
  [0.01, 0],
  [0.02, 0],
  [0.02, 0.01],
  [0.02, 0.02],
];

const turning: FollowedRoute = {
  line: TURNING_LINE,
  steps: [
    step("depart", 0, 2, "Chemin des Praz"),
    step("turn-left", 2, 4, "Chemin du Lac"),
    step("goal", 4, 4),
  ],
};

/** A leg east, a step of about 33 m on, then a leg north: a step shorter than PROMPT_METERS. */
const SHORT_LINE: LngLat[] = [
  [0, 0],
  [0.01, 0],
  [0.0103, 0],
  [0.0103, 0.01],
];

const shortStep: FollowedRoute = {
  line: SHORT_LINE,
  steps: [step("depart", 0, 1), step("keep-right", 1, 2), step("turn-left", 2, 3)],
};

/** A first step of about 33 m, shorter than PROMPT_METERS, then a leg north. */
const shortFirstStep: FollowedRoute = {
  line: [
    [0, 0],
    [0.0003, 0],
    [0.0003, 0.01],
  ],
  steps: [step("depart", 0, 1), step("turn-left", 1, 2), step("goal", 2, 2)],
};

/** A leg east, then a leg north: one vertex between them, for maneuvers that share it. */
const CORNER_LINE: LngLat[] = [
  [0, 0],
  [0.01, 0],
  [0.01, 0.01],
];

/** Two maneuvers on the corner: a step of no length between the two legs. */
const twoOnOneVertex: FollowedRoute = {
  line: CORNER_LINE,
  steps: [
    step("depart", 0, 1),
    step("turn-left", 1, 1),
    step("keep-right", 1, 2),
    step("goal", 2, 2),
  ],
};

/** Three maneuvers on the corner: two steps of no length between the two legs. */
const threeOnOneVertex: FollowedRoute = {
  line: CORNER_LINE,
  steps: [
    step("depart", 0, 1),
    step("turn-left", 1, 1),
    step("keep-right", 1, 1),
    step("slight-left", 1, 2),
    step("goal", 2, 2),
  ],
};

/** A leg east, a leg north, then a leg east again, with two maneuvers on the second corner. */
const STAIR_LINE: LngLat[] = [...CORNER_LINE, [0.02, 0.01]];

/** A step of no length after the second step of length, not the first. */
const secondCornerShared: FollowedRoute = {
  line: STAIR_LINE,
  steps: [
    step("depart", 0, 1),
    step("turn-left", 1, 2),
    step("turn-right", 2, 2),
    step("keep-left", 2, 3),
    step("goal", 3, 3),
  ],
};

/** Steps of no length opening the route on its first vertex. */
const openingOnOneVertex: FollowedRoute = {
  line: CORNER_LINE,
  steps: [
    step("depart", 0, 0),
    step("keep-left", 0, 0),
    step("turn-right", 0, 1),
    step("turn-left", 1, 2),
    step("goal", 2, 2),
  ],
};

/** A first step over two vertices standing on one place: a range of two vertices, no length. */
const openingOverOnePlace: FollowedRoute = {
  line: [[0, 0], ...CORNER_LINE],
  steps: [
    step("depart", 0, 1),
    step("turn-right", 1, 2),
    step("turn-left", 2, 3),
    step("goal", 3, 3),
  ],
};

/** A route of one vertex: no step has length. */
const oneVertex: FollowedRoute = {
  line: [[0, 0]],
  steps: [step("depart", 0, 0), step("goal", 0, 0)],
};

describe("guidancePlanOf", () => {
  it("announces each maneuver from the step leading to it, and the departure as the first step begins", () => {
    const first = lengthAlong(TURNING_LINE, 0, 2);

    expect(PROMPT_METERS).toBe(50);
    expect(guidancePlanOf(turning)).toEqual([
      {
        length: first,
        prompts: [
          {
            id: 0,
            instruction: { arguments: { name: "Chemin des Praz" }, key: "depart" },
            trigger: first,
          },
          {
            id: 1,
            instruction: { arguments: { name: "Chemin du Lac" }, key: "turn-left" },
            trigger: PROMPT_METERS,
          },
        ],
      },
      {
        length: lengthAlong(TURNING_LINE, 2, 4),
        prompts: [
          { id: 2, instruction: { arguments: {}, key: "goalPlain" }, trigger: PROMPT_METERS },
        ],
      },
      { length: 0, prompts: [] },
    ]);
  });

  it("announces the maneuver ending a step shorter than PROMPT_METERS as the step begins, and nothing from the last step", () => {
    const short = lengthAlong(SHORT_LINE, 1, 2);

    expect(short).toBeGreaterThan(30);
    expect(short).toBeLessThan(PROMPT_METERS);
    expect(announced(guidancePlanOf(shortStep))).toEqual([
      [
        ["departPlain", lengthAlong(SHORT_LINE, 0, 1)],
        ["keep-rightPlain", PROMPT_METERS],
      ],
      [["turn-leftPlain", short]],
      [],
    ]);
  });

  it("hands the prompts of a step of no length to the nearest earlier step of length, due as it ends", () => {
    const corner = lengthAlong(CORNER_LINE, 0, 1);

    expect(announced(guidancePlanOf(twoOnOneVertex))).toEqual([
      [
        ["departPlain", corner],
        ["turn-leftPlain", PROMPT_METERS],
        ["keep-rightPlain", 0],
      ],
      [],
      [["goalPlain", PROMPT_METERS]],
      [],
    ]);
  });

  it("hands the prompts of a step of no length to the nearest step of length before it, not the first", () => {
    const plan = guidancePlanOf(secondCornerShared);

    expect(announced(plan)).toEqual([
      [
        ["departPlain", lengthAlong(STAIR_LINE, 0, 1)],
        ["turn-leftPlain", PROMPT_METERS],
      ],
      [
        ["turn-rightPlain", PROMPT_METERS],
        ["keep-leftPlain", 0],
      ],
      [],
      [["goalPlain", PROMPT_METERS]],
      [],
    ]);
    expect(ids(plan)).toEqual([[0, 1], [2, 3], [], [4], []]);
  });

  it("hands the prompts of consecutive steps of no length back in travel order, numbered once placed", () => {
    const plan = guidancePlanOf(threeOnOneVertex);

    expect(announced(plan)).toEqual([
      [
        ["departPlain", lengthAlong(CORNER_LINE, 0, 1)],
        ["turn-leftPlain", PROMPT_METERS],
        ["keep-rightPlain", 0],
        ["slight-leftPlain", 0],
      ],
      [],
      [],
      [["goalPlain", PROMPT_METERS]],
      [],
    ]);
    expect(ids(plan)).toEqual([[0, 1, 2, 3], [], [], [4], []]);
  });

  it("drops the departure of a route opening with steps of no length, and announces the opening maneuvers as the first step of length begins", () => {
    const first = lengthAlong(CORNER_LINE, 0, 1);
    const plan = guidancePlanOf(openingOnOneVertex);

    expect(announced(plan)).toEqual([
      [],
      [],
      [
        ["keep-leftPlain", first],
        ["turn-rightPlain", first],
        ["turn-leftPlain", PROMPT_METERS],
      ],
      [["goalPlain", PROMPT_METERS]],
      [],
    ]);
    expect(ids(plan)).toEqual([[], [], [0, 1, 2], [3], []]);
  });

  it("measures a step's length rather than reading it off its range", () => {
    const plan = guidancePlanOf(openingOverOnePlace);

    expect(plan.map(({ length }) => length)).toEqual([
      0,
      lengthAlong(CORNER_LINE, 0, 1),
      lengthAlong(CORNER_LINE, 1, 2),
      0,
    ]);
    expect(announced(plan)[0]).toEqual([]);
    expect(ids(plan)).toEqual([[], [0, 1], [2], []]);
  });

  it("keeps every prompt where it is laid on a route with no step of length", () => {
    expect(announced(guidancePlanOf(oneVertex))).toEqual([
      [
        ["departPlain", 0],
        ["goalPlain", 0],
      ],
      [],
    ]);
  });

  it("lays out a route with no steps as the departure and the arrival it is followed by", () => {
    const route = followedRouteOf({ duration: 900, line: CORNER_LINE, steps: [] });

    expect(route).not.toBeNull();
    if (route === null) {
      return;
    }

    expect(announced(guidancePlanOf(route))).toEqual([
      [
        ["departPlain", lengthAlong(CORNER_LINE, 0, 2)],
        ["goalPlain", PROMPT_METERS],
      ],
      [],
    ]);
  });

  it("lists each step's prompts the farthest from its end first", () => {
    for (const route of [
      turning,
      shortStep,
      shortFirstStep,
      twoOnOneVertex,
      threeOnOneVertex,
      secondCornerShared,
      openingOnOneVertex,
      openingOverOnePlace,
      oneVertex,
    ]) {
      for (const { prompts } of guidancePlanOf(route)) {
        const triggers = prompts.map(({ trigger }) => trigger);

        expect(triggers).toEqual([...triggers].sort((a, b) => b - a));
      }
    }
  });
});

describe("duePrompt", () => {
  it("reads the first step whole before any position", () => {
    expect(idOf(duePrompt(guidancePlanOf(turning), null))).toBe(0);
    // A first step shorter than PROMPT_METERS has the maneuver ending it due in place of the
    // departure, since the later of two prompts due wins.
    expect(idOf(duePrompt(guidancePlanOf(shortFirstStep), null))).toBe(1);
    // A step of no length keeps nothing, the first one included.
    expect(idOf(duePrompt(guidancePlanOf(openingOnOneVertex), null))).toBeNull();
    // A route with no step of length keeps its prompts, and the last of them is due.
    expect(idOf(duePrompt(guidancePlanOf(oneVertex), null))).toBe(1);
  });

  it("falls due within PROMPT_SLACK_METERS of the trigger, the slack included, the later prompt winning", () => {
    const plan = guidancePlanOf(turning);
    const due = PROMPT_METERS + PROMPT_SLACK_METERS;

    expect(PROMPT_SLACK_METERS).toBe(5);
    expect(idOf(duePrompt(plan, standing(0, due)))).toBe(1);
    // Beyond the slack the departure, due all along its step, is the prompt standing.
    expect(idOf(duePrompt(plan, standing(0, due + 0.01)))).toBe(0);
    expect(idOf(duePrompt(plan, standing(1, due + 0.01)))).toBeNull();
    expect(idOf(duePrompt(plan, standing(1, due)))).toBe(2);
    expect(idOf(duePrompt(plan, standing(1, 0)))).toBe(2);
  });

  it("has nothing due on the last step", () => {
    expect(idOf(duePrompt(guidancePlanOf(shortStep), standing(2, 3)))).toBeNull();
  });

  it("has nothing due on a step of no length, whatever progress names", () => {
    expect(idOf(duePrompt(guidancePlanOf(openingOverOnePlace), standing(0, 0)))).toBeNull();
    expect(idOf(duePrompt(guidancePlanOf(twoOnOneVertex), standing(1, 0)))).toBeNull();
  });

  it("has the first of two maneuvers on one vertex due PROMPT_METERS out, and the second at it", () => {
    const plan = guidancePlanOf(twoOnOneVertex);

    expect(idOf(duePrompt(plan, standing(0, PROMPT_METERS + PROMPT_SLACK_METERS)))).toBe(1);
    expect(idOf(duePrompt(plan, standing(0, PROMPT_SLACK_METERS + 0.01)))).toBe(1);
    expect(idOf(duePrompt(plan, standing(0, PROMPT_SLACK_METERS)))).toBe(2);
  });

  it("never has the middle of three maneuvers on one vertex win", () => {
    const plan = guidancePlanOf(threeOnOneVertex);
    const standingIds = new Set<number | null>();

    for (let left = 60; left >= 0; left -= 0.25) {
      standingIds.add(idOf(duePrompt(plan, standing(0, left))));
    }

    expect([...standingIds]).toEqual([0, 1, 3]);
  });

  it("has nothing due on a step the plan does not hold, or at a distance that is no number", () => {
    const plan = guidancePlanOf(turning);

    expect(idOf(duePrompt(plan, standing(3, 0)))).toBeNull();
    expect(idOf(duePrompt(plan, standing(-1, 0)))).toBeNull();
    expect(idOf(duePrompt(plan, standing(1, Number.NaN)))).toBeNull();
  });

  it("walked from end to end, has each maneuver due in travel order, of three on one vertex the first and the last", () => {
    const plan = guidancePlanOf(threeOnOneVertex);
    const meters = Math.floor(lengthAlong(CORNER_LINE, 0, 1));
    const positions: LngLat[] = [];

    for (let along = 0; along <= meters; along += 1) {
      positions.push([along / METERS_PER_DEGREE_MEAN_SPHERE, 0]);
    }
    for (let along = 0; along <= meters + 1; along += 1) {
      positions.push([0.01, Math.min(along / METERS_PER_DEGREE_MEAN_SPHERE, 0.01)]);
    }

    // Each prompt said once, in the order it first falls due, as an engine that speaks says them.
    const said = new Set<number>();
    let previous = 0;

    for (const position of positions) {
      const progress = navigationProgressAt(threeOnOneVertex, position, previous);
      const due = duePrompt(plan, progress);

      previous = progress.along;
      if (due !== null) {
        said.add(due.id);
      }
    }

    expect([...said]).toEqual([0, 1, 3, 4]);
  });
});
