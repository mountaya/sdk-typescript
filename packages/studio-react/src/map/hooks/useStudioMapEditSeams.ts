import { useMemo } from "react";

import type { MountayaMapOptions } from "@mountaya/elements";
import type { MapClient } from "@mountaya/elements/editor";
import type {
  StudioCache,
  StudioPersistence,
  StudioToolInputs,
  StudioToolOutputs,
  ToolBusContext,
  ToolBusDispatch,
  ToolFailure,
  UiStoreApi,
} from "@mountaya/studio";

import { useStudioContext } from "../../headless/providers/studio.js";
import { missingSeam } from "../../internal/rules/missingSeam.js";

/**
 * StudioMapContext is the execution context these hooks dispatch with, named by what they
 * READ off it rather than by whose context it happens to be.
 *
 * Every member is a published type: the UI store they subscribe to, the map client one of them
 * reads a viewport from, the persistence seam another routes through (and reads `tiled` off, to
 * know whether the tiles carry what the reader just wrote), and the confirm gate inherited from
 * {@link ToolBusContext}. A host's own context (the `StudioToolContext` it builds, which carries
 * a good deal more) satisfies this structurally, so nothing has to be threaded or adapted to use
 * these hooks.
 *
 * Declared here rather than in `@mountaya/studio`'s contract, deliberately. A context is the one
 * part of a bus that is irreducibly the host's, and naming a studio-shaped one in the contract
 * would publish a promise about a host's context that the bus itself does not make. Reading the
 * members structurally costs a consumer nothing and commits the contract to nothing.
 */
export interface StudioMapContext extends ToolBusContext {
  readonly api?:
    | {
        readonly cache: StudioCache;
        readonly client: MountayaMapOptions["client"];
        /**
         * Read for one fact and one only: `tiled`, which decides whether an open itinerary is drawn
         * by the vector tiles or has to be painted out of the store. See `useStudioPreviewSync`.
         */
        readonly persistence: StudioPersistence;
      }
    | undefined;
  readonly map: MapClient | null;
  readonly ui: UiStoreApi;
}

/**
 * StudioMapSeams is the pair every map hook needs: the bus to dispatch through and the context
 * to dispatch with.
 *
 * `Map` is in the name because `StudioSeams` names the thing it most sounds like:
 * `@mountaya/studio`'s host contract, every capability the studio takes from its host (the
 * clock, the storage, the formatters, the file sink and the rest). The `behavior.seams` prop
 * takes a partial of that contract, never this pair, so a shared name would hand a consumer
 * typing an override the wrong type and a type error several frames from the import.
 *
 * The bus names {@link StudioToolOutputs} beside the inputs, so a dispatch by name answers the
 * verb's own `data` and a hook reads a member off it after `result.ok` with no narrowing of its
 * own.
 */
export interface StudioMapSeams {
  /** The bus the hooks dispatch through. Its dispatch never rejects. */
  bus: ToolBusDispatch<StudioMapContext, StudioToolInputs, StudioToolOutputs>;
  /** The tool context the hooks dispatch with. */
  context: StudioMapContext;
}

/**
 * useStudioMapEditSeams reads the bus and the tool context off the PUBLISHED studio context.
 *
 * Its name is its own: `useStudioMapSeams`, published from the headless entry, answers the host's
 * `StudioSeams`, another thing altogether.
 *
 * The hooks in this directory need no host-specific React context for these two: the provider
 * the studio already mounts is `@mountaya/studio-react/headless`'s own, wired with the same bus
 * and the same context, so reading through it is what lets these hooks live in a package
 * without carrying a host.
 *
 * The bus answered never rejects: a host's bus that rejects is answered as an `internal` refusal,
 * since the hooks here dispatch and await nothing.
 *
 * The other adjustment is the narrowing away from null. `useStudioContext` answers null for both
 * rather than throwing, which is the right contract for a package a consumer may mount
 * partially. These hooks are not that case: every one is mounted by the studio's own map,
 * inside the provider, so a null bus here is a wiring bug, not a surface that legitimately has
 * none. Narrowing once keeps that failure loud and leaves one place to soften if a consumer
 * ever needs an inert answer.
 *
 * The bus is the DISPATCH SLICE and nothing wider, which is what the provider's prop already
 * carries. Every hook in this directory calls exactly `dispatch` and `dispatchUnsafe`, and the
 * helpers they hand it to read no member past those two, so nothing here needs a whole
 * `ToolBus`: a consumer supplies the slice from whatever bus it holds.
 */
export const useStudioMapEditSeams = (): StudioMapSeams => {
  const { bus: slice, context } = useStudioContext<StudioMapContext, StudioToolInputs>();
  // The provider types its bus by the inputs alone. An outputs map is a way of reading a dispatch
  // slice and no part of its identity, so the same slice is read here by the studio's own, as
  // `useStudioDispatch` reads it. It is held once per slice, so a hook's effects that list the
  // bus run again only when the host hands another.
  const bus = useMemo(() => (slice ? heldDispatch(slice) : null), [slice]);
  if (!bus || !context) {
    throw missingSeam("the studio map hooks", { component: "MountayaStudioHost" });
  }

  return { bus, context };
};

/**
 * rejectedDispatch is the refusal a dispatch through the map's seams answers when the host's bus
 * under it rejects.
 */
const rejectedDispatch = (name: string, reason: unknown): ToolFailure => ({
  code: "internal",
  error: `${name} was rejected by the tool bus: ${reason instanceof Error ? reason.message : String(reason)}`,
  ok: false,
});

/**
 * heldDispatch answers a slice whose dispatch never rejects. A bus this family builds never does,
 * and a host's own may; the map hooks dispatch and await nothing, so a rejection left as it is
 * would reach the page as an unhandled one. It is answered as an `internal` refusal instead,
 * which names the verb and the reason.
 */
const heldDispatch = (
  slice: ToolBusDispatch<StudioMapContext, StudioToolInputs, StudioToolOutputs>,
): StudioMapSeams["bus"] => ({
  dispatch: (ctx, name, input) => {
    try {
      return Promise.resolve(slice.dispatch(ctx, name, input)).catch((reason: unknown) =>
        rejectedDispatch(name, reason),
      );
    } catch (reason) {
      return Promise.resolve(rejectedDispatch(name, reason));
    }
  },
  dispatchUnsafe: (ctx, name, input) => {
    try {
      return Promise.resolve(slice.dispatchUnsafe(ctx, name, input)).catch((reason: unknown) =>
        rejectedDispatch(name, reason),
      );
    } catch (reason) {
      return Promise.resolve(rejectedDispatch(name, reason));
    }
  },
});

/**
 * PeerDraftSink is the one thing an editing hook asks of a collaboration session: somewhere to
 * push the shape currently under the cursor, so a colleague sees it move.
 *
 * One method, structurally, rather than the host's whole session type. These hooks broadcast
 * and never subscribe (the receive side is the collab provider's own business), so naming the
 * full session here would make a hook depend on a lifecycle it does not participate in.
 */
export interface PeerDraftSink {
  sendDraft: (entity: { id: string; kind: "segment" | "zone" }, draft: unknown) => void;
}
