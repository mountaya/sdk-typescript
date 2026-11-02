import { type RefObject, useCallback, useMemo } from "react";

import type { SegmentEditMode } from "@mountaya/elements/data";
import { useLatestRef } from "@mountaya/elements-react/headless";
import type {
  CollabResource,
  ItineraryViewSource,
  SegmentChainEnds,
  SegmentChainMerge,
  SegmentChainMerges,
  SegmentGroupRun,
  ToolResult,
} from "@mountaya/studio";
import {
  buildSegmentChainMerges,
  buildSegmentGroupRuns,
  isConfirmationWithheld,
  segmentChainEnds,
  segmentGroupDissolvesOnLeave,
  selectActiveEditEngine,
} from "@mountaya/studio";

import { usePeerLockHolderIds } from "./useCollabResources.js";
import { useLiveAwareSegments } from "./useLiveAwareSegments.js";
import type { SegmentRowFailure, SegmentRowVerb } from "./useSegmentRowActions.js";
import { useStudioDispatch } from "./useStudioDispatch.js";
import { useUiStore, useUiStoreApi } from "./useUiStore.js";

/**
 * SegmentSeamModel is one gutter's resolved shape: the segment a new one is inserted AFTER
 * (null at the head, where there is nothing before it) and the merge it offers.
 *
 * The merge is null at the head of the chain, and wherever the two rows the gutter sits between
 * are not the committed pair it would fuse. An uncommitted row rendered between them (an insert
 * being drawn into that very gap) would leave the gutter above it pointing at a fusion of two
 * rows the pointer is nowhere near, and the control's own hover preview would light them up as
 * if it were.
 */
export interface SegmentSeamModel {
  /** The segment a new one is inserted after, or null at the head of the chain. */
  readonly afterSegmentId: string | null;
  /** The merge the gutter offers, or null where its two rows are not the pair it would fuse. */
  readonly merge: SegmentChainMerge | null;
}

/**
 * SegmentListActions are the verbs a list dispatches that a row does not: the insert and the
 * merge that reshape the chain from a gutter, the preview that lights what a merge would fuse,
 * and the group verbs that move a segment in and out of a group.
 *
 * `groupSegment` and `removeFromGroup` read the chain AT DISPATCH TIME off the store handle
 * rather than closing over it, and every verb reads `onFailure` when it answers, which is what
 * keeps their identity stable across a live edit and an inline callback: a list bundles them
 * into objects every memoised row compares by reference, so a callback churning on the
 * throttled live-segment tick would render the whole list again many times a second.
 */
export interface SegmentListActions {
  /** Opens the group form for an existing group. A refusal reaches `onFailure` as `groupOpen`. */
  readonly editGroup: (groupId: string) => Promise<void>;
  /**
   * Opens the group form seeded with this segment and one free neighbour. It opens nothing for
   * an id the stored chain does not hold (a draft's row, a proposal). A refusal reaches
   * `onFailure` as `groupOpen`.
   */
  readonly groupSegment: (segmentId: string) => Promise<void>;
  /**
   * Begins drawing a segment after `afterSegmentId` (null for the head of the chain) in `mode`.
   * A refusal reaches `onFailure` as `insert`.
   */
  readonly insert: (afterSegmentId: string | null, mode: SegmentEditMode) => Promise<void>;
  /**
   * Folds `segmentId` into its successor. A refusal reaches `onFailure` as `merge`.
   */
  readonly merge: (segmentId: string) => Promise<void>;
  /** Emphasises the pair a merge would fuse, or restores the itinerary's emphasis with null. */
  readonly previewMerge: (segmentIds: readonly string[] | null) => void;
  /**
   * Leaves the group, dissolving it when one member would be left behind. A refusal reaches
   * `onFailure` as `groupDelete` for a dissolve and as `groupSetRange` for a shrink.
   */
  readonly removeFromGroup: (segmentId: string) => Promise<void>;
}

/**
 * SegmentListModel is what {@link useSegmentList} hands a segment list: the chain folded into
 * the models its rows and gutters read, the verbs neither of them owns, and the flags that
 * decide whether a new edit may begin.
 *
 * `actions` keeps one identity while the itinerary, the slug and the store do, and so does
 * every other member while what it is derived from stands, so a memoised row handed one of them
 * renders only when it moves.
 */
export interface SegmentListModel {
  /** The verbs the list dispatches that a row does not. */
  readonly actions: SegmentListActions;
  /** True while a run drives the workspace: every entry point into a new edit stands down. */
  readonly agentDriving: boolean;
  /** The ends of the committed chain, which decide what a row at either end offers. */
  readonly chainEnds: SegmentChainEnds;
  /** The grouping fold, keyed by segment id. */
  readonly groupRuns: ReadonlyMap<string, SegmentGroupRun>;
  /** True while ANY authoring engine owns the map: segment, waypoint or zone. */
  readonly isEditing: boolean;
  /** The committed chain with the in-flight edit overlaid: what the list RENDERS. */
  readonly liveSegments: ItineraryViewSource["segments"];
  /**
   * Who holds each locked segment, keyed by segment id. Absent means free.
   *
   * Resolved for the whole chain in one subscription rather than per row: `usePeerLockHolderId`
   * is a hook, so a row asking it is a subscription per row, and turning an id into a NAME is a
   * directory read the host would then issue once per row to answer a question that matters for
   * the one contested row.
   */
  readonly lockHolderIds: ReadonlyMap<string, string>;
  /** The merges the committed chain allows, read by the gutters and the row menus alike. */
  readonly merges: SegmentChainMerges;
  /** One model per rendered row, positional over {@link SegmentListModel.liveSegments}. */
  readonly seams: readonly SegmentSeamModel[];
  /** True when a gutter may offer its accelerators at all. */
  readonly seamsEnabled: boolean;
}

/**
 * UseSegmentListOptions name the itinerary a segment list renders, its committed chain, and
 * what a list needs that it cannot derive: the activity an insert routes for and who hears its
 * refusals.
 */
export interface UseSegmentListOptions {
  /** The activity an inserted routed segment routes for. */
  readonly activitySlug?: string | undefined;
  /** The itinerary whose chain the list renders and whose verbs it dispatches. */
  readonly itineraryId: string;
  /**
   * A refusal from one of the list's chain verbs or group verbs, in the row's own vocabulary.
   *
   * `SegmentRowFailure` rather than a union of the list's own, because a host maps every
   * refusal to a sentence in ONE place: a gutter's insert and a row menu's insert are the same
   * refusal reaching the user from two controls, and giving them two vocabularies would make
   * the host answer the same question twice and eventually differently.
   *
   * For the same reason it hears the refusals a row keeps as its `lastFailure` and no others: a
   * withheld confirmation ({@link isConfirmationWithheld}) never reaches it, since the verb never
   * ran.
   */
  readonly onFailure?: ((failure: SegmentRowFailure) => void) | undefined;
  /** The COMMITTED chain, in chain order. */
  readonly segments: ItineraryViewSource["segments"];
}

/**
 * useSegmentGroupVerbs binds the list's three group verbs to one itinerary: open the group form
 * on a group, open it seeded for a segment, and take a segment out of its group.
 *
 * Each reads the chain off the store when it is called, so the verb answers what the row menu
 * that offers it was drawn from. A refusal is handed to `onFailure` under the group verb that
 * answered it, and a withheld confirmation ({@link isConfirmationWithheld}) is handed to nobody,
 * as the chain verbs have it. `onFailure` is read off its ref when a verb answers, so a callback
 * written inline moves no verb's identity. A hook of the module's own, apart from
 * {@link useSegmentList}, which holds what the list reads and derives.
 */
const useSegmentGroupVerbs = (
  itineraryId: string,
  onFailureRef: RefObject<UseSegmentListOptions["onFailure"]>,
): Pick<SegmentListActions, "editGroup" | "groupSegment" | "removeFromGroup"> => {
  const { dispatch } = useStudioDispatch();
  const store = useUiStoreApi();

  const report = useCallback(
    (verb: SegmentRowVerb, result: ToolResult) => {
      if (!result.ok && !isConfirmationWithheld(result)) {
        onFailureRef.current?.({ result, verb });
      }
    },
    [onFailureRef],
  );

  const editGroup = useCallback(
    async (groupId: string) => {
      report(
        "groupOpen",
        await dispatch("studio.itinerary.group.modal.open", {
          groupId,
          itineraryId,
          seedSegmentIds: [],
        }),
      );
    },
    [dispatch, itineraryId, report],
  );

  // Grouping opens the form seeded with this segment and ONE free neighbour (the segment after
  // it when that one is free, else the one before), because a group needs at least two members
  // and the form's range control can only grow from a run that already is one.
  const groupSegment = useCallback(
    async (segmentId: string) => {
      const chain = store.getState().activeItinerary?.segments ?? [];
      const index = chain.findIndex((segment) => segment.id === segmentId);
      // A row the stored chain does not hold (a draft at the tail, a proposal) has no
      // neighbour in it to seed a group with, and no position: nothing opens.
      if (index === -1) {
        return;
      }

      const next = chain[index + 1];
      const previous = chain[index - 1];

      report(
        "groupOpen",
        await dispatch("studio.itinerary.group.modal.open", {
          groupId: null,
          itineraryId,
          seedSegmentIds:
            next && next.group_id === null
              ? [segmentId, next.id]
              : previous && previous.group_id === null
                ? [previous.id, segmentId]
                : [segmentId],
        }),
      );
    },
    [dispatch, itineraryId, report, store],
  );

  // Leaving a group shrinks its range, or dissolves it when a single member would be left, which
  // is `segmentGroupDissolvesOnLeave`'s rule. The membership and the floor are the chain model's
  // (`buildSegmentGroupRuns` and that rule), folded from the store at dispatch time, so the verb
  // answers exactly what the row menu that offers it was drawn from: a segment whose group the
  // itinerary does not list reads as ungrouped in both, and leaves nothing to dispatch.
  const removeFromGroup = useCallback(
    async (segmentId: string) => {
      const itinerary = store.getState().activeItinerary;
      const chain = itinerary?.segments ?? [];
      const run = buildSegmentGroupRuns(chain, itinerary?.groups ?? []).get(segmentId);
      const groupId = run?.group?.id;
      if (run === undefined || groupId === undefined) {
        return;
      }

      if (segmentGroupDissolvesOnLeave(run.memberCount)) {
        report(
          "groupDelete",
          await dispatch("studio.itinerary.group.delete", { groupId, itineraryId }),
        );

        return;
      }

      report(
        "groupSetRange",
        await dispatch("studio.itinerary.group.setRange", {
          groupId,
          itineraryId,
          segmentIds: chain
            .filter((segment) => segment.group_id === groupId && segment.id !== segmentId)
            .map((segment) => segment.id),
        }),
      );
    },
    [dispatch, itineraryId, report, store],
  );

  return { editGroup, groupSegment, removeFromGroup };
};

/**
 * useSegmentList is everything a segment list is except its markup: the chain folded into the
 * models its rows and gutters read, the verbs neither of them owns, and the flags that decide
 * whether a new edit may begin at all.
 *
 * **Every model is derived from the COMMITTED chain, and the rendered list is not the committed
 * chain.** A from-scratch draft appended at the tail, and an insert being drawn into a gap, both
 * occupy a visual position without occupying a chain position, so answering "which row is the
 * tail" positionally over what is rendered would let the real tail offer a merge it has no
 * successor for and lose its own Delete. The one thing that IS positional over the rendered list
 * is `seams`, because a gutter is a divider between two rendered rows.
 *
 * **The store reads are narrow.** The lock holders are read for the whole chain in one
 * subscription, whose map keeps its identity until a lock on a listed segment moves, so the
 * merge model derives again on a lock landing and on nothing else. Reading a holder per gutter
 * instead would cost two subscriptions per row on a chain that can run to dozens.
 *
 * @param options - The itinerary, its committed chain and the list's callbacks; see
 * {@link UseSegmentListOptions}.
 * @returns The {@link SegmentListModel} a list renders from.
 */
export const useSegmentList = ({
  activitySlug,
  itineraryId,
  onFailure,
  segments,
}: UseSegmentListOptions): SegmentListModel => {
  const { dispatch } = useStudioDispatch();
  // Read when a verb answers, so a callback written inline moves no verb's identity, as the
  // group verbs read it.
  const onFailureRef = useLatestRef(onFailure);

  const agentDriving = useUiStore((state) => state.agentDriving);
  const groups = useUiStore((state) => state.activeItinerary?.groups);
  // Which authoring engine, if any, owns the map. Read as the KIND so the subscription settles
  // on a string rather than on a session object that is rewritten on every routed tick.
  const editEngineKind = useUiStore((state) => selectActiveEditEngine(state)?.kind);
  const itineraryResource = useMemo<CollabResource>(
    () => ({ id: itineraryId, kind: "itineraries" }),
    [itineraryId],
  );
  const segmentSessionOpen = useUiStore((state) => state.segmentEditSession !== null);

  const liveSegments = useLiveAwareSegments(segments);

  // Who holds each locked segment, read for the whole chain in one subscription. The
  // collaboration session filters the local user's own locks out of the store, so a present
  // holder is always a PEER, which is why neither this nor a row reading it has to compare
  // against the local user to decide whether to go inert.
  const lockHolderIds = usePeerLockHolderIds(itineraryResource, "segment", segments);

  // The merge rule needs to know whether either side of a pair is spoken for, and nothing more
  // about who is speaking for it.
  const lockedSegmentIds = useMemo(() => new Set(lockHolderIds.keys()), [lockHolderIds]);

  const merges = useMemo(
    () => buildSegmentChainMerges(segments, lockedSegmentIds),
    [lockedSegmentIds, segments],
  );
  const chainEnds = useMemo(() => segmentChainEnds(segments), [segments]);
  const groupRuns = useMemo(
    () => buildSegmentGroupRuns(segments, groups ?? []),
    [groups, segments],
  );

  // Positional over the LIVE chain because that is what the list renders, but it reads only ids
  // and hands back the shared merge objects, so a live tick costs a walk of the chain and
  // allocates no model a memoised child compares by identity.
  const seams = useMemo<SegmentSeamModel[]>(
    () =>
      liveSegments.map((segment, index) => {
        const previous = liveSegments[index - 1];
        const merge = previous === undefined ? undefined : merges.byFolded.get(previous.id);

        return {
          afterSegmentId: previous?.id ?? null,
          merge: merge !== undefined && merge.intoSegmentId === segment.id ? merge : null,
        };
      }),
    [liveSegments, merges],
  );

  const insert = useCallback(
    async (afterSegmentId: string | null, mode: SegmentEditMode) => {
      const result = await dispatch("studio.itinerary.segment.insertBegin", {
        activitySlug,
        afterSegmentId,
        itineraryId,
        mode,
      });

      if (!result.ok && !isConfirmationWithheld(result)) {
        onFailureRef.current?.({ result, verb: "insert" });
      }
    },
    [activitySlug, dispatch, itineraryId, onFailureRef],
  );

  const merge = useCallback(
    async (segmentId: string) => {
      const result = await dispatch("studio.itinerary.segment.merge", { itineraryId, segmentId });

      if (!result.ok && !isConfirmationWithheld(result)) {
        onFailureRef.current?.({ result, verb: "merge" });
      }
    },
    [dispatch, itineraryId, onFailureRef],
  );

  // Reaching for a merge control names the two segments it would fuse BEFORE the click, on the
  // map as well as in the list. Emphasis is imperative rather than store state, so previewing
  // costs no re-render of the list or of any memoised row while the pointer sits on the control.
  const previewMerge = useCallback(
    (segmentIds: readonly string[] | null) => {
      void dispatch(
        "studio.itinerary.emphasis.set",
        segmentIds === null
          ? { id: itineraryId, mode: "itinerary" }
          : { ids: [...segmentIds], mode: "segments" },
      );
    },
    [dispatch, itineraryId],
  );

  const { editGroup, groupSegment, removeFromGroup } = useSegmentGroupVerbs(
    itineraryId,
    onFailureRef,
  );

  const actions = useMemo<SegmentListActions>(
    () => ({ editGroup, groupSegment, insert, merge, previewMerge, removeFromGroup }),
    [editGroup, groupSegment, insert, merge, previewMerge, removeFromGroup],
  );

  return useMemo(
    () => ({
      actions,
      agentDriving,
      chainEnds,
      groupRuns,
      isEditing: editEngineKind !== undefined,
      liveSegments,
      lockHolderIds,
      merges,
      seams,
      // A gutter is an entry point into a NEW edit, so it stands down while the co-pilot drives
      // and while a geometry session already owns the map: the same posture the add control
      // and the rows take.
      seamsEnabled: !agentDriving && !segmentSessionOpen,
    }),
    [
      actions,
      agentDriving,
      chainEnds,
      editEngineKind,
      groupRuns,
      liveSegments,
      lockHolderIds,
      merges,
      seams,
      segmentSessionOpen,
    ],
  );
};
