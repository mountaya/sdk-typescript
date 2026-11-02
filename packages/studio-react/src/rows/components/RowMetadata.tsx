import { Group, Text } from "@mantine/core";

import { Glyph } from "../../internal/components/Glyph.js";

/**
 * METADATA_SEPARATOR joins the parts of a metadata line.
 *
 * An interpunct with spaces, and it lives here rather than in a locale bank because it is
 * TYPOGRAPHY: every language that writes a metadata line writes it with this mark, and a
 * translator asked to supply one would be asked to make a typesetting decision. The renderer
 * below trims it, because a flex gap already spaces the parts; the padded form is what a
 * caller joining the same parts into one STRING needs.
 */
export const METADATA_SEPARATOR = " · ";

/**
 * joinMetadata builds one metadata line from its candidate parts.
 *
 * Empty parts are dropped BEFORE the join, so a separator only ever sits between two present
 * values. That is what lets a caller hand the formatters' results straight in: each returns an
 * empty string for a metric the record does not carry, and guarding every one at the call site
 * would be the same check written three times per row.
 *
 * The padded separator rather than the trimmed one, because this produces a STRING: there is
 * no flex gap to do the spacing, which is the difference between this and {@link RowMetadata}.
 *
 * @example
 * ```ts
 * joinMetadata(["12.4 km", "", "3h 20min"]); // "12.4 km · 3h 20min"
 * ```
 */
export const joinMetadata = (parts: readonly string[]): string =>
  parts.filter((part) => part.length > 0).join(METADATA_SEPARATOR);

/**
 * ASCENT_ICON_PX runs the ascent glyph a touch under the xs icon token (14) so the
 * small trend arrow reads as a caption beside the ascent value rather than
 * competing with the dimmed text it annotates. It is the same role the elevation
 * profile gives the ascent glyph as its ascent caption, and the size a route's metric line
 * gives it beside the same value.
 */
export const ASCENT_ICON_PX = 12;

/**
 * RowMetadataProps carry the already-formatted metadata parts a row renders on its
 * dimmed second line: the total `distance` and the total `ascent`, each a string
 * the caller formatted in the viewer's units (an empty string for an absent
 * metric, matching the distance/elevation formatters). The renderer drops the
 * empty parts so the separator and the ascent caption appear only beside present
 * values.
 */
export interface RowMetadataProps {
  ascent: string;
  distance: string;
}

/**
 * RowMetadata renders a row's dimmed metadata line as inline elements rather than
 * a joined string: the distance text, an interpunct separator, then a small
 * ascent glyph immediately left of the ascent value, the same icon the
 * elevation profile uses to caption ascent, so the trend arrow reads as "elevation
 * gain" at a glance. Each part is optional and the chrome around it follows: the
 * separator shows only when both a distance and an ascent are present, and the
 * icon + ascent show only when an ascent is present, mirroring how joinMetadata
 * drops empty parts. With neither part present the renderer returns null so the
 * row collapses to its name alone. Shared by the itinerary row and its segment
 * rows so both read with one metadata treatment.
 */
export const RowMetadata = ({ ascent, distance }: RowMetadataProps) => {
  const hasDistance = distance.length > 0;
  const hasAscent = ascent.length > 0;

  if (!hasDistance && !hasAscent) {
    return null;
  }

  // One dimmed color on the flex container drives both the text and the
  // currentColor-stroked ascent glyph, so the caption arrow reads as dimmed as
  // the values it sits beside without restating the color on each child.
  return (
    <Group c="dimmed" gap="xxs">
      {hasDistance ? <Text size="xs">{distance}</Text> : null}
      {hasDistance && hasAscent ? <Text size="xs">{METADATA_SEPARATOR.trim()}</Text> : null}
      {hasAscent ? (
        <Group gap="xxs">
          <Glyph name="ascent" size={ASCENT_ICON_PX} />
          <Text size="xs">{ascent}</Text>
        </Group>
      ) : null}
    </Group>
  );
};
