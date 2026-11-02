import type { RecordingCamera, VideoProgress } from "../../editor/index.js";
import { MILLISECONDS_PER_SECOND } from "../../units/rules/conversions.js";

/**
 * PREVIEW_FALLBACK_FPS is the cadence the preview assumes for the pose grid only
 * when no plan duration is supplied: a defensive fallback so the loop always has a
 * total to pace against. Given the plan's wall-clock duration the preview paces by
 * that instead (the WYSIWYG path), so this is reached only by a caller that omits
 * the duration. The poses are a per-frame grid; replaying them at this rate spans
 * `poses.length / PREVIEW_FALLBACK_FPS` seconds.
 */
const PREVIEW_FALLBACK_FPS = 60;

/**
 * PreviewMap is the preview's view of the map: the camera jump and the moving
 * route marker it drives each animation frame. Abstracting it behind an interface
 * keeps the rAF loop testable and lets the real client adapt itself; the snapshot
 * and restore of the pre-preview camera is owned by the caller, which holds the full
 * map.
 */
export interface PreviewMap {
  /** jumpTo snaps the camera to the given fully-resolved pose with no animation. */
  jumpTo: (pose: RecordingCamera) => void;
  /**
   * setMarker positions the moving "you are here" marker at the given [lng, lat]
   * (the raw route point for this frame), or removes it when passed null. The
   * preview sets it each frame so the dot tracks the trail under the camera, and
   * clears it on completion or abort so no marker outlives the rehearsal.
   */
  setMarker: (lngLat: [number, number] | null) => void;
}

/**
 * PreviewPosesArgs bundle one preview run: the map to fly, the resolved poses, the
 * per-frame route-marker positions aligned to the poses (marker[i] for pose i; an
 * empty array means no marker), the plan's wall-clock `planDurationMs` (the total
 * the recording lasts, holds included: when supplied the rehearsal plays for that
 * long and dwells on holds, the WYSIWYG pacing; absent, the loop falls back to its
 * own fixed cadence), an optional progress callback, the abort signal, and the
 * requestAnimationFrame scheduler (injected so a test can drive the loop
 * deterministically; defaults to the global rAF/cancelAF).
 */
export interface PreviewPosesArgs {
  cancelFrame?: ((handle: number) => void) | undefined;
  map: PreviewMap;
  markers?: [number, number][] | undefined;
  onProgress?: ((progress: VideoProgress) => void) | undefined;
  planDurationMs?: number | undefined;
  poses: readonly RecordingCamera[];
  requestFrame?: ((callback: (timeMs: number) => void) => number) | undefined;
  signal: AbortSignal;
}

/**
 * previewPoses flies the camera along the resolved poses on a requestAnimationFrame
 * loop, with no frame capture: the live rehearsal of a recording. It paces by the
 * plan's wall-clock: each frame's elapsed real time is mapped to a fraction of the
 * flight against `planDurationMs` (the same total the recording lasts, holds
 * included), and the pose at that normalized time is the one shown. So a 30 fps plan
 * rehearses at the recorded speed and dwells on holds for their real duration,
 * rather than racing a fixed-cadence grid. When no duration is supplied the loop
 * falls back to pacing the grid at PREVIEW_FALLBACK_FPS. It reports progress (the
 * `recording` phase, fraction 0..1) and honors `signal`: an already-aborted signal
 * resolves immediately, and an abort mid-flight stops the loop at the next frame. It
 * resolves when the flight completes or is aborted. Restoring the
 * pre-preview camera is the caller's concern, run on the returned promise settling.
 * An empty pose array resolves at once.
 *
 * It always settles. A throw inside a frame, from the map, the marker or the progress
 * callback, ends the flight there: the marker is cleared, the listener on `signal` is
 * released, no further frame is scheduled, and the promise rejects with what was thrown.
 * So does a runtime with no `requestAnimationFrame` and no `requestFrame` handed in.
 */
export const previewPoses = (args: PreviewPosesArgs): Promise<void> => {
  const { cancelFrame, map, markers, onProgress, planDurationMs, poses, requestFrame, signal } =
    args;

  const schedule = requestFrame ?? ((callback) => requestAnimationFrame(callback));
  const unschedule = cancelFrame ?? ((handle) => cancelAnimationFrame(handle));

  return new Promise<void>((resolve, reject) => {
    if (poses.length === 0 || signal.aborted) {
      resolve();

      return;
    }

    const lastIndex = poses.length - 1;
    // Pace by the plan's wall-clock when supplied (the WYSIWYG path: the rehearsal
    // lasts the recording's duration and dwells on holds), else fall back to the
    // grid cadence so the loop always has a positive total to map elapsed time onto.
    const totalMs =
      planDurationMs && planDurationMs > 0
        ? planDurationMs
        : (poses.length / PREVIEW_FALLBACK_FPS) * MILLISECONDS_PER_SECOND;
    let startMs: number | null = null;
    let frameHandle = 0;
    let settled = false;

    // The one way out of the loop. `failure` holds what a frame threw, when one did.
    const finish = (failure?: { readonly cause: unknown }): void => {
      if (settled) {
        return;
      }

      settled = true;
      signal.removeEventListener("abort", onAbort);
      let thrown = failure;
      try {
        // Clear the moving marker so the dot never outlives the rehearsal, whether
        // the flight completed, was aborted or failed.
        map.setMarker(null);
      } catch (cause) {
        // The failure that ended the flight is the one the caller hears about.
        thrown ??= { cause };
      }

      if (thrown) {
        reject(thrown.cause);
      } else {
        resolve();
      }
    };

    const onAbort = (): void => {
      unschedule(frameHandle);
      finish();
    };

    const step = (timeMs: number): void => {
      // A throw from the map, the marker or the progress callback would leave this promise
      // pending for good, with the listener attached and the marker on the map.
      try {
        advance(timeMs);
      } catch (cause) {
        finish({ cause });
      }
    };

    const advance = (timeMs: number): void => {
      if (signal.aborted) {
        finish();

        return;
      }

      if (startMs === null) {
        startMs = timeMs;
      }

      const elapsed = timeMs - startMs;
      const fraction = totalMs <= 0 ? 1 : Math.min(1, elapsed / totalMs);
      const index = Math.round(fraction * lastIndex);
      const pose = poses[index] ?? poses[lastIndex];
      if (pose) {
        map.jumpTo(pose);
      }

      // Track the route point under the camera for this frame; markers align to the
      // poses by index, so the dot follows the trail as the camera flies. An empty
      // markers array leaves the marker untouched (no route dot).
      const marker = markers?.[index] ?? markers?.[lastIndex];
      if (marker) {
        map.setMarker(marker);
      }

      onProgress?.({ fraction, phase: "recording" });

      if (fraction >= 1) {
        finish();

        return;
      }

      frameHandle = schedule(step);
    };

    signal.addEventListener("abort", onAbort);
    try {
      frameHandle = schedule(step);
    } catch (cause) {
      finish({ cause });
    }
  });
};
