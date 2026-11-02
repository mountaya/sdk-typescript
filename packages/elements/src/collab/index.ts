/**
 * `@mountaya/elements/collab`: the live collaboration engine.
 *
 * A session keeps one resource's event stream open (an itinerary's, a zone's, or an
 * organization's itinerary list), applies every frame it receives by dispatching a LOCAL tool
 * the CALLER names, and announces the local member's own selection, locks and drafts back
 * upstream. The bus is the sole surface that mutates the consumer's state, for a peer's frame
 * exactly as it is for a human click or a model's tool call.
 *
 * Which tools those are is {@link CollabTools}, and it is a seam rather than a constant for the
 * reason this whole entry point is renderer- and product-free: a session is a PROTOCOL reader.
 * `@mountaya/studio` publishes `studioCollabTools` as the studio's own names; a host
 * reconciling the same stream into their own store names theirs.
 *
 * What it is NOT is the wire. The frame vocabulary is the contract's (`CollabStreamEvent` and
 * its members, generated into `@mountaya/client`), and the transport that opens the
 * streams is `createCollabTransport` from `@mountaya/client/events`, because opening one means
 * calling `fetch` and this package never does. A session takes the transport as a seam, so a
 * consumer testing offline hands it {@link createCollabScriptedTransport} and drives the whole
 * loop with no network.
 *
 * The transport interface itself is deliberately NOT re-exported from here. It is the client's
 * type, a consumer reaches it as `@mountaya/client/events`, and a re-export would be a shim
 * whose only purpose is to let a package that must not name the data family name it anyway.
 * A caller that needs to spell the type without the specifier indexes this entry's own options:
 * `CollabEngineConfig["transport"]`.
 *
 * It is an opt-in subpath rather than part of the root barrel, for the reason every opt-in one
 * is: a consumer rendering a map pays nothing for a collaboration engine they never open.
 */

export type { CollabEngineConfig, CollabListEngineConfig } from "./engines/session.js";
export { CollabEngine, CollabListEngine, LIVE_SEGMENT_THROTTLE_MS } from "./engines/session.js";
export { TrailingThrottle, type TrailingThrottleOptions } from "./engines/trailingThrottle.js";
export type {
  CollabApplyInput,
  CollabContext,
  CollabDispatch,
  CollabListTools,
  CollabResourceKind,
  CollabResourceRef,
  CollabTools,
} from "./rules/dispatch.js";
export { COLLAB_RESOURCE_KINDS } from "./rules/dispatch.js";
export {
  emailLocalPart,
  type PeerNameResolver,
  peerDraftInitials,
} from "./rules/peerNames.js";
export type {
  CollabScriptedTransport,
  RecordedSignal,
  RecordedSubscribe,
  SignalResponder,
} from "./rules/scriptedTransport.js";
export { createCollabScriptedTransport } from "./rules/scriptedTransport.js";
