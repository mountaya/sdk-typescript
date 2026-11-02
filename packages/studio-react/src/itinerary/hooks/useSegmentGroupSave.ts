import { useCallback, useMemo, useState } from "react";

import {
  type SegmentGroupForm,
  type SegmentGroupRefusal,
  type SegmentGroupSaveStep,
  segmentGroupSavePlan,
  type ToolResult,
} from "@mountaya/studio";

import {
  type StudioDispatchFn,
  useStudioDispatch,
} from "../../headless/hooks/useStudioDispatch.js";
import { useStudioFailureAlert } from "../../headless/hooks/useStudioFailureAlert.js";
import { useUiStoreApi } from "../../headless/hooks/useUiStore.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["segmentGroup"] as const;

/** The chain a refusal is asked over: it reads the form alone. */
const NO_CHAIN: readonly [] = [];

/** The sentence a refusal of each step of a save is reported under, by its key in `segmentGroup`. */
const stepFailure = {
  "studio.itinerary.group.create": "createFailed",
  "studio.itinerary.group.setRange": "rangeFailed",
  "studio.itinerary.group.update": "saveFailed",
} as const satisfies Record<SegmentGroupSaveStep["name"], string>;

/**
 * sendGroupStep dispatches one step of a group's save plan under its own verb.
 *
 * A step is a union over the verbs a save sends, and the dispatch is typed by one name at a time,
 * so each arm hands over the pair its own contract states.
 */
const sendGroupStep = (
  dispatch: StudioDispatchFn,
  step: SegmentGroupSaveStep,
): Promise<ToolResult> => {
  switch (step.name) {
    case "studio.itinerary.group.create":
      return dispatch(step.name, step.input);
    case "studio.itinerary.group.setRange":
      return dispatch(step.name, step.input);
    case "studio.itinerary.group.update":
      return dispatch(step.name, step.input);
  }
};

/** UseSegmentGroupSaveOptions are what {@link useSegmentGroupSave} saves. */
interface UseSegmentGroupSaveOptions {
  /** Closes the dialog, once a save has landed. */
  readonly close: () => void;
  /** What the form holds, and what an existing group opened on. */
  readonly form: SegmentGroupForm;
  /** The itinerary the group stands in. */
  readonly itineraryId: string;
}

/** SegmentGroupSave is how the form saves and dissolves its group. */
interface SegmentGroupSave {
  /** Whether a save or a dissolve is out. */
  readonly pending: boolean;
  /** The field that withholds a save, by the key of its sentence under `segmentGroup`, or null. */
  readonly refusal: SegmentGroupRefusal | null;
  /**
   * Sends the steps of the form's save plan, and closes the dialog once every one landed. Offered
   * only while `refusal` is null: the plan holds no step while a field refuses.
   */
  readonly save: () => Promise<void>;
  /** Dissolves the group the form is open on; does nothing for a create. */
  readonly ungroup: () => Promise<void>;
}

/**
 * useSegmentGroupSave sends what the group form's Save and Ungroup ask for, and reports every
 * refusal through the shared alert: the dialog closes on success and has no error slot of its
 * own, so a refusal only returned would be one nobody sees.
 *
 * Which verbs a save sends, in which order and whether a field withholds it are
 * `segmentGroupSavePlan`'s to answer: the membership first, then the display fields that moved.
 * The plan is asked again at the press over the chain as the store holds it then, since a
 * collaborator's edit can land while the dialog is open, and the steps go out one at a time: the
 * first refused stops the save, and the dialog stays open on what the reader typed.
 */
export const useSegmentGroupSave = ({
  close,
  form,
  itineraryId,
}: UseSegmentGroupSaveOptions): SegmentGroupSave => {
  const words = useStudioScopedStrings(SECTIONS);
  const { dispatch } = useStudioDispatch();
  const uiStore = useUiStoreApi();
  const reportFailure = useStudioFailureAlert();
  const [pending, setPending] = useState(false);
  // The refusal at render reads the form alone, so it is asked over no chain and the hook
  // subscribes to none: only a press reads the store's chain.
  const { refusal } = useMemo(
    () => segmentGroupSavePlan(itineraryId, NO_CHAIN, form),
    [form, itineraryId],
  );
  const groupId = form.opened?.groupId ?? null;

  const save = useCallback(async () => {
    const plan = segmentGroupSavePlan(
      itineraryId,
      uiStore.getState().activeItinerary?.segments ?? [],
      form,
    );

    setPending(true);
    for (const step of plan.steps) {
      const result = await sendGroupStep(dispatch, step);
      if (!result.ok) {
        setPending(false);
        reportFailure(result, words.segmentGroup[stepFailure[step.name]]);

        return;
      }
    }

    setPending(false);
    close();
  }, [close, dispatch, form, itineraryId, reportFailure, uiStore, words]);

  const ungroup = useCallback(async () => {
    if (groupId === null) {
      return;
    }

    setPending(true);
    const result = await dispatch("studio.itinerary.group.delete", { groupId, itineraryId });
    setPending(false);
    reportFailure(result, words.segmentGroup.ungroupFailed);
    if (result.ok) {
      close();
    }
  }, [close, dispatch, groupId, itineraryId, reportFailure, words]);

  return { pending, refusal, save, ungroup };
};
