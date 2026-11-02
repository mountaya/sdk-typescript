import { ActionIcon, Menu, Tooltip } from "@mantine/core";
import { type CSSProperties, memo } from "react";

import type { StudioPluginTarget } from "@mountaya/studio/plugins";
import {
  mergeDisabledHintKey,
  type SegmentMergeDisabledReason,
  type SegmentSplitDisabledReason,
  type StudioStrings,
  splitDisabledHintKey,
} from "@mountaya/studio/strings";

import { usePluginSlot } from "../../headless/hooks/usePluginSlot.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { PluginMenuItems } from "../../plugins/components/PluginMenuItems.js";
import { DisabledMenuItem } from "../../primitives/components/DisabledMenuItem.js";
import { type MenuAction, menuActionGlyphs } from "../../rules/menuActions.js";
import { iconSizes } from "../../rules/sizing.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["agentLock", "segmentMenu"] as const;

/**
 * verbGlyph draws a verb's glyph at the size every item of the menu takes. The glyph is the one
 * the shared registry holds for the verb, so the segment menu reads with the icons the
 * itinerary's and the waypoint's menus use.
 */
const verbGlyph = (action: MenuAction) => (
  <Glyph name={menuActionGlyphs[action]} size={iconSizes.sm} />
);

/**
 * triggerHiddenStyle / triggerVisibleStyle fade the `…` trigger on the row's
 * hover/focus without removing it from the tab order; Mantine has no opacity prop.
 * Hoisted so a reveal swaps references rather than rebuilding either object.
 */
const triggerHiddenStyle = { opacity: 0 } satisfies CSSProperties;
const triggerVisibleStyle = { opacity: 1 } satisfies CSSProperties;

/**
 * SegmentRowChainActions are the verbs that re-shape the CHAIN rather than one segment's own
 * attributes.
 *
 * They are grouped into one optional bundle because they stand or fall together: a persisted
 * row offers all of them, and an import-draft row offers none, since its chain lives in the
 * draft session with no server operations behind it.
 *
 * Merging is offered in BOTH directions, because a row is opened from the row, not
 * from the gutter: "fold this into the one above" and "fold the one below into this"
 * are the same server verb aimed at a different pair, and asking the user to find the
 * OTHER row to reach one of them is the kind of indirection a context menu exists to
 * remove. Each direction carries its own disabled reason
 * (`mergePreviousDisabledReason` / `mergeNextDisabledReason`), because the two pairs
 * are refused independently: a row can be mergeable upward and locked downward. Both
 * show the verb in a disabled posture with the tooltip that names WHY, mirroring how
 * Delete explains itself off the tail, and both quote the same sentence the gutter's
 * disabled pill carries so the two surfaces never explain one rule twice.
 *
 * `splitDisabledReason` does the same for split, which starts a map gesture of its own, so it
 * waits for whatever edit already owns the map. It is a reason rather than a boolean for the
 * same argument the merge pair makes: a dimmed item that names no reason is a rule the user
 * cannot read.
 */
export interface SegmentRowChainActions {
  mergeNextDisabledReason: SegmentMergeDisabledReason | null;
  mergePreviousDisabledReason: SegmentMergeDisabledReason | null;
  onChangeEngine: () => void;
  /**
   * Opens a segment in the gap after this row. The two gaps show only where both
   * `onInsertAfter` and `onInsertBefore` are given.
   */
  onInsertAfter?: (() => void) | undefined;
  /**
   * Opens a segment in the gap before this row. The two gaps show only where both
   * `onInsertAfter` and `onInsertBefore` are given.
   */
  onInsertBefore?: (() => void) | undefined;
  onMergeNext: () => void;
  onMergePrevious: () => void;
  onSplit: () => void;
  splitDisabledReason: SegmentSplitDisabledReason | null;
}

/**
 * SegmentRowGroupActions are the verbs that decide which LEG a segment reads as on the
 * elevation profile, as opposed to what the segment itself is.
 *
 * They ride their own bundle because a row offers exactly one of two shapes: an ungrouped row
 * can start a group, a grouped one can edit or leave its own.
 *
 * `grouped` picks between those two shapes. `groupDisabled` shows "Group segments…"
 * in a disabled posture with the reason (the chain is too short, or every neighbour
 * already belongs to a group, so there is no run to make). `removeDisabled` does the
 * same for "Remove from group" on a middle member: a group is a run, so only its two
 * ends can leave it without splitting it in half. Both use the shown-but-disabled +
 * tooltip idiom Delete already establishes off the tail.
 *
 * `removeDissolves` says leaving would drop the group below the two members that
 * make it a run, so the same click also destroys the group's name, colour, and
 * speed. The item relabels to "Ungroup" and explains itself: a verb that reads as
 * "take me out of this" must not silently delete something the user still sees.
 */
export interface SegmentRowGroupActions {
  groupDisabled: boolean;
  grouped: boolean;
  onEditGroup: () => void;
  onGroup: () => void;
  onRemoveFromGroup: () => void;
  removeDisabled: boolean;
  removeDissolves: boolean;
}

/** The words the menu's bands read: the section this module's own strings come from. */
type SegmentMenuWords = StudioStrings["segmentMenu"];

/** SegmentChainBandProps carry the chain verbs of one row and what holds a split shut. */
interface SegmentChainBandProps {
  readonly chain: SegmentRowChainActions;
  /** Why a split is refused, or null. */
  readonly splitReason: string | null;
  readonly strings: SegmentMenuWords;
}

/**
 * SegmentChainBand is the band of the verbs that reshape the chain around one row: the gap on
 * each side of it, flat, then one level down the verbs that move where the segment starts and
 * stops, a split or a fold into either side.
 */
const SegmentChainBand = ({ chain, splitReason, strings }: SegmentChainBandProps) => {
  const offersGaps = chain.onInsertAfter !== undefined && chain.onInsertBefore !== undefined;

  return (
    <>
      {/* The two gaps around the row. Every row offers both directions: inserting before row N
          is inserting after row N-1, and the head row's "before" is the head of the chain. So
          the gaps on either side of a row are reachable from the row itself, not only from the
          gutters. Each carries the side it opens, since a bare plus twice over would say
          nothing. A row that is handed only one of the two offers neither. */}
      <Menu.Divider />
      {offersGaps ? (
        <>
          <Menu.Item fz="xs" leftSection={verbGlyph("insertBefore")} onClick={chain.onInsertBefore}>
            {strings.menuInsertBefore}
          </Menu.Item>
          <Menu.Item fz="xs" leftSection={verbGlyph("insertAfter")} onClick={chain.onInsertAfter}>
            {strings.menuInsertAfter}
          </Menu.Item>
        </>
      ) : null}

      {/* Where this segment starts and stops relative to its neighbours: cut it in two, or fold
          it into either side. Three variations on one idea, so they fold one level down in place
          of three rows to scan. safeAreaPolygon keeps the submenu open while the pointer cuts
          diagonally across other items to reach it. */}
      <Menu.Sub safeAreaPolygon>
        <Menu.Sub.Target>
          <Menu.Sub.Item fz="xs" leftSection={verbGlyph("splitMerge")}>
            {strings.menuSplitMerge}
          </Menu.Sub.Item>
        </Menu.Sub.Target>
        <Menu.Sub.Dropdown>
          {splitReason === null ? (
            <Menu.Item fz="xs" leftSection={verbGlyph("split")} onClick={chain.onSplit}>
              {strings.menuSplit}
            </Menu.Item>
          ) : (
            // Split refuses while an authoring edit already owns the map (splitting arms a
            // cross cursor, a follow tooltip, and the next click of its own). Shown and not
            // hidden, naming why, so the verb is where the user expects it and explains its
            // own absence.
            <DisabledMenuItem
              icon={verbGlyph("split")}
              label={strings.menuSplit}
              reason={splitReason}
            />
          )}
          {chain.mergePreviousDisabledReason !== null ? (
            // The reason is the same one the gutter's disabled pill names, so the two surfaces
            // never explain one rule two ways.
            <DisabledMenuItem
              icon={verbGlyph("mergePrevious")}
              label={strings.menuMergePrevious}
              reason={strings[mergeDisabledHintKey[chain.mergePreviousDisabledReason]]}
            />
          ) : (
            <Menu.Item
              fz="xs"
              leftSection={verbGlyph("mergePrevious")}
              onClick={chain.onMergePrevious}
            >
              {strings.menuMergePrevious}
            </Menu.Item>
          )}
          {chain.mergeNextDisabledReason !== null ? (
            <DisabledMenuItem
              icon={verbGlyph("mergeNext")}
              label={strings.menuMergeNext}
              reason={strings[mergeDisabledHintKey[chain.mergeNextDisabledReason]]}
            />
          ) : (
            <Menu.Item fz="xs" leftSection={verbGlyph("mergeNext")} onClick={chain.onMergeNext}>
              {strings.menuMergeNext}
            </Menu.Item>
          )}
        </Menu.Sub.Dropdown>
      </Menu.Sub>
    </>
  );
};

/** SegmentGroupBandProps carry the group verbs of one row. */
interface SegmentGroupBandProps {
  readonly group: SegmentRowGroupActions;
  readonly strings: SegmentMenuWords;
}

/**
 * SegmentGroupBand is the band that decides which leg the segment reads as on the elevation
 * profile. It is a band of its own because it changes no geometry at all: a group only
 * overrides the name, the colour and the speed shown for a run of neighbours, and every member
 * stays individually editable.
 *
 * A grouped row owns two verbs and takes a submenu of its own. An ungrouped row owns exactly
 * one, which stays flat: a submenu holding a single item would be a hover to reach a click.
 */
const SegmentGroupBand = ({ group, strings }: SegmentGroupBandProps) => (
  <>
    <Menu.Divider />
    {group.grouped ? (
      <Menu.Sub safeAreaPolygon>
        <Menu.Sub.Target>
          <Menu.Sub.Item fz="xs" leftSection={verbGlyph("group")}>
            {strings.menuGroupSection}
          </Menu.Sub.Item>
        </Menu.Sub.Target>
        <Menu.Sub.Dropdown>
          <Menu.Item fz="xs" leftSection={verbGlyph("group")} onClick={group.onEditGroup}>
            {strings.menuEditGroup}
          </Menu.Item>
          {group.removeDisabled ? (
            <DisabledMenuItem
              icon={verbGlyph("group")}
              label={strings.menuRemoveFromGroup}
              reason={strings.removeDisabledHint}
            />
          ) : group.removeDissolves ? (
            // Leaving takes the group with it, so the item names that outcome in place of the
            // one the user asked for.
            <Tooltip label={strings.ungroupHint} withinPortal>
              <Menu.Item fz="xs" leftSection={verbGlyph("group")} onClick={group.onRemoveFromGroup}>
                {strings.ungroup}
              </Menu.Item>
            </Tooltip>
          ) : (
            <Menu.Item fz="xs" leftSection={verbGlyph("group")} onClick={group.onRemoveFromGroup}>
              {strings.menuRemoveFromGroup}
            </Menu.Item>
          )}
        </Menu.Sub.Dropdown>
      </Menu.Sub>
    ) : group.groupDisabled ? (
      <DisabledMenuItem
        icon={verbGlyph("group")}
        label={strings.menuGroup}
        reason={strings.groupDisabledHint}
      />
    ) : (
      <Menu.Item fz="xs" leftSection={verbGlyph("group")} onClick={group.onGroup}>
        {strings.menuGroup}
      </Menu.Item>
    )}
  </>
);

/**
 * SegmentRowMenuProps drive the shared segment `…` menu. The core items are always
 * present so the menu reads identically in the persisted and the import-draft
 * variant: Rename / Edit / Set speed / Delete. `deleteDisabled` shows Delete but
 * disables it AND carries a tooltip explaining why (only the tail is removable), the
 * disabled-item + tooltip pattern the itinerary action menu established.
 *
 * `triggerVisible` fades the `…` trigger in: the row turns it on while it is
 * hovered/focused, and an open menu always shows the trigger regardless, so the
 * control reveals on row hover and stays put under the open dropdown, matching the
 * itinerary list row. `onToggle` mirrors the menu's open state outward so the
 * row can hold its own hover highlight (its `data-menu-open`) while the dropdown is
 * open.
 *
 * `chain` and `onExport` are optional and present only for the persisted variant: a
 * persisted segment sits in a server-side chain that can be re-shaped and has
 * geometry to download, while an import-draft segment has neither.
 *
 */
interface SegmentRowMenuProps {
  chain?: SegmentRowChainActions | undefined;
  deleteDisabled: boolean;
  group?: SegmentRowGroupActions | undefined;
  onDelete: () => void;
  onEditGeometry: () => void;
  onExport?: (() => void) | undefined;
  onToggle: (opened: boolean) => void;
  onRename: () => void;
  onSetSpeed: () => void;
  /**
   * What a `segment.menu` plugin contribution acts on, and the one thing that cannot come from
   * context: which segment this menu is for.
   *
   * A prop rather than a read, which is the exception among the plugin sites and is right here
   * for three reasons at once: this component is `memo`'d, it is purely presentational, and it
   * is shared by the persisted row and the import-draft row, which answer the target differently
   * (a draft has no itinerary id). Omitted, no plugin item is rendered.
   *
   * Hold it stable. `useSegmentRow` returns a memoized one; an object literal at a list's `.map`
   * call site would defeat this component's memo on every render of the list.
   */
  pluginTarget?: StudioPluginTarget<"segment.menu"> | undefined;
  triggerVisible: boolean;
}

/**
 * SegmentRowMenu is the shared `…` action menu both the persisted segment editor row
 * and the import draft segment row render, so segment actions read with one set of
 * labels, icons, and chrome (the same Mantine Menu pattern the itinerary row uses: a
 * horizontal three-dot trigger, a bottom-end dropdown portalled out of the row,
 * the registry's verb glyphs as left sections, and a red destructive item set off below a
 * divider as the last item). It is purely presentational: every item calls a handler the
 * consumer wires, so the menu holds no knowledge of whether an action persists or
 * edits a draft.
 *
 * The items are organized by WHAT THEY ACT ON, in bands set off by dividers. The
 * segment's own attributes come first and stay flat: rename, geometry, speed, engine
 * are what a row is opened for. Then the two gaps around the row, also flat: adding a
 * segment beside this one is a first-class verb, and burying it costs a hover to reach
 * a click. Then, one level down, the verbs that move where this segment STARTS and
 * STOPS relative to its neighbours: split it in two, or fold it into either side.
 * Then the group it reads as on the elevation profile, the download, and the
 * destructive delete alone at the end.
 *
 * Nesting split and merge rather than dropping them is the point. Each has a one-click
 * equivalent in the gutter above the row, but the gutter is aria-hidden and out of the
 * tab order by design, which makes this menu the ONLY keyboard path to them. A Menu.Sub
 * is fully keyboard-navigable, so folding them costs a keystroke where removing them
 * would cost a whole audience.
 *
 * A row that does not own a section omits it, and the dividers collapse with it: an
 * import-draft row has no chain and no group, so its menu is the flat core verbs plus
 * delete.
 *
 * It is memoized on its props, so opening either of the two popovers it sits inside
 * (speed or engine) re-renders the popover alone rather than rebuilding a dropdown of
 * items and submenus that has not changed.
 */
export const SegmentRowMenu = memo(function SegmentRowMenu({
  chain,
  deleteDisabled,
  group,
  onDelete,
  onEditGeometry,
  onExport,
  onToggle,
  onRename,
  onSetSpeed,
  pluginTarget,
  triggerVisible,
}: SegmentRowMenuProps) {
  const words = useStudioScopedStrings(SECTIONS);
  const strings = words.segmentMenu;
  // Null rather than a sentinel target: the hook has to run unconditionally, and a null one
  // answers with the shared empty list before it resolves a gate or binds a closure, where a
  // stand-in object would have run both against a target nobody was going to act on.
  const pluginItems = usePluginSlot("segment.menu", pluginTarget ?? null);

  // Null is a live split.
  const splitReason = chain?.splitDisabledReason
    ? strings[splitDisabledHintKey[chain.splitDisabledReason]]
    : null;

  return (
    <Menu onChange={onToggle} position="bottom-end" withinPortal>
      <Menu.Target>
        {/* mantine:exempt, see triggerHiddenStyle / triggerVisibleStyle: fade the
            menu trigger on hover/focus without removing it from the tab order. */}
        <ActionIcon
          aria-label={strings.menuLabel}
          className="mtya-menu-trigger"
          style={triggerVisible ? triggerVisibleStyle : triggerHiddenStyle}
          variant="subtle"
        >
          <Glyph name="more" size={iconSizes.sm} />
        </ActionIcon>
      </Menu.Target>
      <Menu.Dropdown>
        {/* The segment's own attributes: what it is called, what shape it has, how
            fast it is travelled, and which engine defines its line. */}
        <Menu.Item fz="xs" leftSection={verbGlyph("rename")} onClick={onRename}>
          {strings.menuRename}
        </Menu.Item>
        <Menu.Item fz="xs" leftSection={verbGlyph("edit")} onClick={onEditGeometry}>
          {strings.menuEdit}
        </Menu.Item>
        <Menu.Item fz="xs" leftSection={verbGlyph("setSpeed")} onClick={onSetSpeed}>
          {strings.menuSetSpeed}
        </Menu.Item>
        {chain ? (
          <Menu.Item fz="xs" leftSection={verbGlyph("engine")} onClick={chain.onChangeEngine}>
            {strings.menuChangeEngine}
          </Menu.Item>
        ) : null}

        {chain ? (
          <SegmentChainBand chain={chain} splitReason={splitReason} strings={strings} />
        ) : null}

        {group ? <SegmentGroupBand group={group} strings={strings} /> : null}

        {/* Taking the segment out of the studio: its own file. */}
        {onExport ? (
          <>
            <Menu.Divider />
            <Menu.Item fz="xs" leftSection={verbGlyph("export")} onClick={onExport}>
              {strings.menuExport}
            </Menu.Item>
          </>
        ) : null}

        {/* A host's own verbs, above the rule that leaves Delete alone at the end. They sit
            below every band the package ships, because a plugin adds to a row rather than
            re-ordering what the row already does. */}
        <PluginMenuItems items={pluginItems} />

        {/* The destructive verb, alone below its own divider as the final item. */}
        <Menu.Divider />
        {deleteDisabled ? (
          <DisabledMenuItem
            color="red"
            icon={verbGlyph("delete")}
            label={strings.menuDelete}
            reason={strings.deleteDisabledHint}
          />
        ) : (
          <Menu.Item color="red" fz="xs" leftSection={verbGlyph("delete")} onClick={onDelete}>
            {strings.menuDelete}
          </Menu.Item>
        )}
      </Menu.Dropdown>
    </Menu>
  );
});
