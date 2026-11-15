import type { Mountaya } from "@mountaya/client";
import { LIVE_SEGMENT_THROTTLE_MS, TrailingThrottle } from "@mountaya/elements/collab";
import type { ItinerarySegment, SegmentEditMode } from "@mountaya/elements/data";
import { MountayaElementsError } from "@mountaya/elements/errors";
import { buildSegmentGeometry, DIRECTIONS_VIA_MAX } from "@mountaya/elements/geo";
import type { MapClient, SegmentDraft } from "@mountaya/elements/map-client";
import type { SegmentRoute } from "@mountaya/elements/seams";

import type { StudioToolInputs, StudioToolOutputs } from "../../bus/contracts/studioTools.js";
import type { ToolBusContext, ToolBusDispatch, ToolResult } from "../../bus/rules/types.js";
import type { UiStoreApi } from "../../chrome/stores/uiStore.js";
import type { RouteAdvisory, RouteHazardMemo } from "../../itinerary/rules/routing.js";
import { notifyListeners, surfaceFault } from "../../rules/listeners.js";
import { MAX_TIMER_MS } from "../../seams/rules/clock.js";
import type { StudioStrings } from "../../strings/rules/en.js";
import { draftChangeDisposition } from "../rules/draftDisposition.js";
import { createHazardPromptGate, type HazardPromptGate } from "../rules/hazardPrompt.js";
import { buildLiveSegmentForDraft } from "../rules/liveSegmentProjection.js";
import { buildSegmentEditOptions, routeHazardConfirmation } from "../rules/segmentArming.js";
import {
  type SegmentEditSession,
  segmentEditSessionMark,
  synthesizeDraftSegment,
} from "../stores/segmentEdit.js";

/**
 * SegmentDraftContext is the part of a tool context a {@link SegmentDraftEngine} reads: the UI
 * store the segment edit session lives in, the client a routed edit resolves through, and the
 * confirm gate a route's hazards are put to.
 *
 * A studio's own tool context satisfies it structurally, so a binding hands over the context it
 * already dispatches with.
 */
export interface SegmentDraftContext extends ToolBusContext {
  /**
   * Where the client a directions edit routes through and a freehand edit analyses through comes
   * from. Absent, the editor is armed with neither resolver.
   */
  readonly api?: { readonly client: Mountaya } | undefined;
  /** The store holding the segment edit session the engine arms for and records into. */
  readonly ui: UiStoreApi;
}

/**
 * SegmentDraftConfig is what a segment edit's drafts run against, all of it replaceable mid-life
 * through {@link SegmentDraftEngine.configure}.
 */
export interface SegmentDraftConfig {
  /**
   * The bus the via ceiling's warning is raised through, as `studio.alert.show`, and a session
   * whose begin the map client refused is ended through, as `studio.itinerary.segment.editCancel`,
   * then told of through, as `studio.alert.show` again.
   *
   * A bus that rejects a dispatch is held, so the engine leaves no rejection unhandled: a
   * rejected cancel closes the refused session directly, and a rejected alert is dropped, since
   * nothing follows one.
   */
  readonly bus: ToolBusDispatch<SegmentDraftContext, StudioToolInputs, StudioToolOutputs>;
  /**
   * The map client the edit is armed on and its drafts are read from, or null while there is no
   * map, in which case nothing is armed.
   *
   * Required even so, because an engine without a client is silent: a key the caller has to write
   * makes forgetting it a compile error rather than an edit that never arms.
   *
   * Compared by identity. A replaced client is armed afresh and read from then on, and the
   * previous client's editor is left to the tool path, which owns every disposal.
   */
  readonly client: MapClient | null;
  /**
   * The live collaboration session the edit's live segment is handed to as the person drags, so
   * a peer previews it. Null or omitted on an itinerary nobody else is editing. The session paces
   * what it sends at its own rate, so every write the engine makes is handed over.
   */
  readonly collab?:
    | {
        /**
         * Sends the draft a peer should preview for one entity: the edit's live segment. A
         * session that relays any value, as `CollabEngine.sendDraft` does, fits.
         */
        readonly sendDraft: (
          entity: { readonly id: string; readonly kind: "segment" },
          draft: ItinerarySegment,
        ) => void;
      }
    | null
    | undefined;
  /**
   * The tool context the edit runs in. Compared by identity: another context arms the open
   * session again, since its client and its store may differ.
   */
  readonly context: SegmentDraftContext;
  /**
   * The words the via ceiling's warning and the route-hazard prompt are written in, and the
   * sentence a refused begin is told in (`editing.segmentEditBeginFailed`).
   */
  readonly strings: Pick<StudioStrings, "editing">;
}

/**
 * SegmentDraftEngineOptions is the {@link SegmentDraftConfig} an engine starts with, plus the one
 * setting that is fixed for its life.
 */
export interface SegmentDraftEngineOptions extends SegmentDraftConfig {
  /**
   * The window a burst of routed drafts is paced to before the live segment is written, in
   * milliseconds. The first route of a burst is written at once and the last one on the window's
   * trailing edge, so the profile never ends a step behind the geometry. Zero writes every route
   * as it arrives. A whole or fractional number from 0 to 2,147,483,647, the longest delay a timer
   * honours.
   *
   * The default is the rate a collaboration session sends the same live segment at, so a peer's
   * preview advances as smoothly as the local profile.
   *
   * @default 60
   */
  readonly throttleMs?: number | undefined;
}

/**
 * SegmentDraftEngineSnapshot is what a {@link SegmentDraftEngine} answers: whether a segment edit
 * is armed, which one, and how many handles its latest draft holds.
 *
 * It names the segment it answers for, so a reader holding a snapshot knows which edit it counts
 * and never takes one edit's count for the next one's.
 */
export interface SegmentDraftEngineSnapshot {
  /** Whether an edit is armed on the configured map client and its drafts are being read. */
  readonly armed: boolean;
  /** How the armed edit is authored, or null while nothing is armed. */
  readonly mode: SegmentEditMode | null;
  /** The segment the armed edit stands for, or null while nothing is armed. */
  readonly segmentId: string | null;
  /**
   * The handles the armed edit's latest draft holds: the vias of a directions edit, the vertices
   * of a freehand one. Zero until the first draft, and while nothing is armed.
   */
  readonly viaCount: number;
}

/** idleSnapshot is the answer while nothing is armed: one object, so its identity is stable. */
const idleSnapshot: SegmentDraftEngineSnapshot = {
  armed: false,
  mode: null,
  segmentId: null,
  viaCount: 0,
};

/** One {@link SegmentDraftEngine.subscribe} call, held by identity so each one leaves once. */
interface Subscription {
  readonly listener: () => void;
}

/**
 * Arming is what an armed edit was armed with. A change of any member arms it again, which is the
 * map client's no-op unless the segment, the mode or the seed changed.
 */
interface Arming {
  readonly activitySlug: string | null;
  readonly client: MapClient;
  readonly context: SegmentDraftContext;
  readonly draftColor: string | null;
  readonly mode: SegmentEditMode;
  readonly pinnedEnd: SegmentEditSession["pinnedEnd"];
  readonly pinnedStart: SegmentEditSession["pinnedStart"];
  readonly seedVias: SegmentEditSession["seedVias"];
  readonly segmentId: string;
}

/**
 * ListenKey is what one subscription to a map's drafts is for. A change of any member ends it and
 * starts another, which drops the live segment its routes projected.
 *
 * The open itinerary is part of it because a live segment is projected onto the itinerary it
 * belongs to: another itinerary's residue describes nothing the reader is editing.
 */
interface ListenKey {
  readonly client: MapClient;
  readonly context: SegmentDraftContext;
  readonly itineraryId: string | null;
  readonly mode: SegmentEditMode;
  readonly segmentId: string;
}

/**
 * RoutedDraft is one route a draft carried, with the handles it was routed for when the draft says
 * so: a programmatic draft re-applies the route its own handles resolved to, where an interactive
 * one carries the route of the handles before it until a new one resolves.
 */
interface RoutedDraft {
  readonly route: SegmentRoute;
  readonly routedFor: readonly (readonly number[])[] | undefined;
}

/** Listening is one subscription to a map's drafts, with the throttle pacing its routes. */
interface Listening extends ListenKey {
  /**
   * The route the last projection read and the live segment it wrote, or null before the first
   * one. A draft carrying that route again while the store still holds that segment has nothing
   * to write.
   */
  projected: { readonly liveSegment: ItinerarySegment; readonly route: SegmentRoute } | null;
  /** Ends the subscription. */
  release: () => void;
  /** The throttle pacing its routes, or null under a zero window, which writes each at once. */
  readonly throttle: TrailingThrottle<RoutedDraft> | null;
}

/** sameArming reports whether two armings would hand the map client the same inputs. */
const sameArming = (a: Arming, b: Arming): boolean =>
  a.client === b.client &&
  a.context === b.context &&
  a.segmentId === b.segmentId &&
  a.mode === b.mode &&
  a.activitySlug === b.activitySlug &&
  a.draftColor === b.draftColor &&
  a.pinnedEnd === b.pinnedEnd &&
  a.pinnedStart === b.pinnedStart &&
  a.seedVias === b.seedVias;

/** sameListenKey reports whether two subscriptions would read the same drafts for the same edit. */
const sameListenKey = (a: ListenKey, b: ListenKey): boolean =>
  a.client === b.client &&
  a.context === b.context &&
  a.itineraryId === b.itineraryId &&
  a.mode === b.mode &&
  a.segmentId === b.segmentId;

/**
 * throttleFrom reads the window an engine is constructed with, refusing a value no timer can keep.
 *
 * @throws {MountayaElementsError} When `throttleMs` is not a finite number from 0 to
 * {@link MAX_TIMER_MS}. A `NaN` or a negative window fires at once and an `Infinity` or an
 * oversized one fires at once too, so each would be a throttle that paces nothing while reading
 * as a setting.
 */
const throttleFrom = (throttleMs: number | undefined): number => {
  if (throttleMs === undefined) {
    return LIVE_SEGMENT_THROTTLE_MS;
  }

  if (!Number.isFinite(throttleMs) || throttleMs < 0 || throttleMs > MAX_TIMER_MS) {
    throw new MountayaElementsError(
      `SegmentDraftEngine: throttleMs is ${String(throttleMs)}; pass a number of milliseconds ` +
        `from 0 to ${MAX_TIMER_MS}, or omit it for ${LIVE_SEGMENT_THROTTLE_MS}.`,
    );
  }

  return throttleMs;
};

/**
 * SegmentDraftEngine is the machine behind a segment edit's drafts: it arms the map's segment
 * editor for the open edit session and turns every draft the editor reports into the store's
 * history, the live segment the elevation profile reads and the preview a collaborator sees.
 *
 * What it does, in the order a session meets it:
 *
 * - **Arming.** While a segment edit session is open in `context.ui` and a map client is set, the
 *   client is armed through `beginSegmentEdit` with {@link buildSegmentEditOptions}: a directions
 *   edit routes through `context.api.client`, a freehand edit analyses its line through it, and a
 *   click past the router's via ceiling raises a warning through `bus`. It is armed again when an
 *   arming input changes (the segment, the mode, the activity, the colour, a pin, the seed, the
 *   client or the context). The engine never ends an edit: the tool path that commits or cancels
 *   one owns the disposal, so parking or disposing leaves the map's editor where it is.
 * - **A refused begin.** A map client that refuses the begin (a directions edit with no activity
 *   or no router, a seed its drawing library refuses) has taken no edit. Nothing is armed, the
 *   session is ended through `studio.itinerary.segment.editCancel` on `bus`, the reader is told
 *   the edit did not open through `studio.alert.show`, in the bundle's
 *   `editing.segmentEditBeginFailed`, and the refusal reaches the program as an uncaught error on
 *   a microtask, never through the store write that woke the engine. Each happens once per
 *   refused session, however many times a surface parks and resumes the engine before the cancel
 *   lands. The session that follows is armed afresh.
 * - **Disposition.** Every draft is handed to {@link draftChangeDisposition}: a person's change
 *   while the co-pilot drives is dropped whole, a programmatic change is previewed and never
 *   recorded, and a person's change is recorded.
 * - **History.** A recorded draft is routed by its phase: a `live` frame of a drag moves the draft
 *   through `setSegmentEditLiveDraft`, and the `settled` draft closing it records one undo step
 *   through `pushSegmentDraft`, so a drag of any length is one step.
 * - **Live segment.** A draft carrying a route projects it onto the live segment through
 *   {@link buildLiveSegmentForDraft}, paced to `throttleMs`: the first route of a burst lands at
 *   once and the last one on the window's trailing edge. The same segment goes to `collab`. The
 *   map's editor hands its cached route to every draft until a new one resolves, so a draft
 *   carrying the route the last write read writes nothing while the store still holds what that
 *   write produced: a drag over one route rebuilds the profile once. A
 *   `live` frame with no route leaves the live segment as it stands. A `settled` draft with no
 *   route drops any pending route and falls back: to nothing for a persisted segment, so the
 *   profile shows the segment as saved, and to the draft's synthetic segment for one drawn from
 *   scratch, so its row stays visible. A programmatic draft with no route is the echo of an undo
 *   or a redo, which restored the live segment itself, so it is left untouched.
 * - **Hazards.** A routed line crossing a hazard the session has not accepted is put to
 *   `context.confirm` as {@link routeHazardConfirmation}, once per question however many routing
 *   round trips ask it, and the answer is remembered in the session, so the same way is not asked
 *   about twice in one edit. With no confirm gate the line is adopted.
 *
 * The snapshot names the armed edit and counts its latest draft's handles (see
 * {@link SegmentDraftEngineSnapshot}). It changes only when one of those does, never per frame of
 * a drag, so a surface following it re-renders once per handle added or removed. Every listener
 * is told of a change. One that throws stops neither the engine nor the listeners after it, and
 * its fault reaches the program as an uncaught error on a microtask.
 *
 * Time follows the engines' rule: the throttle keeps the rate a profile is worth rebuilding at,
 * which is no duration the product chose, so it runs on the runtime's timer through
 * `TrailingThrottle` with its window as the `throttleMs` option, and the engine takes no `Clock`.
 * A host that froze its clock would otherwise freeze every live profile with it.
 *
 * The lifecycle is the listeners. Constructing one arms nothing, reads no store and writes
 * nothing; the first subscriber starts watching the store and arms the open session; the last
 * unsubscribe parks: it stops reading the map's drafts, drops the pending route and clears the
 * live segment, so a surface mounted again over the same session starts from a clean slot until
 * the next route lands. React's StrictMode mounts, unmounts and mounts again, which parks and
 * resumes and leaves one subscription to the map's drafts. `dispose()` is the latch, for an owner
 * that is not a component. The callbacks the editor was armed with read the configuration when
 * they run, so a warning or a prompt raised after a locale change reads the new words.
 *
 * @example
 * ```ts
 * declare const map: MapClient;
 * declare const strings: StudioStrings;
 * declare const session: SegmentDraftConfig["collab"];
 *
 * const drafts = new SegmentDraftEngine({ bus, client: map, context: ctx, strings });
 * const release = drafts.subscribe(() => {
 *   console.log(drafts.getSnapshot().viaCount);
 * });
 *
 * drafts.configure({ bus, client: map, collab: session, context: ctx, strings });
 * release();
 * ```
 */
export class SegmentDraftEngine {
  private config: SegmentDraftConfig;
  private readonly throttleMs: number;

  private snapshot: SegmentDraftEngineSnapshot = idleSnapshot;
  private readonly subscriptions = new Set<Subscription>();

  /** The store the session is watched in, and the subscription watching it, while running. */
  private watching: { readonly release: () => void; readonly ui: UiStoreApi } | null = null;
  /** What the open edit was armed with, or null while nothing is armed. */
  private arming: Arming | null = null;
  /**
   * What the map client refused to arm, or null. Held until the session it was for closes or one
   * of its inputs changes, so a session on its way out is not handed to the map again. A park
   * keeps it: the session it names is still on its way out when the next subscriber arrives.
   */
  private refused: Arming | null = null;
  /** The subscription to the armed map's drafts, or null while nothing is armed. */
  private listening: Listening | null = null;
  /** The handles the armed edit's latest draft holds. */
  private viaCount = 0;

  /** Whether a reconcile is running, so one a store write starts inside it runs after it. */
  private reconciling = false;
  /** Whether the store changed during the running reconcile, which then runs again. */
  private stale = false;

  /** Whether nobody is watching. A parked engine arms nothing and reads no draft. */
  private parked = true;
  private disposed = false;

  /**
   * One dialog per hazard question, however many routing round trips ask it. Held for the
   * engine's life rather than per arming: a gate built beside the routing function would forget
   * the dialog already on screen, which is the state it exists to track.
   */
  private readonly hazardGate: HazardPromptGate = createHazardPromptGate((hazards) =>
    this.askAboutHazards(hazards),
  );

  /**
   * The session's record of accepted hazards, read and written through the store the engine is
   * configured with when the routing function asks. The store outlives every routing function
   * the editor is armed with, which is the point: an answer outlives a re-arm.
   */
  private readonly hazardMemo: RouteHazardMemo = {
    accept: (keys) => {
      this.config.context.ui.getState().acknowledgeRouteHazards(keys);
    },
    accepted: () =>
      this.config.context.ui.getState().segmentEditSession?.acknowledgedRouteHazards ?? [],
  };

  /**
   * Constructing one holds the options and does nothing else: nothing is armed, no store is read
   * and nothing is written. A React binding constructs during a render React is free to throw
   * away, and a constructor with a side effect would leave the discarded copy acting.
   *
   * @throws {MountayaElementsError} When `throttleMs` is not a finite number from 0 to
   * 2,147,483,647.
   */
  constructor(options: SegmentDraftEngineOptions) {
    const { throttleMs, ...config } = options;
    this.throttleMs = throttleFrom(throttleMs);
    this.config = config;
  }

  /** getSnapshot returns the current answer, by reference and stable between changes. */
  getSnapshot(): SegmentDraftEngineSnapshot {
    return this.snapshot;
  }

  /**
   * subscribe registers a listener for every change of the snapshot, and returns its own
   * unsubscribe, which is idempotent.
   *
   * The first listener starts the engine and the last one leaving parks it, which is the whole
   * lifecycle a component can express correctly: React tears an effect down and sets it up again
   * with the same object under StrictMode, so a latch here would leave a live surface bound to a
   * dead engine. Each call is its own subscription, so two owners subscribing one shared function
   * each hold the engine until they release it.
   */
  subscribe(listener: () => void): () => void {
    if (this.disposed) {
      return () => {};
    }

    const subscription: Subscription = { listener };
    this.subscriptions.add(subscription);

    if (this.parked) {
      this.parked = false;
      this.reconcile();
    }

    return () => {
      if (!this.subscriptions.delete(subscription) || this.subscriptions.size > 0) {
        return;
      }

      if (!this.parked) {
        this.park();
      }
    };
  }

  /**
   * configure replaces the configuration, and arms again only when an arming input changed.
   *
   * A binding calls it on every render, so a configuration carrying the same client and the same
   * context does nothing beyond the assignment: the bus, the collaboration session and the words
   * are read when they are used. A parked engine keeps the configuration for its next subscriber.
   */
  configure(config: SegmentDraftConfig): void {
    if (this.disposed) {
      return;
    }

    this.config = config;
    if (!this.parked) {
      this.reconcile();
    }
  }

  /**
   * dispose parks the engine and drops every listener, for good.
   *
   * Idempotent, and every call after it is a no-op rather than an error: an owner torn down
   * mid-edit should not have to guard the calls it already queued. A disposed engine writes no
   * store either: the cancel it dispatched for a refused begin runs on the bus, and a session that
   * cancel leaves open is not closed by the engine.
   *
   * The snapshot of a disposed engine reads `armed: false`. The engine holds a session and no
   * answer to a question, so there is nothing a reader could keep showing: the session is over
   * for this engine, and the snapshot says so.
   */
  dispose(): void {
    if (this.disposed) {
      return;
    }

    this.disposed = true;
    if (!this.parked) {
      this.park();
    }
    this.subscriptions.clear();
  }

  /**
   * reconcile brings the arming and the draft subscription in line with the store and the
   * configuration, then publishes the snapshot. A store write it makes, or one a listener makes
   * while it runs, runs it again once it finishes rather than inside it.
   */
  private reconcile(): void {
    if (this.parked) {
      return;
    }

    if (this.reconciling) {
      this.stale = true;

      return;
    }

    this.reconciling = true;
    try {
      do {
        this.stale = false;
        this.step();
      } while (this.stale && !this.parked);
    } finally {
      this.reconciling = false;
    }

    this.publish();
  }

  /** step is one pass of {@link SegmentDraftEngine.reconcile}. */
  private step(): void {
    const { client, context } = this.config;
    this.watch(context.ui);

    const state = context.ui.getState();
    const session = state.segmentEditSession;
    if (client === null || session === null || session.segmentId === "") {
      this.unlisten();
      this.arming = null;
      this.refused = null;

      return;
    }

    const key: ListenKey = {
      client,
      context,
      itineraryId: state.activeItinerary?.id ?? null,
      mode: session.mode,
      segmentId: session.segmentId,
    };
    if (this.listening !== null && !sameListenKey(this.listening, key)) {
      this.unlisten();
    }

    const arming: Arming = {
      activitySlug: session.activitySlug,
      client,
      context,
      draftColor: session.draftColor,
      mode: session.mode,
      pinnedEnd: session.pinnedEnd,
      pinnedStart: session.pinnedStart,
      seedVias: session.seedVias,
      segmentId: session.segmentId,
    };
    if (this.refused !== null && sameArming(this.refused, arming)) {
      return;
    }

    if (this.arming === null || !sameArming(this.arming, arming)) {
      try {
        client.beginSegmentEdit(
          buildSegmentEditOptions(session, {
            client: context.api?.client,
            confirmHazards: this.hazardGate,
            hazardMemo: this.hazardMemo,
            onViaCapRefused: () => this.refuseViaCap(),
          }),
        );
      } catch (refusal) {
        // The map took no edit, so nothing is armed and there is no draft to read.
        this.unlisten();
        this.arming = null;
        this.refused = arming;
        this.endRefused(context, segmentEditSessionMark(session), refusal);

        return;
      }

      // Recorded once the map took it: an arming recorded ahead of a refusal would read as armed.
      this.arming = arming;
      this.refused = null;
    }

    if (this.listening === null) {
      this.listen(key);
    }
  }

  /**
   * endRefused ends the session whose begin the map client refused, and hands the refusal to the
   * program.
   *
   * The session is ended by `studio.itinerary.segment.editCancel` through `bus`, the tool path
   * that owns every disposal: it gives back the lock the begin took and ends whatever edit the map
   * still holds. Where that tool does not answer `ok` (it is refused, it rejects, or the bus
   * states no result at all), the store's session is closed directly, so no session stays open
   * over a map that is editing nothing. A parked engine still closes it, since its surface may
   * mount again. A disposed one writes nothing, as {@link SegmentDraftEngine.dispose} promises:
   * the session is left to the engine that takes its place, which meets the same refusal.
   *
   * The refused session is the one closed directly, and no other: it is told by `mark`, its
   * {@link segmentEditSessionMark}, so a session begun since on the same segment stays open.
   *
   * The refusal names the option the map lacked. It is a defect of the program that armed the
   * session and not of the store write that woke the engine, so it leaves through
   * {@link surfaceFault}.
   *
   * The reader is told as well, since an uncaught error says nothing on screen and the session
   * closes under them: an `error` alert in the bundle's `editing.segmentEditBeginFailed`, read
   * when the refusal is told so a locale change is heard. It is raised after the cancel is asked
   * for, so a bus that answers one verb at a time ends the session first.
   */
  private endRefused(context: SegmentDraftContext, mark: object, refusal: unknown): void {
    surfaceFault(refusal);

    const close = (): void => {
      if (this.disposed) {
        return;
      }

      const state = context.ui.getState();
      const open = state.segmentEditSession;
      if (open !== null && segmentEditSessionMark(open) === mark) {
        state.cancelSegmentEdit();
      }
    };

    // What the dispatch answered is read as a promise whatever it is, as raiseAlert reads it: a
    // bus that answers none, as a double written over a bare spy does, states no result, and
    // the session is then closed directly as it is for a cancel that rejects or is refused.
    void Promise.resolve(
      this.config.bus.dispatch(context, "studio.itinerary.segment.editCancel", {}),
    ).then((result: ToolResult | undefined) => {
      if (result?.ok !== true) {
        close();
      }
    }, close);

    this.raiseAlert(context, {
      level: "error",
      message: this.config.strings.editing.segmentEditBeginFailed,
    });
  }

  /**
   * raiseAlert raises one alert through the bus, and holds a bus that rejects it.
   *
   * Nothing follows an alert: the map has already declined what the alert reports, and a refused
   * begin has reached the program through {@link surfaceFault} and is closed by its cancel. So a
   * rejection is dropped, where one left unhandled would end a Node process with an error that is
   * none of the package's.
   */
  private raiseAlert(
    context: SegmentDraftContext,
    alert: StudioToolInputs["studio.alert.show"],
  ): void {
    // What the dispatch answered is read as a promise whatever it is: a bus that answers none,
    // as a double written over a bare spy does, is held the same way.
    void Promise.resolve(this.config.bus.dispatch(context, "studio.alert.show", alert)).then(
      undefined,
      () => {
        // Dropped: nothing follows an alert.
      },
    );
  }

  /** watch follows the store the session lives in, leaving the previous one if it changed. */
  private watch(ui: UiStoreApi): void {
    if (this.watching?.ui === ui) {
      return;
    }

    this.unwatch();
    this.watching = { release: ui.subscribe(() => this.reconcile()), ui };
  }

  private unwatch(): void {
    this.watching?.release();
    this.watching = null;
  }

  /** listen starts reading the armed map's drafts for the edit `key` names. */
  private listen(key: ListenKey): void {
    const listening: Listening = {
      ...key,
      projected: null,
      release: () => {},
      // A zero-delay window still coalesces the routes a single turn of the event loop delivers,
      // so a zero window takes no throttle at all.
      throttle:
        this.throttleMs === 0
          ? null
          : new TrailingThrottle<RoutedDraft>(
              this.throttleMs,
              (routed) => this.project(listening, routed),
              // The first route of a burst is the one the reader is waiting on: a drag whose
              // profile appears one window late reads as lag.
              { leading: true },
            ),
    };

    this.listening = listening;
    listening.release = key.client.onSegmentDraftChange((draft) => this.receive(listening, draft));
  }

  /**
   * unlisten stops reading the map's drafts, drops the pending route, and clears the live segment,
   * so a surface opened again over the session reads a clean slot until the next route lands.
   */
  private unlisten(): void {
    const listening = this.listening;
    if (listening === null) {
      return;
    }

    this.listening = null;
    this.viaCount = 0;
    listening.release();
    listening.throttle?.cancel();
    listening.context.ui.getState().setSegmentEditLiveSegment(null);
  }

  /** receive handles one draft the armed map reported, as the class docblock sets out. */
  private receive(listening: Listening, draft: SegmentDraft): void {
    // A draft from a subscription the engine has left answers a question nobody is asking.
    if (this.listening !== listening) {
      return;
    }

    // The count follows the map's draft whoever moved it, a dropped change included: it is what
    // the map shows.
    if (draft.vias.length !== this.viaCount) {
      this.viaCount = draft.vias.length;
      this.publish();
      if (this.listening !== listening) {
        return;
      }
    }

    const ui = listening.context.ui;
    const disposition = draftChangeDisposition({
      agentDriving: ui.getState().agentDriving,
      programmatic: draft.programmatic,
    });
    if (disposition === "drop") {
      return;
    }

    if (disposition === "record") {
      const geometry = buildSegmentGeometry(listening.mode, draft.vias);
      if (draft.phase === "live") {
        ui.getState().setSegmentEditLiveDraft(geometry);
      } else {
        ui.getState().pushSegmentDraft(geometry);
      }

      // A store listener may answer the write by closing the edit, or by opening another, and
      // the draft's route or fallback would then land on an edit it does not belong to.
      if (this.listening !== listening) {
        return;
      }
    }

    if (draft.route) {
      // The map's editor hands its cached route to every draft until a new one resolves: each
      // frame of a drag and the settled draft closing it. Written once, it has nothing more to
      // say while the live segment it produced is the one the store holds.
      const projected = listening.projected;
      if (
        projected?.route === draft.route &&
        ui.getState().segmentEditSession?.liveSegment === projected.liveSegment
      ) {
        return;
      }

      const routed: RoutedDraft = {
        route: draft.route,
        routedFor: draft.programmatic ? draft.vias : undefined,
      };
      if (listening.throttle === null) {
        this.project(listening, routed);
      } else {
        listening.throttle.push(routed);
      }

      return;
    }

    // The engine re-emits its cached route on every frame of a drag, so a frame with none holds
    // the profile the panel shows; the settled draft falls back once, when the drag ends.
    if (draft.phase === "live") {
      return;
    }

    // Cancelling also resets the window, so the next route that resolves lands at once.
    listening.throttle?.cancel();
    if (disposition === "record") {
      this.fallBack(listening);
    }
  }

  /**
   * project writes one route onto the live segment the profile reads, and hands the same segment
   * to the collaboration session.
   */
  private project(listening: Listening, { route, routedFor }: RoutedDraft): void {
    // A defence rather than a path: receive stops at a left subscription before it pushes a
    // route, and unlisten cancels the throttle, so no route of a left edit reaches this line.
    if (this.listening !== listening) {
      return;
    }

    const state = listening.context.ui.getState();
    const itinerary = state.activeItinerary;
    const session = state.segmentEditSession;
    const liveSegment = buildLiveSegmentForDraft(
      itinerary?.segments.find((segment) => segment.id === listening.segmentId),
      listening.segmentId,
      itinerary?.id ?? "",
      session?.mode ?? "directions",
      route,
      session?.draftName ?? null,
      session?.draftColor ?? null,
    );
    listening.projected = { liveSegment, route };
    state.setSegmentEditLiveSegment(liveSegment, routedFor);
    this.config.collab?.sendDraft({ id: listening.segmentId, kind: "segment" }, liveSegment);
  }

  /**
   * fallBack writes what the live segment is once a settled draft resolves no route: nothing for
   * a persisted segment, which the profile then shows as saved, and the draft's synthetic
   * segment for one drawn from scratch, which has no saved version to show and would otherwise
   * lose its row until a route lands.
   */
  private fallBack(listening: Listening): void {
    const state = listening.context.ui.getState();
    const session = state.segmentEditSession;
    const persisted = state.activeItinerary?.segments?.find(
      (segment) => segment.id === listening.segmentId,
    );

    if (!persisted && session) {
      state.setSegmentEditLiveSegment(
        synthesizeDraftSegment({
          draftColor: session.draftColor,
          draftName: session.draftName,
          itineraryId: state.activeItinerary?.id ?? "",
          mode: session.mode,
          segmentId: session.segmentId,
        }),
      );

      return;
    }

    state.setSegmentEditLiveSegment(null);
  }

  /** refuseViaCap warns that a click was declined at the router's via ceiling. */
  private refuseViaCap(): void {
    const { context, strings } = this.config;
    this.raiseAlert(context, {
      level: "warning",
      message: strings.editing.segmentViaCapRefused(DIRECTIONS_VIA_MAX),
    });
  }

  /**
   * askAboutHazards puts a routed line's new hazards to the context's confirm gate, in the words
   * the engine was last handed, and adopts the line when the context has no gate.
   */
  private askAboutHazards(hazards: RouteAdvisory[]): Promise<boolean> {
    const { context, strings } = this.config;
    if (!context.confirm) {
      return Promise.resolve(true);
    }

    return context.confirm(
      routeHazardConfirmation(hazards, {
        description: strings.editing.routeHazardDescription,
        restrictedAccess: strings.editing.routeHazardRestrictedAccess,
        tollway: strings.editing.routeHazardTollway,
      }),
    );
  }

  /**
   * park stops watching and reading, and drops what the running engine armed.
   *
   * A refused arming is kept. Its session stays open until the cancel the engine asked for lands,
   * and a surface mounted again meanwhile would otherwise hand it to the map a second time and ask
   * for a second cancel, which closes whichever session is open when it runs. A session begun
   * since holds a seed array of its own, so it never reads as the refused one.
   */
  private park(): void {
    this.parked = true;
    this.unwatch();
    this.unlisten();
    this.arming = null;
    this.publish();
  }

  /** publish settles the snapshot and tells every listener when it changed. */
  private publish(): void {
    const listening = this.listening;
    const next: SegmentDraftEngineSnapshot =
      listening === null
        ? idleSnapshot
        : {
            armed: true,
            mode: listening.mode,
            segmentId: listening.segmentId,
            viaCount: this.viaCount,
          };

    const current = this.snapshot;
    if (
      current.armed === next.armed &&
      current.mode === next.mode &&
      current.segmentId === next.segmentId &&
      current.viaCount === next.viaCount
    ) {
      return;
    }

    this.snapshot = next;
    if (this.disposed) {
      return;
    }

    // Every listener is told, and one that throws stops neither the engine nor the others: the
    // snapshot changes inside a store write or a map's draft, which its fault must not unwind.
    notifyListeners(Array.from(this.subscriptions, ({ listener }) => listener));
  }
}
