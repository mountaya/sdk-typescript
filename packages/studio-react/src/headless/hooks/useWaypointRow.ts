import { type RefObject, useCallback, useEffect, useMemo } from "react";

import { useLatestRef } from "@mountaya/elements-react/headless";
import type { StudioPluginTarget } from "@mountaya/studio/plugins";

import { useAgentDriving } from "./useAgentDriving.js";
import { useBeginWaypointEdit } from "./useBeginWaypointEdit.js";
import { useDeferredClick } from "./useInlineRename.js";
import { useMapHoveredRow } from "./useMapHoveredRow.js";
import { useRowEmphasis } from "./useRowEmphasis.js";
import {
  useWaypointRowActions,
  type WaypointRowActions,
  type WaypointRowFailure,
} from "./useWaypointRowActions.js";

/**
 * UseWaypointRowOptions are what a waypoint row cannot derive for itself.
 *
 * The two hints are RESOLVED SENTENCES: a peer's hold can name a person, which means a directory
 * read the host owns, and a run's is static copy. Passing null for either says that state cannot
 * arise on this surface: a read-only list has no run lock, a single-player one no peers.
 *
 * `waypoint` is the saved record a move session seeds from, and its absence is what says this row
 * has no persisted geometry to move: an in-flight create and an import proposal both pass null,
 * and neither offers the verb.
 */
export interface UseWaypointRowOptions {
  /** The sentence a row shows while a run drives the studio, or null where none can. */
  readonly agentLockHint?: string | null | undefined;
  /** The itinerary the row belongs to. Undefined for a draft's row, whose id is on no tile. */
  readonly itineraryId?: string | undefined;
  /**
   * A refusal of one of the row's verbs, handed back rather than raised, with the verb it came
   * from.
   *
   * The one-edit-at-a-time gate declines a move while another engine is armed, and a write the
   * API refused, a collaborator's lock or a staged draft's save in flight declines a rename, a
   * recolour, an icon or a delete. A click that silently does nothing reads as the studio having
   * missed it. Where a refusal belongs on screen is a rendering decision, and phrasing one needs
   * the translation runtime this package does not carry, so it crosses as the result, and the
   * host words it by its verb.
   *
   * A withheld confirmation is never handed on: the verb never ran. Read when a refusal lands,
   * so a handler written inline moves none of the row's callbacks.
   */
  readonly onFailure?: ((failure: WaypointRowFailure) => void) | undefined;
  /** The sentence a row shows while a peer holds the waypoint, or null where none can. */
  readonly peerLockHint?: string | null | undefined;
  /** Routes the metadata verbs at the create session's own draft rather than at the server. */
  readonly session?: boolean | undefined;
  /** The saved record a move seeds from, or null for a row with no persisted geometry. */
  readonly waypoint?: Parameters<ReturnType<typeof useBeginWaypointEdit>>[0] | null | undefined;
  /** The waypoint the row stands for. */
  readonly waypointId: string;
}

/**
 * WaypointRowModel is everything a waypoint row is, minus the markup: its verbs, the move and
 * its cancel, the hover state and the sentence a held row speaks with.
 */
export interface WaypointRowModel<TElement extends HTMLElement = HTMLDivElement> {
  /** The row's verbs, each bound to its itinerary and waypoint. */
  readonly actions: WaypointRowActions;
  /**
   * Opens the move session, deferred so a double-click can cancel it, or undefined when this
   * row has no persisted geometry to move.
   *
   * Undefined rather than a no-op, because a caller wires it to a body click and to a menu item,
   * and both should be ABSENT rather than inert on a row where the verb does not exist.
   */
  readonly moveOnMap: (() => void) | undefined;
  /** The resolved sentence holding this row, or null when it is free. */
  readonly lockHint: string | null;
  /**
   * Cancels a move the single click scheduled, for a rename that arrived instead.
   *
   * The layout owns the double-click, so the row learns the rename opened through its
   * `onStartRename` report and cancels here: the two halves of one gesture.
   */
  readonly cancelMove: () => void;
  /**
   * Runs a body action on the same delay {@link moveOnMap} takes, so a caller that replaces what
   * a single click does inherits the rename carve-out rather than deriving it again.
   *
   * Without it, a surface wiring its own body action gets that action AND a rename on every
   * double-click, which is the exact bug the deferred move exists to prevent, brought back by
   * whoever wired the replacement.
   */
  readonly deferBodyClick: (action: () => void) => void;
  /** True while the pointer is over THIS waypoint's marker on the map. */
  readonly mapHovered: boolean;
  /**
   * What a `waypoint.menu` plugin contribution acts on, held stable.
   *
   * Memoized here rather than at the call site because the row is memoized and a list maps over
   * it: a fresh literal per render would compare unequal every time and defeat the memo on every
   * row at once.
   */
  readonly pluginTarget: StudioPluginTarget<"waypoint.menu">;
  /** The ref to hang on the row element, which the map hover scrolls into view. */
  readonly rowRef: RefObject<TElement | null>;
  /** Emphasises the waypoint's marker on the map. */
  readonly onMouseEnter: () => void;
  /** Gives the itinerary its emphasis back. */
  readonly onMouseLeave: () => void;
}

/**
 * useWaypointRow is the whole of a waypoint row that is not markup: its verbs, the move
 * session's deferred open, the hover surfaces of the row and of the map, and the sentence a
 * held row speaks with.
 *
 * **Hovering the row emphasises its marker on the map, and leaving restores the itinerary's.**
 * That pairing is the reason it lives here rather than at a call site: a row that emphasised on
 * enter and forgot to restore on leave leaves the map dimmed around one marker forever, and the
 * bug is invisible until a user moves the pointer away. A row unmounted under the pointer
 * restores it too. A row with no `itineraryId` is a draft's, whose id is on no tile: it sends
 * the map no emphasis, since one that lights nothing dims every marker.
 *
 * A peer's hold outranks a run's, because it can name a person; with neither, the row is free.
 *
 * @returns The {@link WaypointRowModel} a renderer draws from.
 */
export const useWaypointRow = <TElement extends HTMLElement = HTMLDivElement>({
  agentLockHint = null,
  itineraryId,
  onFailure,
  peerLockHint = null,
  session = false,
  waypoint = null,
  waypointId,
}: UseWaypointRowOptions): WaypointRowModel<TElement> => {
  const emphasis = useRowEmphasis({ id: waypointId, itineraryId, mode: "waypoint" });
  const agentDriving = useAgentDriving();
  const actions = useWaypointRowActions({ itineraryId: itineraryId ?? "", session, waypointId });
  const { hovered: mapHovered, rowRef } = useMapHoveredRow<TElement>("waypoint", waypointId);
  const beginWaypointEdit = useBeginWaypointEdit();
  const deferredMove = useDeferredClick();

  const lockHint = peerLockHint ?? (agentDriving && agentLockHint !== null ? agentLockHint : null);

  // A refusal of the row's verbs is handed on from an effect, because `lastFailure` is state
  // and a report during render would run again at every render the row does for anything
  // else. The handler is read through a ref, so one written inline neither re-runs the effect
  // nor moves `moveOnMap`.
  const failureRef = useLatestRef(onFailure);
  const lastFailure = actions.lastFailure;
  useEffect(() => {
    if (lastFailure !== null) {
      failureRef.current?.(lastFailure);
    }
  }, [failureRef, lastFailure]);

  // Deferred so the first click of a double-click never arms a placement the rename is about to
  // replace. `useDeferredClick`'s own cancel is what the rename calls; scheduling twice inside
  // the window replaces the pending open rather than queueing a second one.
  const moveOnMap = useCallback(() => {
    if (waypoint === null) {
      return;
    }

    deferredMove.schedule(() => {
      // Nobody awaits the begin, so a throw on its way to the dispatch is handed on as the
      // refusal it amounts to.
      void beginWaypointEdit(waypoint).then(
        (result) => {
          if (!result.ok) {
            failureRef.current?.({ result, verb: "move" });
          }
        },
        (reason: unknown) => {
          failureRef.current?.({
            result: {
              code: "internal",
              error: `The move of waypoint ${waypoint.id} could not begin: ${reason instanceof Error ? reason.message : String(reason)}`,
              ok: false,
            },
            verb: "move",
          });
        },
      );
    });
    // oxlint-disable-next-line react/exhaustive-deps -- the method is the dependency, and the object it is read off is a new one on every render.
  }, [beginWaypointEdit, deferredMove.schedule, failureRef, waypoint]);

  // The same window the move takes, exposed so a surface that puts something else on the body
  // click (opening the place's details, say) cannot forget it.
  const deferBodyClick = useCallback(
    (action: () => void) => {
      deferredMove.schedule(action);
    },
    // oxlint-disable-next-line react/exhaustive-deps -- the method is the dependency, and the object it is read off is a new one on every render.
    [deferredMove.schedule],
  );

  const pluginTarget = useMemo<StudioPluginTarget<"waypoint.menu">>(
    () => ({ itineraryId: itineraryId ?? null, waypointId }),
    [itineraryId, waypointId],
  );

  return useMemo(
    () => ({
      actions,
      cancelMove: deferredMove.cancel,
      deferBodyClick,
      lockHint,
      mapHovered,
      moveOnMap: waypoint === null ? undefined : moveOnMap,
      onMouseEnter: emphasis.emphasise,
      onMouseLeave: emphasis.restore,
      pluginTarget,
      rowRef,
    }),
    [
      actions,
      deferBodyClick,
      deferredMove.cancel,
      emphasis.emphasise,
      emphasis.restore,
      lockHint,
      mapHovered,
      moveOnMap,
      pluginTarget,
      rowRef,
      waypoint,
    ],
  );
};
