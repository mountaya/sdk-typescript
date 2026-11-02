/**
 * Every mutation one segment row can dispatch, as a bundle.
 *
 * Grouped here rather than left inline in a row component so a row's render path reads as
 * layout and its mutations read as a list of verbs, and so that every one of them provably goes
 * through the bus in one place. That second reason is the load-bearing one: a row that reached
 * into a store for "just this one" would bypass the schema, the capability gate and the
 * confirmation protocol, and it would bypass them invisibly.
 *
 * The verb NAMES are the studio's vocabulary, not a parameter. A consumer registering their
 * own handlers under these names gets these hooks; a consumer inventing their own vocabulary
 * dispatches through `useStudioDispatchUnsafe` directly. Making the names configurable would
 * turn a contract into a mapping table that every call site would have to agree about.
 */

import { useCallback, useMemo, useState } from "react";

import type { SegmentEditMode } from "@mountaya/elements/data";
import { isConfirmationWithheld, type StudioToolInputs, type ToolResult } from "@mountaya/studio";

import { useStudioDispatch } from "./useStudioDispatch.js";

/** UseSegmentRowActionsOptions name the itinerary and the segment a row's verbs act on. */
export interface UseSegmentRowActionsOptions {
  /**
   * The itinerary the mutation is scoped to.
   *
   * Empty for a row backed by an unsaved draft: a draft sink keys on the segment's own client
   * id and has no itinerary to scope to yet.
   */
  readonly itineraryId: string;
  /** The segment the verbs act on. */
  readonly segmentId: string;
}

/**
 * SegmentRowActions are one segment row's verbs, each bound to the row's itinerary and segment,
 * and the last refusal they answered.
 *
 * `merge` takes the id of the segment folded into its successor, so a row merges with the
 * next segment under its own id and with the previous one under that segment's. `splitPick`
 * arms the pick on the map, and the split itself is reported where the pick resolves.
 * `exportSegment` and `toggleImportMode` open a surface and report nothing.
 */
export interface SegmentRowActions {
  /** Opens the export dialog scoped to this segment. */
  readonly exportSegment: () => void;
  /** Folds `segmentId` into its successor: this row's id merges with the next segment. */
  readonly merge: (segmentId: string) => Promise<void>;
  /**
   * The last refusal, naming the verb it came from, or null.
   *
   * Returned rather than raised, because where a refusal belongs on screen is a rendering
   * decision: an inline row error, a toast, an alert bar over the map. Every verb that reaches
   * the bus sets it: a server refuses a reshape for a reason the user has to see (a line the
   * router cannot follow, a merge across two engines, a cut too close to an end), and a rename,
   * a recolour or a speed for one they have to see as well (a write the API refused, a
   * collaborator's lock, a staged draft's save in flight), and a row menu closes on click with no
   * slot left to hold it.
   *
   * It carries the VERB and not only the result, because a caller cannot say anything useful
   * about a refusal without knowing what was refused: "Couldn't delete this segment" and
   * "Couldn't merge these segments" are different sentences, and a result alone leaves a
   * consumer matching on the server's message to tell them apart.
   *
   * A success clears it. A withheld confirmation ({@link isConfirmationWithheld}) is never kept:
   * it clears the field as a success does, since the verb never ran. A prompt the user declined
   * or let expire is their decision, not a refusal, and a context with no `confirm` seam, which
   * asks nobody, answers `confirmation-denied` and is read the same way.
   */
  readonly lastFailure: SegmentRowFailure | null;
  /** Recolours the segment. */
  readonly recolor: (color: string) => Promise<void>;
  /** Deletes the segment, once the reader confirms. */
  readonly remove: () => Promise<void>;
  /** Renames the segment. */
  readonly rename: (name: string) => Promise<void>;
  /** Changes the engine the segment is drawn with. */
  readonly setMode: (mode: SegmentEditMode) => Promise<void>;
  /** Sets the segment's speed in km/h, or null for the activity's default. */
  readonly setSpeed: (speed: number | null) => Promise<void>;
  /** Arms the pick on the map where the segment is split. */
  readonly splitPick: () => Promise<void>;
  /** Toggles a proposed segment between its routed and its freehand candidate. */
  readonly toggleImportMode: () => void;
}

/**
 * SegmentRowVerb names the verbs whose refusal a segment row hands its caller.
 *
 * A closed union rather than a string, so a consumer's switch over it is exhaustive: adding a
 * refusable verb here fails every caller that maps one to a sentence, which is exactly the
 * place a new verb needs to be noticed.
 *
 * `insert` and `editBegin` are not dispatched by {@link useSegmentRowActions}: the first is
 * raised by the row's chain menu and the second by the row opening its geometry editor, and the
 * one-edit-at-a-time gate refuses either while another session is armed, since an insert opens
 * its draw as an edit. Both belong in the same union because a caller maps
 * every refusal to a sentence in ONE place, and splitting the vocabulary by which hook happened
 * to raise it would make that caller ask a question it does not care about.
 *
 * `groupOpen`, `groupDelete` and `groupSetRange` are the list's group verbs, which
 * `useSegmentList` hands its `onFailure`: the group form opened on a group or seeded for a
 * segment (`studio.itinerary.group.modal.open`), a group dissolved
 * (`studio.itinerary.group.delete`) and a group's membership replaced
 * (`studio.itinerary.group.setRange`). Each is refused over a staged draft, and the last two
 * while a collaborator holds the group.
 */
export type SegmentRowVerb =
  | "editBegin"
  | "groupDelete"
  | "groupOpen"
  | "groupSetRange"
  | "insert"
  | "merge"
  | "recolor"
  | "remove"
  | "rename"
  | "setMode"
  | "setSpeed"
  | "splitPick";

/** A refusal, and the verb it came from. */
export interface SegmentRowFailure {
  /** The refusal the bus answered. */
  readonly result: ToolResult;
  /** The verb that was refused. */
  readonly verb: SegmentRowVerb;
}

/**
 * useSegmentRowActions binds one segment row's verbs to the studio's bus, each dispatched with
 * the itinerary and segment the row is scoped to.
 *
 * Every verb but the export and the import toggle, which open a surface, keeps its last refusal
 * as `lastFailure`, and a success or a withheld confirmation clears it;
 * {@link SegmentRowActions.lastFailure} says which refusals are kept.
 */
export const useSegmentRowActions = ({
  itineraryId,
  segmentId,
}: UseSegmentRowActionsOptions): SegmentRowActions => {
  const { dispatch } = useStudioDispatch();
  const [lastFailure, setLastFailure] = useState<SegmentRowFailure | null>(null);

  // The refusable verbs share one shape: dispatch, keep a failure, clear it on success. A
  // withheld confirmation clears it too, for the reason `lastFailure`'s doc gives. The input
  // is typed by the verb it is dispatched under, so each caller below is held to its verb.
  const reportable = useCallback(
    async <TName extends keyof StudioToolInputs & string>(
      verb: SegmentRowVerb,
      name: TName,
      input: StudioToolInputs[TName],
    ): Promise<void> => {
      const result = await dispatch(name, input);
      setLastFailure(result.ok || isConfirmationWithheld(result) ? null : { result, verb });
    },
    [dispatch],
  );

  const rename = useCallback(
    (name: string) =>
      reportable("rename", "studio.itinerary.segment.rename", { itineraryId, name, segmentId }),
    [itineraryId, reportable, segmentId],
  );

  const recolor = useCallback(
    (color: string) =>
      reportable("recolor", "studio.itinerary.segment.recolor", { color, itineraryId, segmentId }),
    [itineraryId, reportable, segmentId],
  );

  // Always the shared setSpeed verb: with a draft active the host's sink keeps it in memory,
  // otherwise it writes through. Both take a km/h wire value: a speed control converts on the
  // way in and out, which is a rendering concern and stays out of here.
  const setSpeed = useCallback(
    (speed: number | null) =>
      reportable("setSpeed", "studio.itinerary.segment.setSpeed", {
        itineraryId,
        segmentId,
        speed,
      }),
    [itineraryId, reportable, segmentId],
  );

  // Routing a hand-drawn line can simply have no path to follow, so the engine change reports
  // its refusal rather than leaving the menu to close on nothing.
  const setMode = useCallback(
    (mode: SegmentEditMode) =>
      reportable("setMode", "studio.itinerary.segment.setMode", { itineraryId, mode, segmentId }),
    [itineraryId, reportable, segmentId],
  );

  // The remove verb carries `requiresConfirmation`, so a draft delete shows the same gate a
  // persisted one does.
  const remove = useCallback(
    () => reportable("remove", "studio.itinerary.segment.remove", { itineraryId, segmentId }),
    [itineraryId, reportable, segmentId],
  );

  // A merge is refused when the two segments use different engines, sit in different groups,
  // would exceed the router's via ceiling, or are held by a collaborator, and a row disables the
  // item for each of them. A freehand pair whose joined line passes the position ceiling is
  // refused by the API alone, so that answer has to come back to the user as a failure.
  //
  // The verb is directional (a segment is always folded into its SUCCESSOR), so the id is a
  // parameter rather than this row's own: merging with the next segment names this row, and
  // merging with the previous one names the row above, which is the same pair read from the
  // other end.
  const merge = useCallback(
    (mergedSegmentId: string) =>
      reportable("merge", "studio.itinerary.segment.merge", {
        itineraryId,
        segmentId: mergedSegmentId,
      }),
    [itineraryId, reportable],
  );

  // Splitting starts as a map gesture rather than a number: the user points at the place on the
  // itinerary they mean, and the pick converts that to a fraction. This is only the arm: the
  // split itself is reported where the pick resolves.
  const splitPick = useCallback(
    () =>
      reportable("splitPick", "studio.itinerary.segment.splitPickBegin", {
        itineraryId,
        segmentId,
      }),
    [itineraryId, reportable, segmentId],
  );

  // The same export.open an itinerary menu dispatches, carrying this segment's id so the
  // dialog opens pre-scoped to it rather than asking for a scope.
  const exportSegment = useCallback(() => {
    void dispatch("studio.itinerary.export.open", { itineraryId, segmentId });
  }, [dispatch, itineraryId, segmentId]);

  const toggleImportMode = useCallback(() => {
    void dispatch("studio.itinerary.import.toggleMode", { segmentId });
  }, [dispatch, segmentId]);

  return useMemo(
    () => ({
      exportSegment,
      lastFailure,
      merge,
      recolor,
      remove,
      rename,
      setMode,
      setSpeed,
      splitPick,
      toggleImportMode,
    }),
    [
      exportSegment,
      lastFailure,
      merge,
      recolor,
      remove,
      rename,
      setMode,
      setSpeed,
      splitPick,
      toggleImportMode,
    ],
  );
};
