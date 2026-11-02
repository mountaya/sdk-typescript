import type { CameraOutput, ShotCamera } from "../../camera/rules/plan.js";
import type { ProfileSample } from "../../camera/rules/profileSamples.js";
import type { ProfileDesign, VideoRecordingPhase } from "../../camera/rules/vocabulary.js";
import type { UnitFormatOptions } from "../../profile/index.js";

/**
 * RecordingCamera is the per-frame camera a flight plays and a recording captures: the [lng, lat]
 * `center` to look at, the `zoom`, the `pitch` in degrees and the `bearing` in degrees. Every
 * channel is present. The map receives resolved poses and does no track or spline maths: the
 * caller resolves a plan into an array of these and hands it to the map client's `recordPoses`.
 *
 * It is the published `ShotCamera` of `@mountaya/elements/camera`, whose renderer-free rules
 * resolve it. It has the shape of the root's `Camera`, so a pose read off a live map seeds a plan
 * and a planned pose flies back to the map, but it names a pose a director composed rather than the
 * one the map stands at.
 */
export type RecordingCamera = ShotCamera;

/**
 * RecordOutput is the render-free encoder configuration a recording targets: the
 * container `format`, the vertical `resolution`, the frame rate `fps`, the frame
 * `aspect`, and an optional `bitrateMbps` override (absent lets the encoder pick a
 * bitrate from the resolution and frame rate). The map resolves `resolution` +
 * `aspect` to a pixel size and `format` to a codec/container at record time.
 *
 * The published `CameraOutput` projected onto the fields the recorder reads, rather
 * than a hand-kept copy of them. `preset` and `quality` are the wizard's own (they
 * seed an output and are never read at record time) so the projection is what makes
 * "the encoder slice" a type instead of a claim in a comment. A field renamed or
 * retyped upstream fails here at compile time, and a field DROPPED upstream fails
 * the `Pick` itself.
 */
export type RecordOutput = Pick<
  CameraOutput,
  "aspect" | "bitrateMbps" | "format" | "fps" | "resolution"
>;

/**
 * RecordProfile is the live profile overlay's recording input handed across the recordPoses
 * seam. Absent on a recording, no overlay is composited.
 *
 * This is the ONE name for that shape, on both sides of the seam. The interface declares
 * it and the recorder consumes it, so a field added here reaches the implementation by
 * compiling rather than by two declarations happening to agree.
 *
 * All its fields are the PUBLISHED types, not twins of them. A readout and a unit triple
 * restated field for field would need a compile-time gate to hold the copies together, and
 * nothing requires the copies: the renderer may read this package's own renderer-free
 * entries, and several modules in this tree already do, some naming `ProfileSample`
 * directly.
 */
export interface RecordProfile {
  /**
   * The overlay's design: one of the members `profileDesignSchema` parses, the enum the wizard
   * parses and the overlay renderer switches on.
   */
  design: ProfileDesign;
  /** The video-scoped unit format every number of the overlay renders through. */
  format: UnitFormatOptions;
  /**
   * The readout of each frame, index-aligned with the poses: `samples[i]` is the readout for
   * pose i.
   */
  samples: ProfileSample[];
}

// The stages a recording run walks are declared once, with no renderer behind them, and
// published from here under the same name for the readers of the editor's entry.
export type { VideoRecordingPhase };

/**
 * VideoProgress is the readout a preview or recording emits as it advances: the
 * completion `fraction` (0..1) and the `phase` the run is in. A preview reports
 * only the `recording` phase (its rAF camera fly); a recording walks
 * `preparing` → `recording` → `encoding`.
 */
export interface VideoProgress {
  /** How far the run has come, from 0 to 1. */
  fraction: number;
  /** The stage the run is in. A preview reports `recording` alone. */
  phase: VideoRecordingPhase;
}

/**
 * VideoRecordingResult is the outcome of a recordPoses run: the encoded `blob`,
 * whether the run was `cancelled`, the `error` a failed run stopped on, and the
 * file `extension` the chosen container resolves to (e.g. "mp4"). The result is
 * always resolved, because recordPoses never rejects, so a caller branches on the
 * fields rather than on a thrown error.
 *
 * No blob comes back from a cancel, a refusal or a failure. A cancel has `cancelled`
 * true and no `reason`. A run that could not start, which nobody cancelled, has
 * `cancelled` true and `reason: "unavailable"`. A failure has `cancelled` false and
 * an `error`. A recorder a host supplies may also resolve `cancelled` false with
 * neither.
 */
export interface VideoRecordingResult {
  /** The encoded video, or null for a cancel, a refusal or a failure. */
  blob: Blob | null;
  /**
   * Whether the run ended with no file and no failure: `true` for a cancel and for a run that
   * could not start.
   */
  cancelled: boolean;
  /**
   * The failure that stopped the run: a missing `mediabunny`, a composite surface, frame
   * capture or encoder that could not be built, or a capture or encode that threw. Set only
   * on a failed run, which also has `blob` null and `cancelled` false. Absent on every other
   * outcome.
   */
  error?: Error | undefined;
  /** The file extension the chosen container resolves to, such as `mp4`. */
  extension: string;
  /**
   * Why a run with no blob and `cancelled` true did not record. `unavailable` is a run that
   * could not start, which nobody cancelled: no recorder wired to the map, no pose to capture,
   * no drawing buffer to read, a canvas under the minimum size, no 2D context to composite in,
   * a first frame that read black. Absent on a cancel and on every other outcome.
   */
  reason?: "unavailable" | undefined;
}
