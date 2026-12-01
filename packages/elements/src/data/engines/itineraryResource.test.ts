import { afterEach, describe, expect, test, vi } from "vite-plus/test";

import {
  MountayaElementsError,
  MountayaElementsRejectionError,
} from "../../errors/rules/errors.js";
import type {
  ItinerarySegment,
  ItinerarySource,
  ItineraryWithDetails,
} from "../rules/itinerary.js";
import {
  ITINERARY_RESOURCE_CACHE_CAPACITY,
  type ItineraryResource,
  ItineraryResourceEngine,
  type ItineraryResourceEngineOptions,
  invalidateItineraryResource,
} from "./itineraryResource.js";

/**
 * The itinerary resolver as a machine: one engine, no framework, driven by hand.
 *
 * `useItineraryResource` in `@mountaya/elements-react` is a binding over this engine, and its suite
 * asks what an element renders. This one asks whether the resolution is right: one request per
 * client, id and surface however many engines ask; a failure that is never cached; an answer for a
 * question the engine stopped asking that never lands; and the lifecycle a binding leans on.
 *
 * The cache is module scope and keyed by source, so every case builds its own source double and
 * no case reads another's answers, invalidations or evictions. Two doubles are two inner caches,
 * which is why a case about sharing hands both engines the SAME one.
 */

/** A promise the test settles, so an answer lands exactly when a case says it does. */
interface Deferred<T> {
  readonly promise: Promise<T>;
  readonly reject: (cause: unknown) => void;
  readonly resolve: (value: T) => void;
}

const deferred = <T>(): Deferred<T> => {
  let resolve: (value: T) => void = () => undefined;
  let reject: (cause: unknown) => void = () => undefined;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });

  return { promise, reject, resolve };
};

/** Lets every settled promise run its handlers. */
const flush = (): Promise<void> => new Promise((done) => setTimeout(done, 0));

/**
 * An itinerary of one segment carrying a line and its distance. The engine reads the chain through
 * the adapters, which read `segments`, `groups` and `waypoints` alone, so the fixture is cast once.
 */
const itineraryOf = (distance = 1000): ItineraryWithDetails =>
  ({
    groups: [],
    segments: [
      {
        altitude_max: null,
        altitude_min: null,
        ascent: null,
        descent: null,
        distance,
        duration: null,
        geojson: {
          coordinates: [
            [6.0, 45.0, 1000],
            [6.0, 45.01, 1100],
          ],
          type: "LineString",
        },
        gradient_max: null,
        gradient_min: null,
        id: "segment-1",
        position: 0,
      } as unknown as ItinerarySegment,
    ],
    waypoints: [],
  }) as unknown as ItineraryWithDetails;

/** A request the source double received, and the settle handles for its answer. */
interface Asked {
  readonly itineraryId: string;
  readonly surface: "published" | undefined;
  readonly answer: Deferred<{ readonly data: ItineraryWithDetails }>;
}

/** A source whose every request is settled by the test, and recorded in the order it was made. */
const sourceOf = () => {
  const asked: Asked[] = [];

  const source: ItinerarySource = {
    studio: {
      itineraries: {
        getItinerary: (args) => {
          const answer = deferred<{ readonly data: ItineraryWithDetails }>();
          asked.push({ answer, itineraryId: args.itinerary_id, surface: args.query?.surface });

          return answer.promise;
        },
      },
    },
  };

  /** The nth request the source received, which a case settles. */
  const request = (index: number): Asked => {
    const found = asked[index];

    if (found === undefined) {
      throw new Error(`the source received ${asked.length} request(s), not ${index + 1}`);
    }

    return found;
  };

  return { asked, request, source };
};

/** An engine over `options`, subscribed, with every snapshot it announced collected in order. */
const watched = (options: ItineraryResourceEngineOptions) => {
  const engine = new ItineraryResourceEngine(options);
  const seen: ItineraryResource[] = [];
  const release = engine.subscribe(() => seen.push(engine.getSnapshot()));

  return { engine, release, seen };
};

afterEach(() => {
  vi.unstubAllGlobals();
});

/**
 * Collects what an engine hands the runtime as an uncaught error, in place of throwing it: each
 * entry is the microtask the engine queued, which throws the fault when it is run.
 */
const surfacedFaults = (): (() => void)[] => {
  const surfaced: (() => void)[] = [];
  vi.stubGlobal("queueMicrotask", (task: () => void) => {
    surfaced.push(task);
  });

  return surfaced;
};

describe("ItineraryResourceEngine under a listener that throws", () => {
  test("tells every listener of an answer, keeps it, and reports the fault on a microtask", async () => {
    const fault = new Error("a listener's own fault");
    const surfaced = surfacedFaults();
    const { request, source } = sourceOf();
    const engine = new ItineraryResourceEngine({ itineraryId: "itin-1", source });
    const told = vi.fn();
    // The listener that throws subscribes first, so it is told first.
    engine.subscribe(() => {
      throw fault;
    });
    engine.subscribe(told);

    request(0).answer.resolve({ data: itineraryOf(1000) });
    await flush();

    // Stopped at the first throw, the second listener would still read the resolving seed.
    expect(told).toHaveBeenCalledTimes(1);
    expect(engine.getSnapshot().characteristics?.distance).toBe(1000);
    expect(engine.getSnapshot().resolving).toBe(false);
    // The fault is the subscribing program's: it reaches the runtime as an uncaught error.
    expect(surfaced).toHaveLength(1);
    expect(surfaced[0]).toThrow(fault);
  });

  test("still reports a failed read through the snapshot and onError", async () => {
    const fault = new Error("a listener's own fault");
    const surfaced = surfacedFaults();
    const { request, source } = sourceOf();
    const onError = vi.fn();
    const engine = new ItineraryResourceEngine({ itineraryId: "itin-1", onError, source });
    const told = vi.fn();
    engine.subscribe(() => {
      throw fault;
    });
    engine.subscribe(told);
    const failure = new Error("upstream is down");

    request(0).answer.reject(failure);
    await flush();

    // A listener's throw is no part of the read: the failure is the one the source gave.
    expect(engine.getSnapshot().error).toBe(failure);
    expect(onError).toHaveBeenCalledExactlyOnceWith(failure);
    expect(told).toHaveBeenCalledTimes(1);
    expect(surfaced).toHaveLength(1);
    expect(surfaced[0]).toThrow(fault);
  });

  test("throws nothing out of configure or subscribe, and asks as it would have", () => {
    const fault = new Error("a listener's own fault");
    const surfaced = surfacedFaults();
    const { asked, source } = sourceOf();
    const engine = new ItineraryResourceEngine({ source });
    engine.subscribe(() => {
      throw fault;
    });

    // A missing source is announced where the question is set, to a listener that throws.
    expect(() => engine.configure({ itineraryId: "itin-1", source })).not.toThrow();
    expect(asked.map((entry) => entry.itineraryId)).toEqual(["itin-1"]);
    expect(engine.getSnapshot().resolving).toBe(true);
    expect(surfaced).toHaveLength(1);
    expect(surfaced[0]).toThrow(fault);
  });
});

describe("ItineraryResourceEngine under an onError that throws", () => {
  test("stops no subscribe over a missing source, and reaches the runtime once", () => {
    const fault = new Error("the host's logging fault");
    const surfaced = surfacedFaults();
    const engine = new ItineraryResourceEngine({
      itineraryId: "itin-1",
      onError: () => {
        throw fault;
      },
      source: null,
    });

    // Thrown out of subscribe, it would be a throw in a framework's commit phase.
    expect(() => engine.subscribe(() => undefined)).not.toThrow();
    expect(engine.getSnapshot().error?.message).toContain("needs a client");
    expect(surfaced).toHaveLength(1);
    expect(surfaced[0]).toThrow(fault);
  });

  test("leaves no unhandled rejection after a failed read, and reaches the runtime once", async () => {
    const fault = new Error("the host's logging fault");
    const surfaced = surfacedFaults();
    const { request, source } = sourceOf();
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    const { engine } = watched({
      itineraryId: "itin-1",
      onError: () => {
        throw fault;
      },
      source,
    });
    const failure = new Error("upstream is down");

    request(0).answer.reject(failure);
    await flush();
    await flush();
    process.off("unhandledRejection", unhandled);

    expect(engine.getSnapshot().error).toBe(failure);
    expect(unhandled).not.toHaveBeenCalled();
    expect(surfaced).toHaveLength(1);
    expect(surfaced[0]).toThrow(fault);
  });
});

describe("invalidateItineraryResource", () => {
  test("asks again for every engine over the itinerary, which shows the new answer", async () => {
    const { asked, request, source } = sourceOf();
    const first = watched({ itineraryId: "itin-1", source });
    const second = watched({ itineraryId: "itin-1", source });
    request(0).answer.resolve({ data: itineraryOf(1000) });
    await flush();
    const before = first.engine.getSnapshot();

    invalidateItineraryResource(source, "itin-1");

    // One request for both engines, and the figures held until the new answer lands.
    expect(asked).toHaveLength(2);
    expect(first.engine.getSnapshot()).toBe(before);

    request(1).answer.resolve({ data: itineraryOf(2000) });
    await flush();

    expect(first.engine.getSnapshot().characteristics?.distance).toBe(2000);
    expect(second.engine.getSnapshot()).toBe(first.engine.getSnapshot());
  });

  test("leaves another itinerary and another source as they are", async () => {
    const one = sourceOf();
    const other = sourceOf();
    watched({ itineraryId: "itin-1", source: one.source });
    watched({ itineraryId: "itin-2", source: one.source });
    watched({ itineraryId: "itin-1", source: other.source });
    one.request(0).answer.resolve({ data: itineraryOf() });
    one.request(1).answer.resolve({ data: itineraryOf() });
    other.request(0).answer.resolve({ data: itineraryOf() });
    await flush();

    invalidateItineraryResource(one.source, "itin-1");

    expect(one.asked.map((entry) => entry.itineraryId)).toEqual(["itin-1", "itin-2", "itin-1"]);
    expect(other.asked).toHaveLength(1);
  });

  test("with no id, drops every answer of the source and asks again for each engine", async () => {
    const { asked, request, source } = sourceOf();
    watched({ itineraryId: "itin-1", source });
    watched({ itineraryId: "itin-2", source });
    request(0).answer.resolve({ data: itineraryOf() });
    request(1).answer.resolve({ data: itineraryOf() });
    await flush();

    invalidateItineraryResource(source);

    expect(asked.map((entry) => entry.itineraryId)).toEqual([
      "itin-1",
      "itin-2",
      "itin-1",
      "itin-2",
    ]);
  });

  test("drops the answer a parked engine would resume on, so its resume asks", async () => {
    const { asked, request, source } = sourceOf();
    const { release } = watched({ itineraryId: "itin-1", source });
    request(0).answer.resolve({ data: itineraryOf() });
    await flush();
    release();

    invalidateItineraryResource(source, "itin-1");
    expect(asked).toHaveLength(1);

    watched({ itineraryId: "itin-1", source });
    expect(asked).toHaveLength(2);
  });

  test("asks again when the same parked engine resumes, showing its answer until the new one lands", async () => {
    const { asked, request, source } = sourceOf();
    const { engine, release } = watched({ itineraryId: "itin-1", source });
    request(0).answer.resolve({ data: itineraryOf(1000) });
    await flush();
    const before = engine.getSnapshot();
    release();

    invalidateItineraryResource(source, "itin-1");
    const seen: ItineraryResource[] = [];
    engine.subscribe(() => seen.push(engine.getSnapshot()));

    expect(asked).toHaveLength(2);
    expect(engine.getSnapshot()).toBe(before);

    request(1).answer.resolve({ data: itineraryOf(2000) });
    await flush();

    expect(engine.getSnapshot().characteristics?.distance).toBe(2000);
    expect(seen).toHaveLength(1);
  });

  test("with no id, asks again when the same parked engine resumes", async () => {
    const { asked, request, source } = sourceOf();
    const { engine, release } = watched({ itineraryId: "itin-1", source });
    request(0).answer.resolve({ data: itineraryOf() });
    await flush();
    release();

    invalidateItineraryResource(source);
    engine.subscribe(() => undefined);

    expect(asked).toHaveLength(2);
  });

  test("leaves a parked engine over another itinerary on its answer when it resumes", async () => {
    const { asked, request, source } = sourceOf();
    const { engine, release } = watched({ itineraryId: "itin-2", source });
    request(0).answer.resolve({ data: itineraryOf() });
    await flush();
    release();

    invalidateItineraryResource(source, "itin-1");
    engine.subscribe(() => undefined);

    expect(asked).toHaveLength(1);
  });

  test("asks once on a resume after an invalidation it already answered while watching", async () => {
    const { asked, request, source } = sourceOf();
    const { engine, release } = watched({ itineraryId: "itin-1", source });
    request(0).answer.resolve({ data: itineraryOf() });
    await flush();

    invalidateItineraryResource(source, "itin-1");
    request(1).answer.resolve({ data: itineraryOf() });
    await flush();
    release();
    engine.subscribe(() => undefined);

    expect(asked).toHaveLength(2);
  });

  test("keeps the answer of the request it replaced out of the cache when that one fails", async () => {
    const { asked, request, source } = sourceOf();
    watched({ itineraryId: "itin-1", source });

    invalidateItineraryResource(source, "itin-1");
    request(0).answer.reject(new Error("dropped"));
    request(1).answer.resolve({ data: itineraryOf() });
    await flush();

    // The failure of the replaced request evicts nothing: a new engine joins the answer it holds.
    const late = watched({ itineraryId: "itin-1", source });
    expect(asked).toHaveLength(2);
    await flush();
    expect(late.engine.getSnapshot().geojson).not.toBeNull();
  });
});

describe("ItineraryResourceEngine's cache bound", () => {
  test("keeps the most recently read answers of a source, and asks again for the oldest", async () => {
    const { asked, request, source } = sourceOf();
    const ids = Array.from({ length: ITINERARY_RESOURCE_CACHE_CAPACITY + 1 }, (_, n) => `i-${n}`);

    for (const [index, itineraryId] of ids.entries()) {
      watched({ itineraryId, source }).release();
      request(index).answer.resolve({ data: itineraryOf() });
      await flush();

      // Reading the first id again keeps it the most recent.
      if (index === 1) {
        watched({ itineraryId: "i-0", source }).release();
      }
    }

    expect(asked).toHaveLength(ids.length);

    watched({ itineraryId: "i-0", source }).release();
    expect(asked).toHaveLength(ids.length);

    watched({ itineraryId: "i-1", source }).release();
    expect(asked).toHaveLength(ids.length + 1);
  });
});

describe("ItineraryResourceEngine", () => {
  test("is idle with no id, and asks nothing", () => {
    const { asked, source } = sourceOf();
    const { engine } = watched({ source });

    expect(engine.getSnapshot()).toEqual({
      characteristics: null,
      error: null,
      geojson: null,
      resolving: false,
      segments: null,
      waypoints: null,
    });
    expect(asked).toEqual([]);
  });

  test("asks nothing at construction, and reads as resolving until the first listener asks", () => {
    // A binding constructs during a render its framework may throw away, so the request belongs
    // to the subscription. The seed is resolving already, so that first render shows a loading
    // state rather than an element with nothing to say.
    const { asked, source } = sourceOf();
    const engine = new ItineraryResourceEngine({ itineraryId: "itin-1", source });

    expect(asked).toEqual([]);
    expect(engine.getSnapshot().resolving).toBe(true);

    engine.subscribe(() => undefined);
    expect(asked.map((entry) => entry.itineraryId)).toEqual(["itin-1"]);
  });

  test("resolves the four derived props from one itinerary", async () => {
    const { request, source } = sourceOf();
    const { engine, seen } = watched({ itineraryId: "itin-1", source });

    request(0).answer.resolve({ data: itineraryOf(1000) });
    await flush();

    const resolved = engine.getSnapshot();
    expect(resolved.geojson).not.toBeNull();
    expect(resolved.characteristics?.distance).toBe(1000);
    expect(resolved.segments).toHaveLength(1);
    expect(resolved.waypoints).toEqual([]);
    expect(resolved.resolving).toBe(false);
    expect(resolved.error).toBeNull();
    expect(seen).toEqual([resolved]);
  });

  test("asks through the published surface when told to, and keys the answer by it", async () => {
    // Two requests for one id is correct here and a bug everywhere else: the draft and the
    // publication are two answers.
    const { asked, source } = sourceOf();
    watched({ itineraryId: "itin-1", source });
    watched({ itineraryId: "itin-1", source, surface: "published" });

    expect(asked.map((entry) => entry.surface)).toEqual([undefined, "published"]);
  });

  test("two engines over one itinerary and one source make one request, and share its answer", async () => {
    // The reason the cache is module scope: a chart and a table on one page are the case this
    // exists for, and a per-engine request gets it wrong by exactly one round trip.
    const { asked, request, source } = sourceOf();
    const chart = watched({ itineraryId: "itin-1", source });
    const table = watched({ itineraryId: "itin-1", source });

    request(0).answer.resolve({ data: itineraryOf() });
    await flush();

    expect(asked).toHaveLength(1);
    expect(chart.engine.getSnapshot()).toBe(table.engine.getSnapshot());
  });

  test("keys the cache by source, so two clients asking for one id each see their own", async () => {
    // Two credentials may see two different itineraries under one id. An id-only key would serve
    // both from whichever answer landed first, with nothing in the output to say so.
    const left = sourceOf();
    const right = sourceOf();
    const leftEngine = watched({ itineraryId: "itin-1", source: left.source });
    const rightEngine = watched({ itineraryId: "itin-1", source: right.source });

    left.request(0).answer.resolve({ data: itineraryOf(1000) });
    right.request(0).answer.resolve({ data: itineraryOf(2000) });
    await flush();

    expect(leftEngine.engine.getSnapshot().characteristics?.distance).toBe(1000);
    expect(rightEngine.engine.getSnapshot().characteristics?.distance).toBe(2000);
  });

  test("asks a replacing source, rather than keeping the answer the previous one gave", async () => {
    // The source is part of the question: the same id through another client may be another
    // reader's itinerary, so the settled answer of the first says nothing about the second.
    const left = sourceOf();
    const right = sourceOf();
    const { engine } = watched({ itineraryId: "itin-1", source: left.source });
    left.request(0).answer.resolve({ data: itineraryOf(1000) });
    await flush();

    engine.configure({ itineraryId: "itin-1", source: right.source });

    expect(right.asked).toHaveLength(1);
    expect(engine.getSnapshot().resolving).toBe(true);
    expect(engine.getSnapshot().characteristics).toBeNull();

    right.request(0).answer.resolve({ data: itineraryOf(2000) });
    await flush();
    expect(engine.getSnapshot().characteristics?.distance).toBe(2000);
  });

  test("drops a stale response: an answer from a replaced source never lands", async () => {
    const left = sourceOf();
    const right = sourceOf();
    const { engine } = watched({ itineraryId: "itin-1", source: left.source });

    engine.configure({ itineraryId: "itin-1", source: right.source });
    expect(right.asked).toHaveLength(1);

    left.request(0).answer.resolve({ data: itineraryOf(1000) });
    await flush();
    expect(engine.getSnapshot().resolving).toBe(true);
    expect(engine.getSnapshot().characteristics).toBeNull();

    right.request(0).answer.resolve({ data: itineraryOf(2000) });
    await flush();
    expect(engine.getSnapshot().characteristics?.distance).toBe(2000);
    expect(left.asked).toHaveLength(1);
  });

  test("does not cache a failure, so the next question asks again", async () => {
    // A cached rejection replays a network blip for the life of the page.
    const { asked, request, source } = sourceOf();
    const onError = vi.fn();
    const failing = watched({ itineraryId: "itin-1", onError, source });
    const failure = new Error("upstream is down");

    request(0).answer.reject(failure);
    await flush();

    expect(failing.engine.getSnapshot().error).toBe(failure);
    expect(failing.engine.getSnapshot().resolving).toBe(false);
    expect(failing.engine.getSnapshot().geojson).toBeNull();
    expect(onError).toHaveBeenCalledExactlyOnceWith(failure);

    const retry = watched({ itineraryId: "itin-1", source });
    expect(asked).toHaveLength(2);

    request(1).answer.resolve({ data: itineraryOf() });
    await flush();
    expect(retry.engine.getSnapshot().geojson).not.toBeNull();
  });

  test("asks again when it resumes after a failure, and shows the answer", async () => {
    // A failure is not a settled answer. A resume that took it as one would keep an element
    // failed for a blip the network has already recovered from, until the page reloads.
    const { asked, request, source } = sourceOf();
    const engine = new ItineraryResourceEngine({ itineraryId: "itin-1", source });
    const stop = engine.subscribe(() => undefined);
    request(0).answer.reject(new Error("offline"));
    await flush();
    expect(engine.getSnapshot().error?.message).toBe("offline");

    stop();
    engine.subscribe(() => undefined);

    expect(asked).toHaveLength(2);
    expect(engine.getSnapshot().resolving).toBe(true);
    expect(engine.getSnapshot().error).toBeNull();

    request(1).answer.resolve({ data: itineraryOf() });
    await flush();
    expect(engine.getSnapshot().geojson).not.toBeNull();
    expect(engine.getSnapshot().error).toBeNull();
  });

  // Values with no string form among them: a message built by converting the value would throw
  // inside the rejection handler, leaving the snapshot resolving for good and onError uncalled.
  const bare: object = Object.create(null);
  const unprintable = {
    toString: (): string => {
      throw new Error("no string form");
    },
  };

  test.each([
    { kind: "a string", value: "gateway timeout" },
    { kind: "an object with no prototype", value: bare },
    { kind: "an object whose toString throws", value: unprintable },
  ])(
    "hands a rejection that is not an Error, $kind, back as one of this package's errors",
    async ({ value }) => {
      const { request, source } = sourceOf();
      const onError = vi.fn();
      const { engine } = watched({ itineraryId: "itin-1", onError, source });

      request(0).answer.reject(value);
      await flush();

      const { error, resolving } = engine.getSnapshot();
      expect(resolving).toBe(false);
      expect(error).toBeInstanceOf(MountayaElementsRejectionError);
      expect(error?.message).toContain('"itin-1"');
      expect(error?.message).toContain("getItinerary");
      expect(error?.cause).toBe(value);
      expect(onError).toHaveBeenCalledExactlyOnceWith(error);
    },
  );

  test("reports a missing source through the snapshot and onError, once per question", () => {
    // The one failure a developer causes rather than the network: an id and no client. Silence here
    // is a blank chart with nothing to search for. StrictMode's second subscribe asks the same
    // question, so it reports nothing new.
    const onError = vi.fn();
    const engine = new ItineraryResourceEngine({ itineraryId: "itin-1", onError, source: null });

    const first = engine.subscribe(() => undefined);
    first();
    engine.subscribe(() => undefined);

    expect(engine.getSnapshot().error).toBeInstanceOf(MountayaElementsError);
    expect(engine.getSnapshot().error?.message).toContain("needs a client");
    expect(engine.getSnapshot().resolving).toBe(false);
    expect(onError).toHaveBeenCalledOnce();
  });

  test("parks on the last unsubscribe and resumes on the next subscribe, joining the request it made", async () => {
    const { asked, request, source } = sourceOf();
    const engine = new ItineraryResourceEngine({ itineraryId: "itin-1", source });
    const listener = vi.fn();

    const stop = engine.subscribe(listener);
    stop();

    // The answer lands while nobody watches, so it reaches the shared cache and no snapshot.
    request(0).answer.resolve({ data: itineraryOf() });
    await flush();
    expect(engine.getSnapshot().geojson).toBeNull();
    expect(listener).not.toHaveBeenCalled();

    // Resuming takes the answer from the cache rather than asking a second time.
    engine.subscribe(listener);
    await flush();

    expect(asked).toHaveLength(1);
    expect(engine.getSnapshot().geojson).not.toBeNull();
    expect(listener).toHaveBeenCalledOnce();
  });

  test("survives StrictMode's double subscribe with one request and one change", async () => {
    const { asked, request, source } = sourceOf();
    const engine = new ItineraryResourceEngine({ itineraryId: "itin-1", source });
    const listener = vi.fn();

    const first = engine.subscribe(listener);
    first();
    engine.subscribe(listener);

    request(0).answer.resolve({ data: itineraryOf() });
    await flush();

    expect(asked).toHaveLength(1);
    expect(listener).toHaveBeenCalledOnce();
    expect(engine.getSnapshot().resolving).toBe(false);
  });

  test("drops a stale response: an answer for an id it stopped asking about never lands", async () => {
    const { request, source } = sourceOf();
    const onError = vi.fn();
    const { engine } = watched({ itineraryId: "itin-a", onError, source });

    engine.configure({ itineraryId: "itin-b", onError, source });
    request(1).answer.resolve({ data: itineraryOf(2000) });
    await flush();

    request(0).answer.resolve({ data: itineraryOf(1000) });
    await flush();
    expect(engine.getSnapshot().characteristics?.distance).toBe(2000);

    engine.configure({ itineraryId: "itin-c", onError, source });
    engine.configure({ itineraryId: "itin-b", onError, source });
    request(2).answer.reject(new Error("the abandoned question failed"));
    await flush();
    expect(engine.getSnapshot().error).toBeNull();
    expect(onError).not.toHaveBeenCalled();
  });

  test("shows a new id resolving, never the figures of the one before it", async () => {
    // Between the question changing and its answer landing, the previous itinerary is somebody
    // else's geometry under this id, and `resolving: false` beside it would call it current.
    const { request, source } = sourceOf();
    const { engine } = watched({ itineraryId: "itin-a", source });
    request(0).answer.resolve({ data: itineraryOf(1000) });
    await flush();

    engine.configure({ itineraryId: "itin-b", source });

    expect(engine.getSnapshot().resolving).toBe(true);
    expect(engine.getSnapshot().geojson).toBeNull();
    expect(engine.getSnapshot().characteristics).toBeNull();
  });

  test("replaces onError without asking again, and reports through the one configured last", async () => {
    // A binding's caller passes the handler inline, so it changes on every render; only the
    // question's own parameters ask again.
    const { asked, request, source } = sourceOf();
    const stale = vi.fn();
    const current = vi.fn();
    const { engine } = watched({ itineraryId: "itin-1", onError: stale, source });

    engine.configure({ itineraryId: "itin-1", onError: current, source });
    expect(asked).toHaveLength(1);

    request(0).answer.reject(new Error("down"));
    await flush();

    expect(stale).not.toHaveBeenCalled();
    expect(current).toHaveBeenCalledOnce();
  });

  test("asks nothing when onError is replaced after a failure", async () => {
    // The inline handler again, on an element that failed: a failure asks again on a resume and
    // never on a new handler, or every render of a failed element would be a request.
    const { asked, request, source } = sourceOf();
    const { engine } = watched({ itineraryId: "itin-1", onError: vi.fn(), source });
    request(0).answer.reject(new Error("down"));
    await flush();

    for (let render = 0; render < 3; render += 1) {
      engine.configure({ itineraryId: "itin-1", onError: vi.fn(), source });
    }

    expect(asked).toHaveLength(1);
    expect(engine.getSnapshot().error?.message).toBe("down");
  });

  test("returns to idle when the id is dropped", async () => {
    const { request, source } = sourceOf();
    const { engine } = watched({ itineraryId: "itin-1", source });
    request(0).answer.resolve({ data: itineraryOf() });
    await flush();

    engine.configure({ source });

    expect(engine.getSnapshot().geojson).toBeNull();
    expect(engine.getSnapshot().resolving).toBe(false);
  });

  test("an empty id is no id: the engine is idle and asks nothing", async () => {
    // A binding forwards the id it holds, and a route with no itinerary in it holds an empty
    // string. Asked as an id, it reads as resolving and costs a request for no itinerary.
    const { asked, request, source } = sourceOf();
    const unsubscribed = new ItineraryResourceEngine({ itineraryId: "", source });
    const { engine, seen } = watched({ itineraryId: "", source });

    expect(unsubscribed.getSnapshot().resolving).toBe(false);
    expect(engine.getSnapshot()).toBe(unsubscribed.getSnapshot());
    expect(asked).toEqual([]);

    // Dropping the id altogether is no change of question, and an id is one.
    engine.configure({ source });
    expect(seen).toEqual([]);

    engine.configure({ itineraryId: "itin-1", source });
    expect(asked.map(({ itineraryId }) => itineraryId)).toEqual(["itin-1"]);
    request(0).answer.resolve({ data: itineraryOf() });
    await flush();

    engine.configure({ itineraryId: "", source });
    expect(engine.getSnapshot()).toBe(unsubscribed.getSnapshot());
    expect(asked).toHaveLength(1);
  });

  test("goes inert on dispose: no answer and no listener reaches it", async () => {
    const { asked, request, source } = sourceOf();
    const listener = vi.fn();
    const engine = new ItineraryResourceEngine({ itineraryId: "itin-1", source });
    engine.subscribe(listener);
    const before = engine.getSnapshot();

    engine.dispose();
    engine.dispose();
    request(0).answer.resolve({ data: itineraryOf() });
    engine.configure({ itineraryId: "itin-2", source });
    engine.subscribe(listener);
    await flush();

    expect(engine.getSnapshot()).toBe(before);
    expect(listener).not.toHaveBeenCalled();
    expect(asked).toHaveLength(1);
  });
});
