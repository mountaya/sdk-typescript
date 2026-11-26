import { graphemeSegmenter } from "./intl.js";

/**
 * The text an amenity's badge is written as where the installed glyph set cannot draw its glyph.
 *
 * A badge stands for a service the itinerary genuinely carries, so a set with no `amenity-*`
 * family must not leave it empty: where a table cell has room for the word it is written as the
 * service's name, and where a badge stands in a profile's narrow stack, as its first letter.
 * Beside a label of its own it says nothing the label does not, and is written as nothing.
 */

/**
 * BadgeSurface is where an amenity's badge stands: in a table's cell, in a profile's stack, or
 * beside a label that names the amenity already.
 */
export type BadgeSurface = "cell" | "labelled" | "stack";

/**
 * badgeFallback answers the text that stands in an amenity's badge where the set cannot draw its
 * glyph: the amenity's name in a table cell, that name's first letter in capitals in a profile's
 * stack, and nothing beside a label of its own, which already says it.
 *
 * The first letter is the first character a reader sees, never the first code unit: a letter
 * written with a combining accent keeps its accent, and an emoji is never cut in half.
 *
 * @param name The amenity's name, in the reader's language.
 * @param surface Where the badge stands.
 * @returns The text to write in place of the glyph, or `null` for nothing.
 */
export const badgeFallback = (name: string, surface: BadgeSurface): string | null =>
  surface === "cell"
    ? name
    : surface === "stack"
      ? (graphemeSegmenter().segment(name).containing(0)?.segment ?? "").toUpperCase()
      : null;
