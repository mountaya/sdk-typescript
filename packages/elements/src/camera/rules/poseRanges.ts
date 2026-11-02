/**
 * The ranges a pose's pitch and zoom are held to, declared once for every rule that writes one.
 *
 * A generator writes a shot's pitch and zoom, the spline interpolates them, and the track
 * resolver writes the pose a frame is flown at. Each holds the value to the same range and reads
 * a value that is no number as the same neutral pose, so a degenerate input answers one framing
 * whichever of them meets it first.
 */

/** The tilt ceiling a renderer takes, in degrees: MapLibre's. */
const PITCH_DEG_MAX = 85;

/** The highest zoom a shot states. */
const ZOOM_MAX = 22;

/** The pitch of the neutral pose, in degrees: the one a value that is no number reads as. */
const NEUTRAL_PITCH_DEG = 60;

/** The zoom of the neutral pose: the one a value that is no number reads as. */
const NEUTRAL_ZOOM = 14;

/**
 * clampPitch holds a pitch within [0, 85], the tilt range a renderer takes.
 *
 * @param value A pitch in degrees.
 * @returns The pitch within the range, and 60 for a value that is no finite number.
 */
export const clampPitch = (value: number): number =>
  Math.max(0, Math.min(PITCH_DEG_MAX, Number.isFinite(value) ? value : NEUTRAL_PITCH_DEG));

/**
 * clampZoom holds a zoom within [0, 22], the range a shot states one in.
 *
 * @param value A zoom level.
 * @returns The zoom within the range, and 14 for a value that is no finite number.
 */
export const clampZoom = (value: number): number =>
  Math.max(0, Math.min(ZOOM_MAX, Number.isFinite(value) ? value : NEUTRAL_ZOOM));
