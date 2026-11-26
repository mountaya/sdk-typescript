/**
 * The sprite ids the tile contract puts in an `icon-image` expression.
 *
 * A waypoint's marker is not a glyph the style ships: it is a sprite generated on demand, for
 * an icon AND a colour, because a per-segment hue means the same glyph is a different image.
 * The tile server emits these ids in its vector tiles and a renderer answers `styleimagemissing`
 * by rasterizing one, so the two sides have to spell the id identically or the layer references
 * an image nothing registers.
 *
 * That failure is the reason this is published rather than left to each renderer. **MapLibre
 * logs a missing image and draws nothing** (no throw, no error event), so a drifted prefix
 * reads as "the waypoints did not load", which is indistinguishable from a dozen other causes
 * and points at none of them.
 *
 * One spelling serves every reader: the draft-marker renderer here, and Mountaya's own studio,
 * in its preview overlay and in the `styleimagemissing` handler that answers them all. A copy
 * per reader would be locally correct, carry a comment saying it MIRRORED the contract, and
 * drift with nothing comparing them.
 */

import { foldAsciiCapitals } from "../../rules/asciiFold.js";

/**
 * The namespace every waypoint sprite id starts with.
 *
 * Exported beside the builder because a `styleimagemissing` handler matches on the prefix to
 * decide whether an id is one of ours before it parses the rest: it cannot use the builder,
 * which runs in the other direction.
 */
export const WAYPOINT_ICON_PREFIX = "section-icon-";

/**
 * spriteColorKey writes a colour as a sprite id spells it: one leading `#` dropped and the ASCII
 * capitals folded, every other character kept as written.
 *
 * Only a LEADING `#` goes, and only A to Z fold, because the id is compared as a string and the
 * tile server writes it so: a `#` inside the colour, or a capital outside ASCII, is part of the
 * colour as given, and dropping or folding it would name a sprite the tiles never ask for.
 *
 * @param color The colour as given, `#rrggbb` in either case.
 * @returns The colour as the sprite id writes it.
 */
export const spriteColorKey = (color: string): string =>
  foldAsciiCapitals(color.startsWith("#") ? color.slice(1) : color);

/**
 * waypointIconImageId builds the sprite id for an icon and a colour.
 *
 * `section-icon-<icon>-<six lowercase hex digits>`. A leading `#` goes and the ASCII capitals
 * fold, because that is what the tile server emits and an id is compared as a string: `#7A5AF8`
 * and `7a5af8` name two different sprites, one of which is never registered.
 */
export const waypointIconImageId = (icon: string, color: string): string =>
  `${WAYPOINT_ICON_PREFIX}${icon}-${spriteColorKey(color)}`;
