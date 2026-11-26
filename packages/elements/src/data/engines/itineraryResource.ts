import { errorFrom, MountayaElementsError } from "../../errors/rules/errors.js";
import type { ProfileInput } from "../../profile/rules/elevation.js";
import type { ProfileCharacteristics } from "../../profile/rules/routeProfile.js";
import type { ItinerarySegmentInput, Waypoint } from "../../profile/rules/sections.js";
import { notifyListeners, surfaceFault } from "../../rules/listeners.js";
import {
  itineraryCharacteristics,
  itineraryGeometry,
  itinerarySegments,
  itineraryWaypoints,
} from "../rules/adapt.js";
import {
  fetchItinerary,
  type ItinerarySource,
  type ItineraryWithDetails,
} from "../rules/itinerary.js";

// Published from here, where a resource answers them, and declared with the profile that reads
// them, so the data entry's consumer names what a resource holds without the package root.
export type { ProfileInput } from "../../profile/rules/elevation.js";
export type { ProfileCharacteristics } from "../../profile/rules/routeProfile.js";
export type {
  ItineraryCharacteristics,
  ItinerarySegmentInput,
  Waypoint,
} from "../../profile/rules/sections.js";

/**
 * ItineraryResource is what an element knows about an itinerary it was handed the id of: the
 * projections it draws, and the states around them.
 *
 * Every projection is null together, while the itinerary resolves, when it failed, and when there
 * is no id to resolve; all of them are set together once it has resolved.
 */
export interface ItineraryResource {
  /** The itinerary's geometry, ready to profile, or null until it has resolved. */
  readonly geojson: ProfileInput | null;
  /**
   * The server's own figures, folded from the chain and the waypoints into the whole summary a
   * profile states, or null until it has resolved.
   */
  readonly characteristics: ProfileCharacteristics | null;
  /** The authored chain with its groups collapsed: a table's rows and a chart's chips. */
  readonly segments: readonly ItinerarySegmentInput[] | null;
  /** The itinerary's own waypoints: the pins on the curve and the names under the axis. */
  readonly waypoints: readonly Waypoint[] | null;
  /** Whether the itinerary is being read. */
  readonly resolving: boolean;
  /** Why the itinerary could not be read, or null while nothing has failed. */
  readonly error: Error | null;
}

/**
 * ItineraryResourceEngineOptions is the question an {@link ItineraryResourceEngine} answers, all
 * of it replaceable mid-life through {@link ItineraryResourceEngine.configure}.
 */
export interface ItineraryResourceEngineOptions {
  /**
   * The client the itinerary is read through, or null while there is none. A `Mountaya` client
   * satisfies it. With an id and no source the snapshot reports an error rather than resolving.
   */
  readonly source: ItinerarySource | null;
  /**
   * The itinerary to resolve. Omitted or empty, the engine is idle and asks nothing: an empty
   * string is the id a binding holds when it has none.
   */
  readonly itineraryId?: string | undefined;
  /** Reads the published snapshot rather than the draft. */
  readonly surface?: "published" | undefined;
  /**
   * Called with every error the snapshot reports, once per failed question. Replacing it asks
   * nothing again. A handler that throws stops no read and no `subscribe`: its fault reaches the
   * runtime as an uncaught error on a microtask.
   */
  readonly onError?: ((error: Error) => void) | undefined;
}

/** The snapshot with no id to resolve. */
const idleResource: ItineraryResource = {
  characteristics: null,
  error: null,
  geojson: null,
  resolving: false,
  segments: null,
  waypoints: null,
};

/** The snapshot while an itinerary is read, one object so asking twice is no change. */
const resolvingResource: ItineraryResource = { ...idleResource, resolving: true };

/**
 * ITINERARY_RESOURCE_CACHE_CAPACITY is how many answers the shared cache keeps for one source: the
 * itineraries it read most recently, each on one surface.
 */
export const ITINERARY_RESOURCE_CACHE_CAPACITY = 16;

/**
 * The answers every engine shares, keyed by source, then by id and surface.
 *
 * Module scope rather than an engine field, so a chart and a table over one itinerary make ONE
 * request between them however far apart they sit: the case this exists for, and the one a
 * per-element request gets wrong by exactly one round trip.
 *
 * The outer key is the source, because a page may hold more than one client. Keyed by id alone,
 * two elements on two credentials asking for one id would share whichever answer landed first:
 * one reader's itinerary drawn with another's data, and nothing in the output to say so.
 *
 * Promises rather than results, so two engines asking in the same tick both find the pending
 * request and join it. Each promise resolves to the projected resource, so the projection runs
 * once per answer and every engine over it hands its readers the same object.
 *
 * Each inner map is held in the order its answers were last read, and keeps
 * {@link ITINERARY_RESOURCE_CACHE_CAPACITY} of them: a page that walks many itineraries holds the
 * ones it reads now, and an engine that holds an answer the cache dropped keeps showing it. A
 * discarded client takes its whole inner map with it, which is what makes the outer `WeakMap` the
 * right half to hold weakly. A failed request is evicted at once, so the next question asks again
 * rather than replaying a network blip, and {@link invalidateItineraryResource} drops an answer the
 * host knows is stale.
 *
 * One cache per copy of this module. The ESM build shares one copy between every entry point that
 * reaches it; the CommonJS build bundles a copy into each, so there an engine taken from
 * `@mountaya/elements` shares nothing with one taken from `@mountaya/elements/data`, the entry
 * `useItineraryResource` in `@mountaya/elements-react` reads it from.
 */
const resourcesBySource = new WeakMap<ItinerarySource, Map<string, Promise<ItineraryResource>>>();

/** Revalidate is how an engine that is watching is told what an invalidation dropped. */
type Revalidate = (source: ItinerarySource, itineraryId: string | undefined) => void;

/**
 * The engines that are watching, each told when the host invalidates what it shows. An engine
 * joins on its first listener and leaves on its last, so a parked or disposed one is held by
 * nothing here: a parked engine reads {@link invalidationsBySource} when it resumes instead.
 */
const watchingEngines = new Set<Revalidate>();

/**
 * How many invalidations this copy of the module has seen. Each one takes the next number, and an
 * engine notes the number current when it asks, so a later invalidation is one with a greater
 * number.
 */
let invalidationCount = 0;

/** Invalidations is when a source was last invalidated, whole and per itinerary. */
interface Invalidations {
  /** The number of the last invalidation that named no itinerary, or 0 for none. */
  whole: number;
  /** The number of the last invalidation that named each itinerary since the last whole one. */
  readonly byId: Map<string, number>;
}

/**
 * The invalidations each source has seen, which a parked engine reads when it resumes: it holds no
 * place in {@link watchingEngines}, so nothing tells it, and the answer it shows may be one the
 * host has since called stale.
 */
const invalidationsBySource = new WeakMap<ItinerarySource, Invalidations>();

/**
 * invalidatedSince tells whether an invalidation of `itineraryId` through `source` came after the
 * one numbered `asked`.
 */
const invalidatedSince = (source: ItinerarySource, itineraryId: string, asked: number): boolean => {
  const invalidations = invalidationsBySource.get(source);

  if (invalidations === undefined) {
    return false;
  }

  return invalidations.whole > asked || (invalidations.byId.get(itineraryId) ?? 0) > asked;
};

/**
 * askedIdOf is the id a question asks about, or undefined when it asks about none: an omitted id
 * and an empty one alike.
 */
const askedIdOf = (options: ItineraryResourceEngineOptions): string | undefined =>
  options.itineraryId === "" ? undefined : options.itineraryId;

/** resourceKey names one answer within a source: an itinerary on one surface. */
const resourceKey = (itineraryId: string, surface: "published" | undefined): string =>
  `${itineraryId}:${surface ?? "draft"}`;

/** resolvedResource projects one itinerary into the snapshot an element draws. */
const resolvedResource = (itinerary: ItineraryWithDetails): ItineraryResource => ({
  characteristics: itineraryCharacteristics(itinerary),
  error: null,
  geojson: itineraryGeometry(itinerary),
  resolving: false,
  segments: itinerarySegments(itinerary),
  waypoints: itineraryWaypoints(itinerary),
});

/** answersFor returns the answers cached for one source, creating its map on first use. */
const answersFor = (source: ItinerarySource): Map<string, Promise<ItineraryResource>> => {
  const cached = resourcesBySource.get(source);

  if (cached !== undefined) {
    return cached;
  }

  const created = new Map<string, Promise<ItineraryResource>>();
  resourcesBySource.set(source, created);

  return created;
};

/**
 * resourceFor answers one question from the shared cache, asking the source only when no request
 * for it is cached.
 */
const resourceFor = (
  source: ItinerarySource,
  itineraryId: string,
  surface: "published" | undefined,
): Promise<ItineraryResource> => {
  const answers = answersFor(source);
  const key = resourceKey(itineraryId, surface);
  const cached = answers.get(key);

  if (cached !== undefined) {
    // Read again, so it moves to the most recent end of the map.
    answers.delete(key);
    answers.set(key, cached);

    return cached;
  }

  const asked = fetchItinerary(source, itineraryId, { surface }).then(resolvedResource);
  answers.set(key, asked);

  for (const oldest of answers.keys()) {
    if (answers.size <= ITINERARY_RESOURCE_CACHE_CAPACITY) {
      break;
    }

    answers.delete(oldest);
  }

  // Evicted whoever is watching, so the next question asks again. Registered before any engine's
  // own handler, so an engine told of the failure already finds the entry gone. A request an
  // invalidation replaced evicts nothing: the entry under its key is the one that replaced it.
  asked.catch(() => {
    if (answers.get(key) === asked) {
      answers.delete(key);
    }
  });

  return asked;
};

/**
 * invalidateItineraryResource drops the answers the shared cache holds for an itinerary, and asks
 * again for every engine watching it.
 *
 * A host calls it once it has changed an itinerary in the page (a save, a publish), so every
 * element over it shows the itinerary as it now stands without the page holding the itinerary
 * itself. Each engine watching keeps what it shows until the new answer lands, and the engines
 * over one itinerary make one request between them. A parked engine asks on its next listener, and
 * shows what it held until that answer lands.
 *
 * Every entry point of the package shares one copy of the cache, under `require` as under
 * `import`, so it reaches the engines of `@mountaya/elements-react` from whichever entry it is
 * imported.
 *
 * @param source The client the answers were read through, as handed to the engines.
 * @param itineraryId The itinerary to read again, on both surfaces. Omitted, every itinerary read
 *   through `source`.
 *
 * @example
 * ```ts
 * import { invalidateItineraryResource, type ItinerarySource } from "@mountaya/elements/data";
 *
 * declare const client: ItinerarySource;
 * declare const save: () => Promise<void>;
 *
 * await save();
 * invalidateItineraryResource(client, "itin_abc");
 * ```
 */
export const invalidateItineraryResource = (
  source: ItinerarySource,
  itineraryId?: string | undefined,
): void => {
  invalidationCount += 1;
  const invalidations = invalidationsBySource.get(source);

  if (invalidations === undefined) {
    invalidationsBySource.set(source, {
      byId: new Map(itineraryId === undefined ? [] : [[itineraryId, invalidationCount]]),
      whole: itineraryId === undefined ? invalidationCount : 0,
    });
  } else if (itineraryId === undefined) {
    invalidations.whole = invalidationCount;
    invalidations.byId.clear();
  } else {
    invalidations.byId.set(itineraryId, invalidationCount);
  }

  const answers = resourcesBySource.get(source);

  if (answers !== undefined) {
    if (itineraryId === undefined) {
      answers.clear();
    } else {
      answers.delete(resourceKey(itineraryId, undefined));
      answers.delete(resourceKey(itineraryId, "published"));
    }
  }

  for (const revalidate of [...watchingEngines]) {
    revalidate(source, itineraryId);
  }
};

/** Settled is the question a snapshot's settled answer is for. */
interface Settled {
  readonly key: string;
  readonly source: ItinerarySource | null;
  /** True for a failed request, which a resume asks again; false for an answer or no source. */
  readonly retry: boolean;
  /** The number of the last invalidation when the answer was asked for. */
  readonly asked: number;
}

/**
 * ItineraryResourceEngine resolves an itinerary by id through a client, into the projections an
 * element draws: its geometry, the server's figures, the authored chain and the waypoints.
 *
 * It is the machine behind `useItineraryResource`, stated with no framework so any binding
 * resolves an itinerary by the same rules. Answers are shared across every engine in the page
 * through one cache, keyed by client, id and surface, so any number of elements over one
 * itinerary make one request per client. The cache is not a query layer: it keeps the answers a
 * client read most recently, evicts a failure at once, and drops an answer the host names through
 * {@link invalidateItineraryResource}. A caller who already holds the itinerary hands the
 * projections to the element instead. In a CommonJS build each
 * entry point bundles its own cache, so an engine that shares answers with the elements of
 * `@mountaya/elements-react` is taken from `@mountaya/elements/data`, the entry they read it from.
 *
 * The snapshot is idle with no id and resolving while an answer is on its way, with every
 * projection null, including after a change of id: the previous itinerary is not this one, so it
 * is never shown under the new id. A failure is reported through the snapshot and `onError`; with
 * an id and no source that failure is the engine's own {@link MountayaElementsError}, because a
 * forgotten client should read as a message rather than as a blank chart. Nothing here throws, an
 * `onError` that throws included, and no request is ever aborted: an answer is shared, so the
 * engine that stops waiting for one would cancel it for every engine still waiting.
 *
 * The lifecycle is the listeners. Constructing one asks nothing, seeding the snapshot as resolving
 * when an id is set so a first render shows a loading state; the first subscriber asks; the last
 * unsubscribe parks, and an answer landing while parked reaches the shared cache and no snapshot.
 * A resume takes a settled answer as it is, joins a request still in flight, and asks again after
 * a failure, so React's StrictMode, which subscribes, unsubscribes and subscribes again, costs one
 * request and reports a missing client once. It also asks again for an answer
 * {@link invalidateItineraryResource} dropped while the engine was parked, showing that answer
 * until the new one lands. An answer for a question the engine stopped asking, a previous id,
 * surface or client, never lands. {@link ItineraryResourceEngine.dispose} is the latch, for an
 * owner that is not a component.
 *
 * Nothing here keeps time, so the engine takes no clock and no debounce.
 *
 * @example
 * ```ts
 * import {
 *   type ItineraryResource,
 *   ItineraryResourceEngine,
 *   type ItinerarySource,
 * } from "@mountaya/elements/data";
 *
 * declare const client: ItinerarySource;
 * declare const render: (resource: ItineraryResource) => void;
 *
 * const resource = new ItineraryResourceEngine({ itineraryId: "itin_abc", source: client });
 * const release = resource.subscribe(() => render(resource.getSnapshot()));
 *
 * resource.configure({ itineraryId: "itin_def", source: client });
 * release();
 * ```
 */
export class ItineraryResourceEngine {
  private config: ItineraryResourceEngineOptions;

  private snapshot: ItineraryResource;
  private readonly listeners = new Set<() => void>();

  /**
   * The token of the request whose answer the snapshot waits for. A park or a new question
   * clears it, which is what keeps an answer nobody is waiting for out of the snapshot.
   */
  private watching: object | null = null;
  /** The question the snapshot holds a settled answer for, or null while it holds none. */
  private settled: Settled | null = null;

  /** Whether nobody is watching. A parked engine asks for nothing. */
  private parked = true;
  private disposed = false;

  /**
   * Constructing one holds the question and asks nothing. A binding constructs during a render
   * its framework is free to throw away, and a constructor that asked would leave the discarded
   * copy asking.
   */
  constructor(options: ItineraryResourceEngineOptions) {
    this.config = options;
    this.snapshot = askedIdOf(options) === undefined ? idleResource : resolvingResource;
  }

  /** getSnapshot returns the current resource, by reference and stable between changes. */
  getSnapshot(): ItineraryResource {
    return this.snapshot;
  }

  /**
   * subscribe registers a listener for every change of the snapshot, and returns its own
   * unsubscribe.
   *
   * A listener that throws keeps no other listener from being told and stops no read. What it
   * threw is the subscribing program's own fault, and it reaches the runtime as an uncaught
   * error on a microtask, once per change the listener threw at.
   *
   * The first listener resumes the engine and the last one leaving parks it, the one lifecycle a
   * component can express correctly: React tears an effect down and sets it up again with the same
   * object under StrictMode, so a latch here would leave a live element bound to a dead engine. A
   * binding hands its framework a STABLE `subscribe`; a fresh closure per render parks and resumes
   * on every render.
   */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);

    if (this.parked && !this.disposed) {
      this.parked = false;
      watchingEngines.add(this.revalidate);
      this.schedule();
    }

    return () => {
      this.listeners.delete(listener);

      if (this.listeners.size > 0 || this.parked) {
        return;
      }

      this.parked = true;
      this.watching = null;
      watchingEngines.delete(this.revalidate);
    };
  }

  /**
   * configure replaces the question, and asks again only when it changed.
   *
   * A binding calls it on every render, so it compares what a request would carry (the id, the
   * surface and the source) and replaces `onError` without asking anything: an inline handler is
   * the common case, and asking again for it would be a request per render.
   */
  configure(options: ItineraryResourceEngineOptions): void {
    if (this.disposed) {
      return;
    }

    const before = this.config;
    this.config = options;

    if (
      askedIdOf(before) === askedIdOf(options) &&
      before.surface === options.surface &&
      before.source === options.source
    ) {
      return;
    }

    this.schedule();
  }

  /**
   * dispose drops every listener and every answer still to land, for good.
   *
   * Idempotent, and every call after it is a no-op rather than an error: an owner torn down while
   * an answer is on its way should not have to guard the calls it already queued.
   */
  dispose(): void {
    if (this.disposed) {
      return;
    }

    this.disposed = true;
    this.parked = true;
    this.watching = null;
    this.listeners.clear();
    watchingEngines.delete(this.revalidate);
  }

  /**
   * revalidate asks again when the engine watches what an invalidation dropped, keeping the
   * snapshot it shows until the new answer lands. It is the engine's entry in the set
   * {@link invalidateItineraryResource} walks, one stable function per engine.
   */
  private readonly revalidate: Revalidate = (source, itineraryId) => {
    const askedId = askedIdOf(this.config);

    if (
      this.parked ||
      this.disposed ||
      askedId === undefined ||
      this.config.source !== source ||
      (itineraryId !== undefined && itineraryId !== askedId)
    ) {
      return;
    }

    this.settled = null;
    this.ask(source, askedId, this.config.surface);
  };

  /**
   * schedule answers the current question: from the snapshot when it already holds the answer,
   * by asking when anything subscribes, and with the resolving seed while nothing does.
   */
  private schedule(): void {
    if (this.disposed) {
      return;
    }

    const { source, surface } = this.config;
    const itineraryId = askedIdOf(this.config);
    this.watching = null;

    if (itineraryId === undefined) {
      this.settled = null;
      this.commit(idleResource);

      return;
    }

    const key = resourceKey(itineraryId, surface);
    const settled = this.settled;

    if (settled !== null && settled.key === key && settled.source === source && !settled.retry) {
      // An answer the host invalidated while nothing watched is asked for again, and shown until
      // the new one lands, as a watching engine shows it.
      if (!this.parked && source !== null && invalidatedSince(source, itineraryId, settled.asked)) {
        this.settled = null;
        this.ask(source, itineraryId, surface);
      }

      return;
    }

    this.settled = null;

    if (this.parked) {
      this.commit(resolvingResource);

      return;
    }

    if (source === null) {
      const error = new MountayaElementsError(
        `Itinerary "${itineraryId}" needs a client to read it through. Pass one as the engine's ` +
          "source, or as the client of the provider the element sits in.",
      );
      this.settled = { asked: invalidationCount, key, retry: false, source };
      this.commit({ ...idleResource, error });
      this.report(error);

      return;
    }

    this.commit(resolvingResource);
    this.ask(source, itineraryId, surface);
  }

  /**
   * ask reads the itinerary through the shared cache, and lands the answer in the snapshot while
   * the engine still waits for it.
   */
  private ask(
    source: ItinerarySource,
    itineraryId: string,
    surface: "published" | undefined,
  ): void {
    const key = resourceKey(itineraryId, surface);
    const asked = invalidationCount;
    const token = {};
    this.watching = token;

    resourceFor(source, itineraryId, surface).then(
      (resource) => {
        if (this.watching !== token) {
          return;
        }

        this.watching = null;
        this.settled = { asked, key, retry: false, source };
        this.commit(resource);
      },
      (cause: unknown) => {
        if (this.watching !== token) {
          return;
        }

        const error = errorFrom(
          cause,
          `Reading itinerary "${itineraryId}" failed. Check what the source's getItinerary ` +
            "rejects with.",
        );
        this.watching = null;
        this.settled = { asked, key, retry: true, source };
        this.commit({ ...idleResource, error });
        this.report(error);
      },
    );
  }

  /**
   * report hands an error to `onError`. A handler that throws is the host's own fault: it reaches
   * the runtime through {@link surfaceFault} and stops nothing here.
   */
  private report(error: Error): void {
    try {
      this.config.onError?.(error);
    } catch (fault) {
      surfaceFault(fault);
    }
  }

  /**
   * commit replaces the snapshot and notifies, skipping a notification when nothing moved.
   *
   * It never throws: every listener is told through {@link notifyListeners}, which surfaces the
   * first fault one of them throws once they all have been. A read, a `configure` and a
   * `subscribe` therefore run to their end whatever a listener does, and `onError` is still told
   * of a read that failed.
   */
  private commit(snapshot: ItineraryResource): void {
    if (this.disposed || snapshot === this.snapshot) {
      return;
    }

    this.snapshot = snapshot;

    notifyListeners(this.listeners);
  }
}
