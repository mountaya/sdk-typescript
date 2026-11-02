import type { CollabDurableChange } from "@mountaya/client/events";

/**
 * What a collaboration session needs from the studio it reconciles into, and nothing more.
 *
 * The session is a PROTOCOL reader: it subscribes to a stream, coalesces bursts, and relays each
 * frame to whoever owns the local state. Typed in `@mountaya/studio`'s vocabulary, reading a
 * websocket would be a function of one product's tool registry.
 *
 * So the shapes it actually passes are declared here, structurally, and the studio's slice
 * and handlers satisfy them by having the right shape. That is what lets the studio depend on
 * the elements rather than the reverse, and it is what lets a host reconciling into their own
 * store use the same session.
 */

/**
 * COLLAB_RESOURCE_KINDS is the collections a collaboration editor session can follow.
 *
 * An `as const` tuple here and a `z.enum` over it one level up, for the reason every closed
 * vocabulary in this package is: the kind is validated exactly once, where a frame arrives
 * untrusted, and that seam belongs to whoever owns the tools.
 */
export const COLLAB_RESOURCE_KINDS = ["itineraries", "zones"] as const;

/** CollabResourceKind is the collection a collaboration editor session follows. */
export type CollabResourceKind = (typeof COLLAB_RESOURCE_KINDS)[number];

/**
 * CollabResourceRef is the `{ id, kind }` handle naming the editor session a frame belongs to.
 *
 * It scopes every receive-side collab call so a frame lands in exactly its resource's slice: an
 * itinerary snapshot never touches a zone session's roster, and vice versa.
 */
export interface CollabResourceRef {
  id: string;
  kind: CollabResourceKind;
}

/**
 * CollabApplyInput is one persisted change, in the shape the local side is asked to reconcile.
 *
 * `itineraryId` is null for a kind that has no owning itinerary, and `bustToken` is the frame's
 * stream id: durable frames always carry one, and it stays optional so a decode quirk degrades
 * to a wall-clock bust rather than a dropped reconcile.
 *
 * One input stands for every change to its entity inside the session's coalescing window, so a
 * burst reconciles once. It carries the last change's `bustToken` and its `action`, except that a
 * creation followed by updates stays `created`: a host reconciling by action hears of a new
 * entity once, as new. An entity created and deleted inside one window arrives as `deleted`, for
 * an id the host may never have held.
 */
export interface CollabApplyInput {
  action: CollabDurableChange["action"];
  bustToken?: string | undefined;
  id: CollabDurableChange["id"];
  itineraryId: string | null;
  kind: CollabDurableChange["kind"];
}

/**
 * CollabDispatch is the one method a session calls on the local side: run this tool with this
 * input, and do not wait.
 *
 * `dispatchUnsafe` rather than a typed dispatch, because a session relays frames whose tool
 * names are decided by the protocol rather than by a call site: the studio's typed surface is
 * reached through its own registry, and this seam is deliberately the untyped door beside it.
 *
 * A session reads nothing of what the method answers and never waits for it. A dispatcher that
 * throws, or answers a promise that rejects, loses that one frame and nothing else: the fault
 * reaches the program as an uncaught error on a microtask, and the session reads on. A host that
 * handles a failed apply itself catches it inside its own dispatcher.
 */
export interface CollabDispatch<TContext> {
  dispatchUnsafe(context: TContext, name: string, input: unknown): unknown;
}

/**
 * CollabTools names the LOCAL tool each kind of received frame is applied through.
 *
 * Supplied by the caller, which is the whole point of the type. A session dispatching string
 * literals spelled `studio.collab.*` would be a module whose job is reading a websocket knowing
 * one product's tool registry by name, in the package that must not know about the studio at
 * all, and that a Flutter or Swift port reimplements without one. A host reconciling a
 * collaboration stream into their OWN store would satisfy {@link CollabDispatch} and still find
 * the session calling tools they never registered.
 *
 * Keyed by what the session MEANS rather than by what a host calls it: `presenceSnapshot` is "a
 * roster arrived", and whether the tool answering that is `studio.collab.presence.snapshot` or
 * `acme.party.roster` is the host's vocabulary. `@mountaya/studio` publishes
 * `studioCollabTools` as its own answer, which is where the studio's names live.
 *
 * Exhaustive rather than partial, and required rather than defaulted: a missing entry is a frame
 * silently dropped, which is the failure a collaboration session can least afford. The edit
 * arrives for everyone else, and the one screen missing the tool simply never updates.
 */
export interface CollabTools {
  /**
   * A persisted change arrived and the local side should reconcile it. One call stands for every
   * change to the entity inside the coalescing window, as {@link CollabApplyInput} states.
   */
  readonly changeApply: string;
  /** The organization's listing changed enough that the whole grouping should refetch. */
  readonly listApply: string;
  /** A peer released a lock. */
  readonly lockClear: string;
  /** A peer took a lock. */
  readonly lockSet: string;
  /** The authoritative held-lock set arrived; replace the local map with it. */
  readonly lockSnapshot: string;
  /** A peer's in-progress geometry ended. */
  readonly peerDraftClear: string;
  /** A peer's in-progress geometry advanced. */
  readonly peerDraftSet: string;
  /** A peer selected something. */
  readonly peerSelectionSet: string;
  /** A peer disconnected. */
  readonly presenceClear: string;
  /** A peer connected. */
  readonly presenceSet: string;
  /** The authoritative roster arrived; replace the local peer set with it. */
  readonly presenceSnapshot: string;
}

/**
 * The two entries a LIST session uses, and no more.
 *
 * The org listing carries no peer state (no selection, no cursor, no lock, no draft), so asking
 * its caller for the names they would never be dispatched is asking them to invent vocabulary for
 * frames that do not arrive on that stream.
 */
export type CollabListTools = Pick<CollabTools, "changeApply" | "listApply">;

/**
 * CollabContext is the one thing a session reads out of the host's execution context rather than
 * carrying straight through to a tool: who the local user is.
 *
 * It needs it to self-filter (a presence or selection frame the local user produced must not be
 * echoed back onto their own screen), and it is read LIVE off the seam rather than captured at
 * construction, so a session built before the viewer hydrates filters correctly once it does.
 */
export interface CollabContext {
  viewer: { getUserId(): string | null };
}
