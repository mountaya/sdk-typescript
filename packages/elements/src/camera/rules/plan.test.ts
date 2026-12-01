import { describe, expect, expectTypeOf, test } from "vite-plus/test";

import { MountayaElementsError } from "../../errors/rules/errors.js";
import {
  type CameraOutput,
  type CameraPlan,
  type CameraPlanInput,
  type CameraShot,
  createCameraPlan,
  DEFAULT_TARGET_DURATION_MS,
  defaultCameraOutput,
  defaultCameraShot,
  insertShotSorted,
} from "./plan.js";
import { CAMERA_FPS } from "./vocabulary.js";

/** shot builds a keyframe at a progress, overriding only what a case needs. */
const shot = (at: number, overrides: Partial<CameraShot> = {}): CameraShot => ({
  ...defaultCameraShot,
  at,
  id: `shot-${at}`,
  pitchDeg: 60,
  zoom: 13,
  ...overrides,
});

/**
 * outputAt builds an output at a frame rate the compiler does not hold to the vocabulary, as a
 * plan composed in JavaScript or read back from storage arrives: the declared type is the set
 * the constructor holds the rate to at run time.
 */
const outputAt = (fps: number): CameraOutput => Object.assign({ ...defaultCameraOutput }, { fps });

/**
 * unchecked builds a plan's input from parts the compiler does not hold to their types, as a
 * caller writing JavaScript hands them over.
 */
const unchecked = (parts: object): CameraPlanInput =>
  Object.assign({ mode: "director" as const }, parts);

describe("insertShotSorted", () => {
  test("keeps the list ascending by progress", () => {
    const shots = insertShotSorted([shot(0), shot(0.5), shot(1)], shot(0.25));

    expect(shots.map(({ at }) => at)).toEqual([0, 0.25, 0.5, 1]);
  });

  test("lands a shot at an existing progress after the shot already there", () => {
    const first = shot(0.5, { id: "first" });
    const second = shot(0.5, { id: "second" });

    expect(insertShotSorted([shot(0), first, shot(1)], second).map(({ id }) => id)).toEqual([
      "shot-0",
      "first",
      "second",
      "shot-1",
    ]);
  });

  test("inserts into an empty list, before the first shot and after the last", () => {
    expect(insertShotSorted([], shot(0.5)).map(({ at }) => at)).toEqual([0.5]);
    expect(insertShotSorted([shot(0.5)], shot(0)).map(({ at }) => at)).toEqual([0, 0.5]);
    expect(insertShotSorted([shot(0.5)], shot(1)).map(({ at }) => at)).toEqual([0.5, 1]);
  });

  test("leaves the list it is handed as it was", () => {
    const shots = [shot(0), shot(1)];
    const next = insertShotSorted(shots, shot(0.5));

    expect(shots.map(({ at }) => at)).toEqual([0, 1]);
    expect(next).not.toBe(shots);
  });
});

describe("createCameraPlan", () => {
  test("fills what the caller leaves out", () => {
    const plan = createCameraPlan({ mode: "director" });

    expect(plan).toEqual({
      mode: "director",
      output: defaultCameraOutput,
      shots: [],
      targetDurationMs: DEFAULT_TARGET_DURATION_MS,
      version: 1,
    });
  });

  test("takes a named input whose every optional part may be forwarded as undefined", () => {
    // What a caller under `exactOptionalPropertyTypes` writes when it forwards settings it may
    // not hold: each part is stated, and each may be undefined.
    const settings: { output?: CameraOutput; shots?: CameraShot[]; targetDurationMs?: number } = {};
    const input: CameraPlanInput = {
      mode: "director",
      output: settings.output,
      shots: settings.shots,
      targetDurationMs: settings.targetDurationMs,
      version: undefined,
    };

    expect(createCameraPlan(input)).toEqual({
      mode: "director",
      output: defaultCameraOutput,
      shots: [],
      targetDurationMs: DEFAULT_TARGET_DURATION_MS,
      version: 1,
    });
    expectTypeOf(createCameraPlan).parameter(0).toEqualTypeOf<CameraPlanInput>();
    // Each optional part states `undefined` in its own declaration, which is what the flag reads.
    expectTypeOf<CameraPlanInput["output"]>().toEqualTypeOf<CameraOutput | undefined>();
    expectTypeOf<CameraPlanInput["shots"]>().toEqualTypeOf<CameraShot[] | undefined>();
    expectTypeOf<CameraPlanInput["targetDurationMs"]>().toEqualTypeOf<number | undefined>();
  });

  test("answers version 1 whatever a plan handed back whole states", () => {
    const stored: CameraPlan = createCameraPlan({ mode: "smart", targetDurationMs: 30_000 });

    expect(createCameraPlan(stored)).toEqual(stored);
    expect(createCameraPlan({ ...stored, targetDurationMs: 45_000 }).version).toBe(1);
  });

  test("hands each plan an output of its own", () => {
    // The default is one object: a plan that aliased it would let an edit of one plan's output
    // move every plan built after it.
    const first = createCameraPlan({ mode: "smart" });
    const second = createCameraPlan({ mode: "smart" });

    expect(first.output).not.toBe(defaultCameraOutput);
    expect(first.output).not.toBe(second.output);
  });

  test("keeps the parts it is handed", () => {
    const output: CameraOutput = { ...defaultCameraOutput, bitrateMbps: 12, fps: 60 };
    const shots = [shot(0), shot(1, { bearingDeg: 90, bearingMode: "value", holdMs: 800 })];
    const plan = createCameraPlan({ mode: "cinematic", output, shots, targetDurationMs: 45_000 });

    expect(plan.output).toBe(output);
    expect(plan.shots).toBe(shots);
    expect(plan.targetDurationMs).toBe(45_000);
  });

  test.each([
    ["NaN", Number.NaN],
    ["a negative", -20_000],
    ["zero", 0],
    ["an infinity", Number.POSITIVE_INFINITY],
  ])("refuses a target duration of %s by name", (_label, targetDurationMs) => {
    const build = (): unknown => createCameraPlan({ mode: "smart", targetDurationMs });

    expect(build).toThrow(MountayaElementsError);
    expect(build).toThrow(
      `createCameraPlan: targetDurationMs is ${String(targetDurationMs)}; pass a finite number ` +
        `of milliseconds above 0, or omit it for ${DEFAULT_TARGET_DURATION_MS}.`,
    );
  });

  test.each([
    ["NaN", Number.NaN],
    ["a negative", -30],
    ["an infinity", Number.POSITIVE_INFINITY],
    ["a rate no encoder is offered", 25],
  ])("refuses a frame rate of %s by name", (_label, fps) => {
    const build = (): unknown => createCameraPlan({ mode: "smart", output: outputAt(fps) });

    expect(build).toThrow(MountayaElementsError);
    expect(build).toThrow(
      `createCameraPlan: output.fps is ${String(fps)}; pass one of ${CAMERA_FPS.join(", ")}.`,
    );
  });

  test.each([
    ["NaN", Number.NaN],
    ["a negative", -8],
    ["zero", 0],
    ["an infinity", Number.POSITIVE_INFINITY],
  ])("refuses a bitrate of %s by name", (_label, bitrateMbps) => {
    const build = (): unknown =>
      createCameraPlan({ mode: "smart", output: { ...defaultCameraOutput, bitrateMbps } });

    expect(build).toThrow(MountayaElementsError);
    expect(build).toThrow(
      `createCameraPlan: output.bitrateMbps is ${String(bitrateMbps)}; pass a finite number of ` +
        "megabits per second above 0, or omit it for the resolution's default.",
    );
  });

  test.each([
    ["at", Number.NaN, "a finite progress along the route, from 0 to 1"],
    ["at", Number.POSITIVE_INFINITY, "a finite progress along the route, from 0 to 1"],
    ["holdMs", Number.NaN, "a finite number of milliseconds, 0 or more"],
    ["holdMs", -500, "a finite number of milliseconds, 0 or more"],
    ["holdMs", Number.POSITIVE_INFINITY, "a finite number of milliseconds, 0 or more"],
    ["speedScale", Number.NaN, "a finite number above 0"],
    ["speedScale", 0, "a finite number above 0"],
    ["speedScale", -1, "a finite number above 0"],
    ["speedScale", Number.POSITIVE_INFINITY, "a finite number above 0"],
    ["pitchDeg", Number.NaN, "a finite number of degrees"],
    ["pitchDeg", Number.NEGATIVE_INFINITY, "a finite number of degrees"],
    ["zoom", Number.NaN, "a finite zoom level"],
    ["zoom", Number.POSITIVE_INFINITY, "a finite zoom level"],
    ["bearingDeg", Number.NaN, "a finite number of degrees, or omit it"],
    ["bearingDeg", Number.POSITIVE_INFINITY, "a finite number of degrees, or omit it"],
  ] as const)("refuses a shot whose %s is %s by name", (member, value, expected) => {
    const build = (): unknown =>
      createCameraPlan({
        mode: "director",
        shots: [shot(0), shot(0.5, { [member]: value }), shot(1)],
      });

    expect(build).toThrow(MountayaElementsError);
    expect(build).toThrow(
      `createCameraPlan: shots[1].${member} is ${String(value)}; pass ${expected}.`,
    );
  });

  test.each([
    ["shots", "none", "the plan's shots as an array, or omit it for no shots"],
    [
      "output",
      "mp4",
      "the output a plan records to as an object, or omit it for the default output",
    ],
  ] as const)(
    "refuses %s that is %o by name, in the package's own family, and offers its default",
    (member, value, expected) => {
      // What a caller the compiler does not check can pass. Read on, a member read off it is a
      // TypeError, outside the family. The builder is the caller here, so the refusal offers
      // what the builder fills in, and never the builder as the way to build the part.
      const build = (): unknown => createCameraPlan(unchecked({ [member]: value }));

      expect(build).toThrow(MountayaElementsError);
      expect(build).toThrow(`createCameraPlan: ${member} is ${String(value)}; pass ${expected}.`);
    },
  );

  test.each([
    ["null", null],
    ["undefined", undefined],
    ["a string", "summit"],
    ["a number", 0.5],
    ["a list", [0.5]],
  ])("refuses a shot that is %s by name, before a member is read off it", (_label, entry) => {
    // A member read off `null` is a TypeError, outside the family, and `at` read off a string
    // or a list is a method of each: the refusal would name `shots[1].at` and print a function.
    const build = (): unknown => createCameraPlan(unchecked({ shots: [shot(0), entry, shot(1)] }));

    expect(build).toThrow(MountayaElementsError);
    expect(build).toThrow(
      `createCameraPlan: shots[1] is ${String(entry)}; pass a shot, an object that states at, ` +
        "pitchDeg and zoom over defaultCameraShot.",
    );
  });

  test("takes a value the resolver clamps for itself", () => {
    // A progress, a pitch or a zoom outside its range is held to the range where a pose is
    // resolved, so a plan stating one is a plan a flight can still be planned with.
    const plan = createCameraPlan({
      mode: "director",
      shots: [shot(-0.2, { pitchDeg: 120, zoom: 30 }), shot(1.4, { bearingDeg: 720 })],
    });

    expect(plan.shots.length).toBe(2);
  });
});
