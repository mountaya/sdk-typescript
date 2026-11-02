/**
 * The serializable command surface the studio-video harness exposes on window.
 *
 * Every method runs a behaviour in the page against the published video seams and returns a
 * structured-clonable result the Playwright spec reads through page.evaluate: no renderer object
 * and no pixel buffer crosses the boundary, only the readings taken from them. A full frame is
 * megabytes; what a spec needs from one is a handful of rows.
 */

/** One RGBA sample, as plain data. */
export type Rgba = [number, number, number, number];

/**
 * FrameReadingReport is what a real GL back buffer held when the published capture read it.
 *
 * `allBlack` is the diagnostic the recorder itself runs on its first frame, and it is the
 * signature of a map built without `preserveDrawingBuffer`: the read succeeds, the buffer is
 * the right size, every byte is zero, and the encoded video is a black rectangle with correct
 * metadata. Nothing throws anywhere along that path.
 *
 * `firstRow` and `lastRow` are the orientation. `gl.readPixels` returns rows bottom-up and a 2D
 * canvas expects them top-down, so the capture flips them, and a flip that did nothing, or
 * flipped twice, produces a perfectly valid frame of the same scene upside down. Only a scene
 * whose halves differ can tell those apart, and only a real GL read can say which way round the
 * browser handed them over.
 */
export interface FrameReadingReport {
  allBlack: boolean;
  /**
   * Whether a frame arrived and the capture read it. A frame that never arrives leaves the
   * buffer as it was allocated, every byte zero, which reads exactly like a black capture.
   */
  frameRead: boolean;
  /**
   * Whether the same map's buffer held pixels when it was read inside a frame's render window:
   * the control a black reading taken after the frame is compared against.
   */
  heldInWindow: boolean;
  firstRow: Rgba;
  lastRow: Rgba;
  /** Whether the map reports the attribute the recorder refuses to start without. */
  preserved: boolean;
}

/**
 * MovedFrameReport is two captures of the same scene from two camera poses.
 *
 * A capture that read a stale buffer (the frame before the jump, or a cached copy) returns
 * two identical readings for two different views, which is exactly what a recorder produces
 * when every frame of its output is the first one.
 */
export interface MovedFrameReport {
  after: Rgba;
  before: Rgba;
}

/**
 * PillReport is the minimal overlay's pill as a real 2D canvas painted it, measured on its middle
 * row in the frame's own pixels.
 *
 * The pill sizes itself from the widths it measures and draws each part a fixed gap after the
 * width measured for the part before it. The label beside the distance is drawn with letter
 * spacing, which only a real canvas applies: measured without it, the label is drawn wider than
 * its slot and closes the gap to the climb badge.
 */
export interface PillReport {
  /** From the slope chip to the first pixel of the distance drawn after it. */
  gapAfterChip: number;
  /** From the last pixel of the tracked label to the climb badge drawn after it. */
  gapBeforeBadge: number;
  /** From the pill's left edge to the slope chip that opens it. */
  leadingPad: number;
  /** From the climb badge that closes the pill to its right edge. */
  trailingPad: number;
  /** The pill's width. */
  width: number;
}

/**
 * StudioVideoHarness is the window contract the in-page harness implements. The specs await
 * init() once, then drive one capture behaviour per assertion.
 */
export interface StudioVideoHarness {
  init(): Promise<void>;
  /** Reads a frame off a map built WITHOUT the preserved back buffer. */
  proveUnpreservedCapture(): Promise<FrameReadingReport>;
  /** Reads a frame off the preserved-buffer map, with the scene's halves distinguishable. */
  provePreservedCapture(): Promise<FrameReadingReport>;
  /** Captures the same scene from two camera poses. */
  proveCaptureFollowsCamera(): Promise<MovedFrameReport>;
  /**
   * Draws the minimal overlay's pill on a 2D canvas of its own, for a sample on a climb in the
   * language given, and measures its paddings.
   */
  proveMinimalPill(language: string): Promise<PillReport>;
}

declare global {
  interface Window {
    studioVideoHarness: StudioVideoHarness;
  }
}
