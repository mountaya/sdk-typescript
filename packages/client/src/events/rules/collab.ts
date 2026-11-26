import { type DateMask, parseJsonWithDates } from "../../core/rules/dates.js";
import {
  type ErrorMetadata,
  isMountayaApiError,
  isMountayaError,
} from "../../core/rules/errors.js";
import { withAbsentNulls } from "../../core/rules/nullMask.js";
import type { MountayaTransport } from "../../core/rules/transport.js";
import { collabStreamEventDatesByType } from "../../rest/dates.gen.js";
import { postItineraryCollab, postZoneCollab } from "../../rest/operations.gen.js";
import type {
  CollabChangeAction,
  CollabSignalParams,
  CollabStreamEvent,
  CollabStreamEventType,
} from "../../rest/schema.gen.js";
import { collabStreamEventNulls } from "./collabNulls.gen.js";
import { openDeclaredSseStream } from "./openSseStream.js";
import type { SseFrame } from "./sse.js";

/**
 * The collaboration streams: the three `text/event-stream` feeds a live editor reads, and
 * the signal endpoint it writes back to.
 *
 * The vocabulary is entirely the contract's. `CollabStreamEvent` is a union discriminated on
 * `type`, and the generator synthesizes a per-variant literal from the spec's `discriminator`,
 * so `event.type === "cursor"` narrows to the cursor frame without a validator in between. A
 * Zod transcription of that union would be a second declaration of the same thing, so what
 * lives here is only the part a generated type cannot state: that the `event:` line is the
 * discriminant, that a frame naming an unknown one is skipped rather than fatal, and which
 * failures a reconnect cannot fix.
 */

/**
 * collabStreamEventTypes is every frame kind the streams carry, and the assertion that
 * this module knows exactly the set the contract declares.
 *
 * Both `satisfies` clauses are load-bearing and they fail in opposite directions.
 * `Record<CollabStreamEventType, …>` fails when the contract gains a kind this file has not
 * listed: without it the decoder would silently drop a whole class of frame, which reads
 * to a user as presence quietly not updating rather than as an error. Keyed the other way
 * it fails when this file lists one the contract does not declare, which is a frame nothing
 * can ever send, kept alive because nothing contradicted it.
 *
 * It is also the runtime membership set the decoder tests `frame.event` against, so the
 * type-level pin and the check that actually runs cannot come apart.
 */
const collabStreamEventTypes = {
  "collection.changed": "collection.changed",
  cursor: "cursor",
  "draft.clear": "draft.clear",
  "draft.update": "draft.update",
  "itinerary.changed": "itinerary.changed",
  "lock.acquired": "lock.acquired",
  "lock.released": "lock.released",
  "lock.snapshot": "lock.snapshot",
  "presence.join": "presence.join",
  "presence.leave": "presence.leave",
  "presence.snapshot": "presence.snapshot",
  reconnect: "reconnect",
  "segment.changed": "segment.changed",
  selection: "selection",
  "waypoint.changed": "waypoint.changed",
  "zone.changed": "zone.changed",
} satisfies Record<CollabStreamEventType, CollabStreamEvent["type"]> satisfies Record<
  CollabStreamEvent["type"],
  CollabStreamEventType
>;

/**
 * collabEventDates is the mask of each event's instants, by the event's name: the contract's
 * per-event masks, read by a name the wire sends and this build may not know.
 */
const collabEventDates: { readonly [event: string]: DateMask | undefined } =
  collabStreamEventDatesByType;

/**
 * CollabEvent is one decoded frame off a collaboration stream: the contract's union,
 * re-exported under the name the reading code uses.
 */
export type CollabEvent = CollabStreamEvent;

/**
 * CollabSignal is one signal a member publishes upstream: a selection, a cursor move, a
 * lock acquire or release, a draft update or clear.
 *
 * The inbound and outbound vocabularies are deliberately NOT one type. The server stamps
 * `user_id` on every frame it republishes, and the lock pair disagrees on the discriminant
 * itself (`lock.acquire` goes up, `lock.acquired` comes back), so a shared schema would
 * have to be wrong about one of them.
 */
export type CollabSignal = CollabSignalParams;

/**
 * CollabDurableChange is the subset of frames reporting a COMMITTED change to a resource,
 * as opposed to the live-only presence, cursor, lock and draft traffic. Its members are the
 * frames carrying an `action`, which is what selects them here: a new change family joins by
 * carrying one rather than by being listed.
 */
export type CollabDurableChange = Extract<CollabEvent, { action: CollabChangeAction }>;

/**
 * CollabStreamResource is the resource whose editor stream is being read: the collection
 * segment of its path and its id.
 *
 * It is the wire's own spelling rather than a domain handle (`itineraries` and `zones` are
 * path segments here, not model names), which is why this package declares it instead of
 * naming one from a package it must not depend on. `@mountaya/elements`' `CollabResource`
 * is structurally identical and assignable to it, and a twin test pins the two.
 */
export interface CollabStreamResource {
  /** The resource's id, as its path carries it. */
  readonly id: string;
  /** The collection segment of the resource's path. */
  readonly kind: "itineraries" | "zones";
}

/**
 * CollabStreamFrame is one decoded frame paired with its stream position id. A reader
 * records the id of the last frame it consumed so a reconnect passes it back as
 * `Last-Event-ID` and resumes after it. The id is optional because not every producer
 * numbers its frames, in which case a resume falls back to a full replay.
 */
export interface CollabStreamFrame {
  /** The decoded frame, discriminated on `type`. */
  event: CollabEvent;
  /** The record's own `id:`, the position a resume passes back; absent where it names none. */
  id?: string | undefined;
}

/**
 * CollabStreamErrorOptions classify a stream failure for the reader that has to decide
 * whether to reconnect.
 */
export interface CollabStreamErrorOptions {
  /**
   * Whether reopening cannot help: a credential refused before the open, a runtime whose fetch
   * streams no body, a 4xx other than 429 on the open, a producer that never ends a frame, and a
   * fault the subscriber's own `onFrame` or `onLastEventId` threw, which a reopen would hand the
   * same frame again. `false` for a failure a reopen can get past: a dropped connection, a
   * stream gone silent, a 429 and a 5xx.
   */
  terminal?: boolean | undefined;
}

/**
 * CollabStreamCloseReason says how a collaboration stream finished without an error:
 * `reconnect` means the API ended it and asks for a reopen at once. It says so with a `reconnect`
 * event, when the credential the stream was opened with ends (the session token expires or the
 * key is revoked) and when it cannot keep delivering the stream (`interrupted`: the reader fell
 * behind or the subscription was lost), and a close at or after the token's expiry says the same.
 * None is a failure: the reopen goes at once with the token the client holds then, a new one
 * where the credential ended and the one already held where the stream was interrupted, and the
 * last event id. `ended` means the body closed on its own, a drop like any other.
 */
export type CollabStreamCloseReason = "reconnect" | "ended";

/**
 * CollabStreamHandlers are the callbacks a subscriber wires into a collaboration stream.
 * The transport drives them as it reads: `onOpen` once the API has answered the open, `onFrame`
 * per decoded frame, `onSkippedFrame` per frame it skips, `onLastEventId` when the stream's
 * position moves without a frame to carry it, then exactly one of `onClose` (the body finished)
 * or `onError` (it failed). An abort is the subscriber's own teardown and fires none of them
 * after it.
 */
export interface CollabStreamHandlers {
  /** onClose is told once the stream's body finished with no error, and why. */
  onClose: (reason: CollabStreamCloseReason) => void;
  /**
   * onError receives the failure once, classified. It is an error of the client's family, except
   * a fault the subscriber's own `onOpen`, `onFrame`, `onSkippedFrame` or `onLastEventId` threw,
   * which arrives as it was thrown and classified terminal: an open the API refused raises the
   * class a request answered the same way raises, and a connection that failed or broke off raises
   * a `MountayaConnectionError` naming the stream's operation.
   */
  onError: (error: unknown, options?: CollabStreamErrorOptions) => void;
  /** onFrame receives each decoded frame, in the order the stream wrote them. */
  onFrame: (frame: CollabStreamFrame) => void;
  /**
   * onLastEventId receives the stream position when it moves to one no frame carries: a record
   * that names an `id:` and no event, or an empty `id:`, which clears the position and arrives as
   * `undefined`. A subscriber keeping a resume cursor records it, so a reopen resumes from the
   * last position the stream named rather than replaying what it has read.
   *
   * A frame {@link decodeCollabFrame} skips (a kind this build does not know, or a payload that is
   * not an object) is neither handed to onFrame nor reported here, whatever id it carries, so its
   * position reaches a cursor only once a later frame or record names one. A reopen before then
   * replays it, and it is skipped again.
   */
  onLastEventId?: ((lastEventId: string | undefined) => void) | undefined;
  /**
   * onOpen is told once the API has answered the open, before any frame of it, with the user the
   * stream is read as: the user the session token it was opened with names, `userId`, undefined
   * where the credential's source does not say or the token is held as a string or a function,
   * whose user the client is not told. A reader judging its own member's `presence.join` reads
   * that user first, and a user it is told otherwise only where it is undefined.
   */
  onOpen?: ((open: { readonly userId: string | undefined }) => void) | undefined;
  /**
   * onSkippedFrame is told of each frame the stream delivers that {@link decodeCollabFrame} skips:
   * one naming a kind this build does not know, or carrying data it cannot read. Nothing of it is
   * handed over, and it moves no position, but it is a frame the stream delivered, so a reader
   * telling an open that made progress from one that did not counts it as one past those every
   * open begins with. A `reconnect`, which is the transport's own, is not one.
   */
  onSkippedFrame?: (() => void) | undefined;
}

/**
 * CollabSubscribeOptions tune one open. `lastEventId` resumes the durable history after a
 * position; `signal` tears the open stream down from outside, exactly as the returned
 * unsubscribe does.
 */
export interface CollabSubscribeOptions {
  /** The position to resume after, sent as `Last-Event-ID`; left out, the stream replays whole. */
  lastEventId?: string | undefined;
  /** Closes the stream once it aborts, as the unsubscribe a subscribe returns does. */
  signal?: AbortSignal | undefined;
}

/**
 * CollabSignalResult is how a published signal settled. A lock contention is a RESULT
 * rather than a throw: the caller asked whether it may edit an entity and the answer is
 * "no, that member is", which is an outcome of the question rather than a failure to ask
 * it. Every other non-ok status throws from the client's own error family, as the generated
 * operation raises it. A success throws a `MountayaConnectionError` when its body breaks off
 * before it is complete, where the signal was answered and the answer lost, and the base
 * `MountayaApiError` when its body is not JSON, where something on the network path may have
 * answered in the API's place.
 */
export type CollabSignalResult = { ok: true } | { holderId?: string | undefined; ok: false };

/**
 * CollabTransport is the seam a collaboration session drives: publish one signal, and open
 * either the editor stream for one resource or the organization's event stream.
 *
 * A session takes this interface rather than a client, so an offline or scripted
 * implementation is a plain object. {@link createCollabTransport} is the live one, which gives
 * up an open that never answers and a stream gone silent as connection errors. A transport of
 * your own bounds both waits the same way: the engine waits as long as a stream says nothing.
 */
export interface CollabTransport {
  /**
   * sendSignal publishes one signal for a resource, and answers how it settled: a lock another
   * member holds is a result naming them, never a throw.
   *
   * @throws the client's own error family for every other refusal: see {@link CollabSignalResult}.
   */
  sendSignal: (resource: CollabStreamResource, signal: CollabSignal) => Promise<CollabSignalResult>;
  /**
   * subscribeEditor opens the editor stream of one resource and returns the function that closes
   * it. Every failure reaches `handlers.onError`, classified; the call itself never throws.
   */
  subscribeEditor: (
    resource: CollabStreamResource,
    handlers: CollabStreamHandlers,
    options?: CollabSubscribeOptions,
  ) => () => void;
  /**
   * subscribeList opens an organization's event stream, the changes to its itineraries, zones and
   * collections, and returns the function that closes it. Every failure reaches `handlers.onError`, classified; the call itself never throws.
   */
  subscribeList: (
    organizationId: string,
    handlers: CollabStreamHandlers,
    options?: CollabSubscribeOptions,
  ) => () => void;
}

/**
 * NIL_UUID is the zero user id a 409 carries when the rejected operation named an entity
 * that is simply unlocked (a draft sent without holding its lock) rather than one held by
 * a member. It names no holder, so it never surfaces.
 */
const NIL_UUID = "00000000-0000-0000-0000-000000000000";

/**
 * isTerminalStatus reports whether a stream open answered with a status that reopening cannot
 * change, so a session stops its loop and surfaces the error rather than reconnect into the
 * same answer forever.
 *
 * Every 4xx is a statement about the request itself (a malformed open, a credential the API
 * does not accept, an organization that does not hold the product, a member
 * without access, a resource that is not there), and the contract's retry rule says the same
 * of every one of them: repeating it unchanged produces the identical answer. A 400 and a 402
 * are as final as a 401, a 403 or a 404: a stream refused with any of them reopens into the
 * same answer every fifteen seconds for as long as the page stays open. 429 is the one 4xx
 * that says "later" rather than "no", and every 5xx and every network drop is transient, so
 * those keep the backoff-and-retry.
 */
const isTerminalStatus = (status: number): boolean =>
  status >= 400 && status < 500 && status !== 429;

/**
 * REOPEN_REPEATS_ERROR_NAMES names the failures a reopen repeats whatever answers it: a
 * configuration refusal (a credential the transport refuses before the open, or a runtime whose
 * fetch exposes no response body to stream), and a producer the frame parser stopped at its
 * buffer cap. Names rather than classes, so a failure a second copy of this package threw is
 * read the same way.
 */
const REOPEN_REPEATS_ERROR_NAMES: readonly string[] = [
  "MountayaConfigurationError",
  "SseBufferOverflowError",
];

/**
 * holderIdOf reads the contending member's id out of a 409's metadata, which names the lock's
 * holder at `holder.id`.
 *
 * Read member by member, because the metadata is typed as the record the envelope sent rather
 * than as the lock shape. Returns undefined when it names none: no metadata, a shape without a
 * holder, or the nil-uuid holder of an entity that is merely unlocked.
 */
const holderIdOf = (metadata: ErrorMetadata | undefined): string | undefined => {
  const holder = metadata?.holder;
  if (typeof holder !== "object" || holder === null || !("id" in holder)) {
    return undefined;
  }

  const { id } = holder;

  return typeof id === "string" && id !== "" && id !== NIL_UUID ? id : undefined;
};

/**
 * decodeCollabFrame turns one raw SSE frame into a typed event, or null to skip it.
 *
 * The `event:` line is the discriminant and the `data:` line is the payload without it, so
 * the two are combined and the event line wins over any stray `type` in the body. A frame
 * naming a kind this build does not know is skipped rather than fatal: that is what makes
 * a newer API release adding a frame a compatible change rather than a broken stream. The kind
 * is looked up among the table's own keys, so a name every object inherits (`constructor`,
 * `toString`) is one this build does not know.
 *
 * The payload decodes the instants its own event declares, by the mask the contract generates
 * for that event, as every response decodes its operation's. Without it `connected_at` and
 * `occurred_at` would be ISO strings behind a generated type that says `Date`, which is a
 * `getTime is not a function` waiting for the first reader. A member its event types required and
 * nullable, a cursor's `position` or a selection's `selection`, reads null where the frame leaves
 * it out, as it does in an answer. Nothing else is decoded: a draft is an open object a peer is
 * typing, so a timestamp in it stays the string the peer wrote.
 *
 * The cast is the decision this module is built on: the contract generates the union, so a
 * frame is TYPED by it rather than re-validated against a hand-written transcription of it.
 * What is checked at runtime is the one field the wire and the type disagree about (the
 * discriminant, which arrives on a separate line) and nothing below it.
 */
export const decodeCollabFrame = (frame: SseFrame): CollabEvent | null => {
  if (!Object.hasOwn(collabStreamEventTypes, frame.event)) {
    return null;
  }

  let payload: unknown;
  try {
    payload = frame.data ? parseJsonWithDates(frame.data, collabEventDates[frame.event]) : {};
  } catch {
    return null;
  }

  if (typeof payload !== "object" || payload === null) {
    return null;
  }

  // The wire's boundary: a frame is typed by the kind its `event:` line names, as the contract
  // declares it, and is not validated against that type here.
  return withAbsentNulls({ ...payload, type: frame.event }, collabStreamEventNulls) as CollabEvent;
};

/**
 * createCollabTransport binds the collaboration streams to one client's transport.
 *
 * It reads the three feeds over `fetch` rather than `EventSource` because they must ride
 * the transport's credential (a cookie session, a publishable key with a session token)
 * and set `Last-Event-ID` on a reconnect, and `EventSource` supports neither. A
 * collaboration stream has no terminal event, so a read finishes only when the body closes,
 * a fault occurs, or the returned unsubscribe aborts it.
 *
 * An open waits for a session token the credential's source reports on its way, as a request
 * does. The `reconnect` event the API ends a stream with, when its credential ends or when it
 * cannot keep delivering it (`interrupted`), is never handed to `onFrame`: it ends the read and
 * closes it as `reconnect`, whatever reason it names, and so does a close at or after the expiry
 * of the token the open carried, where the credential's source reports one. An open the API
 * answers tells `onOpen` the user that token names, and a frame it skips is told to
 * `onSkippedFrame`.
 */
export const createCollabTransport = (transport: MountayaTransport): CollabTransport => {
  const subscribeStream = (
    operationId: string,
    path: string,
    handlers: CollabStreamHandlers,
    options?: CollabSubscribeOptions,
  ): (() => void) => {
    const seam = transport.streamSeam;

    // What the subscriber's own callback threw, held so the failure the opener hands back can be
    // told from one the stream met: the opener reports both through `onError`, as thrown.
    let subscriberFault: { readonly thrown: unknown } | undefined;
    const asSubscriber = (call: () => void): void => {
      try {
        call();
      } catch (thrown) {
        subscriberFault = { thrown };

        throw thrown;
      }
    };

    // When the token this open carries expires, read as the open applies it, and whether the
    // stream ended on a `reconnect`: either makes a close a prompt reopen rather than a drop. The
    // user that token names is read as the open applies it too, so `onOpen` tells the user the
    // open was made as, whatever the source holds by the time the API answers.
    let expiresAt: Date | undefined;
    let userId: string | undefined;
    let reconnected = false;

    // The shared opener owns the abort, resume, read and error scaffolding; what this supplies
    // is the collaboration policy alone: which failure is terminal, how a close reads, and a
    // per-frame handler that stops the read on a `reconnect` alone.
    return openDeclaredSseStream<CollabEvent>(
      {
        // What each collaboration stream declares, stated as its generated operation states it:
        // its only security requirement pairs the key with a session token, and it acts as the
        // member that token names. Stating both here is what refuses a credential carrying no
        // session token, or one a source reports as minted without `user_id`, before the open,
        // and a share token, which no stream accepts; the refusal reaches onError below.
        applyAuth: (init, method) => {
          const applied = seam.applyAuth(init, method, {
            actsAsMember: true,
            operationId,
            requiresSession: true,
          });
          expiresAt = seam.sessionExpiresAt();
          // A source reporting a token minted without `user_id` is refused above, as no stream
          // acts as nobody, so what is left is a user or a source that does not say.
          userId = seam.sessionUserId() ?? undefined;

          return applied;
        },
        // A frame skipped is still one the stream delivered, which the subscriber is told of as it
        // is read, in order with the frames handed over.
        decode: (frame) => {
          const event = decodeCollabFrame(frame);
          if (event === null) {
            asSubscriber(() => handlers.onSkippedFrame?.());
          }

          return event;
        },
        doFetch: seam.doFetch,
        lastEventId: options?.lastEventId,
        // The last record before a close can be lost on its way, so a close once the token has
        // expired is read as the `reconnect` the API would have written.
        onClose: () => {
          const expired = expiresAt !== undefined && Date.now() >= expiresAt.getTime();
          handlers.onClose(reconnected || expired ? "reconnect" : "ended");
        },
        // Classify the failure so a session stops its loop instead of reconnecting forever.
        // The unrecoverable faults arrive by different routes: a credential the seam refuses
        // before the open, which a reopen refuses again; a runtime whose fetch streams no body,
        // which every reopen meets again; a terminal status on the open, a 401 on the reopen
        // after a `reconnect` among them; a producer that never terminates a frame, whose read
        // the parser fails at its buffer cap, where reopening only re-buffers to the same cap
        // against the same producer; and a fault the subscriber's own `onFrame` or
        // `onLastEventId` threw, whatever it threw, since a reopen resumes from the subscriber's
        // cursor and hands the same durable frame to the same callback. Every other mid-stream
        // fault is the stream's, which a reconnect does fix.
        //
        // Read by the name each class declares rather than by constructor, so a failure a second
        // copy of this package threw is classified the same way.
        onError: (error) => {
          const terminal =
            (subscriberFault !== undefined && subscriberFault.thrown === error) ||
            (isMountayaError(error) && REOPEN_REPEATS_ERROR_NAMES.includes(error.name)) ||
            (isMountayaApiError(error) && isTerminalStatus(error.status));
          handlers.onError(error, { terminal });
        },
        onFrame: (event, id) => {
          if (event.type === collabStreamEventTypes.reconnect) {
            reconnected = true;

            return true;
          }

          asSubscriber(() => handlers.onFrame({ event, id }));

          return false;
        },
        onLastEventId: (lastEventId) => {
          asSubscriber(() => handlers.onLastEventId?.(lastEventId));
        },
        onResponse: (response) => {
          seam.report(response, operationId);
          if (response.ok) {
            asSubscriber(() => handlers.onOpen?.({ userId }));
          }
        },
        operationId,
        signal: options?.signal,
        // The wait for the stream's response is the client's own per-attempt budget.
        timeoutMs: seam.timeoutMs,
        // Resolved when the open is made, so an id the path cannot carry (an empty one, or a dot
        // segment) is refused through onError like any other failed open.
        url: () => seam.url(path, operationId),
        waitForSession: (signal) => seam.waitForSession(operationId, signal),
      },
      // The same declaration the credential is stamped by, so a refused open names the step a
      // member following the resource takes.
      { actsAsMember: true },
    );
  };

  return {
    sendSignal: async (resource, signal) => {
      // Through the generated operation, so every fact the contract declares about the signal
      // (the session it takes, the member it acts as, its budget) is the contract's. A lock
      // contention is a result rather than a throw, so the 409 it raises is read into the answer
      // below instead of escaping. A signal is idempotent (`x-idempotent: true`), so the client
      // repeats one whose answer never came; it carries no `Idempotency-Key`, since a repeat
      // restates the signal and needs no stored answer to be safe.
      try {
        if (resource.kind === "itineraries") {
          await postItineraryCollab(transport, { body: signal, itinerary_id: resource.id });
        } else {
          await postZoneCollab(transport, { body: signal, zone_id: resource.id });
        }
      } catch (error) {
        // Its metadata is where a 409 names the member holding the lock.
        if (isMountayaApiError(error) && error.status === 409) {
          return { holderId: holderIdOf(error.metadata), ok: false };
        }

        throw error;
      }

      return { ok: true };
    },
    subscribeEditor: (resource, handlers, options) =>
      // resource.kind is a fixed collection literal, so it rides the path as-is; only the id
      // is percent-encoded.
      subscribeStream(
        resource.kind === "itineraries" ? "getItineraryEvents" : "getZoneEvents",
        `/v1/${resource.kind}/${encodeURIComponent(resource.id)}/events`,
        handlers,
        options,
      ),
    subscribeList: (organizationId, handlers, options) =>
      subscribeStream(
        "getOrganizationEvents",
        `/v1/organizations/${encodeURIComponent(organizationId)}/events`,
        handlers,
        options,
      ),
  };
};
