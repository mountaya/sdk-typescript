import { ActionIcon, Badge, Box, Group, Text, Tooltip, VisuallyHidden } from "@mantine/core";
import { useMemo } from "react";

import { type ItinerarySegment, SEGMENT_GROUP_MIN_MEMBERS } from "@mountaya/elements/data";
import {
  contiguousRunBounds,
  type ItinerarySegmentGroup,
  toggleableSegmentIds,
} from "@mountaya/studio";

import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { iconSizes } from "../../rules/sizing.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["segmentGroup"] as const;

/**
 * SegmentGroupRangePickerProps drive the run control: the whole chain to show,
 * the run currently chosen, the colour its rail is painted in, the groups already
 * defined on the itinerary, and the group being edited (null while creating) so its
 * own members are not mistaken for someone else's.
 */
interface SegmentGroupRangePickerProps {
  chain: ItinerarySegment[];
  color: string;
  groupId: string | null;
  groups: ItinerarySegmentGroup[];
  onChange: (segmentIds: string[]) => void;
  value: string[];
}

/**
 * SegmentGroupRangePicker chooses which contiguous run of the chain a group covers.
 *
 * The design's whole point is what it CANNOT express. The only mutations it offers
 * are "extend by one at an end" and "shrink by one at an end", so every state it can
 * reach is an unbroken run by construction: contiguity is structural here, not
 * validated. There is consequently no error state and no copy for one: a selection
 * that would leave a hole is not refused, it is unreachable.
 *
 * The four affordances sit at the run's two ends: above the first member, one chevron
 * adds the row above and one drops the first row; below the last member, one adds the
 * row below and one drops the last. Each is enabled straight from the shared
 * {@link toggleableSegmentIds} rule (the same predicate the duplication form's
 * checkboxes and the server's own contiguity check are held to) plus the two-member
 * floor, so this control cannot drift from the rule it is expressing.
 *
 * A row already held by another group is a hard stop: dimmed, badged with its owner's
 * name, and never reachable by an extend, because a segment belongs to at most one
 * group.
 */
export const SegmentGroupRangePicker = ({
  chain,
  color,
  groupId,
  groups,
  onChange,
  value,
}: SegmentGroupRangePickerProps) => {
  const words = useStudioScopedStrings(SECTIONS);

  // Which rows belong to some OTHER group, and what it is called. The group being
  // edited is excluded: its own members are the run, not a foreign claim on it.
  const foreignGroupNames = useMemo(() => {
    const names = new Map(groups.map((group) => [group.id, group.name]));
    const claimed = new Map<string, string>();
    for (const segment of chain) {
      if (segment.group_id === null || segment.group_id === groupId) {
        continue;
      }

      const name = names.get(segment.group_id);
      if (name !== undefined) {
        claimed.set(segment.id, name);
      }
    }

    return claimed;
  }, [chain, groupId, groups]);

  const selected = useMemo(() => new Set(value), [value]);

  // The single rule behind every chevron, resolved once per render rather than per
  // affordance: an id is toggleable exactly when flipping it leaves a non-empty
  // unbroken run.
  const toggleable = useMemo(() => toggleableSegmentIds(chain, value), [chain, value]);

  const bounds = contiguousRunBounds(chain, value);
  const first = bounds?.first ?? -1;
  const last = bounds?.last ?? -1;

  const above = first > 0 ? chain[first - 1] : undefined;
  const below = last >= 0 ? chain[last + 1] : undefined;
  const head = first >= 0 ? chain[first] : undefined;
  const tail = last >= 0 ? chain[last] : undefined;

  // Extending is allowed only onto a free neighbour: a row another group holds can
  // never join this one, so it stops the run there.
  const canExtendUp =
    above !== undefined && !foreignGroupNames.has(above.id) && toggleable.has(above.id);
  const canExtendDown =
    below !== undefined && !foreignGroupNames.has(below.id) && toggleable.has(below.id);

  // Shrinking additionally honours the two-member floor: dropping the second-to-last
  // member would leave a group of one, which carries no meaning.
  const canShrink = value.length > SEGMENT_GROUP_MIN_MEMBERS;
  const canShrinkUp = canShrink && head !== undefined && toggleable.has(head.id);
  const canShrinkDown = canShrink && tail !== undefined && toggleable.has(tail.id);

  /** runBetween rebuilds the run from a pair of inclusive chain indices. */
  const runBetween = (from: number, to: number): string[] =>
    chain.slice(from, to + 1).map((segment) => segment.id);

  return (
    <>
      {/* The four affordances belong to ONE control (the run) rather than to the rows
          they happen to sit on, so the box is a real grouping element carrying the run's
          own name. Without it a screen reader meets four unrelated chevrons scattered
          through a list of segment names. It is a fieldset rather than a `role="group"`
          div because that is the native element for the semantics, and the module resets
          the chrome the browser gives one. The name rides `aria-label` rather than a
          `<legend>`: the visible heading already sits above the box, and a legend would
          draw it a second time inside the frame. */}
      <fieldset aria-label={words.segmentGroup.rangeLabel} className={"mtya-group-range-box"}>
        {chain.map((segment, index) => {
          const isSelected = selected.has(segment.id);
          const foreignName = foreignGroupNames.get(segment.id);
          const isRunFirst = index === first;
          const isRunLast = index === last;

          return (
            // mantine:exempt: the run's rail is painted from the group's user-chosen
            // hex, which only a CSS custom property can carry into the module that owns
            // the rail's geometry.
            <Box
              className={"mtya-group-range-row"}
              data-foreign={foreignName === undefined ? undefined : true}
              data-run-first={isRunFirst || undefined}
              data-run-last={isRunLast || undefined}
              data-selected={isSelected || undefined}
              key={segment.id}
              style={{ "--group-color": color }}
            >
              <Group gap="xs" justify="space-between" wrap="nowrap">
                <Text fz="sm" truncate>
                  {segment.name}
                </Text>

                {foreignName !== undefined ? (
                  <Badge color="gray" size="sm" variant="light">
                    {words.segmentGroup.alreadyGrouped(foreignName)}
                  </Badge>
                ) : null}

                {isRunFirst ? (
                  <Group gap="xxs" wrap="nowrap">
                    <Tooltip label={words.segmentGroup.extendUp} withinPortal>
                      <ActionIcon
                        aria-label={words.segmentGroup.extendUp}
                        disabled={!canExtendUp}
                        onClick={() => onChange(runBetween(first - 1, last))}
                        size="sm"
                        variant="default"
                      >
                        <Glyph name="chevron-up" size={iconSizes.xs} />
                      </ActionIcon>
                    </Tooltip>
                    <Tooltip label={words.segmentGroup.shrinkUp} withinPortal>
                      <ActionIcon
                        aria-label={words.segmentGroup.shrinkUp}
                        disabled={!canShrinkUp}
                        onClick={() => onChange(runBetween(first + 1, last))}
                        size="sm"
                        variant="default"
                      >
                        <Glyph name="chevron-down" size={iconSizes.xs} />
                      </ActionIcon>
                    </Tooltip>
                  </Group>
                ) : null}

                {isRunLast ? (
                  <Group gap="xxs" wrap="nowrap">
                    <Tooltip label={words.segmentGroup.shrinkDown} withinPortal>
                      <ActionIcon
                        aria-label={words.segmentGroup.shrinkDown}
                        disabled={!canShrinkDown}
                        onClick={() => onChange(runBetween(first, last - 1))}
                        size="sm"
                        variant="default"
                      >
                        <Glyph name="chevron-up" size={iconSizes.xs} />
                      </ActionIcon>
                    </Tooltip>
                    <Tooltip label={words.segmentGroup.extendDown} withinPortal>
                      <ActionIcon
                        aria-label={words.segmentGroup.extendDown}
                        disabled={!canExtendDown}
                        onClick={() => onChange(runBetween(first, last + 1))}
                        size="sm"
                        variant="default"
                      >
                        <Glyph name="chevron-down" size={iconSizes.xs} />
                      </ActionIcon>
                    </Tooltip>
                  </Group>
                ) : null}
              </Group>
            </Box>
          );
        })}
      </fieldset>

      {/* Pressing a chevron rewrites the run in place: a pointer user watches the rail
          grow or shrink two rows away, and a screen-reader user would be told nothing
          at all, since the button's own label never changes and the press reads as a
          no-op. This region says what the run became, and it is mounted at rest with
          the extent already in it so the first press announces a CHANGE rather than an
          arrival. Polite, because the user drove it and nothing is waiting on it. */}
      <VisuallyHidden aria-live="polite">
        {head !== undefined && tail !== undefined
          ? words.segmentGroup.rangeAnnouncement(value.length, head.name, tail.name)
          : null}
      </VisuallyHidden>
    </>
  );
};
