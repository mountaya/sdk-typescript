/**
 * The continuous slope colour ramp: a signed grade in, a hex colour out.
 *
 * The third of three slope-colouring rules this family ships, and the reason all three are
 * named apart rather than spelled the same: they answer different questions and a reader who
 * reaches the wrong one gets a plausible colour. {@link slopeColors} buckets a whole itinerary
 * into coloured STRETCHES for a gradient; `slopeBandColor` in `@mountaya/elements/video` paints
 * one sample by its avalanche steepness BAND, symmetrically, because a 30° descent is as steep
 * as a 30° climb; this one paints one sample on a CONTINUOUS ramp that is asymmetric on purpose
 * (warm reds climbing, cool blues descending), so a reader tells the direction from the hue
 * before they read the number.
 *
 * A bare `slopeColor` would name any of the three, and two published declarations under one name
 * with two different palettes are a choice a reader cannot see; `slopeRampColor` names this one.
 * It is here because nothing in it is about React or about a studio: it is arithmetic over a
 * colour table, which is the same reason the projections and the formatters are here, and the
 * reason a Flutter port finds it.
 */

/**
 * One anchor on the ramp: a slope magnitude in degrees and the hex colour at exactly that
 * steepness. The ramp interpolates between adjacent stops, so a slope between two thresholds
 * reads a blended colour rather than snapping to a band.
 */
export interface SlopeRampStop {
  readonly color: string;
  /** Degrees, unsigned: each half of the ramp is read by magnitude. */
  readonly degrees: number;
}

/**
 * The uphill half, from flat green through yellow and orange to deep red at the steepest.
 *
 * The stops are the thresholds an uphill gradient is coloured against; a slope between two is a
 * linear blend of their colours.
 */
export const ASCENT_RAMP_STOPS: readonly SlopeRampStop[] = [
  { color: "#66BB6A", degrees: 0 },
  { color: "#66BB6A", degrees: 2 },
  { color: "#FFEB3B", degrees: 3 },
  { color: "#FF9800", degrees: 6 },
  { color: "#F44336", degrees: 11 },
  { color: "#B71C1C", degrees: 22 },
];

/**
 * The downhill half, from flat through light to deep blue at the steepest.
 *
 * It mirrors {@link ASCENT_RAMP_STOPS} at the same degree thresholds, so a downhill stretch
 * reads cool blues against the uphill warm reds at matching steepness.
 */
export const DESCENT_RAMP_STOPS: readonly SlopeRampStop[] = [
  { color: "#66BB6A", degrees: 0 },
  { color: "#64B5F6", degrees: 2 },
  { color: "#29B6F6", degrees: 3 },
  { color: "#1E88E5", degrees: 6 },
  { color: "#1565C0", degrees: 11 },
  { color: "#0D47A1", degrees: 22 },
];

/**
 * The colour of no reading: what a ramp handed no stops answers, and what a slope that is no
 * number is painted in.
 */
const NO_STOPS_COLOR = "#94a3b8";

/** parseHex converts a `#rrggbb` string to its [r, g, b] byte channels. */
const parseHex = (hex: string): [number, number, number] => [
  Number.parseInt(hex.slice(1, 3), 16),
  Number.parseInt(hex.slice(3, 5), 16),
  Number.parseInt(hex.slice(5, 7), 16),
];

/** toHex renders a 0–255 channel value as a 2-digit lowercase hex pair. */
const toHex = (channel: number): string => Math.round(channel).toString(16).padStart(2, "0");

/**
 * mixHex blends two `#rrggbb` colours channel-by-channel at the given ratio (0 returns `from`,
 * 1 returns `to`), which is the linear interpolation the ramp uses between two adjacent stops.
 */
const mixHex = (from: string, to: string, ratio: number): string => {
  const [fr, fg, fb] = parseHex(from);
  const [tr, tg, tb] = parseHex(to);

  return `#${toHex(fr + (tr - fr) * ratio)}${toHex(fg + (tg - fg) * ratio)}${toHex(fb + (tb - fb) * ratio)}`;
};

/**
 * rampColor resolves an unsigned slope magnitude against one ordered half of the ramp.
 *
 * Below the first stop or above the last clamps to that endpoint's colour; in between it blends
 * the two stops the magnitude falls across by its position in their degree gap.
 */
const rampColor = (stops: readonly SlopeRampStop[], magnitude: number): string => {
  const first = stops[0];
  const last = stops.at(-1);
  if (first === undefined || last === undefined) {
    return NO_STOPS_COLOR;
  }

  if (magnitude <= first.degrees) {
    return first.color;
  }

  if (magnitude >= last.degrees) {
    return last.color;
  }

  for (let index = 1; index < stops.length; index += 1) {
    const lower = stops[index - 1];
    const upper = stops[index];
    if (lower === undefined || upper === undefined) {
      continue;
    }

    if (magnitude <= upper.degrees) {
      const span = upper.degrees - lower.degrees;
      const ratio = span === 0 ? 0 : (magnitude - lower.degrees) / span;

      return mixHex(lower.color, upper.color, ratio);
    }
  }

  return last.color;
};

/**
 * slopeRampColor resolves a SIGNED slope angle in degrees to its colour on the ramp.
 *
 * A positive (uphill) angle reads the warm ascent half, a negative (downhill) angle the cool
 * descent half by its magnitude, and a flat slope the green floor the two share. Angles steeper
 * than the last stop clamp to its colour.
 *
 * The result is lowercased, and that is not cosmetic: an at-stop colour is returned verbatim
 * from the table above while a blended one is built channel-by-channel in lowercase, so without
 * this a caller comparing two colours for equality (a chart deciding whether a stretch needs a
 * new gradient stop) sees `#FF9800` and `#ff9800` as different paints.
 *
 * A slope that is no number (`NaN`, or a value of another type from a caller the compiler does
 * not check) is neither uphill, downhill nor flat. It reads the neutral `#94a3b8` and never the
 * green floor, which would paint a stretch with no grade as level ground.
 *
 * @param degrees The slope angle, in degrees: positive uphill, negative downhill.
 * @returns A lowercase `#rrggbb` colour.
 */
export const slopeRampColor = (degrees: number): string => {
  if (typeof degrees !== "number" || Number.isNaN(degrees)) {
    return NO_STOPS_COLOR;
  }

  if (degrees > 0) {
    return rampColor(ASCENT_RAMP_STOPS, degrees).toLowerCase();
  }

  if (degrees < 0) {
    return rampColor(DESCENT_RAMP_STOPS, -degrees).toLowerCase();
  }

  return (ASCENT_RAMP_STOPS[0]?.color ?? NO_STOPS_COLOR).toLowerCase();
};
