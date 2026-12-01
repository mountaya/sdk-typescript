import { describe, expect, expectTypeOf, it } from "vite-plus/test";

import type { DataSchema, RestSchema } from "@mountaya/client";

import {
  MANEUVER_TYPES,
  maneuverOf,
  NAVIGATION_MANEUVERS,
  readDirectionsSteps,
  readItineraryDirectionsSteps,
  stepsTile,
  wayName,
} from "./steps.js";
import type { ManeuverType } from "./types.js";

/** A Data API step, as the wire carries it, from vertex `from` to vertex `to`. */
const dataStep = (
  from: number,
  to: number,
  type: string,
  name = "Route Blanche",
): DataSchema.DirectionsStep => ({
  distance: 450,
  duration: 300,
  exitNumber: null,
  fromIndex: from,
  name,
  toIndex: to,
  // A value the wire may carry and the generated union does not name, which is what is tested.
  type: type as DataSchema.ManeuverType,
});

/** A REST step, as the wire carries it, from vertex `from` to vertex `to`. */
const restStep = (
  from: number,
  to: number,
  type: string,
  name = "Route Blanche",
): RestSchema.ItineraryDirectionsStep => ({
  distance: 450,
  duration: 300,
  exit_number: null,
  from_index: from,
  name,
  to_index: to,
  // A value the wire may carry and the generated union does not name, which is what is tested.
  type: type as RestSchema.ManeuverType,
});

describe("the maneuver vocabulary", () => {
  it("is every member of the contract's REST ManeuverType a surface writes, and no other", () => {
    expectTypeOf<(typeof MANEUVER_TYPES)[number]>().toEqualTypeOf<RestSchema.ManeuverType>();
    expect(new Set(MANEUVER_TYPES).size).toBe(MANEUVER_TYPES.length);
  });

  it("says a step with every member of ManeuverType, the waypoint no surface writes included", () => {
    expectTypeOf<(typeof NAVIGATION_MANEUVERS)[number]>().toEqualTypeOf<ManeuverType>();
    expect(NAVIGATION_MANEUVERS).toEqual([...MANEUVER_TYPES, "waypoint"]);
  });

  it("reads a REST spelling as its member and any other spelling as unknown", () => {
    expect(maneuverOf("turn-left")).toBe("turn-left");
    expect(maneuverOf("unknown")).toBe("unknown");
    expect(maneuverOf("TURN_LEFT")).toBe("unknown");
    expect(maneuverOf("merge")).toBe("unknown");
    // A key every object inherits is no member.
    expect(maneuverOf("toString")).toBe("unknown");
  });
});

describe("wayName", () => {
  it("reads an empty name and a dash as no name, and keeps any other as written", () => {
    expect(wayName("")).toBeNull();
    expect(wayName("-")).toBeNull();
    expect(wayName(null)).toBeNull();
    expect(wayName(undefined)).toBeNull();
    expect(wayName(" - ")).toBe(" - ");
    expect(wayName("Route des Pèlerins")).toBe("Route des Pèlerins");
  });
});

describe("readDirectionsSteps", () => {
  it("reads every Data API member as its REST member", () => {
    const steps = MANEUVER_TYPES.map((member, index) =>
      dataStep(index, index + 1, member.toUpperCase().replaceAll("-", "_")),
    );
    const read = readDirectionsSteps(steps, MANEUVER_TYPES.length + 1);

    expect(read.refused).toBe(false);
    expect(read.steps.map((step) => step.maneuver)).toEqual([...MANEUVER_TYPES]);
  });

  it("reads REST's spelling on the Data API as unknown", () => {
    expect(readDirectionsSteps([dataStep(0, 1, "turn-left")], 2).steps[0]?.maneuver).toBe(
      "unknown",
    );
  });

  it("keeps the exit as sent, and reads an exit it does not state as none", () => {
    const roundabout = { ...dataStep(0, 1, "ENTER_ROUNDABOUT"), exitNumber: 2 };
    const { exitNumber: _omitted, ...stated } = dataStep(1, 2, "GOAL");
    const read = readDirectionsSteps([roundabout, stated], 3);

    expect(read.steps.map((step) => step.exitNumber)).toEqual([2, null]);
  });
});

describe("readItineraryDirectionsSteps", () => {
  it("reads the snake_case fields into the one vocabulary", () => {
    const read = readItineraryDirectionsSteps(
      [restStep(0, 1, "depart", "Route des Chavants"), restStep(1, 2, "goal", "-")],
      3,
    );

    expect(read).toEqual({
      refused: false,
      steps: [
        {
          distance: 450,
          duration: 300,
          exitNumber: null,
          fromIndex: 0,
          maneuver: "depart",
          name: "Route des Chavants",
          toIndex: 1,
        },
        {
          distance: 450,
          duration: 300,
          exitNumber: null,
          fromIndex: 1,
          maneuver: "goal",
          name: null,
          toIndex: 2,
        },
      ],
    });
  });

  it("reads a segment that sends no steps as none, and refuses nothing", () => {
    expect(readItineraryDirectionsSteps(null, 3)).toEqual({ refused: false, steps: [] });
  });

  it("reads the Data API's spelling on REST as unknown", () => {
    expect(readItineraryDirectionsSteps([restStep(0, 1, "TURN_LEFT")], 2).steps[0]?.maneuver).toBe(
      "unknown",
    );
  });
});

describe("a list that does not tile its route", () => {
  it.each([
    ["a step that ends before it starts", [restStep(0, 2, "depart"), restStep(2, 1, "goal")], 3],
    ["an index past the geometry", [restStep(0, 1, "depart"), restStep(1, 3, "goal")], 3],
    ["two steps that overlap", [restStep(0, 2, "depart"), restStep(1, 3, "goal")], 4],
    ["a stretch no step covers", [restStep(0, 1, "depart"), restStep(2, 3, "goal")], 4],
    ["steps that stop short", [restStep(0, 1, "depart"), restStep(1, 2, "goal")], 4],
    ["steps that start past vertex 0", [restStep(1, 2, "depart"), restStep(2, 3, "goal")], 4],
    ["an index that is no whole number", [restStep(0, 1.5, "depart"), restStep(1.5, 2, "goal")], 3],
  ])("is refused whole: %s", (_name, steps, count) => {
    expect(readItineraryDirectionsSteps(steps, count)).toEqual({ refused: true, steps: [] });
  });

  it("tiles where a step starts and ends on one vertex", () => {
    expect(stepsTile([{ fromIndex: 0, toIndex: 0 }], 1)).toBe(true);
    expect(
      stepsTile(
        [
          { fromIndex: 0, toIndex: 2 },
          { fromIndex: 2, toIndex: 2 },
        ],
        3,
      ),
    ).toBe(true);
  });

  it("is no list at all where it is empty", () => {
    expect(stepsTile([], 3)).toBe(false);
    expect(readDirectionsSteps([], 3)).toEqual({ refused: false, steps: [] });
  });
});

describe("a surface writing a waypoint", () => {
  it("reads as unknown, since no surface writes the maneuver an itinerary's route says", () => {
    const rest = readItineraryDirectionsSteps(
      [
        {
          distance: 900,
          duration: 600,
          exit_number: null,
          from_index: 0,
          name: "Refuge de Bellachat",
          to_index: 1,
          type: "waypoint" as RestSchema.ItineraryDirectionsStep["type"],
        },
      ],
      2,
    );

    expect(rest.steps[0]?.maneuver).toBe("unknown");
  });
});
