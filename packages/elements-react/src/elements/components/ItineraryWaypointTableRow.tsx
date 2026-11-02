// biome-ignore-all lint/a11y/noRedundantRoles: EVERY role in this file is written out on
// purpose, and removing one is a regression the type checker cannot see. The narrow layout is
// `display: block` on the table's own elements, and that DROPS their implicit table roles in every
// engine, so a card-layout table would expose an accessibility tree of anonymous boxes. Restating
// the roles means one DOM and one accessible representation, with only the visual changing at the
// breakpoint. The rule is right about the wide layout and blind to the narrow one; this is the
// whole reason the roles are here.

import { memo, type ReactNode } from "react";

import { amenityGlyph, type IconProvider, WAYPOINT_FALLBACK_GLYPH } from "@mountaya/elements/icons";
import {
  amenityName,
  formatDistance,
  formatElevation,
  type ItineraryWaypointRow,
  type UnitFormatOptions,
  waypointPropertyValue,
} from "@mountaya/elements/profile";

import { useMountayaMarkerIcons } from "../../headless/providers/MountayaElementsProvider.js";
import {
  type ScopedElementStrings,
  useMountayaScopedStrings,
} from "../../hooks/useMountayaScopedStrings.js";
import { Glyph } from "../../primitives/components/Glyph.js";
import { cx } from "../../primitives/rules/cx.js";
import type { ElementStyle } from "../../rules/elementStyle.js";
import type { AmenityStrings, TableStrings } from "../../rules/strings.js";
import { ElementTokenScope, useMountayaTokenStyle } from "../../theme/providers/tokenScope.js";
import type {
  ItineraryWaypointTableColumnKey,
  ItineraryWaypointTableColumnSpec,
} from "../rules/itineraryWaypointTableColumns.js";
import { ItinerarySparkline } from "./ItinerarySparkline.js";
import { tableClimb } from "./tableClimb.js";

/** What a built-in cell reads to draw itself: the row, and what the table draws every row with. */
interface WaypointCellContext {
  readonly amenityNames: AmenityStrings;
  readonly area: string;
  readonly formatCutoffAt: ((iso: string) => string) | undefined;
  readonly icons: IconProvider;
  readonly polyline: string;
  readonly row: ItineraryWaypointRow;
  readonly table: TableStrings;
  readonly totalDistance: number;
  readonly units: UnitFormatOptions;
  /** The wording a place with no name is listed under. */
  readonly unnamed: string;
}

/** waypointCell draws what one of the table's own columns states about a place. */
const waypointCell = (
  key: ItineraryWaypointTableColumnKey,
  {
    amenityNames,
    area,
    formatCutoffAt,
    icons,
    polyline,
    row,
    table,
    totalDistance,
    units,
    unnamed,
  }: WaypointCellContext,
): ReactNode => {
  switch (key) {
    case "waypoint":
      return (
        <span className="mtya-table-waypoint">
          <Glyph
            className="mtya-table-waypoint-glyph"
            icons={icons}
            name={
              row.glyph !== undefined && icons.has(row.glyph) ? row.glyph : WAYPOINT_FALLBACK_GLYPH
            }
            size={14}
          />
          {row.name ?? unnamed}
        </span>
      );
    case "profile":
      // The WHOLE itinerary, with this row's reaching stretch lit. A sparkline of the stretch
      // alone would be a different chart per row, and the reader would lose the one thing the
      // column is for: where on the itinerary this place sits.
      return (
        <ItinerarySparkline
          area={area}
          polyline={polyline}
          range={{ from: row.from, to: row.to }}
          totalDistance={totalDistance}
        />
      );
    case "distance":
      return formatDistance(row.metrics.distance, units);
    case "elevation":
      return (
        <>
          {tableClimb(table, "ascent", formatElevation(row.metrics.sectionAscent, units))}
          {tableClimb(table, "descent", formatElevation(row.metrics.sectionDescent, units))}
        </>
      );
    case "altitude":
      // One reading, not a band: a place is a point.
      return formatElevation(row.metrics.altitude, units);
    case "amenities": {
      const amenities = row.details?.amenities ?? [];
      if (amenities.length === 0) {
        return null;
      }

      return (
        <span
          aria-label={amenities.map((amenity) => amenityName(amenityNames, amenity)).join(", ")}
          className="mtya-table-amenities"
          role="img"
        >
          {/* The NAME when the host has registered no `amenity-*` family, rather than
              nothing. A cell reading "Water, Hot meal" is a complete answer; an empty one
              over an itinerary that genuinely carries those services is a rendering fault
              the host has no way to notice. */}
          {amenities.map((amenity) => (
            <Glyph
              aria-hidden
              fallback={
                <span className="mtya-table-amenity-word">
                  {amenityName(amenityNames, amenity)}
                </span>
              }
              icons={icons}
              key={amenity}
              name={amenityGlyph(amenity)}
              size={12}
            />
          ))}
        </span>
      );
    }
    case "cutoff": {
      const cutoffAt = row.details?.timing?.cutoffAt;

      // An instant needs a time zone this element does not have, so a caller who passes no
      // formatter gets an empty cell rather than a raw RFC 3339 string.
      return cutoffAt === undefined || formatCutoffAt === undefined
        ? null
        : formatCutoffAt(cutoffAt);
    }
    case "properties": {
      const properties = row.details?.properties ?? [];
      if (properties.length === 0) {
        return null;
      }

      return (
        <dl className="mtya-table-properties">
          {properties.map((property) => (
            <div className="mtya-table-property" key={property.key}>
              <dt>{property.label}</dt>
              <dd>{waypointPropertyValue(property, units, formatCutoffAt)}</dd>
            </div>
          ))}
        </dl>
      );
    }
    default:
      return null;
  }
};

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["amenities", "profile", "table"] as const;

/** An override of the words {@link ItineraryWaypointTableRow} renders. */
export type ItineraryWaypointTableRowStrings = ScopedElementStrings<(typeof SECTIONS)[number]>;

/**
 * The props of `ItineraryWaypointTable.Row`, for a caller composing their own table: the place, the
 * columns it fills, the units it writes in, the curves the table built once for every row, and
 * whether the row is lit.
 */
export interface ItineraryWaypointTableRowProps {
  readonly row: ItineraryWaypointRow;
  readonly columns: readonly ItineraryWaypointTableColumnSpec[];
  readonly units: UnitFormatOptions;
  /** The whole itinerary's curve, shared by every row rather than rebuilt per row. */
  readonly polyline: string;
  readonly area: string;
  /** The itinerary's full length, which the sparkline scales its lit stretch against. */
  readonly totalDistance: number;
  readonly hovered: boolean;
  /**
   * Renders the row non-interactive: no hover.
   *
   * @default false
   */
  readonly disabled?: boolean | undefined;
  readonly onHover?: ((row: ItineraryWaypointRow | null) => void) | undefined;
  /** Writes a cut-off's instant, an ISO 8601 string. Without it the `cutoff` cell is empty. */
  readonly formatCutoffAt?: ((iso: string) => string) | undefined;
  readonly className?: string | undefined;
  /**
   * Overrides the words this element renders, for this element only.
   *
   * Folded onto whatever the provider resolved, so an override naming one key leaves the rest
   * of the section alone. Scoped to the sections this element reads: a key it never renders is a
   * type error rather than a silent no-op.
   */
  readonly strings?: ItineraryWaypointTableRowStrings | undefined;
  readonly style?: ElementStyle | undefined;
}

const ItineraryWaypointTableRowRoot = ({
  row,
  columns,
  units,
  polyline,
  area,
  totalDistance,
  hovered,
  disabled = false,
  onHover,
  formatCutoffAt,
  className,
  strings,
  style,
}: ItineraryWaypointTableRowProps) => {
  const rootStyle = useMountayaTokenStyle(style);
  const { amenities: amenityNames, profile, table } = useMountayaScopedStrings(SECTIONS, strings);
  const icons = useMountayaMarkerIcons();

  const drawn: WaypointCellContext = {
    amenityNames,
    area,
    formatCutoffAt,
    icons,
    polyline,
    row,
    table,
    totalDistance,
    units,
    unnamed: profile.unlabelledWaypoint,
  };

  const cell = (spec: ItineraryWaypointTableColumnSpec) => {
    // A string is one of ours, drawn here and headed from the strings contract. An object is
    // the caller's column, drawn by the caller's own cell.
    const column =
      typeof spec === "string"
        ? { align: "start", content: waypointCell(spec, drawn), header: table[spec], key: spec }
        : {
            align: spec.align ?? "start",
            content: spec.cell(row, units),
            header: spec.header,
            key: spec.id,
          };

    // The place's name is the row's heading wherever the caller put it, so a reader hears
    // "Refuge du Fioux, Distance, 34.4 kilometers" rather than the figure alone.
    const Cell = spec === "waypoint" ? "th" : "td";

    return (
      <Cell
        className="mtya-table-cell"
        data-align={column.align}
        data-column={column.key}
        key={column.key}
        role={spec === "waypoint" ? "rowheader" : "cell"}
        scope={spec === "waypoint" ? "row" : undefined}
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
        // Focus arriving in the row lights it as a pointer does.
        onFocus={disabled ? undefined : () => onHover?.(row)}
        onPointerEnter={disabled ? undefined : () => onHover?.(row)}
        role="row"
        style={rootStyle}
      >
        {columns.map(cell)}
      </tr>
    </ElementTokenScope>
  );
};

export const ItineraryWaypointTableRow = memo(ItineraryWaypointTableRowRoot);
// Named after the export rather than the inner declaration, so React DevTools and the compound
// gate both read the name a caller actually reaches this through.
ItineraryWaypointTableRow.displayName = "ItineraryWaypointTableRow";
