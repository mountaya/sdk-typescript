import { Select } from "@mantine/core";

import type { StudioSize } from "../../rules/sizing.js";

/**
 * SegmentOption is one selectable segment row: a stable segment id and the human
 * label shown in the dropdown.
 */
export interface SegmentOption {
  /** The row's name in the list. */
  label: string;
  /** The segment's id, what `onChange` reports when the row is picked. */
  value: string;
}

/**
 * SegmentSelectProps speak the segment boundary in `string | null` (null = the whole
 * itinerary). The "all" sentinel never crosses this boundary: onChange always yields a real
 * segment id or null.
 *
 * `label` is optional: omitting it renders the Select as a single-line control with no
 * label row (the elevation panel does this so the chooser aligns vertically with the
 * actions menu beside it), and `ariaLabel` then names it for assistive tech. `size`
 * mirrors Mantine's Select size token, so a tight context (the elevation panel header)
 * drops the chooser to `xs`, and `w` pins a compact width without rewriting the wrapper.
 *
 * `dropdownPosition` and `flip` steer where the option list opens. The default
 * (`"top"` with flip off) keeps the elevation panel's chooser opening upward so it
 * never covers the profile below it. A chooser inside a centered dialog passes
 * `dropdownPosition="bottom"` and `flip` so the list drops downward under the field
 * and is free to flip back up if it would overflow the dialog.
 */
export interface SegmentSelectProps {
  /** The name of the leading row that stands for the whole itinerary. */
  allSegmentsLabel: string;
  /** A class on the field, for a caller that sizes or places it from their own sheet. */
  className?: string | undefined;
  /**
   * The field's accessible name where it shows no label.
   * @default `label`
   */
  ariaLabel?: string | undefined;
  /** Renders the chooser inert while an agent run drives the workspace. */
  disabled?: boolean | undefined;
  /**
   * The side of the field the list opens on.
   * @default "top"
   */
  dropdownPosition?: "top" | "bottom" | undefined;
  /**
   * Whether the list may open on the other side where it would overflow.
   * @default false
   */
  flip?: boolean | undefined;
  /** The visible label above the field; omitted, the field draws no label row. */
  label?: string | undefined;
  /** Called with the picked segment's id, or null for the whole itinerary. */
  onChange: (segmentId: string | null) => void;
  /** The segments to choose from, in the order the list shows them. */
  options: readonly SegmentOption[];
  /**
   * The field's size step.
   * @default "sm"
   */
  size?: StudioSize | undefined;
  /** The picked segment's id, or null for the whole itinerary. */
  value: string | null;
  /** The field's width, a length Mantine reads. */
  w?: number | string | undefined;
}

/**
 * ALL_SENTINEL is SegmentSelect-internal only. Mantine's Select needs a non-null
 * option value to represent "the whole itinerary", so this component maps null ↔
 * the sentinel at the edge: no caller ever sees the sentinel string.
 */
const ALL_SENTINEL = "all";

/**
 * SegmentSelect renders the segment chooser with a leading "all segments" row.
 * value/onChange speak `string | null` (null = the whole itinerary); the
 * component converts to and from the internal sentinel so the sentinel stays
 * contained here. By default the dropdown opens upward with flip disabled: this
 * suits the elevation panel chooser anchored to the bottom of the viewport, where
 * opening up keeps the profile below it visible rather than covered. A caller in a
 * centered dialog flips this with `dropdownPosition="bottom"` and `flip` so the
 * list drops under the field.
 */
export const SegmentSelect = ({
  allSegmentsLabel,
  ariaLabel,
  className,
  disabled,
  dropdownPosition = "top",
  flip = false,
  label,
  onChange,
  options,
  size = "sm",
  value,
  w,
}: SegmentSelectProps) => (
  <Select
    allowDeselect={false}
    aria-label={ariaLabel ?? label}
    className={className}
    comboboxProps={{ middlewares: { flip, shift: true }, position: dropdownPosition }}
    data={[{ label: allSegmentsLabel, value: ALL_SENTINEL }, ...options]}
    disabled={disabled}
    label={label}
    onChange={(next) => onChange(next === null || next === ALL_SENTINEL ? null : next)}
    size={size}
    value={value ?? ALL_SENTINEL}
    w={w}
  />
);
