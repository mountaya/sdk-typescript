import { memo, useCallback, useMemo, useState } from "react";

import type { SegmentEditMode } from "@mountaya/elements/data";
import type { StudioPluginTarget } from "@mountaya/studio/plugins";

import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { SegmentModeControl } from "../../segments/components/SegmentModeControl.js";
import {
  type SegmentRowChainActions,
  type SegmentRowGroupActions,
  SegmentRowMenu,
} from "../../segments/components/SegmentRowMenu.js";
import { SegmentSpeedControl } from "../../segments/components/SegmentSpeedControl.js";
import { DisabledActionsButton } from "./lockChrome.js";
import type { SegmentRowPosture } from "./SegmentRowBody.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["agentLock", "segmentMenu", "segments"] as const;

/**
 * SegmentRowSpeed is what the speed editor needs to seed itself and render its
 * duration hint: the segment's own speed override in km/h (null = follow the
 * activity), the activity's default to fall back on, the segment's distance, and, for
 * a persisted segment, its stored duration, which lets the hint scale that exact
 * figure rather than re-deriving it from distance alone.
 */
export interface SegmentRowSpeed {
  activityDefaultSpeed: number | null;
  distanceMeters: number | null;
  durationSeconds: number | null;
  speed: number | null;
}

/**
 * SegmentRowActionsProps drive the row-end cluster: the row's `posture` (which
 * decides whether the cluster is live at all), whether the `…` trigger is currently
 * revealed, the delete gate, the speed figures, the chain and grouping verbs a
 * persisted row offers (both absent on an import-draft row), the segment's current engine, and
 * the handlers each control dispatches through.
 */
export interface SegmentRowActionsProps {
  // The engine verb is omitted from what the row supplies: it opens a popover this
  // component owns, so it is the one chain action the row cannot wire itself.
  chain?: Omit<SegmentRowChainActions, "onChangeEngine"> | undefined;
  deleteDisabled: boolean;
  group?: SegmentRowGroupActions | undefined;
  mode: SegmentEditMode;
  onDelete: () => void;
  onEditGeometry: () => void;
  onExport?: (() => void) | undefined;
  onMenuOpenChange: (opened: boolean) => void;
  onSetMode: (mode: SegmentEditMode) => void;
  onSetSpeed: (speed: number | null) => void;
  onStartRename: () => void;
  /** What a `segment.menu` plugin contribution acts on. Hold it stable: this row is memoized. */
  pluginTarget?: StudioPluginTarget<"segment.menu"> | undefined;
  posture: SegmentRowPosture;
  speed: SegmentRowSpeed;
  triggerVisible: boolean;
}

/**
 * SegmentRowActions is the cluster at the row's inline end. What it renders is
 * decided entirely by the row's posture, and the non-live postures exist so the UI
 * never offers an action the bus would refuse:
 *
 * - read-only (a surface with no editor capability) renders NOTHING at all, rather
 *   than controls that would be denied;
 * - a peer holding the edit lock gets a disabled `…` trigger tagged with the holder,
 *   so the affordance stays legible and explains itself;
 * - the co-pilot driving, and a row whose segment is still being drawn, get that same
 *   disabled trigger carrying their own resolved reason.
 *
 * The live posture is the full cluster: the `…` menu wrapped by the two popovers it
 * opens (speed and engine), each anchored beneath the trigger. Both popovers are
 * mounted rather than conditionally created so their open/close transitions are
 * theirs to own, and their open state lives here because it is transient row chrome
 * that nothing outside the row needs to see. A popover open when the row leaves the
 * live posture is closed with it, and stays closed when the row is live again.
 *
 * It is memoized on its props, which the row hands down as stable bundles, so a row
 * re-render that moves none of them (the map lighting this row's geometry, a
 * keystroke in the inline rename) stops here rather than reconciling two popovers
 * and a menu.
 */
export const SegmentRowActions = memo(function SegmentRowActions({
  chain,
  deleteDisabled,
  group,
  mode,
  onDelete,
  onEditGeometry,
  onExport,
  onMenuOpenChange,
  onSetMode,
  onSetSpeed,
  onStartRename,
  pluginTarget,
  posture,
  speed,
  triggerVisible,
}: SegmentRowActionsProps) {
  const menuLabel = useStudioScopedStrings(SECTIONS).segmentMenu.menuLabel;

  // Each popover's open state is local row chrome: the menu's matching item opens
  // it, anchored on the row's `…` trigger.
  const [speedOpen, setSpeedOpen] = useState(false);
  const [modeOpen, setModeOpen] = useState(false);

  // A popover is the live cluster's chrome. A posture that takes the cluster away unmounts the
  // popover, so its flag is lowered in the same render: kept, it would open a popover nobody
  // asked for the moment the row is live again.
  const live = posture.kind === "interactive" || posture.kind === "renaming";
  if (!live && (speedOpen || modeOpen)) {
    setSpeedOpen(false);
    setModeOpen(false);
  }

  // The engine verb is the one chain action the row cannot wire itself (it opens the
  // popover this component owns), so it is folded in here. Both this bundle and the
  // speed opener are held stable so that opening either popover re-renders the
  // popovers alone: the menu below is memoized, and a fresh object or arrow would
  // hand it a new prop on every open and close.
  const menuChain = useMemo(
    () => (chain ? { ...chain, onChangeEngine: () => setModeOpen(true) } : undefined),
    [chain],
  );

  const openSpeed = useCallback(() => setSpeedOpen(true), []);

  // Both closers are held stable for the same reason the openers are: they are props
  // of the two popovers, so an inline arrow would hand each a new one on every open
  // and close.
  //
  // Do NOT reach for `memo()` on SegmentSpeedControl / SegmentModeControl /
  // SegmentRowPopover to go with it. None of the three could ever short-circuit: this
  // component is itself memoized (so it re-renders only when its own props move), and
  // when it does, each of those three receives inline JSX (`children`, `dropdown`),
  // which is a fresh element on every render and defeats any shallow prop comparison
  // by construction. Three memos that always miss cost a comparison each and buy
  // nothing.
  const closeSpeed = useCallback(() => setSpeedOpen(false), []);
  const closeMode = useCallback(() => setModeOpen(false), []);

  if (posture.kind === "readonly") {
    return null;
  }

  if (
    posture.kind === "agentDriving" ||
    posture.kind === "peerLocked" ||
    posture.kind === "unsaved"
  ) {
    // The three inert postures are one branch, because they differ only in the sentence:
    // a peer holding the row, the co-pilot driving, a segment still being drawn. Each was
    // resolved by the caller, so the cluster shows one refusal treatment for all three.
    return <DisabledActionsButton ariaLabel={menuLabel} tooltipLabel={posture.reason} />;
  }

  return (
    <SegmentSpeedControl
      activityDefaultSpeed={speed.activityDefaultSpeed}
      distanceMeters={speed.distanceMeters}
      durationSeconds={speed.durationSeconds}
      onChange={onSetSpeed}
      onClose={closeSpeed}
      opened={speedOpen}
      speed={speed.speed}
    >
      <SegmentModeControl mode={mode} onChange={onSetMode} onClose={closeMode} opened={modeOpen}>
        <SegmentRowMenu
          chain={menuChain}
          deleteDisabled={deleteDisabled}
          group={group}
          onDelete={onDelete}
          onEditGeometry={onEditGeometry}
          onExport={onExport}
          onRename={onStartRename}
          onSetSpeed={openSpeed}
          onToggle={onMenuOpenChange}
          pluginTarget={pluginTarget}
          triggerVisible={triggerVisible}
        />
      </SegmentModeControl>
    </SegmentSpeedControl>
  );
});
