import { Menu, Text } from "@mantine/core";
import { memo, type ReactNode, useCallback, useRef } from "react";

import { useMountayaScopedStrings } from "@mountaya/elements-react";
import type { ItineraryViewSource } from "@mountaya/studio";

import { usePluginSlot } from "../../headless/hooks/usePluginSlot.js";
import { type UseWaypointRowOptions, useWaypointRow } from "../../headless/hooks/useWaypointRow.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { PluginMenuItems } from "../../plugins/components/PluginMenuItems.js";
import { iconSizes } from "../../rules/sizing.js";
import { type WaypointRowHandle, WaypointRowLayout } from "./WaypointRowLayout.js";

/**
 * The sections of the elements' words this module reads. None holds a formatter, so the read is
 * of the settled bundle and a formatter a host restates at each render renders nothing here.
 */
const ELEMENT_SECTIONS = ["waypoints"] as const;

/**
 * WaypointRowProps are {@link UseWaypointRowOptions} plus what the row RENDERS.
 *
 * `name` arrives RESOLVED: a waypoint carries no name until someone gives it one, and the
 * fallback ("Water #2") counts an icon's occurrence among its siblings in the order the list
 * shows, which only the list knows. `iconCircle` is the disk, a slot for the same reason the
 * layout takes one: the glyphs are a licensed set the host holds.
 *
 * `mode` is the waypoint's own source kind, and the row words it: `poi` came from a point of
 * interest the user picked, `point` is a marker they dropped.
 */
export interface WaypointRowProps extends UseWaypointRowOptions {
  readonly iconCircle: ReactNode;
  readonly indicators?: ReactNode;
  /**
   * Host items, above the row's own verbs.
   *
   * A slot rather than a prop set for the same reason `iconCircle` is one: what a host offers on
   * a place (editing its services, opening it somewhere else) is the host's vocabulary, and a
   * package that enumerated the possibilities would be guessing. Absent on a read-only row along
   * with everything else, because the trigger itself is.
   */
  readonly menuItems?: ReactNode;
  readonly mode: ItineraryViewSource["waypoints"][number]["mode"];
  readonly name: string;
  /**
   * What a single click on the row's BODY does, replacing the move session it otherwise opens.
   *
   * A slot because the answer is the surface's: the studio opens the place's details, which is
   * what a reader pointing at a waypoint is asking for, while a surface with no dialog to open
   * keeps the move. It is deferred like the move it replaces, so the first click of a rename
   * still cancels it.
   */
  readonly onBodyClick?: (() => void) | undefined;
  /** Withholds every mutating affordance: no rename, no menu, no move. */
  readonly readOnly?: boolean | undefined;
}

/**
 * WaypointRow renders one waypoint as an editor row.
 *
 * **What it offers is decided by what it CAN do, not by a variant flag.** A row with no saved
 * waypoint behind it has no geometry to move, so "Move on map" is absent rather than disabled; a
 * read-only surface grants no editor verb, so the whole menu is absent rather than a list of
 * items the bus would deny. The two questions are asked separately because they are separate:
 * an in-flight create is fully editable and still cannot be moved.
 *
 * **It is memoised, and that is a contract with whoever renders the list.** Hand each row the
 * same props back when nothing about it moved and a list re-render reconciles only the rows
 * whose own waypoint, name or lock actually changed.
 */
export const WaypointRow = memo(function WaypointRow({
  iconCircle,
  indicators,
  menuItems: hostItems,
  mode,
  name,
  onBodyClick,
  readOnly = false,
  ...options
}: WaypointRowProps) {
  const strings = useMountayaScopedStrings(ELEMENT_SECTIONS).waypoints;
  const layoutRef = useRef<WaypointRowHandle>(null);
  const row = useWaypointRow(options);
  const pluginItems = usePluginSlot("waypoint.menu", row.pluginTarget);

  // The rename and the move share one gesture, and this is the seam that keeps them apart: the
  // layout reports the rename opening (by double-click or from the menu), and the pending move
  // the first click scheduled is cancelled here.
  const onStartRename = row.cancelMove;
  const startRenaming = useCallback(() => layoutRef.current?.startRenaming(), []);

  const locked = row.lockHint !== null;
  // A read-only row offers no move, on the body or in a menu it does not have. Stated here rather
  // than left to the menu's own `readOnly` branch, because the body click reads this too, and
  // without it a read-only row would be a button that arms a placement the bus would then deny.
  const movable = !readOnly && row.moveOnMap !== undefined && !locked;

  // The surface's own body action, on the move's delay so a double-click still renames instead
  // of doing both. Held even on a row with no geometry to move: opening a place's details is a
  // question about the place, not about where it sits, so an in-flight create answers it too.
  const bodyAction = useCallback(() => {
    if (onBodyClick !== undefined) {
      row.deferBodyClick(onBodyClick);
    }
    // oxlint-disable-next-line react/exhaustive-deps -- the method is the dependency, and the object it is read off is a new one on every render.
  }, [onBodyClick, row.deferBodyClick]);

  // A read-only row shows no trigger at all rather than one whose every item is denied. An
  // editable one always offers Rename and Delete; Move joins them only where there is saved
  // geometry to move.
  const menuItems = readOnly ? undefined : (
    <>
      <Menu.Item
        fz="xs"
        leftSection={<Glyph name="action-rename" size={iconSizes.sm} />}
        onClick={startRenaming}
      >
        {strings.menuRename}
      </Menu.Item>
      {/* Host items sit with the row's own edit verbs and ABOVE "Move on map", because they are
          about what the waypoint SAYS and Move is about where it sits. The host's first item on
          this surface is "Edit details" (the way a pin becomes a place), and burying the verb
          an author reaches for constantly under the one they use once would make those details
          read as an advanced setting. Delete stays the last thing in the menu and the only thing
          under a rule, which is what makes it read as the one item that ends the row rather than
          as another way to change it.
          A plugin's items sit beside them and below them: `menuItems` is what THIS host wrote at
          this call site, and a plugin is something installed once for the whole studio. */}
      {hostItems}
      <PluginMenuItems items={pluginItems} />
      {movable ? (
        <Menu.Item
          fz="xs"
          leftSection={<Glyph name="action-move" size={iconSizes.sm} />}
          onClick={row.moveOnMap}
        >
          {strings.menuMove}
        </Menu.Item>
      ) : null}
      <Menu.Divider />
      <Menu.Item
        color="red"
        fz="xs"
        leftSection={<Glyph name="action-delete" size={iconSizes.sm} />}
        onClick={row.actions.remove}
      >
        {strings.menuDelete}
      </Menu.Item>
    </>
  );

  return (
    <WaypointRowLayout
      details={
        <Text c="dimmed" size="xs">
          {mode === "poi" ? strings.modePoi : strings.modePoint}
        </Text>
      }
      iconCircle={iconCircle}
      indicator={indicators}
      lockHint={row.lockHint}
      mapHovered={row.mapHovered}
      menuItems={menuItems}
      name={name}
      onBodyClick={onBodyClick !== undefined ? bodyAction : movable ? row.moveOnMap : undefined}
      onMouseEnter={row.onMouseEnter}
      onMouseLeave={row.onMouseLeave}
      // A read-only row wires no rename: with no menu either, the layout renders it display-only,
      // a plain name rather than a focusable button.
      onRename={readOnly ? undefined : row.actions.rename}
      onStartRename={onStartRename}
      ref={layoutRef}
      rowRef={row.rowRef}
    />
  );
});
