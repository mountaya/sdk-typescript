import { Checkbox, Group, Stack, TextInput, Tooltip } from "@mantine/core";
import type { CSSProperties } from "react";
import { useCallback, useMemo, useState } from "react";

import type { ItineraryWithDetails } from "@mountaya/elements/data";
import {
  DUPLICATE_SEGMENT_IDS_MAX,
  DUPLICATE_WAYPOINT_IDS_MAX,
  displayNameSchema,
  resolveWaypointName,
  waypointDefaultNames,
} from "@mountaya/studio";

import { useUnsavedEditsGuard } from "../../guards/hooks/useUnsavedEditsGuard.js";
import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useStudioFailureAlert } from "../../headless/hooks/useStudioFailureAlert.js";
import { useUiStore } from "../../headless/hooks/useUiStore.js";
import { useStudioBillingGate } from "../../headless/providers/billingGate.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { useItineraryUsage } from "../../hooks/useAgreementLimits.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { EditorListSection } from "../../lists/components/EditorListSection.js";
import { AppModal } from "../../modals/components/AppModal.js";
import { ModalFooter } from "../../modals/components/ModalFooter.js";
import { DialogSubject } from "../../primitives/components/DialogSubject.js";
import { OrganizationSelect } from "../../primitives/components/OrganizationSelect.js";
import { menuActionIcons } from "../../rules/menuActions.js";
import { iconSizes } from "../../rules/sizing.js";
import { useDuplicateDraft } from "../hooks/useDuplicateDraft.js";
import { useDuplicateSource } from "../hooks/useDuplicateSource.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = [
  "actions",
  "duplicate",
  "editor",
  "itineraryForm",
  "organizationScope",
  "organizationSelect",
  "segmentEditor",
  "waypointEditor",
] as const;

const DuplicateIcon = menuActionIcons.duplicate;

/**
 * outOfRangeTint is the caution hue the out-of-range warning wears.
 *
 * On the wrapper rather than the glyph, because the glyph paints from `currentColor` and
 * the wrapper is what the tooltip holds. Hoisted so it is one object rather than a fresh
 * literal per waypoint row.
 */
const outOfRangeTint = { color: "var(--mantine-color-orange-6)" } satisfies CSSProperties;

/** DuplicateWaypointSectionProps carry the source's waypoints and which of them the copy keeps. */
interface DuplicateWaypointSectionProps {
  /** The ids of the waypoints kept. */
  readonly kept: ReadonlySet<string>;
  /** Keeps or drops one waypoint. */
  readonly onToggle: (waypointId: string) => void;
  /** The kept waypoints the kept stretch never passes near. */
  readonly outOfRange: ReadonlySet<string>;
  /** The source's waypoints, in their order. */
  readonly waypoints: ItineraryWithDetails["waypoints"];
}

/**
 * DuplicateWaypointSection lists the source's waypoints, each a checkbox, with a kept one the
 * kept stretch never passes near flagged rather than blocked: a marker off the route is a
 * legitimate thing to carry over. Any subset, none included, is valid.
 */
const DuplicateWaypointSection = ({
  kept,
  onToggle,
  outOfRange,
  waypoints,
}: DuplicateWaypointSectionProps) => {
  const words = useStudioScopedStrings(SECTIONS);

  // The name every row shows: its own, or its icon's word with its occurrence among the
  // itinerary's waypoints where it has none, counted in one pass over the list.
  const defaultNames = useMemo(
    () => waypointDefaultNames(waypoints, words.waypointEditor.iconName),
    [waypoints, words.waypointEditor.iconName],
  );

  return (
    <EditorListSection count={kept.size} label={words.duplicate.waypointsLabel}>
      {waypoints.map((waypoint, index) => (
        <div key={waypoint.id}>
          <Group gap="xs" justify="space-between" wrap="nowrap">
            <Checkbox
              checked={kept.has(waypoint.id)}
              label={resolveWaypointName(waypoint.name, defaultNames[index] ?? "")}
              onChange={() => onToggle(waypoint.id)}
            />
            {kept.has(waypoint.id) && outOfRange.has(waypoint.id) ? (
              <Tooltip label={words.duplicate.waypointOutOfRange} withinPortal>
                {/* The span is the tooltip target and the named element: the published
                    glyph forwards neither a ref nor a hover, and the tint rides here so
                    the glyph inherits it through currentColor. */}
                <span
                  aria-label={words.duplicate.waypointOutOfRange}
                  role="img"
                  style={outOfRangeTint}
                >
                  <Glyph name="warning" size={iconSizes.xs} />
                </span>
              </Tooltip>
            ) : null}
          </Group>
        </div>
      ))}
    </EditorListSection>
  );
};

/**
 * DuplicateFormProps carry the itinerary being copied. The form is keyed on it at
 * the mount site, so every field below is plain local state seeded once.
 */
interface DuplicateFormProps {
  itineraryId: string;
}

/**
 * DuplicateForm is the duplicate dialog's body: the copy's name, the organization
 * that will own it, and which of the source's segments and waypoints come along.
 *
 * The segment checkboxes are gated LIVE by the shared chain rule: only a current end
 * of the kept run may be unchecked, and only a segment that would re-extend an end
 * may be re-checked. Everything else is disabled with the reason on hover, so a
 * selection that would leave a hole is unreachable rather than refused: the same
 * argument the group range control is built on, and the same predicate the server
 * enforces. Waypoints are standalone markers, so any subset is valid; one that sits
 * outside the kept stretch is flagged rather than blocked, because a marker off the
 * route is a legitimate thing to carry over.
 */
const DuplicateForm = ({ itineraryId }: DuplicateFormProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  const { dispatch } = useStudioDispatch();
  const reportFailure = useStudioFailureAlert();
  const { chain, itinerary, readFailure, subject, waypoints } = useDuplicateSource(itineraryId);
  const {
    keptSegments,
    keptWaypoints,
    moveTo,
    name,
    organizationId,
    outOfRange,
    rename,
    segmentIds,
    selection,
    toggleSegment,
    toggleWaypoint,
    toggleable,
  } = useDuplicateDraft(itinerary);
  const [pending, setPending] = useState(false);

  const close = useCallback(() => {
    void dispatch("studio.itinerary.duplicate.close", {});
  }, [dispatch]);

  const trimmedName = name.trim();

  // What a dismissal would drop: a name the reader rewrote, or a selection they narrowed. A
  // list kept whole is left out of the selection, so its presence is the reader's own choice.
  const changed =
    itinerary !== null &&
    (name !== words.duplicate.namePrefill(itinerary.name) ||
      selection.segmentIds !== undefined ||
      selection.waypointIds !== undefined);
  const guard = useUnsavedEditsGuard({ changed, onClose: close, pending });

  // A copy is a NEW itinerary, so it meets the itinerary limit of the scope it lands in, as a
  // create and a confirmed import do, and the server enforces it here as it does there. Reading
  // it before the press turns a refusal after the form is filled into a reason on the button.
  const { atLimit: atItineraryLimit, limit: itineraryLimit } = useItineraryUsage(organizationId);
  const billing = useStudioBillingGate(organizationId);

  // The confirm explains itself instead of erroring, matching the Delete dialog's
  // disabled-with-a-reason idiom. The reasons are ordered by what the user can do about
  // them: the itinerary limit is out of this dialog's reach (the host's limit prompt above
  // says what the host offers), while an empty selection and a bad name are each fixed by a
  // control on this form. The name is
  // checked by PARSING it with the boundary's own schema rather than by restating its
  // bounds, so the two cannot drift. The schema trims, which is why the raw value is
  // what is parsed.
  let confirmDisabledReason: string | undefined;
  if (itinerary === null) {
    // Nothing to copy: the source is still being read, or its read failed. It leads the chain
    // because every reason below is derived from a selection this form does not have.
    confirmDisabledReason = readFailure ?? words.duplicate.loading;
  } else if (atItineraryLimit && itineraryLimit !== null) {
    confirmDisabledReason = words.itineraryForm.limit.guard(itineraryLimit);
  } else if (segmentIds.length === 0) {
    confirmDisabledReason = words.duplicate.minSegments;
  } else if ((selection.segmentIds?.length ?? 0) > DUPLICATE_SEGMENT_IDS_MAX) {
    // A partial selection past what one copy may name. A list kept whole is never too long: it
    // is left out of the request, and the API copies the source however long it is.
    confirmDisabledReason = words.duplicate.segmentsTooMany;
  } else if ((selection.waypointIds?.length ?? 0) > DUPLICATE_WAYPOINT_IDS_MAX) {
    confirmDisabledReason = words.duplicate.waypointsTooMany;
  } else if (!displayNameSchema.safeParse(name).success) {
    confirmDisabledReason = words.duplicate.nameError;
  }

  const onDuplicate = useCallback(async () => {
    setPending(true);
    const result = await dispatch("studio.itinerary.duplicate", {
      itineraryId,
      name: trimmedName,
      organizationId: organizationId ?? undefined,
      segmentIds: selection.segmentIds,
      waypointIds: selection.waypointIds,
    });
    setPending(false);

    // A successful copy closes the form through the tool, unmounting this body; only
    // a failure runs past here, and it goes through the shared reporter so the
    // SERVER's own sentence reaches the user: a refused copy names which rule it
    // broke (a selection with a hole, an organization the caller cannot write to),
    // which no per-code line can.
    reportFailure(result, words.duplicate.failed);
  }, [words, dispatch, itineraryId, organizationId, reportFailure, selection, trimmedName]);

  return (
    <>
      <AppModal
        closeLabel={words.actions.close}
        // WHAT is being copied, on the header's own subject line, where every dialog acting
        // on one named resource states what it is acting on.
        //
        // It matters most where it is least expected to: the name FIELD below holds the
        // COPY's name, which the user may rewrite until nothing else on the dialog says
        // where it came from, and a reader who cannot confirm (the itinerary limit, a source
        // still loading) is exactly the reader who needs to see what they are looking at.
        description={
          <DialogSubject {...(subject ?? { name: readFailure ?? words.duplicate.loading })} />
        }
        footer={
          <ModalFooter
            cancelLabel={words.actions.cancel}
            confirmDisabledReason={confirmDisabledReason}
            confirmLabel={words.duplicate.confirm}
            onCancel={guard.dismiss}
            onConfirm={() => void onDuplicate()}
            pending={pending}
          />
        }
        icon={<DuplicateIcon size={iconSizes.md} />}
        onClose={guard.dismiss}
        opened
        size="md"
        title={words.duplicate.title}
      >
        <Stack>
          {/* The host's limit prompt, which the disabled confirm has no room for. It shows
            only at the itinerary limit, so it costs a dialog under the limit nothing. */}
          {atItineraryLimit ? billing.limitPrompt : null}

          <TextInput
            data-autofocus
            label={words.duplicate.nameLabel}
            mb={0}
            mt={0}
            onChange={(event) => rename(event.currentTarget.value)}
            required
            value={name}
          />

          <OrganizationSelect onChange={moveTo} resource="itinerary" value={organizationId} />

          {/* Each section is a choice, so it mounts only when there is one to make. An
            itinerary with no waypoints would render a "Waypoints 0" heading over nothing:
            a control that states an absence the header line already accounts for. The
            gate reads the SOURCE, not the selection: a section the user has emptied by
            unticking every row must stay, or the rows would be unrecoverable.

            Segments carry the required mark and waypoints do not, because that is the
            difference between them: a copy of nothing is not a copy, and the confirm
            refuses an empty selection, so the section says so before the refusal
            rather than after it. Any subset of waypoints, including none, is valid. */}
          {chain.length === 0 ? null : (
            <EditorListSection
              count={segmentIds.length}
              label={words.duplicate.segmentsLabel}
              required
            >
              {chain.map((segment) => {
                const kept = keptSegments.has(segment.id);
                const locked = !toggleable.has(segment.id);

                return (
                  <div key={segment.id}>
                    <Tooltip disabled={!locked} label={words.duplicate.contiguityHint} withinPortal>
                      {/* A disabled Checkbox swallows pointer events, so the hint would
                        never fire on it; the wrapper receives the hover instead. */}
                      <div>
                        <Checkbox
                          checked={kept}
                          disabled={locked}
                          label={segment.name}
                          onChange={() => toggleSegment(segment.id)}
                        />
                      </div>
                    </Tooltip>
                  </div>
                );
              })}
            </EditorListSection>
          )}

          {waypoints.length === 0 ? null : (
            <DuplicateWaypointSection
              kept={keptWaypoints}
              onToggle={toggleWaypoint}
              outOfRange={outOfRange}
              waypoints={waypoints}
            />
          )}
        </Stack>
      </AppModal>
      {guard.question}
    </>
  );
};

/**
 * DuplicateItineraryModal is the mount guard for the duplicate form. It renders
 * nothing while the form is closed and keys the body on the itinerary, so re-opening
 * on a different one remounts with a fresh name and a fresh full selection.
 */
export const DuplicateItineraryModal = () => {
  const target = useUiStore((state) => state.itineraryDuplicate);
  if (!target) {
    return null;
  }

  return <DuplicateForm itineraryId={target.itineraryId} key={target.itineraryId} />;
};
