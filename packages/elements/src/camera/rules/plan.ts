/**
 * The artifact a recording is built from, as a value rather than as a parse result.
 *
 * A camera plan is composed by a generator, retimed by a control, rewritten by an agent and
 * walked by the resolver sixty times a second. Only the first of those is a boundary, and only a
 * boundary needs validation, so the SHAPE lives here, where anything can compose one, and the
 * schemas that validate a plan arriving from outside live in `@mountaya/studio`.
 *
 * That split is what lets `./camera` be renderer-free AND zod-free: a consumer building their own
 * flythrough over their own GeoJSON gets the same plan shape, the same resolver and the same
 * maths as Mountaya's studio, and pays for none of the studio.
 *
 * Every type here is declared rather than inferred with `z.infer<typeof …Schema>`, so this
 * entry composes without a schema library. The schemas keep their bounds (the `0..1` on a
 * shot's progress, the `20..120 s` on a duration) and are pinned to these declarations with
 * `satisfies`, so a schema that drifts from the shape fails to compile rather than validating
 * something nothing can hold.
 */

import { MountayaElementsError } from "../../errors/rules/errors.js";
import {
  CAMERA_FPS,
  type CameraAspect,
  type CameraBearingMode,
  type CameraFps,
  type CameraMode,
  type CameraOutputFormat,
  type CameraResolution,
  type Quality,
  type VideoPreset,
} from "./vocabulary.js";

/**
 * CameraShot is one keyframe in a camera plan, anchored by progress along the itinerary (`at` in
 * 0..1) rather than by wall-clock, so retiming a plan never invalidates its shots.
 *
 * `pitchDeg` (0..85, MapLibre's tilt ceiling) and `zoom` (0..22) frame the view; `bearingMode`
 * picks how the heading is chosen and `bearingDeg` supplies the explicit value when the mode is
 * `value`; `holdMs` pauses the camera at the shot for an intro or outro beat; `speedScale`
 * retimes the leg leading into the shot (>1 faster, <1 slower) while preserving relative pacing;
 * `id` is a stable handle so a camera-edit tool can target one shot.
 */
export interface CameraShot {
  at: number;
  bearingDeg?: number | undefined;
  bearingMode: CameraBearingMode;
  holdMs: number;
  id: string;
  pitchDeg: number;
  speedScale: number;
  zoom: number;
}

/**
 * CameraOutput is the encoder configuration a recording targets: the frame `aspect` the wizard
 * map is framed to, an optional `bitrateMbps` override (absent lets the encoder pick the
 * resolution's default), the container `format`, the `fps`, the vertical `resolution`, the
 * `preset` the output was seeded from, and the `quality` tier the Custom matrix derives its
 * bitrate from.
 */
export interface CameraOutput {
  aspect: CameraAspect;
  bitrateMbps?: number | undefined;
  format: CameraOutputFormat;
  fps: CameraFps;
  preset: VideoPreset;
  quality: Quality;
  resolution: CameraResolution;
}

/**
 * CameraPlan is the single shared artifact a recording is built from: the `mode` it was authored
 * in, the encoder `output`, the `shots` keyframe list, the `targetDurationMs` the whole flight
 * runs for, and a `version` literal so a future shape change is detectable.
 *
 * **`shots` is kept sorted ascending by `at` as an invariant** (see {@link insertShotSorted}),
 * so the resolver can walk it without re-sorting per frame.
 */
export interface CameraPlan {
  mode: CameraMode;
  output: CameraOutput;
  shots: CameraShot[];
  targetDurationMs: number;
  version: 1;
}

/**
 * RouteGeometry is the flattened path a camera plan resolves against: the `line` as ordered
 * `[lng, lat]` pairs (at least two, so a flight has a direction) and the optional matching
 * `elevations` in meters, one per line vertex, absent for a 2D itinerary.
 *
 * The "at least two" bound is a fact about a valid route and cannot be said in a type, so it is
 * said by the schema at the boundary where a route arrives.
 *
 * Every vertex names a place. The preset generators, `resolveCameraTrack`,
 * `resolveRouteMarkers` and `resolveProfileSamples` refuse a route holding a longitude or a
 * latitude that is no finite number, naming the vertex, and `itineraryToRouteGeometry` leaves
 * such a vertex out of the route it builds.
 */
export interface RouteGeometry {
  elevations?: number[] | undefined;
  /**
   * The index in `line` of each vertex a line starts on after the first, ascending: where the
   * route was flattened from several lines, the legs that join them.
   *
   * The camera flies the leg that reaches such a vertex, and it is ground nobody covers: the
   * itinerary's distance axis, which a profile's points, bands and spans stand on, charges
   * nothing for it. `resolveProfileSamples` reads each frame's distance on that axis, with the
   * jumps the flight has crossed left out, so the readout stays on the curve it is drawn over.
   * `itineraryToRouteGeometry` states them. A route built by hand states them wherever its
   * line joins two lines of an itinerary, and leaves the member out for one continuous line.
   *
   * An entry that names no leg of the line (below 1, at or past the line's length, or no whole
   * number) is read as no jump.
   *
   * @default undefined, read as a route flown along one continuous line.
   */
  jumps?: number[] | undefined;
  line: [number, number][];
}

/**
 * ShotCamera is the camera pose a keyframe holds: where it looks from, and how. The `[lng, lat]`
 * `center` to look at, the `zoom`, the `pitch` in degrees, and the `bearing` in degrees.
 *
 * The same four fields the package's published `Camera` carries, deliberately named apart rather
 * than shared. `Camera` is the map's CURRENT pose, read off a live renderer. This is a pose in a
 * PLAN, a value the director composes and interpolates between before any map exists. Both are
 * read-only: a changed pose is a new object, which is what lets a resolved track be shared
 * between its callers.
 */
export interface ShotCamera {
  readonly bearing: number;
  readonly center: [number, number];
  readonly pitch: number;
  readonly zoom: number;
}

/**
 * insertShotSorted returns a new shot list with `shot` inserted so the list stays sorted
 * ascending by `at`: the invariant {@link CameraPlan} documents and the resolver relies on.
 *
 * Ties keep the existing shot ahead of the inserted one (a stable insert), so adding a shot at
 * the same progress as another lands it immediately after. The input list is not mutated.
 */
export const insertShotSorted = (shots: readonly CameraShot[], shot: CameraShot): CameraShot[] => {
  const next = [...shots];
  let index = next.length;
  while (index > 0) {
    const previous = next[index - 1];
    if (previous && previous.at <= shot.at) {
      break;
    }

    index -= 1;
  }
  next.splice(index, 0, shot);

  return next;
};

/**
 * defaultCameraShot is what a keyframe holds when the author has said nothing about it.
 *
 * Its fields are here for the reason `defaultCameraOutput` is: `@mountaya/studio`'s
 * `cameraShotSchema` reads its `.default()` values from this object rather than restating them,
 * so a shot built in process and the same shot round-tripped through the schema are the same
 * shot. Two sets of defaults that agree are one set of defaults and one silent way to diverge.
 *
 * `at`, `id`, `pitchDeg` and `zoom` are deliberately absent: a keyframe with no position on the
 * route and no altitude is not a keyframe with defaults, it is a keyframe the caller forgot to
 * place.
 */
export const defaultCameraShot: Pick<CameraShot, "bearingMode" | "holdMs" | "speedScale"> = {
  bearingMode: "follow",
  holdMs: 0,
  speedScale: 1,
};

/**
 * defaultCameraOutput is what a fresh plan encodes at, and the single source for it.
 *
 * It matches `videoPresets.vertical`: a fresh plan opens vertical-first (9:16, 1080p H.264
 * 30 fps), so the wizard's checked preset and the framed aspect agree from the first frame
 * rather than the preset disagreeing with the framing. `bitrateMbps` is left absent so the
 * encoder picks the resolution's default, which IS the Vertical template's bitrate: a default
 * recording encodes at the preset's rate without a literal being restated here.
 *
 * `@mountaya/studio`'s `cameraOutputSchema` reads its `.default()` values from this object
 * rather than restating them. Two sets of defaults that agree today are two sets of defaults,
 * and the way they diverge is silent: a plan built in process and the same plan round-tripped
 * through a parse stop being the same plan.
 */
export const defaultCameraOutput: CameraOutput = {
  aspect: "9:16",
  format: "mp4",
  fps: 30,
  preset: "vertical",
  quality: "high",
  resolution: "1080p",
};

/** DEFAULT_TARGET_DURATION_MS is how long a flight runs for until something retimes it. */
export const DEFAULT_TARGET_DURATION_MS = 20_000;

/** PlanRefuser throws for one member of a plan, stating the value it holds and what to pass. */
type PlanRefuser = (member: string, value: unknown, expected: string) => never;

/**
 * refuseUnplannableShot throws for a shot holding a number the resolver cannot read.
 *
 * A progress, a pitch, a zoom or a bearing outside its range is taken as it is: the resolver holds
 * each to its range where it resolves a pose. What is refused is what it has no answer for: a
 * value that is no finite number, a hold below zero, and a speed scale that is zero or negative,
 * since a leg's share of the flight is divided by it.
 */
const refuseUnplannableShot = (shot: CameraShot, index: number, refuse: PlanRefuser): void => {
  const member = (name: string): string => `shots[${index}].${name}`;

  if (!Number.isFinite(shot.at)) {
    refuse(member("at"), shot.at, "a finite progress along the route, from 0 to 1");
  }

  if (!Number.isFinite(shot.holdMs) || shot.holdMs < 0) {
    refuse(member("holdMs"), shot.holdMs, "a finite number of milliseconds, 0 or more");
  }

  if (!Number.isFinite(shot.speedScale) || shot.speedScale <= 0) {
    refuse(member("speedScale"), shot.speedScale, "a finite number above 0");
  }

  if (!Number.isFinite(shot.pitchDeg)) {
    refuse(member("pitchDeg"), shot.pitchDeg, "a finite number of degrees");
  }

  if (!Number.isFinite(shot.zoom)) {
    refuse(member("zoom"), shot.zoom, "a finite zoom level");
  }

  if (shot.bearingDeg !== undefined && !Number.isFinite(shot.bearingDeg)) {
    refuse(member("bearingDeg"), shot.bearingDeg, "a finite number of degrees, or omit it");
  }
};

/**
 * refuseUnplannablePlan throws for a plan holding a member no flight can be planned with, naming
 * it.
 *
 * The one statement of what a plan must hold, read by `createCameraPlan` as it builds one and by
 * `VideoFlightEngine` as it is handed one, so a plan built in process and one read back from
 * storage are held to the same bounds. It holds no range a schema states: a progress, a pitch, a
 * zoom or a bearing outside its range is taken as it is, because the resolver holds each to its
 * range. What is refused sizes the frame grid, divides a leg's time or reaches the encoder: read
 * on, it surfaces as an allocation that throws a `RangeError`, a flight of `NaN` poses or a
 * file no player opens, far from the call that wrote it.
 *
 * @param operation The published function or class the plan was handed to, which the refusal
 * names.
 * @param plan The plan, whole. It is read as a caller the compiler does not check may have
 * written it.
 * @param parameter The name the caller takes the plan as, written before each member
 * (`plan.shots[1].at`). Left out where the plan's members are the caller's own, as
 * `createCameraPlan`'s are: the refusal of `output`, of `shots` or of `targetDurationMs` then
 * offers the default the builder fills in, where a plan handed over whole is answered with the
 * builder that states one.
 * @throws {MountayaElementsError} Naming the plan, when it is no object (`null`, `undefined` or
 * a list). Naming the member, when `output` is no object, `shots` no array or an entry of
 * `shots` no object (a list counts as none), when `version` is not 1, when
 * `targetDurationMs` is not a finite number above 0, when `output.fps` is not one of
 * {@link CAMERA_FPS}, when a stated `output.bitrateMbps` is not a finite number above 0, or when
 * a shot holds a number that is not finite, a `holdMs` below 0 or a `speedScale` at or below 0.
 */
export const refuseUnplannablePlan = (
  operation: string,
  plan: CameraPlan,
  parameter?: string,
): void => {
  // Asked first, since every member is read off the plan: one read back from a key never
  // written is `null`, which has none to read.
  const whole: unknown = plan;
  if (typeof whole !== "object" || whole === null || Array.isArray(whole)) {
    const shown = Array.isArray(whole) ? "a list" : String(whole);

    throw new MountayaElementsError(
      `${operation}: ${parameter ?? "plan"} is ${shown}; pass a plan, as createCameraPlan ` +
        "builds one.",
    );
  }

  const path = parameter === undefined ? "" : `${parameter}.`;
  // The builder is the caller where no parameter is named, and a part it is not handed has a
  // default. A plan handed over whole has none to offer.
  const builds = parameter === undefined;
  const refuse: PlanRefuser = (member, value, expected) => {
    throw new MountayaElementsError(
      `${operation}: ${path}${member} is ${String(value)}; pass ${expected}.`,
    );
  };

  // Widened before they are read: each member's declared type is the set this check holds it to.
  // The two containers come first, since every other member is read off one of them.
  const output: unknown = plan.output;
  const shots: unknown = plan.shots;
  if (typeof output !== "object" || output === null) {
    refuse(
      "output",
      output,
      builds
        ? "the output a plan records to as an object, or omit it for the default output"
        : "the output a plan records to, as createCameraPlan builds one",
    );
  }

  if (!Array.isArray(shots)) {
    refuse(
      "shots",
      shots,
      builds
        ? "the plan's shots as an array, or omit it for no shots"
        : "the plan's shots as an array, as createCameraPlan builds one",
    );
  }

  const version: number = plan.version;
  if (version !== 1) {
    refuse("version", version, "a version 1 plan, as createCameraPlan builds one");
  }

  const { targetDurationMs } = plan;
  if (!Number.isFinite(targetDurationMs) || targetDurationMs <= 0) {
    refuse(
      "targetDurationMs",
      targetDurationMs,
      builds
        ? `a finite number of milliseconds above 0, or omit it for ${DEFAULT_TARGET_DURATION_MS}`
        : "a finite number of milliseconds above 0",
    );
  }

  const fps: number = plan.output.fps;
  if (!CAMERA_FPS.some((rate) => rate === fps)) {
    refuse("output.fps", fps, `one of ${CAMERA_FPS.join(", ")}`);
  }

  const { bitrateMbps } = plan.output;
  if (bitrateMbps !== undefined && (!Number.isFinite(bitrateMbps) || bitrateMbps <= 0)) {
    refuse(
      "output.bitrateMbps",
      bitrateMbps,
      "a finite number of megabits per second above 0, or omit it for the resolution's default",
    );
  }

  for (const [index, shot] of plan.shots.entries()) {
    // An entry is asked whether it is a shot at all before a member is read off it: `null` has
    // none to read, and a string or a list answers `at` with a method.
    const entry: unknown = shot;
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      refuse(
        `shots[${index}]`,
        entry,
        "a shot, an object that states at, pitchDeg and zoom over defaultCameraShot",
      );
    }

    refuseUnplannableShot(shot, index, refuse);
  }
};

/**
 * refuseUnplannableRoute throws for a route holding a vertex that names no place: one whose
 * longitude or latitude is no finite number.
 *
 * A route's length is summed over its vertices and every pose is read off that length, so one
 * such vertex turns the whole flight into `NaN` poses, far from the call that wrote it. A route
 * read off an itinerary never holds one, since `itineraryToRouteGeometry` leaves it out. A route
 * the caller builds is refused where it is handed in.
 *
 * @param operation The published function the route was handed to, which the refusal names.
 * @param route The route as the caller wrote it.
 * @throws {MountayaElementsError} Naming the first such vertex as `itinerary.line[index]`, the
 * parameter every one of those functions takes the route as.
 */
export const refuseUnplannableRoute = (operation: string, route: RouteGeometry): void => {
  for (let index = 0; index < route.line.length; index += 1) {
    const vertex = route.line[index];
    if (vertex !== undefined && !(Number.isFinite(vertex[0]) && Number.isFinite(vertex[1]))) {
      throw new MountayaElementsError(
        `${operation}: itinerary.line[${index}] is [${String(vertex[0])}, ${String(vertex[1])}]; pass a finite longitude and latitude for every vertex, or build the route with itineraryToRouteGeometry, which leaves out a vertex that names no place.`,
      );
    }
  }
};

/**
 * CameraPlanInput is what {@link createCameraPlan} assembles a plan from: the mode, and whichever
 * of the other parts the caller states.
 *
 * Every optional part is written `| undefined`, so a caller compiling with
 * `exactOptionalPropertyTypes` forwards a setting it may not hold
 * (`targetDurationMs: settings.targetDurationMs`) and the default stands in for it.
 */
export interface CameraPlanInput {
  /** The mode the plan is authored in. */
  mode: CameraMode;
  /**
   * The encoder configuration the recording targets.
   *
   * @default A copy of {@link defaultCameraOutput}.
   */
  output?: CameraOutput | undefined;
  /**
   * The keyframes, ascending by `at`.
   *
   * @default An empty list.
   */
  shots?: CameraShot[] | undefined;
  /**
   * How long the whole flight runs for, in milliseconds.
   *
   * @default {@link DEFAULT_TARGET_DURATION_MS}
   */
  targetDurationMs?: number | undefined;
  /**
   * Taken so a plan can be handed back whole, and never read: the plan answered is version 1.
   *
   * @default 1
   */
  version?: 1 | undefined;
}

/**
 * createCameraPlan assembles a plan from the parts a generator produces, filling the rest.
 *
 * Reaching for `cameraPlanSchema.parse()` to do this works and costs more than it looks: a zod
 * parse is a VALIDATION boundary, and these values were built in process moments earlier by the
 * code calling it. It would mean `./camera` could not be composed without a schema library, and
 * it would make "apply the defaults" and "check untrusted input" the same call, so neither
 * could change without the other.
 *
 * Untrusted input still parses. This is for the other case, which is most of them.
 *
 * It holds no range a schema states, and it does refuse the numbers no flight can be planned
 * with ({@link refuseUnplannablePlan}), because each one sizes the frame grid or divides a leg's
 * time: read on, it surfaces as an allocation that throws a `RangeError` or as a flight of `NaN`
 * poses, far from the call that wrote it.
 *
 * @param plan The mode, and whichever of the output, the shots and the target duration the
 * caller states.
 * @returns The plan, with `output` a copy of {@link defaultCameraOutput}, `shots` empty and
 * `targetDurationMs` at {@link DEFAULT_TARGET_DURATION_MS} where the caller states none, and
 * `version` 1.
 * @throws {MountayaElementsError} Naming the member, when `output` is no object, `shots` no
 * array or an entry of `shots` no object, when `targetDurationMs` is not a finite number above
 * 0, when `output.fps` is not one of {@link CAMERA_FPS}, when a stated `output.bitrateMbps` is
 * not a finite number above 0, or when a shot holds a number that is not finite, a `holdMs`
 * below 0 or a `speedScale` at or below 0.
 *
 * @example
 * ```ts
 * import { createCameraPlan } from "@mountaya/elements/camera";
 *
 * const plan = createCameraPlan({ mode: "director", targetDurationMs: 45_000 });
 * ```
 */
export const createCameraPlan = (plan: CameraPlanInput): CameraPlan => {
  const built: CameraPlan = {
    mode: plan.mode,
    output: plan.output ?? { ...defaultCameraOutput },
    shots: plan.shots ?? [],
    targetDurationMs: plan.targetDurationMs ?? DEFAULT_TARGET_DURATION_MS,
    version: 1,
  };

  refuseUnplannablePlan("createCameraPlan", built);

  return built;
};
