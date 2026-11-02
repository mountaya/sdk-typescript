import type { RecordingCamera } from "./camera.js";

/**
 * How long the map waits for tiles.
 *
 * Every constant here bounds a wait on the tile pipeline: a viewport loading its
 * pyramid from a cold cache, a frame waiting for the renderer to reach idle after a
 * camera jump, the stride and cap of the pre-flight warm pass that loads a route's
 * base map ahead of a flight. None of them describes encoding: they are the map
 * client's own tuning, read by `warmPoses` and the tile-settle wait as much as by the
 * recorder, and they hold whether or not anything is being recorded.
 *
 * That is why they sit apart from the codec bitrates, the watermark geometry and the
 * focus-marker paint in `videoConstants`. Those belong to a run that produces a file;
 * these belong to the map.
 */

/**
 * FRAME_RENDER_TIMEOUT_MS caps how long a single frame waits for the renderer's
 * `render` event after a camera jump before it captures the current back buffer
 * anyway. It bounds a frame against a stalled tile fetch so a degraded network
 * cannot hang the whole run; a frame with a few late tiles is better than no
 * recording. It is the per-frame ceiling on the render wait.
 */
export const FRAME_RENDER_TIMEOUT_MS = 1_200;

/**
 * TILE_SETTLE_TIMEOUT_MS caps how long a single pre-flight warm stop waits for
 * its viewport's full tile pyramid (terrain + raster + relief) to load from a
 * cold cache before the warm pass moves on to the next stop. It is double the
 * per-frame ceiling because a warm stop must load a whole fresh viewport where a
 * record frame, flying through already-warmed tiles, typically needs only deltas.
 */
export const TILE_SETTLE_TIMEOUT_MS = FRAME_RENDER_TIMEOUT_MS * 2;

/**
 * PER_FRAME_IDLE_TIMEOUT_MS caps how long a single record frame waits for the
 * renderer to reach tile-idle (every requested tile painted) after a camera jump
 * before it captures the current back buffer anyway. It bounds a frame against a
 * stalled tile fetch so a degraded network cannot hang the whole run; with the
 * pre-flight warm pass having already loaded the flight-zoom tiles, most frames
 * resolve through the warm-tile fast path well before this ceiling. Equal to the
 * per-frame render ceiling so a frame's worst-case wait matches the render wait.
 */
export const PER_FRAME_IDLE_TIMEOUT_MS = FRAME_RENDER_TIMEOUT_MS;

/**
 * PREFLIGHT_WARM_STRIDE_FRAMES is the base stride the pre-flight warm pass steps
 * through the resolved poses at: it warms every Nth pose's viewport rather than
 * each one, so a route loads its flight-zoom base map, itinerary, and DEM tiles at
 * a coarse set of stops the enlarged tile cache then keeps resident. The stride
 * widens further on a long route (see PREFLIGHT_WARM_MAX_STOPS) so the number of
 * warm stops stays bounded; this is the floor, so a short route still warms at a
 * sensible spacing rather than at every frame.
 */
export const PREFLIGHT_WARM_STRIDE_FRAMES = 12;

/**
 * PREFLIGHT_WARM_MAX_STOPS caps how many viewports the pre-flight warm pass visits
 * regardless of route length: the effective stride is widened so a long route's
 * poses collapse onto at most this many warm stops. It bounds the warm pass's
 * wall-clock cost (each stop can wait up to TILE_SETTLE_TIMEOUT_MS) so a very long
 * route does not stall the export warming hundreds of viewports; the enlarged tile
 * cache plus the camera-clearance margins cover the gaps between warmed stops.
 */
export const PREFLIGHT_WARM_MAX_STOPS = 80;

/**
 * waitForTilesSettled resolves once the map reports every requested tile painted, or once
 * `TILE_SETTLE_TIMEOUT_MS` elapses, or as soon as `signal` aborts, whichever comes first.
 *
 * It is a free function taking the map and the event engine rather than a method, because two
 * callers need exactly this wait and neither can reach the other's `this`: the map client's warm
 * pass, and whatever recorder a host injects through the `VideoSeam`. One copy
 * serves both, since two copies that agree line for line stay correct only until one of them is
 * fixed.
 *
 * The properties the callers depend on:
 *
 *  - **It never rejects.** Every exit path resolves; a caller checks its own signal between
 *    stops rather than catching.
 *  - **The already-loaded case is synchronous.** A warm stop whose tiles are resident must not
 *    cost a frame, which is what makes the warm pass cheap on a re-run.
 *  - **The idle listener is registered through the event engine**, so a dispose mid-warm sweeps
 *    it. Attaching to the map directly leaks a listener per stop across a teardown.
 */
export const waitForTilesSettled = (
  map: { loaded: () => boolean },
  events: { on: (type: "idle", handler: () => void) => () => void },
  signal?: AbortSignal,
): Promise<void> =>
  new Promise<void>((resolve) => {
    // The map already reports every tile painted: resolve synchronously, the warm-tile fast
    // path that keeps an already-warm stop from waiting a frame.
    if (map.loaded()) {
      resolve();

      return;
    }

    // A signal aborted before the call fires no `abort` again: the wait resolves here with
    // nothing attached, as an abort during the wait resolves it.
    if (signal?.aborted === true) {
      resolve();

      return;
    }

    let settled = false;
    let detachIdle = () => {};
    const finish = () => {
      if (settled) {
        return;
      }

      settled = true;
      clearTimeout(timeout);
      detachIdle();
      signal?.removeEventListener("abort", finish);
      resolve();
    };

    // Cap the stop: a degraded network must not stall the warm pass at one viewport. A stop
    // that times out leaves a few late tiles to arrive during the flight, which the enlarged
    // cache and the clearance margins tolerate.
    const timeout = setTimeout(finish, TILE_SETTLE_TIMEOUT_MS);

    // Resolve on the next idle (fired once the pending source/tile load for this viewport
    // settles) through the dispose-swept manager so a teardown mid-warm detaches it.
    detachIdle = events.on("idle", finish);

    // An abort resolves the stop immediately so a warm pass can bail at its next iteration;
    // the listener is one-shot and removed in finish.
    if (signal) {
      signal.addEventListener("abort", finish, { once: true });
    }
  });

/**
 * warmPosesThrough jumps the camera through a STRIDED subset of a flight's poses, waiting at
 * each stop for its tiles to settle, so the tiles a later pass needs are already resident.
 *
 * The stride is the floor and the cap widens it on a long route, which is what bounds the pass's
 * wall-clock cost: at most `PREFLIGHT_WARM_MAX_STOPS` stops, each waiting at most
 * `TILE_SETTLE_TIMEOUT_MS`. The gaps between warmed stops are covered by the map's tile cache
 * and the camera-clearance margins.
 *
 * Published beside the wait it runs, and for the same reason: the map client warms before a
 * scripted camera tour and an injected recorder warms before a capture, and one loop serves
 * both. A stride fixed in one of two copies would be a stride still wrong in the other, and
 * nothing about the symptom (a frame that captures a half-loaded viewport) would say which.
 *
 * `signal` is honoured between stops rather than during one, so an aborted run stops at the next
 * iteration. It never rejects.
 */
export const warmPosesThrough = async (
  map: { jumpTo: (pose: RecordingCamera) => void; loaded: () => boolean },
  events: { on: (type: "idle", handler: () => void) => () => void },
  poses: readonly RecordingCamera[],
  signal?: AbortSignal,
): Promise<void> => {
  // Nothing to warm, or the caller already aborted: resolve at once so the pipeline proceeds
  // straight to the flight.
  if (poses.length === 0 || signal?.aborted) {
    return;
  }

  const stride = Math.max(
    PREFLIGHT_WARM_STRIDE_FRAMES,
    Math.ceil(poses.length / PREFLIGHT_WARM_MAX_STOPS),
  );

  for (let index = 0; index < poses.length; index += stride) {
    // Bail at the next stop when the caller aborts, so a cancelled run stops warming promptly
    // rather than visiting every remaining viewport.
    if (signal?.aborted) {
      return;
    }

    const pose = poses[index];
    if (!pose) {
      continue;
    }

    // Jump to the flight viewport so its base map, itinerary-vector and DEM tiles are requested
    // at the zoom the run will actually use, then wait for them to settle before moving on so
    // the next jump does not cancel an in-flight fetch.
    map.jumpTo(pose);
    await waitForTilesSettled(map, events, signal);
  }
};
