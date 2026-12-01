import { Box, Tooltip } from "@mantine/core";

import { useMountayaMarkerIcons } from "@mountaya/elements-react";
import { activityMarkerIcon } from "@mountaya/elements/icons";
import type { RestActivitySlug } from "@mountaya/studio";

import { MarkerGlyph } from "../../internal/components/MarkerGlyph.js";

/**
 * GLYPH_TO_BADGE_RATIO keeps the glyph proportional to the badge: a 1rem glyph inside a 1.75rem
 * chip. A custom badge size scales the glyph by this ratio unless `glyphSize` overrides it.
 */
const GLYPH_TO_BADGE_RATIO = 1 / 1.75;

/** The tooltip reads at the xs size the studio's other tooltips do. Hoisted for a stable ref. */
const activityTooltipStyles = { tooltip: { fontSize: "var(--mantine-font-size-xs)" } };

/**
 * ActivityIconProps carry the activity whose silhouette the badge draws.
 *
 * `size` is any CSS length, so a taller surface can render a larger chip than a list row;
 * `glyphSize` overrides the proportional default for the inner glyph. `label` is the resolved
 * activity name (this package ships no i18n runtime), and adding it turns the badge from
 * decorative into a named affordance with a tooltip.
 */
export interface ActivityIconProps {
  glyphSize?: string | undefined;
  label?: string | undefined;
  size?: string | undefined;
  slug: RestActivitySlug;
}

/**
 * A plain `rem` length as CSS writes a number: digits, with at most one fraction that holds at
 * least one digit. `1.2.3rem` and `1.rem` are no lengths, and match nothing.
 */
const remLengthPattern = /^(\d+(?:\.\d+)?|\.\d+)rem$/;

/**
 * proportionalGlyphSize scales the glyph to the badge when both are plain `rem` lengths, so a
 * larger chip gets a proportional glyph with no second prop. A non-rem or unparseable size
 * leaves the glyph at its default, which a caller can still override.
 */
const proportionalGlyphSize = (size: string): string | undefined => {
  const match = remLengthPattern.exec(size.trim());
  if (!match) {
    return undefined;
  }

  return `${Number(match[1]) * GLYPH_TO_BADGE_RATIO}rem`;
};

/**
 * ActivityIcon is the activity badge a row, a header or a dialog subject leads with: the
 * activity's silhouette in a soft tinted chip.
 *
 * Its colours are the sheet's `--mtya-activity-badge-bg` and `--mtya-activity-glyph-color`, so
 * the studio's dark scheme and a host's `tokens` reach every badge; only the two sizes are
 * written on the element. `size` defaults to `1.75rem`.
 *
 * The artwork comes from the provider's marker glyph set (`markerIcons`) rather than from an
 * asset this package ships, which is what lets it exist at all: the silhouettes are a
 * vocabulary a consumer supplies for their own activities, resolved through
 * `activityMarkerIcon`, and it answers null for a slug the installed set has no artwork for. A
 * badge with nothing to draw renders NOTHING rather than a bare tinted square: an empty chip in
 * a row reads as a broken image, where an absent one reads as a row whose activity simply has
 * no mark.
 *
 * It is decorative unless `label` is given (the row's name already carries the itinerary's
 * identity), so the unlabelled badge is hidden from assistive technology. A LABELLED one is a
 * graphic that means something, so it takes `role="img"` with the name rather than only a
 * tooltip: a tooltip is pointer-only, and a badge whose whole content is a picture would
 * otherwise be announced as nothing at all to a reader who never hovers.
 */
export const ActivityIcon = ({ glyphSize, label, size = "1.75rem", slug }: ActivityIconProps) => {
  const glyph = activityMarkerIcon(useMountayaMarkerIcons(), slug);

  if (glyph === null) {
    return null;
  }

  const resolvedGlyphSize = glyphSize ?? proportionalGlyphSize(size);

  const badge = (
    <Box
      aria-hidden={label ? undefined : true}
      aria-label={label}
      className="mtya-activity-badge"
      role={label ? "img" : undefined}
      style={{
        "--mtya-activity-badge-size": size,
        ...(resolvedGlyphSize ? { "--mtya-activity-glyph-size": resolvedGlyphSize } : {}),
      }}
    >
      <MarkerGlyph className="mtya-activity-glyph" name={glyph} />
    </Box>
  );

  return label ? (
    <Tooltip label={label} position="top" styles={activityTooltipStyles}>
      {badge}
    </Tooltip>
  ) : (
    badge
  );
};
