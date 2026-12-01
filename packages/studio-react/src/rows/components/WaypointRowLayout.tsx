import { ActionIcon, Group, Menu, Stack, Text, UnstyledButton } from "@mantine/core";
import {
  type CSSProperties,
  type FocusEvent,
  type ReactNode,
  type Ref,
  useCallback,
  useImperativeHandle,
  useState,
} from "react";

import { useMountayaScopedStrings } from "@mountaya/elements-react";
import { displayNameSchema } from "@mountaya/studio";

import { useInlineRename } from "../../headless/hooks/useInlineRename.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { RenameInput } from "../../primitives/components/RenameInput.js";
import { iconSizes } from "../../rules/sizing.js";
import { DisabledActionsButton, LockTooltip } from "./lockChrome.js";

/**
 * nameColumnStyle lets the name column shrink so a long name truncates inside the row's
 * `wrap="nowrap"` Group rather than pushing the menu out. Hoisted so the object is a stable
 * reference shared across every row render. Mantine has no flex-grow or min-width prop.
 */
const nameColumnStyle = { flex: 1, minWidth: 0 } satisfies CSSProperties;

/**
 * triggerVisibleStyle and triggerHiddenStyle toggle the `…` trigger's opacity so it fades
 * in on hover and focus without leaving the tab order. Two hoisted objects swapped by a ternary
 * keep both states stable references rather than rebuilding a style object per render.
 */
const triggerVisibleStyle = { opacity: 1 } satisfies CSSProperties;
const triggerHiddenStyle = { opacity: 0 } satisfies CSSProperties;

/**
 * WaypointRowHandle is the imperative slice the layout exposes so a sibling's menu item
 * ("Rename") can flip the body into rename mode without mirroring the layout's editing state.
 *
 * An imperative handle rather than a controlled `editing` prop because the rename's lifecycle is
 * the layout's own (open, commit on Enter, cancel on Escape or blur), and lifting it would put
 * four pieces of state in a caller that only ever wants to say "start".
 */
export interface WaypointRowHandle {
  startRenaming: () => void;
}

/**
 * WaypointRowLayoutProps drive one waypoint row's shared chrome: the icon disk on the left, the
 * name over a dimmed second line in the middle, and the `…` menu on the right.
 *
 * `iconCircle`, `indicator` and `menuItems` are SLOTS rather than props with a shape. The disk
 * draws a glyph from a set whose licence is the host's to hold, the indicators are their
 * live-awareness surfaces, and the menu's contents differ per surface: none of the three is
 * something this layout can decide, and all three are markup a caller already has.
 *
 * `lockHint` is the resolved sentence a held row speaks with: a peer's name, or a run's static
 * reason. ONE prop rather than two, because the row's behaviour is identical either way: the
 * body stops selecting and renaming, and the menu becomes a disabled trigger carrying the
 * sentence. Which hold it is matters to the words and to nothing else.
 *
 * A row given no `menuItems`, no `onRename` and no `onBodyClick` is DISPLAY-ONLY: it offers no
 * action at all, so its name renders as plain content rather than a focusable button and the row
 * drops its pointer cursor. A read-only surface that still opens something on a click (the
 * viewer's place card) passes `onBodyClick` and keeps the button.
 */
export interface WaypointRowLayoutProps {
  readonly details?: ReactNode;
  readonly iconCircle: ReactNode;
  readonly indicator?: ReactNode;
  readonly lockHint?: string | null | undefined;
  /**
   * True while the pointer is over THIS waypoint's marker on the map: the receiving half of the
   * map/list hover pair. `rowRef` is the element a caller scrolls into view when that happens:
   * the row is the only thing that knows its own node, and the caller the only thing that knows
   * which waypoint the map named.
   */
  readonly mapHovered?: boolean | undefined;
  readonly menuItems?: ReactNode;
  readonly name: string;
  readonly onBodyClick?: (() => void) | undefined;
  readonly onMouseEnter?: (() => void) | undefined;
  readonly onMouseLeave?: (() => void) | undefined;
  readonly onRename?: ((next: string) => void) | undefined;
  /**
   * Fires whenever the inline rename OPENS, by double-click or through the handle.
   *
   * The layout owns the double-click, so a parent that has scheduled something on the single
   * click has no other way to learn the second one landed, and the pending action is exactly
   * what a rename must cancel.
   */
  readonly onStartRename?: (() => void) | undefined;
  readonly ref?: Ref<WaypointRowHandle> | undefined;
  readonly rowRef?: Ref<HTMLDivElement> | undefined;
}

/**
 * The sections of the elements' words this module reads. None holds a formatter, so the read is
 * of the settled bundle and a formatter a host restates at each render renders nothing here.
 */
const ELEMENT_SECTIONS = ["waypoints"] as const;

/**
 * isDisplayName is the rule the rename field marks itself invalid by, as the gate of its commit:
 * a name it refuses holds the field open on what was typed.
 */
const isDisplayName = (name: string): boolean => displayNameSchema.safeParse(name).success;

/**
 * WaypointRowLayout is the row chrome every waypoint variant renders through: identical disk,
 * name over subtitle, and `…` menu geometry, so a saved waypoint, an in-flight create and an
 * import proposal read as one family.
 *
 * Its inline rename is {@link useInlineRename}, which states when Enter writes, what a click away
 * does and why a lock that lands discards the open field. The layout adds the rule the field
 * marks itself invalid by, so Enter on a refused name holds the field open.
 */
export const WaypointRowLayout = ({
  details,
  iconCircle,
  indicator,
  lockHint = null,
  mapHovered,
  menuItems,
  name,
  onBodyClick,
  onMouseEnter,
  onMouseLeave,
  onRename,
  onStartRename,
  ref,
  rowRef,
}: WaypointRowLayoutProps) => {
  const strings = useMountayaScopedStrings(ELEMENT_SECTIONS).waypoints;
  const commitRename = useCallback((next: string) => onRename?.(next), [onRename]);
  const rename = useInlineRename({
    locked: lockHint !== null,
    name,
    onCommit: commitRename,
    validate: isDisplayName,
  });
  const { editing } = rename;

  // The layout owns the double-click, so the opening is reported before the field takes it: a
  // parent holding a single click's action back cancels it there.
  const startRename = useCallback(() => {
    onStartRename?.();
    rename.start();
    // oxlint-disable-next-line react/exhaustive-deps -- the method is the dependency, and the object it is read off is a new one on every render.
  }, [onStartRename, rename.start]);

  useImperativeHandle(ref, () => ({ startRenaming: startRename }), [startRename]);

  // The `…` trigger reveals on hover or keyboard focus and pins visible while its menu is open;
  // the row holds its hover highlight for as long as the menu stays open. Both are local,
  // transient chrome: neither belongs in a shared store, where a pointer crossing a long list
  // would write once per row.
  const [active, setActive] = useState(false);
  const [menuOpened, setMenuOpened] = useState(false);

  const onRowMouseEnter = useCallback(() => {
    setActive(true);
    onMouseEnter?.();
  }, [onMouseEnter]);

  const onRowMouseLeave = useCallback(() => {
    setActive(false);
    onMouseLeave?.();
  }, [onMouseLeave]);

  // Focus moving into the row reveals the `…` trigger; focus leaving the WHOLE row (the related
  // target is outside its subtree) hides it again, so a keyboard user can always tab to the
  // menu and it fades back out on the way past.
  const onRowBlur = useCallback((event: FocusEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget)) {
      setActive(false);
    }
  }, []);

  // The name over its dimmed subtitle, shared by the interactive body and the inert one so both
  // read identically.
  const bodyContent = (
    <>
      <Text size="xs">{name}</Text>
      {details}
    </>
  );

  // Display-only means there is nothing to DO here, which a body action contradicts: a read-only
  // surface still lets a reader click a place to see what it declares, and that row is a button.
  const displayOnly =
    menuItems === undefined && onRename === undefined && onBodyClick === undefined;

  return (
    <Group
      align="center"
      // aria-disabled marks the whole row inert while something holds it: the body stops
      // selecting and renaming and the menu is disabled, but the row stays in the a11y tree
      // (focusable but inert), so a keyboard or AT user still reaches it and reads why.
      aria-disabled={lockHint !== null || undefined}
      // data-menu-open holds the row's hover highlight while the `…` menu is open so the surface
      // does not flicker out from under the dropdown; data-map-hovered takes the same highlight
      // while the pointer is over this waypoint's marker ON THE MAP, so the two surfaces answer
      // each other; data-editing drops the pointer cursor while the rename owns it;
      // data-readonly drops it for good on a row that is not a click target at all.
      data-editing={editing || undefined}
      data-map-hovered={mapHovered || undefined}
      data-menu-open={menuOpened || undefined}
      data-readonly={displayOnly || undefined}
      onBlur={onRowBlur}
      onFocus={() => setActive(true)}
      onMouseEnter={onRowMouseEnter}
      onMouseLeave={onRowMouseLeave}
      ref={rowRef}
    >
      {iconCircle}

      {/* mantine:exempt (see nameColumnStyle): `flex: 1 + minWidth: 0` lets the name column
          shrink so a long name truncates inside the row's `wrap="nowrap"` Group rather than
          pushing the menu out. */}
      <Stack gap="xxs" style={nameColumnStyle}>
        {editing ? (
          <RenameInput
            ariaLabel={strings.renameLabel}
            details={details}
            errorMessage={strings.renameError}
            onBlur={rename.inputProps.onBlur}
            onChange={rename.inputProps.onChange}
            onKeyDown={rename.inputProps.onKeyDown}
            value={rename.value}
          />
        ) : lockHint !== null ? (
          // Held: the body is inert and wrapped in the lock tooltip, so hovering the name (or
          // tabbing to it) explains what is holding the row rather than leaving it dimmed and
          // mute. It stays a focusable button for exactly that reason.
          <LockTooltip label={lockHint}>
            <UnstyledButton aria-disabled>{bodyContent}</UnstyledButton>
          </LockTooltip>
        ) : displayOnly ? (
          bodyContent
        ) : (
          // A single click runs the body action (on a saved waypoint, opening the session that
          // repositions it), and a double-click enters rename, mirroring the segment row.
          <UnstyledButton
            onClick={onBodyClick}
            onDoubleClick={onRename === undefined ? undefined : startRename}
          >
            {bodyContent}
          </UnstyledButton>
        )}
      </Stack>

      {indicator}

      {/* A row with no menu items shows no trigger at all rather than one every item of which
          the bus would deny. A held row keeps the trigger, disabled and carrying its sentence:
          an affordance that vanishes is one the reader has to guess was ever there. */}
      {menuItems === undefined ? null : lockHint !== null ? (
        <DisabledActionsButton ariaLabel={strings.menuLabel} tooltipLabel={lockHint} />
      ) : (
        <Menu onChange={setMenuOpened} position="bottom-end" withinPortal>
          <Menu.Target>
            {/* mantine:exempt (see triggerVisibleStyle / triggerHiddenStyle): fade the
                trigger on hover and focus without removing it from the tab order. */}
            <ActionIcon
              aria-label={strings.menuLabel}
              className="mtya-menu-trigger"
              style={active || menuOpened ? triggerVisibleStyle : triggerHiddenStyle}
              variant="subtle"
            >
              <Glyph name="more" size={iconSizes.sm} />
            </ActionIcon>
          </Menu.Target>
          <Menu.Dropdown>{menuItems}</Menu.Dropdown>
        </Menu>
      )}
    </Group>
  );
};
