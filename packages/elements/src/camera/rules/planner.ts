import type { TerrainSampler } from "./clearance.js";
import type { CameraPlan, RouteGeometry, ShotCamera } from "./plan.js";
import type { ProfileSample, ProfileSource } from "./profileSamples.js";
import { resolveProfileSamples } from "./profileSamples.js";
import { resolveCameraTrack } from "./track.js";

/**
 * CameraPlanner is where a camera plan is turned into the per-frame arrays a preview flies and
 * a record composites.
 *
 * It wraps nothing a caller cannot do: the maths is in this entry point and runs inline. What a
 * host may need to decide differently is WHERE it runs. Resolving a flight is the heaviest
 * synchronous computation in the family: a spline, a timeline and a Gaussian over every frame,
 * which for a minute at 60 fps is thousands of frames, plus a DEM clearance solve per frame on
 * the record path. All of it happens on whichever thread calls it, and in a browser that is the
 * one painting the page.
 *
 * The planner makes the thread a host's decision without the code that flies a plan having to
 * know. It lives here rather than in `@mountaya/studio` because it touches only
 * `resolveCameraTrack` and `resolveProfileSamples`, both published from this entry: a consumer
 * building a flythrough over their own GeoJSON decides the thread without installing a studio.
 * What ships is {@link synchronousCameraPlanner}, which resolves on the calling thread, and
 * {@link measuredCameraPlanner}, which answers whether anything else is warranted.
 *
 * **Both methods are synchronous, and that is a deliberate limit rather than an oversight.** An
 * async planner would let a host move the work to a worker, and the record path could not use
 * it: `resolveTrack`'s clearance pass reads the DEM through a `TerrainSampler` that calls into
 * the live map, which exists on the main thread and cannot cross a worker boundary. A worker
 * implementation is therefore only ever possible for the sampler-free resolve, and making the
 * whole seam async to reach it would turn every caller into an await for a capability most of
 * them cannot use. The honest shape is the one the callers actually have; widening it is a
 * decision to take when there is a worker to widen it for.
 */
export interface CameraPlanner {
  /**
   * resolveSamples produces the per-frame overlay readout (distance, elevation, running
   * ascent, the categorical bands), index-aligned with the poses.
   */
  readonly resolveSamples: (
    plan: CameraPlan,
    itinerary: RouteGeometry,
    source: ProfileSource,
  ) => ProfileSample[];
  /**
   * resolveTrack produces the per-frame camera poses.
   *
   * `sampler` is the map's DEM readout, which turns on the clearance pass; `clearanceStride`
   * decimates that pass for a preview. Both are absent on the sampler-free call a host makes to
   * warm tiles.
   */
  readonly resolveTrack: (
    plan: CameraPlan,
    itinerary: RouteGeometry,
    sampler?: TerrainSampler,
    clearanceStride?: number,
  ) => readonly ShotCamera[];
}

/**
 * synchronousCameraPlanner resolves on the calling thread, exactly as `resolveCameraTrack` and
 * `resolveProfileSamples` do when called directly.
 *
 * The default, and the right one until a measurement says otherwise. Both functions it delegates
 * to memoize their own results, so a second call for an unchanged plan and route costs a map
 * lookup, which is most of what a session of authoring does.
 */
export const synchronousCameraPlanner = (): CameraPlanner => ({
  resolveSamples: resolveProfileSamples,
  resolveTrack: resolveCameraTrack,
});

/** The label a measurement is recorded under, one per method. */
const measureNames = {
  resolveSamples: "mountaya.camera.resolveSamples",
  resolveTrack: "mountaya.camera.resolveTrack",
} as const;

/**
 * measuredCameraPlanner wraps a planner so each resolve lands on the performance timeline.
 *
 * This is the debug instrument, and it is a DECORATOR a host opts into rather than a flag read
 * from somewhere:
 *
 * ```ts
 * const planner = measuredCameraPlanner(synchronousCameraPlanner());
 * ```
 *
 * A decorator rather than a global switch because a global switch is a second way to configure
 * the thing, readable from nowhere and testable only by setting it. Handing over a different
 * planner is how this capability is changed, and it means the measurement is scoped to the caller
 * that asked for it rather than to the process. In the studio it is one member of the seams.
 *
 * It exists to answer one question with a number: whether a real plan on a real machine exceeds
 * the frame budget by enough to be worth a worker. Under a few tens of milliseconds the answer
 * is no (the resolve is memoized and a session of authoring mostly hits it), and a worker would
 * buy a message round trip and a structured clone of every pose in exchange.
 *
 * `onMeasure` receives each duration in milliseconds, for a host collecting its own telemetry
 * rather than reading a devtools timeline. The User Timing entries are written either way, and
 * a runtime without `performance.mark` simply gets the durations: the wrapper never changes what
 * the planner returns, and never throws where the planner would not.
 */
export const measuredCameraPlanner = (
  planner: CameraPlanner,
  onMeasure?: (name: string, durationMs: number) => void,
): CameraPlanner => {
  const measure = <T>(name: string, resolve: () => T): T => {
    // `performance.now` is the only member assumed, because it is the one every runtime this
    // package reaches has. `mark`/`measure` are called through an optional read so a host
    // measuring inside a runtime that implements only the clock still gets its callback.
    const started = performance.now();
    const result = resolve();
    const durationMs = performance.now() - started;

    performance.measure?.(name, { duration: durationMs, start: started });
    onMeasure?.(name, durationMs);

    return result;
  };

  return {
    resolveSamples: (plan, itinerary, source) =>
      measure(measureNames.resolveSamples, () => planner.resolveSamples(plan, itinerary, source)),
    resolveTrack: (plan, itinerary, sampler, clearanceStride) =>
      measure(measureNames.resolveTrack, () =>
        planner.resolveTrack(plan, itinerary, sampler, clearanceStride),
      ),
  };
};
