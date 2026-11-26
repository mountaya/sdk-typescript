/**
 * The colors a segment is drawn in, and the rules that choose them.
 *
 * They live in the rendering family because they are a function of their inputs and nothing
 * else: a palette, a position, a set of colors already taken. A consumer drawing their own
 * GeoJSON (no store, no bus, no tool context) and picking colors for a chain they assembled
 * themselves gets the same hues Mountaya's own studio picks, which is the whole point of the
 * rendering family having rules of its own.
 *
 * Each of the three assigners takes an optional PALETTE, defaulting to `LIVELY_PALETTE`. That
 * parameter is what `MapPaint.segments.palette` is for: a brand with twelve hues of its own
 * replaces the wheel and still gets these rules, rather than reimplementing "distinct from the
 * previous one", "stable per position" and "maximally spread" against their own colours. The
 * default keeps a call that states no palette a one-argument call.
 *
 * The zod validator over them, `hexColorSchema`, is `@mountaya/studio`'s. That is the rule
 * rather than an accident of this file: vocabulary crosses down as values and types, and zod
 * never does. A renderer-free entry that pulled in a schema library would hand every consumer
 * of `./style` a validation runtime to draw a line with.
 */

import { foldAsciiCapitals } from "../../rules/asciiFold.js";

/**
 * LIVELY_PALETTE is the set of vivid segment colors a new segment is auto-assigned
 * from: twelve mid-saturation hues stepping once around the wheel (red, pink, grape,
 * violet, indigo, blue, cyan, teal, green, lime, yellow, orange), so consecutive picks
 * are easy to tell apart against a base map.
 *
 * They stay raw hex literals rather than CSS custom properties, and that is a
 * constraint rather than a preference: a chosen color is persisted and painted by
 * MapLibre, and paint expressions do not resolve CSS variables. A palette spelled in
 * `var(--…)` would render as nothing on the map while looking correct in the swatch.
 */
export const LIVELY_PALETTE = [
  "#fa5252",
  "#e64980",
  "#be4bdb",
  "#7950f2",
  "#4c6ef5",
  "#228be6",
  "#15aabf",
  "#12b886",
  "#40c057",
  "#82c91e",
  "#fab005",
  "#fd7e14",
] as const;

/**
 * DEFAULT_SEGMENT_COLOR is the neutral color a segment is drawn in when it carries
 * none of its own (color null = the activity's default, which a list does not
 * resolve). It sits beside the palette rather than at either call site because both
 * begin-edit assemblers (the persisted chain's and the import draft's) must open an
 * edit in the color the row is already showing, and two literals is one drift away
 * from an edit that changes color the moment it opens.
 *
 * It stays a raw hex literal for the same reason the palette does: it feeds the map
 * edit render, where MapLibre paint expressions do not resolve CSS custom properties.
 */
export const DEFAULT_SEGMENT_COLOR = "#868e96";

/**
 * listedOr answers the palette a caller listed, or Mountaya's own for one that lists no color.
 * It is the one place a color outside the caller's palette is answered: a brand that lists its
 * colors never draws in another.
 */
const listedOr = (palette: readonly string[]): readonly string[] =>
  palette.length > 0 ? palette : LIVELY_PALETTE;

/**
 * colorAt reads a palette that lists at least one color at a position, wrapped into it: a
 * position past the end reads on from the first color, one before the first reads back from the
 * last, a fraction reads the position it is past, and a number that is none reads the first.
 */
const colorAt = (palette: readonly string[], position: number): string => {
  const index = Number.isFinite(position) ? Math.floor(position) : 0;
  const wrapped = ((index % palette.length) + palette.length) % palette.length;

  // The wrapped position is one the palette holds: the fallback satisfies the index-access
  // check and is never read.
  return palette[wrapped] ?? LIVELY_PALETTE[0];
};

/**
 * pickLivelyColor returns a random vivid color for a new segment, never equal to
 * the previous segment's color so an appended segment is visually distinct from
 * the one it continues. The comparison is case-insensitive so a stored color set
 * by a picker (which may upper- or lower-case the hex) still excludes its own
 * swatch. With a palette far larger than two, a uniform pick over the remaining
 * colors stays well-distributed.
 *
 * `random` is the SEAM, and it is the third parameter rather than a reach for `Math.random`
 * because this is a rule rather than an effect. Every other function in this module is a
 * function of its arguments, and a hidden draw would make this one read as deterministic while
 * it is not, so a suite could only assert the shape of what it returned and a second language
 * could only reproduce the distribution rather than the answer. Defaulted, so a human appending
 * a segment one at a time still gets a draw.
 *
 * The answer is always a color of the palette given, whatever the draw: one at or past 1 reads
 * the pool's last color, and one under 0 or that is no number its first. A palette that lists
 * no color is read as {@link LIVELY_PALETTE}.
 *
 * @param previousColor The color of the segment the new one continues, or nothing.
 * @param palette The wheel to pick from.
 * @param random Draws a number in `[0, 1)`.
 * @default palette {@link LIVELY_PALETTE}
 * @default random `Math.random`
 */
export const pickLivelyColor = (
  previousColor?: string | null,
  palette: readonly string[] = LIVELY_PALETTE,
  random: () => number = Math.random,
): string => {
  const listed = listedOr(palette);
  const previous = previousColor?.toLowerCase();
  const candidates = listed.filter((color) => color.toLowerCase() !== previous);
  const pool: readonly string[] = candidates.length > 0 ? candidates : listed;

  // A draw is in [0, 1), and a seam may answer outside it: the position is held to the pool's
  // own, so the color is one the caller listed whatever the draw.
  const drawn = Math.floor(random() * pool.length);
  const position = Number.isFinite(drawn) ? Math.min(Math.max(drawn, 0), pool.length - 1) : 0;

  return colorAt(pool, position);
};

/**
 * segmentColorAt returns the palette color for a segment at a given 0-based
 * position, wrapping the palette once the position exceeds its length. It is the
 * deterministic counterpart to pickLivelyColor: where a human appending a segment
 * one at a time wants a color distinct from its predecessor (a random draw), a
 * batch projection that materialises a whole ordered list at once (an imported
 * draft) wants each position to map to a stable swatch, so the same source
 * always colors the same way and the positional `Segment #N` labels read against
 * an even spread of hues. The palette spans the wheel, so adjacent positions stay
 * easy to tell apart.
 *
 * The answer is always a color of the palette given: a position before the first wraps back
 * from the last, a fraction reads the position it is past, and a number that is none reads the
 * first. A palette that lists no color is read as {@link LIVELY_PALETTE}.
 *
 * @param index The segment's 0-based position.
 * @param palette The wheel to read.
 * @default palette {@link LIVELY_PALETTE}
 */
export const segmentColorAt = (
  index: number,
  palette: readonly string[] = LIVELY_PALETTE,
): string => colorAt(listedOr(palette), index);

/**
 * assignDistinctColors returns `count` colors of the palette given for a batch of items
 * shown side by side (the fresh suggestion candidates), each distinct from the
 * others and from every `reserved` color, spread as widely across the hue wheel as
 * the remaining palette allows. It is deterministic (no random draw), so a
 * regenerate that keeps some candidates and refills the rest assigns the fresh
 * colors stably (the same reserved set always yields the same fresh colors), which
 * keeps the result testable and the rows from reshuffling color on every batch.
 *
 * The palette is already ordered around the wheel, so "maximally spread" reduces to
 * picking evenly-strided entries from the colors still available (the palette minus
 * the reserved ones, in palette order): an even stride over a wheel-ordered list
 * maximizes the angular gap between consecutive picks. When more colors are asked
 * for than remain available, the available colors are reused in order (the wheel
 * wraps), so the function is total (it always returns exactly `count` entries)
 * rather than running short. A non-positive `count` returns an empty list. Every color is one
 * of the palette given, and a palette that lists none is read as {@link LIVELY_PALETTE}.
 *
 * @param count How many colors to answer.
 * @param reserved The colors already shown, which the answer avoids while the palette allows.
 * @param palette The wheel to pick from.
 * @default palette {@link LIVELY_PALETTE}
 */
export const assignDistinctColors = (
  count: number,
  reserved: readonly string[],
  palette: readonly string[] = LIVELY_PALETTE,
): string[] => {
  if (count <= 0) {
    return [];
  }

  const listed = listedOr(palette);
  // ASCII capitals alone fold: a colour is written in ASCII, and a Unicode fold would read the
  // Kelvin sign as a `k` and reserve a colour nobody showed.
  const taken = new Set<string>(reserved.map(foldAsciiCapitals));
  const available = listed.filter((color) => !taken.has(foldAsciiCapitals(color)));

  // Every reserved color covered the whole palette: fall back to the full wheel so
  // the batch still gets distinct, spread colors rather than nothing to pick from.
  const pool: readonly string[] = available.length > 0 ? available : listed;

  // An even stride over the wheel-ordered pool maximizes the gap between consecutive
  // picks. Round the stride down to at least one so a pool smaller than `count`
  // walks one-by-one (then wraps), keeping the picks as separated as the pool allows.
  const stride = Math.max(1, Math.floor(pool.length / count));

  const colors: string[] = [];
  for (let i = 0; i < count; i++) {
    // Wrap the strided index so a `count` larger than the pool reuses colors from the
    // top of the wheel.
    colors.push(colorAt(pool, i * stride));
  }

  return colors;
};
