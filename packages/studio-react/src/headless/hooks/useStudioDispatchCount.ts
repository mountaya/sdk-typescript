import { useCallback, useReducer, useRef } from "react";

import type { ToolFailure } from "@mountaya/studio";

/**
 * The machine both dispatch hooks run a verb through: what a dispatch with no studio above it
 * answers and says, what a bus that rejects is answered as, and the count of dispatches in
 * flight.
 *
 * One module, because `useStudioDispatch` and `useStudioDispatchUnsafe` differ in how a verb is
 * typed and in nothing else. Written twice, the report of a missing bus stands in one of them,
 * and the rows, the lists and the edit hooks, which all dispatch through the other, refuse in
 * silence.
 */

/**
 * absentBusFailure is what a dispatch resolves to with no provider, or with a provider carrying
 * no bus.
 *
 * A refusal and no throw, with the shape a real failure has, so a caller's error handling is one
 * path. The asymmetry is between RENDERING and DISPATCHING. Rendering a studio surface with
 * nothing above it is a supported arrangement (a story, a print view, a unit test of one row),
 * and a hook that threw would end all three. Dispatching with nothing above it is never anything
 * but a misconfiguration.
 */
export const absentBusFailure: ToolFailure = {
  code: "internal",
  error: "No tool bus: mount a StudioProvider with a bus and a context to dispatch.",
  ok: false,
};

/**
 * Whether the misconfiguration above has been reported.
 *
 * The refusal carries its own fix in `result.error`, and almost nothing reads it: a row's
 * handler is `void dispatch(…)`, because a verb that reports its own failures through the
 * studio's notify seam has nothing for the caller to do. So a consumer who mounts `SegmentList`
 * with no provider, which the README offers as a standalone surface, would have a studio where
 * every click does nothing and nothing says why.
 *
 * Reported ONCE for the page, whichever hook met it. A list with no bus re-rendering through a
 * drag would otherwise write a line per row per frame, which is how a console stops being read.
 */
let reportedMissingBus = false;

/**
 * reportMissingBus writes the one console line that says a verb was dispatched with no studio
 * above it, and how to mount one.
 *
 * @param name The verb that was dispatched, named in the line.
 */
export const reportMissingBus = (name: string): void => {
  if (reportedMissingBus) {
    return;
  }

  reportedMissingBus = true;
  console.error(
    `[@mountaya/studio-react] ${name} was dispatched with no studio above it. ` +
      "Mount <MountayaStudioHost>, or <StudioProvider data={{ bus, context, store }}> for the " +
      "headless path, above this surface. Until then every verb refuses and nothing on screen " +
      "changes.",
  );
};

/**
 * rejectedDispatchFailure is the refusal a dispatch resolves to when the bus under it rejects.
 *
 * A bus this family builds never rejects: a handler that throws is answered as `internal`. A
 * host's own dispatch slice (a bridge, a scripted double) may, and both hooks state that their
 * dispatch never does, which is what a caller written `void dispatch(…)` stands on.
 *
 * @param name The verb that was dispatched.
 * @param reason What the bus rejected with.
 */
const rejectedDispatchFailure = (name: string, reason: unknown): ToolFailure => ({
  code: "internal",
  error: `${name} was rejected by the tool bus: ${reason instanceof Error ? reason.message : String(reason)}`,
  ok: false,
});

/** StudioDispatchCount is one caller's count of dispatches in flight, and how one is run. */
interface StudioDispatchCount {
  /**
   * Whether a dispatch this caller started has not settled. Reading it is what subscribes: the
   * caller re-renders each time the answer flips, and a caller that never reads it re-renders
   * for no dispatch.
   */
  readonly readPending: () => boolean;
  /**
   * Runs one dispatch through the count and resolves what the bus answered, or a refusal where
   * the bus rejected. It never rejects.
   */
  readonly settle: <TResult>(
    name: string,
    run: () => Promise<TResult>,
  ) => Promise<TResult | ToolFailure>;
}

/**
 * useStudioDispatchCount counts the dispatches its caller has in flight, outside React state.
 *
 * Counted, so two overlapping dispatches do not clear each other's spinner. Outside state,
 * because most callers never ask: a count in state would re-render every one of them at each
 * start and each settle, and a list of rows each holding a dispatch hook would re-render twice
 * per click on any of them.
 */
export const useStudioDispatchCount = (): StudioDispatchCount => {
  // The dispatches this caller started that have not settled.
  const inFlight = useRef(0);
  // Whether a render of this caller has read the flag, which is what asks for the re-render
  // when it flips. Once set it stays set: a caller that reads the flag in some renders and not
  // others still needs the one that shows it to be current.
  const readsPending = useRef(false);
  const [, flipped] = useReducer((renders: number) => renders + 1, 0);

  // Re-renders a reader of the flag when the count crosses zero, the one change the flag shows.
  const counted = useCallback((step: 1 | -1) => {
    const before = inFlight.current;
    inFlight.current = before + step;
    if (readsPending.current && (before === 0 || inFlight.current === 0)) {
      flipped();
    }
  }, []);

  const settle = useCallback(
    async <TResult>(name: string, run: () => Promise<TResult>): Promise<TResult | ToolFailure> => {
      counted(1);
      try {
        return await run();
      } catch (reason) {
        return rejectedDispatchFailure(name, reason);
      } finally {
        counted(-1);
      }
    },
    [counted],
  );

  const readPending = useCallback(() => {
    readsPending.current = true;

    return inFlight.current > 0;
  }, []);

  return { readPending, settle };
};
