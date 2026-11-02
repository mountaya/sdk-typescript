import { Box, Group, Popover, UnstyledButton } from "@mantine/core";
import type { CSSProperties } from "react";
import { lazy, Suspense, useMemo, useState } from "react";

import { DEFAULT_WAYPOINT_COLOR } from "@mountaya/elements/icons";
import { userWaypointIconSchema, type WaypointIcon } from "@mountaya/studio";

import { useEscapeKey } from "../../headless/hooks/useEscapeKey.js";
import { useWaypointRowActions } from "../../headless/hooks/useWaypointRowActions.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { iconSizes, SWATCH_SIZE } from "../../rules/sizing.js";
import { WAYPOINT_FALLBACK_ICON, waypointGlyphTable } from "../rules/waypointGlyphs.js";
import { WaypointIconPicker } from "./WaypointIconPicker.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["segments", "waypointEditor"] as const;

/**
 * LazySegmentColorPicker is the published recolor surface, code-split. The local binding is
 * named apart from the component it loads on purpose: a `const SegmentColorPicker` beside an
 * `import … from "@mountaya/studio-react"` reads as a second implementation of it.
 *
 * The recolor surface is reused here: it is the same Mantine ColorPicker over the same
 * LIVELY_PALETTE for segments and waypoints, so keeping one component avoids two parallel
 * pickers drifting apart. Lazy-loaded because the popover's contents pull in Mantine's
 * color-field widgets the sidenav does not need until a circle is opened.
 */
const LazySegmentColorPicker = lazy(() =>
  import("../../segments/components/SegmentColorPicker.js").then((module) => ({
    default: module.SegmentColorPicker,
  })),
);

/**
 * diskBaseStyle is the colored disc's fixed chrome: a SWATCH_SIZE round disc that
 * centers its glyph through inline flex with a white glyph color; Mantine's
 * ColorSwatch does not render the icon overlay this affordance needs. The rendered
 * disc spreads this and adds the live `backgroundColor`. Hoisted so the fixed chrome
 * is a stable reference across the color-drag preview re-renders.
 */
const diskBaseStyle = {
  alignItems: "center",
  borderRadius: "50%",
  color: "white",
  display: "flex",
  height: SWATCH_SIZE,
  justifyContent: "center",
  width: SWATCH_SIZE,
} satisfies CSSProperties;

/**
 * WaypointIconCircleProps drive the disc: the waypoint's stored colour (null → the neutral
 * default) and icon (null → the fallback glyph), the accessible name, and the routing every
 * write takes.
 *
 * `itineraryId`, `session` and `waypointId` are the published action bundle's own options,
 * because the circle dispatches its two verbs itself. A list cannot build them for it: resolving
 * them is a hook, and the circle is rendered inside a map over the rows.
 *
 * `colorless` drops the colour section entirely: an import-draft waypoint carries no colour until
 * the confirm persists it, so the popover offers the glyph alone rather than a recolour control
 * that does nothing, and the disc shows the default tint.
 */
export interface WaypointIconCircleProps {
  color: string | null;
  colorless?: boolean | undefined;
  disabled?: boolean | undefined;
  icon: WaypointIcon | null;
  itineraryId?: string | undefined;
  label: string;
  session?: boolean | undefined;
  waypointId: string;
}

/**
 * WaypointIconCircle is the colored-disc button at the left of a waypoint editor row: it
 * renders the waypoint's icon centered inside a circle filled with the waypoint's color,
 * mirroring the on-map sprite the tile renderer paints. Clicking it opens a popover with two
 * side-by-side controls (the lazy-loaded ColorPicker on the left and the icon-grid picker on
 * the right), so a single affordance covers both appearance dimensions in one compact row and
 * the popover never loads its picker widgets until needed. While the user drags the color
 * slider the disc previews the new color locally; the chosen color persists once the
 * interaction settles (a swatch click or end of drag). The icon picker persists on click.
 * Both writes go through the bus via the supplied handlers: the circle never touches the
 * store directly.
 */
export const WaypointIconCircle = ({
  color,
  colorless = false,
  disabled = false,
  icon,
  itineraryId,
  label,
  session = false,
  waypointId,
}: WaypointIconCircleProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  const { recolor, setIcon } = useWaypointRowActions({
    itineraryId: itineraryId ?? "",
    session,
    waypointId,
  });
  const [opened, setOpened] = useState(false);

  // The draft mirrors the color picker while dragging so the disc previews
  // live; it seeds from the stored color each time the popover opens. In the
  // colorless mode there is no color section, so the draft never moves and the
  // disc shows the static default tint.
  const [draftColor, setDraftColor] = useState(color ?? DEFAULT_WAYPOINT_COLOR);

  const open = () => {
    setDraftColor(color ?? DEFAULT_WAYPOINT_COLOR);
    setOpened(true);
  };

  // Escape dismisses the popover, on the segment speed editor's precedent. Mantine's own
  // `closeOnEscape` hangs off a key handler on the DROPDOWN, so it only ever fires while focus
  // is inside it, and this popover does not trap focus: the click that opens it leaves focus on
  // the disc, where Escape would reach nothing at all. The window listener answers wherever
  // focus is, including on the map canvas under the dropdown.
  //
  // It DISMISSES rather than cancels, which is the honest verb here: a swatch click and the end
  // of a drag have already persisted through `onChangeEnd`, so there is no uncommitted draft to
  // throw away, only the live preview, which the closed disc drops by reading the stored colour.
  useEscapeKey(() => setOpened(false), opened);

  const resolvedColor = opened && !colorless ? draftColor : (color ?? DEFAULT_WAYPOINT_COLOR);
  const resolvedIcon = icon ?? WAYPOINT_FALLBACK_ICON;
  const Glyph = waypointGlyphTable[resolvedIcon];
  // The picker grid only highlights icons in the user vocabulary; an
  // endpoint glyph (flag-start / flag-end) carried by a backend response
  // reads as "no selection" rather than poisoning the grid's value contract.
  const pickerSelection =
    icon === null ? null : (userWaypointIconSchema.safeParse(icon).data ?? null);

  // The disc's only dynamic value is its fill, which previews live while the color
  // slider drags; spread the fixed chrome and add the current color so the style
  // object changes only when the color does.
  const diskStyle = useMemo(
    (): CSSProperties => ({ ...diskBaseStyle, backgroundColor: resolvedColor }),
    [resolvedColor],
  );

  if (disabled) {
    // A peer holds the waypoint's edit lock: the colored disc stays visible for
    // context but the recolor / set-icon popover is unreachable. Rendered as an
    // aria-disabled button so it stays focusable-but-inert rather than dropping out of
    // the a11y tree.
    return (
      <UnstyledButton aria-disabled aria-label={label}>
        {/* mantine:exempt (see diskBaseStyle / diskStyle): the same SWATCH_SIZE
            colored disc the live circle paints, minus the popover. */}
        <Box style={diskStyle}>
          <Glyph size={iconSizes.sm} />
        </Box>
      </UnstyledButton>
    );
  }

  return (
    // The recolor picker is code-split, so the dropdown mounts short (the labels and
    // icon grid) and grows once the picker chunk lands. Let it re-flip on that size
    // change instead of locking the side it chose while short, so a waypoint low in the
    // list opens the picker above itself rather than past the window's bottom edge.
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
          {/* mantine:exempt (see diskBaseStyle / diskStyle): a SWATCH_SIZE round
              disc filled with the waypoint's color, centering its glyph through
              inline flex (Mantine's ColorSwatch renders no icon overlay). */}
          <Box style={diskStyle}>
            <Glyph size={iconSizes.sm} />
          </Box>
        </UnstyledButton>
      </Popover.Target>
      <Popover.Dropdown>
        {/* Color on the left, icon grid on the right: side by side, the popover reads
            as one compact row whose height is the taller column rather than the sum of
            both, so it fits without running off a short window.
            Neither column carries a visible heading. A colour wheel is a colour wheel,
            and the icon grid already heads each of its own bands, so two titles would
            name what the controls plainly are while costing a row each in a popover
            that runs tall. The names stay as the columns' accessible labels, which is
            where they do real work. */}
        <Group align="flex-start" gap="md" wrap="nowrap">
          {colorless ? null : (
            <Box aria-label={words.waypointEditor.colorLabel} role="group">
              <Suspense fallback={null}>
                <LazySegmentColorPicker
                  onChange={setDraftColor}
                  onChangeEnd={recolor}
                  value={draftColor}
                />
              </Suspense>
            </Box>
          )}
          <Box aria-label={words.waypointEditor.iconLabel} role="group">
            <WaypointIconPicker onChange={setIcon} value={pickerSelection} />
          </Box>
        </Group>
      </Popover.Dropdown>
    </Popover>
  );
};
