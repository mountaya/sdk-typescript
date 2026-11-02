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
  amenityName,
  type ItineraryWaypointRow,
  numberFormat,
  type ProfileInput,
  type UnitFormatOptions,
  type Waypoint,
} from "@mountaya/elements/profile";

import { useLatestRef } from "../../headless/hooks/useLatestRef.js";
import {
  useMountayaLocale,
  useMountayaTokens,
} from "../../headless/providers/MountayaElementsProvider.js";
import { useElevationSeries } from "../../hooks/useElevationSeries.js";
import { useItineraryResource } from "../../hooks/useItineraryResource.js";
import { useItineraryWaypointRows } from "../../hooks/useItineraryWaypointRows.js";
import {
  ElementStringsScope,
  type ScopedElementStrings,
  useMountayaScopedStrings,
} from "../../hooks/useMountayaScopedStrings.js";
import { useProfileMarker } from "../../hooks/useProfileMarker.js";
import { cx } from "../../primitives/rules/cx.js";
import { isEmptySlot } from "../../primitives/rules/emptySlot.js";
import type { ElementStyle } from "../../rules/elementStyle.js";
import type { AmenityStrings, TableStrings } from "../../rules/strings.js";
import { ElementTokenScope } from "../../theme/providers/tokenScope.js";
import { useElementUnits } from "../hooks/elementUnits.js";
import { useHeldList, useHeldOptions } from "../hooks/heldOptions.js";
import { focusLeaves } from "../rules/focusLeaves.js";
import {
  DEFAULT_ITINERARY_WAYPOINT_TABLE_COLUMNS,
  type ItineraryWaypointTableColumnSpec,
} from "../rules/itineraryWaypointTableColumns.js";
import { ItinerarySparkline } from "./ItinerarySparkline.js";
import { ItineraryWaypointTableRow } from "./ItineraryWaypointTableRow.js";
import { ItineraryWaypointTableToolbar } from "./ItineraryWaypointTableToolbar.js";

/**
 * ITINERARY_WAYPOINT_TABLE_MARKER_ID is the id this table's cursor marker is pinned under, unless a
 * caller names another.
 *
 * Distinct from the segment table's and from the profile's, and that is FUNCTIONAL rather than
 * cosmetic: all three can sit over one map, and two elements sharing a marker id would each move
 * and remove the other's pin. A MAP marker, not a waypoint: MapLibre's own object at the hovered
 * place.
 */
export const ITINERARY_WAYPOINT_TABLE_MARKER_ID = "mtya-waypoint-table-cursor";

/** Hoisted so an omitted list keeps one identity across renders, not a fresh `[]`. */
const NO_WAYPOINTS: readonly Waypoint[] = [];
const NO_AMENITIES: readonly string[] = [];

/**
 * columnHeading draws one column's heading cell.
 *
 * A string is one of ours and reads its heading off the strings contract. An object is the
 * caller's column, with the caller's heading.
 */
const columnHeading = (spec: ItineraryWaypointTableColumnSpec, table: TableStrings) => {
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

/**
 * useAmenityFilter resolves the services the table can be filtered by, and the rows a filter
 * leaves.
 */
const useAmenityFilter = (
  rows: readonly ItineraryWaypointRow[],
  filter: readonly string[],
  names: AmenityStrings,
) => {
  const locale = useMountayaLocale();

  // The amenities this itinerary actually offers, sorted by the name a reader sees rather than by
  // where they first appear along the route: a filter row that reshuffled itself between
  // itineraries would be unlearnable.
  //
  // Collated in the provider's locale and never the runtime's own, so the order is the reader's and
  // a server render agrees with the browser that hydrates it.
  const available = useMemo(() => {
    const present = new Set(rows.flatMap((row) => row.details?.amenities ?? []));
    // The tag this package's formatters read the provider's language as. `Intl` refuses a
    // string that is no tag with a `RangeError`, which a collation handed the provider's own
    // string would throw out of this render: `fr_CA` collates as `fr-CA`, as it formats.
    const collation = numberFormat(locale).resolvedOptions().locale;

    return [...present].sort((a, b) =>
      amenityName(names, a).localeCompare(amenityName(names, b), collation),
    );
  }, [locale, names, rows]);

  // Filtering is an AND, not an OR: a reader picking `water` and `hot-meal` is asking where they
  // can do both, which is the question a race roadbook is read with. An OR would answer "places
  // that have at least one of these", which is almost always the whole table.
  const shown = useMemo(
    () =>
      filter.length === 0
        ? rows
        : rows.filter((row) => {
            const offered = row.details?.amenities ?? [];

            return filter.every((amenity) => offered.includes(amenity));
          }),
    [filter, rows],
  );

  return { available, shown };
};

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["amenities", "profile", "table"] as const;

/** An override of the words {@link ItineraryWaypointTable} renders. */
export type ItineraryWaypointTableStrings = ScopedElementStrings<(typeof SECTIONS)[number]>;

/**
 * The props of {@link ItineraryWaypointTable}.
 *
 * The places arrive through `itineraryId`, or through `waypoints` and `geojson` for a caller
 * already holding them. Every column, the amenity filter and the cursor's map marker are optional,
 * and a table handed nothing beyond an id is a complete one.
 */
export interface ItineraryWaypointTableProps {
  /**
   * The itinerary to resolve through the client on the provider.
   *
   * The same contract every resource-taking element in this package keeps: pass an id and the
   * element fetches, pass `waypoints` and it draws what you gave it. Passed both, the caller's list
   * wins, and the id still resolves the geometry where `geojson` is not given.
   */
  readonly itineraryId?: string | undefined;
  /** Reads the published snapshot rather than the draft. */
  readonly surface?: "published" | undefined;
  /**
   * The places, stated directly.
   *
   * A `Waypoint` rather than the wire's own record: the element's shape, which `itineraryWaypoints`
   * on `@mountaya/elements/data` maps a stored itinerary onto. A new array of the same places is
   * the same list.
   *
   * @default The resolved itinerary's waypoints.
   */
  readonly waypoints?: readonly Waypoint[] | undefined;
  /**
   * The geometry the places are projected onto.
   *
   * @default The resolved itinerary's geometry.
   */
  readonly geojson?: ProfileInput | null | undefined;
  /**
   * Which columns appear, in the order they appear.
   *
   * A new list of the same columns is the same list. A custom column whose `cell` is a new function
   * renders every row again: hold that column stable.
   *
   * @default {@link DEFAULT_ITINERARY_WAYPOINT_TABLE_COLUMNS}
   */
  readonly columns?: readonly ItineraryWaypointTableColumnSpec[] | undefined;
  /**
   * Units, slope notation and the locale to format in.
   *
   * @default `defaultUnits`, written in the provider's `locale`.
   */
  readonly units?: UnitFormatOptions | undefined;
  /**
   * Rendered in the toolbar strip, beside the amenity filter. With no filter chips to draw, no
   * strip is drawn for a slot React draws nothing for (`undefined`, `null`, `false`).
   */
  readonly toolbar?: ReactNode;
  /**
   * The amenities filtering the table. Empty, or unset, shows every place.
   *
   * Controlled by the caller, with `onFilterChange` reporting a chip press. It is the shape the
   * segment table's `highlighted` takes, for the same reason: an element that owned this state
   * would fight an application that also wants to drive it from a URL.
   */
  readonly filter?: readonly string[] | undefined;
  /** Called with the next filter when a chip is pressed. Unset leaves the chips out entirely. */
  readonly onFilterChange?: ((amenities: readonly string[]) => void) | undefined;
  /**
   * Writes a cut-off's instant, an ISO 8601 string, in the `cutoff` column.
   *
   * Without it the column is empty: an instant needs a locale and a time zone, which are the
   * application's. `<ItineraryProfile>` and `<WaypointCard>` take the same function. A new
   * function renders every row again: hold it stable.
   */
  readonly formatCutoffAt?: ((iso: string) => string) | undefined;
  /**
   * Called as the pointer moves across rows, with `null` on leave and, once, when the table is
   * disabled over a pointed row.
   *
   * Set, the table stops driving the map: it pins no cursor marker and the caller decides. The
   * one line that makes this element presentational rather than a map controller.
   */
  readonly onHover?: ((row: ItineraryWaypointRow | null) => void) | undefined;
  readonly disabled?: boolean | undefined;
  readonly onError?: ((error: Error) => void) | undefined;
  /**
   * The map marker id the hovered place is pinned under.
   *
   * @default {@link ITINERARY_WAYPOINT_TABLE_MARKER_ID}
   */
  readonly markerId?: string | undefined;
  readonly markerColor?: string | undefined;
  readonly className?: string | undefined;
  /**
   * Overrides the words this element renders, for this element only.
   *
   * Folded onto whatever the provider resolved, so an override naming one key leaves the rest
   * of the section alone. Scoped to the sections this element reads: a key it never renders is a
   * type error rather than a silent no-op.
   */
  readonly strings?: ItineraryWaypointTableStrings | undefined;
  readonly style?: ElementStyle | undefined;
}

const ItineraryWaypointTableRoot = ({
  itineraryId,
  surface,
  waypoints: statedWaypoints,
  geojson,
  columns: statedColumns,
  units: statedUnits,
  toolbar,
  filter = NO_AMENITIES,
  onFilterChange,
  formatCutoffAt,
  onHover,
  disabled = false,
  onError,
  markerId = ITINERARY_WAYPOINT_TABLE_MARKER_ID,
  markerColor,
  className,
  strings,
  style,
}: ItineraryWaypointTableProps) => {
  const { amenities, table } = useMountayaScopedStrings(SECTIONS, strings);
  const tokens = useMountayaTokens();
  const resource = useItineraryResource({ itineraryId, onError, surface });
  const units = useElementUnits(statedUnits);
  // Held by its members, so a list a host writes inline renders no row again.
  const columns = useHeldOptions(statedColumns ?? DEFAULT_ITINERARY_WAYPOINT_TABLE_COLUMNS);

  const waypoints = useHeldList(statedWaypoints);
  const places = waypoints ?? resource.waypoints ?? NO_WAYPOINTS;
  const geometry = geojson ?? resource.geojson;
  const { series } = useElevationSeries(geometry);

  const { rows, polyline, area } = useItineraryWaypointRows({
    geojson: geometry,
    series,
    waypoints: places,
  });

  const { available, shown } = useAmenityFilter(rows, filter, amenities);

  const [pointedKey, setPointedKey] = useState<string | null>(null);
  // A disabled table lights no row, so the pointed one is read as none for as long as it is.
  const hoveredKey = disabled ? null : pointedKey;
  const hovered = shown.find((row) => row.key === hoveredKey) ?? null;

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
  const driving = !disabled && onHover === undefined;

  // At the place itself, not at the end of a leg: this table's row IS the place.
  const cursorPoint = driving && hovered !== null ? activePointAt(series.points, hovered.to) : null;
  useProfileMarker(cursorPoint, { color: markerColor, markerId });

  // One handler for the table's life, reading the caller's at each call: a host that keeps the
  // hovered row in state renders at every hover, and a handler written inline is a new function
  // at each of those renders, which would render every row again.
  const onRowHover = useCallback(
    (row: ItineraryWaypointRow | null) => {
      setPointedKey(row?.key ?? null);
      latestOnHover.current?.(row);
    },
    [latestOnHover],
  );

  if (columns.length === 0) {
    return null;
  }

  const hasToolbar =
    !isEmptySlot(toolbar) || (onFilterChange !== undefined && available.length > 0);

  // The rows and the toolbar read their own words; the scope is how the override reaches them.
  // A plain <div>, and no <caption>, for the reason the segment table gives: a table is
  // already navigable in every screen reader, and a named region wrapping a named table is a
  // second door onto one room.
  return (
    <ElementStringsScope sections={SECTIONS} strings={strings}>
      <ElementTokenScope>
        <div className={cx("mtya-table", className)} style={{ ...tokens, ...style }}>
          {hasToolbar ? (
            <ItineraryWaypointTableToolbar
              available={available}
              disabled={disabled}
              onSelect={onFilterChange}
              selected={filter}
            >
              {toolbar}
            </ItineraryWaypointTableToolbar>
          ) : null}
          {shown.length === 0 ? (
            <p className="mtya-table-empty">
              {resource.resolving
                ? table.loading
                : rows.length === 0
                  ? table.waypointEmpty
                  : table.waypointFilterEmpty}
            </p>
          ) : (
            <table
              aria-busy={resource.resolving || undefined}
              aria-label={table.waypointTitle}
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
                // Focus leaving the rows is a pointer leaving them.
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
                {shown.map((row) => (
                  <ItineraryWaypointTableRow
                    area={area}
                    columns={columns}
                    disabled={disabled}
                    formatCutoffAt={formatCutoffAt}
                    hovered={row.key === hoveredKey}
                    key={row.key}
                    onHover={onRowHover}
                    polyline={polyline}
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
 * ItineraryWaypointTable states an itinerary as its PLACES, one row per place per pass.
 *
 * The companion to `ItinerarySegmentTable`, and the two answer different questions rather than one
 * question twice. A segment is what the itinerary's author DREW: it has a name, a colour, a
 * duration the server computed and a mode. A waypoint is what they MARKED, and it has a set of
 * services, a cut-off and whatever else they needed to publish about the place. A race course is
 * read as places; a hut-to-hut tour is read as legs. Neither table is a degenerate case of the
 * other, which is why one table cannot serve both.
 *
 * **One row per pass, keyed `id#pass`.** A loop that returns to Chamonix produces two rows by
 * construction, because `resolveWaypoints` already resolves a place once per close approach. A
 * proximity radius would put a loop's start and finish at the same meter; this avoids it without a
 * radius to tune.
 *
 * **The figures come off the same cumulative scan the segment table reads.** The last row's running
 * ascent equals `profileTotals(series).ascent` exactly, so the two tables over one itinerary state
 * the same totals rather than two estimates that nearly agree.
 *
 * Its parts are published on the element (`ItineraryWaypointTable.Row`, `.Sparkline`, `.Toolbar`)
 * for a caller composing their own layout out of them.
 */
export const ItineraryWaypointTable = Object.assign(ItineraryWaypointTableRoot, {
  Row: ItineraryWaypointTableRow,
  Sparkline: ItinerarySparkline,
  Toolbar: ItineraryWaypointTableToolbar,
});
