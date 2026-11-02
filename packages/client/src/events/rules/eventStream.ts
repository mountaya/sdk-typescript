import { type SseFrame, SseFrameParser } from "./sse.js";

/**
 * FrameHandler receives one framed record as readEventStream decodes it. It is
 * awaited, so returning a promise backpressures the read: the next chunk is
 * pulled only once the current frame is handled. Returning (or resolving to)
 * `true` asks the reader to stop early: the caller has seen its own end-of-stream
 * marker and need not wait for the body to close.
 */
export type FrameHandler = (frame: SseFrame) => boolean | void | Promise<boolean> | Promise<void>;

/**
 * EventStreamOutcome reports why readEventStream returned: `stopped` when a frame
 * handler asked to stop early (it recognized the caller's terminator), `ended`
 * when the body closed on its own with no such request.
 */
export type EventStreamOutcome = "stopped" | "ended";

/**
 * readEventStream reads a `text/event-stream` body to its end. It pulls each chunk from the body's
 * reader, decodes it as UTF-8 across reads (so a character two reads split arrives whole), frames
 * it with {@link SseFrameParser}, and hands every frame to `onFrame`. It knows nothing of the
 * payload's shape or vocabulary: the caller decodes and validates each frame's data. Awaiting
 * `onFrame` lets a slow handler backpressure the read, and a handler that returns `true` stops
 * the read at once rather than waiting on the producer to hang up. It returns `stopped` when a
 * handler stopped the read and `ended` when the body closed first.
 *
 * `onLastEventId`, where the caller passes one, receives the stream's last event ID (see
 * {@link SseFrameParser.lastEventId}) whenever it moves to a value the frames handed to `onFrame`
 * do not carry: after a record that names an `id:` and carries no `data:`, which dispatches no
 * frame, and after an empty `id:`, which clears the position to the empty string while the frame's
 * own id reads empty either way. An empty `id:` is reported even before the stream names any other
 * position, so a cursor carried over from an earlier connection is dropped, while a stream that
 * names no `id:` at all reports nothing and leaves it where it was. A frame carries its record's
 * id itself, so a caller keeping a resume cursor records both, and its cursor is the position a
 * reconnect resumes from. The callback runs once the frames a read completed are handled, so the
 * position it reports never passes a frame `onFrame` has not seen, and a read that stops or fails
 * before then reports none.
 *
 * A producer that never terminates a record is the one fault the reader raises on its own: past
 * the parser's cap the read throws `SseBufferOverflowError` rather than buffer without bound.
 * That is deliberately not an outcome: `stopped` and `ended` both describe a stream that framed
 * what it was sent, and a caller reconnecting on a clean close must not mistake a broken producer
 * for one.
 *
 * The reader's lock is released however the read finishes, and the body is left as it is: after
 * `stopped` or a throw, the connection behind it stays open until the caller, whose body it is,
 * cancels it or aborts the request that opened it.
 */
export const readEventStream = async (
  body: ReadableStream<Uint8Array>,
  onFrame: FrameHandler,
  onLastEventId?: (lastEventId: string) => void,
): Promise<EventStreamOutcome> => {
  const reader = body.getReader();
  // `ignoreBOM` hands a leading byte-order mark through to the parser, which drops the one the
  // standard allows. A decoder that dropped it as well would drop two.
  const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
  const parser = new SseFrameParser();
  // The position the caller can already tell: the last id a frame carried or the callback
  // reported, and undefined until the stream names one. The parser's moving past it is what the
  // callback reports.
  let known: string | undefined;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        return "ended";
      }

      for (const frame of parser.push(decoder.decode(value, { stream: true }))) {
        if (frame.id !== "") {
          known = frame.id;
        }

        const stop = await onFrame(frame);
        if (stop) {
          return "stopped";
        }
      }

      const position = parser.lastEventId;
      if (position !== undefined && position !== known) {
        known = position;
        onLastEventId?.(position);
      }
    }
  } finally {
    // Releasing the lock lets an aborted or abandoned body be garbage-collected
    // even when the read stops early on the caller's terminator or an abort.
    reader.releaseLock();
  }
};
