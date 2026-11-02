import { MountayaElementsError } from "@mountaya/elements/errors";
import type { BoundingBox } from "@mountaya/elements/map-client";

import { notifyListeners, surfaceFault } from "../../rules/listeners.js";
import { type Clock, MAX_TIMER_MS } from "../../seams/rules/clock.js";
import type { ReadyMessage } from "../rules/bridgeMessages.js";
import {
  buildReadyPayload,
  EMBED_COVER_MAX_MS,
  resolveFramedError,
} from "../rules/readyProtocol.js";

/**
 * EmbedReadyConfig is what an embed's ready events are assembled from, all of it replaceable
 * mid-life through {@link EmbedReadyEngine.configure} and read when an event is posted.
 */
export interface EmbedReadyConfig {
  /** The itinerary the store has active, or null while none is, reported as the settled content. */
  readonly activeItineraryId: string | null;
  /** The store's terrain slug, empty until the display seed has landed. */
  readonly activeTerrain: string;
  /** The embed config's terrain slug, reported while the store's terrain is still empty. */
  readonly configTerrain: string;
  /** The itinerary the embed config asks for, or null for an embed of the base map alone. */
  readonly configuredItineraryId: string | null;
  /**
   * Whether the configured itinerary's detail failed to load, which a settle reports as
   * `"not_found"`: the host asked for content that never resolved.
   */
  readonly itineraryFailed: boolean;
  /**
   * Receives each ready event, everything but the `type` the host bridge stamps on: an embed in an
   * iframe posts it to the parent page. Omitted where nobody listens (a share page), and the cover
   * still lifts. One that throws stops nothing: the cover has lifted by then, and its fault
   * reaches the program as an uncaught error on a microtask.
   */
  readonly onReady?: ((payload: Omit<ReadyMessage, "type">) => void) | undefined;
}

/**
 * EmbedReadyEngineOptions is the {@link EmbedReadyConfig} an engine starts with, plus the settings
 * fixed for its life.
 */
export interface EmbedReadyEngineOptions extends EmbedReadyConfig {
  /**
   * Where the deadline's time comes from. The deadline is a duration the product chose rather than
   * a rate, so it waits on the studio's `Clock` seam, and a host that renders an embed frame by
   * frame, or tests one, moves it by hand.
   */
  readonly clock: Clock;
  /**
   * How long the cover waits for the initial view to settle before it lifts anyway, in
   * milliseconds, counted from the first subscriber. When it passes with no settle, the host is
   * told `"timeout"`. A whole or fractional number from 0 to 2,147,483,647, the longest delay a
   * timer honours.
   *
   * @default 8000
   */
  readonly timeoutMs?: number | undefined;
}

/** EmbedReadySnapshot is what an {@link EmbedReadyEngine} answers: whether the cover still shows. */
export interface EmbedReadySnapshot {
  /**
   * Whether the loading cover is up: true from the start until the first settle or the deadline,
   * and false for good after either.
   */
  readonly covered: boolean;
}

/**
 * Deadline is one armed deadline: the record the engine compares when the clock runs it, and the
 * cancel the clock handed back for it.
 */
interface Deadline {
  cancel: () => void;
}

/** coveredSnapshot is the answer while the cover is up: one object, so its identity is stable. */
const coveredSnapshot: EmbedReadySnapshot = { covered: true };

/** revealedSnapshot is the answer once the cover has lifted, for good. */
const revealedSnapshot: EmbedReadySnapshot = { covered: false };

/**
 * timeoutFrom reads the deadline an engine is constructed with, refusing a value no timer can keep.
 *
 * @throws {MountayaElementsError} When `timeoutMs` is not a finite number from 0 to
 * {@link MAX_TIMER_MS}. A `NaN` or a negative delay fires at once, and so does an `Infinity` or an
 * oversized one, so each would be a deadline that lifts the cover before the view has had any time
 * to settle while reading as a setting.
 */
const timeoutFrom = (timeoutMs: number | undefined): number => {
  if (timeoutMs === undefined) {
    return EMBED_COVER_MAX_MS;
  }

  if (!Number.isFinite(timeoutMs) || timeoutMs < 0 || timeoutMs > MAX_TIMER_MS) {
    throw new MountayaElementsError(
      `EmbedReadyEngine: timeoutMs is ${String(timeoutMs)}; pass a number of milliseconds ` +
        `from 0 to ${MAX_TIMER_MS}, or omit it for ${EMBED_COVER_MAX_MS}.`,
    );
  }

  return timeoutMs;
};

/**
 * EmbedReadyEngine is the machine behind an embed's cold-load cover and its ready handshake with
 * the page that hosts it.
 *
 * The cover is up from the start, so a visitor never sees the map's default, off-route centre
 * before the embed frames its content. It lifts on the first of two things:
 *
 * - **A settle.** {@link EmbedReadyEngine.settle} reports that the initial view has painted,
 *   framed on the given bounds (see `EmbedFramingEngine`). The cover lifts and a ready event is
 *   posted through `onReady`, assembled by `buildReadyPayload` with the error `resolveFramedError`
 *   answers. Every settle posts one, the cold load's and each content switch's alike, so a host
 *   learns what settled after every switch.
 * - **The deadline.** `timeoutMs` after the first subscriber with nothing settled, the cover lifts
 *   whatever the framing reports, so a stalled tile fetch or a failure the framing cannot observe
 *   never leaves a visitor facing an opaque plate, and a ready event with the error `"timeout"` is
 *   posted, so a host waiting on the event is never left hanging. A settle drops the deadline, so
 *   it never contradicts an event already sent.
 *
 * Once lifted the cover stays down: a content switch reframes under the reader's eyes rather than
 * behind a plate.
 *
 * The configuration is read when an event is posted, so a settle reports the itinerary and the
 * terrain as they stand then. Replacing it never moves the deadline, which is counted from the
 * first subscriber however often the surface re-renders.
 *
 * Time follows the engines' rule: the deadline is a duration the product chose, so it waits on
 * the `clock` option, the studio's `Clock` seam, and never on the runtime's own timer.
 *
 * A host's `onReady` that throws, and a listener that throws, stop neither the engine nor the
 * listeners after it. Each is called from a settle the framing engine reports at the end of a
 * paint's promise, or from the clock's own timer at the deadline, where a throw left to travel
 * would read as that caller's own failure. The fault leaves through `surfaceFault` and
 * `notifyListeners`: an uncaught error on a microtask, for the program that handed the callback
 * over.
 *
 * The lifecycle is the listeners. Constructing one arms nothing; the first subscriber arms the
 * deadline while the cover is up; the last unsubscribe parks: the deadline is dropped, and a
 * settle reported while parked lifts nothing and posts nothing. The next subscriber arms a fresh
 * deadline. React's StrictMode mounts, unmounts and mounts again in one pass, which parks and
 * resumes and leaves one deadline armed. {@link EmbedReadyEngine.dispose} is the latch, for an
 * owner that is not a component.
 *
 * @example
 * ```ts
 * declare function notifyHostPage(payload: Omit<ReadyMessage, "type">): void;
 * declare const cover: { toggle(covered: boolean): void };
 *
 * const ready = new EmbedReadyEngine({
 *   activeItineraryId: null,
 *   activeTerrain: "",
 *   clock: systemClock(),
 *   configTerrain: "topo",
 *   configuredItineraryId: "itin-1",
 *   itineraryFailed: false,
 *   onReady: (payload) => notifyHostPage(payload),
 * });
 * const release = ready.subscribe(() => cover.toggle(ready.getSnapshot().covered));
 *
 * ready.settle([6.8, 45.8, 7.1, 46]);
 * release();
 * ```
 */
export class EmbedReadyEngine {
  private config: EmbedReadyConfig;
  private readonly clock: Clock;
  private readonly timeoutMs: number;

  private snapshot: EmbedReadySnapshot = coveredSnapshot;
  private readonly listeners = new Set<() => void>();

  /** The deadline waiting on the clock, or null while none is. */
  private deadline: Deadline | null = null;

  /** Whether nobody is watching. A parked engine arms nothing and posts nothing. */
  private parked = true;
  private disposed = false;

  /**
   * Constructing one holds the options and does nothing else: no deadline is armed and nothing is
   * posted. A React binding constructs during a render React is free to throw away, and a
   * constructor with a side effect would leave the discarded copy waiting.
   *
   * @throws {MountayaElementsError} When `timeoutMs` is not a finite number from 0 to
   * 2,147,483,647.
   */
  constructor(options: EmbedReadyEngineOptions) {
    const { clock, timeoutMs, ...config } = options;
    this.clock = clock;
    this.timeoutMs = timeoutFrom(timeoutMs);
    this.config = config;
  }

  /** getSnapshot returns the current answer, by reference and stable between changes. */
  getSnapshot(): EmbedReadySnapshot {
    return this.snapshot;
  }

  /**
   * subscribe registers a listener for every change of the snapshot, and returns its own
   * unsubscribe, which is idempotent.
   *
   * The first listener resumes the engine and the last one leaving parks it, which is the whole
   * lifecycle a component can express correctly: React tears an effect down and sets it up again
   * with the same object under StrictMode, so a latch here would leave a live surface bound to a
   * dead engine. A binding hands its framework a STABLE `subscribe`; a fresh closure per render
   * parks and resumes on every render.
   */
  subscribe(listener: () => void): () => void {
    if (this.disposed) {
      return () => undefined;
    }

    const subscription = (): void => listener();
    this.listeners.add(subscription);

    if (this.parked) {
      this.parked = false;
      this.arm();
    }

    return () => {
      if (!this.listeners.delete(subscription) || this.listeners.size > 0 || this.parked) {
        return;
      }

      this.parked = true;
      this.disarm();
    };
  }

  /**
   * configure replaces the configuration the next ready event is assembled from. It moves nothing:
   * the deadline stays where it is and a posted event stays posted, so a binding calls it after
   * every render at the cost of an assignment.
   */
  configure(config: EmbedReadyConfig): void {
    if (!this.disposed) {
      this.config = config;
    }
  }

  /**
   * settle reports that the initial view has painted, framed on `bounds` (`[west, south, east,
   * north]`, the itinerary's or the collection's, or null when neither frames it): the cover lifts
   * and a ready event is posted.
   * Called on the cold load and again after every content switch, and each call posts. A call
   * while parked, or after {@link EmbedReadyEngine.dispose}, does nothing.
   */
  settle(bounds: BoundingBox | null): void {
    if (this.parked || this.disposed) {
      return;
    }

    const { configuredItineraryId, itineraryFailed } = this.config;
    this.disarm();
    this.reveal();
    this.post(bounds, resolveFramedError(configuredItineraryId, itineraryFailed));
  }

  /**
   * dispose drops the deadline and every listener, for good.
   *
   * Idempotent, and every call after it is a no-op rather than an error: an owner torn down
   * mid-load should not have to guard the calls it already queued.
   */
  dispose(): void {
    if (this.disposed) {
      return;
    }

    this.disposed = true;
    this.parked = true;
    this.disarm();
    this.listeners.clear();
  }

  /** arm waits out the deadline while the cover is up. */
  private arm(): void {
    if (!this.snapshot.covered || this.deadline !== null) {
      return;
    }

    // The deadline this call arms, compared when it fires, so a clock that still runs a cancelled
    // callback cannot lift a cover for a deadline the engine has since dropped. It is held before
    // the clock is asked: a clock that runs a zero delay at once fires inside `after`, before
    // there is a cancel to keep.
    const deadline: Deadline = { cancel: () => undefined };
    this.deadline = deadline;
    deadline.cancel = this.clock.after(this.timeoutMs, () => {
      if (this.deadline !== deadline) {
        return;
      }

      this.deadline = null;
      this.expire();
    });
  }

  /** disarm drops the deadline, if one is armed. */
  private disarm(): void {
    const deadline = this.deadline;
    this.deadline = null;
    deadline?.cancel();
  }

  /**
   * expire lifts the cover at the deadline and says `"timeout"`. It runs only for the deadline the
   * engine still holds, so the engine is watched and nothing has settled: a settle, a park and a
   * dispose each drop the deadline, and a lifted cover arms no other.
   */
  private expire(): void {
    this.reveal();
    this.post(null, "timeout");
  }

  /** post hands one ready event to the host, assembled from the configuration as it stands. */
  private post(bounds: BoundingBox | null, error: ReadyMessage["error"]): void {
    const { activeItineraryId, activeTerrain, configTerrain, onReady } = this.config;
    const payload = buildReadyPayload({
      activeItineraryId,
      activeTerrain,
      bounds,
      configTerrain,
      error,
    });

    try {
      onReady?.(payload);
    } catch (fault) {
      // The cover has lifted and every listener has heard by now, so there is nothing to undo,
      // and the callers are a settle at the end of a paint's promise and the clock's timer:
      // neither can catch it. The host's own program hears of its defect.
      surfaceFault(fault);
    }
  }

  /** reveal lifts the cover, and tells every listener when that is news. */
  private reveal(): void {
    if (this.snapshot === revealedSnapshot) {
      return;
    }

    this.snapshot = revealedSnapshot;
    notifyListeners(this.listeners);
  }
}
