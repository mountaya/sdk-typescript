import { MILLISECONDS_PER_SECOND } from "../../units/rules/conversions.js";

/**
 * FrameScheduler is the animation-frame pair a loop is driven through, injected so a test steps
 * the loop with a clock of its own. It defaults to `requestAnimationFrame` and
 * `cancelAnimationFrame`.
 */
export interface FrameScheduler {
  cancelFrame: (handle: number) => void;
  requestFrame: (callback: (timeMs: number) => void) => number;
}

/** The browser's own animation frames. */
const browserFrames: FrameScheduler = {
  cancelFrame: (handle) => cancelAnimationFrame(handle),
  requestFrame: (callback) => requestAnimationFrame(callback),
};

/**
 * prefersReducedMotion reports whether the runtime advertises the
 * `(prefers-reduced-motion: reduce)` preference. A runtime with no `matchMedia` (a node test, a
 * window stub) reports false, motion allowed.
 */
const prefersReducedMotion = (): boolean =>
  typeof window !== "undefined" &&
  typeof window.matchMedia === "function" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** FrameLoopOptions is how often a {@link FrameLoopEngine} steps, and what it reads to decide. */
interface FrameLoopOptions {
  /** The steps a second the loop is held to, read off each frame's own timestamp. */
  readonly fps: number;
  /**
   * Whether the user asked for reduced motion, read each time the loop would start. A loop that
   * reads true never starts, and what it would animate holds its still state.
   *
   * @default The `(prefers-reduced-motion: reduce)` media query, or false where none can be read.
   */
  readonly prefersReducedMotion?: (() => boolean) | undefined;
  /**
   * The animation frames the loop runs on.
   *
   * @default `requestAnimationFrame` and `cancelAnimationFrame`.
   */
  readonly scheduler?: FrameScheduler | undefined;
}

/**
 * FrameLoopEngine runs one animation-frame loop, throttled to a cadence, for as long as it has
 * something to animate, the document shows and the user allows motion.
 *
 * Each frame asks `wanted` first: with nothing to animate the loop ends there and schedules no
 * other frame. A step is taken once at least one interval has passed since the last, measured on
 * the frame's own timestamp and never the wall clock, so a frame below the interval costs one
 * comparison. The loop pauses fully while the document is hidden, cancelling its frame, and
 * resumes as it shows again; a resumed or restarted loop steps on its first frame. A loop
 * disposed schedules nothing again, and leaves no frame and no listener behind.
 */
export class FrameLoopEngine {
  private frameHandle: number | null = null;
  private lastStepMs: number | null = null;
  private disposed = false;
  private readonly scheduler: FrameScheduler;
  private readonly reducedMotion: () => boolean;
  private readonly intervalMs: number;

  // The one callback every frame is handed, so a loop allocates nothing per frame.
  private readonly onFrame = (timeMs: number): void => {
    this.tick(timeMs);
  };

  private readonly handleVisibilityChange = (): void => {
    if (isHidden()) {
      this.stop();

      return;
    }

    this.ensure();
  };

  /**
   * @param step Takes one step of the animation, handed the frame's timestamp.
   * @param wanted Whether there is anything to animate, read before each frame.
   * @param options The cadence, the frames and the motion preference.
   */
  constructor(
    private readonly step: (timeMs: number) => void,
    private readonly wanted: () => boolean,
    options: FrameLoopOptions,
  ) {
    this.scheduler = options.scheduler ?? browserFrames;
    this.reducedMotion = options.prefersReducedMotion ?? prefersReducedMotion;
    this.intervalMs = MILLISECONDS_PER_SECOND / options.fps;
    if (canListenToVisibility()) {
      document.addEventListener("visibilitychange", this.handleVisibilityChange);
    }
  }

  /** ensure starts the loop where it is idle and there is something to animate. */
  ensure(): void {
    if (
      this.disposed ||
      this.frameHandle !== null ||
      !this.wanted() ||
      isHidden() ||
      this.reducedMotion()
    ) {
      return;
    }

    this.frameHandle = this.scheduler.requestFrame(this.onFrame);
  }

  /** stop cancels the frame waiting, and the next start steps on its first frame. */
  stop(): void {
    if (this.frameHandle !== null) {
      this.scheduler.cancelFrame(this.frameHandle);
      this.frameHandle = null;
    }

    this.lastStepMs = null;
  }

  /** dispose stops the loop for good and takes the visibility listener off the document. */
  dispose(): void {
    this.disposed = true;
    this.stop();
    if (canListenToVisibility()) {
      document.removeEventListener("visibilitychange", this.handleVisibilityChange);
    }
  }

  private tick(timeMs: number): void {
    this.frameHandle = null;
    if (this.disposed || !this.wanted() || isHidden()) {
      return;
    }

    if (this.lastStepMs === null || timeMs - this.lastStepMs >= this.intervalMs) {
      this.lastStepMs = timeMs;
      this.step(timeMs);
    }

    this.frameHandle = this.scheduler.requestFrame(this.onFrame);
  }
}

/**
 * canListenToVisibility reports whether the runtime holds a document with an event API: a
 * node test has none, and a test can stub `document` with a partial object.
 */
const canListenToVisibility = (): boolean =>
  typeof document !== "undefined" &&
  typeof document.addEventListener === "function" &&
  typeof document.removeEventListener === "function";

/** isHidden reports whether the document is hidden, false where there is none. */
const isHidden = (): boolean => typeof document !== "undefined" && document.hidden === true;
