import { ColorSwatch, Popover, UnstyledButton } from "@mantine/core";
import { lazy, Suspense, useState } from "react";

import { useEscapeKey } from "../../headless/hooks/useEscapeKey.js";
import { SWATCH_SIZE } from "../../rules/sizing.js";

/**
 * SegmentColorPicker is code-split: the recolor popover pulls in Mantine's color
 * picker widgets, which the sidenav does not need until a circle is opened. The
 * named export is adapted to a default here at the single lazy mount site.
 */
const SegmentColorPicker = lazy(() =>
  import("./SegmentColorPicker.js").then((module) => ({ default: module.SegmentColorPicker })),
);

/**
 * DEFAULT_SWATCH is the circle's fill when a segment carries no explicit color
 * (color null = the default activity color, which the sidenav does not resolve).
 * A neutral grey keeps the circle visible and the picker seeded with a valid hex.
 * It stays a raw hex literal (Mantine gray-6), not a `var(--mantine-color-gray-6)`
 * CSS variable, because it seeds the color picker's draft, which parses a hex string
 * rather than resolving a CSS variable.
 */
const DEFAULT_SWATCH = "#868e96";

/**
 * SegmentColorCircleProps drive the circle. color is the segment's stored color
 * (null → the neutral default); onRecolor persists a chosen hex (the row wires it
 * to the recolor tool); label names the control for assistive tech; disabled makes
 * the circle inert (a peer holds the segment's edit lock), so the swatch shows for
 * context but the recolor popover is unreachable.
 */
interface SegmentColorCircleProps {
  color: string | null;
  disabled?: boolean | undefined;
  label: string;
  onRecolor: (color: string) => void;
}

/**
 * SegmentColorCircle is the round color control at the left of a segment editor
 * row, spanning the row's two lines. Clicking it opens a popover with a lazily
 * loaded color picker; while the user drags, the swatch previews the new color
 * locally, and the chosen color is persisted once the interaction settles (a
 * swatch click or the end of a drag) so a drag does not fire a write per pixel.
 * Persisting happens through the recolor handler the row supplies, which goes via
 * the bus, the one mutation surface.
 */
export const SegmentColorCircle = ({
  color,
  disabled = false,
  label,
  onRecolor,
}: SegmentColorCircleProps) => {
  const [opened, setOpened] = useState(false);

  // The draft mirrors the picker while dragging so the swatch previews live; it
  // seeds from the stored color each time the popover opens.
  const [draft, setDraft] = useState(color ?? DEFAULT_SWATCH);

  const open = () => {
    setDraft(color ?? DEFAULT_SWATCH);
    setOpened(true);
  };

  // A control that goes disabled closes its picker with it: a peer took the segment's lock,
  // and a picker left open behind the inert swatch would reopen, unasked, once the lock is
  // released, with its Escape listener standing all the while.
  if (disabled && opened) {
    setOpened(false);
  }

  // Escape dismisses the popover, the same gesture and for the same reason as the waypoint
  // disk: Mantine's `closeOnEscape` fires from a handler on the dropdown, which never sees the
  // key while focus is still on the swatch that opened it. See `WaypointIconCircle`.
  useEscapeKey(() => setOpened(false), opened);

  if (disabled) {
    // A peer holds the segment's edit lock: the swatch stays visible for context but
    // the recolor popover is unreachable. Rendered as an aria-disabled button so it
    // stays focusable-but-inert rather than dropping out of the a11y tree.
    return (
      <UnstyledButton aria-disabled aria-label={label}>
        <ColorSwatch color={color ?? DEFAULT_SWATCH} size={SWATCH_SIZE} />
      </UnstyledButton>
    );
  }

  return (
    // The recolor picker is code-split, so the dropdown mounts empty and grows once the
    // picker chunk lands. Let it re-flip on that size change instead of locking the side
    // it chose while empty, so a segment low in the list opens the picker above itself
    // rather than past the window's bottom edge.
    <Popover
      onChange={setOpened}
      opened={opened}
      position="bottom-start"
      preventPositionChangeWhenVisible={false}
      withArrow
      withinPortal
    >
      <Popover.Target>
        <UnstyledButton aria-label={label} onClick={open}>
          <ColorSwatch
            className="mtya-segment-swatch"
            color={opened ? draft : (color ?? DEFAULT_SWATCH)}
            size={SWATCH_SIZE}
          />
        </UnstyledButton>
      </Popover.Target>
      <Popover.Dropdown>
        <Suspense fallback={null}>
          <SegmentColorPicker onChange={setDraft} onChangeEnd={onRecolor} value={draft} />
        </Suspense>
      </Popover.Dropdown>
    </Popover>
  );
};
