import type { ReactNode } from "react";

import { amenityGlyph } from "@mountaya/elements/icons";
import { amenityName } from "@mountaya/elements/profile";

import { useMountayaMarkerIcons } from "../../headless/providers/MountayaElementsProvider.js";
import {
  type ScopedElementStrings,
  useMountayaScopedStrings,
} from "../../hooks/useMountayaScopedStrings.js";
import { Glyph } from "../../primitives/components/Glyph.js";
import { cx } from "../../primitives/rules/cx.js";
import type { ElementStyle } from "../../rules/elementStyle.js";
import { ElementTokenScope, useMountayaTokenStyle } from "../../theme/providers/tokenScope.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["amenities", "table"] as const;

/** An override of the words {@link ItineraryWaypointTableToolbar} renders. */
export type ItineraryWaypointTableToolbarStrings = ScopedElementStrings<(typeof SECTIONS)[number]>;

/**
 * The props of `ItineraryWaypointTable.Toolbar`: the amenities to offer as chips, the ones
 * filtering the table and the handler a press reports the next selection to, with a slot beside
 * them.
 */
export interface ItineraryWaypointTableToolbarProps {
  /**
   * The amenities this itinerary actually offers somewhere, ordered by the name a reader sees in
   * the provider's locale.
   *
   * Only the ones present. A legend of every amenity, greyed where absent, is a different design
   * decision and belongs to the caller: this row is a FILTER, and a chip that can only ever empty
   * the table is a control that lies about what it does.
   */
  readonly available?: readonly string[] | undefined;
  /** The amenities currently filtering the table. Empty means no filter. */
  readonly selected?: readonly string[] | undefined;
  /** Called with the next selection when a chip is pressed. Unset leaves the chips out. */
  readonly onSelect?: ((amenities: readonly string[]) => void) | undefined;
  readonly disabled?: boolean | undefined;
  readonly children?: ReactNode;
  readonly className?: string | undefined;
  /**
   * Overrides the words this element renders, for this element only.
   *
   * Folded onto whatever the provider resolved, so an override naming one key leaves the rest
   * of the section alone. Scoped to the sections this element reads: a key it never renders is a
   * type error rather than a silent no-op.
   */
  readonly strings?: ItineraryWaypointTableToolbarStrings | undefined;
  readonly style?: ElementStyle | undefined;
}

/**
 * ItineraryWaypointTableToolbar is the strip above the table, with the amenity filter in it.
 *
 * It carries a widget where {@link ItinerarySegmentTableToolbar} carries none, on purpose, and the
 * difference is not inconsistency. That toolbar has nothing to offer that is not already a prop
 * (which rows appear is the chain, which columns appear is `columns`), so a filter row there would
 * be a second spelling of something the caller already holds. Here the filter is over a vocabulary
 * the ELEMENT derives from the itinerary it resolved: a caller passing `itineraryId` never sees the
 * amenity list, so they cannot build the chips themselves.
 *
 * The chips are still fully controlled. `selected` and `onSelect` are the caller's, so an
 * application that wants the filter in its own chrome renders this row itself and passes the result
 * down, and one that passes no `onSelect` gets no chips at all rather than a row of buttons that do
 * nothing.
 *
 * No `role="toolbar"`: that role promises arrow-key navigation among children this element does not
 * know, and a promise a container cannot keep is worse for a reader than no promise at all.
 */
export const ItineraryWaypointTableToolbar = ({
  available = [],
  selected = [],
  onSelect,
  disabled = false,
  children,
  className,
  strings,
  style,
}: ItineraryWaypointTableToolbarProps) => {
  const rootStyle = useMountayaTokenStyle(style);
  const { amenities, table } = useMountayaScopedStrings(SECTIONS, strings);
  const icons = useMountayaMarkerIcons();

  const chips = onSelect === undefined ? [] : available;

  return (
    <ElementTokenScope>
      <div className={cx("mtya-table-toolbar", className)} style={rootStyle}>
        {chips.length === 0 ? null : (
          <ul aria-label={table.amenityFilter} className="mtya-table-chips">
            {chips.map((amenity) => {
              const on = selected.includes(amenity);
              const label = amenityName(amenities, amenity);

              return (
                <li key={amenity}>
                  <button
                    // `aria-pressed` rather than a checkbox: a chip is a toggle button, and the
                    // pressed state is what a reader needs to hear to know the table is filtered.
                    aria-pressed={on}
                    className="mtya-table-chip"
                    disabled={disabled}
                    onClick={() =>
                      onSelect?.(
                        on ? selected.filter((entry) => entry !== amenity) : [...selected, amenity],
                      )
                    }
                    type="button"
                  >
                    <Glyph aria-hidden icons={icons} name={amenityGlyph(amenity)} size={12} />
                    {label}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {children}
      </div>
    </ElementTokenScope>
  );
};
