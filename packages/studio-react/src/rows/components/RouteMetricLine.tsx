import { Group, Text } from "@mantine/core";

import { Glyph } from "../../internal/components/Glyph.js";
import { ASCENT_ICON_PX, METADATA_SEPARATOR } from "./RowMetadata.js";

/**
 * SEPARATOR is the shared interpunct, trimmed: the Group's own gap supplies the
 * spacing METADATA_SEPARATOR pads with, so padding it again would double it.
 */
const SEPARATOR = METADATA_SEPARATOR.trim();

/**
 * RouteMetricLineProps carry one route's already-formatted metric strings (an
 * empty string drops that metric and its separator) plus whether the line reads
 * emphasized (a chosen or previewed row bolds its values, the way the
 * suggestions panel's selected row does).
 *
 * The strings arrive formatted rather than as numbers because every surface that
 * shows them already holds the reader's unit preference, and a metric line that
 * formatted its own values would have to be handed that preference twice.
 */
interface RouteMetricLineProps {
  readonly ascent: string;
  readonly distance: string;
  readonly duration: string;
  readonly emphasized?: boolean | undefined;
}

/**
 * RouteMetricLine is the one metric grammar the studio states a route in: the
 * distance, then (when the route climbs) the ↗ ascent caption, then the
 * duration, each separated by the shared interpunct. Every surface that offers a
 * route reads it (the suggestions panel's result rows, the chat transcript's
 * suggestion cards, the import summary, and the import fork's two option cards),
 * so a route is described the same way wherever it is put in front of a reader.
 *
 * It wraps, against the theme's nowrap default for Group. The chat panel is
 * narrow and the enclosing button clips what overflows it, so nowrap here would cost
 * a duration its last glyph; a metric that spills onto a second line still reads,
 * a metric cut mid-character does not.
 */
export const RouteMetricLine = ({
  ascent,
  distance,
  duration,
  emphasized,
}: RouteMetricLineProps) => (
  <Group c="dimmed" className="mtya-route-metric-line" gap="xxs" wrap="wrap">
    {distance ? (
      <Text fw={emphasized ? 600 : undefined} size="xs">
        {distance}
      </Text>
    ) : null}
    {distance && (ascent || duration) ? <Text size="xs">{SEPARATOR}</Text> : null}
    {ascent ? (
      <>
        <Glyph name="ascent" size={ASCENT_ICON_PX} />
        <Text fw={emphasized ? 600 : undefined} size="xs">
          {ascent}
        </Text>
        {duration ? <Text size="xs">{SEPARATOR}</Text> : null}
      </>
    ) : null}
    {duration ? (
      <Text fw={emphasized ? 600 : undefined} size="xs">
        {duration}
      </Text>
    ) : null}
  </Group>
);
