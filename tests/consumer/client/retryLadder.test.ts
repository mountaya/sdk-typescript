/**
 * The retry loop, driven against a real socket.
 *
 * `shouldRetry` and `backoffDelay` are pure functions, and the conformance suite already runs
 * both against the contract's golden fixtures, so what a decision IS is settled, in a form
 * every other language SDK is held to as well. What no fixture can express is the loop that
 * calls them: how many requests actually leave, which failures are repeated and which are
 * handed straight back, and whether the wait between two attempts is a wait a caller can
 * interrupt.
 *
 * Some of these need bytes on a wire rather than a `fetch` double. A double cannot reset a
 * socket, cannot hold a body open long enough for an abort or a timeout to race it, and cannot
 * truncate a response after `fetch` has already resolved, so each of those paths is reachable
 * here and in production and nowhere in between.
 *
 * The silent failure being guarded is a ladder that looks right and climbs the wrong number
 * of rungs. A write repeated after a dropped socket is a duplicate the platform cannot tell
 * from a second edit; a 429 handed back unretried is a quota error a user sees as a broken
 * button; and a backoff that ignores `Retry-After` is a client generating the next 429 itself.
 * None of the three throws anything a test written against a stub would notice.
 */

import { afterEach, expect, test, vi } from "vite-plus/test";

import {
  Mountaya,
  MountayaConnectionError,
  MountayaRateLimitError,
  MountayaServerError,
  type RequestArgs,
} from "@mountaya/client";

import { ok, rateLimited, unavailable } from "./scripts.js";
import { always, inOrder, type ScriptedServer, startScriptedServer } from "./server.js";

/**
 * A credential naming an acting user, because most of these ladders are writes.
 *
 * The acting-user guard runs before the loop and would refuse them locally, which is a
 * different suite's subject entirely (see `memberSessionGuard.test.ts`). Naming one here keeps
 * these tests about the rung count.
 */
const credential = { publishableKey: "pk_test_ladder", userId: "usr_ladder" } as const;

const clientFor = (
  server: ScriptedServer,
  retry?: { maxRetries?: number; baseDelayMs?: number },
  doFetch?: typeof fetch,
) =>
  new Mountaya({
    baseUrls: { data: server.baseUrl, rest: server.baseUrl, tiles: server.baseUrl },
    credential: credential,
    fetch: doFetch,
    // A zero floor and a zero ceiling make the jittered branch deterministic at zero, which is
    // what lets a `Retry-After` test below measure a wait it alone can have caused.
    retry: { baseDelayMs: 0, maxDelayMs: 0, ...retry },
  });

/**
 * Holds the clock a case's waits run on, for that case.
 *
 * Every wait of the client (an attempt's timeout, a backoff, a failure body's deadline) and
 * every wait of the scripted origin is a `setTimeout` read where it is called, so one clock
 * holds both and a case moves it by hand. The sockets stay real. A wait is then read off the
 * clock as the number it is, where a measure of elapsed time is a property of the machine.
 */
const holdTheClock = (): void => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
};

afterEach(() => {
  vi.useRealTimers();
});

/**
 * Turns the event loop until `holds` answers true.
 *
 * A socket answers in its own time, which the held clock does not measure, so a case waits for
 * the exchange it is about to read and never for a duration. A turn is a task of its own: once
 * `holds` reads true, every continuation the exchange queued has run. An exchange that never
 * comes ends as the case's own timeout.
 */
const reached = async (holds: () => boolean): Promise<void> => {
  while (!holds()) {
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
  }
};

/**
 * A `fetch` over the runtime's own, with the count of responses it has handed the client.
 *
 * The origin's record says a request arrived. This says its answer did, which is the moment a
 * transport decides what it waits for next.
 */
const countingFetch = (): { readonly counted: typeof fetch; readonly held: () => number } => {
  let responses = 0;

  return {
    counted: async (input, init) => {
      const response = await fetch(input, init);

      responses += 1;

      return response;
    },
    held: () => responses,
  };
};

/** A write, declared as one. `idempotent` is a property of the OPERATION, never of the verb. */
const write = (body: unknown): RequestArgs => ({
  body,
  idempotent: false,
  method: "POST",
  operationId: "postItinerary",
  path: "/v1/itineraries",
  surface: "rest",
});

test("MountayaTransport repeats an idempotent read through a retryable status and returns the answer that finally arrives", async () => {
  const server = await startScriptedServer(
    inOrder([unavailable(), unavailable(), ok({ itineraries: ["it_1"] })]),
  );

  try {
    const result = await clientFor(server).studio.itineraries.getItineraries();

    // The third answer, not the first: a loop that returned early would resolve to the 503's
    // empty body and a caller would read `undefined` off a request that "succeeded".
    expect(result.data).toEqual({ itineraries: ["it_1"] });
    expect(server.requests.map((request) => request.url)).toEqual([
      "/v1/itineraries",
      "/v1/itineraries",
      "/v1/itineraries",
    ]);
  } finally {
    await server.close();
  }
});

test("MountayaTransport repeats a non-idempotent write on a 429, because the platform has stated it did nothing", async () => {
  const server = await startScriptedServer(inOrder([rateLimited(), ok({ id: "it_1" })]));

  try {
    const result = await clientFor(server).transport.request<{ data: { id: string } }>(
      write({ name: "Traversée" }),
    );

    // A member the itinerary's type marks required and nullable, which the server's answer leaves
    // out, reads null as the answer is decoded, so the answer is matched by what it states.
    expect(result.data).toMatchObject({ id: "it_1" });
    // Both attempts carried the body. A retry that replayed an empty request would create
    // nothing and report the creation that the first attempt was refused.
    expect(server.requests.map((request) => request.body)).toEqual([
      '{"name":"Traversée"}',
      '{"name":"Traversée"}',
    ]);
  } finally {
    await server.close();
  }
});

test("MountayaTransport hands a 503 on a non-idempotent write straight back, because a dropped write is unknowable", async () => {
  const server = await startScriptedServer(always(unavailable()));

  try {
    await expect(clientFor(server).transport.request(write({ name: "Traversée" }))).rejects.toThrow(
      MountayaServerError,
    );

    // One attempt. The distinction from the 429 above is the whole rule: a 429 is the platform
    // saying it did not act, and a 503 says nothing at all about whether the write landed.
    expect(server.requests).toHaveLength(1);
  } finally {
    await server.close();
  }
});

test("MountayaTransport waits the Retry-After the platform named, over a backoff configured to zero", async () => {
  holdTheClock();
  // The second of jitter a named wait is drawn longer by, pinned to its floor so the wait is the
  // header's alone.
  vi.spyOn(Math, "random").mockReturnValue(0);

  const server = await startScriptedServer(inOrder([rateLimited(1), ok({ id: "it_1" })]));
  const { counted, held } = countingFetch();

  try {
    const request = clientFor(server, undefined, counted).studio.itineraries.getItineraries();

    // The 429 is in the client's hands, so the one timer standing is the wait before the
    // second attempt.
    await reached(() => held() === 1);
    expect(vi.getTimerCount()).toBe(1);

    const waitingSince = Date.now();
    vi.advanceTimersToNextTimer();

    // The jittered branch is pinned to zero by the client's own retry options and the draw above,
    // so every millisecond of this is the header. Reading `Retry-After` is the only thing that knows
    // when the window actually resets; a client that backs off for less generates the next 429.
    expect(Date.now() - waitingSince).toBe(1_000);

    await request;
    expect(server.requests).toHaveLength(2);
  } finally {
    await server.close();
  }
});

test("MountayaTransport stops at maxRetries attempts after the first, rather than at the first failure it cannot classify", async () => {
  const server = await startScriptedServer(always(unavailable()));

  try {
    await expect(
      clientFor(server, { maxRetries: 1 }).studio.itineraries.getItineraries(),
    ).rejects.toThrow(MountayaServerError);

    // One retry after the first attempt. `maxRetries` counts the repeats, which is the reading
    // a caller sizing their own ceiling has to be able to rely on.
    expect(server.requests).toHaveLength(2);
  } finally {
    await server.close();
  }
});

test("MountayaTransport repeats an idempotent read whose socket dies before a response and reports the failure as a connection error", async () => {
  const server = await startScriptedServer(always({ reset: "before" }));

  try {
    await expect(clientFor(server).studio.itineraries.getItineraries()).rejects.toThrow(
      MountayaConnectionError,
    );

    // Three arrivals for one call: the socket died after the request was read, so the server
    // counts every attempt the client made even though it answered none of them.
    expect(server.requests).toHaveLength(3);
  } finally {
    await server.close();
  }
});

test("MountayaTransport never repeats a write whose socket dies before a response", async () => {
  const server = await startScriptedServer(always({ reset: "before" }));

  try {
    await expect(clientFor(server).transport.request(write({ name: "Traversée" }))).rejects.toThrow(
      MountayaConnectionError,
    );

    // A dropped socket does not say whether the write landed, so repeating it is how one edit
    // becomes two itineraries. This is the assertion that a count taken from the server can
    // make and a count taken from a `fetch` spy cannot.
    expect(server.requests).toHaveLength(1);
  } finally {
    await server.close();
  }
});

test("MountayaTransport fails the read of a body that stops arriving as a connection error, rather than parsing the prefix it received", async () => {
  const server = await startScriptedServer(
    always({
      headers: { "Content-Type": "application/json" },
      reset: "mid-body",
      text: '{"data":',
    }),
  );

  try {
    const request = clientFor(server).studio.itineraries.getItineraries();

    // The runtime reports the drop as a `TypeError`, outside the family a caller catches, so it
    // arrives as the connection failure it is, with the runtime's error as its cause.
    await expect(request).rejects.toThrow(MountayaConnectionError);
    // The prefix is a valid start to the document and to nothing else, and the failure lands
    // after `fetch` has already resolved, once a response has arrived, which is why one attempt
    // is the whole story. A transport that swallowed this would hand a caller an object built
    // from half a response.
    expect(server.requests).toHaveLength(1);
  } finally {
    await server.close();
  }
});

test("MountayaTransport lets a body slower than timeoutMs finish, since the timeout bounds the wait for a response", async () => {
  holdTheClock();

  // Headers at once, then the rest of the body well after the timeout: an export on a slow link.
  const server = await startScriptedServer(
    always({
      chunkDelayMs: 300,
      chunks: ['{"data":', '{"itineraries":["it_1"]}}'],
      headers: { "Content-Type": "application/json" },
      status: 200,
    }),
  );
  const { counted, held } = countingFetch();

  try {
    const client = new Mountaya({
      baseUrls: { rest: server.baseUrl },
      credential: credential,
      fetch: counted,
      retry: { maxRetries: 0 },
      timeoutMs: 100,
    });

    const request = client.studio.itineraries.getItineraries();

    // The headers are in, and the attempt's timeout went with them: the one timer standing is
    // the origin's, which holds the rest of the body back.
    await reached(() => held() === 1);
    expect(vi.getTimerCount()).toBe(1);

    // The clock passes the timeout several times over before the origin ends the body.
    await vi.advanceTimersByTimeAsync(600);

    const result = await request;

    expect(result.data).toEqual({ itineraries: ["it_1"] });
    expect(server.requests).toHaveLength(1);
  } finally {
    await server.close();
  }
});

test("MountayaTransport hands back at once a 429 that asks for more than a minute, carrying the wait", async () => {
  holdTheClock();

  // Waiting out an hour is a call that looks hung. The caller gets the 429 now, with the
  // platform's wait on it, and schedules its own retry from it.
  const server = await startScriptedServer(always(rateLimited(3_600)));

  try {
    // The clock stands still, so a transport that waited out any part of the hour never
    // settles this call.
    const thrown: unknown = await clientFor(server)
      .studio.itineraries.getItineraries()
      .then(
        () => undefined,
        (error: unknown) => error,
      );
    const refusal = thrown instanceof MountayaRateLimitError ? thrown : undefined;

    expect(thrown).toBeInstanceOf(MountayaRateLimitError);
    expect(refusal?.retryAfter).toBe(3_600);
    expect(server.requests).toHaveLength(1);
    // And it left no wait behind: nothing stands on the clock for a second attempt.
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    await server.close();
  }
});

test("MountayaTransport rethrows a caller's own abort untouched while a body is still on its way", async () => {
  holdTheClock();

  const server = await startScriptedServer(always({ delayMs: 2_000, ...ok({ id: "it_1" }) }));
  const controller = new AbortController();

  try {
    // No retry, so the one thing that can hand the abort back is the attempt it ended: a
    // backoff reads the signal too, and would return the caller's reason for a transport that
    // had rewrapped it.
    const request = clientFor(server, { maxRetries: 0 }).studio.itineraries.getItineraries(
      {},
      { signal: controller.signal },
    );

    // The origin has the request and holds its answer behind a clock that stands still.
    await reached(() => server.requests.length === 1);
    controller.abort();

    // The caller's abort is theirs: rewrapping it as a connection failure would tell an
    // application that the network broke on the one occasion it knows it did not.
    await expect(request).rejects.toMatchObject({ name: "AbortError" });
    expect(server.requests).toHaveLength(1);
  } finally {
    await server.close();
  }
});

test("MountayaTransport ends the read of a failure's body on the caller's abort, with the caller's reason", async () => {
  holdTheClock();

  // The status and the first bytes at once, the rest of the body well after the abort. A
  // failure's body only improves the message of an error its status already classifies, and a
  // caller who left waits for neither: read without their signal, the abort would reach the
  // caller as the server's 500.
  const server = await startScriptedServer(
    always({
      chunkDelayMs: 1_500,
      chunks: ['{"errors":', "[]}"],
      headers: { "Content-Type": "application/json" },
      status: 500,
    }),
  );
  const controller = new AbortController();
  const reason = new Error("the reader left the page");
  const { counted, held } = countingFetch();

  try {
    const request = clientFor(server, undefined, counted).studio.itineraries.getItineraries(
      {},
      { signal: controller.signal },
    );

    // The status is in, and the rest of the body is behind the origin's clock, which stands
    // still: nothing but the abort can end the read.
    await reached(() => held() === 1);
    controller.abort(reason);

    await expect(request).rejects.toBe(reason);
    expect(server.requests).toHaveLength(1);
  } finally {
    await server.close();
  }
});

test("MountayaTransport lets a caller's abort interrupt the wait between two attempts", async () => {
  // Thirty seconds, named by the platform rather than drawn from the jitter, so the wait under
  // test is a fixed one. A jittered delay could be short enough for the second attempt to beat
  // the abort, which would make this pass for the wrong reason roughly as often as not.
  holdTheClock();

  const server = await startScriptedServer(always(rateLimited(30)));
  const controller = new AbortController();
  const { counted, held } = countingFetch();

  try {
    const request = clientFor(server, undefined, counted).studio.itineraries.getItineraries(
      {},
      { signal: controller.signal },
    );

    // The 429 is in the client's hands: the one timer standing is the half-minute before the
    // second attempt, on a clock that stands still.
    await reached(() => held() === 1);
    expect(vi.getTimerCount()).toBe(1);
    controller.abort();

    await expect(request).rejects.toMatchObject({ name: "AbortError" });
    // One attempt, and the call settled with the whole of its backoff left. `sleep` takes the
    // signal for exactly this, and gives its timer up with it.
    expect(server.requests).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    await server.close();
  }
});
