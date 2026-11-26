import { Checkbox, ColorSwatch, Group, Loader, Stack, UnstyledButton } from "@mantine/core";
import type { CSSProperties, FocusEvent, ReactNode } from "react";

import { iconSizes, SWATCH_SIZE } from "../../rules/sizing.js";
import { RouteMetricLine } from "./RouteMetricLine.js";

/**
 * metricColumnStyle lets the metric column shrink so a long metric line wraps inside the row's
 * `wrap="nowrap"` Group rather than pushing the trailing control out: the flex/min-width
 * convention the editor rows use. Hoisted for a stable reference; Mantine has no min-width prop.
 */
const metricColumnStyle = { flex: 1, minWidth: 0 } satisfies CSSProperties;

/**
 * SuggestionRowLayoutProps carry one generated route candidate as a row shows it: its colour, its
 * metrics already formatted in the reader's units, the states it reads in, and what its gestures
 * reach.
 *
 * `onPreview` and `onBodyClick` are two handlers because the surfaces differ on the click alone.
 * Hovering or focusing a row previews its route on both, and a click on the metric line previews
 * it again in the suggestions panel, whose footer commits the pick, while it commits the pick
 * itself in the co-pilot's conversation, which has no footer to do it.
 */
interface SuggestionRowLayoutProps {
  /** The formatted ascent, or an empty string for a flat route, which drops the ↗ caption. */
  readonly ascent: string;
  /**
   * Whether this row's pick is landing: the trailing control gives way to a loader and the
   * metric line reports itself busy.
   */
  readonly busy?: boolean | undefined;
  /** What closes the row on the right: the pin, the mark of a settled pick, or nothing. */
  readonly children?: ReactNode | undefined;
  /** The candidate's colour, which its line on the map is drawn in too. */
  readonly color: string;
  /** The formatted distance. */
  readonly distance: string;
  /** The formatted duration. */
  readonly duration: string;
  /**
   * Whether the row takes no action: hovering and focusing it preview nothing and its metric line
   * ignores a click, while the line stays in the tab order so the record can still be read.
   */
  readonly inert?: boolean | undefined;
  /** The metric line's accessible name. Omitted, the metrics it shows name it. */
  readonly label?: string | undefined;
  /** Runs on a click of the metric line. */
  readonly onBodyClick: () => void;
  /** Previews the route on the map, as the row is hovered or focused. */
  readonly onPreview: () => void;
  /** Whether this candidate is the one the row's surface singles out: the primary edge and bolder metrics. */
  readonly selected: boolean;
}

/**
 * SuggestionRowLayout is the one row a generated route candidate is offered in, by the
 * suggestions panel and by the co-pilot's conversation alike: the candidate's colour swatch on
 * the left at the editor rows' swatch size, the route's metric line (distance · ↗ ascent ·
 * duration) in the middle, and the trailing control on the right. The route name is absent on
 * purpose, since the metrics are the signal.
 *
 * Hovering anywhere on the row, or focusing it, previews the route on the map, so candidates are
 * compared by looking at them and a keyboard compares them by tabbing exactly the way a pointer
 * does by sweeping. The selected row takes the primary edge and reads its metrics bolder, an
 * inert one stays readable without responding, and {@link SuggestionList}'s stylesheet paints
 * both, so the two surfaces cannot drift apart in how a candidate looks.
 *
 * The swatch is a read-only display (a candidate's colour is assigned, not chosen), and the
 * trailing control is a sibling of the metric line rather than inside it, so no interactive
 * control nests inside another.
 */
export const SuggestionRowLayout = ({
  ascent,
  busy,
  children,
  color,
  distance,
  duration,
  inert,
  label,
  onBodyClick,
  onPreview,
  selected,
}: SuggestionRowLayoutProps) => (
  <Group
    align="center"
    // The stylesheet reads both: the selected row's primary edge, and an inert row's withheld
    // hover paint and dimming.
    data-inert={inert || undefined}
    data-selected={selected || undefined}
    // The tightest step between the parts: the co-pilot's column is the narrow one, and at a
    // wider gap a climbing route's line spills onto a second line there beside the pin.
    gap="xxs"
    onFocus={inert ? undefined : onPreview}
    onMouseEnter={inert ? undefined : onPreview}
    wrap="nowrap"
  >
    <ColorSwatch color={color} size={SWATCH_SIZE} />

    {/* mantine:exempt (see metricColumnStyle): flex:1 + minWidth:0 lets the metric column
        shrink inside the nowrap row rather than forcing the row wider. */}
    <Stack gap="xxs" style={metricColumnStyle}>
      {/* The metric line is the row's focus target: a Tab lands here first, and the focus it
          takes bubbles to the row and previews the route. An inert row reports itself through
          `aria-disabled` rather than the native attribute: the line the reader just activated
          keeps its focus, which a natively disabled control would drop to <body>. */}
      <UnstyledButton
        aria-busy={busy || undefined}
        aria-disabled={inert || undefined}
        aria-label={label}
        onClick={inert ? undefined : onBodyClick}
      >
        <RouteMetricLine
          ascent={ascent}
          distance={distance}
          duration={duration}
          emphasized={selected}
        />
      </UnstyledButton>
    </Stack>

    {busy ? <Loader size={iconSizes.sm} /> : children}
  </Group>
);

/**
 * keepFocusOnPin stops a focus on the pin from reaching the row.
 *
 * Focus bubbles, so tabbing onto the pin would otherwise reach the row's own focus handler and
 * preview a route the reader never asked to look at: pinning a candidate is not previewing it,
 * and the two must stay separable from the keyboard. The guard sits on the control it exempts
 * rather than as a target check on the row, so a future sibling control opts out the same way.
 */
const keepFocusOnPin = (event: FocusEvent<HTMLInputElement>): void => {
  event.stopPropagation();
};

/** SuggestionRowPinProps carry one candidate's pin. */
interface SuggestionRowPinProps {
  /** Whether the candidate is pinned. */
  readonly checked: boolean;
  /** Whether the pin takes no change: the cap is reached, or the row takes no action. */
  readonly disabled: boolean;
  /** The pin's accessible name. */
  readonly label: string;
  /** Pins or unpins the candidate. */
  readonly onToggle: () => void;
}

/**
 * SuggestionRowPin is the checkbox that closes a {@link SuggestionRowLayout} on the right,
 * mirroring the editor row's trailing control. Pinning keeps the candidate so the next batch
 * reproduces it. It carries no visible label: the list's hint explains pinning, so the row
 * chrome stays clean.
 */
export const SuggestionRowPin = ({ checked, disabled, label, onToggle }: SuggestionRowPinProps) => (
  <Checkbox
    aria-label={label}
    checked={checked}
    disabled={disabled}
    onChange={onToggle}
    onFocus={keepFocusOnPin}
  />
);
