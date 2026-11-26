/**
 * The glyph a place is marked with where the installed set cannot draw its own.
 *
 * A host chooses the set, and a set may hold less than the vocabulary: a licensed set built before
 * a waypoint icon was added, a partial set chained over nothing. A place still needs a mark on it,
 * so it is drawn with the fallback pin rather than with nothing. An amenity's badge falls back to
 * words instead (`badgeFallback` in `@mountaya/elements/profile`), and a control's glyph to nothing.
 */

import type { IconProvider } from "./provider.js";
import { WAYPOINT_FALLBACK_GLYPH } from "./waypoints.js";

/**
 * placeGlyph answers the glyph a place is marked with: its own where the set draws it, and the
 * fallback pin, `map-pin`, where the set cannot draw it or the place names none.
 *
 * @param icons The set the mark is drawn from.
 * @param glyph The place's own glyph, or `undefined` where it names none.
 */
export const placeGlyph = (icons: Pick<IconProvider, "has">, glyph: string | undefined): string =>
  glyph !== undefined && icons.has(glyph) ? glyph : WAYPOINT_FALLBACK_GLYPH;
