import { describe, expect, it } from "vite-plus/test";

import { NAVIGATION_INSTRUCTION_KEYS, stepInstruction } from "./instructions.js";
import { NAVIGATION_MANEUVERS } from "./steps.js";
import type { ManeuverType } from "./types.js";

describe("stepInstruction", () => {
  it.each(NAVIGATION_MANEUVERS)(
    "says %s with its own key onto a named way, and its Plain twin",
    (maneuver) => {
      expect(stepInstruction({ exitNumber: null, maneuver, name: "Rue X" })).toEqual({
        arguments: { name: "Rue X" },
        key: maneuver,
      });
      expect(stepInstruction({ exitNumber: null, maneuver, name: null })).toEqual({
        arguments: {},
        key: `${maneuver}Plain`,
      });
    },
  );

  it("reads an empty name and a dash as no way named", () => {
    expect(stepInstruction({ exitNumber: null, maneuver: "turn-left", name: "" }).key).toBe(
      "turn-leftPlain",
    );
    expect(stepInstruction({ exitNumber: null, maneuver: "turn-left", name: "-" }).key).toBe(
      "turn-leftPlain",
    );
  });

  it.each(["enter-roundabout", "exit-roundabout"] as const)(
    "says the exit of a roundabout %s, with the name where one is named",
    (maneuver) => {
      expect(stepInstruction({ exitNumber: 2, maneuver, name: "Avenue Michel Croz" })).toEqual({
        arguments: { exit: 2, name: "Avenue Michel Croz" },
        key: "roundaboutExit",
      });
      expect(stepInstruction({ exitNumber: 3, maneuver, name: "-" })).toEqual({
        arguments: { exit: 3 },
        key: "roundaboutExitPlain",
      });
    },
  );

  it("names no exit of 0 or less, and no exit away from a roundabout", () => {
    expect(stepInstruction({ exitNumber: 0, maneuver: "enter-roundabout", name: "A" }).key).toBe(
      "enter-roundabout",
    );
    expect(stepInstruction({ exitNumber: -1, maneuver: "exit-roundabout", name: null }).key).toBe(
      "exit-roundaboutPlain",
    );
    expect(stepInstruction({ exitNumber: 2, maneuver: "turn-right", name: "A" }).key).toBe(
      "turn-right",
    );
  });

  it("says a maneuver outside the vocabulary as unknown", () => {
    // A value the wire may carry and the vocabulary does not name, which is what is tested.
    const merge = "merge" as ManeuverType;

    expect(stepInstruction({ exitNumber: null, maneuver: merge, name: "A" })).toEqual({
      arguments: { name: "A" },
      key: "unknown",
    });
  });
});

describe("NAVIGATION_INSTRUCTION_KEYS", () => {
  it("is every key an instruction is said with, once each", () => {
    const answered = new Set(
      NAVIGATION_MANEUVERS.flatMap((maneuver) => [
        stepInstruction({ exitNumber: null, maneuver, name: "A" }).key,
        stepInstruction({ exitNumber: null, maneuver, name: null }).key,
      ]),
    );
    answered.add(stepInstruction({ exitNumber: 1, maneuver: "enter-roundabout", name: "A" }).key);
    answered.add(stepInstruction({ exitNumber: 1, maneuver: "enter-roundabout", name: null }).key);

    expect(new Set(NAVIGATION_INSTRUCTION_KEYS)).toEqual(answered);
    expect(NAVIGATION_INSTRUCTION_KEYS).toHaveLength(answered.size);
  });
});

describe("stepInstruction saying a waypoint", () => {
  it("says a waypoint the route passes by its name, and plain where it has none", () => {
    // The maneuver no surface writes: an itinerary's route says the waypoint each segment but the
    // last arrives at, so a traveller is told an arrival only where the route ends.
    expect(
      stepInstruction({ exitNumber: null, maneuver: "waypoint", name: "Refuge de Bellachat" }),
    ).toEqual({ arguments: { name: "Refuge de Bellachat" }, key: "waypoint" });
    expect(stepInstruction({ exitNumber: null, maneuver: "waypoint", name: null })).toEqual({
      arguments: {},
      key: "waypointPlain",
    });
  });

  it("holds the waypoint's two keys among every key an instruction is said with", () => {
    expect(NAVIGATION_INSTRUCTION_KEYS).toEqual(
      expect.arrayContaining(["waypoint", "waypointPlain"]),
    );
  });
});
