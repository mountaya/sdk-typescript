import { useCallback } from "react";

import { useLatestRef } from "@mountaya/elements-react/headless";
import type {
  StudioToolContext,
  StudioToolInputs,
  StudioToolOutputs,
  ToolResultOf,
} from "@mountaya/studio";

import { useStudioDispatchSlice } from "../providers/studio.js";
import {
  absentBusFailure,
  reportMissingBus,
  useStudioDispatchCount,
} from "./useStudioDispatchCount.js";

/**
 * StudioDispatchOverrides carry the one thing a caller can vary per dispatch.
 *
 * Named for what it does rather than as `…Options`, which in this package is reserved for a
 * HOOK's own argument type: this is an argument to the dispatch function the hook returns.
 *
 * `context` replaces the studio's own for THIS call, which is what a surface layering a seam
 * over it needs: a dialog that wants its own confirmation prompt in front of the studio's, a
 * tab strip dispatching against a context carrying the surface it just mounted. Everything else
 * (the bus, the handlers, the store) is the studio's, so the layered context is a spread of
 * the one this hook already reads rather than a second one built from nothing.
 *
 * Omitted, the studio's own context is used, which is the case every ordinary surface is in.
 */
export interface StudioDispatchOverrides {
  /** The tool context this dispatch runs on, in place of the studio's own. */
  readonly context?: StudioToolContext | undefined;
}

/**
 * StudioDispatchFn runs one of the studio's own verbs, checked against its contract.
 *
 * `TName` is a key of {@link StudioToolInputs}, so a misspelled verb is a compile error naming
 * the tools that do exist, and the payload is the tool's own INPUT shape: the pre-parse one,
 * so a field carrying a Zod default stays optional to the caller.
 *
 * It answers the `ToolResult` of that verb's data, read from {@link StudioToolOutputs}. Where the
 * verb's contract states an `output`, a caller takes a member of `result.data` after `result.ok`
 * with no narrowing of its own. A verb that answers no data reads `undefined`, and a verb whose
 * contract states no output reads `unknown`. A refusal is the `ok: false` arm under every verb.
 *
 * A stand-in written by hand, a spy in a suite or a stub of the hook, is held to the same
 * answers. One that only refuses is a `StudioDispatchFn` as written, and so are a function that
 * forwards to a bus naming {@link StudioToolOutputs} and a spy typed by the dispatch,
 * `vi.fn<StudioDispatchFn>()`, resolved with a plain `ok` or a refusal. A function whose own type
 * answers one `ok` under every verb, an arrow function or a spy built over one, is refused with
 * TS2322, since a verb that states data would read an answer with none: it is asserted where it
 * is handed over, `spy as StudioDispatchFn`. A suite that reads what a verb answered mounts
 * `StudioProvider` over `studioToolBus()` from `@mountaya/studio/testing` and takes the hook as
 * it is.
 */
export type StudioDispatchFn = <TName extends keyof StudioToolInputs & string>(
  name: TName,
  input: StudioToolInputs[TName],
  options?: StudioDispatchOverrides,
) => Promise<ToolResultOf<StudioToolOutputs, TName>>;

/**
 * UseStudioDispatch is what {@link useStudioDispatch} answers: the function that runs a verb, and
 * whether one this caller started is still running.
 */
export interface UseStudioDispatch {
  /**
   * dispatch runs a studio tool and resolves its result. It never rejects: with no studio above
   * it the answer is a refusal, and so is a rejection of a host's own bus.
   *
   * One function for the caller's life. It reads the bus and the tool context as it runs, so a
   * dispatch sent after the host rebuilt its context runs on the context that stands.
   */
  readonly dispatch: StudioDispatchFn;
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
 * useStudioDispatch is how a studio surface changes anything.
 *
 * The typed sibling of `useStudioDispatchUnsafe`, and the one a studio surface should reach for.
 * That one takes a `string` and an `unknown` because it serves a host whose tool set this package
 * cannot know; this one is bound to {@link StudioToolInputs}, which is DERIVED from the published
 * contracts, so the verb and its payload are checked, and a schema change is a compile error at
 * every call site rather than a parse failure at one of them.
 *
 * **Bound rather than augmented, deliberately.** The alternative is
 * `declare module "@mountaya/studio" { interface ToolDispatchRegistry extends
 * StudioToolInputs {} }`, which is global: a package shipping it would type-check every
 * importer's dispatch against the studio's tools whether or not they mount a studio, with no
 * way to decline. Binding the map to a hook keeps the checking exactly where the studio is, and
 * keeps it expressible in a language with no declaration merging, which matters because the
 * same contract table is what the Dart and Flutter SDKs generate from.
 *
 * The answer is bound the same way. `dispatch` reads each verb's data from
 * {@link StudioToolOutputs}, which is derived from the same contracts, whether or not the host
 * merged them into `ToolOutputRegistry`. Nothing is parsed on the way back: what the verb's
 * handler returned is what the caller reads.
 *
 * The bus and the tool context, each nullable, collapse into one function that is always
 * there: an absent provider is a structured refusal with the shape every other failure has,
 * so a component renders in a story, a unit test or a print view with no studio around it,
 * and no call site proves the bus present.
 *
 * A dispatch costs its caller no render unless `pending` is read. The count of dispatches in
 * flight lives outside React state, and reading `pending` is what asks for a render of the
 * hook's caller when the answer flips. Most callers never read it, and a list of rows each
 * holding this hook would otherwise render twice per click on any of them. Each render returns
 * a fresh object, so a memoized child handed it renders with its caller, and an effect that
 * depends on the hook names `dispatch`, which is one function for the caller's life, rather
 * than the object.
 *
 * @returns The {@link UseStudioDispatch} of this render.
 *
 * @example
 * ```tsx
 * declare const itineraryId: string;
 * declare const setError: (message: string) => void;
 *
 * const { dispatch, pending } = useStudioDispatch();
 *
 * const rename = async (name: string) => {
 *   const result = await dispatch("studio.itinerary.rename", { itineraryId, name });
 *   if (!result.ok) {
 *     setError(result.error);
 *   }
 * };
 * ```
 */
export const useStudioDispatch = (): UseStudioDispatch => {
  // The context's bus read by the studio's own maps. That is sound for every verb the studio
  // registers, whose handler is typed by the contract both maps are derived from.
  // Read at the call rather than closed over, so `dispatch` is one function for the caller's
  // life: a host that rebuilds its tool context moves no row's actions, and a dispatch sent
  // after the rebuild runs on the context that stands.
  const slice = useLatestRef(
    useStudioDispatchSlice<StudioToolContext, StudioToolInputs, StudioToolOutputs>(),
  );
  const { readPending, settle } = useStudioDispatchCount();

  const dispatch = useCallback<StudioDispatchFn>(
    async (name, input, options) => {
      const { bus, context } = slice.current;
      const target = options?.context ?? context;
      if (bus === null || target === null) {
        reportMissingBus(name);

        // A refusal carries no data, so it is the answer of every verb.
        return absentBusFailure;
      }

      return settle(name, () => bus.dispatch(target, name, input));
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
