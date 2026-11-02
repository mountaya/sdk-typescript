import { memo, useMemo } from "react";

import {
  type CumulativeElevation,
  classAt,
  type ElevationDomain,
  type ElevationSeries,
  formatDistance,
  formatElevation,
  formatSlope,
  gradeAt,
  type ItinerarySegmentRow,
  lineBetween,
  type ProfileClass,
  type ProfileRange,
  profileX,
  profileY,
  type ResolvedCharacteristics,
  type UnitFormatOptions,
} from "@mountaya/elements/profile";

import { useProfileCursor } from "../../hooks/useProfileCursor.js";
import { useProfileMarker } from "../../hooks/useProfileMarker.js";
import { useSegmentEmphasis } from "../../hooks/useSegmentEmphasis.js";
import type { ProfileCursorStore } from "../stores/profileCursor.js";
import { ItineraryProfileChart, type ItineraryProfileChartProps } from "./ItineraryProfileChart.js";
import { ItineraryProfileStats, type ProfileStatKey } from "./ItineraryProfileStats.js";
import {
  DEFAULT_PROFILE_TOOLTIP_STATS,
  ItineraryProfileTooltip,
  type ItineraryProfileTooltipOptions,
} from "./ItineraryProfileTooltip.js";

/**
 * The parts of `<ItineraryProfile>` that draw its cursor, each subscribed to the cursor's store.
 *
 * The cursor moves once per sample a scrub resolves. These parts are everything that has a
 * different answer at the next sample: the chart's cursor line and spoken readout, the dot and the
 * hover card, the stat strip, and the two writes to the map. Each reads the store for itself,
 * behind a memo boundary, so a scrub renders them and never the element's root, which derives
 * everything a scrub does not move.
 *
 * Internal to the element. The published parts (`ItineraryProfile.Chart`, `.Tooltip`, `.Stats`)
 * keep their props and are what each of these mounts, by name.
 */

/** Every published prop of the chart but the two the cursor decides. */
type ChartProps = Omit<ItineraryProfileChartProps, "activeIndex" | "valueText">;

interface ItineraryProfileCursorChartProps extends ChartProps {
  /** The stretches a colouring mode names, for the word the readout ends on. */
  readonly classes: readonly ProfileClass[];
  /** The profile's cursor, or `null` for a profile that draws none. */
  readonly cursor: ProfileCursorStore | null;
  /**
   * Whether the hover card is on. The spoken readout then states what the card shows, the
   * grade and the stretch's name, beside the distance and the elevation.
   */
  readonly detailed: boolean;
  readonly units: UnitFormatOptions;
}

/** The chart, with the cursor's line drawn and its position spoken. */
export const ItineraryProfileCursorChart = memo(function ItineraryProfileCursorChart({
  classes,
  cursor,
  detailed,
  units,
  ...chart
}: ItineraryProfileCursorChartProps) {
  const hovered = useProfileCursor(cursor, chart.points);

  // One spoken readout, extended rather than doubled. The card that shows the same thing is
  // `aria-hidden`, so a reader hears the cursor's position once per arrow key.
  const valueText = useMemo(() => {
    if (hovered === null) {
      return "";
    }

    const { distance, elevation } = hovered.point;
    const grade = detailed ? gradeAt(chart.points, distance) : null;

    return [
      formatDistance(distance, units),
      formatElevation(elevation, units),
      grade === null ? "" : formatSlope(grade, units),
      detailed ? (classAt(classes, distance)?.label ?? "") : "",
    ]
      .filter((part) => part !== "")
      .join(" · ");
  }, [chart.points, classes, detailed, hovered, units]);

  return (
    <ItineraryProfileChart {...chart} activeIndex={hovered?.index ?? null} valueText={valueText} />
  );
});

interface ItineraryProfileCursorMarksProps {
  readonly classes: readonly ProfileClass[];
  readonly cumulative: CumulativeElevation;
  readonly cursor: ProfileCursorStore | null;
  readonly domain: ElevationDomain;
  readonly range: ProfileRange;
  readonly series: ElevationSeries;
  /** The hover card's options, or `null` for a profile that shows none. */
  readonly tooltip: ItineraryProfileTooltipOptions | null;
  readonly units: UnitFormatOptions;
}

/** The dot on the curve where the cursor stands, and the hover card when it is on. */
export const ItineraryProfileCursorMarks = memo(function ItineraryProfileCursorMarks({
  classes,
  cumulative,
  cursor,
  domain,
  range,
  series,
  tooltip,
  units,
}: ItineraryProfileCursorMarksProps) {
  const hovered = useProfileCursor(cursor, series.points);

  if (hovered === null) {
    return null;
  }

  const { point } = hovered;

  return (
    <>
      <span
        className="mtya-profile-cursor-dot"
        style={{
          insetBlockStart: `${profileY(point.elevation, domain)}%`,
          insetInlineStart: `${profileX(point.distance, series.totalDistance, range)}%`,
        }}
      />
      {tooltip === null ? null : (
        <ItineraryProfileTooltip
          classification={classAt(classes, point.distance)}
          cumulative={cumulative}
          domain={domain}
          grade={gradeAt(series.points, point.distance)}
          placement={tooltip.placement ?? "top"}
          point={point}
          range={range}
          series={series}
          stats={tooltip.stats ?? DEFAULT_PROFILE_TOOLTIP_STATS}
          units={units}
        />
      )}
    </>
  );
});

interface ItineraryProfileCursorStatsProps {
  readonly characteristics: ResolvedCharacteristics;
  /**
   * The profile's cursor, or `null` for a strip that states the itinerary alone: a disabled
   * profile, and one whose hover card owns what is under the pointer.
   */
  readonly cursor: ProfileCursorStore | null;
  readonly series: ElevationSeries;
  readonly stats: readonly ProfileStatKey[];
  readonly units: UnitFormatOptions;
}

/** The stat strip, stating the hovered point while a cursor stands and the itinerary otherwise. */
export const ItineraryProfileCursorStats = memo(function ItineraryProfileCursorStats({
  characteristics,
  cursor,
  series,
  stats,
  units,
}: ItineraryProfileCursorStatsProps) {
  const hovered = useProfileCursor(cursor, series.points);

  return (
    <ItineraryProfileStats
      characteristics={characteristics}
      cursor={hovered?.point ?? null}
      cursorGrade={hovered === null ? null : gradeAt(series.points, hovered.point.distance)}
      stats={stats}
      units={units}
    />
  );
});

interface ItineraryProfileCursorOnMapProps {
  /** The profile's cursor, or `null` for a profile that leaves the map alone. */
  readonly cursor: ProfileCursorStore | null;
  /** Colour of the lit stretch. The map's own emphasis colour when omitted. */
  readonly emphasisColor: string | undefined;
  /** Colour of the pin. The map's own marker colour when omitted. */
  readonly markerColor: string | undefined;
  readonly markerId: string;
  /** The authored legs, which decide the stretch a cursor lights. */
  readonly rows: readonly ItinerarySegmentRow[];
  readonly series: ElevationSeries;
}

/**
 * The cursor on the provider's map: a pin where it stands and the leg it stands on, lit.
 *
 * It renders nothing. It is a component so that the two map hooks follow the cursor's store
 * and not the root's render.
 */
export const ItineraryProfileCursorOnMap = memo(function ItineraryProfileCursorOnMap({
  cursor,
  emphasisColor,
  markerColor,
  markerId,
  rows,
  series,
}: ItineraryProfileCursorOnMapProps) {
  const hovered = useProfileCursor(cursor, series.points);
  useProfileMarker(hovered?.point ?? null, { color: markerColor, markerId });

  // The leg under the cursor, so a scrub lights the same stretch on the map that a hovered table
  // row would. Resolved from the row spans rather than from the geometry: the spans are the
  // authored legs and the geometry is a downsampled walk of them.
  const distance = hovered?.point.distance ?? null;
  const scrubbedRow = useMemo(
    () =>
      distance === null
        ? null
        : (rows.find((row) => distance >= row.from && distance <= row.to) ?? null),
    [distance, rows],
  );
  const emphasis = useMemo(
    () =>
      scrubbedRow === null ? null : lineBetween(series.points, scrubbedRow.from, scrubbedRow.to),
    [scrubbedRow, series.points],
  );
  useSegmentEmphasis(emphasis, { color: emphasisColor });

  return null;
});
