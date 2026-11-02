import type {
  CollabSignal,
  CollabSignalResult,
  CollabStreamFrame,
  CollabStreamHandlers,
  CollabStreamResource,
  CollabSubscribeOptions,
  CollabTransport,
} from "@mountaya/client/events";

/**
 * resourceKey composes the `"{kind}/{id}"` an editor stream is keyed on, so an
 * itinerary and a zone that happen to share an id still own independent streams.
 */
const resourceKey = (resource: CollabStreamResource): string => `${resource.kind}/${resource.id}`;

/**
 * RecordedSignal is one upstream signal the scripted transport captured, with the
 * resource (an itinerary or a zone) it targeted, so a test can assert what the
 * session announced and on which stream.
 */
export interface RecordedSignal {
  resource: CollabStreamResource;
  signal: CollabSignal;
}

/**
 * RecordedSubscribe is one stream subscription the scripted transport captured: the
 * stream target (the editor stream's `"{kind}/{id}"` resource key, the organization
 * id for the list stream) and the Last-Event-ID it resumed from (undefined on a
 * fresh open), so a test can assert a reconnect resumed after the right stream
 * position.
 */
export interface RecordedSubscribe {
  lastEventId?: string | undefined;
  target: string;
}

/**
 * SignalResponder resolves the CollabSignalResult (or throws) the scripted transport
 * returns for a posted signal, so a test can script a lock contention (a 409 with a
 * holder) or a transport failure without a live server.
 */
export type SignalResponder = (
  signal: CollabSignal,
) => CollabSignalResult | Promise<CollabSignalResult>;

/**
 * CollabScriptedTransport is the transport that reaches no server, plus the controls a test
 * uses to drive the editor and org-list streams and to inspect what the session posted.
 * It is a CollabTransport (so it drops straight into a session) augmented with
 * push/close controls per stream, the recorded upstream signals, and a settable
 * responder for the signal outcome.
 */
export interface CollabScriptedTransport extends CollabTransport {
  /** closeEditor closes a resource's editor stream, so the session's loop reconnects. */
  closeEditor: (resource: CollabStreamResource) => void;
  /** closeList closes the org list stream, so the session's loop reconnects. */
  closeList: () => void;
  /**
   * editorSubscribes records every editor-stream subscribe (its target resource key and resume
   * position), in order.
   */
  editorSubscribes: RecordedSubscribe[];
  /**
   * listSubscribes records every org-list subscribe (its target organization and resume
   * position), in order.
   */
  listSubscribes: RecordedSubscribe[];
  /** pushEditor feeds frames into a resource's editor stream as they would arrive off the wire. */
  pushEditor: (resource: CollabStreamResource, frames: CollabStreamFrame[]) => void;
  /** pushList feeds frames into the org list stream as they would arrive off the wire. */
  pushList: (frames: CollabStreamFrame[]) => void;
  /** setSignalResponder scripts the outcome (or throw) the next posted signals resolve to. */
  setSignalResponder: (responder: SignalResponder) => void;
  /** signals records every upstream signal the session posted, in order. */
  signals: RecordedSignal[];
}

/**
 * ScriptedStream is the controllable backing of one collaboration stream: a buffer
 * whose `subscribe()` delivers pushed frames in order through onFrame, parking
 * between them until more arrive, and firing onClose once `close()` is called. It is
 * the offline stand-in for the API holding one SSE connection open, and it
 * reopens on a fresh subscribe so a session's reconnect gets a live drain again.
 */
interface ScriptedStream {
  close: () => void;
  push: (frames: CollabStreamFrame[]) => void;
  subscribe: (handlers: CollabStreamHandlers, signal?: AbortSignal) => () => void;
}

/**
 * createScriptedStream builds one controllable collaboration stream. push appends
 * frames and wakes a parked subscriber; subscribe drains buffered frames through
 * onFrame then parks for the next push, and fires onClose once close() is called (a
 * body close the session reconnects from). A fresh subscribe reopens the stream, so
 * a reconnect gets a new drain. The returned unsubscribe stops the drain and fires
 * no callback, mirroring the live transport's abort teardown.
 */
const createScriptedStream = (): ScriptedStream => {
  const buffer: CollabStreamFrame[] = [];
  let closed = false;
  let wake: (() => void) | null = null;

  const bump = (): void => {
    const resume = wake;
    wake = null;
    resume?.();
  };

  return {
    close: () => {
      closed = true;
      bump();
    },
    push: (frames) => {
      buffer.push(...frames);
      bump();
    },
    subscribe: (handlers, signal) => {
      let active = true;
      // A fresh subscribe reopens the stream so a reconnect gets a live drain.
      closed = false;

      // The read lets go of the caller's signal as it ends, whichever way it ends: a
      // session keeps one signal for its whole life, and a hook left on it would hold this
      // read's closure for as long.
      const release = (): void => {
        signal?.removeEventListener("abort", unsubscribe);
      };

      const unsubscribe = (): void => {
        active = false;
        release();
        // Resume a parked drain so its loop sees `active` is false and exits without
        // firing a callback: the subscriber asked for the teardown.
        bump();
      };

      // An external abort is an equivalent teardown path to the returned unsubscribe:
      // it stops the drain and fires no callback, mirroring the live transport. An
      // already-aborted signal never opens the drain at all.
      if (signal) {
        if (signal.aborted) {
          active = false;
        } else {
          signal.addEventListener("abort", unsubscribe, { once: true });
        }
      }

      void (async () => {
        while (active) {
          const frame = buffer.shift();
          if (frame) {
            handlers.onFrame(frame);

            continue;
          }

          if (closed) {
            release();
            handlers.onClose("ended");

            return;
          }

          // Drained: park until the next push (or a close/unsubscribe) resumes us.
          await new Promise<void>((resolve) => {
            wake = resolve;
          });
        }
      })();

      return unsubscribe;
    },
  };
};

/**
 * createCollabScriptedTransport is the transport that reaches no server: each resource (an
 * itinerary or a zone) owns an editor stream and the org owns one list stream, both
 * controllable, exercising the exact StreamLoop → session → bus path a live SSE run
 * drives. Upstream signals are recorded and answered by a settable responder, so a
 * test can script a lock contention or a transport failure and assert what the
 * session posted.
 */
export const createCollabScriptedTransport = (): CollabScriptedTransport => {
  const editorStreams = new Map<string, ScriptedStream>();
  const listStream = createScriptedStream();
  const signals: RecordedSignal[] = [];
  const editorSubscribes: RecordedSubscribe[] = [];
  const listSubscribes: RecordedSubscribe[] = [];
  let responder: SignalResponder = () => ({ ok: true });

  const editorStreamFor = (resource: CollabStreamResource): ScriptedStream => {
    const key = resourceKey(resource);
    const existing = editorStreams.get(key);
    if (existing) {
      return existing;
    }

    const stream = createScriptedStream();
    editorStreams.set(key, stream);

    return stream;
  };

  return {
    closeEditor: (resource) => editorStreamFor(resource).close(),
    closeList: () => listStream.close(),
    editorSubscribes,
    listSubscribes,
    pushEditor: (resource, frames) => editorStreamFor(resource).push(frames),
    pushList: (frames) => listStream.push(frames),
    sendSignal: async (resource, signal) => {
      signals.push({ resource, signal });

      return responder(signal);
    },
    setSignalResponder: (next) => {
      responder = next;
    },
    signals,
    subscribeEditor: (
      resource: CollabStreamResource,
      handlers: CollabStreamHandlers,
      options?: CollabSubscribeOptions,
    ) => {
      editorSubscribes.push({ lastEventId: options?.lastEventId, target: resourceKey(resource) });

      return editorStreamFor(resource).subscribe(handlers, options?.signal);
    },
    subscribeList: (
      organizationId: string,
      handlers: CollabStreamHandlers,
      options?: CollabSubscribeOptions,
    ) => {
      listSubscribes.push({ lastEventId: options?.lastEventId, target: organizationId });

      return listStream.subscribe(handlers, options?.signal);
    },
  };
};
