import {
  Badge,
  Button,
  MantineThemeProvider,
  Menu,
  Stack,
  Text,
  ThemeIcon,
  Tooltip,
} from "@mantine/core";
import { memo, useEffect, useMemo, useRef, useState } from "react";

import { poiCategoryStyles } from "@mountaya/elements/layers";
import type { GlyphComponent } from "@mountaya/elements-react";
import { POI_GROUP_COUNT, POI_GROUPS } from "@mountaya/studio";

import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useStudioEntitlement } from "../../headless/hooks/useStudioEntitlement.js";
import { useUiStore } from "../../headless/hooks/useUiStore.js";
import { useStudioClock, useStudioDensity } from "../../headless/providers/studio.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { ControlGlyph } from "../../internal/components/Glyph.js";
import { resolvePoiGlyph } from "../../map/rules/poiGlyphs.js";
import { StudioToggleRow } from "../../rows/components/StudioToggleRow.js";
import { iconSizes, STUDIO_CONTROL_ICON_SIZE } from "../../rules/sizing.js";
// The SAME density the layers and preferences panels inherit from FloatingOverlay. This
// picker renders in a Menu.Dropdown, which portals out of that shell, so it mounts the
// override itself. Without it, the one floating surface reachable from the LEFT control
// cluster would read a step larger than its two siblings on the right.
import { densityThemes } from "../../theme/rules/density.js";
import { STUDIO_CONTROL_RADIUS, STUDIO_POI_MENU_WIDTH } from "../rules/constants.js";
import { MapControlTooltip } from "./MapControlTooltip.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["controls"] as const;

/**
 * POI_WARNING_TIMEOUT_MS is how long the "some POI filters hide points" notice
 * stays up after the pick-from-POI flow flashes it, before it auto-clears. Long
 * enough to read, short enough not to linger over the map.
 */
const POI_WARNING_TIMEOUT_MS = 5000;

/**
 * poiWarningTooltipStyles paints the filter notice in the soft light-orange of
 * the status badge's "Filtered" state rather than the solid orange a Tooltip color
 * gives, so the warning reads as the same gentle accent. Tooltip color has no
 * varsResolver, so the surface is styled directly through the Styles API.
 * Hoisted so the object is a stable reference across renders.
 */
const poiWarningTooltipStyles = {
  tooltip: {
    backgroundColor: "var(--mantine-color-orange-light)",
    color: "var(--mantine-color-orange-light-color)",
  },
} as const;

/**
 * POI_MENU_OFFSET is the gap, in px, between the POI control button and its
 * dropdown. It matches the horizontal gap the layers panel keeps from the
 * control stack (Mantine's `xs` spacing token, 10px), so the two floating
 * surfaces sit the same distance from their triggers.
 */
const POI_MENU_OFFSET = 10;

/**
 * PoiDisplayStatus summarizes how much of the POI set is on the map: `none` when
 * every group is hidden, `all` when every group is visible, and `some` when a
 * filter leaves only part of the set showing. The button surfaces it as a badge
 * so the visible state reads at a glance without opening the menu.
 */
type PoiDisplayStatus = "all" | "none" | "some";

/**
 * poiStatusColors tints the status badge per state: gray when nothing shows,
 * the brand blue when the full set is on, and orange (the same hue as the
 * filter-hidden warning Alert) when only some groups are visible, so a filtered
 * map reads with one consistent accent.
 */
const poiStatusColors: Record<PoiDisplayStatus, string> = {
  all: "blue",
  none: "gray",
  some: "orange",
};

/**
 * PoiGroupRowProps carry one POI group's display fields plus the active flag
 * and the toggle handler. The row is a Switch (not a Menu.Item) so a click
 * toggles the group without closing the menu.
 */
interface PoiGroupRowProps {
  checked: boolean;
  color: string;
  disabled?: boolean | undefined;
  glyph: GlyphComponent;
  label: string;
  onToggle: (enabled: boolean) => void;
}

/**
 * inertToggle is the handler a group row gets when its id has none in the menu's handler map.
 *
 * It is unreachable, since the map is built from the same list the rows are. It is a shared
 * constant rather than an inline `() => {}` for the reason the map exists at all: an inline
 * fallback would be a fresh function per render, the identity churn the map avoids.
 */
const inertToggle = (): void => {};

const PoiGroupRowBase = ({
  checked,
  color,
  disabled,
  glyph: Glyph,
  label,
  onToggle,
}: PoiGroupRowProps) => (
  <StudioToggleRow
    checked={checked}
    disabled={disabled}
    glyph={
      <ThemeIcon color={color} radius="sm" size="sm" variant="filled">
        <Glyph size={iconSizes.xs} />
      </ThemeIcon>
    }
    label={label}
    onToggle={onToggle}
  />
);

/**
 * PoiGroupRow renders one POI group line as the shared {@link StudioToggleRow},
 * leading with the group's map-tinted chip so the switch beside a name matches the
 * marker the map paints for it. Everything about the row's density, hit target, and
 * hover belongs to the shared component: this adds the chip and nothing else, which
 * is what keeps the picker on the same step as the layers panel's own switch list.
 * The menu re-renders on every toggle, and a group whose own state did not move has
 * nothing to rebuild, so the row is memoised.
 */
const PoiGroupRow = memo(PoiGroupRowBase);

/**
 * PoiOverlayMenuProps carry the inert flag threaded down while an agent run drives
 * the workspace: the trigger stops opening and every switch inside goes inert, so
 * the POI set the run reasons over cannot change under it.
 */
interface PoiOverlayMenuProps {
  /** True while an agent run drives: the trigger opens nothing and every switch is inert. */
  disabled?: boolean | undefined;
}

/**
 * PoiOverlayMenu is the top-left POI control: a Menu whose target is a labelled
 * "Points of Interest" Button (a pin marker beside the text) carrying
 * the same surface, radius, neutral color, and hover/held treatment as the
 * top-right map controls, plus a hover tooltip that matches them. A status badge
 * on the button's right reads `All`, `None`, or `Filtered` so the visible POI
 * extent reads at a glance without opening the menu. The dropdown carries a
 * master "Display on map" switch over a per-group switch list. Every toggle
 * dispatches through the bus, the one mutation surface, so a click and the
 * agent drive the same POI visibility. Group icons + colors come from the
 * tile-overlay contract (poiCategoryStyles) so a group reads with the exact
 * glyph + tint its POIs are drawn in.
 *
 * The pick-from-POI flow bumps poiFilterNoticeNonce when it arms a pick while
 * some (but not all) groups are hidden; the control watches that nonce and
 * flashes an orange tooltip beside the button, in the same spot as the hover
 * tooltip and auto-clearing after a few seconds, inviting the user to widen the
 * filter without forcing the dropdown open. The warning's lifecycle is purely
 * local component state (the last-seen nonce in a ref, a `showWarning` flag, an
 * auto-clear timer): the control never writes the store, which stays the bus's job.
 *
 * Offered to a viewer who holds `map-pois`, for whom the map draws the points of interest: the
 * bus refuses a show of a group to anyone else, so for them the control renders nothing.
 */
export const PoiOverlayMenu = ({ disabled }: PoiOverlayMenuProps) => {
  const poisEntitled = useStudioEntitlement("map-pois");
  const words = useStudioScopedStrings(SECTIONS);
  const density = useStudioDensity();
  const { dispatch } = useStudioDispatch();
  // One stable handler per group, over a module-constant list, so the map is built once for the
  // life of the component. `PoiGroupRow` is `memo`'d, and an inline `onToggle` would be a fresh
  // function per render, which makes the memo compare unequal every time: flipping one toggle
  // would re-render every row in the menu.
  const groupHandlers = useMemo(() => {
    const byId = new Map<string, (enabled: boolean) => void>();

    for (const group of POI_GROUPS) {
      byId.set(group.id, (enabled) => {
        void dispatch("studio.overlay.pois.group.set", { enabled, group: group.id });
      });
    }

    return byId;
  }, [dispatch]);
  const activePoiGroups = useUiStore((state) => state.activePoiGroups);
  const poiFilterNoticeNonce = useUiStore((state) => state.poiFilterNoticeNonce);

  const [opened, setOpened] = useState(false);
  const [showWarning, setShowWarning] = useState(false);

  // The Button stays the direct Menu.Target child so Mantine's popover wiring
  // lands aria-expanded on the button itself; the tooltip attaches to it by ref
  // instead of wrapping it, which would intercept those props.
  const triggerRef = useRef<HTMLButtonElement>(null);

  // The last nonce the menu reacted to and the cancel of the live auto-clear timer are
  // transient: they drive the warning lifecycle without themselves causing a
  // render, so they live in refs, not reactive state. The timer is the studio clock's, so a
  // host that steps time by hand steps the notice with it.
  const clock = useStudioClock();
  const lastNonceRef = useRef(poiFilterNoticeNonce);
  const cancelWarningRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    // Only a fresh bump (a nonce higher than the last one handled) flashes the
    // warning tooltip; the initial mount seeds lastNonceRef so the seeded value
    // never fires. Re-arm on every bump even while one is showing: the user gets
    // the full window from the latest pick. The menu is NOT forced open: the
    // notice lives entirely in the tooltip beside the button.
    if (poiFilterNoticeNonce <= lastNonceRef.current) {
      return;
    }

    lastNonceRef.current = poiFilterNoticeNonce;
    setShowWarning(true);

    cancelWarningRef.current?.();
    cancelWarningRef.current = clock.after(POI_WARNING_TIMEOUT_MS, () => {
      setShowWarning(false);
      cancelWarningRef.current = null;
    });
  }, [clock, poiFilterNoticeNonce]);

  // Clear a pending timer on unmount so a flash that outlives the studio route
  // never fires setState on a torn-down component.
  useEffect(
    () => () => {
      cancelWarningRef.current?.();
    },
    [],
  );

  const activeCount = activePoiGroups.length;
  const displayOn = activeCount > 0;
  const status: PoiDisplayStatus =
    activeCount === 0 ? "none" : activeCount >= POI_GROUP_COUNT ? "all" : "some";

  if (!poisEntitled) {
    return null;
  }

  return (
    <>
      <Menu
        closeOnItemClick={false}
        offset={POI_MENU_OFFSET}
        onChange={setOpened}
        opened={opened}
        position="bottom-start"
        width={STUDIO_POI_MENU_WIDTH}
        withArrow={false}
        withinPortal
      >
        <Menu.Target>
          <Button
            className="mtya-poi-trigger"
            data-studio-control="pois"
            disabled={disabled}
            fw={400}
            fz="xs"
            leftSection={<ControlGlyph name="pin-filled" size={STUDIO_CONTROL_ICON_SIZE} />}
            radius={STUDIO_CONTROL_RADIUS}
            ref={triggerRef}
            rightSection={
              <Badge aria-hidden color={poiStatusColors[status]}>
                {words.controls.pois.status[status]}
              </Badge>
            }
            size="sm"
            variant="default"
          >
            {words.controls.pois.title}
          </Button>
        </Menu.Target>
        {/* The dropdown runs the layers and preferences panels' own rhythm rather than
            one of its own: the same `sm` inset their Paper shell takes, sections held
            apart at `md`, and each section a `section-label` over its controls at
            `xxs`. A step tighter on the inset and a step looser on every row reads as a
            second design language reachable from the other
            side of the map. The group list keeps a zero gap because the shared rows
            carry their own padding and hover, so they read as one continuous list. */}
        <Menu.Dropdown p="sm">
          <MantineThemeProvider theme={densityThemes[density].panel}>
            <Stack gap="md">
              <StudioToggleRow
                checked={displayOn}
                disabled={disabled}
                label={words.controls.pois.displayOnMap}
                onToggle={(enabled) =>
                  void dispatch("studio.overlay.pois.display.set", { enabled })
                }
              />
              <Stack gap="xxs">
                <Text variant="section-label">{words.controls.pois.categories}</Text>
                <Stack gap={0}>
                  {POI_GROUPS.map((group) => (
                    <PoiGroupRow
                      checked={activePoiGroups.includes(group.id)}
                      color={poiCategoryStyles[group.category].color}
                      disabled={disabled}
                      glyph={resolvePoiGlyph(poiCategoryStyles[group.category].icon)}
                      key={group.id}
                      label={words.controls.pois.groups[group.id]}
                      onToggle={groupHandlers.get(group.id) ?? inertToggle}
                    />
                  ))}
                </Stack>
              </Stack>
            </Stack>
          </MantineThemeProvider>
        </Menu.Dropdown>
      </Menu>
      <MapControlTooltip
        description={words.controls.tooltip.poisDescription}
        disabled={opened || showWarning}
        position="right"
        target={triggerRef}
        title={words.controls.tooltip.poisTitle}
      />
      {/* The filter-hidden notice flashes as a soft light-orange tooltip in the
      same spot as the hover tooltip (suppressed above while this shows),
      auto-clearing after POI_WARNING_TIMEOUT_MS, so a pick armed against a
      filtered map nudges the user without forcing the dropdown open. */}
      <Tooltip
        label={words.controls.pois.filterWarning}
        opened={showWarning}
        styles={poiWarningTooltipStyles}
        target={triggerRef}
      />
    </>
  );
};
