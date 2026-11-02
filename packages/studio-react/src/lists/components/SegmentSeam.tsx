import { ActionIcon, Badge, Box, Menu, Tooltip, UnstyledButton } from "@mantine/core";
import { memo, type ReactNode, useState } from "react";

import type { SegmentEditMode } from "@mountaya/elements/data";
import type { SegmentChainMerge } from "@mountaya/studio";
import { mergeDisabledHintKey } from "@mountaya/studio/strings";

import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { DescriptiveMenuItem } from "../../primitives/components/DescriptiveMenuItem.js";
import { DisabledReason } from "../../primitives/components/DisabledReason.js";
import { iconSizes } from "../../rules/sizing.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["segmentMenu", "segmentSeam"] as const;

// The gutter draws the same glyph ROLES the row menu gives these two verbs, so the
// accelerator and the menu item read as one action, and the chip's edit glyph is the role
// every other "open the editor for this" affordance carries.

/**
 * SegmentSeamProps drive one gutter. `afterSegmentId` is the segment a new one is
 * inserted after, null at the head of the chain where there is nothing before it.
 *
 * `groupChipDisabledHint` is the sentence explaining why the run's chip cannot be pressed
 * (the co-pilot holding the row, a collaborator's lock), or null when it can. A nullable
 * sentence rather than a boolean plus a lookup: the component knows the chip is inert, and
 * only the application knows why.
 *
 * `insertEngineChoice` says the activity can be authored either way, so the
 * pill opens the Smart routing / Freehand picker instead of inserting straight away;
 * `insertMode` is the engine a single-engine activity inserts in directly, and `null` for an
 * activity no engine serves, whose gutters carry no insert pill. `merge` is
 * the merge this gutter offers (the segment folded into its successor, plus the
 * reason the verb is inert when it is), and null ONLY at the head of the chain, where
 * there is no row above to fold down. Everywhere else the pill is shown, live or
 * disabled-with-a-reason, so the affordance is where the user reaches for it and
 * explains itself rather than silently not being there.
 *
 * Both handlers take the id they act on, so the list hands down ONE stable callback
 * per verb rather than a fresh closure per gutter, which is what lets this
 * component's memo actually short-circuit.
 */
export interface SegmentSeamProps {
  afterSegmentId: string | null;
  controlsEnabled: boolean;
  group: SegmentSeamGroup | null;
  groupChipDisabledHint: string | null;
  insertEngineChoice: boolean;
  insertMode: SegmentEditMode | null;
  merge: SegmentChainMerge | null;
  onEditGroup: (groupId: string) => void;
  onInsert: (afterSegmentId: string | null, mode: SegmentEditMode) => void;
  onMerge: (segmentId: string) => void;
  onMergePreview: (segmentIds: readonly string[] | null) => void;
}

/**
 * SegmentSeamGroup is the group a seam introduces: the chip's stable id (every member
 * row points `aria-describedby` at it), and the group's id, name, and colour. A seam
 * that starts no group carries null and stays a zero-height divider.
 *
 * Whether the chip is inert is NOT part of this shape. It depends on the agent holding
 * the run, which is a whole-list fact that changes on its own schedule: folding it in
 * here would make every group's model a new object the moment the co-pilot starts or
 * stops, and every memoized row and seam downstream would rebuild with it. It arrives
 * as its own prop instead, so only the seams actually rendering a chip re-render.
 */
export interface SegmentSeamGroup {
  chipId: string;
  color: string;
  id: string;
  name: string;
}

/**
 * SegmentSeam is the hover gutter between two segment rows: a zero-height sibling of
 * the rows carrying the pill that inserts a segment into this gap and the pill that
 * merges the two rows it sits between. It is a sibling rather than something drawn
 * inside a row because every row carries paint containment, which would clip an
 * affordance offset above it; the styling lives in the list section's module, where
 * the seam inherits the divider it replaces so the list's height is unchanged.
 *
 * The reveal is pure CSS (hovering either neighbouring row, or the pill itself,
 * fades it in), so a pointer travelling down a long chain triggers no React state
 * and no re-render. The one piece of local state is whether the insert pill's engine
 * menu is open, which pins the reveal through `data-menu-open` so the pill does not
 * fade out from under its own dropdown. That is also why this component is memoized
 * and subscribes to nothing: everything else it needs is resolved once by the list
 * and handed down, so a peer's lock landing on one segment re-renders one seam's
 * props rather than re-subscribing every gutter.
 *
 * It is a POINTER accelerator, not a second navigation path: the controls are
 * `aria-hidden` and out of the tab order, because every verb they offer is already
 * reachable from the row's own kebab and each row already contributes three tab
 * stops. Doubling the tab depth of a long itinerary to duplicate verbs that are one
 * keystroke away in the menu is a worse keyboard experience, not a better one.
 */
export const SegmentSeam = memo(function SegmentSeam({
  afterSegmentId,
  controlsEnabled,
  group,
  groupChipDisabledHint,
  insertEngineChoice,
  insertMode,
  merge,
  onEditGroup,
  onInsert,
  onMerge,
  onMergePreview,
}: SegmentSeamProps) {
  // Both surfaces quote ONE sentence per refusal: the gutter's disabled pill and the row
  // menu's disabled item explain the same condition, so they read the same contract.
  const { segmentMenu, segmentSeam: strings } = useStudioScopedStrings(SECTIONS);

  // The engine picker's open state is the seam's only local state, and it exists to
  // hold the CSS reveal: the dropdown is portalled, so the pointer moving into it
  // leaves the seam and the pill would fade out from under the menu it opened.
  const [engineMenuOpened, setEngineMenuOpened] = useState(false);

  // This is the pill with no click of its own: the engine-menu branch lets the dropdown
  // supply the click. It must not declare an `onClick` even as undefined: Mantine's Tooltip
  // spreads the child's own props OVER the handlers it forwards, so a declared-but-undefined
  // handler would swallow the click the Menu hangs on the target.
  const bareInsertPill: ReactNode = (
    <ActionIcon radius="xl" size="sm" tabIndex={-1} variant="default">
      <Glyph name="action-insert" size={iconSizes.xs} />
    </ActionIcon>
  );

  // A merge the two neighbours cannot make is shown disabled with the reason rather
  // than dropped: the gutter is where the user reaches for the verb, so its absence
  // would read as a missing feature instead of a rule. A disabled control swallows
  // pointer events, so the reason hangs on a Box that receives the hover.
  const mergePill =
    merge === null ? null : (
      <ActionIcon
        disabled={merge.disabledReason !== null}
        onClick={() => onMerge(merge.segmentId)}
        radius="xl"
        size="sm"
        tabIndex={-1}
        variant="default"
      >
        <Glyph name="action-merge" size={iconSizes.xs} />
      </ActionIcon>
    );

  // The merge verb names its operands while it is reached for: the two rows highlight
  // from the section's CSS off `data-merge`, and the two lines light up on the map
  // through onMergePreview. Both hang on an OUTER Box rather than on the pill, for two
  // reasons that each rule out the pill itself: a Tooltip spreads its child's own
  // props over the handlers it forwards, so a hover handler on the pill would swallow
  // the tooltip's; and a disabled pill swallows pointer events outright, so the inert
  // branch has no hover surface of its own. React's enter/leave fire for an ancestor
  // when the pointer moves into a descendant, so the Box sees the pill's hover either
  // way. It stays inert when the neighbours cannot be fused at all: knowing WHICH two
  // rows a rule is refusing is most of the explanation.
  const mergeControl =
    merge === null ? null : (
      <Box
        data-merge
        onMouseEnter={() => onMergePreview([merge.segmentId, merge.intoSegmentId])}
        onMouseLeave={() => onMergePreview(null)}
      >
        {merge.disabledReason === null ? (
          <Tooltip label={strings.merge} withinPortal>
            {mergePill}
          </Tooltip>
        ) : (
          <Tooltip label={segmentMenu[mergeDisabledHintKey[merge.disabledReason]]} withinPortal>
            <Box>{mergePill}</Box>
          </Tooltip>
        )}
      </Box>
    );

  // No engine serves the activity, so there is no draw for an insert to open: the gutter keeps
  // its merge and offers no insert, as the foot of the list offers no add control.
  const insertControl =
    insertMode === null ? null : insertEngineChoice ? (
      // An activity that can be routed AND drawn asks which engine the inserted
      // segment opens in, exactly as the add control at the foot of the list does:
      // inserting is the same act aimed at a different gap, so it must not silently
      // pick one. The tooltip stands down while the menu is open so the two do not
      // stack on the same pill.
      <Menu
        onChange={setEngineMenuOpened}
        position="bottom-end"
        transitionProps={{ transition: "pop" }}
        withinPortal
      >
        <Menu.Target>
          <Tooltip disabled={engineMenuOpened} label={strings.insert} withinPortal>
            {bareInsertPill}
          </Tooltip>
        </Menu.Target>
        <Menu.Dropdown>
          <DescriptiveMenuItem
            icon={<Glyph name="routed" size={iconSizes.sm} />}
            onClick={() => onInsert(afterSegmentId, "directions")}
            sub={strings.insertRoutedHint}
            title={strings.insertRouted}
          />
          <DescriptiveMenuItem
            icon={<Glyph name="freehand" size={iconSizes.sm} />}
            onClick={() => onInsert(afterSegmentId, "linestring")}
            sub={strings.insertFreehandHint}
            title={strings.insertFreehand}
          />
        </Menu.Dropdown>
      </Menu>
    ) : (
      <Tooltip label={strings.insert} withinPortal>
        <ActionIcon
          onClick={() => onInsert(afterSegmentId, insertMode)}
          radius="xl"
          size="sm"
          tabIndex={-1}
          variant="default"
        >
          <Glyph name="action-insert" size={iconSizes.xs} />
        </ActionIcon>
      </Tooltip>
    );

  return (
    // `data-seam` names the gutter itself. The class is a hashed CSS-module name, so
    // it is the only stable hook a browser test has for "the gap between these two
    // rows", the same reason the merge control below carries `data-merge`.
    <div
      className={"mtya-segment-seam"}
      data-group-start={group ? true : undefined}
      data-menu-open={engineMenuOpened || undefined}
      data-seam
    >
      {/* The group's chip reuses this seam rather than adding an element of its own:
          a seam already sits above every row, so a run's header costs no extra DOM and
          adds no height where no group starts. Unlike the pill it is visible at rest
          and stays in the tab order: it is the one control the whole run shares. The
          Pencil fades in on hover and on keyboard focus, so the chip reads as the way
          into the group's own editor rather than as a static label. */}
      {group ? (
        <Tooltip label={groupChipDisabledHint ?? strings.editGroup} withinPortal>
          {/* aria-disabled + a guarded click, NOT `disabled`. A disabled button drops
              out of the tab order and swallows pointer events, which would take away
              both of the things this chip is for while the co-pilot drives: its place
              in the tab order (it is the one control the whole run shares) and its
              ability to say why it is inert. The label swaps to the reason so the one
              tooltip the chip has always had answers whichever question applies. */}
          <UnstyledButton
            aria-disabled={groupChipDisabledHint !== null || undefined}
            className={"mtya-group-chip"}
            id={group.chipId}
            onClick={() => {
              if (groupChipDisabledHint !== null) {
                return;
              }

              onEditGroup(group.id);
            }}
          >
            <Badge color={group.color} size="sm" variant="light">
              {group.name}
            </Badge>
            <Glyph className="mtya-group-chip-glyph" name="action-edit" size={iconSizes.xs} />
            {/* The tooltip opens on hover alone, so the reason also rides the chip's name. */}
            {groupChipDisabledHint === null ? null : (
              <DisabledReason>{groupChipDisabledHint}</DisabledReason>
            )}
          </UnstyledButton>
        </Tooltip>
      ) : null}

      {/* The accelerator pill is aria-hidden and out of the tab order: every verb it
          offers is already in the row's own kebab, and each row already contributes
          three tab stops. It stands down entirely while a run drives or a geometry
          session owns the map, the same posture the add control takes. */}
      {controlsEnabled ? (
        // Merge leads, insert follows. The two verbs act on different things (merge
        // on the two rows already either side of this gutter, insert on the empty gap
        // between them), and the one that names existing rows reads first, closest to
        // the chain it rewrites, leaving the additive verb at the outer edge where
        // every other "add" affordance in the panel sits.
        <div aria-hidden className={"mtya-segment-seam-controls"}>
          {mergeControl}
          {insertControl}
        </div>
      ) : null}
    </div>
  );
});
