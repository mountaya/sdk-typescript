/**
 * Every closed vocabulary a camera plan is written in, as values.
 *
 * One tuple per vocabulary, declared once. `@mountaya/studio` builds the zod enum from each, so
 * a plan can be composed, interpolated and recorded without a validation runtime, and a Dart or
 * Swift port has a list to read rather than a schema to reverse-engineer.
 *
 * The plan, the presets and the studio's output schema all import DOWN to this module, so none
 * of them restates a vocabulary and no module cycle has to be routed around: the encoder's
 * resolution, frame rate and format, and the frame aspect ({@link CAMERA_ASPECTS}), each have
 * this one home.
 */

/**
 * CAMERA_BEARING_MODES names how a shot chooses its heading: `follow` tracks the route's own
 * direction of travel, `locked` holds the previous shot's heading, and `value` takes the
 * explicit `bearingDeg` the shot carries.
 *
 * A locked shot holds the heading resolved for the shot before it, whatever mode chose that one,
 * so a run of locked shots holds one heading. A locked first shot has no shot before it and
 * holds the route's overall heading, from its first vertex toward its last. A route that ends
 * where it starts has no such heading, and the shot holds the one the route sets out on.
 */
export const CAMERA_BEARING_MODES = ["follow", "locked", "value"] as const;

/** CameraBearingMode names how a shot chooses its heading: one of {@link CAMERA_BEARING_MODES}. */
export type CameraBearingMode = (typeof CAMERA_BEARING_MODES)[number];

/**
 * CAMERA_MODES names the camera direction a plan is authored in.
 *
 * **The order is the order the mode cards render in**, with `director`, the mode an
 * organization's itinerary offers, last. So the picker reads this tuple as well as the validator,
 * and reordering it reorders the UI. That is deliberate: one list, one order, no second array
 * agreeing with it.
 */
export const CAMERA_MODES = [
  "smart",
  "cinematic",
  "drone",
  "helicopter",
  "chase",
  "overview",
  "director",
] as const;

/** CameraMode names the camera direction a plan is authored in. */
export type CameraMode = (typeof CAMERA_MODES)[number];

/**
 * CAMERA_OUTPUT_FORMATS names the encoder container/codec a recording targets. `mp4` (H.264) is
 * the broadly-compatible default; the two WebM members are reserved for the custom-encoder
 * controls a later surface adds, so the value space is in place from the first plan.
 */
export const CAMERA_OUTPUT_FORMATS = ["mp4", "webm-vp9", "webm-vp8"] as const;

/** CameraOutputFormat names the encoder container/codec. */
export type CameraOutputFormat = (typeof CAMERA_OUTPUT_FORMATS)[number];

/** CAMERA_RESOLUTIONS names the recording's vertical resolution. `1080p` is the default. */
export const CAMERA_RESOLUTIONS = ["720p", "1080p", "1440p", "2160p"] as const;

/** CameraResolution names the recording's vertical resolution. */
export type CameraResolution = (typeof CAMERA_RESOLUTIONS)[number];

/**
 * CAMERA_FPS is the recording frame rate, constrained to the three rates the encoder supports.
 *
 * Numbers rather than strings, so the value the track resolver divides by is the value the
 * picker offers: a frame rate that had to be parsed out of `"30"` at each use is a frame rate
 * somebody eventually forgets to parse.
 */
export const CAMERA_FPS = [24, 30, 60] as const;

/** CameraFps is the recording frame rate. */
export type CameraFps = (typeof CAMERA_FPS)[number];

/**
 * CAMERA_ASPECTS names the frame shape a recording is composed for.
 *
 * One tuple for the output schema, the preset template and `aspectRatio`'s parameter, so a
 * shape added here reaches all three at once.
 */
export const CAMERA_ASPECTS = ["16:9", "9:16", "1:1"] as const;

/** CameraAspect names the frame shape a recording is composed for. */
export type CameraAspect = (typeof CAMERA_ASPECTS)[number];

/**
 * VIDEO_PRESETS_AVAILABLE names the framing preset the wizard's first choice applies.
 *
 * `vertical` (9:16), `widescreen` (16:9) and `square` (1:1) are ready-made templates for the
 * platforms a video is posted to: the same 1080p H.264 30 fps recipe, differing only in frame
 * shape. `custom` is the escape hatch that reveals the full encoder matrix.
 */
export const VIDEO_PRESETS_AVAILABLE = ["vertical", "widescreen", "square", "custom"] as const;

/** VideoPreset names the framing preset the wizard's first choice applies. */
export type VideoPreset = (typeof VIDEO_PRESETS_AVAILABLE)[number];

/**
 * QUALITY_TIERS names the encoder quality tier the Custom matrix exposes, which, paired with
 * the resolution and fps, picks a bitrate rather than letting the user type a raw Mbps.
 */
export const QUALITY_TIERS = ["low", "medium", "high"] as const;

/** Quality names the encoder quality tier. */
export type Quality = (typeof QUALITY_TIERS)[number];

/** PROFILE_DESIGNS names how the elevation profile overlay is drawn over a recording. */
export const PROFILE_DESIGNS = ["graph", "strip", "minimal"] as const;

/** ProfileDesign names how the elevation profile overlay is drawn. */
export type ProfileDesign = (typeof PROFILE_DESIGNS)[number];

/**
 * VIDEO_RECORDING_PHASES names the stages a recording run walks, in the order it walks them.
 *
 * `preparing` is the setup before the frame loop (sizing buffers, settling the first tiles),
 * `recording` is the loop that captures and encodes a frame at a time, and `encoding` is the
 * muxer's finalize, which can take seconds on a long output: the loop is done and the file is
 * still being written. A preview reports `recording` alone.
 *
 * Declared here, with no renderer behind it, so a package that validates a recording's status
 * builds its enum from this tuple and never reads the editor's entry for it.
 */
export const VIDEO_RECORDING_PHASES = ["preparing", "recording", "encoding"] as const;

/** VideoRecordingPhase names the stage a recording run is in, so a readout can label the work. */
export type VideoRecordingPhase = (typeof VIDEO_RECORDING_PHASES)[number];
