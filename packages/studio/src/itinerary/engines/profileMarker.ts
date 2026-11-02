import { MountayaElementsError } from "@mountaya/elements/errors";
import type { ElevationPoint } from "@mountaya/elements/profile";

import { notifyListeners } from "../../rules/listeners.js";
import { MAX_TIMER_MS } from "../../seams/rules/clock.js";
import { PROFILE_MARKER_THROTTLE_MS } from "../rules/profileReadout.js";

/**
 * ProfileMarkerEngineOptions is the one setting of a {@link ProfileMarkerEngine}, fixed for its
 * life.
 */
export interface ProfileMarkerEngineOptions {
  /**
   * The least time between two placements of the marker while the pointer stays on the chart,
   * in milliseconds. Zero places it at every hover. A whole or fractional number from 0 to
   * 2,147,483,647, the longest delay a timer honours.
   *
   * @default 60
   */
  readonly throttleMs?: number | undefined;
}

/**
 * throttleFrom reads the throttle an engine is constructed with, refusing a value no timer can
 * keep.
 *
 * @throws {MountayaElementsError} When `throttleMs` is not a finite number from 0 to
 * {@link MAX_TIMER_MS}. A `NaN`, a negative delay and one past the bound each fire at once, so
 * each would be a throttle that holds nothing back while reading as a setting.
 */
const throttleFrom = (throttleMs: number | undefined): number => {
  if (throttleMs === undefined) {
    return PROFILE_MARKER_THROTTLE_MS;
  }

  if (!Number.isFinite(throttleMs) || throttleMs < 0 || throttleMs > MAX_TIMER_MS) {
    throw new MountayaElementsError(
      `ProfileMarkerEngine: throttleMs is ${String(throttleMs)}; pass a number of milliseconds ` +
        `from 0 to ${MAX_TIMER_MS}, or omit it for ${PROFILE_MARKER_THROTTLE_MS}.`,
    );
  }

  return throttleMs;
};

/**
 * ProfileMarkerEngine decides where the map marker that follows the pointer along an elevation
 * profile rests, at a rate a map can redraw at.
 *
 * A chart reports a hover for every pixel the pointer crosses. A surface hands each one to
 * {@link ProfileMarkerEngine.hover}, and the snapshot is the sample the marker rests on, or null
 * while there is none. A listener is told when it moves, and writes the marker from it (through
 * `studio.itinerary.profileMarker.set`). The contract, which `PROFILE_MARKER_THROTTLE_MS`
 * states for every surface:
 *
 * - the first hover of a burst moves the marker at once, and opens a window of `throttleMs`;
 * - a hover inside the window is held, and a later one inside the same window replaces it;
 * - when the window ends the held hover moves the marker and opens the next window, so a scrub
 *   that keeps moving moves the marker once per window and it comes to rest where the pointer
 *   did. A window that ends with nothing held closes;
 * - a leave (`hover(null)`) clears the marker at once, drops the held hover and ends the window,
 *   so the hover that follows is the first of a new burst.
 *
 * The window runs on the runtime's timer (`setTimeout`), not on the studio's `Clock` seam,
 * because it keeps a rate and no duration the product chose: a host that froze its clock would
 * otherwise freeze the marker with it.
 *
 * The listeners are the lifecycle. The last one to leave ends the open window and drops the held
 * hover, and a hover made while nobody listens moves the snapshot and opens no window, so a
 * framework that mounts, unmounts and mounts again in one tick leaves no timer behind.
 * {@link ProfileMarkerEngine.dispose} is the latch, for an owner that is not a component.
 *
 * @example
 * ```ts
 * import { ProfileMarkerEngine } from "@mountaya/studio/engines";
 *
 * declare const placeMarker: (lngLat: readonly [number, number] | null) => void;
 *
 * const marker = new ProfileMarkerEngine();
 * const release = marker.subscribe(() => placeMarker(marker.getSnapshot()?.lngLat ?? null));
 *
 * // The chart's hover handler, a leave included.
 * marker.hover({ distance: 1200, elevation: 1840, index: 12, lngLat: [6.86, 45.83] });
 * marker.hover(null);
 * release();
 * ```
 */
export class ProfileMarkerEngine {
  private readonly throttleMs: number;

  private readonly listeners = new Set<() => void>();

  /** The sample the marker rests on, or null while it is cleared. */
  private resting: ElevationPoint | null = null;

  /** The hover waiting for the open window to end, or null while none waits. */
  private held: ElevationPoint | null = null;

  /** The window that is open, or null between two bursts. */
  private timer: ReturnType<typeof setTimeout> | null = null;

  private disposed = false;

  /**
   * The constructor reads its option and does nothing else: no timer starts until a hover is
   * made under a listener.
   *
   * @throws {MountayaElementsError} When `throttleMs` is not a finite number from 0 to
   * 2,147,483,647.
   */
  constructor(options: ProfileMarkerEngineOptions = {}) {
    this.throttleMs = throttleFrom(options.throttleMs);
  }

  /** getSnapshot answers the sample the marker rests on, or null while it is cleared. */
  getSnapshot = (): ElevationPoint | null => this.resting;

  /**
   * subscribe holds a listener until the release it returns is called, and tells it each time
   * the marker moves or is cleared.
   *
   * The last listener to leave ends the open window and drops the held hover unwritten. After
   * {@link ProfileMarkerEngine.dispose} the listener is not held and is never told, and the
   * release does nothing.
   */
  subscribe = (listener: () => void): (() => void) => {
    if (this.disposed) {
      return () => {};
    }

    this.listeners.add(listener);

    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0) {
        this.endWindow();
      }
    };
  };

  /**
   * hover takes one hover of the chart: the sample under the pointer, or null as the pointer
   * leaves.
   *
   * A sample moves the marker at once when no window is open, and waits for the open window to
   * end otherwise. Null clears the marker at once, whatever is held. After
   * {@link ProfileMarkerEngine.dispose} it does nothing.
   */
  hover(point: ElevationPoint | null): void {
    if (this.disposed) {
      return;
    }

    if (point === null) {
      // A marker written after the pointer left would stay on the map with nothing over the
      // chart, so the held hover goes with the window.
      this.endWindow();
      this.rest(null);

      return;
    }

    if (this.timer !== null) {
      this.held = point;

      return;
    }

    this.rest(point);

    // A listener told of the write may have moved the marker again or cleared it, and the window
    // is then that call's to open or to leave closed.
    if (this.resting === point) {
      this.openWindow();
    }
  }

  /**
   * dispose ends the open window, drops the held hover and every listener, for good. The
   * snapshot keeps the sample the marker rested on, no listener is told, and every later call
   * does nothing. Calling it twice is safe.
   */
  dispose(): void {
    if (this.disposed) {
      return;
    }

    this.disposed = true;
    this.endWindow();
    this.listeners.clear();
  }

  /** rest moves the marker to `point` and tells the listeners, unless it rests there already. */
  private rest(point: ElevationPoint | null): void {
    if (this.resting === point) {
      return;
    }

    this.resting = point;
    notifyListeners(this.listeners);
  }

  /**
   * openWindow starts the window a write opens, unless one is open already. With nobody
   * listening, or with a throttle of zero, there is no rate to keep and no window.
   */
  private openWindow(): void {
    if (this.timer !== null || this.throttleMs === 0 || this.listeners.size === 0) {
      return;
    }

    this.timer = setTimeout(() => {
      this.timer = null;
      const held = this.held;
      if (held === null) {
        return;
      }

      // The held hover is written and opens the next window, so a scrub that keeps moving
      // writes once per window.
      this.held = null;
      this.rest(held);
      if (this.resting === held) {
        this.openWindow();
      }
    }, this.throttleMs);
  }

  /** endWindow closes the open window, if any, and drops the hover it held. */
  private endWindow(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
    }

    this.timer = null;
    this.held = null;
  }
}
