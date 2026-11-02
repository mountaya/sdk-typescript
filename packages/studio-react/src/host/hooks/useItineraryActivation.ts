import { useEffect, useLayoutEffect, useRef } from "react";

import { useLatestRef } from "@mountaya/elements-react";
import type {
  StudioToolContext,
  StudioToolInputs,
  StudioToolOutputs,
  ToolBus,
  UiStoreApi,
} from "@mountaya/studio";
import { maybeResetCopilotOnSwitch } from "@mountaya/studio/handlers";

/** ItineraryActivationOptions are the itinerary a host states and what its activation goes through. */
interface ItineraryActivationOptions {
  /** The host's bus, read when an activation is dispatched. */
  readonly bus: ToolBus<StudioToolContext, StudioToolInputs, StudioToolOutputs>;
  /** The host's tool context, read when an activation is dispatched. */
  readonly ctx: StudioToolContext;
  /**
   * What the host's own read answers for the itinerary: its record once it has landed,
   * `undefined` while the read is in flight, and `null` where it resolved to nothing.
   */
  readonly itinerary: object | null | undefined;
  /** The itinerary the host states: an id, `null` for none open, or `undefined` for no say. */
  readonly itineraryId: string | null | undefined;
  /** The store an activation writes to, which a host may replace. */
  readonly uiStore: UiStoreApi;
}

/** ActivationStatement is the id an activation was dispatched for and the store it wrote to. */
interface ActivationStatement {
  /** The itinerary the host stated: an id, or `null` for none open. */
  readonly itineraryId: string | null;
  /** The store the activation wrote to. */
  readonly uiStore: UiStoreApi;
}

/**
 * useItineraryActivation keeps the studio's open itinerary in step with the one a host states:
 * it resets the co-pilot on a switch, and dispatches `studio.itinerary.activate` when the id
 * changes, when the store is replaced and when the itinerary's record lands. A record that
 * leaves the host's read under the id that stands dispatches nothing, so the open itinerary and
 * an edit armed on it stand until the read lands again.
 *
 * The bus and the context are read through refs. Both effects are about the itinerary: a
 * context the host builds again (a viewer that resolves, a url seam that is replaced) opens no
 * itinerary and switches none, so it resets no conversation and activates nothing a second time.
 */
export const useItineraryActivation = ({
  bus,
  ctx,
  itinerary,
  itineraryId,
  uiStore,
}: ItineraryActivationOptions): void => {
  // previousItineraryId tracks the last activated itinerary so the co-pilot reset below fires on
  // a genuine switch only. Seeded to the mount id, so a reload straight into an open co-pilot is
  // not read as a switch and its conversation restores intact.
  const previousItineraryId = useRef<string | null>(itineraryId ?? null);

  // The activation lists the store beside the itinerary, since the store is what an activation
  // writes to: one the host replaces holds no itinerary until the open one is activated into it.
  // The reset lists the id alone, since a new store under the same id is no switch.
  const busRef = useLatestRef(bus);
  const ctxRef = useLatestRef(ctx);

  // The co-pilot's thread persists across resource switches (one open chat, revealed on demand),
  // so opening a DIFFERENT itinerary resets it: otherwise the prior itinerary's conversation
  // would surface on the new one. Before paint, so the stale thread never flashes on the
  // switched-to itinerary.
  useLayoutEffect(() => {
    const next = itineraryId ?? null;
    const previous = previousItineraryId.current;
    previousItineraryId.current = next;

    maybeResetCopilotOnSwitch(ctxRef.current, previous, next);
  }, [ctxRef, itineraryId]);

  // Activation goes through the BUS rather than straight into the store, so a route mount, a
  // human click and an agent run all reach the one mutation surface.
  //
  // One effect, on two statements. It fires the moment the id changes, which is what CLEARS the
  // previous itinerary: without it, switching would leave the outgoing record on screen until
  // the incoming one finished loading. And it fires when the record lands or is read again: the
  // handler mirrors the itinerary out of the cache, so the dispatch made while the read is in
  // flight finds nothing. Two dispatches for an activation whose record arrives later,
  // deliberately, because the alternative is either a stale record or an empty studio for the
  // length of a request. An id and a record that stand in the same commit, a mount over a warm
  // cache say, are one statement and one dispatch: a second would write the store again for
  // every reader of the open itinerary.
  //
  // The record is a dependency and the id is what is dispatched. A read in flight answers
  // undefined, and one that resolved to NOTHING (an id that no longer exists, a projection that
  // narrowed it away) answers null: neither is a record to mirror, so the two are one value here
  // and a read that settles on nothing dispatches no second clear.
  //
  // A record that LEAVES is no statement either: a read that is reset or evicted under the id
  // that stands answers undefined again while the cache holds nothing for the id. The handler
  // would find nothing there, clear the slot and tear down an edit armed on the itinerary, so
  // the effect returns where the id and the store are the ones it last dispatched for and no
  // record stands. The mirrored record stays until the read lands again.
  //
  // An OMITTED id is not a cleared one. A host that states no itinerary is not driving
  // activation at all (a viewer below it activates what IT was configured with), and because
  // React runs effects child-before-parent, a dispatch from here would land after that one and
  // wipe it. `null` is how a host that IS driving says "nothing open". The statement is
  // forgotten with it: a surface below may open another itinerary meanwhile, so the id stated
  // again is dispatched again.
  const landedItinerary = itinerary ?? null;
  const dispatchedFor = useRef<ActivationStatement | null>(null);
  useEffect(() => {
    if (itineraryId === undefined) {
      dispatchedFor.current = null;

      return;
    }

    const last = dispatchedFor.current;
    if (last?.itineraryId === itineraryId && last.uiStore === uiStore && landedItinerary === null) {
      return;
    }

    dispatchedFor.current = { itineraryId, uiStore };
    void busRef.current.dispatch(ctxRef.current, "studio.itinerary.activate", { itineraryId });
  }, [busRef, ctxRef, itineraryId, landedItinerary, uiStore]);
};
