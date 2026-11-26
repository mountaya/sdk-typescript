/**
 * Following one resource's collaboration stream for as long as a surface is open.
 *
 * The engine subscribes to an itinerary's or a zone's frames, applies each one by dispatching a
 * LOCAL tool through the caller's own bus (so peers, locks and drafts reach a store through
 * the same single mutation surface a human uses), resumes after a drop, and drops the echoes of
 * the local user's own signals.
 *
 * **It is not the agent session wearing a different name, and the two are deliberately not one
 * engine.** The shared halves already are shared: `@mountaya/client/events` publishes the
 * reader, the frame decoding and the event types, and both draw the wait before a reopen through
 * `reconnectDelayMs` (`stream/rules/reconnectSchedule.ts`). What is left is policy, and the
 * policies disagree because one has a person waiting on it and the other does not: see the
 * paragraph in `agent/engines/session.ts`, which states both sides. In short: this one's ceiling
 * doubles to 15 seconds with no attempt limit and it reconnects a productive stream immediately,
 * because a collaboration feed is background; that one's doubles to 8 seconds and it stops after
 * six tries, or two minutes of opens answered 503, because a run nobody can revive must not keep
 * re-opening a stream.
 */

import type { CollabChangeKind, CollabEntity, CollabSelectionRef } from "@mountaya/client";
import type {
  CollabDurableChange,
  CollabEvent,
  CollabSignal,
  CollabSignalResult,
  CollabStreamHandlers,
  CollabSubscribeOptions,
  CollabTransport,
} from "@mountaya/client/events";

import { retryAfterMsOf, statusOf } from "../../agent/rules/errorStatus.js";
import { MountayaElementsForbiddenError } from "../../errors/rules/errors.js";
import { surfaceFault } from "../../rules/listeners.js";
import {
  type ReconnectSchedule,
  reconnectDelayMs,
  retryAfterDelayMs,
} from "../../stream/rules/reconnectSchedule.js";
import type {
  CollabApplyInput,
  CollabContext,
  CollabDispatch,
  CollabListTools,
  CollabResourceRef,
  CollabTools,
} from "../rules/dispatch.js";
import { TrailingThrottle } from "./trailingThrottle.js";

/**
 * CHANGE_COALESCE_MS is the window a burst of durable changes to the same entity
 * is collapsed over: rapid `*.changed` frames (a drag that commits many revisions,
 * a neighbour cascade) settle into one reconciling apply carrying the latest
 * frame's bust token, so the UI refetches once rather than per intermediate
 * change.
 */
const CHANGE_COALESCE_MS = 200;

/**
 * SELECTION_THROTTLE_MS is the trailing cadence a peer's own selection changes are
 * announced at: slow enough to not flood the signal endpoint, fast enough that a
 * peer's highlight tracks the local user closely.
 */
const SELECTION_THROTTLE_MS = 150;

/**
 * LIVE_SEGMENT_THROTTLE_MS is the trailing cadence in-progress segment geometry is
 * broadcast at while the local user drags an edit, so a peer's live preview advances at
 * the same smoothness the local editor renders it.
 *
 * It is exported because it has a consumer: `SegmentDraftEngine` in `@mountaya/studio/engines`
 * paces a segment edit's live-segment writes at it by default, and the two are one decision seen
 * from either end of the wire. The engine IMPORTS this constant, and `@mountaya/studio-react/map`
 * republishes it beside `useStudioSegmentEditing`, rather than either declaring a second 60: this
 * entry is renderer-free, so both packages can reach it, which is what makes the cadence one
 * number instead of a parity test over two.
 */
export const LIVE_SEGMENT_THROTTLE_MS = 60;

/**
 * COLLAB_RECONNECT_BASE_MS is the ceiling of the collaboration feed's wait after the first attempt
 * that made no progress: one that failed to connect, or connected and delivered nothing beyond
 * the frames an open begins with (the {@link OPENING_SNAPSHOTS}, then the member's own arrival
 * where the stream is their first). A stream that made progress reconnects with no wait, so a
 * healthy feed that the API or a proxy cycles resumes promptly.
 */
const COLLAB_RECONNECT_BASE_MS = 500;

/**
 * RECONNECT_MAX_MS caps the doubling ceiling, so a persistently-unreachable endpoint is retried
 * at a steady cadence rather than an ever-growing one.
 */
const RECONNECT_MAX_MS = 15_000;

/**
 * reconnectSchedule is the feed's numbers for {@link reconnectDelayMs}: a wait drawn from zero to
 * a ceiling that starts at {@link COLLAB_RECONNECT_BASE_MS} and doubles to
 * {@link RECONNECT_MAX_MS}.
 */
const reconnectSchedule: ReconnectSchedule = {
  baseMs: COLLAB_RECONNECT_BASE_MS,
  maxMs: RECONNECT_MAX_MS,
};

/**
 * releaseRetrySchedule is the wait before a lock release that failed is asked again: a draw from
 * zero to a ceiling that starts at one second and doubles to thirty. The editor stream keeps a
 * lock its member holds alive for as long as it stays open, so a release that is not asked again
 * leaves the lock held, refusing every peer's write and every publish, until the member closes
 * the page.
 */
const releaseRetrySchedule: ReconnectSchedule = { baseMs: 1_000, maxMs: 30_000 };

/**
 * unsettledFailure reports whether a lock signal that failed left its outcome open: it found no
 * answer (a dropped socket, a timeout) or met a fault of the server's (a 5xx, a 408, a 429). A
 * release that failed so may not have let the lock go, and is worth asking again. An acquire that
 * failed so may have taken it: the API can take a lock and fail to answer, and the client repeats
 * a signal whose answer was lost. Any other refusal settled the signal: a release refused so says
 * the lock is no longer the member's to give back (a 403 for a member who lost the write role,
 * whose locks the API released with it, among them), and an acquire refused so took nothing.
 */
const unsettledFailure = (error: unknown): boolean => {
  const status = statusOf(error);

  return status === undefined || status >= 500 || status === 408 || status === 429;
};

/** lockKey names a lock by the entity it holds, as a snapshot and a release both name it. */
const lockKey = (entity: Pick<CollabEntity, "id" | "kind">): string =>
  `${entity.kind}:${entity.id}`;

/**
 * ReleasedLock is a lock a {@link CollabEngine} gave back, kept until a lock snapshot settles it:
 * the entity it names, and the watch its latest release left under.
 *
 * The watch is what lets a snapshot that still lists the lock be read. A snapshot names the
 * member and not the connection, and the one frame that says another of the member's connections
 * took the lock since is that connection's `lock.acquired`, which the stream carries and never
 * replays: a reopen delivers none of those sent while no read was open. The session mints a watch
 * at the first lock snapshot of each open and keeps it until the next open begins. A release that
 * left under the watch the session still keeps has had every such frame read since, so a
 * snapshot that lists its lock shows a re-stamp that crossed the release, and the release is asked
 * again. One that left under no watch, or under one an open since ended, may have missed the
 * frame, so the snapshot cannot tell the re-stamp from another tab's edit, and the lock is
 * forgotten rather than taken from that tab.
 */
interface ReleasedLock {
  readonly entity: CollabEntity;
  /** The watch the latest release of the lock left under, or null where it left under none. */
  watch: number | null;
}

/**
 * OwedEcho counts the `lock.acquired` frames a {@link CollabEngine}'s own acquires of one entity
 * are still owed.
 *
 * The API stamps every lock it grants onto the stream as a `lock.acquired` naming the member, and
 * publishes it before it answers the acquire. The frame and the answer travel different paths
 * that nothing orders, so the frame can arrive after the lock has been given back, and read as
 * another tab's acquire it would stop the release of a lock the stream keeps re-stamping. So an
 * acquire owes a frame from the moment it is sent, and a frame that arrives for the entity while
 * one is owed is taken as the session's own.
 *
 * A frame that never comes would leave a debt that reads the next tab's acquire as the session's
 * own. So an acquire refused pays its debt as it is answered. A new open pays every debt but those
 * of the acquires still on the wire, since a frame sent while no read was open is never delivered.
 * And a debt goes once {@link OWED_ECHO_SNAPSHOTS} lock snapshots have been read while the session
 * neither holds nor asks for the lock.
 */
interface OwedEcho {
  /** The acquires of the entity still on the wire, each of which may yet be stamped. */
  asking: number;
  /** The frames owed. */
  frames: number;
  /** The lock snapshots seen since the session last held or asked for the lock. */
  snapshots: number;
}

/**
 * OWED_ECHO_SNAPSHOTS is the lock snapshot an owed `lock.acquired` is forgotten at, counted from
 * the first that is read with its lock given back. The second rather than the first: the stream
 * writes its snapshots on a clock of its own, which nothing orders against the frame, so one
 * snapshot can overtake a frame that is still coming, and two are a whole snapshot interval apart.
 */
const OWED_ECHO_SNAPSHOTS = 2;

/**
 * OPENING_SNAPSHOTS are the frames the editor stream writes to a connection as it opens: one
 * roster and one lock snapshot.
 *
 * Every open delivers them, so they show that a stream opened and nothing about whether it stays
 * up. Counted as progress, they would have a stream that sends the pair and drops, on every open,
 * reopen with no wait for as long as whatever drops it keeps doing so. The contract re-writes both
 * down the same connection every few seconds, so a second one of a kind is progress, as every
 * other frame is.
 */
const OPENING_SNAPSHOTS: readonly CollabEvent["type"][] = ["presence.snapshot", "lock.snapshot"];

/**
 * CollabEngineConfig wires an editor collaboration session to the tool bus and its
 * execution context, the injectable transport, and the resource (an itinerary or a
 * zone) whose stream it follows. Every received frame is applied by dispatching a
 * LOCAL tool through the bus, named by the caller's own dispatch table (the same single
 * mutation surface humans and the agent use), so the session touches no store, map, or
 * query cache directly. `ctx.viewer.getUserId()` supplies the local user id the session
 * drops the echoes of the user's own signals by; it is read live at each frame, so a
 * session built before the viewer hydrates still self-filters correctly once it does. The
 * member whose own `presence.join` shows no progress of the stream is the user the session token
 * the stream was opened with names, and the viewer's only where the client is not told that user.
 */
export interface CollabEngineConfig<TContext extends CollabContext = CollabContext> {
  /**
   * The dispatch surface every inbound frame is applied through.
   *
   * The narrow slice rather than the whole bus, because that is all a session uses: it
   * dispatches the tools named in {@link CollabEngineConfig.tools} and reads nothing else. A
   * concrete bus satisfies it, and so does a host handing down the dispatch half alone, which
   * is what the studio's own provider carries.
   */
  bus: CollabDispatch<TContext>;
  /**
   * Whether the local user may send signals into the resource's session: a member holding a write
   * role (owner, admin or contributor) in the organization that owns it, as the API grants it.
   * The API refuses every signal of a member who only watches with a 403, a selection and a draft
   * as much as a lock, so while this answers false the session sends none: a selection or a draft
   * announced, a draft cleared and a lock given back are dropped, and a lock asked for rejects
   * without asking, with a `MountayaElementsForbiddenError` that stands in for the API's 403. The
   * stream is read either way.
   *
   * Read before every send and never kept, so a role that changes while the resource is open
   * takes effect at the next signal. A signal already on its way when the role is lost is refused
   * by the API and dropped as any failed signal is, and a refused edit signal still reaches
   * {@link CollabEngineConfig.onEditRefused}. A throw from it is read as false, and reaches the
   * program as an uncaught error on a microtask.
   *
   * Omitted, every signal is sent, and the API's refusal of one is dropped.
   */
  canEdit?: (() => boolean) | undefined;
  ctx: TContext;
  /**
   * Called once with the failure that stopped the session, when the stream failed in a way a
   * reconnect cannot change.
   *
   * A terminal failure stops the loop rather than reconnecting into the same answer forever:
   * a 400, 401, 402, 403 or 404 on the open, a credential the client refuses before it, a
   * producer that never ends a frame. Stopping silently would leave a surface that looks live
   * and never updates, with nothing to say why; this is where a host learns it and decides
   * what to show. A transient drop never reaches it: the session recovers from those alone.
   *
   * The API re-checks an open stream's access as it runs, and ends the stream of a member who
   * lost it: one removed from the resource's organization, or whose organization's agreement
   * stopped including the product. A stream the API ends is closed like any other, so the
   * session reconnects, and it is the reopen, answered 402, 403 or 404, that reaches this
   * callback. The session's stream has stopped by then and is not reopened: following the
   * resource again, once the member's access returns, is a new session.
   *
   * A stream also ends with the credential it was opened with: when the session token it
   * carried expires, or the key is revoked. The session reopens it at once, with the token the
   * client holds then and from the last change it read, so the feed goes on with nothing
   * missed. A reopen answered 401 means the credential is gone, and it is that 401 which reaches
   * this callback. A stream the API cannot keep delivering (`interrupted`: the reader fell behind,
   * or the subscription was lost) is reopened at once in the same way, with the token already
   * held, and reaches nothing here either.
   *
   * A throw from it reaches the program as an uncaught error on a microtask.
   */
  onError?: ((error: unknown) => void) | undefined;
  /**
   * Called when the API refuses one of the local user's edit signals with a 403: a lock taken or
   * given back, or a draft announced or cleared, with the failure and the entity the signal
   * named. It says the user holds no write role on the resource any more.
   *
   * The stream is not stopped. A member who loses the write role keeps watching, and the API
   * releases their locks and clears their drafts for the peers, as `lock.released` and
   * `draft.clear` frames this session drops as the local user's own. So this is where a host
   * learns that the edit in progress cannot be saved: it closes it, says why, and reads the
   * member's roles again.
   *
   * Told once for a run of refusals, and again only after an edit signal of this session is
   * accepted in between, so a draft announced on every frame of a drag reports one loss rather
   * than one per frame. A lock taken still rejects to its own caller, which is told the refusal
   * either way. A refusal with any other status, a contention included, never reaches it.
   *
   * A throw from it reaches the program as an uncaught error on a microtask.
   */
  onEditRefused?: ((error: unknown, entity: CollabEntity) => void) | undefined;
  resource: CollabResourceRef;
  /**
   * The local tool each received frame is applied through.
   *
   * Required, because the alternative is a default spelled in this package's source, and a
   * default naming one product's tools would put `studio.collab.*` literals in a websocket
   * reader. `@mountaya/studio` publishes `studioCollabTools` for a host driving the
   * studio's own bus.
   */
  tools: CollabTools;
  /**
   * The reader of the resource's stream: usually `createCollabTransport` from
   * `@mountaya/client/events`, which gives up an open that never answers and a stream gone silent
   * as connection errors. A transport of your own bounds both waits the same way: the session
   * waits as long as `subscribe` says nothing.
   */
  transport: CollabTransport;
}

/**
 * CollabListEngineConfig wires the org-list collaboration session. It names the
 * TARGET organization explicitly, so the API authorizes the caller's membership in
 * the named organization rather than inferring one, and exposes no upstream helpers:
 * the list surface has no selection, lock, or draft to announce.
 */
export interface CollabListEngineConfig<TContext extends CollabContext = CollabContext> {
  /** The dispatch surface, as {@link CollabEngineConfig.bus}. */
  bus: CollabDispatch<TContext>;
  ctx: TContext;
  /** The failure that stopped the session, as {@link CollabEngineConfig.onError}. */
  onError?: ((error: unknown) => void) | undefined;
  organizationId: string;
  /** The two tools a list stream reaches, as {@link CollabEngineConfig.tools}. */
  tools: CollabListTools;
  /** The reader of the organization's list stream, as {@link CollabEngineConfig.transport}. */
  transport: CollabTransport;
}

/**
 * itineraryLessKinds are the change kinds that hang off an organization rather than
 * off an itinerary: a zone and a collection. The API sends the nil uuid in
 * `itinerary_id` for both, so the translation below drops it to null rather than
 * forwarding a zero id the tool would scope a refetch to.
 */
const itineraryLessKinds: ReadonlySet<CollabChangeKind> = new Set<CollabChangeKind>([
  "collection",
  "zone",
]);

/**
 * changeApplyInput translates a durable `*.changed` wire frame into the change-apply
 * tool's camelCase input. A zone and a collection are organization-scoped rather than
 * itinerary-scoped, so their itinerary id is dropped to null; every other kind
 * carries the owning itinerary through for the tool's grouped invalidation. The
 * frame's stream id rides along as the tile bust token (durable frames always
 * carry one; the parameter stays optional so a decode quirk degrades to a
 * wall-clock bust rather than a dropped reconcile).
 */
const changeApplyInput = (event: CollabDurableChange, bustToken?: string): CollabApplyInput => ({
  action: event.action,
  bustToken,
  id: event.id,
  itineraryId: itineraryLessKinds.has(event.kind) ? null : event.itinerary_id,
  kind: event.kind,
});

/**
 * foldChange answers the one apply that stands for two changes to an entity inside a coalescing
 * window: the later one, which carries the newest bust token (durable frames arrive in ascending
 * revision order), under its own action, except that a creation followed by an update stays a
 * creation. A host reconciling by action then hears that the entity is new, where the later
 * frame alone would ask it to update an id it has never held.
 */
const foldChange = (pending: CollabApplyInput, next: CollabApplyInput): CollabApplyInput =>
  pending.action === "created" && next.action === "updated" ? { ...next, action: "created" } : next;

/**
 * dispatchContained runs one local tool through the host's dispatcher, without waiting, and
 * contains whatever the dispatcher does with it.
 *
 * The seam answers `unknown`: the studio's bus answers a structured result and never rejects,
 * and a host reconciling into a store of its own may throw, or answer a promise that rejects.
 * Either loses that one frame, and the fault is handed to {@link surfaceFault}: it is a defect of
 * the host's own dispatcher, and it reaches the program as one while the session reads on. There
 * is no result to post back the way an agent tool call has one, and a durable change leaves from
 * the coalescer's timer, where a throw would unwind the timer and a rejection go unhandled.
 */
const dispatchContained = <TContext extends CollabContext>(
  bus: CollabDispatch<TContext>,
  ctx: TContext,
  name: string,
  input: unknown,
): void => {
  try {
    void Promise.resolve(bus.dispatchUnsafe(ctx, name, input)).catch(surfaceFault);
  } catch (fault) {
    // A dispatcher that throws where it would answer is the same fault a turn sooner.
    surfaceFault(fault);
  }
};

/**
 * CollabDraftPayload is the open JSON object a draft signal carries, taken off the contract's
 * own draft-update member rather than restated.
 */
type CollabDraftPayload = Extract<CollabSignal, { type: "draft.update" }>["draft"];

/**
 * CollabEditSignal is a signal that names an entity being edited: a lock taken or given back, a
 * draft announced or cleared. The API refuses every signal of a member who holds no write role
 * with a 403, a selection or a cursor as much as these, and these are the ones whose refusal says
 * an edit in progress cannot be saved, so a host hears of it.
 */
type CollabEditSignal = Extract<
  CollabSignal,
  { type: "draft.clear" | "draft.update" | "lock.acquire" | "lock.release" }
>;

/**
 * toEpochMs converts a presence frame's `connected_at` into the epoch-milliseconds number the
 * presence tools expect.
 *
 * It takes a `Date` because the frame decoder decodes one: the contract declares `connected_at`
 * an instant on the presence events, and the decoder decodes each event's declared instants.
 * An absent or invalid timestamp falls back to the current time, so a peer is recorded as
 * connected rather than dropped over a timestamp quirk: the frame is required to carry one, and
 * the fallback is what keeps a producer's quirk from costing a member their roster entry.
 */
const toEpochMs = (connectedAt: Date | undefined): number => {
  const parsed = connectedAt?.getTime();

  return parsed !== undefined && !Number.isNaN(parsed) ? parsed : Date.now();
};

/** CollabSnapshotEvent is a frame that states a whole set at once: the roster, or the held locks. */
type CollabSnapshotEvent = Extract<CollabEvent, { type: "lock.snapshot" | "presence.snapshot" }>;

/**
 * CollabReconnectEvent is the frame the API ends a stream with when the credential it was opened
 * with ends, or when it cannot keep delivering the stream (`interrupted`). It names no member and
 * changes nothing: the read it ends is what it says, and the client's transport closes that read
 * as `reconnect` rather than handing the frame on.
 */
type CollabReconnectEvent = Extract<CollabEvent, { type: "reconnect" }>;

/**
 * CollabPeerEvent is a frame carrying one member's transient state: every frame that is neither
 * a durable change, a snapshot nor the end of the stream's credential. Stated by exclusion, so a
 * kind the contract gains is one of these until it is given a family of its own.
 */
type CollabPeerEvent = Exclude<
  CollabEvent,
  CollabDurableChange | CollabReconnectEvent | CollabSnapshotEvent
>;

/**
 * isDurableChange reports whether a frame is a durable `*.changed` event (as opposed
 * to an ephemeral presence, selection, cursor, lock or draft frame). The durable frames are
 * the only ones the change coalescer handles and the only ones that advance the resume
 * cursor.
 */
const isDurableChange = (event: CollabEvent): event is CollabDurableChange =>
  event.type === "itinerary.changed" ||
  event.type === "segment.changed" ||
  event.type === "waypoint.changed" ||
  event.type === "zone.changed" ||
  event.type === "collection.changed";

/**
 * sleep resolves after `ms`, or immediately once `signal` aborts, so a backoff wait
 * never outlives the session's disposal: the pending timer is cleared on abort
 * rather than firing into a torn-down session.
 */
const sleep = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise<void>((resolve) => {
    if (signal.aborted) {
      resolve();

      return;
    }

    const onAbort = (): void => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });

/**
 * Coalescer collapses a burst of updates keyed by an entity into a single trailing
 * dispatch per key. Each push folds into the key's pending value and arms a timer that
 * flushes it after the window. It is the mechanism that turns many rapid `*.changed` frames
 * for one entity into one reconciling apply.
 *
 * `fold` answers the value a key holds once `next` joins the `pending` one. Without one the
 * last push stands alone, which is right for a value that carries nothing (the list engine's
 * invalidation).
 */
class Coalescer<T> {
  private readonly pending = new Map<string, T>();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(
    private readonly delayMs: number,
    private readonly flush: (value: T) => void,
    private readonly fold: (pending: T, next: T) => T = (_pending, next) => next,
  ) {}

  /**
   * push folds the value into the key's pending one and arms a single flush timer for it,
   * so a continuing burst keeps folding into the value without resetting the window.
   */
  push(key: string, value: T): void {
    const pending = this.pending.get(key);
    this.pending.set(key, pending === undefined ? value : this.fold(pending, value));
    if (!this.timers.has(key)) {
      this.timers.set(
        key,
        setTimeout(() => this.fire(key), this.delayMs),
      );
    }
  }

  /**
   * cancel drops every armed timer and pending value, so a disposed session leaves
   * no coalesced dispatch to fire after teardown.
   */
  cancel(): void {
    for (const timer of this.timers.values()) {
      clearTimeout(timer);
    }

    this.timers.clear();
    this.pending.clear();
  }

  private fire(key: string): void {
    this.timers.delete(key);
    const value = this.pending.get(key);
    this.pending.delete(key);
    if (value !== undefined) {
      this.flush(value);
    }
  }
}

/**
 * StreamLoopConfig wires a StreamLoop to one collaboration stream: how to open it
 * (subscribe, taking the resume/abort options) and what to do with each decoded
 * frame. Both the editor and org-list sessions build one, differing only in which
 * transport subscribe they bind and how they route a frame.
 */
interface StreamLoopConfig {
  /**
   * Whether a frame is the arrival of the session's own member: the `presence.join` the editor
   * stream broadcasts as a member's first stream opens, which reaches that stream as it reaches
   * every other. It follows the {@link OPENING_SNAPSHOTS} on such an open and shows what they
   * show, that the stream opened, so the loop reads no progress in it. Omitted, no frame is one:
   * on the list stream every `presence.join` is progress.
   *
   * `member` is the user the stream is read as, the one the session token the open was made with
   * names, as the transport tells it as the open is answered, and undefined where the client is
   * not told that user.
   */
  isOwnArrival?: ((event: CollabEvent, member: string | undefined) => boolean) | undefined;
  /** Told once, with the failure, when a terminal fault stops the loop. */
  onError?: ((error: unknown) => void) | undefined;
  onFrame: (event: CollabEvent, frameId?: string) => void;
  /**
   * Told as each attempt opens, before its subscribe: whatever the stream carried before it, the
   * frames no read was there to deliver included, is behind the session by then.
   */
  onOpen?: (() => void) | undefined;
  subscribe: (handlers: CollabStreamHandlers, options: CollabSubscribeOptions) => () => void;
}

/**
 * StreamAttempt is the outcome of one open of a collaboration stream: whether it
 * made progress, delivering a frame beyond the {@link OPENING_SNAPSHOTS} and the member's own
 * arrival (so the loop chooses a prompt reconnect over a backoff), whether it ended with the
 * credential it was opened with (`reconnect`, which the loop follows at once whatever the attempt
 * delivered), and whether it failed terminally (a fault a reconnect cannot recover, so the loop
 * stops instead of reconnecting). The transport decides which faults are terminal and which
 * closes end with the credential, and a terminal attempt carries the failure so the loop can
 * surface it.
 */
type StreamAttempt =
  | { progressed: boolean; reconnect: boolean; terminal: false; waitMs?: number | undefined }
  | { error: unknown; progressed: boolean; terminal: true };

/**
 * StreamLoop keeps one collaboration stream open for the life of a session, reconnecting when it
 * drops. A collaboration stream has no terminal event, so a close or a TRANSIENT fault is a
 * candidate for a resume: the loop reconnects from the last durable frame's id, promptly after an
 * attempt that made progress, and otherwise after the jittered wait {@link reconnectDelayMs} draws
 * on the feed's {@link reconnectSchedule}, so a dead endpoint is not hammered. A 500 on the open is
 * transient like any 5xx, and is bounded by that wait, and so is a stream the client's own reader
 * gives up as gone silent. A stream that ended with the credential it was opened with, or that
 * the API could not keep delivering (the transport closes either as `reconnect`: the API said
 * so, or the session token it carried has expired), is no drop: the loop reopens it at once, with
 * the token the client holds then and the last event id, and the count of opens without progress
 * starts again, as it does after progress. A 401 on that reopen is terminal like any 4xx but a 429. A 429 names its wait in
 * `Retry-After`, and the next open waits it out in place of the schedule's draw, with up to a
 * second drawn above it ({@link retryAfterDelayMs}): the bound on the streams one member or one
 * address holds open answers the same until one of them ends, and answers every reader it refused
 * in one window the same seconds. A 503 that names its wait is waited out the same way: the API
 * answers one, naming a second, while a stream's events cannot be reached for a moment, and the
 * reopen resumes from the last event id with nothing missed. A TERMINAL fault (one a reconnect
 * cannot recover, as the transport classifies it) is the exception: the loop disposes itself
 * rather than retry forever. Every attempt's stream is released as the attempt ends, before
 * anything reopens. dispose() trips the abort that both closes the open stream and wakes any
 * pending backoff wait.
 */
class StreamLoop {
  private disposed = false;
  // The last position the stream named, sent back as Last-Event-ID so a reconnect resumes
  // after it rather than replaying the whole durable history. A frame advances it only as a
  // durable change (consume gates on isDurableChange), so a spuriously-numbered ephemeral frame
  // never moves it; a record that names a position and carries no frame moves it too, and an
  // empty `id:` clears it.
  private lastEventId: string | undefined;
  // Aborts a pending backoff wait on dispose so a torn-down loop never wakes to
  // reconnect. Tripped once, by dispose().
  private readonly lifecycle = new AbortController();
  // Aborts the currently-open stream. Replaced each reconnect, tripped by dispose().
  private streamAbort: AbortController | null = null;
  // Unsubscribes from the open stream. The abort tears a live fetch down; this stops
  // the callback delivery (and the scripted drain, which has no fetch). A settle
  // inside consume clears it; dispose() calls it explicitly.
  private unsubscribe: (() => void) | null = null;
  // Set by the first start(): the loop holds one stream's handles, so it runs once.
  private started = false;

  constructor(private readonly config: StreamLoopConfig) {}

  /**
   * start opens the stream and runs the reconnect loop until dispose(). The
   * returned work is fire-and-forget: the loop reacts to frames through the
   * configured onFrame and never resolves to the caller.
   *
   * A second call is a no-op, and so is one after dispose(). A second loop would overwrite the
   * handles of the first, and dispose() would then release the second stream alone.
   */
  start(): void {
    if (this.started || this.disposed) {
      return;
    }

    this.started = true;
    void this.run();
  }

  /**
   * dispose stops the loop and tears the open stream down: it aborts the lifecycle
   * (waking any backoff wait), then aborts the open stream and unsubscribes so a
   * parked read is released. Idempotent.
   */
  dispose(): void {
    if (this.disposed) {
      return;
    }

    this.disposed = true;
    this.lifecycle.abort();
    this.teardownStream();
  }

  /**
   * teardownStream releases the open stream from both sides: it captures the
   * unsubscribe BEFORE aborting (the abort's settle nulls the field, so capturing
   * first keeps the scripted drain's teardown reachable), aborts the live fetch,
   * then unsubscribes. The release runs once whichever path reaches it first, the
   * settle or this call. Idempotent.
   */
  private teardownStream(): void {
    const unsubscribe = this.unsubscribe;
    this.unsubscribe = null;
    this.streamAbort?.abort();
    unsubscribe?.();
  }

  private async run(): Promise<void> {
    // The consecutive attempts that made no progress, which sets the ceiling of the next wait.
    // An attempt that made progress resets it.
    let failures = 0;
    // The wait the last refusal named (the `Retry-After` of a 429 or a 503), which the next open
    // waits out in place of the schedule's draw: a reopen sooner meets the same answer, a 429's
    // counted against the same bound, and one later waits for nothing. Undefined where it named
    // none; a wait of zero seconds is named, and the draw above it is then the whole wait.
    let named: number | undefined;
    while (!this.disposed) {
      if (failures > 0 || named !== undefined) {
        const wait =
          named === undefined
            ? reconnectDelayMs(failures, reconnectSchedule)
            : retryAfterDelayMs(named);
        await sleep(wait, this.lifecycle.signal);
        if (this.disposed) {
          return;
        }
      }

      const abort = new AbortController();
      this.streamAbort = abort;

      const attempt = await this.consume(abort.signal);
      if (this.disposed || abort.signal.aborted) {
        return;
      }

      // A terminal failure will keep failing the same way, so stop the loop rather
      // than reconnect forever: dispose tears the open stream down and no further
      // reconnect runs. And say why, once: a loop that stopped silently leaves a surface
      // that looks live and never updates.
      if (attempt.terminal) {
        this.dispose();
        // The host's sink is called from a loop nothing awaits, so its own fault is surfaced
        // rather than left to reject that loop unhandled.
        try {
          this.config.onError?.(attempt.error);
        } catch (fault) {
          surfaceFault(fault);
        }

        return;
      }

      // A stream that made progress reconnects with no wait (a healthy feed the API or a
      // proxy cycles), and so does one that ended with its credential, whatever it delivered:
      // the reopen carries the token the client holds now, and the count starts again. One that
      // failed, or delivered only the frames an open begins with, waits a jittered draw below a
      // ceiling that doubles, so a dead endpoint is retried at a cadence.
      failures = attempt.progressed || attempt.reconnect ? 0 : failures + 1;
      named = attempt.waitMs;
    }
  }

  /**
   * consume opens one read of the stream and resolves a {@link StreamAttempt}:
   * whether it made progress (so run() chooses a prompt reconnect over a backoff)
   * and whether it failed terminally (so run() stops the loop). It bridges the
   * transport's callbacks to a single promise: onFrame records each DURABLE frame's
   * id as the resume position and routes it; onClose and a transient onError settle
   * the attempt for a reconnect, a close as `reconnect` marking it as the end of the stream's
   * credential, a terminal onError settles it to stop the loop, and so does a
   * subscribe that throws; a dispose abort settles it on its own since the transport fires no
   * callback on a deliberate abort.
   *
   * However the attempt settles, its stream is released as it does, and its listener
   * comes off the attempt's signal. A transport reports a failure through onError with
   * nothing obliging it to have let its connection go first, and each attempt left
   * holding one is a socket: on HTTP/1.1 six of them hold the whole per-origin pool,
   * and every request beside them stalls.
   */
  private consume(signal: AbortSignal): Promise<StreamAttempt> {
    return new Promise<StreamAttempt>((resolve) => {
      let progressed = false;
      // The handlers and the abort can fire after a settle (a body close racing an
      // abort); this guard makes the first outcome win and drops the rest, so the
      // promise settles exactly once.
      let settled = false;
      // The snapshots this open has yet to deliver; see OPENING_SNAPSHOTS.
      const opening = new Set(OPENING_SNAPSHOTS);
      // The user this open reads the stream as, as the transport tells it once the open is
      // answered; see StreamLoopConfig.isOwnArrival.
      let member: string | undefined;
      // What the transport's subscribe returned for this attempt, until it is called.
      let handle: (() => void) | undefined;

      // Releases this attempt's stream once, however many paths reach for it: the settle, a
      // dispose, or both.
      const release = (): void => {
        const pending = handle;
        handle = undefined;
        pending?.();
      };

      // `failure` is present exactly when the attempt failed terminally, carrying what failed;
      // `reconnect` says the stream ended with the credential it was opened with; `waitMs` is the
      // wait a refusal named, the `Retry-After` of a 429 or a 503, which the next open waits out.
      const finish = (
        failure?: { readonly error: unknown },
        reconnect = false,
        waitMs?: number,
      ): void => {
        if (settled) {
          return;
        }

        settled = true;
        signal.removeEventListener("abort", onAbort);
        if (this.unsubscribe === release) {
          this.unsubscribe = null;
        }

        release();
        resolve(
          failure === undefined
            ? { progressed, reconnect, terminal: false, waitMs }
            : { error: failure.error, progressed, terminal: true },
        );
      };

      // A deliberate abort (dispose) fires no transport callback, so settle here.
      // run() reads abort.signal.aborted and returns, so progress is moot.
      const onAbort = (): void => finish();

      if (signal.aborted) {
        finish();

        return;
      }

      signal.addEventListener("abort", onAbort, { once: true });

      const handlers: CollabStreamHandlers = {
        onClose: (reason) => finish(undefined, reason === "reconnect"),
        // A transient error settles the attempt like a close: run() reopens at once after an
        // attempt that made progress and after a wait otherwise. A terminal error settles it
        // carrying the failure, so run() stops the loop and surfaces it. A transient stream
        // drop is background noise the session recovers from silently.
        onError: (error, options) =>
          options?.terminal === true
            ? finish({ error })
            : finish(undefined, false, retryAfterMsOf(error)),
        onFrame: (frame) => {
          if (settled) {
            return;
          }

          // The first of each opening snapshot says nothing about the stream staying up, and
          // neither does the member's own arrival; any other frame, a second snapshot of a kind
          // included, does.
          if (!opening.delete(frame.event.type) && !this.isOwnArrival(frame.event, member)) {
            progressed = true;
          }

          // Only a durable change advances the resume cursor. Gating on the decoded
          // event (not merely on the presence of a frame id) is defense-in-depth:
          // the API is expected never to number an ephemeral frame, but a
          // spuriously-numbered one must not move the cursor past unread durable
          // history. The frame is still routed below; it just does not resume from.
          if (frame.id && isDurableChange(frame.event)) {
            this.lastEventId = frame.id;
          }

          try {
            this.config.onFrame(frame.event, frame.id === "" ? undefined : frame.id);
          } catch {
            // A frame the session cannot apply (a snapshot with no roster in it, a lock frame
            // naming no entity) is dropped, and the stream reads on, as the bus drops a change
            // its tool refuses. Thrown on, it would end the read: the transport reports the
            // throw as the read failing, and the reopen replays the snapshot that opens every
            // read, so one frame a producer keeps sending would cost every frame behind it.
          }
        },
        // A record that names a position and carries no event moves the cursor too. No frame
        // carries that position, so there is no event for the gate above to read, and none that
        // could be an ephemeral one. A settled attempt's report is stale, like its frames.
        onLastEventId: (lastEventId) => {
          if (!settled) {
            this.lastEventId = lastEventId;
          }
        },
        onOpen: (open) => {
          if (!settled) {
            member = open.userId;
          }
        },
        // A frame the transport skips, a kind this build does not know or data it cannot read, is
        // none of those every open begins with, so the stream delivered something past them.
        onSkippedFrame: () => {
          if (!settled) {
            progressed = true;
          }
        },
      };

      this.config.onOpen?.();
      try {
        handle = this.config.subscribe(handlers, {
          lastEventId: this.lastEventId,
          signal,
        });
      } catch (error) {
        // A subscribe that throws opened nothing and would throw the same way on every
        // reopen, so the attempt settles as a terminal failure. Thrown on, it would reject
        // run()'s own promise, which nothing awaits, and the loop would stop with no word.
        finish({ error });

        return;
      }

      // An attempt the transport settled from inside subscribe itself (a credential it refused
      // before the open) settled before its release existed, so it is released here.
      if (settled) {
        release();

        return;
      }

      this.unsubscribe = release;
    });
  }

  /**
   * isOwnArrival asks the session whether a frame is its own member's arrival
   * ({@link StreamLoopConfig.isOwnArrival}), and reads an answer that throws as yes: a frame the
   * session cannot attribute is no evidence that the stream stays up. Thrown on, the fault would
   * reach the transport as the subscriber's own, which ends the stream for good, where the same
   * fault met as the frame is applied loses that frame alone.
   */
  private isOwnArrival(event: CollabEvent, member: string | undefined): boolean {
    try {
      return this.config.isOwnArrival?.(event, member) === true;
    } catch {
      return true;
    }
  }
}

/**
 * CollabEngine is the editor collaboration session for one resource (an itinerary
 * or a zone). start() opens the resource's event stream and keeps it open
 * (reconnecting on drop), applying every received frame by dispatching a LOCAL
 * tool through the bus, named by the caller's own {@link CollabTools} table: a durable change is
 * coalesced then reconciled through `changeApply`; a peer's
 * presence, selection, lock or draft is
 * reflected through the matching peer tool (an echo of the local user's own signal
 * is dropped), and a peer's cursor is read and applied through no tool. The upstream helpers
 * announce the local user's own transient state, paced so a high-frequency source (a dragged
 * geometry) never floods the signal endpoint. The bus is the sole mutation surface: the session itself touches no
 * store, map, or cache.
 *
 * A studio host passes `studioCollabTools` from `@mountaya/studio` as `tools` and its bus as
 * `bus`; a host reconciling into a store of its own names its own tools.
 *
 * @example
 * ```ts
 * import type { Mountaya } from "@mountaya/client";
 * import { createCollabTransport } from "@mountaya/client/events";
 * import { CollabEngine, type CollabDispatch, type CollabTools } from "@mountaya/elements/collab";
 *
 * declare const mountaya: Mountaya;
 * declare const tools: CollabTools;
 * declare const apply: (name: string, input: unknown) => void;
 *
 * const bus: CollabDispatch<{ viewer: { getUserId(): string | null } }> = {
 *   dispatchUnsafe: (_context, name, input) => apply(name, input),
 * };
 *
 * const session = new CollabEngine({
 *   bus,
 *   ctx: { viewer: { getUserId: () => "user_123" } },
 *   onError: (error) => console.error("The collaboration stream stopped.", error),
 *   resource: { id: "itinerary_123", kind: "itineraries" },
 *   tools,
 *   transport: createCollabTransport(mountaya.transport),
 * });
 *
 * session.start();
 * // On the way out:
 * session.dispose();
 * ```
 */
export class CollabEngine {
  private readonly changeCoalescer: Coalescer<CollabApplyInput>;
  private readonly draftThrottle: TrailingThrottle<{ draft: unknown; entity: CollabEntity }>;
  private readonly loop: StreamLoop;
  private readonly selectionThrottle: TrailingThrottle<CollabSelectionRef | null>;
  // The draft updates sent and not yet answered. A clear leaves only once each has been, since
  // two requests in flight at once are answered in whatever order the network delivers them.
  private readonly draftUpdatesInFlight = new Set<Promise<void>>();
  // The last clear asked for, until it is answered, whether it is still waiting to leave or on
  // the wire: a draft update sent after it waits for it in turn.
  private draftClearInFlight: Promise<void> | null = null;
  // Set by dispose(): a sender called after it is a no-op, and no draft update leaves after it,
  // whenever it was sent.
  private disposed = false;
  // Whether the latest edit signal to settle was refused for want of the write role, so a burst
  // of refusals reports one loss: an accepted edit signal clears it.
  private editRefused = false;
  // The locks this session holds, or has asked for and not yet been answered on, by lockKey.
  private readonly heldLocks = new Set<string>();
  // The locks this session gave back that no lock snapshot has yet settled, answered or not, by
  // lockKey: a stream that re-stamps a lock after its release keeps it held, and a snapshot is
  // where that shows. releaseLock says what settles one.
  private readonly releasedLocks = new Map<string, ReleasedLock>();
  // The locks a release is on the wire for, asked by releaseLock or by a retry, by lockKey.
  private readonly releasesInFlight = new Set<string>();
  // The locks a retry loop runs for, one loop per lock.
  private readonly releaseRetries = new Set<string>();
  // The `lock.acquired` frames this session's own acquires are still owed, by lockKey.
  private readonly owedEchoes = new Map<string, OwedEcho>();
  // The watch over the stream's `lock.acquired` frames (ReleasedLock): minted at the first lock
  // snapshot of each open, and null from the moment an open begins until that snapshot.
  private lockWatch: number | null = null;
  // The last watch minted, so each is new.
  private lockWatches = 0;
  // Aborted by dispose(), which wakes every release retry's wait so none outlives the session.
  private readonly lifecycle = new AbortController();

  constructor(private readonly config: CollabEngineConfig) {
    this.changeCoalescer = new Coalescer(
      CHANGE_COALESCE_MS,
      (input) => this.dispatch(this.config.tools.changeApply, input),
      foldChange,
    );
    this.selectionThrottle = new TrailingThrottle(SELECTION_THROTTLE_MS, (selection) => {
      void this.postSignal({ selection, type: "selection" });
    });
    this.draftThrottle = new TrailingThrottle(LIVE_SEGMENT_THROTTLE_MS, ({ draft, entity }) =>
      // A draft is whatever the editing surface is holding mid-gesture (a GeoJSON geometry,
      // a live segment), and the server relays it verbatim, so the contract spells it as an
      // open JSON object. The assertion is where those two meet: every value passed here is
      // one, and TypeScript refuses the assignment only because an interface carries no
      // implicit index signature. Validating it would mean this package deciding what a draft
      // may be, which is the one thing neither end of the relay knows.
      this.postDraftUpdate({ draft: draft as CollabDraftPayload, entity, type: "draft.update" }),
    );
    this.loop = new StreamLoop({
      // The member the stream is read as is the user its session token names, and the viewer's
      // only where the client is not told that user: the API sends the join of the member the
      // token names, whoever the viewer says is signed in.
      isOwnArrival: (event, member) =>
        event.type === "presence.join" &&
        event.user_id === (member ?? this.config.ctx.viewer.getUserId()),
      onError: (error) => this.config.onError?.(error),
      onFrame: (event, frameId) => this.applyFrame(event, frameId),
      onOpen: () => this.beginOpen(),
      subscribe: (handlers, options) =>
        this.config.transport.subscribeEditor(this.config.resource, handlers, options),
    });
  }

  /**
   * start opens the editor stream and keeps it open until dispose(). One engine follows one
   * stream: a second call, or one after dispose(), is a no-op.
   */
  start(): void {
    this.loop.start();
  }

  /**
   * dispose tears the stream down and drops every pending coalesced or throttled send, so
   * leaving the resource leaks no connection. No draft update leaves after it, one still waiting
   * on a clear included.
   *
   * A clear asked for before dispose still leaves, once the draft updates sent before it are
   * answered: a clear only removes a draft at peers, and dropping it would leave them the phantom
   * draft {@link clearDraft} exists to prevent.
   *
   * {@link sendSelection}, {@link sendDraft} and {@link clearDraft} called
   * after it send nothing and arm no timer: a signal sent then would announce a member who left.
   */
  dispose(): void {
    this.disposed = true;
    this.lifecycle.abort();
    this.loop.dispose();
    this.changeCoalescer.cancel();
    this.selectionThrottle.cancel();
    this.draftThrottle.cancel();
  }

  /**
   * sendSelection announces the local user's selection (or its clearing, with
   * null), trailing-throttled so a rapid re-selection sends only the settled target. Nothing is
   * sent while {@link CollabEngineConfig.canEdit} answers false when the selection is due.
   */
  sendSelection(selection: CollabSelectionRef | null): void {
    if (this.disposed) {
      return;
    }

    this.selectionThrottle.push(selection);
  }

  /**
   * sendDraft announces the local user's in-progress (uncommitted) geometry for an
   * entity, trailing-throttled at the live-segment cadence so a peer's preview
   * advances smoothly without flooding the endpoint. The throttle is single-slot: a
   * second entity's draft pushed within the window would replace the first. That is
   * correct only because the local user edits one entity at a time (the tool layer's
   * `guardEditBegin` enforces the one-edit-at-a-time invariant), so a refactor that
   * relaxed that mutual exclusion would have to key this throttle per entity.
   */
  sendDraft(entity: CollabEntity, draft: unknown): void {
    if (this.disposed) {
      return;
    }

    this.draftThrottle.push({ draft, entity });
  }

  /**
   * clearDraft announces that the local user's live draft for an entity is gone (an
   * edit committed or cancelled). It drops any draft update still parked in the
   * throttle first, and leaves only once every draft update already sent has been
   * answered, so a stale update can never land after the clear and resurrect a
   * phantom draft for peers: one no later signal removes while its author stays
   * connected. With nothing unanswered before it, it leaves at once.
   *
   * A draft update sent after the clear leaves only once the clear has been answered, whether
   * the clear left at once or is still waiting, so the clear never wipes the draft of the edit
   * after it. Best-effort, like the other transient senders: a draft signal that failed holds
   * nothing back.
   */
  clearDraft(entity: CollabEntity): void {
    if (this.disposed) {
      return;
    }

    this.draftThrottle.cancel();

    const signal: CollabSignal = { entity, type: "draft.clear" };
    const earlier = [...this.draftUpdatesInFlight];
    if (this.draftClearInFlight !== null) {
      earlier.push(this.draftClearInFlight);
    }

    const cleared =
      earlier.length === 0
        ? this.postSignal(signal)
        : Promise.all(earlier).then(() => this.postSignal(signal));
    this.draftClearInFlight = cleared;
    void cleared.then(() => {
      if (this.draftClearInFlight === cleared) {
        this.draftClearInFlight = null;
      }
    });
  }

  /**
   * acquireLock asks the API to grant the local user the entity's soft-lock. It
   * resolves acquired when the lock is the local user's to take, and not-acquired
   * (carrying the id of the peer holding it, when the 409 named one) on a genuine
   * contention.
   *
   * It REJECTS on anything else, and that is the whole point. Swallowing the throw
   * into `{ acquired: false }` would collapse unrelated outcomes onto one answer: a
   * 400 on a malformed or unauthenticated write, a 403, a 404, a 500, a 504, and a
   * dropped socket would all arrive as "not acquired, no holder", which the caller can
   * only report as contention: a lone editor told that somebody else is editing their
   * itinerary, and on the add-segment path (where the lock is taken on a uuid minted a
   * microsecond earlier) a sentence that can never be true.
   * A failure that names itself is a failure somebody can fix; a failure disguised as
   * a peer is one nobody can even look for.
   *
   * A rejection that settles nothing (no answer came, or the server failed: a 5xx, a 408, a 429)
   * may still have left the lock taken, since the API can take a lock and lose its answer. Nobody
   * edits under it, so the session gives it back in the background as it gives back a lock whose
   * release failed ({@link releaseLock}), and the caller hears the rejection all the same.
   *
   * @throws {MountayaElementsForbiddenError} Before anything is sent, while
   *   {@link CollabEngineConfig.canEdit} answers false: the API refuses every signal of a member
   *   who only watches with a 403, which this stands in for.
   */
  async acquireLock(
    entity: CollabEntity,
  ): Promise<{ acquired: boolean; holderId?: string | undefined }> {
    // Asked of a member who only watches, it is refused here rather than sent: the API refuses
    // every signal of such a member, and a lock asked for answers a caller who waits on it, so
    // the refusal names itself rather than reading as a contention. Its class is the one a caller
    // reads as a refused permission, as it reads the API's 403 for the same lock.
    if (!this.maySignal()) {
      throw new MountayaElementsForbiddenError(
        `CollabEngine.acquireLock: the local user holds no write role on ${this.config.resource.kind} ` +
          `${this.config.resource.id}, as canEdit answers, so no lock on ${entity.kind} ${entity.id} ` +
          "is asked for: the API refuses every signal of a member who only watches. Begin an edit " +
          "only where canEdit answers true, and read the member's roles again where it should.",
      );
    }

    // Armed again: a release of the same lock still waiting to be asked again stops, since the
    // lock is wanted. It is put back where the API does not answer, as the lock may still be held.
    const key = lockKey(entity);
    const givenBack = this.releasedLocks.get(key);
    this.heldLocks.add(key);
    this.releasedLocks.delete(key);
    // Owed from the send rather than the answer: the frame is published first, and usually
    // arrives first.
    this.oweEcho(key);

    let result: CollabSignalResult;
    try {
      result = await this.sendEditSignal({ entity, type: "lock.acquire" });
    } catch (error) {
      this.heldLocks.delete(key);
      // A failure that settles nothing may have left the lock taken, and the frame its grant
      // stamps owed; it is given back as a failed release is. Any other took nothing, and leaves
      // a lock that was being given back to the release it was under.
      const unsettled = unsettledFailure(error);
      this.answerEcho(key, unsettled);
      const record: ReleasedLock | undefined =
        givenBack ?? (unsettled ? { entity, watch: null } : undefined);
      if (record !== undefined && !this.releasedLocks.has(key)) {
        this.releasedLocks.set(key, record);
        this.retryRelease(key, entity, false, retryAfterMsOf(error));
      }

      throw error;
    }

    this.answerEcho(key, result.ok);
    if (result.ok) {
      return { acquired: true };
    }

    this.heldLocks.delete(key);

    return result.holderId === undefined
      ? { acquired: false }
      : { acquired: false, holderId: result.holderId };
  }

  /**
   * releaseLock relinquishes the local user's soft-lock on an entity. Unlike the
   * best-effort transient senders it surfaces a failure (it rejects), so a caller can react. While
   * {@link CollabEngineConfig.canEdit} answers false it sends nothing and resolves: a member who
   * only watches holds no lock to give back.
   *
   * No TTL frees a lock whose release failed: the editor stream keeps every lock its member holds
   * alive for as long as it stays open. So a release that finds no answer or meets a fault of the
   * server's (a 5xx, a 408, a 429, a dropped socket) is asked again in the background, after a wait
   * that doubles from one second to thirty, or after the wait a 429 or a 503 named, for as long as
   * the session lives and the entity is not armed again by {@link acquireLock}. A caller that
   * repeats a release that rejected asks for it twice: the session is already asking. A refusal no
   * repeat changes (a 403, a 404) forgets it at once. A 409 never rejects: the client's transport
   * answers it as a result, so the release resolves and the lock is kept until a snapshot settles
   * it.
   *
   * Each `lock.snapshot` reconciles the locks this session gave back. One it does not list is
   * forgotten, and a retry still waiting for it stops. One it still lists while a retry waits is
   * left to that retry, which the snapshot wakes no sooner. One it still lists after its release
   * was answered is asked for again at once, where the stream has been read without a break since
   * that release left: the stream re-stamps a lock its member holds on a clock of its own, and a
   * re-stamp that crossed the release is what the snapshot shows.
   *
   * A snapshot names the member and not the connection, so a lock the member holds from another
   * tab is told apart only by that tab's `lock.acquired`, which the stream carries and never
   * replays. A lock this session never took is left alone. One it gave back and another tab took
   * since is forgotten on that frame, and nothing more is asked for it. Where the stream broke
   * between the release and the snapshot (a credential's end, a drop), the frame may have come
   * while no read was open: a lock whose release was answered is then forgotten at the snapshot,
   * whatever it lists, which leaves a re-stamp that crossed that release held. A release that
   * failed is asked for across a break all the same, so a tab that took the lock during it loses
   * it: its acquire refreshed a lock the release never let go of, and no answer the API gives can
   * tell the two tabs apart.
   */
  async releaseLock(entity: CollabEntity): Promise<void> {
    const key = lockKey(entity);
    this.heldLocks.delete(key);

    // A member who only watches holds no lock: the API released any they held when their write
    // role went, so there is nothing to give back and nothing is sent.
    if (!this.maySignal()) {
      return;
    }

    const record: ReleasedLock = { entity, watch: this.lockWatch };
    this.releasedLocks.set(key, record);
    this.releasesInFlight.add(key);
    try {
      await this.sendEditSignal({ entity, type: "lock.release" });
    } catch (error) {
      if (unsettledFailure(error)) {
        this.retryRelease(key, entity, false, retryAfterMsOf(error));
      } else if (this.releasedLocks.get(key) === record) {
        this.releasedLocks.delete(key);
      }

      throw error;
    } finally {
      this.releasesInFlight.delete(key);
    }
  }

  /**
   * stillToRelease reports whether a lock this session gave back may still be asked for: the
   * session lives, no snapshot has settled it, the entity was not armed again, and the member may
   * still signal.
   */
  private stillToRelease(key: string): boolean {
    return (
      !this.disposed && this.releasedLocks.has(key) && !this.heldLocks.has(key) && this.maySignal()
    );
  }

  /**
   * retryRelease asks again, in the background, for the release of a lock this session gave back,
   * one loop per lock: at once where `immediate` (a snapshot that still lists it), after the wait
   * a 429 or a 503 named where `namedMs` carries one, and after the release schedule's wait
   * otherwise. The loop ends on an answer, which leaves the lock remembered for the next snapshot
   * to settle, on a refusal no repeat can change, which forgets it, and as soon as
   * {@link stillToRelease} answers false.
   */
  private retryRelease(
    key: string,
    entity: CollabEntity,
    immediate = false,
    namedMs?: number,
  ): void {
    if (this.releaseRetries.has(key) || !this.stillToRelease(key)) {
      return;
    }

    this.releaseRetries.add(key);
    void this.runReleaseRetries(key, entity, immediate ? 0 : 1, namedMs).finally(() => {
      this.releaseRetries.delete(key);
    });
  }

  private async runReleaseRetries(
    key: string,
    entity: CollabEntity,
    failed: number,
    namedMs: number | undefined,
  ): Promise<void> {
    let failures = failed;
    let named = namedMs;
    while (this.stillToRelease(key)) {
      if (failures > 0) {
        // The wait a 429 or a 503 named replaces the schedule, as it does before a stream reopens.
        const wait =
          named === undefined
            ? reconnectDelayMs(failures, releaseRetrySchedule)
            : retryAfterDelayMs(named);
        await sleep(wait, this.lifecycle.signal);
        if (!this.stillToRelease(key)) {
          return;
        }
      }

      const record = this.releasedLocks.get(key);
      if (record !== undefined) {
        record.watch = this.lockWatch;
      }

      this.releasesInFlight.add(key);
      try {
        await this.sendEditSignal({ entity, type: "lock.release" });
      } catch (error) {
        if (!unsettledFailure(error)) {
          if (this.releasedLocks.get(key) === record) {
            this.releasedLocks.delete(key);
          }

          return;
        }

        failures += 1;
        named = retryAfterMsOf(error);
        continue;
      } finally {
        this.releasesInFlight.delete(key);
      }

      return;
    }
  }

  /**
   * reconcileReleasedLocks reads a lock snapshot against the locks this session gave back, as
   * {@link releaseLock} states: a release on the wire is left to its answer, which the snapshot may
   * predate; a lock it does not list is forgotten; a lock it lists is left to a retry still
   * waiting for it, asked for again at once where its answered release left under the watch the
   * session still keeps, and forgotten where it did not.
   */
  private reconcileReleasedLocks(
    locks: Extract<CollabEvent, { type: "lock.snapshot" }>["locks"],
  ): void {
    if (this.releasedLocks.size === 0) {
      return;
    }

    const listed = new Set(
      locks.filter((lock) => this.isSelf(lock.user_id)).map((lock) => lockKey(lock.entity)),
    );
    for (const [key, record] of [...this.releasedLocks]) {
      if (this.releasesInFlight.has(key)) {
        continue;
      }

      if (!listed.has(key)) {
        this.releasedLocks.delete(key);

        continue;
      }

      if (this.releaseRetries.has(key)) {
        continue;
      }

      if (record.watch !== null && record.watch === this.lockWatch) {
        this.retryRelease(key, record.entity, true);
      } else {
        this.releasedLocks.delete(key);
      }
    }
  }

  /**
   * readOwnLockAcquired reads a `lock.acquired` the stream stamps with the local member. While one
   * of this session's own acquires of the entity is owed a frame ({@link OwedEcho}), the frame is
   * that acquire's and pays the debt. Otherwise it is another of the member's connections taking
   * the lock (a second tab). A lock this session gave back and that connection took is that
   * connection's edit now, and the API releases a lock by member and never by connection, so it is
   * forgotten: no snapshot that lists it and no retry still waiting asks for its release again,
   * which would end that tab's edit. A release already on the wire is left to settle, and nothing
   * follows it.
   */
  private readOwnLockAcquired(entity: Pick<CollabEntity, "id" | "kind">): void {
    const key = lockKey(entity);
    const owed = this.owedEchoes.get(key);
    if (owed !== undefined && owed.frames > 0) {
      owed.frames -= 1;
      this.dropPaidEcho(key, owed);

      return;
    }

    this.releasedLocks.delete(key);
  }

  /**
   * oweEcho records that an acquire of the entity is on its way, and owes the frame its grant
   * would stamp ({@link OwedEcho}).
   */
  private oweEcho(key: string): void {
    const owed = this.owedEchoes.get(key) ?? { asking: 0, frames: 0, snapshots: 0 };
    owed.asking += 1;
    owed.frames += 1;
    owed.snapshots = 0;
    this.owedEchoes.set(key, owed);
  }

  /**
   * answerEcho records that an acquire of the entity was answered, and pays the frame it owed
   * unless the API may have granted it (`granted`: an acceptance, or a failure that settled
   * nothing).
   */
  private answerEcho(key: string, granted: boolean): void {
    const owed = this.owedEchoes.get(key);
    if (owed === undefined) {
      return;
    }

    owed.asking = Math.max(0, owed.asking - 1);
    if (!granted) {
      owed.frames = Math.max(0, owed.frames - 1);
    }

    this.dropPaidEcho(key, owed);
  }

  /** dropPaidEcho forgets a debt that owes no frame and waits on no acquire. */
  private dropPaidEcho(key: string, owed: OwedEcho): void {
    if (owed.frames === 0 && owed.asking === 0) {
      this.owedEchoes.delete(key);
    }
  }

  /**
   * ageOwedEchoes counts one lock snapshot against every debt whose lock the session neither holds
   * nor asks for, and forgets each once its count reaches {@link OWED_ECHO_SNAPSHOTS}. A lock held
   * or asked for starts its count again.
   */
  private ageOwedEchoes(): void {
    for (const [key, owed] of [...this.owedEchoes]) {
      if (this.heldLocks.has(key) || owed.asking > 0) {
        owed.snapshots = 0;

        continue;
      }

      owed.snapshots += 1;
      if (owed.snapshots >= OWED_ECHO_SNAPSHOTS) {
        this.owedEchoes.delete(key);
      }
    }
  }

  /**
   * beginOpen runs as each open of the stream begins: the watch over the member's `lock.acquired`
   * frames ends, since the frames sent until the new read opens are never delivered, and every
   * debt goes but those of the acquires still on the wire, whose frames may yet come to it.
   */
  private beginOpen(): void {
    this.lockWatch = null;
    for (const [key, owed] of [...this.owedEchoes]) {
      owed.frames = Math.min(owed.frames, owed.asking);
      owed.snapshots = 0;
      this.dropPaidEcho(key, owed);
    }
  }

  /**
   * maySignal reports whether the local user may send a signal now, as the host's
   * {@link CollabEngineConfig.canEdit} answers it: every signal where the host states no answer,
   * and none where its answer throws, whose fault reaches the program on a microtask.
   */
  private maySignal(): boolean {
    const canEdit = this.config.canEdit;
    if (canEdit === undefined) {
      return true;
    }

    try {
      return canEdit() === true;
    } catch (fault) {
      surfaceFault(fault);

      return false;
    }
  }

  /**
   * sendEditSignal sends one of the local user's edit signals (a lock or a draft) and reads its
   * outcome for the write role: an answer clears the refusal latch, a contention included, since
   * the API judges a contention only for a member it lets edit, and a 403 is reported through
   * {@link CollabEngineConfig.onEditRefused}. The outcome is handed back as it came, a rejection
   * included.
   */
  private async sendEditSignal(signal: CollabEditSignal): Promise<CollabSignalResult> {
    try {
      const result = await this.config.transport.sendSignal(this.config.resource, signal);
      this.editRefused = false;

      return result;
    } catch (error) {
      if (statusOf(error) === 403) {
        this.reportEditRefused(error, signal.entity);
      }

      throw error;
    }
  }

  /**
   * reportEditRefused tells the host that an edit signal was refused for want of the write role,
   * once for a run of refusals. A session the host disposed reports nothing: the edit it would
   * close is gone with it.
   */
  private reportEditRefused(error: unknown, entity: CollabEntity): void {
    if (this.editRefused || this.disposed) {
      return;
    }

    this.editRefused = true;
    try {
      this.config.onEditRefused?.(error, entity);
    } catch (fault) {
      surfaceFault(fault);
    }
  }

  /**
   * applyFrame routes one received editor frame to a LOCAL tool dispatch. A durable
   * change is coalesced per entity and reconciled through change.apply (never
   * actor-filtered: a second tab of the SAME user must reconcile too). An ephemeral
   * frame is dropped when it echoes the local user's own signal, and otherwise
   * reflects a peer's transient state through the matching peer tool. An unknown
   * frame type never reaches here: the transport drops it at decode.
   *
   * Each family has its own method: a durable change here, a snapshot in
   * {@link applySnapshot}, and every other frame in {@link applyPeerFrame}, whose parameter is
   * stated by exclusion so that a kind the contract gains has to be given an arm there.
   */
  private applyFrame(event: CollabEvent, frameId?: string): void {
    if (isDurableChange(event)) {
      this.changeCoalescer.push(`${event.kind}:${event.id}`, changeApplyInput(event, frameId));

      return;
    }

    if (event.type === "presence.snapshot" || event.type === "lock.snapshot") {
      this.applySnapshot(event);

      return;
    }

    // The end of the stream's credential, or of the API's delivery of it, is the read's to act
    // on, and the loop reopens on the close that follows it. A transport of the host's own that
    // hands the frame on as well has it dropped here: it carries nothing to apply.
    if (event.type === "reconnect") {
      return;
    }

    this.applyPeerFrame(event);
  }

  /**
   * applySnapshot applies a frame that states a whole set at once, the roster or the held locks,
   * with the local user's own entries left out. The frame is applied whoever is in it: it
   * replaces what the local side holds.
   */
  private applySnapshot(event: CollabSnapshotEvent): void {
    if (event.type === "presence.snapshot") {
      // Self is filtered out of the roster, not dropped: the snapshot still seeds
      // the peer set for everyone else connected. Each wire timestamp is converted
      // to the epoch-ms number the presence tool holds.
      const peers = event.members
        .filter((member) => !this.isSelf(member.user_id))
        .map((member) => ({
          connectedAt: toEpochMs(member.connected_at),
          userId: member.user_id,
        }));
      this.dispatch(this.config.tools.presenceSnapshot, {
        peers,
        resource: this.config.resource,
      });

      return;
    }

    // Snapshot semantics, not echo: the frame is the authoritative held-lock
    // set, so the local user's OWN entries are filtered OUT (their locks are
    // reflected by their own edit flow) but the rest of the frame is APPLIED:
    // the lock-snapshot tool replaces the local lock map with every peer lock.
    // That wholesale replace is what clears a stale "locked by …" badge when its
    // holder departs uncleanly. Each wire entity and holder is translated to the
    // camelCase the tool holds.
    this.reconcileReleasedLocks(event.locks);
    this.ageOwedEchoes();
    // The first lock snapshot of an open starts the watch, after it was read against the locks
    // given back: a release that left before it may have missed a frame no read was open for.
    if (this.lockWatch === null) {
      this.lockWatches += 1;
      this.lockWatch = this.lockWatches;
    }

    const locks = event.locks
      .filter((lock) => !this.isSelf(lock.user_id))
      .map((lock) => ({
        id: lock.entity.id,
        kind: lock.entity.kind,
        userId: lock.user_id,
      }));
    this.dispatch(this.config.tools.lockSnapshot, { locks, resource: this.config.resource });
  }

  /**
   * applyPeerFrame reflects one member's transient state through the matching peer tool, and
   * drops the frame when it echoes the local user's own signal. A `lock.acquired` of the local
   * member is read before it is dropped, by {@link readOwnLockAcquired}.
   */
  private applyPeerFrame(event: CollabPeerEvent): void {
    if (this.isSelf(event.user_id)) {
      if (event.type === "lock.acquired") {
        this.readOwnLockAcquired(event.entity);
      }

      return;
    }

    switch (event.type) {
      case "presence.join":
        this.dispatch(this.config.tools.presenceSet, {
          connectedAt: toEpochMs(event.connected_at),
          resource: this.config.resource,
          userId: event.user_id,
        });

        return;

      case "presence.leave":
        this.dispatch(this.config.tools.presenceClear, {
          resource: this.config.resource,
          userId: event.user_id,
        });

        return;

      case "selection":
        this.dispatch(this.config.tools.peerSelectionSet, {
          resource: this.config.resource,
          selection: event.selection,
          userId: event.user_id,
        });

        return;

      case "cursor":
        // The wire carries a peer's cursor, and no tool reflects it: the studio draws no peer
        // cursor until a cursor feature is designed.
        return;

      case "lock.acquired":
        this.dispatch(this.config.tools.lockSet, {
          id: event.entity.id,
          kind: event.entity.kind,
          resource: this.config.resource,
          userId: event.user_id,
        });

        return;

      case "lock.released":
        this.dispatch(this.config.tools.lockClear, {
          id: event.entity.id,
          kind: event.entity.kind,
          resource: this.config.resource,
        });

        return;

      case "draft.update":
        // A zone draft relays the drawn Polygon|LineString the peer is reshaping; a
        // segment draft relays the live ItinerarySegment projection. The peerDraft.set
        // tool discriminates on `kind`, so a zone frame carries its geometry under
        // `zone` while the segment frame keeps its `segment` shape byte-for-byte.
        this.dispatch(
          this.config.tools.peerDraftSet,
          event.entity.kind === "zone"
            ? {
                id: event.entity.id,
                kind: "zone",
                resource: this.config.resource,
                userId: event.user_id,
                zone: event.draft,
              }
            : {
                id: event.entity.id,
                kind: "segment",
                resource: this.config.resource,
                segment: event.draft,
                userId: event.user_id,
              },
        );

        return;

      case "draft.clear":
        this.dispatch(this.config.tools.peerDraftClear, {
          id: event.entity.id,
          kind: event.entity.kind,
          resource: this.config.resource,
        });

        return;
    }

    // Every arm above returns, so `event` narrows to `never` here, and that is the gate that
    // carries the frame kinds. The switch has no `default` and the method returns void, so a
    // member the contract gains would fall straight through and be dropped in silence: no
    // error, no log, a whole class of frame quietly not applied. It fails `tsc` on this line
    // instead, naming the member that has no arm.
    event satisfies never;
  }

  /**
   * isSelf reports whether a frame's user id is the local user's, read live off the
   * viewer seam so a session built before the viewer hydrates self-filters correctly
   * once it does.
   */
  private isSelf(userId: string): boolean {
    return userId === this.config.ctx.viewer.getUserId();
  }

  /**
   * dispatch applies a received frame by running a LOCAL tool through the bus, without waiting
   * and whatever the dispatcher does with it ({@link dispatchContained}).
   */
  private dispatch(name: string, input: unknown): void {
    dispatchContained(this.config.bus, this.config.ctx, name, input);
  }

  /**
   * postSignal sends one upstream signal, best-effort: a failed send is swallowed
   * rather than surfaced, because presence, selection and draft self-heal on the next
   * movement and a dropped frame is not worth interrupting the user for. It resolves
   * once the signal has been answered, either way, and never rejects or throws: a
   * draft signal chained behind it must leave whatever became of this one.
   *
   * Nothing is sent while {@link CollabEngineConfig.canEdit} answers false, since the API refuses
   * every signal of a member who only watches. The swallow stays for the role that changes
   * between that answer and the API's: a signal on its way when the write role went is refused
   * and dropped. A draft signal is an edit signal, so a 403 refusing one still reaches the host
   * through {@link CollabEngineConfig.onEditRefused}: the user lost the write role, which no next
   * movement heals.
   */
  private postSignal(signal: CollabSignal): Promise<void> {
    // Read at the send, never at the push: a selection or a draft the throttle held while the
    // member lost the write role is not sent once it is due.
    if (!this.maySignal()) {
      return Promise.resolve();
    }

    try {
      const sent =
        signal.type === "draft.update" || signal.type === "draft.clear"
          ? this.sendEditSignal(signal)
          : this.config.transport.sendSignal(this.config.resource, signal);

      return sent.then(
        () => undefined,
        () => undefined,
      );
    } catch {
      // A transport that throws rather than rejecting has failed the send all the same.
      return Promise.resolve();
    }
  }

  /**
   * postDraftUpdate sends one draft update, once the last clear has been answered when one has
   * not been ({@link clearDraft}), and records it as on the wire until it is answered. An update
   * whose turn comes after dispose() is dropped.
   */
  private postDraftUpdate(signal: CollabSignal): void {
    const send = (): Promise<void> => (this.disposed ? Promise.resolve() : this.postSignal(signal));
    const pendingClear = this.draftClearInFlight;
    const sent = pendingClear === null ? send() : pendingClear.then(send);
    this.draftUpdatesInFlight.add(sent);
    void sent.then(() => {
      this.draftUpdatesInFlight.delete(sent);
    });
  }
}

/**
 * CollabListEngine is the org-list collaboration session: it keeps the org's
 * itinerary-list event stream open (reconnecting on drop) and reconciles the
 * grouped listing. An itinerary change invalidates the whole listing through
 * the caller's `listApply` tool; any other durable change on this stream (a zone, a
 * collection) reconciles through `changeApply` exactly as the editor
 * session does. It is deliberately lightweight: the list surface announces nothing
 * upstream, so it carries no signal helpers.
 *
 * @example
 * ```ts
 * import type { Mountaya } from "@mountaya/client";
 * import { createCollabTransport } from "@mountaya/client/events";
 * import { CollabListEngine, type CollabDispatch } from "@mountaya/elements/collab";
 *
 * declare const mountaya: Mountaya;
 * declare const bus: CollabDispatch<{ viewer: { getUserId(): string | null } }>;
 *
 * const listing = new CollabListEngine({
 *   bus,
 *   ctx: { viewer: { getUserId: () => "user_123" } },
 *   organizationId: "org_123",
 *   tools: { changeApply: "acme.change.apply", listApply: "acme.list.refetch" },
 *   transport: createCollabTransport(mountaya.transport),
 * });
 *
 * listing.start();
 * ```
 */
export class CollabListEngine {
  private readonly changeCoalescer: Coalescer<CollabApplyInput>;
  private readonly listCoalescer: Coalescer<Record<string, never>>;
  private readonly loop: StreamLoop;

  constructor(private readonly config: CollabListEngineConfig) {
    this.changeCoalescer = new Coalescer(
      CHANGE_COALESCE_MS,
      (input) => this.dispatch(this.config.tools.changeApply, input),
      foldChange,
    );
    this.listCoalescer = new Coalescer(CHANGE_COALESCE_MS, () =>
      this.dispatch(this.config.tools.listApply, {}),
    );
    this.loop = new StreamLoop({
      onError: (error) => this.config.onError?.(error),
      onFrame: (event, frameId) => this.applyFrame(event, frameId),
      subscribe: (handlers, options) =>
        this.config.transport.subscribeList(this.config.organizationId, handlers, options),
    });
  }

  /**
   * start opens the org list stream and keeps it open until dispose(). One engine follows one
   * stream: a second call, or one after dispose(), is a no-op.
   */
  start(): void {
    this.loop.start();
  }

  /** dispose tears the stream down and drops every pending coalesced dispatch. */
  dispose(): void {
    this.loop.dispose();
    this.changeCoalescer.cancel();
    this.listCoalescer.cancel();
  }

  /**
   * applyFrame routes one received list frame. Only durable changes ride this stream
   * (it carries no ephemeral peer state), so a non-durable frame is ignored. An
   * itinerary change coalesces into one grouped-listing invalidation; any other
   * durable change (a zone, a collection) reconciles through change.apply.
   */
  private applyFrame(event: CollabEvent, frameId?: string): void {
    if (!isDurableChange(event)) {
      return;
    }

    if (event.kind === "itinerary") {
      this.listCoalescer.push("list", {});

      return;
    }

    this.changeCoalescer.push(`${event.kind}:${event.id}`, changeApplyInput(event, frameId));
  }

  /** dispatch runs one local tool through the bus, as {@link CollabEngine} does. */
  private dispatch(name: string, input: unknown): void {
    dispatchContained(this.config.bus, this.config.ctx, name, input);
  }
}
