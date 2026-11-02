import { useCallback, useMemo, useState } from "react";

import type { UserWaypointIcon } from "@mountaya/elements/icons";
import { isConfirmationWithheld, type StudioToolInputs, type ToolResult } from "@mountaya/studio";

import { useStudioDispatch } from "./useStudioDispatch.js";

/**
 * UseWaypointRowActionsOptions say which BACKEND a row's verbs reach.
 *
 * `session: true` sends them to the in-flight create session's own draft, which lives in the
 * store and has no server identity yet. Everything else reaches the persisted tools: with an
 * itinerary id they write through, and with an empty one they reach a host's draft sink, which
 * keys on the waypoint's client id. The three destinations differ only in the tool NAME and the
 * scope, which is exactly why they belong in one place: a surface choosing between them at
 * several call sites is a surface that will eventually choose differently in one of them.
 */
export interface UseWaypointRowActionsOptions {
  /** The itinerary a persisted mutation is scoped to. Empty for a host-side draft. */
  readonly itineraryId: string;
  /** Whether the row stands for the in-flight create session's draft. */
  readonly session?: boolean | undefined;
  /** The waypoint the verbs act on. */
  readonly waypointId: string;
}

/**
 * WaypointRowVerb names the verbs whose refusal a waypoint row hands its caller.
 *
 * A closed union, so a consumer's switch over it is exhaustive. `move` is raised by the row
 * opening its move session, which the one-edit-at-a-time gate refuses while another engine is
 * armed; the others by {@link useWaypointRowActions}.
 */
export type WaypointRowVerb = "move" | "recolor" | "remove" | "rename" | "setIcon";

/** A refusal of a waypoint row's verb, and the verb it came from. */
export interface WaypointRowFailure {
  /** The refusal the bus answered. */
  readonly result: ToolResult;
  /** The verb that was refused. */
  readonly verb: WaypointRowVerb;
}

/** WaypointRowActions are the verbs of one waypoint row, and the last refusal among them. */
export interface WaypointRowActions {
  /**
   * The last refusal, naming the verb it came from, or null.
   *
   * Returned rather than raised, because where a refusal belongs on screen is a rendering
   * decision. A write the API refused, a collaborator's lock or a staged draft's save in flight
   * refuses a verb, and a delete refused so brings the marker back with nothing said unless the
   * row says it. A success clears it, and so does a withheld confirmation
   * ({@link isConfirmationWithheld}), since the verb never ran.
   */
  readonly lastFailure: WaypointRowFailure | null;
  /** Recolours the waypoint. */
  readonly recolor: (color: string) => Promise<void>;
  /** Deletes the waypoint, or cancels the create session on a draft's row. */
  readonly remove: () => Promise<void>;
  /** Renames the waypoint. A name of spaces alone dispatches nothing: the field was abandoned. */
  readonly rename: (name: string) => Promise<void>;
  /** Changes the waypoint's icon. */
  readonly setIcon: (icon: UserWaypointIcon) => Promise<void>;
}

/**
 * useWaypointRowActions is every mutation one waypoint row can dispatch, as a bundle.
 *
 * Grouped here rather than left inline in a row so a row's render path reads as layout and its
 * mutations read as a list of verbs, and so that every one of them provably goes through the
 * bus in one place. That second reason is the load-bearing one: a row reaching into a store
 * for "just this one" would bypass the schema, the capability gate and the confirmation
 * protocol, and it would bypass them invisibly.
 *
 * Each verb keeps its last refusal as `lastFailure`, as the segment row's do.
 *
 * On a create session's row, `remove` is the session's cancel: it dispatches
 * `studio.itinerary.waypoint.editCancel`, asks no confirmation and reaches no persistence.
 *
 * @returns The {@link WaypointRowActions} of the row.
 */
export const useWaypointRowActions = ({
  itineraryId,
  session = false,
  waypointId,
}: UseWaypointRowActionsOptions): WaypointRowActions => {
  const { dispatch } = useStudioDispatch();
  const [lastFailure, setLastFailure] = useState<WaypointRowFailure | null>(null);

  // Dispatch, keep a refusal, clear it on a success or a withheld confirmation. The input is
  // typed by the verb it is dispatched under, so each caller below is held to its verb.
  const reportable = useCallback(
    async <TName extends keyof StudioToolInputs & string>(
      verb: WaypointRowVerb,
      name: TName,
      input: StudioToolInputs[TName],
    ): Promise<void> => {
      const result = await dispatch(name, input);
      setLastFailure(result.ok || isConfirmationWithheld(result) ? null : { result, verb });
    },
    [dispatch],
  );

  const rename = useCallback(
    async (name: string) => {
      const trimmed = name.trim();
      // Nothing to write for an empty name: the bus re-validates the range and would refuse it,
      // and an inline field the user cleared is a field they abandoned rather than a rename.
      if (trimmed.length === 0) {
        return;
      }

      await (session
        ? reportable("rename", "studio.itinerary.waypoint.editSetName", {
            name: trimmed,
            waypointId,
          })
        : reportable("rename", "studio.itinerary.waypoint.rename", {
            itineraryId,
            name: trimmed,
            waypointId,
          }));
    },
    [itineraryId, reportable, session, waypointId],
  );

  const recolor = useCallback(
    (color: string) =>
      session
        ? reportable("recolor", "studio.itinerary.waypoint.editSetColor", { color, waypointId })
        : reportable("recolor", "studio.itinerary.waypoint.recolor", {
            color,
            itineraryId,
            waypointId,
          }),
    [itineraryId, reportable, session, waypointId],
  );

  const setIcon = useCallback(
    (icon: UserWaypointIcon) =>
      session
        ? reportable("setIcon", "studio.itinerary.waypoint.editSetIcon", { icon, waypointId })
        : reportable("setIcon", "studio.itinerary.waypoint.setIcon", {
            icon,
            itineraryId,
            waypointId,
          }),
    [itineraryId, reportable, session, waypointId],
  );

  // A create session's row has nothing saved to delete: removing it is abandoning the session,
  // which is the cancel's verb. The persisted delete would ask a reader to confirm the
  // destruction of a waypoint that never existed and send a request that names no itinerary.
  const remove = useCallback(
    () =>
      session
        ? reportable("remove", "studio.itinerary.waypoint.editCancel", {})
        : reportable("remove", "studio.itinerary.waypoint.remove", { itineraryId, waypointId }),
    [itineraryId, reportable, session, waypointId],
  );

  return useMemo(
    () => ({ lastFailure, recolor, remove, rename, setIcon }),
    [lastFailure, recolor, remove, rename, setIcon],
  );
};
