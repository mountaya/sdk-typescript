// biome-ignore-all lint/a11y/noRedundantRoles: EVERY role in this file is written out on
// purpose, and removing one is a regression the type checker cannot see. The narrow layout is
// `display: block` on the table's own elements, and that DROPS their implicit table roles in every
// engine, so a card-layout table would expose an accessibility tree of anonymous boxes. Restating
// the roles means one DOM and one accessible representation, with only the visual changing at the
// breakpoint. The rule is right about the wide layout and blind to the narrow one; this is the
// whole reason the roles are here.

import { memo, type ReactNode, useEffect, useRef } from "react";

import {
  formatAltitudeRange,
  formatDistance,
  formatDuration,
  formatElevation,
  type ItinerarySegmentRow,
  type UnitFormatOptions,
} from "@mountaya/elements/profile";

import {
  type ScopedElementStrings,
  useMountayaScopedStrings,
} from "../../hooks/useMountayaScopedStrings.js";
import { cx } from "../../primitives/rules/cx.js";
import type { ElementStyle } from "../../rules/elementStyle.js";
import type { TableStrings } from "../../rules/strings.js";
import { ElementTokenScope, useMountayaTokenStyle } from "../../theme/providers/tokenScope.js";
import type {
  ItinerarySegmentTableColumnKey,
  ItinerarySegmentTableColumnSpec,
} from "../rules/itinerarySegmentTableColumns.js";
import { revealInScroller } from "../rules/revealInScroller.js";
import { ItinerarySparkline } from "./ItinerarySparkline.js";
import { tableClimb } from "./tableClimb.js";

/**
 * A leg's altitude band, as the locale writes a range, or the one end of it that is known.
 *
 * `formatAltitudeRange` answers `""` where an end is missing, and a band missing an end reads as
 * the one fact there is rather than as a broken range.
 */
const altitudeBand = (row: ItinerarySegmentRow, units: UnitFormatOptions): string => {
  const band = formatAltitudeRange(row.metrics.altitudeMin, row.metrics.altitudeMax, units);
  if (band !== "") {
    return band;
  }

  const low = formatElevation(row.metrics.altitudeMin, units);

  return low === "" ? formatElevation(row.metrics.altitudeMax, units) : low;
};

/**
 * The running figure under a leg's own, named.
 *
 * Absent rather than blank when there is no total to state: an empty second line leaves the
 * rows different heights, which reads as a broken table.
 */
const runningTotal = (table: TableStrings, value: ReactNode): ReactNode =>
  value === "" || value === null ? null : (
    <span className="mtya-table-secondary">
      <span className="mtya-table-total-label">{table.total}</span>
      {value}
    </span>
  );

/** What a built-in cell reads to draw itself: the row, and what the table draws every row with. */
interface SegmentCellContext {
  readonly area: string;
  readonly disabled: boolean;
  readonly onSegmentClick: ((id: string) => void) | undefined;
  readonly polyline: string;
  readonly row: ItinerarySegmentRow;
  readonly table: TableStrings;
  readonly totalDistance: number;
  readonly units: UnitFormatOptions;
}

/** segmentCell draws what one of the table's own columns states about a leg. */
const segmentCell = (
  key: ItinerarySegmentTableColumnKey,
  {
    area,
    disabled,
    onSegmentClick,
    polyline,
    row,
    table,
    totalDistance,
    units,
  }: SegmentCellContext,
): ReactNode => {
  switch (key) {
    case "segment":
      return onSegmentClick === undefined || disabled ? (
        row.name
      ) : (
        <button className="mtya-table-segment" onClick={() => onSegmentClick(row.id)} type="button">
          {row.name}
        </button>
      );
    case "profile":
      return (
        <ItinerarySparkline
          area={area}
          color={row.color}
          polyline={polyline}
          range={{ from: row.from, to: row.to }}
          totalDistance={totalDistance}
        />
      );
    case "distance":
      return (
        <>
          <span className="mtya-table-primary">
            {formatDistance(row.metrics.sectionDistance, units)}
          </span>
          {runningTotal(table, formatDistance(row.metrics.distance, units))}
        </>
      );
    case "elevation":
      return (
        <>
          <span className="mtya-table-primary">
            {tableClimb(table, "ascent", formatElevation(row.metrics.sectionAscent, units))}
            {tableClimb(table, "descent", formatElevation(row.metrics.sectionDescent, units))}
          </span>
          {runningTotal(
            table,
            tableClimb(table, "ascent", formatElevation(row.metrics.ascent, units)),
          )}
        </>
      );
    case "altitude":
      // A band, not a point, and an absent end collapses to whichever one is known, because
      // `750–` reads as a broken range where `750 m` reads as the one fact there is.
      return altitudeBand(row, units);
    case "duration":
      return formatDuration(row.metrics.duration, units);
    case "difficulty":
      // Stated as the caller spelled it. The taxonomy is theirs, and an element that
      // translated it would impose a vocabulary it does not own on data it did not compute.
      return row.metrics.difficulty ?? "";
    default:
      return null;
  }
};

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["table"] as const;

/** An override of the words {@link ItinerarySegmentTableRow} renders. */
export type ItinerarySegmentTableRowStrings = ScopedElementStrings<(typeof SECTIONS)[number]>;

/**
 * The props of `ItinerarySegmentTable.Row`, for a caller composing their own table: the leg, the
 * columns it fills, the units it writes in and the curves the table built once for every row.
 */
export interface ItinerarySegmentTableRowProps {
  readonly row: ItinerarySegmentRow;
  readonly columns: readonly ItinerarySegmentTableColumnSpec[];
  readonly units: UnitFormatOptions;
  /** The whole itinerary's curve, built once by the table and shared by every row. */
  readonly polyline: string;
  readonly area: string;
  readonly totalDistance: number;
  readonly hovered: boolean;
  /**
   * Renders the row non-interactive: no hover, no press.
   *
   * @default false
   */
  readonly disabled?: boolean | undefined;
  /** Called with the row as the pointer enters it or focus arrives in it. */
  readonly onHover?: ((row: ItinerarySegmentRow | null) => void) | undefined;
  readonly onSegmentClick?: ((id: string) => void) | undefined;
  /**
   * Whether this row is the highlighted one, scrolled into view as it becomes so.
   *
   * Inside the nearest ancestor that scrolls (a panel, a sidebar, a table given a height) and
   * by the least that shows the row. The page is never scrolled, so a row in no scrolling
   * container stays where it is.
   *
   * @default false
   */
  readonly revealed?: boolean | undefined;
  readonly className?: string | undefined;
  /**
   * Overrides the words this element renders, for this element only.
   *
   * Folded onto whatever the provider resolved, so an override naming one key leaves the rest
   * of the section alone. Scoped to the sections this element reads: a key it never renders is a
   * type error rather than a silent no-op.
   */
  readonly strings?: ItinerarySegmentTableRowStrings | undefined;
  readonly style?: ElementStyle | undefined;
}

/**
 * Draws one stretch of itinerary, as `ItinerarySegmentTable.Row`.
 *
 * `memo`d and handed a BOOLEAN `hovered` rather than the hovered key, so a pointer move re-renders
 * exactly the two rows whose answer changed, the one lighting up and the one going dark, rather
 * than every row. The table hands every row one hover handler and one press handler for its life,
 * so a host writing its own inline renders no row again.
 *
 * **A measuring cell states the leg first and the running total second, and says which is which.**
 * The row is about this leg; where the leg leaves you is context for it. Stated the other way
 * round, unlabelled, the first row of a real itinerary would print `34.4 km` over `34.4 km` (two
 * different facts that coincide at the start, reading as a duplicate), and a reader would guess
 * which of `+1,531 m` and `+1,531 m · -1,408 m` was the one to compare legs on.
 *
 * **Every role is written out**, even though `<tr>` and `<td>` imply them. It is the load-bearing
 * accessibility decision in this element: `display: block` on a table's elements DROPS their
 * implicit roles in every engine, so the stacked-card layout (which is `display: block` and nothing
 * else) would otherwise ship an accessibility tree of anonymous boxes. Restating them means one DOM
 * and one accessible representation, with only the visual changing at the breakpoint.
 *
 * The hidden label beside each value is a real element rather than `::before { content: attr() }`:
 * generated content is inconsistently exposed, and where it IS exposed the column-header
 * association would announce the heading twice.
 */
const ItinerarySegmentTableRowRoot = ({
  row,
  columns,
  units,
  polyline,
  area,
  totalDistance,
  hovered,
  disabled = false,
  onHover,
  onSegmentClick,
  revealed = false,
  className,
  strings,
  style,
}: ItinerarySegmentTableRowProps) => {
  const rootStyle = useMountayaTokenStyle(style);
  const { table } = useMountayaScopedStrings(SECTIONS, strings);
  const ref = useRef<HTMLTableRowElement>(null);

  useEffect(() => {
    if (!revealed) {
      return;
    }

    // Read at scroll time rather than subscribed to: a reader who turns motion off mid-session
    // gets the new answer on the next scroll, and nothing re-renders to find out.
    const reduced = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
    if (ref.current !== null) {
      // The container the row is listed in, and never the page: see `revealInScroller`.
      revealInScroller(ref.current, reduced ? "auto" : "smooth");
    }
  }, [revealed]);

  const drawn: SegmentCellContext = {
    area,
    disabled,
    onSegmentClick,
    polyline,
    row,
    table,
    totalDistance,
    units,
  };

  const cell = (spec: ItinerarySegmentTableColumnSpec) => {
    // A string is one of ours, drawn here and headed from the strings contract. An object is
    // the caller's column, drawn by the caller's own cell.
    const column =
      typeof spec === "string"
        ? { align: "start", content: segmentCell(spec, drawn), header: table[spec], key: spec }
        : {
            align: spec.align ?? "start",
            content: spec.cell(row, units),
            header: spec.header,
            key: spec.id,
          };

    // The name column is the row's heading wherever the caller put it: `scope="row"` is what makes
    // a reader hear "Chamonix to Les Contamines, Distance, 34.4 kilometers" rather than "Distance,
    // 34.4 kilometers" five times. Dropping the column drops the row header, the honest
    // consequence, documented on the prop.
    const Cell = spec === "segment" ? "th" : "td";

    return (
      <Cell
        className="mtya-table-cell"
        data-align={column.align}
        data-column={column.key}
        key={column.key}
        role={spec === "segment" ? "rowheader" : "cell"}
        scope={spec === "segment" ? "row" : undefined}
      >
        <span aria-hidden="true" className="mtya-table-label">
          {column.header}
        </span>
        <span className="mtya-table-value">{column.content}</span>
      </Cell>
    );
  };

  return (
    <ElementTokenScope>
      <tr
        className={cx("mtya-table-row", className)}
        data-hovered={hovered ? "" : undefined}
        data-key={row.key}
        // Focus arriving in the row lights it as a pointer does, so a keyboard reader sees the
        // leg on the map as well.
        onFocus={disabled ? undefined : () => onHover?.(row)}
        onPointerEnter={disabled ? undefined : () => onHover?.(row)}
        ref={ref}
        role="row"
        style={rootStyle}
      >
        {columns.map(cell)}
      </tr>
    </ElementTokenScope>
  );
};

export const ItinerarySegmentTableRow = memo(ItinerarySegmentTableRowRoot);
// Named after the export rather than the inner declaration, so React DevTools and the compound
// gate both read the name a caller actually reaches this through.
ItinerarySegmentTableRow.displayName = "ItinerarySegmentTableRow";
