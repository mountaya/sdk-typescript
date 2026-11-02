import { Box, Group, Text, Tooltip } from "@mantine/core";
import type { CSSProperties } from "react";
import { useMemo } from "react";

import {
  type InfoBand,
  PROFILE_LABEL_COLUMN,
  PROFILE_PLOT_RIGHT_INSET,
} from "@mountaya/elements/profile";
import { convertProportion } from "@mountaya/elements/units";

import { useStudioFormatters } from "../../headless/providers/studio.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { PROFILE_CURSOR_LINE_COLOR } from "../rules/profileCursor.js";

/** The sections these words come from. */
const SECTIONS = ["profile"] as const;

/**
 * ProfileBarProps drive one colored category strip beneath the elevation chart.
 * `bands` are the value stretches placed on the distance axis; `totalKm` is the
 * profile's full distance the stretches are positioned against; `colorOf` resolves
 * a band's fill and `labelOf` its hover-tooltip label; `label` captions the row; and
 * `activeFraction` (0–1, or null) draws the synced vertical line at the chart
 * cursor's position. Generic over the band value so the surface and way-type bars
 * share one strip.
 */
export interface ProfileBarProps<T> {
  activeFraction: number | null;
  bands: InfoBand<T>[];
  colorOf: (value: T) => string;
  label: string;
  labelOf: (value: T) => string;
  totalKm: number;
}

/**
 * BAR_HEIGHT is the strip's pixel height: a thin band that reads as a legend
 * stripe under the chart without competing with the elevation curve.
 */
const BAR_HEIGHT = 6;

/**
 * barTooltipStyles shrinks each band's hover tooltip to an extra-small font and
 * tight padding so the readout stays compact over the dense profile. Hoisted so the
 * same object is shared across every band rather than rebuilt per render.
 */
const barTooltipStyles = {
  tooltip: {
    fontSize: "var(--mantine-font-size-xs)",
    padding: "calc(var(--mantine-spacing-xxs) / 2) var(--mantine-spacing-xxs)",
  },
};

/**
 * labelStyle sizes the label column to the gutter the chart is inset by, so the caption
 * sits beside the strip and the strip starts exactly where the curve does; `flexShrink: 0`
 * keeps it from collapsing inside the Group's `wrap="nowrap"` flex row. The right pad is
 * applied separately via the `pr` token so the caption breathes away from the bar's edge.
 * Hoisted so the object is shared rather than rebuilt on every chart-hover pointermove.
 * Mantine has no width-from-px-constant or flex-shrink prop.
 */
const labelStyle = { flexShrink: 0, width: PROFILE_LABEL_COLUMN } satisfies CSSProperties;

/**
 * stripBaseStyle is the bar's container: `flex: 1` fills the remaining row, the
 * `marginRight` ends the strip where the chart's own plot ends (the shared right inset), the
 * fixed BAR_HEIGHT renders the strip at a uniform height, and position:relative anchors the
 * absolute-positioned band children. The active-cursor variant spreads this and adds the
 * `--mtya-profile-cursor-x` custom property the cursor line reads. Hoisted so the base object is
 * shared rather than rebuilt on every pointermove.
 */
const stripBaseStyle = {
  flex: 1,
  height: BAR_HEIGHT,
  marginRight: PROFILE_PLOT_RIGHT_INSET,
  position: "relative",
} satisfies CSSProperties;

/**
 * cursorLineStyle is the synced cursor line drawn over the bands. Its horizontal
 * position is a `--mtya-profile-cursor-x` custom property the parent strip sets from the
 * chart hover fraction, so the line follows the cursor without rebuilding this
 * object per pointermove; `pointerEvents: none` keeps it from blocking band hover. The
 * tint is the shared scheme-aware PROFILE_CURSOR_LINE_COLOR (the same the chart's cursor
 * line uses). Mantine has no absolute-position or pointer-events prop.
 */
const cursorLineStyle = {
  backgroundColor: PROFILE_CURSOR_LINE_COLOR,
  height: "100%",
  left: "var(--mtya-profile-cursor-x)",
  opacity: 0.6,
  pointerEvents: "none",
  position: "absolute",
  width: 1,
} satisfies CSSProperties;

/**
 * ProfileBar draws one category strip: the band stretches as colored cells laid
 * along the distance axis (positioned by their start/end fraction of the total
 * distance), captioned by a dimmed label, with the synced vertical line drawn over
 * them at the active fraction. Each cell carries a Mantine tooltip reading its label
 * paired with its share of the current view (the band's rounded width percent), so a
 * hover reads both what it is and how much of the route it covers. It renders nothing
 * when there are no bands, so a profile with no surface or way-type analysis simply
 * omits the row. Presentational only: the bands, colors, and active fraction are all
 * resolved by the panel.
 */
export const ProfileBar = <T,>({
  activeFraction,
  bands,
  colorOf,
  label,
  labelOf,
  totalKm,
}: ProfileBarProps<T>) => {
  const { formatPercent } = useStudioFormatters();
  const words = useStudioScopedStrings(SECTIONS);
  // The band cells depend only on the data (bands, totalKm) and the color/label
  // resolvers, never on the cursor position, so memoizing the rendered cell array
  // keeps a chart-hover pointermove from rebuilding every cell node; only the
  // cursor line below re-renders as the fraction moves.
  const cells = useMemo(
    () =>
      bands.map((band, index) => {
        const left = convertProportion(
          Math.min(band.startKm, totalKm) / totalKm,
          "ratio",
          "percent",
        );
        // The band's share of the route, kept as a RATIO and turned into a CSS percentage
        // once. The tooltip wants the ratio (`formatPercent` multiplies and writes the sign the
        // locale's way, which `${Math.round(width)}%` could not), and the style wants the
        // percentage, so deriving one from the other keeps them the same number.
        const share = Math.max(0, band.endKm - band.startKm) / totalKm;
        const width = convertProportion(share, "ratio", "percent");
        // Only the outermost corners round, so the interior segment edges stay
        // square and the bands read as one continuous bar.
        const isFirst = index === 0;
        const isLast = index === bands.length - 1;

        return (
          // The tooltip reads the band's label paired with its rounded share of
          // the current view (its width percent), so a hover surfaces both the
          // category and how much of the route it covers. The startKm + endKm +
          // value tuple is unique per render because buildInfoBands drops
          // zero-length entries and merges consecutive same-value entries, so no
          // two bands share a key.
          <Tooltip
            arrowSize={3}
            key={`${band.startKm}-${band.endKm}-${String(band.value)}`}
            label={words.profile.bandShare(labelOf(band.value), formatPercent(share))}
            position="top"
            styles={barTooltipStyles}
            withinPortal
          >
            {/* mantine:exempt: each band is absolutely positioned by its percent
                start/width derived from the band data. */}
            <Box
              style={{
                backgroundColor: colorOf(band.value),
                borderBottomLeftRadius: isFirst ? 2 : 0,
                borderBottomRightRadius: isLast ? 2 : 0,
                borderTopLeftRadius: isFirst ? 2 : 0,
                borderTopRightRadius: isLast ? 2 : 0,
                height: "100%",
                left: `${left}%`,
                position: "absolute",
                width: `${width}%`,
              }}
            />
          </Tooltip>
        );
      }),
    [bands, colorOf, formatPercent, labelOf, totalKm, words],
  );

  // The strip sets the cursor line's x position as a custom property only while a
  // fraction is active, so the static cursorLineStyle can read
  // `var(--mtya-profile-cursor-x)` and the line tracks the cursor without rebuilding its own
  // style.
  const stripStyle = useMemo(
    () =>
      activeFraction === null
        ? stripBaseStyle
        : {
            ...stripBaseStyle,
            "--mtya-profile-cursor-x": `${convertProportion(activeFraction, "ratio", "percent")}%`,
          },
    [activeFraction],
  );

  if (bands.length === 0 || totalKm <= 0) {
    return null;
  }

  return (
    <Group gap={0}>
      {/* mantine:exempt (see labelStyle): the label column shares the chart's
          Y-axis width to stay on the curve's x-scale, and flexShrink keeps it from
          collapsing in the nowrap row; the pr token adds breathing room. */}
      <Text c="dimmed" pr="xs" size="xs" style={labelStyle} ta="right">
        {label}
      </Text>
      {/* mantine:exempt (see stripBaseStyle / cursorLineStyle): flex/height/
          right-inset/relative container for the absolute band cells, plus the
          dynamic --mtya-profile-cursor-x the cursor line reads. */}
      <Box style={stripStyle}>
        {cells}

        {activeFraction === null ? null : <Box style={cursorLineStyle} />}
      </Box>
    </Group>
  );
};
