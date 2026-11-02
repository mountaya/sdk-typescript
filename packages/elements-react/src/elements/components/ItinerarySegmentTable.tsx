// biome-ignore-all lint/a11y/noRedundantRoles: EVERY role in this file is written out on
// purpose, and removing one is a regression the type checker cannot see. The narrow layout is
// `display: block` on the table's own elements, and that DROPS their implicit table roles in every
// engine, so a card-layout table would expose an accessibility tree of anonymous boxes. Restating
// the roles means one DOM and one accessible representation, with only the visual changing at the
// breakpoint. The rule is right about the wide layout and blind to the narrow one; this is the
// whole reason the roles are here.

import { type ReactNode, useCallback, useEffect, useMemo, useState } from "react";

import {
  activePointAt,
  chainGeometry,
  type ItinerarySegmentInput,
  type ItinerarySegmentRow,
  lineBetween,
  type UnitFormatOptions,
} from "@mountaya/elements/profile";

import { useLatestRef } from "../../headless/hooks/useLatestRef.js";
import { useMountayaTokens } from "../../headless/providers/MountayaElementsProvider.js";
import { useElevationSeries } from "../../hooks/useElevationSeries.js";
import { useItineraryResource } from "../../hooks/useItineraryResource.js";
import { useItinerarySegmentRows } from "../../hooks/useItinerarySegmentRows.js";
import { useMapFeatureHover } from "../../hooks/useMapFeatureHover.js";
import {
  ElementStringsScope,
  type ScopedElementStrings,
  useMountayaScopedStrings,
} from "../../hooks/useMountayaScopedStrings.js";
import { useProfileMarker } from "../../hooks/useProfileMarker.js";
import { useSegmentEmphasis } from "../../hooks/useSegmentEmphasis.js";
import { cx } from "../../primitives/rules/cx.js";
import { isEmptySlot } from "../../primitives/rules/emptySlot.js";
import type { ElementStyle } from "../../rules/elementStyle.js";
import type { TableStrings } from "../../rules/strings.js";
import { ElementTokenScope } from "../../theme/providers/tokenScope.js";
import { useElementUnits } from "../hooks/elementUnits.js";
import { useHeldList, useHeldOptions } from "../hooks/heldOptions.js";
import { focusLeaves } from "../rules/focusLeaves.js";
import {
  DEFAULT_ITINERARY_SEGMENT_TABLE_COLUMNS,
  type ItinerarySegmentTableColumnSpec,
} from "../rules/itinerarySegmentTableColumns.js";
import { ItinerarySegmentTableRow } from "./ItinerarySegmentTableRow.js";
import { ItinerarySegmentTableToolbar } from "./ItinerarySegmentTableToolbar.js";
import { ItinerarySparkline } from "./ItinerarySparkline.js";

/**
 * ITINERARY_SEGMENT_TABLE_MARKER_ID is the id the table's cursor marker is pinned under, unless a
 * caller names another.
 *
 * Distinct from the profile's, so a table and a chart over one map do not fight for one pin. A MAP
 * marker, not a waypoint: this is MapLibre's own object at the hovered place.
 */
export const ITINERARY_SEGMENT_TABLE_MARKER_ID = "mtya-segment-table-cursor";

/** Hoisted so an omitted chain keeps one identity across renders, not a fresh `[]`. */
const NO_SEGMENTS: readonly ItinerarySegmentInput[] = [];

/**
 * standsFor reports whether a row answers to an id.
 *
 * Its own id, or, where the row is a collapsed group, any of the legs it swallowed. A map reports
 * the segment its tiles carry, which for a group is always a member and never the synthetic id the
 * row was given, so matching on `id` alone lights nothing on exactly the itineraries that most need
 * it.
 */
const standsFor = (row: ItinerarySegmentRow, id: string | null | undefined): boolean =>
  id !== null && id !== undefined && (row.id === id || row.memberIds?.includes(id) === true);

/**
 * columnHeading draws one column's heading cell.
 *
 * A string is one of ours and reads its heading off the strings contract. An object is the
 * caller's column, with the caller's heading.
 */
const columnHeading = (spec: ItinerarySegmentTableColumnSpec, table: TableStrings) => {
  const column =
    typeof spec === "string"
      ? { align: "start", header: table[spec], key: spec }
      : { align: spec.align ?? "start", header: spec.header, key: spec.id };

  return (
    <th
      className="mtya-table-heading"
      data-align={column.align}
      data-column={column.key}
      key={column.key}
      role="columnheader"
      scope="col"
    >
      {column.header}
    </th>
  );
};

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["table"] as const;

/** An override of the words {@link ItinerarySegmentTable} renders. */
export type ItinerarySegmentTableStrings = ScopedElementStrings<(typeof SECTIONS)[number]>;

/**
 * The props of {@link ItinerarySegmentTable}.
 *
 * The legs arrive through `itineraryId`, or through `segments` for a caller already holding the
 * chain, as `<ItineraryProfile>` takes them. Every column, the toolbar and the cursor's map marker
 * are optional, and a table handed nothing beyond an id is a complete one.
 */
export interface ItinerarySegmentTableProps {
  /**
   * An itinerary to tabulate, resolved through the client on the provider.
   *
   * One prop instead of a fetch and three mappings: the geometry, the server's own figures and
   * the itinerary's own chain arrive in a single round trip, with each group collapsed to one
   * leg. A profile given the same id shares that request.
   */
  readonly itineraryId?: string | undefined;
  /** Reads the itinerary's published snapshot rather than its draft. */
  readonly surface?: "published" | undefined;
  /**
   * The legs to tabulate, for a caller already holding them.
   *
   * **A row is a segment.** Each leg states its own name, its own colour and the figures the server
   * computed for it, and its stretch of the sparkline is measured from its own geometry, so nothing
   * here is projected, estimated or ordered by proximity. `itinerarySegments` on
   * `@mountaya/elements/data` maps an API itinerary onto this shape; a caller with no Mountaya
   * itinerary states the fields by hand.
   *
   * Given alongside `itineraryId`, this wins: a chain a caller is already holding is never worth
   * discarding in favour of a request.
   *
   * A new array of the same legs, in the same order, is the same chain: the rows are built again
   * only when a leg object changes.
   */
  readonly segments?: readonly ItinerarySegmentInput[] | undefined;
  /*
   * There is no `geojson` and no `waypoints` here, on purpose.
   *
   * A table of legs needs legs. Bare GeoJSON has none (it is one line with no authored structure),
   * and rows cut at projected waypoints would re-derive figures the API already stores per segment,
   * need a proximity radius to place a boundary, and on a loop put the start and the finish at the
   * same meter. The curve every row lights part of is built from the legs' own geometry, so the
   * rows and the shape under them cannot disagree.
   *
   * Nor is there a `characteristics`. That prop states the itinerary AS A WHOLE, which a profile
   * has somewhere to put (its stat strip) and a table does not: every figure in here is a leg's or
   * a running total, and no row is the itinerary. A caller holding official figures states them
   * where they are true, in `metrics` on the leg they belong to.
   */
  /**
   * Which columns the table carries, in the order given. `[]` drops the table.
   *
   * A new list of the same columns is the same list. A custom column whose `cell` is a new function
   * renders every row again: hold that column stable.
   *
   * @default {@link DEFAULT_ITINERARY_SEGMENT_TABLE_COLUMNS}
   */
  readonly columns?: readonly ItinerarySegmentTableColumnSpec[] | undefined;
  /**
   * Units, slope notation and the locale to format in.
   *
   * @default `defaultUnits`, written in the provider's `locale`.
   */
  readonly units?: UnitFormatOptions | undefined;
  /**
   * Rendered above the table, in a strip of its own. No strip is drawn for a slot React draws
   * nothing for (`undefined`, `null`, `false`).
   *
   * @default None.
   */
  readonly toolbar?: ReactNode;
  /**
   * Takes over what a hover does.
   *
   * Left unset, and with a map in context, the table drives the map itself: it lights the hovered
   * leg on the route and pins a marker at its end, and it listens for what the map's own cursor is
   * over so the two follow each other. Set, all of that is suppressed and the element becomes
   * presentational: the handler receives the hovered row, or `null` on leave.
   *
   * A table disabled over a pointed row reports `null` as well, once.
   */
  readonly onHover?: ((row: ItinerarySegmentRow | null) => void) | undefined;
  /**
   * Called with a leg's id when its name is pressed. Unset leaves the name as text.
   *
   * The id the caller gave, which for a collapsed group is the group's synthetic id rather than any
   * one member's: the row stands for the run, so pressing it means the run.
   */
  readonly onSegmentClick?: ((id: string) => void) | undefined;
  /**
   * The row to light, in addition to whatever the pointer is over.
   *
   * Takes over the map-to-row half. With a map in context the table already listens for the leg
   * under the map's own cursor and lights that row; state an id here and the element stops
   * listening and lights yours instead, the same controlled/uncontrolled pair `range` draws on the
   * chart. Matches a row's own id or, on a collapsed group, any of its members'.
   */
  readonly highlighted?: string | null | undefined;
  /**
   * Colour of the lit stretch on the map.
   *
   * @default The map's own emphasis colour.
   */
  readonly emphasisColor?: string | undefined;
  /**
   * Renders the table non-interactive. No hover echo, no map marker, no press.
   *
   * @default false
   */
  readonly disabled?: boolean | undefined;
  /** Reports a failure resolving `itineraryId`. Additive; the element renders its empty state. */
  readonly onError?: ((error: Error) => void) | undefined;
  /**
   * The id the MAP's cursor marker is pinned under.
   *
   * @default {@link ITINERARY_SEGMENT_TABLE_MARKER_ID}
   */
  readonly markerId?: string | undefined;
  /**
   * Colour of the map's cursor marker.
   *
   * @default The map's own.
   */
  readonly markerColor?: string | undefined;
  readonly className?: string | undefined;
  /**
   * Overrides the words this element renders, for this element only.
   *
   * Folded onto whatever the provider resolved, so an override naming one key leaves the rest
   * of the section alone. Scoped to the sections this element reads: a key it never renders is a
   * type error rather than a silent no-op.
   */
  readonly strings?: ItinerarySegmentTableStrings | undefined;
  readonly style?: ElementStyle | undefined;
}

const ItinerarySegmentTableRoot = ({
  itineraryId,
  surface,
  segments: statedSegments,
  columns: statedColumns,
  units: statedUnits,
  toolbar,
  onHover,
  onSegmentClick,
  highlighted,
  emphasisColor,
  disabled = false,
  onError,
  markerId = ITINERARY_SEGMENT_TABLE_MARKER_ID,
  markerColor,
  className,
  strings,
  style,
}: ItinerarySegmentTableProps) => {
  const { table } = useMountayaScopedStrings(SECTIONS, strings);
  const tokens = useMountayaTokens();
  const resource = useItineraryResource({ itineraryId, onError, surface });
  const units = useElementUnits(statedUnits);
  // Held by their members, so a list a host writes inline renders no row again.
  const columns = useHeldOptions(statedColumns ?? DEFAULT_ITINERARY_SEGMENT_TABLE_COLUMNS);
  const segments = useHeldList(statedSegments);
  const chain = segments ?? resource.segments ?? NO_SEGMENTS;
  // The curve is built from the legs themselves rather than from a separate `geojson` prop, so
  // the shape under the rows and the rows over it are the same data by construction. Through
  // `chainGeometry`, the rule `<ItineraryProfile>` walks a stated chain with, so a leg given as
  // a Feature or a FeatureCollection draws one curve in both. Memoized on the chain's identity,
  // because the series walk is the expensive half.
  const geometry = useMemo(() => chainGeometry(chain), [chain]);
  const { series } = useElevationSeries(geometry);

  const { rows, polyline, area } = useItinerarySegmentRows({ segments: chain, series });

  const [pointedKey, setPointedKey] = useState<string | null>(null);
  // A disabled table lights no row, so the pointed one is read as none for as long as it is.
  const hoveredKey = disabled ? null : pointedKey;
  const hovered = rows.find((row) => row.key === hoveredKey) ?? null;

  // The pointed row is dropped with the disable, so it is not lit again when the table is
  // enabled, and the drop is reported: the handlers that would report the leave are gone with
  // the disable, and a caller that took the hover over would keep the row it was last told.
  const latestOnHover = useLatestRef(onHover);
  useEffect(() => {
    if (disabled && pointedKey !== null) {
      setPointedKey(null);
      latestOnHover.current?.(null);
    }
  }, [disabled, latestOnHover, pointedKey]);

  // The one line that decides whether this element drives the map or is driven by the caller.
  // Unset, the table owns the pin, the lit leg and the inbound subscription; set, it owns none
  // of them and lives with no map in context at all.
  const driving = !disabled && onHover === undefined;

  // The same seam the profile uses, at the END of the hovered leg: the place a roadbook row is
  // about arriving at.
  const cursorPoint = driving && hovered !== null ? activePointAt(series.points, hovered.to) : null;
  useProfileMarker(cursorPoint, { color: markerColor, markerId });

  // And the stretch itself. Cut out of the SERIES rather than read off the leg's geojson, so a
  // collapsed group (one row, several legs, no geometry of its own) lights correctly too.
  const emphasis = useMemo(
    () =>
      driving && hovered !== null ? lineBetween(series.points, hovered.from, hovered.to) : null,
    [driving, hovered, series.points],
  );
  useSegmentEmphasis(emphasis, { color: emphasisColor });

  // The inbound half. Suppressed by the same flag, and by a caller stating `highlighted`, which
  // is what makes that prop controlled rather than merely additive.
  const controlled = highlighted !== undefined;
  const { segmentId } = useMapFeatureHover(driving && !controlled);
  const lit = disabled ? null : controlled ? highlighted : segmentId;

  // One handler for the table's life, reading the caller's at each call: a host that keeps the
  // hovered row in state renders at every hover, and a handler written inline is a new function
  // at each of those renders, which would render every row again.
  const onRowHover = useCallback(
    (row: ItinerarySegmentRow | null) => {
      setPointedKey(row?.key ?? null);
      latestOnHover.current?.(row);
    },
    [latestOnHover],
  );

  // The same for a press. Whether there is one decides whether a row draws its name as a button,
  // so the rows are handed a new function only when that answer changes.
  const latestOnSegmentClick = useLatestRef(onSegmentClick);
  const pressable = onSegmentClick !== undefined;
  const onRowSegmentClick = useMemo(
    () => (pressable ? (id: string) => latestOnSegmentClick.current?.(id) : undefined),
    [latestOnSegmentClick, pressable],
  );

  if (columns.length === 0) {
    return null;
  }

  // The rows read their own words; the scope is how this table's override reaches them.
  // A plain <div>, and no <caption>. This diverges from the profile's named <section>
  // deliberately: the profile needs a landmark because its content is a graphic no
  // table-or-heading jump can reach, where a table is already navigable in every screen
  // reader. A named region wrapping a named table is a second door onto one room.
  return (
    <ElementStringsScope sections={SECTIONS} strings={strings}>
      <ElementTokenScope>
        <div className={cx("mtya-table", className)} style={{ ...tokens, ...style }}>
          {isEmptySlot(toolbar) ? null : (
            <ItinerarySegmentTableToolbar>{toolbar}</ItinerarySegmentTableToolbar>
          )}
          {rows.length === 0 ? (
            <p className="mtya-table-empty">{resource.resolving ? table.loading : table.empty}</p>
          ) : (
            <table
              aria-busy={resource.resolving || undefined}
              aria-label={table.title}
              className="mtya-table-grid"
              role="table"
            >
              <thead className="mtya-table-head" role="rowgroup">
                <tr className="mtya-table-row" role="row">
                  {columns.map((spec) => columnHeading(spec, table))}
                </tr>
              </thead>
              <tbody
                className="mtya-table-body"
                // Focus leaving the rows is a pointer leaving them; focus moving to another row
                // lights that row instead.
                onBlur={
                  disabled
                    ? undefined
                    : (event) => {
                        if (focusLeaves(event)) {
                          onRowHover(null);
                        }
                      }
                }
                onPointerLeave={disabled ? undefined : () => onRowHover(null)}
                role="rowgroup"
              >
                {rows.map((row) => (
                  <ItinerarySegmentTableRow
                    area={area}
                    columns={columns}
                    disabled={disabled}
                    hovered={row.key === hoveredKey || standsFor(row, lit)}
                    key={row.key}
                    onHover={onRowHover}
                    onSegmentClick={onRowSegmentClick}
                    polyline={polyline}
                    revealed={standsFor(row, lit)}
                    row={row}
                    totalDistance={series.totalDistance}
                    units={units}
                  />
                ))}
              </tbody>
            </table>
          )}
        </div>
      </ElementTokenScope>
    </ElementStringsScope>
  );
};

/**
 * ItinerarySegmentTable states every leg of an itinerary, in the order it runs.
 *
 * **A row is a segment**: one of the itinerary's own authored legs, carrying the name someone gave
 * it and the figures the server computed for it. Its stretch of the shared sparkline is measured
 * from its own geometry, so the legs tile the curve exactly and no boundary is guessed.
 *
 * The same data `<ItineraryProfile>` draws as a curve, read as a roadbook. Both elements derive
 * their rows through one function, so a leg stated here and the same leg stated under the chart
 * cannot disagree, which is the entire reason the derivation lives in `@mountaya/elements/profile`
 * rather than in either element.
 *
 * A collapsed group is one row, as it is in the assembled studio's segment list: the run reads as
 * the leg a reader thinks of it as, and its figures are its members' summed.
 *
 * **Custom columns are the point.** Cut-off times, services, aid-station notes, a sponsor's column:
 * they go in the same ordered list the built-in ones do, so a caller reorders, drops or interleaves
 * rather than being handed ours followed by theirs.
 *
 * **It does not sort, and that is a decision.** An itinerary table is ordered by distance along the
 * itinerary. Reordering it makes two columns lie: the distance column's delta is measured against
 * the row above, and the section profile lights a contiguous stretch. A table sorted by a cut-off
 * time would state a delta against a row that is not adjacent to it on the ground.
 *
 * Its parts are published on the element (`ItinerarySegmentTable.Row`, `.Sparkline`, `.Toolbar`)
 * for a caller composing their own layout out of them.
 *
 * @example
 * ```tsx
 * declare const cutoffAt: (segmentId: string) => string;
 *
 * <ItinerarySegmentTable
 *   columns={[
 *     "segment",
 *     "profile",
 *     "distance",
 *     "elevation",
 *     { id: "cutoff", header: "Cut-off time", align: "end", cell: (row) => cutoffAt(row.id) },
 *   ]}
 *   itineraryId="itin_abc"
 * />;
 * ```
 */
export const ItinerarySegmentTable = Object.assign(ItinerarySegmentTableRoot, {
  Row: ItinerarySegmentTableRow,
  Sparkline: ItinerarySparkline,
  Toolbar: ItinerarySegmentTableToolbar,
});
