import { expect, test } from "vite-plus/test";
import type { z } from "zod";

import {
  cameraPlanGenerators,
  generateSmartPlan,
  neutralDirectorPlan,
  type RouteGeometry,
  resolveCameraTrack,
  videoPresets,
} from "@mountaya/elements/camera";
import type { UnitLength, UnitPace, UnitSlope, UnitTemperature } from "@mountaya/elements/units";

import type { ViewerPreferences } from "./bus/rules/types.js";
import { overlaySampleResultSchema } from "./map/rules/terrainReading.js";
import type { unitTemperatureSchema } from "./search/rules/params.js";
import { cameraPlanSchema, videoPresetSchema } from "./video/contracts/cameraSchemas.js";

/**
 * Where a vocabulary and the schema over it are asserted to still agree.
 *
 * The split between the two packages puts a closed vocabulary in `@mountaya/elements` (as an
 * `as const` tuple or a plain interface) and the zod schema over it HERE, because a value is
 * untrusted exactly once, at a tool seam, and the seam is the studio's. That keeps zod out of a
 * package a Dart port has to mirror, and it is the right split.
 *
 * It also creates the one failure the split can have: two declarations of the same set, free to
 * drift. A generator down there can start emitting a shot the schema up here rejects, and neither
 * package's own suite would notice: the generator's tests pass because the plan is well-formed,
 * and the schema's tests pass because the fixtures are written to it.
 *
 * So the assertions live in the package that can see BOTH. An elements suite that reached across
 * the boundary for a schema would make `@mountaya/elements` depend on the package that depends
 * on it, a task graph the runner refuses.
 */

/** A degenerate itinerary whose two points are identical, so every length is zero. */
const degenerate: RouteGeometry = {
  line: [
    [5, 5],
    [5, 5],
  ],
};

/** An equator-aligned itinerary: every point has latitude 0, so a centre is easy to read. */
const equator: RouteGeometry = {
  line: [
    [0, 0],
    [1, 0],
    [2, 0],
    [3, 0],
    [4, 0],
  ],
};

const params = { targetDurationMs: 20_000 };

test("generateSmartPlan produces a schema-valid plan with shots on the itinerary", () => {
  const plan = generateSmartPlan(equator, params);

  expect(() => cameraPlanSchema.parse(plan)).not.toThrow();
  expect(plan.mode).toBe("smart");
  expect(plan.shots.length).toBeGreaterThan(1);
  for (const shot of plan.shots) {
    expect(shot.at).toBeGreaterThanOrEqual(0);
    expect(shot.at).toBeLessThanOrEqual(1);
  }
});

test("every generator emits a plan the schema accepts, even for a degenerate itinerary", () => {
  // The whole generator registry rather than one of them, because a generator added down there
  // is exactly the case this file exists to catch: it would ship with its own passing suite and
  // no one asking whether the schema takes what it emits.
  for (const generate of Object.values(cameraPlanGenerators)) {
    expect(() => {
      const plan = generate(degenerate, params);
      cameraPlanSchema.parse(plan);
      resolveCameraTrack(plan, degenerate);
    }).not.toThrow();
  }
});

test("neutralDirectorPlan seeds an empty director plan that round-trips the schema", () => {
  const plan = neutralDirectorPlan(params);

  expect(plan.mode).toBe("director");
  expect(plan.shots).toEqual([]);
  expect(() => cameraPlanSchema.parse(plan)).not.toThrow();
});

test("the preset enum carries the three platform members plus custom", () => {
  expect(new Set(videoPresetSchema.options)).toEqual(
    new Set(["vertical", "widescreen", "square", "custom"]),
  );
  // videoPresets is keyed by every non-custom member, so the keys track the enum.
  expect(new Set(Object.keys(videoPresets))).toEqual(new Set(["vertical", "widescreen", "square"]));
});

test("overlaySampleResultSchema accepts a partial readout with only the fields that were present", () => {
  // The schema is fully optional so the context-menu tool can drop a missing field without the
  // result being rejected. A bare elevation-only readout parses cleanly.
  const parsed = overlaySampleResultSchema.parse({ elevation: 2143 });

  expect(parsed.elevation).toBe(2143);
  expect(parsed.slope).toBeUndefined();
  expect(parsed.aspect).toBeUndefined();
});

/** Equals is mutual assignability, which is what a vocabulary twin has to satisfy. */
type Equals<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

const expectTrue = <T extends true>(): T => true as T;

/**
 * The viewer seam spells the unit vocabulary the same way the formatters do.
 *
 * `bus/rules/types.ts` imports nothing but zod and one erased type of the client, and that leaf
 * property is why the bus vocabulary can be published on its own, so `ViewerPreferences` writes
 * its four short unions out rather than reaching for the schemas. Written out means free to
 * drift, and this is the pin.
 *
 * `language` is absent on purpose: the seam types it as a BCP 47 tag, wider than
 * `languageSchema`, because a host's viewer may read in a language this package does not
 * translate. Widening is safe in that one direction only (the host parses the tag on the way
 * into its own store), and pinning it would forbid exactly the case it exists for.
 */
test("the viewer seam spells the unit vocabulary the same way", () => {
  expectTrue<Equals<UnitLength, NonNullable<ViewerPreferences["length"]>>>();
  expectTrue<Equals<UnitPace, NonNullable<ViewerPreferences["pace"]>>>();
  expectTrue<Equals<UnitSlope, NonNullable<ViewerPreferences["slope"]>>>();
  expectTrue<
    Equals<z.infer<typeof unitTemperatureSchema>, NonNullable<ViewerPreferences["temperature"]>>
  >();
  // And the published tuple the schema derives from, which is the side that would drift
  // if the schema were written back out as a literal.
  expectTrue<Equals<UnitTemperature, NonNullable<ViewerPreferences["temperature"]>>>();

  expect(true).toBe(true);
});
