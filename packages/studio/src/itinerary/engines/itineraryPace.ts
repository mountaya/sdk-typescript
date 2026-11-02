import type { Mountaya } from "@mountaya/client";
import { MountayaElementsError } from "@mountaya/elements/errors";

import { notifyListeners } from "../../rules/listeners.js";
import { MAX_TIMER_MS } from "../../seams/rules/clock.js";
import { fetchItineraryPace, type ItineraryPaceResult } from "../handlers/restItineraryPace.js";
import type { ItinerarySurface } from "../rules/export.js";

/**
 * PACE_DEBOUNCE_MS is how long a rate holds still before its re-time is asked for, in
 * milliseconds.
 *
 * The control is a stepper and a typed field, so a reader reaching 6.5 km/h passes through 4.5,
 * 5.0, 5.5 and 6.0 on the way. Every one of those is a legitimate question and none of them is
 * the one being asked, so the request follows the value that stops moving. The server's own
 * `Cache-Control` on a published read is the other line of defence, for a reader who steps back
 * to a rate they already asked for; this one is for the rates nobody wanted.
 */
const PACE_DEBOUNCE_MS = 250;

/**
 * PACE_ANSWER_CAPACITY is how many answers one engine keeps: the questions it was answered most
 * recently, each one itinerary at one revision, rate and surface. A reader who scrubs a stepper
 * across several itineraries keeps the latest of them and no more.
 */
export const PACE_ANSWER_CAPACITY = 32;

/**
 * ItineraryPaceConfig is what one re-time is asked with, all of it replaceable mid-life through
 * {@link ItineraryPaceEngine.configure}.
 */
export interface ItineraryPaceConfig {
  /**
   * The client the re-time is asked through, or undefined while the host has none, in which case
   * the engine asks nothing and answers null.
   *
   * Required even so, because an engine without a client is silent: a key the caller has to
   * write makes forgetting it a compile error rather than a pace readout that never moves.
   *
   * Compared by identity. The client carries the credential, and with no `surface` named the
   * credential decides which copy is re-timed, so a replaced client drops every answer the
   * previous one gave and asks again: hand over the same object for as long as the credential
   * stands.
   */
  readonly client: Mountaya | undefined;
  /** The itinerary to re-time, or null while there is none. */
  readonly itineraryId: string | null;
  /**
   * The reader's own pace on level ground, in km/h, or null while no rate is set.
   *
   * km/h whatever the surface displays: it is the wire unit, so a surface showing mph, min/km or
   * min/mi converts before it gets here.
   */
  readonly speedKmh: number | null;
  /**
   * Which copy of the itinerary to re-time. Omitted, the credential decides, which is the draft
   * for a member; `"published"` re-times the last publication whoever asks.
   */
  readonly surface?: ItinerarySurface | undefined;
  /**
   * Which state of the itinerary the re-time is asked about: any value that differs whenever the
   * itinerary changed under the id it keeps, such as its last-update instant or a counter the
   * host steps on each edit.
   *
   * Two revisions are one when they are of one type and write the same text, which is what `===`
   * answers for every value but `NaN`: the number 1 and the string "1" are two revisions, and a
   * `NaN`, which `Date.parse` answers for an instant it cannot read, is one revision however
   * often it is handed.
   *
   * An answer is kept for one revision of its itinerary. A configuration that names another
   * revision drops the answers the engine kept for that itinerary, aborts its re-time in flight,
   * shows null and asks again, since a draft edited under the same id is another route at the
   * same rate. Omitted, the itinerary is taken as unchanged for as long as the client stands,
   * which holds for a publication and not for a draft a member is editing.
   */
  readonly revision?: string | number | undefined;
}

/**
 * ItineraryPaceEngineOptions is the {@link ItineraryPaceConfig} an engine starts with, plus the
 * one setting that is fixed for its life.
 */
export interface ItineraryPaceEngineOptions extends ItineraryPaceConfig {
  /**
   * How long a rate holds still before its re-time is asked for, in milliseconds. Zero asks at
   * once. A whole or fractional number from 0 to 2,147,483,647, the longest delay a timer
   * honours.
   *
   * @default 250
   */
  readonly debounceMs?: number | undefined;
}

/** PaceRequest is one re-time the current configuration asks for, resolved and keyed. */
interface PaceRequest {
  readonly client: Mountaya;
  readonly itineraryId: string;
  readonly key: string;
  /** The configured revision as {@link revisionKey} writes it, which is how two are compared. */
  readonly revision: string;
  readonly speedKmh: number;
  readonly surface: ItinerarySurface | undefined;
}

/** KeptAnswer is one answer the engine keeps, with the state of the itinerary it was given for. */
interface KeptAnswer {
  readonly answer: ItineraryPaceResult;
  readonly itineraryId: string;
  /** The revision the answer was given for, as {@link revisionKey} writes it. */
  readonly revision: string;
}

/** InFlight is the one re-time on its way: the question it asks, and the controller aborting it. */
interface InFlight {
  readonly controller: AbortController;
  readonly key: string;
}

/**
 * isRateStep reports whether `next` asks about the same route as the answer `shown` gave: the same
 * itinerary at the same revision and on the same surface, through the same client, at another
 * rate. Only then does the previous answer describe what the reader is looking at while the next
 * one is asked for.
 */
const isRateStep = (shown: PaceRequest | null, next: PaceRequest): boolean =>
  shown !== null &&
  shown.client === next.client &&
  shown.itineraryId === next.itineraryId &&
  shown.revision === next.revision &&
  shown.surface === next.surface;

/**
 * revisionKey writes a revision as the text two revisions are compared by: its type, then its
 * value. Two revisions are one exactly when they write the same key.
 *
 * That is what `===` answers for every string and number but `NaN`, which is unequal to itself
 * there and one revision here: a host reading an instant `Date.parse` cannot read hands the same
 * `NaN` on every render, and an engine that read each as another revision would drop its answers
 * on every one. The type is written so the number 1 and the string "1" stay two revisions, and
 * so an omitted revision equals no string and no number.
 */
const revisionKey = (revision: string | number | undefined): string =>
  `${typeof revision}\0${revision ?? ""}`;

/**
 * paceKey identifies one answer: a re-time is a function of the itinerary as one revision holds
 * it, the rate and the surface, so each of those has exactly one answer and no two share one.
 *
 * The surface is part of it because the two surfaces answer differently: a member re-times the
 * draft unless it names the publication, so one itinerary at one rate has two answers, and a key
 * without the surface serves the draft's to a question about the publication. The revision is
 * part of it because a draft changes under the id it keeps, and it is taken as
 * {@link revisionKey} writes it, so the key and every comparison of two revisions agree on which
 * are one.
 */
const paceKey = (
  itineraryId: string,
  speedKmh: number,
  surface: ItinerarySurface | undefined,
  revision: string,
): string => [itineraryId, speedKmh, surface ?? "", revision].join("\0");

/**
 * debounceFrom reads the debounce an engine is constructed with, refusing a value no timer can
 * keep.
 *
 * @throws {MountayaElementsError} When `debounceMs` is not a finite number from 0 to
 * {@link MAX_TIMER_MS}. A `NaN` or a negative delay fires at once and an `Infinity` or an
 * oversized one fires at once too, so each would be a debounce that debounces nothing while
 * reading as a setting.
 */
const debounceFrom = (debounceMs: number | undefined): number => {
  if (debounceMs === undefined) {
    return PACE_DEBOUNCE_MS;
  }

  if (!Number.isFinite(debounceMs) || debounceMs < 0 || debounceMs > MAX_TIMER_MS) {
    throw new MountayaElementsError(
      `ItineraryPaceEngine: debounceMs is ${String(debounceMs)}; pass a number of milliseconds ` +
        `from 0 to ${MAX_TIMER_MS}, or omit it for ${PACE_DEBOUNCE_MS}.`,
    );
  }

  return debounceMs;
};

/**
 * ItineraryPaceEngine resolves the reader's OWN pace into the re-timed figures a profile
 * overlays: the itinerary's total at that rate, and every segment's duration and resolved speed
 * band, keyed by the segment's own id.
 *
 * The snapshot is null while no rate, itinerary or client is set, which is what restores the
 * author's committed figures with no request: dropping the override is a render away rather
 * than a round trip. Otherwise it is the answer for the current configuration. While the next
 * answer is being asked for after a RATE STEP (the same itinerary at the same revision and on the
 * same surface, through the same client, at another rate) it is the PREVIOUS one, deliberately:
 * clearing it would snap a header back to the author's duration for one frame per step, which
 * reads as the control losing the value the reader just typed. After any other change it is null
 * until the answer lands, because another itinerary's, another revision's, another surface's or
 * another credential's figures describe nothing the reader is looking at. A failed re-time
 * answers null, because the author's figures are still correct, and nothing reports the failure:
 * a pace readout that cannot be re-timed has nothing better to show than the figures it started
 * with.
 *
 * Every answer is the platform's, asked through {@link fetchItineraryPace}, whose docblock says
 * why a re-time is never rescaled on this side of the wire.
 *
 * Answers are kept by itinerary, revision, rate and surface for as long as the client stands, up to
 * a fixed number of them, the least recently read leaving first, and a request waits for the rate
 * to hold still for `debounceMs`, so a dragged stepper costs one request rather than one per click,
 * and a reader stepping back to a rate they already saw pays nothing. A replaced client drops them
 * all, since the credential it carries can change the answer, and a configuration that names
 * another {@link ItineraryPaceConfig.revision} drops the ones kept for its itinerary, since the
 * route they timed stands no longer. The debounce runs on the runtime's timer (`setTimeout`), not
 * the studio's `Clock` seam, because it keeps the rate a request is worth making at, which is no
 * duration the product chose, and a host that froze its clock would freeze every re-time with it.
 *
 * At most one re-time is in flight, and it is aborted the moment its question stops being the
 * one asked: the configuration moved on, the client was replaced, the last listener left, or the
 * engine was disposed. An aborted re-time leaves no answer behind, even one its transport
 * delivers anyway.
 *
 * The lifecycle is the listeners. Constructing one asks for nothing; the first subscriber asks
 * for the current configuration; the last unsubscribe parks, dropping the pending debounce and
 * aborting the request in flight. A parked engine asks for nothing and still answers by the rules
 * above, from the answers it keeps: a configuration handed to it before anybody subscribes shows
 * the answer kept for that question, the previous one across a rate step, and null otherwise.
 * React's StrictMode mounts, unmounts and mounts again, which parks and resumes within the
 * debounce and asks once. {@link ItineraryPaceEngine.dispose} is the latch, for an owner that is
 * not a component: a disposed engine keeps the snapshot it showed and every later call does
 * nothing.
 *
 * Every listener is told of a change, and one that throws stops neither the engine nor the
 * listeners after it: its fault reaches the program as an uncaught error on a microtask, and
 * never as the outcome of {@link ItineraryPaceEngine.configure}.
 *
 * @example
 * ```ts
 * declare const client: Mountaya;
 * declare const render: (pace: ReturnType<ItineraryPaceEngine["getSnapshot"]>) => void;
 *
 * const pace = new ItineraryPaceEngine({ client, itineraryId: "itin-1", speedKmh: 4.5 });
 * const release = pace.subscribe(() => render(pace.getSnapshot()));
 *
 * pace.configure({ client, itineraryId: "itin-1", speedKmh: 5 });
 * release();
 * ```
 */
export class ItineraryPaceEngine {
  private config: ItineraryPaceConfig;
  private readonly debounceMs: number;

  private snapshot: ItineraryPaceResult | null = null;
  /** The question the snapshot answers, or null while it is null. */
  private shown: PaceRequest | null = null;
  private readonly listeners = new Set<() => void>();

  /**
   * The answers the current client has given and the engine keeps, by their {@link paceKey}, in
   * the order they were last read: the first is the least recently read.
   */
  private readonly answers = new Map<string, KeptAnswer>();
  /** The re-time on its way, or null. */
  private inFlight: InFlight | null = null;

  private timer: ReturnType<typeof setTimeout> | null = null;

  /** Whether nobody is watching. A parked engine asks for nothing. */
  private parked = true;
  private disposed = false;

  /**
   * Constructing one holds the options and does nothing else: no timer and no request. A React
   * binding constructs during a render React is free to throw away, and a constructor with a
   * side effect would leave the discarded copy asking.
   *
   * @throws {MountayaElementsError} When `debounceMs` is not a finite number from 0 to
   * 2,147,483,647.
   */
  constructor(options: ItineraryPaceEngineOptions) {
    const { debounceMs, ...config } = options;
    this.debounceMs = debounceFrom(debounceMs);
    this.config = config;
  }

  /** getSnapshot returns the current answer, by reference and stable between changes. */
  getSnapshot(): ItineraryPaceResult | null {
    return this.snapshot;
  }

  /**
   * subscribe registers a listener for every change of the snapshot, and returns its own
   * unsubscribe.
   *
   * The first listener resumes the engine and the last one leaving parks it, which is the whole
   * lifecycle a component can express correctly: React tears an effect down and sets it up again
   * with the same object under StrictMode, so a latch here would leave a live surface bound to a
   * dead engine. A binding hands its framework a STABLE `subscribe`; a fresh closure per render
   * parks and resumes on every render.
   *
   * After {@link ItineraryPaceEngine.dispose} the listener is not held and is never told, and
   * the function returned does nothing.
   */
  subscribe(listener: () => void): () => void {
    if (this.disposed) {
      return () => undefined;
    }

    this.listeners.add(listener);

    if (this.parked) {
      this.parked = false;
      this.schedule();
    }

    return () => {
      this.listeners.delete(listener);

      if (this.listeners.size > 0 || this.parked) {
        return;
      }

      this.parked = true;
      this.cancelPending();
      this.abandon(null);
    };
  }

  /**
   * configure replaces the configuration, and asks again only when the question changed.
   *
   * A binding calls it on every render, so it compares the question the configuration asks (the
   * itinerary, its revision, the rate, the surface, and whether there is a client at all) and
   * does nothing when that is unchanged and the client is the same object. A client replaced by
   * another is a new question even when the rest is not: the credential it carries decides which
   * copy a re-time without a surface answers for, so the answers the previous client gave are
   * dropped, its request in flight is aborted, and the question is asked again through the new
   * client. Another {@link ItineraryPaceConfig.revision} of the same itinerary is a new question
   * too: the answers kept for that itinerary are dropped, its re-time in flight is aborted, and
   * the snapshot is null until the answer lands.
   *
   * Parked or not, the snapshot is settled for the new configuration before this returns: the
   * answer kept for it, the previous one across a rate step, or null. Only the request waits for a
   * subscriber.
   *
   * After {@link ItineraryPaceEngine.dispose} it does nothing: the configuration is not taken and
   * the snapshot stays the one the engine showed.
   */
  configure(config: ItineraryPaceConfig): void {
    if (this.disposed) {
      return;
    }

    const before = this.request()?.key ?? null;
    const replacesClient = config.client !== this.config.client;
    this.config = config;

    if (replacesClient) {
      this.answers.clear();
      this.abandon(null);
    }

    const request = this.request();

    if (request !== null) {
      this.forgetOtherRevisions(request);
    }

    if (replacesClient || (request?.key ?? null) !== before) {
      this.schedule();
    }
  }

  /**
   * dispose drops the pending debounce and every listener and aborts the re-time in flight, for
   * good.
   *
   * It changes nothing a reader holds: {@link ItineraryPaceEngine.getSnapshot} goes on returning
   * the snapshot the engine showed when it was disposed, the answer included, and no listener is
   * told. Idempotent, and every call after it is a no-op rather than an error: an owner torn
   * down mid-step should not have to guard the calls it already queued.
   */
  dispose(): void {
    if (this.disposed) {
      return;
    }

    this.disposed = true;
    this.parked = true;
    this.cancelPending();
    this.abandon(null);
    this.listeners.clear();
  }

  /** request resolves the current configuration into the re-time it asks for, or null. */
  private request(): PaceRequest | null {
    const { client, itineraryId, speedKmh, surface } = this.config;

    if (client === undefined || !itineraryId || speedKmh === null) {
      return null;
    }

    const revision = revisionKey(this.config.revision);

    return {
      client,
      itineraryId,
      key: paceKey(itineraryId, speedKmh, surface, revision),
      revision,
      speedKmh,
      surface,
    };
  }

  /** readKept answers the answer kept for `key`, which becomes the most recently read. */
  private readKept(key: string): KeptAnswer | undefined {
    const kept = this.answers.get(key);
    if (kept !== undefined) {
      this.answers.delete(key);
      this.answers.set(key, kept);
    }

    return kept;
  }

  /**
   * keep holds an answer as the most recently read, and drops the least recently read beyond
   * {@link PACE_ANSWER_CAPACITY}.
   */
  private keep(key: string, kept: KeptAnswer): void {
    this.answers.delete(key);
    this.answers.set(key, kept);
    for (const oldest of this.answers.keys()) {
      if (this.answers.size <= PACE_ANSWER_CAPACITY) {
        break;
      }

      this.answers.delete(oldest);
    }
  }

  /**
   * forgetOtherRevisions drops every answer kept for the itinerary `request` names under another
   * revision than the one it names, two revisions being one as {@link revisionKey} writes them.
   * Another itinerary's answers stay.
   */
  private forgetOtherRevisions(request: PaceRequest): void {
    for (const [key, kept] of this.answers) {
      if (kept.itineraryId === request.itineraryId && kept.revision !== request.revision) {
        this.answers.delete(key);
      }
    }
  }

  /**
   * schedule answers the current configuration: at once when it can, after the debounce
   * otherwise. The re-time in flight for any other question is aborted first, and the previous
   * answer stays on screen only across a rate step (see {@link isRateStep}). A parked engine
   * answers as far as it can without asking, and its first subscriber asks the rest.
   */
  private schedule(): void {
    this.cancelPending();

    if (this.disposed) {
      return;
    }

    const request = this.request();
    this.abandon(request?.key ?? null);

    if (request === null) {
      this.commit(null, null);

      return;
    }

    const kept = this.readKept(request.key);

    if (kept !== undefined) {
      this.commit(kept.answer, request);

      return;
    }

    if (!isRateStep(this.shown, request)) {
      this.commit(null, null);
    }

    // Parked, nothing is asked: the snapshot is settled, and the first subscriber asks the rest.
    if (this.parked) {
      return;
    }

    if (this.debounceMs === 0) {
      this.ask(request);

      return;
    }

    // Resolved again when the debounce elapses rather than captured now. The key cannot change in
    // between, since every change of it reschedules, but the client can, and the client that asks
    // is the one configured once the rate has held still.
    this.timer = setTimeout(() => {
      this.timer = null;
      const current = this.request();

      if (current !== null) {
        this.ask(current);
      }
    }, this.debounceMs);
  }

  /**
   * ask resolves one request, unless the same question is already on its way, in which case the
   * answer that lands serves it.
   */
  private ask(request: PaceRequest): void {
    const kept = this.readKept(request.key);

    if (kept !== undefined) {
      this.commit(kept.answer, request);

      return;
    }

    if (this.inFlight?.key === request.key) {
      return;
    }

    const inFlight: InFlight = { controller: new AbortController(), key: request.key };
    this.inFlight = inFlight;

    fetchItineraryPace(request.client, request.itineraryId, {
      signal: inFlight.controller.signal,
      speedKmh: request.speedKmh,
      surface: request.surface,
    }).then(
      (answer) => {
        if (!this.settle(inFlight)) {
          return;
        }

        this.keep(request.key, {
          answer,
          itineraryId: request.itineraryId,
          revision: request.revision,
        });
        if (this.isLive(request.key)) {
          this.commit(answer, request);
        }
      },
      () => {
        if (this.settle(inFlight) && this.isLive(request.key)) {
          this.commit(null, null);
        }
      },
    );
  }

  /**
   * settle retires a re-time that has landed, and reports whether its answer still counts: false
   * for one aborted before it landed, whatever its transport delivered.
   */
  private settle(inFlight: InFlight): boolean {
    if (this.inFlight === inFlight) {
      this.inFlight = null;
    }

    return !inFlight.controller.signal.aborted;
  }

  /**
   * abandon aborts the re-time in flight unless it asks `keep`, the key the configuration asks
   * for now; null keeps none.
   */
  private abandon(keep: string | null): void {
    if (this.inFlight === null || this.inFlight.key === keep) {
      return;
    }

    this.inFlight.controller.abort();
    this.inFlight = null;
  }

  /** isLive reports whether an answer for `key` is still the one the snapshot should show. */
  private isLive(key: string): boolean {
    return !this.parked && !this.disposed && this.request()?.key === key;
  }

  private cancelPending(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  /** commit shows `snapshot`, the answer to `answers`, and tells every listener when it changed. */
  private commit(snapshot: ItineraryPaceResult | null, answers: PaceRequest | null): void {
    if (this.disposed) {
      return;
    }

    this.shown = snapshot === null ? null : answers;

    if (snapshot === this.snapshot) {
      return;
    }

    this.snapshot = snapshot;
    notifyListeners(this.listeners);
  }
}
