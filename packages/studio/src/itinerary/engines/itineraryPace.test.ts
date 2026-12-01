import { afterEach, describe, expect, it, test, vi } from "vite-plus/test";

import type { Mountaya } from "@mountaya/client";
import { MountayaElementsError } from "@mountaya/elements/errors";

import { refuted } from "../../../test/typeProbes.js";
import type { ItinerarySurface } from "../rules/export.js";
import {
  type ItineraryPaceConfig,
  ItineraryPaceEngine,
  PACE_ANSWER_CAPACITY,
} from "./itineraryPace.js";

/**
 * The machine behind the reader's own pace: when it asks, what it keeps, and what it shows while
 * it waits.
 *
 * Every case drives the engine through its published surface alone (construct, subscribe,
 * configure, dispose) against a client whose one pace read is a spy, so what is asserted is the
 * request the platform would see and the snapshot a surface would draw.
 */

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/**
 * surfacedFaults holds every task queued on a microtask, where the runtime would raise what a
 * listener threw. A case runs one to read the fault it carries.
 */
const surfacedFaults = (): (() => void)[] => {
  const surfaced: (() => void)[] = [];
  vi.stubGlobal("queueMicrotask", (task: () => void) => {
    surfaced.push(task);
  });

  return surfaced;
};

/** Requires `true`, so a positive control cannot go vacuous. */
const held = <T extends true>(_probe: T): void => {};

/** The query one pace read carries, as the generated operation takes it. */
interface PaceQuery {
  readonly speed: number;
  readonly surface?: ItinerarySurface;
}

/** The arguments one pace read is called with. */
interface PaceParams {
  readonly itinerary_id: string;
  readonly query: PaceQuery;
}

/** The options one pace read is called with, as the generated operation takes them. */
interface PaceRequestOptions {
  readonly signal?: AbortSignal;
}

/** One pace read, as a case answers it. */
type PaceRead = (params: PaceParams, options?: PaceRequestOptions) => Promise<unknown>;

/**
 * answerByRate answers with a total that names the rate and the surface it was asked for (the
 * rate in hundreds for the draft, in thousands for the publication), so an assertion can tell
 * every answer apart.
 */
const answerByRate: PaceRead = async (params) => ({
  data: {
    duration: params.query.speed * (params.query.surface === "published" ? 1000 : 100),
    segments: [{ duration: 60, id: `${params.itinerary_id}-seg` }],
  },
});

/**
 * paceClient is a client whose one pace read is a spy over `answer`.
 *
 * A structural double of the one method the engine reaches, rather than a real client over a
 * stubbed transport: the suite is about the machine, and the transport's own suites hold the wire.
 * A case that holds a request open or refuses it passes its own `answer`.
 */
const paceClient = (answer: PaceRead = answerByRate) => {
  const getItineraryPace = vi.fn<PaceRead>(answer);
  const client = { studio: { itineraries: { getItineraryPace } } } as unknown as Mountaya;

  return { client, getItineraryPace };
};

/**
 * signalOf reads the abort signal the engine handed one pace read, failing the case when it
 * handed none: a re-time the engine cannot abort is the defect the signal exists for.
 */
const signalOf = (
  read: ReturnType<typeof paceClient>["getItineraryPace"],
  call = 0,
): AbortSignal => {
  const signal = read.mock.calls[call]?.[1]?.signal;
  if (signal === undefined) {
    throw new Error(`pace read ${call} was asked with no abort signal`);
  }

  return signal;
};

/** deferred is a promise a case settles by hand, to hold a request in flight. */
const deferred = <T>() => {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason: unknown) => void = () => undefined;
  const promise = new Promise<T>((settle, refuse) => {
    resolve = settle;
    reject = refuse;
  });

  return { promise, reject, resolve };
};

/** watch subscribes and records every snapshot the engine announces. */
const watch = (engine: ItineraryPaceEngine) => {
  const seen: Array<number | null> = [];
  const release = engine.subscribe(() => {
    seen.push(engine.getSnapshot()?.durationSeconds ?? null);
  });

  return { release, seen };
};

/** The configuration most cases start from: one itinerary at 4.5 km/h, on the draft. */
const base = (client: Mountaya): ItineraryPaceConfig => ({
  client,
  itineraryId: "itin-1",
  speedKmh: 4.5,
});

describe("what it asks", () => {
  it("takes a configuration only when it names its client, even as undefined", () => {
    // Without a client the engine asks nothing and answers null, which is right for a host
    // still signing in and silent for a caller who forgot it. A key the caller has to write
    // turns forgetting it into a compile error rather than a pace readout that never moves.
    refuted<
      { itineraryId: string | null; speedKmh: number | null } extends ItineraryPaceConfig
        ? true
        : false
    >(false);
    held<
      {
        client: Mountaya | undefined;
        itineraryId: string | null;
        speedKmh: number | null;
      } extends ItineraryPaceConfig
        ? true
        : false
    >(true);
  });

  it("asks for nothing and answers null while no rate, itinerary or client is set", async () => {
    vi.useFakeTimers();
    const { client, getItineraryPace } = paceClient();

    for (const config of [
      { ...base(client), speedKmh: null },
      { ...base(client), itineraryId: null },
      { ...base(client), client: undefined },
    ]) {
      const engine = new ItineraryPaceEngine(config);
      const { release } = watch(engine);

      await vi.advanceTimersByTimeAsync(1_000);

      expect(engine.getSnapshot()).toBeNull();
      release();
    }

    expect(getItineraryPace).not.toHaveBeenCalled();
  });

  it("asks once the rate has held still, and only for the rate it settled on", async () => {
    // A stepper passes through every rate between two a reader wanted. Each is a legitimate
    // question and none is the one being asked, so only the last one is sent.
    vi.useFakeTimers();
    const { client, getItineraryPace } = paceClient();
    const engine = new ItineraryPaceEngine(base(client));
    watch(engine);

    await vi.advanceTimersByTimeAsync(100);
    engine.configure({ ...base(client), speedKmh: 5 });
    await vi.advanceTimersByTimeAsync(100);
    engine.configure({ ...base(client), speedKmh: 5.5 });
    await vi.advanceTimersByTimeAsync(249);

    expect(getItineraryPace).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);

    expect(getItineraryPace).toHaveBeenCalledTimes(1);
    expect(getItineraryPace).toHaveBeenCalledWith(
      { itinerary_id: "itin-1", query: { speed: 5.5 } },
      { signal: expect.any(AbortSignal) },
    );
    expect(engine.getSnapshot()?.durationSeconds).toBe(550);
    expect(engine.getSnapshot()?.bySegmentId.get("itin-1-seg")).toEqual({
      duration: 60,
      id: "itin-1-seg",
    });
  });

  it("asks at once when the debounce is zero", async () => {
    const { client, getItineraryPace } = paceClient();
    const engine = new ItineraryPaceEngine({ ...base(client), debounceMs: 0 });
    watch(engine);

    expect(getItineraryPace).toHaveBeenCalledTimes(1);

    await vi.waitFor(() => {
      expect(engine.getSnapshot()?.durationSeconds).toBe(450);
    });
  });

  it("carries the surface on the request when one is named", async () => {
    vi.useFakeTimers();
    const { client, getItineraryPace } = paceClient();
    const engine = new ItineraryPaceEngine({ ...base(client), surface: "published" });
    watch(engine);

    await vi.advanceTimersByTimeAsync(250);

    expect(getItineraryPace).toHaveBeenCalledWith(
      { itinerary_id: "itin-1", query: { speed: 4.5, surface: "published" } },
      { signal: expect.any(AbortSignal) },
    );
  });

  test("a client replaced inside the debounce asks through the new client", async () => {
    // The client carries the credential, and with no surface named the credential decides which
    // copy is re-timed. So the client that asks is the one configured when the rate has held
    // still, never the one the debounce started under.
    vi.useFakeTimers();
    const first = paceClient();
    const second = paceClient();
    const engine = new ItineraryPaceEngine(base(first.client));
    watch(engine);

    await vi.advanceTimersByTimeAsync(100);
    engine.configure(base(second.client));
    await vi.advanceTimersByTimeAsync(250);

    expect(first.getItineraryPace).not.toHaveBeenCalled();
    expect(second.getItineraryPace).toHaveBeenCalledTimes(1);
    expect(engine.getSnapshot()?.durationSeconds).toBe(450);
  });

  it("does not ask again when a render hands it the same configuration", async () => {
    // A binding configures on every render, so an unchanged question must cost nothing: no
    // request, and no debounce restarted under a request already on its way.
    vi.useFakeTimers();
    const { client, getItineraryPace } = paceClient();
    const engine = new ItineraryPaceEngine(base(client));
    watch(engine);

    await vi.advanceTimersByTimeAsync(200);
    engine.configure(base(client));
    await vi.advanceTimersByTimeAsync(50);

    expect(getItineraryPace).toHaveBeenCalledTimes(1);

    engine.configure(base(client));
    await vi.advanceTimersByTimeAsync(1_000);

    expect(getItineraryPace).toHaveBeenCalledTimes(1);
  });
});

describe("what it keeps", () => {
  it("answers a rate it has already been given at once, without asking", async () => {
    vi.useFakeTimers();
    const { client, getItineraryPace } = paceClient();
    const engine = new ItineraryPaceEngine(base(client));
    watch(engine);

    await vi.advanceTimersByTimeAsync(250);
    engine.configure({ ...base(client), speedKmh: 6 });
    await vi.advanceTimersByTimeAsync(250);
    engine.configure(base(client));

    expect(engine.getSnapshot()?.durationSeconds).toBe(450);
    expect(getItineraryPace).toHaveBeenCalledTimes(2);
  });

  it("keeps at most PACE_ANSWER_CAPACITY answers, the least recently read leaving first", async () => {
    vi.useFakeTimers();
    const { client, getItineraryPace } = paceClient();
    const engine = new ItineraryPaceEngine(base(client));
    watch(engine);
    const at = async (speedKmh: number): Promise<void> => {
      engine.configure({ ...base(client), speedKmh });
      await vi.advanceTimersByTimeAsync(250);
    };

    // A full cache: one answer per rate, the first rate read first.
    for (let rate = 1; rate <= PACE_ANSWER_CAPACITY; rate += 1) {
      await at(rate);
    }
    expect(getItineraryPace).toHaveBeenCalledTimes(PACE_ANSWER_CAPACITY);

    // The first rate is read again, so the second is now the least recently read.
    await at(1);
    expect(getItineraryPace).toHaveBeenCalledTimes(PACE_ANSWER_CAPACITY);
    await at(PACE_ANSWER_CAPACITY + 1);

    // The first rate is still kept, and the second left to make room.
    await at(1);
    expect(getItineraryPace).toHaveBeenCalledTimes(PACE_ANSWER_CAPACITY + 1);
    await at(2);
    expect(getItineraryPace).toHaveBeenCalledTimes(PACE_ANSWER_CAPACITY + 2);
  });

  test("two configurations differing only in surface share no cached answer", async () => {
    // A member re-times the DRAFT unless it names the publication, so one itinerary at one rate
    // has two answers. Keying the cache on the itinerary and the rate alone serves the draft's
    // answer to a question about the publication.
    vi.useFakeTimers();
    const { client, getItineraryPace } = paceClient();
    const engine = new ItineraryPaceEngine(base(client));
    watch(engine);

    await vi.advanceTimersByTimeAsync(250);
    expect(engine.getSnapshot()?.durationSeconds).toBe(450);

    engine.configure({ ...base(client), surface: "published" });
    await vi.advanceTimersByTimeAsync(250);

    expect(getItineraryPace).toHaveBeenCalledTimes(2);
    expect(getItineraryPace).toHaveBeenLastCalledWith(
      { itinerary_id: "itin-1", query: { speed: 4.5, surface: "published" } },
      { signal: expect.any(AbortSignal) },
    );
    expect(engine.getSnapshot()?.durationSeconds).toBe(4_500);

    // And back: the draft's answer is still its own, and still kept.
    engine.configure(base(client));

    expect(engine.getSnapshot()?.durationSeconds).toBe(450);
    expect(getItineraryPace).toHaveBeenCalledTimes(2);
  });

  it("asks again for a rate it had answered once the configuration names another revision", async () => {
    // A member re-times the draft, and a draft changes under the id it keeps. The revision is
    // what tells the two states apart, so the answer kept for the first is no answer to the next.
    vi.useFakeTimers();
    const { client, getItineraryPace } = paceClient();
    const engine = new ItineraryPaceEngine({ ...base(client), revision: 1 });
    watch(engine);

    await vi.advanceTimersByTimeAsync(250);
    expect(getItineraryPace).toHaveBeenCalledTimes(1);

    // The same revision handed over again is the same question.
    engine.configure({ ...base(client), revision: 1 });
    await vi.advanceTimersByTimeAsync(250);
    expect(getItineraryPace).toHaveBeenCalledTimes(1);

    engine.configure({ ...base(client), revision: 2 });

    // The first revision's figures describe a route that stands no longer.
    expect(engine.getSnapshot()).toBeNull();

    await vi.advanceTimersByTimeAsync(250);

    expect(getItineraryPace).toHaveBeenCalledTimes(2);
    expect(engine.getSnapshot()?.durationSeconds).toBe(450);
  });

  it("keeps no answer of a revision the itinerary has left", async () => {
    // The answers of a revision nobody can ask about again would otherwise stand for the
    // client's life, one set per edit.
    vi.useFakeTimers();
    const { client, getItineraryPace } = paceClient();
    const engine = new ItineraryPaceEngine({ ...base(client), revision: "a" });
    watch(engine);

    await vi.advanceTimersByTimeAsync(250);
    engine.configure({ ...base(client), revision: "b" });
    await vi.advanceTimersByTimeAsync(250);
    engine.configure({ ...base(client), revision: "a" });
    await vi.advanceTimersByTimeAsync(250);

    expect(getItineraryPace).toHaveBeenCalledTimes(3);
  });

  it("keeps another itinerary's answers when one itinerary changes revision", async () => {
    vi.useFakeTimers();
    const { client, getItineraryPace } = paceClient();
    const engine = new ItineraryPaceEngine({ ...base(client), revision: 1 });
    watch(engine);

    await vi.advanceTimersByTimeAsync(250);
    engine.configure({ ...base(client), itineraryId: "itin-2", revision: 7 });
    await vi.advanceTimersByTimeAsync(250);
    engine.configure({ ...base(client), revision: 1 });
    await vi.advanceTimersByTimeAsync(250);

    expect(getItineraryPace).toHaveBeenCalledTimes(2);
    expect(engine.getSnapshot()?.durationSeconds).toBe(450);
  });

  it("aborts a re-time in flight for a revision the itinerary has left", async () => {
    vi.useFakeTimers();
    const { client, getItineraryPace } = paceClient(() => deferred<unknown>().promise);
    const engine = new ItineraryPaceEngine({ ...base(client), revision: 1 });
    watch(engine);

    await vi.advanceTimersByTimeAsync(250);
    engine.configure({ ...base(client), revision: 2 });

    expect(signalOf(getItineraryPace).aborted).toBe(true);
  });

  it("reads a NaN revision handed again as the one revision it is", async () => {
    // `Date.parse` answers NaN for an instant it cannot read, and NaN is unequal to itself under
    // `===`. Read that way every render names another revision: the answers kept for the
    // itinerary go, and a rate step shows null where it keeps the previous answer.
    vi.useFakeTimers();
    const { client, getItineraryPace } = paceClient();
    const engine = new ItineraryPaceEngine({ ...base(client), revision: Number.NaN });
    watch(engine);

    await vi.advanceTimersByTimeAsync(250);
    expect(engine.getSnapshot()?.durationSeconds).toBe(450);

    engine.configure({ ...base(client), revision: Number.NaN, speedKmh: 6 });

    // A rate step: the previous answer stays on screen while the next one is asked for.
    expect(engine.getSnapshot()?.durationSeconds).toBe(450);

    await vi.advanceTimersByTimeAsync(250);
    expect(engine.getSnapshot()?.durationSeconds).toBe(600);

    engine.configure({ ...base(client), revision: Number.NaN });

    // A rate stepped back to is answered from what the engine kept.
    expect(engine.getSnapshot()?.durationSeconds).toBe(450);
    expect(getItineraryPace).toHaveBeenCalledTimes(2);
  });

  it("reads the number 1 and the string 1 as two revisions", async () => {
    vi.useFakeTimers();
    const { client, getItineraryPace } = paceClient();
    const engine = new ItineraryPaceEngine({ ...base(client), revision: 1 });
    watch(engine);

    await vi.advanceTimersByTimeAsync(250);
    engine.configure({ ...base(client), revision: "1" });

    expect(engine.getSnapshot()).toBeNull();

    await vi.advanceTimersByTimeAsync(250);

    expect(getItineraryPace).toHaveBeenCalledTimes(2);
  });

  it("never serves a replaced client's answers, and asks again through the new one", async () => {
    // The client carries the credential, and with no surface named the credential decides which
    // copy is re-timed: a member's client answers for the draft and a guest's for the
    // publication. An answer cached under one client is no answer for the next.
    vi.useFakeTimers();
    const first = paceClient();
    const second = paceClient(async (params) => ({
      data: { duration: params.query.speed * 10, segments: [] },
    }));
    const engine = new ItineraryPaceEngine(base(first.client));
    const { seen } = watch(engine);

    await vi.advanceTimersByTimeAsync(250);
    engine.configure({ ...base(first.client), speedKmh: 6 });
    await vi.advanceTimersByTimeAsync(250);
    expect(seen).toEqual([450, 600]);

    engine.configure({ ...base(second.client), speedKmh: 6 });

    // At once: the answer on screen is the replaced client's.
    expect(engine.getSnapshot()).toBeNull();

    await vi.advanceTimersByTimeAsync(250);
    expect(engine.getSnapshot()?.durationSeconds).toBe(60);

    // And a rate the first client answered is asked again, through the second.
    engine.configure(base(second.client));
    await vi.advanceTimersByTimeAsync(250);

    expect(first.getItineraryPace).toHaveBeenCalledTimes(2);
    expect(second.getItineraryPace).toHaveBeenCalledTimes(2);
    expect(engine.getSnapshot()?.durationSeconds).toBe(45);
  });

  it("aborts a replaced client's re-time in flight", async () => {
    vi.useFakeTimers();
    const first = paceClient(() => deferred<unknown>().promise);
    const second = paceClient();
    const engine = new ItineraryPaceEngine(base(first.client));
    watch(engine);

    await vi.advanceTimersByTimeAsync(250);
    engine.configure(base(second.client));

    expect(signalOf(first.getItineraryPace).aborted).toBe(true);
  });

  it("asks again for a rate stepped back to after its re-time was abandoned", async () => {
    // A re-time the reader moved on from is aborted, so it leaves nothing to join or to keep.
    vi.useFakeTimers();
    const held = deferred<unknown>();
    const { client, getItineraryPace } = paceClient(() =>
      getItineraryPace.mock.calls.length === 1
        ? held.promise
        : Promise.resolve({ data: { duration: 1_234, segments: [] } }),
    );
    const engine = new ItineraryPaceEngine(base(client));
    watch(engine);

    await vi.advanceTimersByTimeAsync(250);
    engine.configure({ ...base(client), speedKmh: 6 });
    engine.configure(base(client));

    expect(signalOf(getItineraryPace).aborted).toBe(true);

    await vi.advanceTimersByTimeAsync(250);

    expect(getItineraryPace).toHaveBeenCalledTimes(2);
    expect(signalOf(getItineraryPace, 1).aborted).toBe(false);
    expect(engine.getSnapshot()?.durationSeconds).toBe(1_234);
  });
});

describe("what it abandons", () => {
  it("aborts a re-time the reader has moved on from", async () => {
    vi.useFakeTimers();
    const { client, getItineraryPace } = paceClient(() => deferred<unknown>().promise);
    const engine = new ItineraryPaceEngine(base(client));
    watch(engine);

    await vi.advanceTimersByTimeAsync(250);
    expect(signalOf(getItineraryPace).aborted).toBe(false);

    engine.configure({ ...base(client), speedKmh: 6 });

    expect(signalOf(getItineraryPace).aborted).toBe(true);
  });

  it("keeps a re-time in flight while its question stands", async () => {
    vi.useFakeTimers();
    const { client, getItineraryPace } = paceClient(() => deferred<unknown>().promise);
    const engine = new ItineraryPaceEngine(base(client));
    watch(engine);

    await vi.advanceTimersByTimeAsync(250);
    engine.configure(base(client));
    await vi.advanceTimersByTimeAsync(1_000);

    expect(getItineraryPace).toHaveBeenCalledTimes(1);
    expect(signalOf(getItineraryPace).aborted).toBe(false);
  });

  it("aborts a re-time in flight when the last listener leaves", async () => {
    vi.useFakeTimers();
    const { client, getItineraryPace } = paceClient(() => deferred<unknown>().promise);
    const engine = new ItineraryPaceEngine(base(client));
    const { release } = watch(engine);

    await vi.advanceTimersByTimeAsync(250);
    release();

    expect(signalOf(getItineraryPace).aborted).toBe(true);
  });

  it("aborts a re-time in flight on dispose", async () => {
    vi.useFakeTimers();
    const { client, getItineraryPace } = paceClient(() => deferred<unknown>().promise);
    const engine = new ItineraryPaceEngine(base(client));
    watch(engine);

    await vi.advanceTimersByTimeAsync(250);
    engine.dispose();

    expect(signalOf(getItineraryPace).aborted).toBe(true);
  });

  it("keeps nothing a re-time answers after it was aborted", async () => {
    // A transport that answers anyway, as a response already read can, leaves no answer behind:
    // the question it answered was abandoned, and a reader stepping back asks it afresh.
    vi.useFakeTimers();
    const held = deferred<unknown>();
    const { client, getItineraryPace } = paceClient((params) =>
      getItineraryPace.mock.calls.length === 1
        ? held.promise
        : Promise.resolve({ data: { duration: params.query.speed * 100, segments: [] } }),
    );
    const engine = new ItineraryPaceEngine(base(client));
    const { seen } = watch(engine);

    await vi.advanceTimersByTimeAsync(250);
    engine.configure({ ...base(client), speedKmh: 6 });
    held.resolve({ data: { duration: 1_234, segments: [] } });
    await vi.advanceTimersByTimeAsync(250);
    engine.configure(base(client));
    await vi.advanceTimersByTimeAsync(250);

    expect(getItineraryPace).toHaveBeenCalledTimes(3);
    expect(seen).toEqual([600, 450]);
  });
});

describe("what it shows", () => {
  it("keeps the previous answer on screen while the next one is asked for", async () => {
    vi.useFakeTimers();
    const { client } = paceClient();
    const engine = new ItineraryPaceEngine(base(client));
    const { seen } = watch(engine);

    await vi.advanceTimersByTimeAsync(250);
    engine.configure({ ...base(client), speedKmh: 6 });
    await vi.advanceTimersByTimeAsync(100);

    expect(engine.getSnapshot()?.durationSeconds).toBe(450);

    await vi.advanceTimersByTimeAsync(150);

    // Straight from one answer to the next, with no null between them.
    expect(seen).toEqual([450, 600]);
  });

  it("answers null at once when the rate is cleared", async () => {
    vi.useFakeTimers();
    const { client } = paceClient();
    const engine = new ItineraryPaceEngine(base(client));
    watch(engine);

    await vi.advanceTimersByTimeAsync(250);
    engine.configure({ ...base(client), speedKmh: null });

    expect(engine.getSnapshot()).toBeNull();
  });

  it("answers null when the re-time is refused, leaving the author's figures standing", async () => {
    vi.useFakeTimers();
    const { client } = paceClient(async () => {
      throw new Error("503");
    });
    const engine = new ItineraryPaceEngine(base(client));
    const { seen } = watch(engine);

    await vi.advanceTimersByTimeAsync(250);

    expect(engine.getSnapshot()).toBeNull();
    expect(seen).toEqual([]);
  });

  it("never shows an answer to a question the reader has moved on from", async () => {
    vi.useFakeTimers();
    const held = deferred<unknown>();
    const { client, getItineraryPace } = paceClient((params) =>
      params.query.speed === 4.5
        ? held.promise
        : Promise.resolve({ data: { duration: 600, segments: [] } }),
    );
    const engine = new ItineraryPaceEngine(base(client));
    const { seen } = watch(engine);

    await vi.advanceTimersByTimeAsync(250);
    engine.configure({ ...base(client), speedKmh: 6 });
    await vi.advanceTimersByTimeAsync(250);
    held.resolve({ data: { duration: 450, segments: [] } });
    await vi.advanceTimersByTimeAsync(0);

    expect(seen).toEqual([600]);
    expect(getItineraryPace).toHaveBeenCalledTimes(2);
  });

  it("shows null while another itinerary is asked for, never the previous itinerary's answer", async () => {
    // A rate step keeps the previous figures on screen because they describe the same route. A
    // different itinerary's figures describe nothing on this one.
    vi.useFakeTimers();
    const { client } = paceClient(async (params) => ({
      data: { duration: params.itinerary_id === "itin-2" ? 999 : 450, segments: [] },
    }));
    const engine = new ItineraryPaceEngine(base(client));
    const { seen } = watch(engine);

    await vi.advanceTimersByTimeAsync(250);
    engine.configure({ ...base(client), itineraryId: "itin-2" });

    expect(engine.getSnapshot()).toBeNull();

    await vi.advanceTimersByTimeAsync(250);

    expect(seen).toEqual([450, null, 999]);
  });

  it("shows null while the other surface is asked for, never the previous surface's answer", async () => {
    // The draft's figures are the author's unpublished ones, and a publication's reader must not
    // see them for the length of a request.
    vi.useFakeTimers();
    const { client } = paceClient();
    const engine = new ItineraryPaceEngine(base(client));
    const { seen } = watch(engine);

    await vi.advanceTimersByTimeAsync(250);
    engine.configure({ ...base(client), surface: "published" });

    expect(engine.getSnapshot()).toBeNull();

    await vi.advanceTimersByTimeAsync(250);

    expect(seen).toEqual([450, null, 4_500]);
  });
});

describe("the lifecycle", () => {
  it("asks for nothing until somebody subscribes", async () => {
    vi.useFakeTimers();
    const { client, getItineraryPace } = paceClient();
    const engine = new ItineraryPaceEngine(base(client));

    await vi.advanceTimersByTimeAsync(1_000);

    expect(getItineraryPace).not.toHaveBeenCalled();
    expect(engine.getSnapshot()).toBeNull();
  });

  it("parks on the last unsubscribe and asks again on the next subscribe", async () => {
    vi.useFakeTimers();
    const { client, getItineraryPace } = paceClient();
    const engine = new ItineraryPaceEngine(base(client));
    const { release } = watch(engine);

    await vi.advanceTimersByTimeAsync(100);
    release();
    await vi.advanceTimersByTimeAsync(1_000);

    expect(getItineraryPace).not.toHaveBeenCalled();

    watch(engine);
    await vi.advanceTimersByTimeAsync(250);

    expect(getItineraryPace).toHaveBeenCalledTimes(1);
    expect(engine.getSnapshot()?.durationSeconds).toBe(450);
  });

  it("answers the question it is handed while parked, and asks nothing", async () => {
    // Parking stops the asking, not the answering: an owner that configures before it subscribes
    // reads the snapshot first, and another question's figures describe nothing it asked about.
    vi.useFakeTimers();
    const first = paceClient();
    const second = paceClient();
    const engine = new ItineraryPaceEngine(base(first.client));
    const { release } = watch(engine);

    await vi.advanceTimersByTimeAsync(250);
    release();
    expect(engine.getSnapshot()?.durationSeconds).toBe(450);

    engine.configure({ ...base(first.client), itineraryId: "itin-2" });
    expect(engine.getSnapshot()).toBeNull();

    // A question it has answered is answered again from what it keeps.
    engine.configure(base(first.client));
    expect(engine.getSnapshot()?.durationSeconds).toBe(450);

    engine.configure({ ...base(first.client), speedKmh: null });
    expect(engine.getSnapshot()).toBeNull();

    engine.configure(base(first.client));
    engine.configure(base(second.client));
    expect(engine.getSnapshot()).toBeNull();

    await vi.advanceTimersByTimeAsync(1_000);

    expect(first.getItineraryPace).toHaveBeenCalledTimes(1);
    expect(second.getItineraryPace).not.toHaveBeenCalled();
  });

  it("keeps the previous answer across a rate step while parked, and asks on the next subscribe", async () => {
    // The same route at another rate is what the reader is still looking at, so the figures stay
    // until the first subscriber's request answers the new rate, with no null between the two.
    vi.useFakeTimers();
    const { client, getItineraryPace } = paceClient();
    const engine = new ItineraryPaceEngine(base(client));
    const { release } = watch(engine);

    await vi.advanceTimersByTimeAsync(250);
    release();
    engine.configure({ ...base(client), speedKmh: 6 });

    expect(engine.getSnapshot()?.durationSeconds).toBe(450);
    expect(getItineraryPace).toHaveBeenCalledTimes(1);

    const { seen } = watch(engine);
    await vi.advanceTimersByTimeAsync(250);

    expect(getItineraryPace).toHaveBeenCalledTimes(2);
    expect(seen).toEqual([600]);
  });

  it("asks once under a mount, unmount and mount inside one debounce, as StrictMode plays it", async () => {
    vi.useFakeTimers();
    const { client, getItineraryPace } = paceClient();
    const engine = new ItineraryPaceEngine(base(client));

    watch(engine).release();
    watch(engine);
    await vi.advanceTimersByTimeAsync(1_000);

    expect(getItineraryPace).toHaveBeenCalledTimes(1);
  });

  it("keeps asking while one of two listeners is still watching", async () => {
    vi.useFakeTimers();
    const { client, getItineraryPace } = paceClient();
    const engine = new ItineraryPaceEngine(base(client));
    const first = watch(engine);
    const second = watch(engine);

    first.release();
    await vi.advanceTimersByTimeAsync(250);

    expect(getItineraryPace).toHaveBeenCalledTimes(1);
    expect(second.seen).toEqual([450]);
  });

  it("is inert after dispose: no request, no announcement, and a second dispose is a no-op", async () => {
    vi.useFakeTimers();
    const held = deferred<unknown>();
    const { client, getItineraryPace } = paceClient(() => held.promise);
    const engine = new ItineraryPaceEngine(base(client));
    const { seen } = watch(engine);

    await vi.advanceTimersByTimeAsync(250);
    engine.dispose();
    engine.dispose();
    held.resolve({ data: { duration: 450, segments: [] } });
    engine.configure({ ...base(client), speedKmh: 6 });
    watch(engine);
    await vi.advanceTimersByTimeAsync(1_000);

    expect(getItineraryPace).toHaveBeenCalledTimes(1);
    expect(seen).toEqual([]);
    expect(engine.getSnapshot()).toBeNull();
  });

  it("keeps the answer it showed after dispose, whatever it is handed next", async () => {
    // A reader that holds the snapshot holds it past the engine's end: dispose stops the engine
    // and changes nothing it showed, and no later configuration or subscriber moves it.
    vi.useFakeTimers();
    const { client, getItineraryPace } = paceClient();
    const other = paceClient();
    const engine = new ItineraryPaceEngine(base(client));
    const { seen } = watch(engine);

    await vi.advanceTimersByTimeAsync(250);
    const shown = engine.getSnapshot();
    expect(shown?.durationSeconds).toBe(450);

    engine.dispose();

    expect(engine.getSnapshot()).toBe(shown);

    engine.configure({ ...base(client), itineraryId: "itin-2" });
    engine.configure({ ...base(client), speedKmh: null });
    engine.configure(base(other.client));
    watch(engine);
    await vi.advanceTimersByTimeAsync(1_000);

    expect(engine.getSnapshot()).toBe(shown);
    expect(seen).toEqual([450]);
    expect(getItineraryPace).toHaveBeenCalledTimes(1);
    expect(other.getItineraryPace).not.toHaveBeenCalled();
  });
});

describe("a listener that throws", () => {
  it("stops neither the command that told it nor the listeners after it", async () => {
    vi.useFakeTimers();
    const { client } = paceClient();
    const engine = new ItineraryPaceEngine(base(client));
    const fault = new Error("a subscriber blew up");
    engine.subscribe(() => {
      throw fault;
    });
    const { seen } = watch(engine);
    const surfaced = surfacedFaults();

    await vi.advanceTimersByTimeAsync(250);
    surfaced.length = 0;

    // The rate is cleared, which settles the snapshot before `configure` returns.
    expect(() => {
      engine.configure({ ...base(client), speedKmh: null });
    }).not.toThrow();
    expect(engine.getSnapshot()).toBeNull();
    expect(seen).toEqual([450, null]);

    // The fault is the subscriber's own: it reaches the program as an uncaught error, once per
    // change, and never as the outcome of `configure`.
    expect(surfaced).toHaveLength(1);
    expect(surfaced[0]).toThrow(fault);
  });

  it("is told an answer that lands with every other listener, and its fault surfaces apart", async () => {
    vi.useFakeTimers();
    const { client } = paceClient();
    const engine = new ItineraryPaceEngine(base(client));
    const fault = new Error("a subscriber blew up");
    engine.subscribe(() => {
      throw fault;
    });
    const { seen } = watch(engine);
    const surfaced = surfacedFaults();

    await vi.advanceTimersByTimeAsync(250);

    expect(engine.getSnapshot()?.durationSeconds).toBe(450);
    expect(seen).toEqual([450]);
    expect(surfaced).toHaveLength(1);
    expect(surfaced[0]).toThrow(fault);
  });
});

describe("the debounce it is built with", () => {
  it.each([Number.NaN, -1, Number.POSITIVE_INFINITY, 2 ** 31])(
    "refuses %s, naming the option and the value",
    (debounceMs) => {
      const { client } = paceClient();

      expect(() => new ItineraryPaceEngine({ ...base(client), debounceMs })).toThrow(
        MountayaElementsError,
      );
      expect(() => new ItineraryPaceEngine({ ...base(client), debounceMs })).toThrow(
        `debounceMs is ${String(debounceMs)}`,
      );
    },
  );

  it.each([0, 0.5, 2 ** 31 - 1])("accepts %s", (debounceMs) => {
    const { client } = paceClient();

    expect(() => new ItineraryPaceEngine({ ...base(client), debounceMs })).not.toThrow();
  });
});
