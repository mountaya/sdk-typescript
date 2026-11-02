/**
 * `@mountaya/studio/engines`: the studio's stateful machines, each one object a binding drives.
 *
 * Every engine here has one shape, the one `SearchEngine` in `@mountaya/elements/search` has: a
 * constructor that takes its options and does nothing else,
 * `getSnapshot` and `subscribe` over one value (which are exactly the two arguments React's
 * `useSyncExternalStore` takes), `configure` for the inputs a surface hands over on every render,
 * and `dispose()` as the latch for an owner that is not a component. The listeners are the
 * lifecycle: the first subscriber resumes an engine and the last unsubscribe parks it, so a
 * framework that mounts, unmounts and mounts again in one tick leaves it asking once.
 *
 * Time follows one rule across them. A duration the product chose (a banner's dwell, a hint that
 * re-reads the time each minute) comes from the `Clock` seam a host may replace. A debounce or a
 * throttle keeps a rate instead, such as the rate a request is worth making at, so it runs on the
 * runtime's timer (`setTimeout`) and is an option of the engine, the way `SearchEngine` takes
 * `debounceMs`: a host that froze its clock would otherwise freeze every such engine with it.
 *
 * An entry of its own rather than names on the root, for the reason the root is kept narrow: the
 * root is the rules a segment chain obeys, and an engine carries a client, a timer and a
 * lifecycle that a consumer reading those rules should not have to type-check. Import it when you
 * bind a surface of your own; the studio's components already bind theirs.
 *
 * One export is an ask rather than a machine: `askFramingPageForSession`, the hosted embed's
 * request to the page that frames it for a session token. It is the `mint` a `SessionTokenEngine`
 * of `@mountaya/client` takes, and that engine is the machine that schedules it.
 */

export {
  type EmbedFramingCollection,
  type EmbedFramingConfig,
  EmbedFramingEngine,
  type EmbedFramingSnapshot,
} from "../embed/engines/embedFraming.js";
export {
  type EmbedReadyConfig,
  EmbedReadyEngine,
  type EmbedReadyEngineOptions,
  type EmbedReadySnapshot,
} from "../embed/engines/embedReady.js";
export {
  type AskFramingPageForSessionOptions,
  askFramingPageForSession,
  FRAMING_PAGE_SESSION_TIMEOUT_MS,
  type FramingPageMessage,
  type FramingPageWindow,
} from "../embed/engines/framingPageSession.js";
export {
  type ItineraryPaceConfig,
  ItineraryPaceEngine,
  type ItineraryPaceEngineOptions,
} from "../itinerary/engines/itineraryPace.js";
export {
  ProfileMarkerEngine,
  type ProfileMarkerEngineOptions,
} from "../itinerary/engines/profileMarker.js";
export type { ItineraryPaceResult } from "../itinerary/handlers/restItineraryPace.js";
export {
  type SegmentDraftConfig,
  type SegmentDraftContext,
  SegmentDraftEngine,
  type SegmentDraftEngineOptions,
  type SegmentDraftEngineSnapshot,
} from "../segments/engines/segmentDraft.js";
export {
  type ShareLinkActionOutcome,
  type ShareLinkConfig,
  type ShareLinkDispatch,
  ShareLinkEngine,
  type ShareLinkEngineOptions,
  type ShareLinkFailure,
  type ShareLinkRead,
  type ShareLinkReadResult,
  type ShareLinkSnapshot,
} from "../share/engines/shareLink.js";
export {
  type ZoneFormConfig,
  type ZoneFormDispatch,
  ZoneFormEngine,
  type ZoneFormEngineOptions,
  type ZoneFormSnapshot,
} from "../zones/engines/zoneForm.js";
