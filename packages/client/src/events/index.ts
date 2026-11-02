/**
 * The Server-Sent Events half of talking to Mountaya: a frame parser that turns a
 * `text/event-stream` byte stream into decoded records, a reader that drives a `Response` body
 * through it frame by frame, and an opener that wires those over a fetch the caller supplies,
 * with resume and abort.
 *
 * It lives in this package, beside the transport, because a stream is a request to Mountaya and
 * the credential contract for one is not a second thing. `MountayaTransport.applyAuth` exists
 * for exactly this call: which header a share token rides in, that a session token accompanies
 * a publishable key rather than replacing it, that a cookie credential asks for the cookie. The
 * seam and the stream opener that uses it belong in one package for that reason: a host that
 * rebuilds either half gets one that agrees with this one until one of them learns something.
 *
 * It is a SEPARATE ENTRY rather than part of the root barrel, and both halves of that matter. A
 * consumer reading REST and GraphQL pays nothing for a stream reader they never open, which a
 * `transport.stream()` convenience could not preserve: a class method referencing an import is
 * not something a bundler drops. And a consumer who does open one reaches for
 * `@mountaya/client/events` rather than for a second package with its own version.
 *
 * The reader itself publishes no vocabulary: `decode` returns the caller's own type, `onFrame`
 * decides what is terminal, and the resume cursor is the caller's to keep, from each frame's id and
 * each position `onLastEventId` reports. What sits beside it are the two vocabularies the CONTRACT
 * declares, a collaboration stream's frame kinds and an agent run's events, each as a transport
 * that binds them to a client. Those are not the reader growing an opinion: they are generated
 * types plus the policy a generated type cannot state, and a consumer driving either feed would
 * otherwise transcribe both by hand.
 *
 * A reconnection POLICY is not published, and that is the line. Each transport reports how a
 * stream failed and whether reopening could help; deciding to reopen, and when, belongs to the
 * session above it.
 */

export type {
  AgentEvent,
  AgentInput,
  AgentStreamCloseReason,
  AgentStreamFrame,
  AgentStreamHandlers,
  AgentSubscribeOptions,
  AgentTransport,
  AgentWriteOptions,
} from "./rules/agent.js";
export {
  agentTerminalEventTypes,
  createAgentTransport,
  decodeAgentFrame,
} from "./rules/agent.js";
export type {
  CollabDurableChange,
  CollabEvent,
  CollabSignal,
  CollabSignalResult,
  CollabStreamCloseReason,
  CollabStreamErrorOptions,
  CollabStreamFrame,
  CollabStreamHandlers,
  CollabStreamResource,
  CollabSubscribeOptions,
  CollabTransport,
} from "./rules/collab.js";
export { createCollabTransport, decodeCollabFrame } from "./rules/collab.js";
export type { EventStreamOutcome, FrameHandler } from "./rules/eventStream.js";
export { readEventStream } from "./rules/eventStream.js";
export type { OpenSseStreamOptions } from "./rules/openSseStream.js";
export { openSseStream } from "./rules/openSseStream.js";
export type { SseFrame } from "./rules/sse.js";
export { MAX_SSE_BUFFER_CHARS, SseBufferOverflowError, SseFrameParser } from "./rules/sse.js";
