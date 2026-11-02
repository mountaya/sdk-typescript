/**
 * The one place a studio surface changes anything.
 *
 * Every action hook in this entry point dispatches through the bus: a studio verb by
 * `useStudioDispatch`, typed by its contract, and a host's verb by `useStudioDispatchUnsafe`. One
 * studio verb takes the unsafe dispatch on purpose: `useBeginWaypointEdit` hands the begin a
 * waypoint's saved icon, which is the wire's vocabulary rather than a user's, so the begin's own
 * schema answers an endpoint glyph with `invalid-input` instead of the type refusing the call.
 *
 * The bus is not layering for its own sake: a dispatch validates the input against the tool's
 * schema, checks the capability, runs the confirmation protocol for a destructive verb, and turns a
 * throw into a structured result. A hook that reached past it to mutate a store directly would skip
 * all four, and it would skip them silently.
 */

import { useCallback } from "react";

import { useLatestRef } from "@mountaya/elements-react/headless";
import type { ToolBusContext, ToolResult } from "@mountaya/studio";

import { useStudioDispatchSlice } from "../providers/studio.js";
import {
  absentBusFailure,
  reportMissingBus,
  useStudioDispatchCount,
} from "./useStudioDispatchCount.js";

/**
 * StudioDispatchUnsafeFn runs one tool by name. The input is `unknown` because a component knows
 * its own verb and the bus knows the schema; narrowing here would mean re-declaring every tool's
 * input in this package, which is the duplication the registry exists to prevent.
 */
export type StudioDispatchUnsafeFn = (name: string, input?: unknown) => Promise<ToolResult>;

/**
 * UseStudioDispatchUnsafe is what {@link useStudioDispatchUnsafe} answers: the function that runs
 * a tool by name, and whether one this caller started is still running.
 */
export interface UseStudioDispatchUnsafe {
  /**
   * dispatch runs a tool and resolves its result. It never rejects: with no studio above it the
   * answer is a refusal, said once on the console, and so is a rejection of a host's own bus.
   *
   * One function for the caller's life. It reads the bus and the tool context as it runs, so a
   * dispatch sent after the host rebuilt its context runs on the context that stands.
   */
  readonly dispatch: StudioDispatchUnsafeFn;
  /**
   * pending is true from the moment a dispatch starts until it settles.
   *
   * Counted rather than flagged, so two overlapping dispatches do not clear each other's
   * spinner: the second's completion would otherwise unset a flag the first still needs.
   *
   * Reading it is what subscribes, and the subscriber is the hook's caller: once it has been
   * read, the caller re-renders each time it flips, and a caller that never reads it (a row whose
   * handler is `void dispatch(…)`) re-renders for no dispatch at all. A child handed the object
   * may read it in its own render: that read subscribes the caller, and the caller's re-render
   * hands the child a new object. It reads the count live, so a handler reading it outside a
   * render gets the value of that moment.
   */
  readonly pending: boolean;
}

/**
 * useStudioDispatchUnsafe returns the surface's dispatch function and whether one is in flight.
 *
 * The result is RETURNED rather than thrown or swallowed, on purpose: a studio surface usually
 * wants to show the failure where the action was taken, and a hook that swallowed it would
 * leave a button that did nothing with no way to say why.
 *
 * A dispatch costs its caller no re-render unless `pending` is read, exactly as with
 * `useStudioDispatch`. The count of dispatches in flight lives outside React state, and reading
 * `pending` is what asks for a re-render of the hook's caller when the answer flips. Every row,
 * list and action hook in this entry point dispatches through one of the two and reads `dispatch`
 * alone, so a count in state would re-render each of them twice per dispatch. Each render returns a
 * fresh object, so a memoized child handed it re-renders with its caller, and an effect that
 * depends on the hook names `dispatch` rather than the object.
 *
 * @returns The {@link UseStudioDispatchUnsafe} of this render.
 */
export const useStudioDispatchUnsafe = <
  TCtx extends ToolBusContext = ToolBusContext,
>(): UseStudioDispatchUnsafe => {
  // Read at the call rather than closed over, so `dispatch` is one function for the caller's
  // life, as `useStudioDispatch`'s is.
  const slice = useLatestRef(useStudioDispatchSlice<TCtx>());
  const { readPending, settle } = useStudioDispatchCount();

  const dispatch = useCallback<StudioDispatchUnsafeFn>(
    async (name, input) => {
      const { bus, context } = slice.current;
      if (bus === null || context === null) {
        reportMissingBus(name);

        return absentBusFailure;
      }

      return settle(name, () => bus.dispatchUnsafe(context, name, input ?? {}));
    },
    [slice, settle],
  );

  // A fresh object per render. The read that subscribes may happen in a child the object was
  // handed to, and the re-render a flip causes reaches that child past `memo` only as a new prop.
  return {
    dispatch,
    get pending() {
      return readPending();
    },
  };
};
