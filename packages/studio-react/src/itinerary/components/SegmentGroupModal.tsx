import { Button, Input, Stack, TextInput } from "@mantine/core";
import { useCallback, useMemo, useState } from "react";

import type { ItinerarySegment } from "@mountaya/elements/data";
import type { UiGlyph } from "@mountaya/elements/icons";
import {
  formatDistance,
  formatElevation,
  profileCharacteristics,
} from "@mountaya/elements/profile";
import { pickLivelyColor } from "@mountaya/elements/style";
import {
  DISPLAY_NAME_MAX_LENGTH,
  defaultSegmentGroupName,
  type SegmentGroupEditTarget,
  type SegmentGroupForm,
  segmentGroupForm,
} from "@mountaya/studio";

import { useUnsavedEditsGuard } from "../../guards/hooks/useUnsavedEditsGuard.js";
import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useStudioUnits } from "../../headless/hooks/useStudioUnits.js";
import { useUiStore } from "../../headless/hooks/useUiStore.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { AppModal } from "../../modals/components/AppModal.js";
import { ModalFooter } from "../../modals/components/ModalFooter.js";
import { DialogSubject } from "../../primitives/components/DialogSubject.js";
import { SpeedInput } from "../../primitives/components/SpeedInput.js";
import { METADATA_SEPARATOR } from "../../rows/components/RowMetadata.js";
import { menuActionIcons } from "../../rules/menuActions.js";
import { iconSizes, SWATCH_SECTION_WIDTH } from "../../rules/sizing.js";
import { SegmentColorCircle } from "../../segments/components/SegmentColorCircle.js";
import { useSegmentGroupSave } from "../hooks/useSegmentGroupSave.js";
import { SegmentGroupRangePicker } from "./SegmentGroupRangePicker.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["actions", "editor", "segmentGroup", "segments"] as const;

const GroupIcon = menuActionIcons.group;

/**
 * UNGROUP_GLYPH is the group glyph's own counterpart: the same objects, released. It
 * is spelled here rather than added to menuActionIcons because dissolving is not a
 * row menu action: a group is dissolved from the dialog that made it.
 */
const UNGROUP_GLYPH: UiGlyph = "action-ungroup";

/**
 * proposedGroupForm is the form a dialog opens on to group a new run.
 *
 * A new group is named after the run it covers, which is what the reader is looking at, and
 * takes the head member's colour so the band it paints is the one that was already there. A run
 * whose head carries no colour gets a vivid one rather than the uniform activity grey, the same
 * courtesy a new segment is given. The name's ceiling is passed in rather than assumed: the
 * proposal has to satisfy the rule the save plan checks, or grouping an ordinary run opens the
 * dialog with Create already disabled over a name the reader never typed.
 */
const proposedGroupForm = (
  chain: readonly Pick<ItinerarySegment, "color" | "id" | "name">[],
  segmentIds: readonly string[],
): SegmentGroupForm => {
  const first = chain.find((segment) => segment.id === segmentIds[0]);
  const last = chain.find((segment) => segment.id === segmentIds.at(-1));

  return {
    color: first?.color ?? pickLivelyColor(null),
    name: first
      ? defaultSegmentGroupName(first.name, last?.name ?? "", DISPLAY_NAME_MAX_LENGTH)
      : "",
    opened: null,
    segmentIds,
    speed: null,
  };
};

/**
 * SegmentGroupBodyProps carry the resolved open target. The form is keyed on it at
 * the mount site, so every field below can be plain local state seeded once: a
 * re-open on a different group remounts rather than reconciling.
 */
interface SegmentGroupBodyProps {
  target: SegmentGroupEditTarget;
}

/**
 * SegmentGroupBody is the group editor's body: an identity (a name carrying its
 * colour), an optional speed override, and the run the group covers with its totals.
 *
 * Three fields, in the order the decision is made: what it is called, how fast it is
 * travelled, and which segments it holds. The colour is not a fourth: it is the
 * name's own leading swatch, because a group's colour is part of what the group IS
 * rather than a separate setting, and a lone circle under its own label would read
 * as one.
 *
 * Everything here is local state until Save. That is what lets the range control be
 * a pure "extend or shrink by one" affordance (the working run never has to be a
 * valid persisted state), and it is why creating and editing share one form: the only
 * difference is which verbs the Save dispatches and whether an Ungroup is offered.
 *
 * There is no inline error state on either field. The field that withholds the save (the
 * run's floor, then the name) is `segmentGroupSavePlan`'s answer, surfaced through the footer's
 * disabled-with-a-reason affordance, matching the disabled-confirm idiom the destructive dialogs
 * use: both rules are the tool boundary's own, so an enabled Create never bottoms out in a Zod
 * refusal.
 */
const SegmentGroupBody = ({ target }: SegmentGroupBodyProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  const { dispatch } = useStudioDispatch();
  const unitFormat = useStudioUnits();

  const itinerary = useUiStore((state) => state.activeItinerary);
  const chain = itinerary?.segments ?? [];
  const groups = itinerary?.groups ?? [];
  const group = groups.find((entry) => entry.id === target.groupId) ?? null;

  // The form the dialog opens on, read once: an existing group's own, else the one proposed for
  // the run the entry point names.
  const [seed] = useState(() =>
    group ? segmentGroupForm(group, chain) : proposedGroupForm(chain, target.seedSegmentIds),
  );
  const [segmentIds, setSegmentIds] = useState(() => [...seed.segmentIds]);
  const [name, setName] = useState(seed.name);
  const [color, setColor] = useState(seed.color);

  // The speed override in km/h, the wire unit the shared control takes and reports;
  // null means no override, so each member keeps its own pace.
  const [speedKmh, setSpeedKmh] = useState(seed.speed);
  const form = useMemo<SegmentGroupForm>(
    () => ({ color, name, opened: seed.opened, segmentIds, speed: speedKmh }),
    [color, name, seed, segmentIds, speedKmh],
  );

  // The run's distance and ascent, recomputed as members are added and removed. The
  // aggregate is the same one the editor header shows for the whole itinerary, over
  // the subset the picker currently holds.
  const characteristics = useMemo(() => {
    const selected = new Set(segmentIds);

    return profileCharacteristics(chain.filter((segment) => selected.has(segment.id)));
    // oxlint-disable-next-line react/exhaustive-deps -- the chain is the editor's own array, and a run is summed over a few segments.
  }, [chain, segmentIds]);

  const close = useCallback(() => {
    void dispatch("studio.itinerary.group.modal.close", {});
  }, [dispatch]);

  // The run's summary drops the parts it has nothing to say about, the same rule the
  // row metadata follows: a chain still being drawn carries no distance, and a line
  // reading "2 segments · ·" is worse than one reading "2 segments".
  const rangeSummary = [
    words.segmentGroup.rangeSummary(segmentIds.length),
    formatDistance(characteristics.distance, unitFormat),
    formatElevation(characteristics.ascent, unitFormat),
  ]
    .filter((part) => part.length > 0)
    .join(METADATA_SEPARATOR);

  const { pending, refusal, save, ungroup } = useSegmentGroupSave({
    close,
    form,
    itineraryId: target.itineraryId,
  });

  // The confirm explains itself instead of erroring, with the sentence of the field the plan
  // says withholds the save. The run's floor is reachable: the seed is computed from the chain
  // as it was RENDERED, and a peer taking the one free neighbour between that render and the
  // click that opened the dialog leaves the form holding a single id.
  const confirmDisabledReason = refusal === null ? undefined : words.segmentGroup[refusal];

  // What a dismissal would drop: the form as it stands against the one it opened on. A proposed
  // group left as proposed holds nothing of the reader's, and closes at once.
  const changed =
    name !== seed.name ||
    color !== seed.color ||
    speedKmh !== seed.speed ||
    segmentIds.length !== seed.segmentIds.length ||
    segmentIds.some((id, index) => id !== seed.segmentIds[index]);
  const guard = useUnsavedEditsGuard({ changed, onClose: close, pending });

  return (
    <>
      <AppModal
        closeLabel={words.actions.close}
        // Group and merge are the two verbs that act on a run of neighbours, and nothing
        // else in the form distinguishes them, so the dialog says it, in its own
        // subtitle, where every other dialog puts the sentence that frames the decision.
        // A standing blue Alert at the top of the body is the other place it could go: the
        // loudest block on screen, above the fields, saying the same thing on the
        // hundredth open as on the first.
        description={group ? <DialogSubject name={group.name} /> : words.segmentGroup.explainerBody}
        footer={
          <ModalFooter
            cancelLabel={words.actions.cancel}
            confirmDisabledReason={confirmDisabledReason}
            confirmLabel={group ? words.segmentGroup.save : words.segmentGroup.create}
            onCancel={guard.dismiss}
            onConfirm={() => void save()}
            pending={pending}
            // Dissolving is the counterpart of creating, so it sits opposite the save
            // rather than hiding in a menu. It is offered only where there is something
            // to dissolve, which is also why the create mode keeps its plain Cancel.
            //
            // It wears the share dialog's own lifecycle-action treatment (a glyphed
            // `default` button in the footer's secondary slot) and NOT a red one. Red
            // promises data loss, and this destroys nothing: the group is a name and a
            // colour over a run, and dissolving it leaves every segment exactly as it
            // was, which is what the dialog's subtitle says grouping means.
            secondary={
              group ? (
                <Button
                  disabled={pending}
                  leftSection={<Glyph name={UNGROUP_GLYPH} size={iconSizes.sm} />}
                  onClick={() => void ungroup()}
                  variant="default"
                >
                  {words.segmentGroup.ungroup}
                </Button>
              ) : undefined
            }
          />
        }
        icon={<GroupIcon size={iconSizes.md} />}
        onClose={guard.dismiss}
        opened
        size="md"
        title={group ? words.segmentGroup.modalTitleEdit : words.segmentGroup.modalTitleCreate}
      >
        <Stack>
          {/* The name and the colour are one control, because they are one thing: what
            the group is called and the band it paints. The swatch is the field's own
            leading section (the same round control the segment row recolours from),
            so the identity of the group is set in a single line instead of a field
            stacked over a lone circle under a hand-rolled label. */}
          <TextInput
            data-autofocus
            label={words.segmentGroup.nameLabel}
            leftSection={
              <SegmentColorCircle
                color={color}
                label={words.segmentGroup.colorLabel}
                onRecolor={setColor}
              />
            }
            leftSectionPointerEvents="all"
            leftSectionWidth={SWATCH_SECTION_WIDTH}
            mb={0}
            mt={0}
            onChange={(event) => setName(event.currentTarget.value)}
            required
            value={name}
          />

          {/* The shared speed control, so a group's pace is asked for exactly as a
            segment's, a zone's, and a suggestion's are. An empty field means no
            override: each member keeps its own pace, which is what the placeholder
            says. */}
          <SpeedInput
            defaultSpeedKmh={null}
            kmh={speedKmh}
            length={unitFormat.length}
            onChange={setSpeedKmh}
            pace={unitFormat.pace}
            placeholder={words.segmentGroup.speedPlaceholder}
          />

          <Input.Wrapper
            // The run's totals, live as it is extended and shrunk. Deciding where a group
            // ends is a decision about ground covered, and the picker below names rows
            // rather than distances, so the one number that answers "is this the right
            // run?" has to be stated here.
            description={rangeSummary}
            inputWrapperOrder={["label", "input", "description"]}
            label={words.segmentGroup.rangeLabel}
            // One segment is not a group (it is that segment's own name and colour), so
            // Create stands down until the run holds at least two, and the label carries
            // the same asterisk the name above it does rather than leaving the picker
            // looking optional.
            required
          >
            <SegmentGroupRangePicker
              chain={chain}
              color={color}
              groupId={target.groupId}
              groups={groups}
              onChange={setSegmentIds}
              value={segmentIds}
            />
          </Input.Wrapper>
        </Stack>
      </AppModal>
      {guard.question}
    </>
  );
};

/**
 * SegmentGroupModal is the mount guard for the segment-group form. It renders
 * nothing while the form is closed and keys the body on the target, so opening it on
 * a different group (or switching from editing to creating) remounts with fresh
 * fields rather than reconciling a stale draft into a new group.
 */
export const SegmentGroupModal = () => {
  const target = useUiStore((state) => state.segmentGroupEdit);
  if (!target) {
    return null;
  }

  return (
    <SegmentGroupBody key={`${target.itineraryId}:${target.groupId ?? "new"}`} target={target} />
  );
};
