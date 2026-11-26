import type { DataSchema, SearchResult } from "@mountaya/client";

import { errorFrom, MountayaElementsError } from "../../errors/rules/errors.js";
// The declaring module rather than the `geo` barrel, as `../rules/rows.ts` reaches for its two
// tuple helpers: the barrel is one import that pulls every geo module into this entry's graph, and
// a search surface drawing no map has no use for the rest of it.
import { SEARCH_LIMIT_MAX } from "../../geo/rules/searchLimits.js";
import { viewportBoundsFrom } from "../../geo/rules/tuples.js";
import type { BoundingBox } from "../../geo/rules/types.js";
import type { DataLanguage } from "../../i18n/rules/language.js";
import { notifyListeners, surfaceFault } from "../../rules/listeners.js";
import { MAX_TIMER_MS } from "../../rules/timers.js";
import { collectionRow, itineraryRow, placeRow, poiRow, wayRow, zoneRow } from "../rules/rows.js";
import { searchFocus } from "../rules/searchFocus.js";
import {
  SECTION_ORDER,
  type SearchRow,
  type SearchSection,
  type SearchSectionState,
  type SearchSnapshot,
  type SearchTargetName,
  type SearchWording,
} from "../rules/types.js";

/** The typing pause before a round fires. */
export const SEARCH_DEBOUNCE_MS = 150;

/**
 * The trailing pause after a pan or zoom before a live, area-scoped round re-runs.
 *
 * The camera stream is per-frame, so without this a single gesture would fire a fan-out on every
 * intermediate position. The pause collapses the gesture into one round once it settles.
 */
export const SEARCH_VIEWPORT_REFRESH_MS = 350;

// Declared with the geo entry's bounds and published from this entry as well, so a contract
// that needs the ceiling and no engine reads it without this module's graph.
export { SEARCH_LIMIT_MAX } from "../../geo/rules/searchLimits.js";

/**
 * Every branch the contract carries, in the order a round asks them and their sections render:
 * {@link SECTION_ORDER}, under the name an engine's caller reads it by. One array under both
 * names, so the two cannot state two orders.
 */
export const SEARCH_TARGETS: readonly SearchTargetName[] = SECTION_ORDER;

/**
 * SearchFetch is how one round reaches the API, and it is the seam that keeps two search
 * implementations from existing.
 *
 * The engine has no default: a host hands it the call that reaches the API, a map's `search` or
 * a call through a tool bus of its own, and keeps the whole state machine above it. The abort
 * discipline, the progressive paint, the broaden fallback and the row model are this package's,
 * whoever makes the request.
 */
export type SearchFetch = (
  input: DataSchema.SearchInput,
  options: { readonly signal: AbortSignal },
) => Promise<SearchResult>;

/** Unsubscribes a camera listener. */
export type SearchUnsubscribe = () => void;

/**
 * SearchViewport is where an area-scoped round reads its area from.
 *
 * An adapter rather than the map itself, because a surface that owns its own camera state (an
 * application driving the map through its own store) has the answer before the map does.
 */
export interface SearchViewport {
  /** The camera to frame against, or null when there is not one yet. */
  readonly read: () => { readonly center: [number, number]; readonly zoom: number } | null;
  /** Subscribes to camera changes. Returns the unsubscribe. */
  readonly subscribe: (listener: () => void) => SearchUnsubscribe;
}

/** Everything an engine resolves a round with, all of it replaceable mid-life. */
export interface SearchConfig {
  /**
   * How a round reaches the API. With none, the engine is inert and every section stays empty.
   */
  readonly fetch?: SearchFetch | undefined;
  /** The language a round asks the API to answer in. The API's own default applies when omitted. */
  readonly language?: DataLanguage | undefined;
  /**
   * Per-target result cap: a whole number from 1 to 50, the range the API takes. The API's own
   * default applies when omitted.
   */
  readonly limit?: number | undefined;
  /**
   * Called once for each branch whose request fails, after its section reads the failure. It is
   * always handed an `Error`: a value a transport rejects with that is none arrives as a
   * `MountayaElementsRejectionError`, with that value as its `cause`. A handler that throws stops
   * no round: its fault reaches the runtime as an uncaught error on a microtask.
   */
  readonly onError?: ((error: Error) => void) | undefined;
  /**
   * The branches to ask for, whose sections render in the order listed. A branch listed twice is
   * asked once, in the place it is first listed.
   *
   * @default {@link SEARCH_TARGETS}, every branch the contract carries.
   */
  readonly targets?: readonly SearchTargetName[] | undefined;
  /**
   * Where a round reads the camera from: the point results are ranked around, and the area an
   * area-scoped round is restricted to. Without it a round ranks around nothing and scopes
   * nothing.
   */
  readonly viewport?: SearchViewport | undefined;
  /**
   * How a row's title and second line are worded for the reader: the words its wire values read
   * as, and the units a distance and an elevation are stated in. Without it a row reads as the
   * wire states it, in English titles and metric figures.
   *
   * A change of `units.language` or `units.length` asks a fresh round, since a row holds its
   * second line as text. A replaced `resolveLabel` asks nothing: its words are read when a
   * branch lands.
   */
  readonly wording?: SearchWording | undefined;
}

/**
 * SearchEngineOptions is what a {@link SearchEngine} is built with: its configuration, and the
 * state and pauses it starts at.
 */
export interface SearchEngineOptions extends SearchConfig {
  /**
   * The typing pause in milliseconds, from 0 to 2 ** 31 - 1, the longest delay a timer honours.
   * Zero starts the round as the query is typed.
   *
   * @default {@link SEARCH_DEBOUNCE_MS}
   */
  readonly debounceMs?: number | undefined;
  /**
   * Whether the results start visible. See {@link SearchEngine.setOpen}.
   *
   * @default false
   */
  readonly open?: boolean | undefined;
  /**
   * The query it starts at, already settled: no typing pause is owed for text the user typed
   * before this engine existed.
   *
   * A surface that remembers its query outside itself has one: a tab switched away from and back,
   * a query restored from a URL. Without it such a surface would show a skeleton for the pause
   * length on every mount, for typing that finished minutes ago.
   */
  readonly query?: string | undefined;
  /**
   * The post-gesture pause in milliseconds, from 0 to 2 ** 31 - 1.
   *
   * @default {@link SEARCH_VIEWPORT_REFRESH_MS}
   */
  readonly viewportRefreshMs?: number | undefined;
  /**
   * Whether the round starts restricted to the visible area. See
   * {@link SearchEngine.setViewportScope}.
   *
   * @default false
   */
  readonly viewportScope?: boolean | undefined;
}

/**
 * SearchRound is what one round holds from the moment it claims the slot: what it asks, where,
 * through what, and the abort controller that says whether it is still the live one.
 */
interface SearchRound {
  /**
   * The box an area-scoped round is restricted to. Undefined for a round asked everywhere, and
   * for a scoped one with no camera to read.
   */
  readonly area: BoundingBox | undefined;
  /** How the round reaches the API: the configuration's `fetch` as it stood when it began. */
  readonly ask: SearchFetch;
  readonly branches: readonly SearchTargetName[];
  readonly controller: AbortController;
  /** The point results are ranked around, as the wire writes one. */
  readonly focus: [number, number] | undefined;
  /** Whether the round follows a pan: it swaps rows in place and never broadens. */
  readonly isRefresh: boolean;
  readonly onError: ((error: Error) => void) | undefined;
  /** The query as a round asks it: trimmed. */
  readonly query: string;
}

/**
 * pauseFrom reads one of the engine's pauses, refusing a value no timer keeps.
 *
 * @throws {MountayaElementsError} When the pause is not a finite number from 0 to
 * {@link MAX_TIMER_MS}. A timer handed a `NaN`, a negative, an `Infinity` or an oversized delay
 * fires at once, so the pause would hold nothing back while reading as a setting.
 */
const pauseFrom = (
  option: "debounceMs" | "viewportRefreshMs",
  pauseMs: number | undefined,
  fallbackMs: number,
): number => {
  if (pauseMs === undefined) {
    return fallbackMs;
  }

  if (!Number.isFinite(pauseMs) || pauseMs < 0 || pauseMs > MAX_TIMER_MS) {
    throw new MountayaElementsError(
      `SearchEngine: ${option} is ${String(pauseMs)}; pass a number of milliseconds from 0 to ` +
        `${MAX_TIMER_MS}, or omit it for ${fallbackMs}.`,
    );
  }

  return pauseMs;
};

/**
 * configFrom reads the configuration a round is asked with: a branch listed twice is read once, in
 * the place it is first listed, and a cap the API would refuse is refused.
 *
 * @throws {MountayaElementsError} When `limit` is not a whole number from 1 to
 * {@link SEARCH_LIMIT_MAX}. Sent on, it is refused once per branch, as an error line in every
 * section, by a round that did nothing wrong.
 */
const configFrom = (config: SearchConfig): SearchConfig => {
  const { limit, targets } = config;

  if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > SEARCH_LIMIT_MAX)) {
    throw new MountayaElementsError(
      `SearchEngine: limit is ${String(limit)}; pass a whole number from 1 to ` +
        `${SEARCH_LIMIT_MAX}, or omit it for the API's default.`,
    );
  }

  // A branch is one request and one section, so a branch listed twice is asked once: asked twice,
  // it would pay for its answer twice and render two sections under one id. A `Set` keeps the
  // order of first insertion, which is the place the branch is first listed.
  return targets === undefined ? config : { ...config, targets: [...new Set(targets)] };
};

/**
 * onlyTarget enables exactly one branch.
 *
 * Every branch is named rather than spread from a computed key, so a target added to the contract
 * fails the build here instead of quietly never being asked for: a gap that would show up as a
 * section that renders and is always empty.
 */
const onlyTarget = (target: SearchTargetName): Record<SearchTargetName, boolean> => ({
  collections: target === "collections",
  itineraries: target === "itineraries",
  places: target === "places",
  pois: target === "pois",
  ways: target === "ways",
  zones: target === "zones",
});

const loadingSection = (id: SearchTargetName): SearchSection => ({
  id,
  results: [],
  state: { kind: "loading" },
});

/** What a failed branch states: its message, and the code and the detail where it holds them. */
interface SectionFailure {
  readonly code?: string | undefined;
  readonly detail?: string | undefined;
  readonly message: string;
}

const errorSection = (id: SearchTargetName, failure: SectionFailure): SearchSection => ({
  id,
  results: [],
  state: {
    ...(failure.code === undefined ? {} : { code: failure.code }),
    ...(failure.detail === undefined ? {} : { detail: failure.detail }),
    kind: "error",
    message: failure.message,
  },
});

const settledSection = (id: SearchTargetName, results: SearchRow[]): SearchSection => ({
  id,
  results,
  state: { kind: "settled" },
});

/**
 * The nothing-asked snapshot for a query: every section settled with nothing, and no round counted
 * yet. It answers a blank query, and a query with no transport to ask it through.
 */
const emptySnapshot = (order: readonly SearchTargetName[], query: string): SearchSnapshot => ({
  fallbackActive: false,
  isSearching: false,
  query,
  roundsSettled: 0,
  sections: order.map((id) => settledSection(id, [])),
});

/** The fresh-query snapshot: every section back to its skeleton, for the query the round asks. */
const loadingSnapshot = (order: readonly SearchTargetName[], query: string): SearchSnapshot => ({
  fallbackActive: false,
  isSearching: true,
  query,
  roundsSettled: 0,
  sections: order.map(loadingSection),
});

/** True while a branch is in flight, which is what derives the whole search's busy flag. */
const isLoading = (state: SearchSectionState): boolean => state.kind === "loading";

/** A section that finished with nothing: the condition the broaden fallback reads. */
const isSettledEmpty = (section: SearchSection): boolean =>
  section.state.kind === "settled" && section.results.length === 0;

/**
 * failureOf reads what a section keeps of the value a transport rejected with.
 *
 * The message is an `Error`'s own, and a fixed sentence for anything else. A `code` and a `detail`
 * are kept where the value holds each as text: a transport over a tool bus rejects with the
 * refusal, whose code and detail are what a surface words for a reader. The value is `unknown`
 * because a `catch` hands over whatever was thrown.
 */
const failureOf = (error: unknown): SectionFailure => {
  const held = typeof error === "object" && error !== null ? error : {};

  return {
    code: "code" in held && typeof held.code === "string" ? held.code : undefined,
    detail: "detail" in held && typeof held.detail === "string" ? held.detail : undefined,
    message: error instanceof Error ? error.message : "unexpected error",
  };
};

/**
 * mapTargetResult turns one branch's answer into its section.
 *
 * An error the API reported for this branch wins over whatever partial data came with it: the
 * branches degrade independently, so a POI outage reports itself and leaves the itineraries beside
 * it alone. The section holds the API's code beside its sentence, and no failure handler hears of
 * it: the request did not fail, the API answered for that branch.
 */
const mapTargetResult = (
  result: SearchResult,
  target: SearchTargetName,
  query: string,
  wording: SearchWording | undefined,
): SearchSection => {
  const reported = result.errors.find((entry) => entry.target === target.toUpperCase());

  if (reported !== undefined) {
    return errorSection(target, { code: reported.code, message: reported.message });
  }

  switch (target) {
    case "places": {
      const rows = (result.places?.places ?? [])
        .map((place) => placeRow(place, query, wording))
        .filter((row): row is SearchRow => row !== null);

      return settledSection(target, rows);
    }
    case "pois": {
      const rows = (result.pois?.pois ?? [])
        .map((poi) => poiRow(poi, query, wording))
        .filter((row): row is SearchRow => row !== null);

      return settledSection(target, rows);
    }
    case "ways": {
      const rows = (result.ways?.ways ?? [])
        .map((way) => wayRow(way, query, wording))
        .filter((row): row is SearchRow => row !== null);

      return settledSection(target, rows);
    }
    case "itineraries": {
      const rows = (result.itineraries?.itineraries ?? [])
        .map((itinerary) => itineraryRow(itinerary, query))
        .filter((row): row is SearchRow => row !== null);

      return settledSection(target, rows);
    }
    case "collections": {
      const rows = (result.collections?.collections ?? [])
        .map((collection) => collectionRow(collection, query))
        .filter((row): row is SearchRow => row !== null);

      return settledSection(target, rows);
    }
    case "zones": {
      const rows = (result.zones?.zones ?? [])
        .map((zone) => zoneRow(zone, query))
        .filter((row): row is SearchRow => row !== null);

      return settledSection(target, rows);
    }
  }
};

/**
 * The whole of a search: debounce, per-branch fan-out, the abort discipline, the broaden
 * fallback, and the snapshot a renderer draws.
 *
 * Every part of it is a state machine rather than framework work (a ref is a field, an effect is
 * a command), and the subtleties it records (a stale round's write being gated on still owning
 * the slot, a pan swapping rows in place rather than reseeding a skeleton, the broaden happening
 * once and never on a pan) are decisions about search BEHAVIOUR that a Vue or Svelte binding
 * would otherwise rediscover by reading a hook and reimplementing it.
 *
 * So the machine is here and a hook is a binding over it. `getSnapshot` and `subscribe` are
 * `useSyncExternalStore`'s two arguments exactly; the commands are what a surface calls. Nothing in
 * this file imports a framework, and `./search` is renderer-free, so this is reachable from a
 * command palette, a server-side suggester, or a package whose barrel reaches files that never
 * draw a map.
 *
 * Four things here are less obvious than they look, and each of them shows on screen when it
 * breaks:
 *
 *  - **Every write is gated on the round still being the live one.** `signal.aborted` catches most
 *    stale landings; comparing the controller closes the window between a new round claiming the
 *    slot and the old signal flipping on the same tick.
 *  - **`roundsSettled` rather than "everything settled and empty".** An area-scoped round that finds
 *    nothing broadens and asks again, and between round one settling and round two reseeding there
 *    is a frame where every section is settled and empty. A renderer branching on that paints
 *    "nothing found" and takes it back.
 *  - **A move refresh does not reseed.** Panning swaps rows in place, so the list never flashes a
 *    skeleton under the pointer, which means no section is ever `loading` during a refresh, which
 *    is why the busy flag is held separately for the length of the round instead.
 *  - **The broaden happens once, and never on a pan.** A user panning is looking somewhere on
 *    purpose; yanking the list out to nearby matches takes that away from them.
 *
 * A round's skeleton is published as the round starts, and its requests leave once the task that
 * started it has run to its end. So a command later in the same task that replaces the round (a
 * second {@link SearchEngine.configure}, StrictMode's teardown and set-up) abandons it before it
 * sends anything, and only the round that replaced it asks.
 *
 * @example
 * ```ts
 * import { SearchEngine, type SearchFetch, type SearchSnapshot } from "@mountaya/elements/search";
 *
 * declare const transport: SearchFetch;
 * declare const render: (snapshot: SearchSnapshot) => void;
 *
 * const search = new SearchEngine({ fetch: transport });
 * const release = search.subscribe(() => render(search.getSnapshot()));
 *
 * search.setQuery("chamonix");
 * release();
 * ```
 */
export class SearchEngine {
  private config: SearchConfig;
  private readonly debounceMs: number;
  private readonly viewportRefreshMs: number;

  private snapshot: SearchSnapshot;
  private readonly listeners = new Set<() => void>();

  /**
   * Whether anything is watching. An engine with no listener does no work: see
   * {@link SearchEngine.subscribe} for why that is the lifecycle rather than a method pair.
   */
  private parked = true;

  /**
   * The cleared snapshot, cached so that clearing twice is the same object and {@link commit}
   * recognises it as no change. A resume re-derives the snapshot unconditionally, so without this
   * every mount of an empty search box would hand its renderer a new, identical object.
   */
  private cleared: SearchSnapshot | null = null;
  private clearedKey = "";

  /** The query as typed, and the query a round has actually been fired for. */
  private query = "";
  private debounced = "";
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;

  private open = false;
  private viewportScope = false;

  /** Bumped by a settled camera change, and by a retry, which is how a round is told to re-run. */
  private viewportNonce = 0;
  private retryNonce = 0;

  private run: AbortController | null = null;

  /**
   * The key of the last round and the nonce it ran at. A round counts as a move refresh only when
   * the key is unchanged AND the nonce advanced: the pairing is what identifies a real pan.
   */
  private lastKey = "";
  private lastNonce = 0;

  /**
   * Marks an in-flight refresh. No section is ever `loading` during one, so the busy flag cannot be
   * derived from the sections; without this a branch that empties mid-refresh would flip the flag
   * off and trip a renderer's empty state for a frame.
   */
  private refreshing = false;

  /** The camera subscription, live only while a live area-scoped search could use it. */
  private cameraUnsubscribe: SearchUnsubscribe | null = null;
  /** Which viewport that subscription is against, so a replaced seam rebinds rather than sticks. */
  private cameraSource: SearchViewport | null = null;
  private cameraTimer: ReturnType<typeof setTimeout> | null = null;

  private disposed = false;

  /**
   * Constructing one has no effect beyond holding the options: no timer, no request, no
   * subscription. A React binding constructs during a render that React is free to throw away,
   * and a constructor with a side effect would leave the discarded copy running.
   *
   * @throws {MountayaElementsError} When `debounceMs`, `viewportRefreshMs` or `limit` is outside
   * the range its docblock states, naming the option and the value.
   */
  constructor(options: SearchEngineOptions) {
    const { debounceMs, open, query, viewportRefreshMs, viewportScope, ...config } = options;
    this.config = configFrom(config);
    this.debounceMs = pauseFrom("debounceMs", debounceMs, SEARCH_DEBOUNCE_MS);
    this.viewportRefreshMs = pauseFrom(
      "viewportRefreshMs",
      viewportRefreshMs,
      SEARCH_VIEWPORT_REFRESH_MS,
    );
    // The state a surface already holds, taken up front rather than commanded in afterwards. A
    // surface mounting with a scoped, open search and a query in the box would otherwise fire its
    // first round unscoped and correct itself with a second: two fan-outs for one mount, the first
    // of them asking the wrong question.
    this.open = open ?? false;
    this.viewportScope = viewportScope ?? false;
    this.query = query ?? "";
    this.debounced = this.query;
    this.snapshot = this.clearedSnapshot();
  }

  // -----------------------------------------------------------------------------------------
  // State
  // -----------------------------------------------------------------------------------------

  /** getSnapshot returns the current snapshot, by reference and stable between changes. */
  getSnapshot(): SearchSnapshot {
    return this.snapshot;
  }

  /**
   * subscribe registers a listener for every change, and returns its own unsubscribe.
   *
   * **The listeners are the lifecycle.** A round fires when there is a query, a transport and
   * somebody to show the answer to; dropping the last listener aborts the round and releases the
   * camera, and subscribing again re-asks. That is what a search with nobody watching should do
   * anyway, and it is the only teardown a React binding can express correctly: React tears an
   * effect down and sets it up again with the same object under StrictMode, so a latch here would
   * leave a live surface bound to a dead engine. {@link SearchEngine.dispose} is the latch,
   * for an owner that is not a component.
   *
   * The park is immediate, because the guarantee it carries is that the request does not outlive
   * the surface that asked for it. A teardown followed by a set-up (StrictMode's double-invoke)
   * therefore parks and resumes, which starts the round again; done in one task, the pair sends
   * one round's requests, since the round the teardown abandons has sent none yet.
   *
   * **A binding must hand its framework a stable `subscribe`.** A fresh closure per render
   * unsubscribes and re-subscribes on every one, and with the lifecycle on this method that is a
   * round aborted and re-fired per render.
   *
   * **A listener that throws stops nothing.** Every listener is told of every change, the round
   * runs to its end, and no command throws what a listener threw: the first fault of a
   * notification reaches the runtime as an uncaught error, on a microtask.
   */
  subscribe(listener: () => void): () => void {
    // A disposed engine publishes nothing, so it keeps no listener to hold a surface alive by.
    if (this.disposed) {
      return () => {};
    }

    this.listeners.add(listener);

    if (this.parked) {
      this.parked = false;
      this.resume();
    }

    return () => {
      this.listeners.delete(listener);

      if (this.listeners.size > 0 || this.parked) {
        return;
      }

      this.parked = true;
      this.park();
    };
  }

  // -----------------------------------------------------------------------------------------
  // Commands
  // -----------------------------------------------------------------------------------------

  /** setQuery states what the user has typed. Debounced: a round fires once the typing pauses. */
  setQuery(query: string): void {
    if (this.disposed || this.query === query) {
      return;
    }

    this.query = query;

    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }

    if (this.debounceMs <= 0) {
      this.settleQuery(query);

      return;
    }

    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      this.settleQuery(query);
    }, this.debounceMs);
  }

  /**
   * setOpen states whether the results are being looked at.
   *
   * It gates the live area refresh alone (a closed list does not re-run on a pan), so it changes no
   * snapshot by itself. Closing mid-round leaves the round to land: a user who reopens should not
   * wait for work that was already paid for.
   */
  setOpen(open: boolean): void {
    if (this.disposed || this.open === open) {
      return;
    }

    this.open = open;
    this.syncCameraSubscription();
  }

  /**
   * setViewportScope states whether the round is restricted to what is on screen.
   *
   * A real round, not a refresh: scoping is the user changing what they asked for, so the skeleton
   * reseeds rather than the rows swapping in place.
   */
  setViewportScope(scoped: boolean): void {
    if (this.disposed || this.viewportScope === scoped) {
      return;
    }

    this.viewportScope = scoped;
    this.syncCameraSubscription();
    this.schedule();
  }

  /**
   * configure replaces the seams and the round's parameters.
   *
   * All of them, mid-life, because a binding's caller passes them inline: an application rendering
   * the surface re-creates the `fetch` closure and the error handler every render, and an engine
   * that re-ran a round on each of those would never settle. What triggers a round is the round's
   * own PARAMETERS changing (language, limit, targets, whether a transport exists at all), and the
   * key below is what tells those from the rest.
   *
   * @throws {MountayaElementsError} When `limit` is outside the range its docblock states. The
   * configuration it arrived in replaces nothing.
   */
  configure(config: SearchConfig): void {
    if (this.disposed) {
      return;
    }

    const before = this.roundKey();
    this.config = configFrom(config);
    this.syncCameraSubscription();

    if (this.roundKey() !== before) {
      this.schedule();
    }
  }

  /** retry re-runs the current query from the top: what a failed section's retry is wired to. */
  retry(): void {
    if (this.disposed) {
      return;
    }

    this.retryNonce += 1;
    this.schedule();
  }

  /**
   * dispose aborts the round, drops every timer and listener, and releases the camera.
   *
   * Idempotent. After it, a command is a no-op rather than an error: a binding torn down mid-typing
   * should not have to guard every call it already queued. No command arms a timer, {@link
   * configure} refuses nothing, and {@link subscribe} keeps no listener and answers an unsubscribe
   * that does nothing.
   */
  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.parked = true;
    this.park();

    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }

    this.listeners.clear();
  }

  // -----------------------------------------------------------------------------------------
  // Internals
  // -----------------------------------------------------------------------------------------

  private get order(): readonly SearchTargetName[] {
    return this.config.targets ?? SEARCH_TARGETS;
  }

  /**
   * park drops everything outstanding: the round, the camera listener, the pending refresh.
   *
   * The typing pause is deliberately left armed. It writes no snapshot while parked ({@link
   * schedule} is the gate), so letting it land keeps `debounced` honest about what was typed,
   * which is what a resume then asks for.
   */
  private park(): void {
    this.run?.abort();
    this.run = null;
    this.refreshing = false;
    this.releaseCamera();
  }

  /**
   * resume re-asks for whatever the parked engine was told while nobody was watching.
   *
   * The round reseeds rather than swapping rows in place: the key is cleared first, so a resumed
   * round cannot be mistaken for a pan by the refresh test in {@link schedule}.
   */
  private resume(): void {
    this.syncCameraSubscription();
    this.lastKey = "";
    this.schedule();
  }

  /**
   * The cleared snapshot for the current branch order and settled query, by identity across calls.
   *
   * Keyed on the order because the branches are a seam a caller can replace, and the sections a
   * cleared snapshot carries are one per branch; and on the query, because a cleared snapshot
   * names the query it answers with nothing.
   */
  private clearedSnapshot(): SearchSnapshot {
    const branches = this.order;
    const query = this.debounced.trim();
    const key = `${branches.join(",")}\0${query}`;

    if (this.cleared === null || this.clearedKey !== key) {
      this.cleared = emptySnapshot(branches, query);
      this.clearedKey = key;
    }

    return this.cleared;
  }

  /**
   * The round's identity: everything a change to means a FRESH round rather than a refresh.
   *
   * A retry belongs in it: it is a fresh round by intent, so it must reseed the skeleton rather
   * than swap rows in place the way a pan does.
   */
  private roundKey(): string {
    return [
      this.debounced.trim(),
      this.viewportScope,
      this.config.language ?? "",
      this.config.limit ?? "",
      this.order.join(","),
      this.config.fetch === undefined ? "inert" : "live",
      this.retryNonce,
      this.config.wording?.units?.language ?? "",
      this.config.wording?.units?.length ?? "",
    ].join("\0");
  }

  /**
   * commit replaces the snapshot and tells every listener, skipping a snapshot already held.
   *
   * It never throws: every listener is told through {@link notifyListeners}, which surfaces the
   * first fault one of them throws once they all have been. A round, a timer and a command
   * therefore run to their own end whatever a listener does.
   */
  private commit(snapshot: SearchSnapshot): void {
    // The identity check is what makes clearing idempotent, and clearing has to be: a resume
    // re-derives unconditionally, and a renderer comparing snapshots by reference (every one
    // React drives does) would otherwise re-render on every mount of an empty search box.
    if (this.disposed || snapshot === this.snapshot) {
      return;
    }

    this.snapshot = snapshot;

    notifyListeners(this.listeners);
  }

  private settleQuery(query: string): void {
    const asked = this.debounced.trim();
    this.debounced = query;

    // A round asks the trimmed query and a snapshot names it, so white space typed around the
    // query already settled is the same question: no round, and no skeleton over its answer.
    if (query.trim() === asked) {
      return;
    }

    this.syncCameraSubscription();
    this.schedule();
  }

  /**
   * The camera listener exists only while every condition for a live area refresh holds.
   *
   * A closed, unscoped, query-less or transport-less search carries no listener at all. The
   * transport is part of that: a caller who wires a viewport but no fetch would otherwise wake a
   * search that can never answer, once per settled pan, forever.
   */
  private syncCameraSubscription(): void {
    const source = this.config.viewport;
    const live =
      !this.disposed &&
      !this.parked &&
      this.config.fetch !== undefined &&
      source !== undefined &&
      this.open &&
      this.viewportScope &&
      this.debounced.trim().length > 0;

    if (!live) {
      this.releaseCamera();

      return;
    }

    if (this.cameraUnsubscribe !== null) {
      if (this.cameraSource === source) {
        return;
      }

      this.releaseCamera();
    }

    this.cameraSource = source;
    this.cameraUnsubscribe = source.subscribe(() => {
      if (this.cameraTimer !== null) {
        clearTimeout(this.cameraTimer);
      }

      this.cameraTimer = setTimeout(() => {
        this.cameraTimer = null;
        this.viewportNonce += 1;
        this.schedule();
      }, this.viewportRefreshMs);
    });
  }

  private releaseCamera(): void {
    if (this.cameraTimer !== null) {
      clearTimeout(this.cameraTimer);
      this.cameraTimer = null;
    }

    this.cameraUnsubscribe?.();
    this.cameraUnsubscribe = null;
    this.cameraSource = null;
  }

  /** schedule starts a round, or clears to empty when there is nothing to ask. */
  private schedule(): void {
    if (this.disposed || this.parked) {
      return;
    }

    const trimmed = this.debounced.trim();
    const { fetch: run, onError } = this.config;
    const branches = this.order;

    if (run === undefined || trimmed.length === 0) {
      this.run?.abort();
      this.run = null;
      this.lastKey = "";
      // Clearing the query is the one way out of a refresh that reaches neither settlement below,
      // since both sit behind a liveness check the abort above has just falsified.
      this.refreshing = false;
      this.commit(this.clearedSnapshot());

      return;
    }

    const controller = new AbortController();
    this.run?.abort();
    this.run = controller;

    const key = this.roundKey();
    const isRefresh = key === this.lastKey && this.viewportNonce !== this.lastNonce;
    this.lastKey = key;
    this.lastNonce = this.viewportNonce;
    this.refreshing = isRefresh;

    // A refresh keeps the snapshot's query: it runs only while the round's key, the trimmed query
    // among it, is unchanged.
    if (isRefresh) {
      this.commit({ ...this.snapshot, fallbackActive: false, isSearching: true });
    } else {
      this.commit(loadingSnapshot(branches, trimmed));
    }

    // The camera gives a centre and a zoom; an area-scoped round approximates the square that
    // covers, so the API can prune by area. The focus stays the centre either way, so ranking biases
    // toward what the user is looking at even when the search is not restricted to it. The centre
    // goes out as the wire writes a point, and a camera that names none is one with nothing to
    // read: it scopes nothing and ranks around nothing.
    const camera = this.config.viewport?.read() ?? null;
    const focus = camera === null ? undefined : searchFocus(camera.center);
    const area =
      this.viewportScope && camera !== null && focus !== undefined && Number.isFinite(camera.zoom)
        ? viewportBoundsFrom(camera.center, camera.zoom)
        : undefined;

    void this.runRound({
      area,
      ask: run,
      branches,
      controller,
      focus,
      isRefresh,
      onError,
      query: trimmed,
    });
  }

  /** Whether `round` still owns the slot: no later round claimed it and nothing aborted it. */
  private isLive(round: SearchRound): boolean {
    return this.run === round.controller && !round.controller.signal.aborted;
  }

  /** replaceSection writes one branch's section into the snapshot, while its round is live. */
  private replaceSection(round: SearchRound, next: SearchSection): void {
    if (!this.isLive(round)) {
      return;
    }

    const sections = this.snapshot.sections.map((section) =>
      section.id === next.id ? next : section,
    );
    const stillSearching = this.refreshing || sections.some((s) => isLoading(s.state));

    this.commit({ ...this.snapshot, isSearching: stillSearching, sections });
  }

  /**
   * askBranches sends one request per branch of `round`, restricted to `area` when there is one,
   * and writes each section as its answer lands.
   *
   * The requests leave once the current task has run to its end, and only while the round is
   * still the live one, so a round that a later command of that task replaced sends nothing. It
   * resolves once every branch has answered or failed, at once for a round replaced before its
   * requests left, and never rejects: a branch that fails fills its own section and is counted in
   * `hadError`.
   */
  private async askBranches(
    round: SearchRound,
    area: BoundingBox | undefined,
  ): Promise<{ everyEmpty: boolean; hadError: boolean }> {
    // A microtask rather than a timer: the requests still leave before any timer or event the
    // host has queued, and a command later in the task (a second `configure`, StrictMode's
    // teardown and set-up) has had its say. An `await` rather than `queueMicrotask`, a global a
    // host or a test can replace.
    await Promise.resolve();

    if (!this.isLive(round)) {
      return { everyEmpty: false, hadError: false };
    }

    const { signal } = round.controller;
    const calls = round.branches.map(async (target) => {
      const request: DataSchema.SearchInput = {
        bbox: area === undefined ? undefined : [...area],
        focus: round.focus === undefined ? undefined : [...round.focus],
        language: this.config.language,
        limit: this.config.limit,
        query: round.query,
        targets: onlyTarget(target),
      };

      try {
        const result = await round.ask(request, { signal });

        if (!this.isLive(round)) {
          return { errored: true };
        }

        this.replaceSection(
          round,
          mapTargetResult(result, target, round.query, this.config.wording),
        );

        return { errored: false };
      } catch (error) {
        if (!this.isLive(round)) {
          return { errored: true };
        }

        // The section is written before the host hears of the failure, so it reads its error
        // whatever the handler does. A handler that throws is the host's own fault, handed to the
        // runtime on a microtask, and the branch settles as the failure it already is.
        this.replaceSection(round, errorSection(target, failureOf(error)));

        try {
          round.onError?.(
            errorFrom(
              error,
              "A search request failed. Check what the search transport rejects with.",
            ),
          );
        } catch (fault) {
          surfaceFault(fault);
        }

        return { errored: true };
      }
    });

    const settled = await Promise.allSettled(calls);
    const hadError = settled.some(
      (entry) =>
        entry.status === "rejected" || (entry.status === "fulfilled" && entry.value.errored),
    );

    return { everyEmpty: this.snapshot.sections.every(isSettledEmpty), hadError };
  }

  /**
   * runRound asks a round's branches and settles the snapshot, asking once more with no area when
   * a scoped round found nothing.
   *
   * Every write is gated on the round still being the live one, so a round a later one replaced
   * runs to its end and changes nothing.
   */
  private async runRound(round: SearchRound): Promise<void> {
    const first = await this.askBranches(round, round.area);

    if (!this.isLive(round)) {
      return;
    }

    // Only a scoped round that came back cleanly empty broadens, and only when it was not a pan.
    // The counter is bumped after the LAST round that will run, so a renderer's empty state cannot
    // appear between the two.
    const willBroaden =
      !round.isRefresh && round.area !== undefined && first.everyEmpty && !first.hadError;

    if (!willBroaden) {
      this.refreshing = false;
      this.commit({
        ...this.snapshot,
        isSearching: false,
        roundsSettled: this.snapshot.roundsSettled + 1,
      });

      return;
    }

    // The scoped round settled empty, which is what sent us here, so it counts.
    this.commit({
      ...this.snapshot,
      fallbackActive: true,
      isSearching: true,
      roundsSettled: this.snapshot.roundsSettled + 1,
      sections: round.branches.map(loadingSection),
    });
    await this.askBranches(round, undefined);

    if (!this.isLive(round)) {
      return;
    }

    this.refreshing = false;
    this.commit({
      ...this.snapshot,
      isSearching: false,
      roundsSettled: this.snapshot.roundsSettled + 1,
    });
  }
}
