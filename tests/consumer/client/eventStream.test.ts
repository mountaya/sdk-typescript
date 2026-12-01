/**
 * `@mountaya/client/events`, driven the way a consumer drives it: over a socket that splits
 * frames where the network does, and across a reconnect.
 *
 * The parser's and the reader's own suites cut text and bytes wherever a property chooses. A
 * record is complete on an empty line and a TCP read lands wherever it lands, so what this adds
 * is a real socket, whose reads arrive in pieces no test chose.
 *
 * The reconnect is the assertion worth the most. A resumed stream asks for everything after the
 * last position the stream named, and the two ways to get that wrong are a replay that repeats
 * the cursor frame and one that skips the frame after it. Both look perfect on a connection that
 * never drops; over a real network the first duplicates an edit and the second loses one, and
 * neither reports anything. So the property is stated as an exact sequence rather than as a count
 * or a membership check, and the cursor is kept as a consumer keeps it, from each frame's id and
 * each position a record names with no frame.
 *
 * A refused open is a failure of its own: it raises the class a request answered the same way
 * raises, read off the refusal's body, which is what a consumer's error handling branches on.
 *
 * The cap is here for a different failure again: a producer that opens a stream and never
 * terminates a frame grows a buffer for as long as the connection lives, and the bound is what
 * turns that into a fault a consumer can classify rather than a tab that dies.
 */

import { expect, test } from "vite-plus/test";

import { MountayaBillingError, MountayaError, MountayaTransport } from "@mountaya/client";
import {
  MAX_SSE_BUFFER_CHARS,
  openSseStream,
  readEventStream,
  SseBufferOverflowError,
  SseFrameParser,
} from "@mountaya/client/events";

import { eventStream, failure, frameText } from "./scripts.js";
import { type RecordedRequest, type ScriptedResponse, startScriptedServer } from "./server.js";

/** One event, as this suite's `decode` produces it. The vocabulary is the caller's. */
interface Seen {
  readonly data: string;
  readonly id: string;
}

/** Collected is what one open saw, and the resume position a consumer keeps from it. */
interface Collected {
  /** The last position the stream named: a frame's id, or one reported with no frame. */
  readonly cursor: string | undefined;
  readonly seen: readonly Seen[];
}

const transportFor = (baseUrl: string) =>
  new MountayaTransport({
    baseUrls: { rest: baseUrl },
    credential: { publishableKey: "pk_test_stream", sessionToken: "sess_live" },
  });

/**
 * collect drives one open to its close and resolves with what it saw, keeping a resume cursor
 * the way a consumer does: from each frame's id and from each position reported with no frame.
 *
 * The close is awaited rather than polled because `openSseStream` returns synchronously and
 * reads on a microtask, so a test that asserted straight after the call would assert on a
 * stream that has not connected yet.
 */
const collect = (
  transport: MountayaTransport,
  path: string,
  lastEventId?: string,
): Promise<Collected> =>
  new Promise((resolve, reject) => {
    const seen: Seen[] = [];
    let cursor = lastEventId;
    const seam = transport.streamSeam;

    openSseStream<Seen>({
      applyAuth: seam.applyAuth,
      decode: (frame) => ({ data: frame.data, id: frame.id }),
      doFetch: seam.doFetch,
      lastEventId,
      onClose: () => {
        resolve({ cursor, seen });
      },
      onError: reject,
      onFrame: (event, id) => {
        seen.push(event);
        cursor = id ?? cursor;

        return false;
      },
      onLastEventId: (position) => {
        cursor = position;
      },
      operationId: "getItineraryEvents",
      url: seam.url(path),
    });
  });

test("openSseStream resumes after the last id it saw and receives exactly the frames it missed", async () => {
  const script = (request: RecordedRequest): ScriptedResponse => {
    const resumeFrom = request.headers["last-event-id"];

    // The platform replays the durable history PAST the cursor, then resumes the live feed.
    // Past, not from: the cursor frame has already been applied by the caller asking for it.
    return resumeFrom === undefined
      ? eventStream([
          frameText({ data: '{"kind":"presence"}', id: "1" }),
          frameText({ data: '{"kind":"lock"}', id: "2" }),
          frameText({ data: '{"kind":"change"}', id: "3" }),
        ])
      : eventStream([
          frameText({ data: '{"kind":"change"}', id: "4" }),
          frameText({ data: '{"kind":"presence"}', id: "5" }),
        ]);
  };

  const server = await startScriptedServer(script);

  try {
    const transport = transportFor(server.baseUrl);
    const first = await collect(transport, "/v1/itineraries/it_1/events");
    const resumed = await collect(transport, "/v1/itineraries/it_1/events", first.cursor);

    // An exact sequence, not a set and not a length. A replay that repeated the cursor would
    // read `["3","4","5"]` here and would apply one change twice on a real reconnect; one that
    // started after it would read `["5"]` and would lose an edit nobody can see is missing.
    expect([...first.seen, ...resumed.seen].map((event) => event.id)).toEqual([
      "1",
      "2",
      "3",
      "4",
      "5",
    ]);
    expect(server.requests.map((request) => request.headers["last-event-id"])).toEqual([
      undefined,
      "3",
    ]);
    // The credential ladder came from the transport rather than from the opener, which is why
    // the seam exists: a host rebuilding it gets one that agrees until one of them learns
    // something.
    expect(server.requests[1]?.headers["x-session-token"]).toBe("sess_live");
    expect(server.requests[1]?.headers.accept).toBe("text/event-stream");
  } finally {
    await server.close();
  }
});

test("openSseStream frames a record the network split between two reads", async () => {
  const whole = frameText({ data: '{"kind":"change","revision":7}', id: "9" });
  const cut = Math.floor(whole.length / 2);

  const server = await startScriptedServer(() =>
    // The split lands inside a field line, which is the case a reader that framed on chunk
    // boundaries gets wrong: it sees neither half as a record and drops both.
    eventStream([whole.slice(0, cut), whole.slice(cut)]),
  );

  try {
    const { seen } = await collect(transportFor(server.baseUrl), "/v1/itineraries/it_1/events");

    expect(seen).toEqual([{ data: '{"kind":"change","revision":7}', id: "9" }]);
  } finally {
    await server.close();
  }
});

test("openSseStream drops a heartbeat comment and hands on a record whose data is [DONE] like any other", async () => {
  const server = await startScriptedServer(() =>
    eventStream([
      ": keep-alive\n\n",
      frameText({ data: '{"kind":"presence"}', id: "1" }),
      "data: [DONE]\n\n",
      frameText({ data: '{"kind":"change"}', id: "2" }),
    ]),
  );

  try {
    const { seen } = await collect(transportFor(server.baseUrl), "/v1/itineraries/it_1/events");

    // A comment carries no data, so it dispatches nothing. A record that carries data is a frame
    // whatever the data says: the API writes no `[DONE]` record, and what one from another
    // producer means is the caller's vocabulary to decide, in its own `decode`.
    expect(seen).toEqual([
      { data: '{"kind":"presence"}', id: "1" },
      { data: "[DONE]", id: "" },
      { data: '{"kind":"change"}', id: "2" },
    ]);
  } finally {
    await server.close();
  }
});

test("openSseStream resumes from a position a record named with no data, which no frame carried", async () => {
  // The platform never writes such a record, and the standard says it moves the position all
  // the same: a consumer resuming from its last frame's id would ask for a replay of history it
  // has already read past.
  const script = (request: RecordedRequest): ScriptedResponse =>
    request.headers["last-event-id"] === undefined
      ? eventStream([frameText({ data: '{"kind":"change"}', id: "1" }), "id: 2\n\n"])
      : eventStream([frameText({ data: '{"kind":"change"}', id: "3" })]);

  const server = await startScriptedServer(script);

  try {
    const transport = transportFor(server.baseUrl);
    const first = await collect(transport, "/v1/itineraries/it_1/events");
    const resumed = await collect(transport, "/v1/itineraries/it_1/events", first.cursor);

    expect([...first.seen, ...resumed.seen].map((event) => event.id)).toEqual(["1", "3"]);
    expect(server.requests.map((request) => request.headers["last-event-id"])).toEqual([
      undefined,
      "2",
    ]);
  } finally {
    await server.close();
  }
});

test("openSseStream raises the class a request with the same refusal raises, naming the operation", async () => {
  // The refusal's body decides the class, as it does for every request: a 402 is a fact about
  // the organization's agreement, and its entry's code is the one the error reports.
  const server = await startScriptedServer(() =>
    failure(402, [
      {
        code: "PAYMENT_REQUIRED",
        message: "Map Studio is not part of the organization's agreement.",
      },
    ]),
  );

  try {
    const refused = await collect(transportFor(server.baseUrl), "/v1/itineraries/it_1/events").then(
      () => undefined,
      (error: unknown) => error,
    );

    expect(refused).toBeInstanceOf(MountayaBillingError);
    expect((refused as MountayaBillingError).code).toBe("PAYMENT_REQUIRED");
    expect((refused as MountayaBillingError).message).toMatch(
      /^getItineraryEvents: 402 PAYMENT_REQUIRED /,
    );
  } finally {
    await server.close();
  }
});

test("SseFrameParser joins a record's several data lines with newlines and reports its id and event", () => {
  const parser = new SseFrameParser();

  expect(parser.push("id: 7\nevent: change\ndata: first\ndata: second\n\n")).toEqual([
    { data: "first\nsecond", event: "change", id: "7" },
  ]);
  // The CRLF terminator is the same record, because a proxy rewriting line endings is not a
  // different protocol.
  expect(parser.push("id: 8\r\ndata: third\r\n\r\n")).toEqual([
    { data: "third", event: "", id: "8" },
  ]);
});

test("SseFrameParser refuses every push after an unterminated record passes its cap", () => {
  const parser = new SseFrameParser(32);

  expect(() => parser.push("data: ".concat("x".repeat(64)))).toThrow(SseBufferOverflowError);
  // Still failed, and that is the point rather than a detail: the buffer has dropped the start
  // of the record still arriving, so framing what follows would invent a record out of its
  // tail and hand it to a caller as real.
  expect(() => parser.push("\n\n")).toThrow(SseBufferOverflowError);

  // And it is a Mountaya error, so the one catch clause this package documents covers a stream
  // torn down by a broken producer instead of letting it read as the caller's own crash.
  const thrown = new SseBufferOverflowError(MAX_SSE_BUFFER_CHARS);
  expect(thrown).toBeInstanceOf(MountayaError);
  expect(thrown.limit).toBe(MAX_SSE_BUFFER_CHARS);
  expect(thrown.name).toBe("SseBufferOverflowError");
});

test("readEventStream releases the body's reader lock when a handler stops it early", async () => {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(frameText({ data: "a", id: "1" })));
      controller.enqueue(new TextEncoder().encode(frameText({ data: "b", id: "2" })));
      controller.close();
    },
  });

  const outcome = await readEventStream(body, (frame) => frame.id === "1");

  // Stopping early is the terminal-frame path every consumer of this reader takes, and it is
  // the one that leaves a body mid-read. A lock held there pins the response for as long as
  // the caller holds anything that references it.
  expect(outcome).toBe("stopped");
  expect(body.locked).toBe(false);
});
