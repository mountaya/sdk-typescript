import { Box } from "@mantine/core";

import { DEFAULT_WAYPOINT_COLOR } from "@mountaya/elements/icons";
import type { ElementStyle } from "@mountaya/elements-react";
import type { WaypointIcon } from "@mountaya/studio";

import { SWATCH_SIZE } from "../../rules/sizing.js";
import { WAYPOINT_FALLBACK_ICON, waypointGlyphTable } from "../rules/waypointGlyphs.js";

/**
 * GLYPH_RATIO is how much of the disc the glyph takes.
 *
 * One ratio rather than a size per call site, because the disc is drawn at several
 * diameters across these surfaces (a header accent, a row's affordance, a wizard's hero), and
 * a glyph sized independently of its disc reads as a different MARK at each of them rather
 * than as the same mark larger. Just over half leaves the ring of colour that makes a filled
 * disc read as a pin at eleven pixels.
 */
const GLYPH_RATIO = 0.55;

/**
 * PlaceMarkProps carry what a place's mark IS (its glyph and its fill, both nullable exactly
 * as the wire carries them) and how large to draw it.
 *
 * A null icon draws {@link WAYPOINT_FALLBACK_ICON} and a null colour is the shipped tint;
 * neither is an error, and a marker dropped a second ago carries both.
 */
interface PlaceMarkProps {
  readonly color: string | null;
  /**
   * Draws a soft halo of the mark's own colour around the disc.
   *
   * For the one place a mark is the SUBJECT rather than an affordance: a full-screen editor's
   * hero. At a header's size the halo reads as a smudge, which is why it is opt-in.
   */
  readonly halo?: boolean | undefined;
  readonly icon: WaypointIcon | null;
  /**
   * The disc's diameter, in pixels.
   *
   * @default SWATCH_SIZE, the size every row's disc draws at
   */
  readonly size?: number | undefined;
}

/**
 * PlaceMark is the place's own mark: its glyph, centred in a disc filled with its colour.
 *
 * It is the picture the tile server paints on the map, so a reader who clicked a pin meets the
 * same shape in the dialog that opens, which is the whole reason a dialog about one place leads
 * with it rather than with a generic "place" glyph. Every surface that shows it draws it from
 * here, so the disc, its ratio and its white glyph cannot drift between a header accent and a
 * hero.
 *
 * A Box with custom properties rather than Mantine's ColorSwatch, which renders no icon overlay,
 * and rather than an inline style, so a host can retint or resize every mark at once from one
 * ancestor.
 */
export const PlaceMark = ({ color, halo = false, icon, size = SWATCH_SIZE }: PlaceMarkProps) => {
  const Glyph = waypointGlyphTable[icon ?? WAYPOINT_FALLBACK_ICON];

  return (
    <Box
      className="mtya-place-mark"
      data-halo={halo || undefined}
      style={
        {
          "--mtya-place-mark-color": color ?? DEFAULT_WAYPOINT_COLOR,
          "--mtya-place-mark-size": `${size}px`,
        } satisfies ElementStyle
      }
    >
      <Glyph size={Math.round(size * GLYPH_RATIO)} />
    </Box>
  );
};
