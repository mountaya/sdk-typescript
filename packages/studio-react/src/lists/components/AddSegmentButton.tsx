import { Box, Button, Menu, Tooltip } from "@mantine/core";
import { type ReactNode, useCallback } from "react";

import type { SegmentEditMode } from "@mountaya/elements/data";
import type { ToolResult } from "@mountaya/studio";
import { selectActiveDraft, selectActiveEditEngine } from "@mountaya/studio";

import { useAgentDriving } from "../../headless/hooks/useAgentDriving.js";
import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useUiStore, useUiStoreApi } from "../../headless/hooks/useUiStore.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { DescriptiveMenuItem } from "../../primitives/components/DescriptiveMenuItem.js";
import { DisabledReason } from "../../primitives/components/DisabledReason.js";
import { iconSizes } from "../../rules/sizing.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["segments"] as const;

/**
 * AddSegmentButtonProps drive the append affordance at the foot of a segment list.
 *
 * `engineChoice` says the activity can be authored either way, so the control opens a Smart
 * routing / Freehand picker instead of appending straight away; `mode` is the engine a
 * single-engine activity opens in, and the one the picker leads with. The pair is the same
 * seam `SegmentSeam` takes for its insert pill, so the two affordances cannot disagree about
 * what an activity offers.
 *
 * `activitySlug` is what a routed segment routes for. Without it the engine has no profile and
 * draws no line, so it is passed through rather than derived: which activity an itinerary
 * belongs to, and what the router calls it, is the host's catalog to answer.
 *
 * **The two inert states carry SENTENCES, not booleans.** `insertLimitHint` explains a ceiling
 * the host holds the chain to, which the chain has reached (the studio holds an itinerary to no
 * number of segments, so it is the host's alone), and `agentLockHint` explains a run holding the
 * workspace; each both disables the control and is what its tooltip says. A resolved sentence
 * rather than a number or a flag, because the wording of a ceiling is the application's
 * decision and phrasing one needs the translation runtime this package deliberately does not
 * carry. `agentLockHint` is paired with the published run lock rather than replacing it: the
 * LOCK is studio state, the sentence is copy.
 *
 * `onExplainEngines` opens the host's engine guide from the foot of the picker. Absent, the
 * menu carries no guide item: an affordance that opens nothing is worse than one that is not
 * there. `onRefused` receives a dispatch that came back refused, so the host reports it where
 * it belongs on their surface; the component does not raise anything itself.
 */
export interface AddSegmentButtonProps {
  readonly activitySlug?: string | undefined;
  readonly agentLockHint?: string | null | undefined;
  readonly engineChoice?: boolean | undefined;
  readonly insertLimitHint?: string | null | undefined;
  /**
   * The engine a single-engine activity opens in, as the first entry of
   * `availableEnginesForActivity` names it. `null` for an activity the catalog gives no engine:
   * nothing can be drawn for it, and the control renders nothing.
   */
  readonly mode: SegmentEditMode | null;
  readonly onExplainEngines?: (() => void) | undefined;
  readonly onRefused?: ((result: ToolResult) => void) | undefined;
}

/**
 * AddSegmentButton is the foot of the segment editor.
 *
 * With no segment session armed it surfaces the add affordance, which appends a segment by
 * opening a draw for it. Every append opens through `studio.itinerary.segment.insertBegin`,
 * anchored on the last segment of the chain the editor shows, or on `null` over a chain that
 * holds none. That chain is a staged draft's while its surface shows, asked under a `null`
 * itinerary since a draft has no id to name, and the open itinerary's otherwise. The studio
 * derives the next default `Segment #N` label, a colour distinct from the tail's, the tail's end
 * as the pinned start and the draw's id.
 * With no itinerary open and no draft showing the verb answers `not-found`, which reaches
 * `onRefused` as every refusal does. The segment is created when that edit commits.
 *
 * The default name is the seam a renumber pass keys off: a user who renames the segment keeps
 * their label, while untouched defaults slide back into position after a sibling drops.
 *
 * **Once a session is open the affordance hides itself.** The session's Save is a footer the
 * surface mounts once, not a sibling rendered here, so it reads the same across every flow.
 *
 * A waypoint session locks the control too, one edit at a time across families. That is
 * derived rather than passed, because it is studio state the package already publishes, and
 * the handler's own gate stays authoritative: this is the discoverability cue, not the rule.
 */
export const AddSegmentButton = ({
  activitySlug,
  agentLockHint = null,
  engineChoice = false,
  insertLimitHint = null,
  mode,
  onExplainEngines,
  onRefused,
}: AddSegmentButtonProps): ReactNode => {
  const words = useStudioScopedStrings(SECTIONS);
  const { dispatch } = useStudioDispatch();
  const store = useUiStoreApi();
  const agentDriving = useAgentDriving();

  const sessionOpen = useUiStore((state) => state.segmentEditSession !== null);
  // The armed engine's KIND rather than the discriminator object: a selector returning a fresh
  // object per call is one React refuses outright, and the kind is all this control reads.
  const armedKind = useUiStore((state) => selectActiveEditEngine(state)?.kind);
  const waypointLocked = armedKind === "point" || armedKind === "poi-pick";

  const add = useCallback(
    async (engine: SegmentEditMode) => {
      // The chain is read when the press lands and never subscribed to: nothing the control
      // draws depends on it.
      const state = store.getState();
      const draft = selectActiveDraft(state);
      const chain = draft === null ? state.activeItinerary?.segments : draft.segments;

      // An append is an insert after the tail, or on a null anchor over a chain that holds no
      // segment: the studio derives the name, the colour, the pin, the seed and the id from the
      // chain. A draft that shows is asked on itself, under the
      // null itinerary the verb reads as "the draft".
      const result = await dispatch("studio.itinerary.segment.insertBegin", {
        activitySlug,
        afterSegmentId: chain?.at(-1)?.id ?? null,
        itineraryId: draft === null ? (state.activeItinerary?.id ?? null) : null,
        mode: engine,
      });

      if (!result.ok) {
        onRefused?.(result);
      }
    },
    [activitySlug, dispatch, onRefused, store],
  );

  // No engine serves the activity, so there is no draw to open and no control to offer.
  if (mode === null) {
    return null;
  }

  // While a session is armed the entry affordance hides.
  if (sessionOpen) {
    return null;
  }

  // Both-engine activities carry a chevron that opens the picker; it rides the inert states too
  // so the affordance stays recognisable as the same control throughout.
  const rightSection = engineChoice ? <Glyph name="chevron-down" size={iconSizes.sm} /> : undefined;

  // A disabled button leaves the tab order and a tooltip opens on hover alone, so the reason
  // also rides the button's accessible name.
  const trigger = (props: {
    readonly disabled?: boolean | undefined;
    readonly reason?: string | undefined;
  }) => (
    <Button
      className="mtya-dashed-add"
      disabled={props.disabled}
      fullWidth
      leftSection={<Glyph name="action-add" size={iconSizes.sm} />}
      rightSection={rightSection}
      variant="default"
    >
      {words.segments.add}
      {props.reason === undefined ? null : <DisabledReason>{props.reason}</DisabledReason>}
    </Button>
  );

  // A run holding the workspace wins over the ceiling: the user cannot act at all, so the
  // sentence that says why has to be the one about the run rather than about the cap they have
  // not reached yet. With no sentence the control is still inert: a host that supplied neither
  // gets a dead button rather than an empty tooltip.
  if (agentDriving || insertLimitHint !== null) {
    const hint = agentDriving ? agentLockHint : insertLimitHint;
    if (hint === null || hint === undefined) {
      return trigger({ disabled: true });
    }

    // The Box shim restores the hover surface a disabled Button swallows.
    return (
      <Tooltip label={hint}>
        <Box>{trigger({ disabled: true, reason: hint })}</Box>
      </Tooltip>
    );
  }

  // The activity supports both engines: a picker chooses the one the new segment opens in.
  // width="target" spans the descriptive items to the trigger's full width, so their two-line
  // title and sub-description read as one column under the button.
  if (engineChoice) {
    return (
      <Menu
        disabled={waypointLocked}
        position="bottom-start"
        transitionProps={{ transition: "pop" }}
        width="target"
        withinPortal
      >
        <Menu.Target>{trigger({ disabled: waypointLocked })}</Menu.Target>
        <Menu.Dropdown>
          <DescriptiveMenuItem
            icon={<Glyph name="routed" size={iconSizes.sm} />}
            onClick={() => void add("directions")}
            sub={words.segments.addRoutedSub}
            title={words.segments.addRouted}
          />
          <DescriptiveMenuItem
            icon={<Glyph name="freehand" size={iconSizes.sm} />}
            onClick={() => void add("linestring")}
            sub={words.segments.addFreehandSub}
            title={words.segments.addFreehand}
          />
          {/* The menu asks which engine to author with, so an explanation of what the two
              produce belongs in it rather than only behind a form this reader passed long ago. */}
          {onExplainEngines === undefined ? null : (
            <>
              <Menu.Divider />
              <Menu.Item
                fz="xs"
                leftSection={<Glyph name="guide" size={iconSizes.sm} />}
                onClick={onExplainEngines}
              >
                {words.segments.addEngineGuide}
              </Menu.Item>
            </>
          )}
        </Menu.Dropdown>
      </Menu>
    );
  }

  // A single-engine activity: the plain dashed button opens that one engine.
  return (
    <Button
      className="mtya-dashed-add"
      disabled={waypointLocked}
      fullWidth
      leftSection={<Glyph name="action-add" size={iconSizes.sm} />}
      onClick={() => void add(mode)}
      variant="default"
    >
      {words.segments.add}
    </Button>
  );
};
