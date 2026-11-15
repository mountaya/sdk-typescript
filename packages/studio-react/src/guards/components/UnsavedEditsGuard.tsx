import { type ReactElement, useEffect, useRef, useState } from "react";

import { useLatestRef } from "@mountaya/elements-react/headless";
import {
  type StudioToolContext,
  selectActiveDraftSession,
  selectUnsavedWork,
  type ToolResult,
  type UiStore,
} from "@mountaya/studio";
import { isStudioOwnNavigation } from "@mountaya/studio/seams";

import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useStudioFailureAlert } from "../../headless/hooks/useStudioFailureAlert.js";
import { useUiStoreApi } from "../../headless/hooks/useUiStore.js";
import { useStudioNavigationBlock } from "../../headless/providers/navigationBlocker.js";
import { useStudioToolContext } from "../../headless/providers/studio.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { ConfirmModal } from "../../modals/components/ConfirmModal.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["actions", "editor"] as const;

/** The draft-staging surface whose draft a held departure would drop, or null for none. */
type StagedSurface = "import" | "suggest";

/**
 * stagedSurfaceOf reads which surface shows a staged draft, or null while none does: the draft
 * that answers for the editor, by `selectActiveDraftSession`'s rule.
 */
const stagedSurfaceOf = (state: UiStore): StagedSurface | null => {
  const session = selectActiveDraftSession(state);
  if (session === null) {
    return null;
  }

  return session === state.importSession ? "import" : "suggest";
};

/**
 * holdsWork reads whether leaving now would drop work, by the one condition every prompt of the
 * studio asks on (`selectUnsavedWork`): a change to a segment, a waypoint or a zone not saved, a
 * form holding what the reader typed, or a staged draft. An edit opened and left untouched holds
 * none.
 */
const holdsWork = (state: UiStore): boolean => selectUnsavedWork(state);

/**
 * The departure the host's router holds, the staged surface it was held over, if any, and whether
 * that surface's discard verb asks the reader itself through the host's confirm gate.
 */
interface HeldDeparture {
  readonly blocked: boolean;
  readonly staged: StagedSurface | null;
  readonly surfaceAsks: boolean;
}

/** The departure no router holds. */
const notHeld: HeldDeparture = { blocked: false, staged: null, surfaceAsks: false };

/** What settles a held departure, read at the moment it settles. */
interface DepartureSettle {
  readonly dispatch: ReturnType<typeof useStudioDispatch>["dispatch"];
  /** Marks the discard as out, or as settled, so the guard's Discard is held meanwhile. */
  readonly pending: (out: boolean) => void;
  readonly proceed: () => void;
  /** Reports a refused discard on the shared alert; a withheld confirmation reports nothing. */
  readonly refused: (result: ToolResult) => void;
  readonly reset: () => void;
}

/**
 * sendDiscard sends the discard a held departure answers to: `staged`'s own discard verb, or the
 * cross-family `studio.edit.discardActive` over an armed edit alone. The departure goes through on
 * the verb's success and is reset on a refusal, which is reported on the shared alert. The
 * dispatch never rejects: a host's bus that rejects answers a refusal, so the reader stays where
 * they are and is told.
 */
const sendDiscard = (
  settleRef: { readonly current: DepartureSettle },
  staged: StagedSurface | null,
): void => {
  const settle = settleRef.current;
  const discarded =
    staged === "import"
      ? settle.dispatch("studio.itinerary.import.discard", {})
      : staged === "suggest"
        ? settle.dispatch("studio.itinerary.suggest.discard", {})
        : settle.dispatch("studio.edit.discardActive", {});
  settle.pending(true);
  void discarded
    .then((result) => {
      if (result.ok) {
        settleRef.current.proceed();
        return;
      }

      settleRef.current.reset();
      settleRef.current.refused(result);
    })
    .finally(() => settleRef.current.pending(false));
};

/**
 * UnsavedEditsGuard asks before the reader leaves work they have not saved: a segment, waypoint or
 * zone changed and not saved, a form holding what the reader typed, or a draft staged on the
 * import or suggest surface. An edit opened and left untouched is no work, and leaving it asks
 * nothing. It states both departures to useStudioNavigationBlock, on that one condition: the
 * in-app navigation the host's router holds, and the browser's close-tab prompt the studio wires
 * itself, so the two never disagree.
 *
 * Both gates read the LIVE store through `uiStore.getState()` rather than a rendered snapshot, so
 * a tool that tears its session down and navigates in one synchronous step (the sidenav back
 * button, its confirm, then the return to the list) is already seen as holding nothing when the
 * blocker evaluates, and the router prompt never fires a second time on top of the back button's
 * own.
 *
 * A held departure asks one question, in the shared `editor.unsavedEdits.*` words:
 * - Over a staged draft, the surface's own discard verb (`studio.itinerary.import.discard` or
 *   `studio.itinerary.suggest.discard`) ends the session, its draft and any edit armed on it with
 *   it. Under a tool context with a `confirm` gate the verb asks the question itself; under one
 *   with none the guard raises its own confirmation and sends the verb on Discard. The navigation
 *   proceeds on that verb's success and is reset on any refusal. A reader who kept the draft is
 *   told nothing; any other refusal (its commit is out) is said on the shared alert through
 *   `useStudioFailureAlert`, led by `editor.unsavedEdits.leaveRefused`.
 * - Over unsaved work in an edit alone, the guard raises its own confirmation. Discard routes
 *   through the cross-family `studio.edit.discardActive` verb, which tears down whichever session
 *   is armed before the route flips, and a refusal of it holds the departure as above.
 *
 * While the guard's own discard is out its Discard spins and takes no second press. A host's bus
 * that rejects reaches the guard as a refusal (see {@link useStudioDispatch}), which resets the
 * departure and is said on the shared alert like any other.
 *
 * The guard's confirmation is the destructive {@link ConfirmModal} (red confirm, warning glyph), in
 * the family-neutral `editor.unsavedEdits.*` words, so leaving a segment, waypoint or zone edit,
 * or a staged draft, reads identically. "Continue editing" resets the blocker, so the navigation
 * aborts. A tab close never opens it: the browser asks through its own prompt.
 *
 * The in-app gate holds only a navigation that truly LEAVES: what leaving is, is the studio's
 * rule (`isStudioOwnNavigation`), so a same-route write of the map's live state or of the
 * co-pilot panel refines the current view and is never held. The close-tab gate holds whenever
 * work stands: a tab close has no same-route exemption.
 */
export const UnsavedEditsGuard = (): ReactElement => {
  const { dispatch } = useStudioDispatch();
  const reportFailure = useStudioFailureAlert();
  const words = useStudioScopedStrings(SECTIONS);
  const uiStore = useUiStoreApi();
  const gated = useStudioToolContext<StudioToolContext>().confirm !== undefined;

  const { blocked, proceed, reset } = useStudioNavigationBlock({
    blockUnload: () => holdsWork(uiStore.getState()),
    shouldBlock: (attempt) => holdsWork(uiStore.getState()) && !isStudioOwnNavigation(attempt),
  });

  // Which question a hold asks is fixed as the hold begins, from the live store: a discard that
  // ends the staged session must not reopen the guard's own dialog before the route proceeds.
  const [held, setHeld] = useState<HeldDeparture>(notHeld);
  if (held.blocked !== blocked) {
    const staged = blocked ? stagedSurfaceOf(uiStore.getState()) : null;
    setHeld(blocked ? { blocked, staged, surfaceAsks: staged !== null && gated } : notHeld);
  }

  // Whether the guard's own discard is out: its Discard is held until the verb answers, so a
  // second press sends nothing a second time.
  const [discarding, setDiscarding] = useState(false);
  const discardingRef = useRef(false);
  const pending = (out: boolean) => {
    discardingRef.current = out;
    setDiscarding(out);
  };

  const refused = (result: ToolResult) =>
    reportFailure(result, words.editor.unsavedEdits.leaveRefused);
  const settleRef = useLatestRef({ dispatch, pending, proceed, refused, reset });
  // The hold the staged surface's discard was sent for, so a remounted effect sends none again.
  const sentFor = useRef<HeldDeparture | null>(null);

  useEffect(() => {
    if (!held.surfaceAsks || held.staged === null || sentFor.current === held) {
      return;
    }

    sentFor.current = held;
    sendDiscard(settleRef, held.staged);
  }, [held, settleRef]);

  // Discard sends the held departure's discard once: a press while one is out sends nothing.
  const onDiscard = () => {
    if (discardingRef.current) {
      return;
    }

    sendDiscard(settleRef, held.staged);
  };

  return (
    <ConfirmModal
      body={words.editor.unsavedEdits.body}
      cancelLabel={words.editor.unsavedEdits.continue}
      closeLabel={words.actions.close}
      confirmLabel={words.editor.unsavedEdits.discard}
      loading={discarding}
      onCancel={reset}
      onConfirm={onDiscard}
      opened={blocked && held.blocked && !held.surfaceAsks}
      title={words.editor.unsavedEdits.title}
    />
  );
};
