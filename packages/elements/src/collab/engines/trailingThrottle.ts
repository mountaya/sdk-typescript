/**
 * Pacing a high-frequency signal down to a cadence, without dropping its last value.
 */

import { MountayaElementsError } from "../../errors/rules/errors.js";
import { MAX_TIMER_MS } from "../../rules/timers.js";

/** How a throttle treats the FIRST push of a burst. */
export interface TrailingThrottleOptions {
  /**
   * Flush the first push of an idle throttle immediately, rather than at the end of its window.
   *
   * Off by default, which is right for a NETWORK cadence: a collaboration stream's first cursor
   * move is no more urgent than its second, and firing it immediately buys a peer forty
   * milliseconds and costs an extra frame on the wire.
   *
   * On for a LOCAL one. The segment editor drives an elevation panel from the routing SDK's
   * per-frame emits, and there the first emit is the one the reader is waiting on: a drag whose
   * profile appears one window late reads as lag, where every emit after it is a refinement
   * nobody is watching for.
   *
   * @default false
   */
  readonly leading?: boolean | undefined;
}

/**
 * TrailingThrottle emits the latest pushed value at most once per interval, and always emits the
 * LAST one.
 *
 * The guaranteed trailing flush is the whole of it, and it is what a plain "at most once per
 * interval" throttle gets wrong: the closing value of a burst (the end of a drag, the last
 * click of a rapid series, the release of a held undo) arrives INSIDE the final window, so a
 * throttle without a trailing edge drops precisely the value that mattered and leaves the
 * surface a step behind the data.
 *
 * Whether the FIRST push fires immediately is {@link TrailingThrottleOptions.leading}, and it is
 * the only thing the two callers disagree about. One class over one `LIVE_SEGMENT_THROTTLE_MS`:
 * a second pacing written out of `useRef` timers and timestamps in a binding would be a copy
 * `one-declaration.test.mjs` cannot see while it is private.
 *
 * Published rather than internal because a port needs it: pacing a high-frequency local signal
 * down to a network or a render cadence, without dropping its last value, is a rule and not a
 * framework detail.
 *
 * The window is kept by the timer that closes it and never by reading a clock. An interval
 * measured between two reads of the wall clock comes out negative across a step backwards (a
 * network time correction, a clock set by hand), which reads as a window that has not ended: the
 * leading flush is withheld and the trailing one waits out the whole step on top of the interval.
 */
export class TrailingThrottle<T> {
  private pending: { value: T } | null = null;
  // The open window, as the timer that closes it: set from the first push of a burst, or from a
  // leading flush, and cleared as it fires with nothing gathered or by cancel(). A push while it
  // is set lands on the trailing edge.
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly leading: boolean;

  /**
   * @param intervalMs The window in milliseconds: a finite number from 0 to 2 ** 31 - 1, the
   * longest delay a timer honours. At 0 a burst flushes on the next turn of the event loop.
   * @param flush Called with the value a window ends on.
   * @param options Whether the first push of a burst flushes at once.
   * @throws {MountayaElementsError} When `intervalMs` is `NaN`, negative, infinite or past that
   * ceiling. A timer handed one fires at once, so the throttle would pace nothing while reading
   * as a setting.
   */
  constructor(
    private readonly intervalMs: number,
    private readonly flush: (value: T) => void,
    options: TrailingThrottleOptions = {},
  ) {
    if (!Number.isFinite(intervalMs) || intervalMs < 0 || intervalMs > MAX_TIMER_MS) {
      throw new MountayaElementsError(
        `TrailingThrottle: intervalMs is ${String(intervalMs)}; pass a number of milliseconds ` +
          `from 0 to ${MAX_TIMER_MS}.`,
      );
    }

    this.leading = options.leading ?? false;
  }

  /**
   * push records the latest value and opens a window when none is open, so a burst flushes at the
   * end of the window rather than per call.
   *
   * With `leading`, a push into an idle throttle (one that has not flushed within the last
   * interval) flushes at once and opens the window from there. The next push inside that window
   * still lands on the trailing edge, so a two-push burst produces two flushes rather than one.
   */
  push(value: T): void {
    if (this.timer !== null) {
      this.pending = { value };

      return;
    }

    if (this.leading) {
      // The window opens before the flush, so a push the flush itself makes lands in it rather
      // than leading a second time.
      this.open();
      this.flush(value);

      return;
    }

    this.pending = { value };
    this.open();
  }

  /**
   * cancel drops the open window and any pending value with it.
   *
   * A disposed session or a cleared draft leaves no trailing send to fire after teardown, and
   * the next push starts a fresh burst, which is what makes `cancel()` the right thing to call
   * when the SUBJECT changes rather than when the throttle is being thrown away.
   */
  cancel(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }

    this.pending = null;
  }

  /** open starts a window that ends one interval from now. */
  private open(): void {
    this.timer = setTimeout(() => this.fire(), this.intervalMs);
  }

  /**
   * fire ends the window, flushing what it gathered. A leading throttle's window runs from a
   * flush, so the flush that ends one window opens the next: a push inside it waits for the rest
   * of that window rather than for a fresh interval on top of the time already spent.
   */
  private fire(): void {
    this.timer = null;
    const pending = this.pending;
    this.pending = null;
    if (pending === null) {
      return;
    }

    if (this.leading) {
      this.open();
    }

    this.flush(pending.value);
  }
}
