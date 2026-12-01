/**
 * The scripted origin itself, held to what `server.ts` says of it.
 *
 * Every transport suite beside this one reads the client through that origin, so a fault in the
 * origin reads as a fault in the client: where a script that throws answers nothing, the case
 * that wrote it waits out a timeout and blames a retry. These cases drive the origin with a
 * plain `fetch`, with no client between, so each of its behaviours fails under its own name.
 */

import { afterEach, expect, test, vi } from "vite-plus/test";

import { always, inOrder, type ScriptedServer, startScriptedServer } from "./server.js";

const servers: ScriptedServer[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()));
});

const started = async (
  script: Parameters<typeof startScriptedServer>[0],
): Promise<ScriptedServer> => {
  const server = await startScriptedServer(script);

  servers.push(server);

  return server;
};

/** A request that gives up after a second, so an origin that answers nothing fails its case. */
const ask = (server: ScriptedServer, path = "/"): Promise<Response> =>
  fetch(`${server.baseUrl}${path}`, { signal: AbortSignal.timeout(1_000) });

/**
 * HELD_BACK_MS is the span a response is scripted to wait in the cases that close the origin
 * under it.
 *
 * A span no timer of the runner or of `fetch` is set to, so a timer started with it is a wait of
 * the origin and of nothing else in the process.
 */
const HELD_BACK_MS = 60_001;

/** A timer as `setTimeout` answers it, which is what `clearTimeout` takes. */
type OriginTimer = ReturnType<typeof setTimeout>;

/** OriginWaits reads the waits an origin starts with {@link HELD_BACK_MS}, through two spies. */
interface OriginWaits {
  /** Ends the waits still running, so a case that fails leaves no timer behind it. */
  readonly end: () => void;
  /** The waits started and not cleared since. */
  readonly live: () => readonly OriginTimer[];
  /** Every wait started, cleared or not. */
  readonly started: () => readonly OriginTimer[];
}

/**
 * watchOriginWaits spies on the two timer globals and reads the origin's waits off them.
 *
 * The count is taken from the calls the origin makes and never from the process: the runner
 * holds timers of its own around every case, and a count of the process's live timers reads
 * those as the origin's.
 */
const watchOriginWaits = (): OriginWaits => {
  const set = vi.spyOn(globalThis, "setTimeout");
  const cleared = vi.spyOn(globalThis, "clearTimeout");

  const started = (): OriginTimer[] =>
    set.mock.results.flatMap((result, index) =>
      result.type === "return" && set.mock.calls[index]?.[1] === HELD_BACK_MS ? [result.value] : [],
    );
  const live = (): OriginTimer[] =>
    started().filter((timer) => !cleared.mock.calls.some(([ended]) => ended === timer));

  return {
    end: () => {
      for (const timer of live()) {
        clearTimeout(timer);
      }
    },
    live,
    started,
  };
};

test("a script that throws answers the request, with the fault and the ordinal in the body", async () => {
  const server = await started((_request, index) => {
    if (index === 1) {
      throw new Error("the case scripted one request and met a second");
    }

    return { text: "{}" };
  });

  expect((await ask(server)).status).toBe(200);

  const failed = await ask(server);

  expect(failed.status).toBe(500);
  expect(await failed.json()).toEqual({
    errors: [
      { message: "the script failed on request 1: the case scripted one request and met a second" },
    ],
  });
  // The request is on the record all the same: it arrived, whatever became of its answer.
  expect(server.requests).toHaveLength(2);
});

test("a script that rejects, or throws what is no error, answers the same way", async () => {
  const rejecting = await started(() => Promise.reject(new Error("rejected later")));
  const throwing = await started(() => {
    throw "a bare string";
  });

  await expect((await ask(rejecting)).json()).resolves.toEqual({
    errors: [{ message: "the script failed on request 0: rejected later" }],
  });
  await expect((await ask(throwing)).json()).resolves.toEqual({
    errors: [{ message: "the script failed on request 0: a bare string" }],
  });
});

test("inOrder answers a request past its last entry with a refusal naming the ordinal", async () => {
  const server = await started(inOrder([{ status: 201, text: "first" }]));

  const first = await ask(server);
  const overrun = await ask(server);

  expect([first.status, await first.text()]).toEqual([201, "first"]);
  expect(overrun.status).toBe(599);
  expect(await overrun.json()).toEqual({
    errors: [{ message: "the script holds no entry for request 1" }],
  });
});

test("the record holds each request as it arrived: its method, target, headers and body", async () => {
  const server = await started(always({ text: "{}" }));

  await fetch(`${server.baseUrl}/v1/itineraries?fields=id`, {
    body: '{"name":"Tour"}',
    headers: { "Content-Type": "application/json", "X-Probe": "one" },
    method: "POST",
  });

  expect(server.requests).toEqual([
    {
      body: '{"name":"Tour"}',
      headers: expect.objectContaining({ "content-type": "application/json", "x-probe": "one" }),
      method: "POST",
      url: "/v1/itineraries?fields=id",
    },
  ]);
});

test('reset: "before" answers nothing, and the request is on the record', async () => {
  const server = await started(always({ reset: "before" }));

  await expect(ask(server)).rejects.toThrow(TypeError);
  expect(server.requests).toHaveLength(1);
});

test('reset: "mid-body" promises more than its prefix and drops the connection after it', async () => {
  const server = await started(always({ reset: "mid-body", status: 200, text: '{"data":' }));
  const response = await ask(server);

  expect(response.status).toBe(200);
  expect(Number(response.headers.get("Content-Length"))).toBeGreaterThan(
    Buffer.byteLength('{"data":'),
  );
  await expect(response.text()).rejects.toThrow();
});

test("chunks arrive as the writes they were scripted as, in order", async () => {
  const chunks = ["event: one\n", "data: 1\n\n", "event: two\ndata: 2\n\n"];
  const server = await started(always({ chunkDelayMs: 20, chunks }));
  const response = await ask(server);
  const reader = response.body?.getReader();
  const reads: string[] = [];

  if (reader === undefined) {
    throw new Error("The response holds no body to read.");
  }

  for (;;) {
    const { done, value } = await reader.read();

    if (done) {
      break;
    }

    reads.push(Buffer.from(value).toString("utf8"));
  }

  expect(reads.join("")).toBe(chunks.join(""));
  // More than one read: a frame split across reads is what the option exists to produce.
  expect(reads.length).toBeGreaterThan(1);
});

test("close resolves with a response still held back, and clears the wait that holds it", async () => {
  const waits = watchOriginWaits();
  const server = await startScriptedServer(always({ delayMs: HELD_BACK_MS, text: "{}" }));
  const held = fetch(`${server.baseUrl}/`).then(
    () => "answered",
    () => "dropped",
  );

  try {
    // The span the script asked for is a timer of the origin's until the origin closes.
    await vi.waitFor(() => {
      expect(waits.live()).toHaveLength(1);
    });

    await server.close();

    await expect(held).resolves.toBe("dropped");
    expect(waits.started()).toHaveLength(1);
    expect(waits.live()).toHaveLength(0);
  } finally {
    waits.end();
  }
});

test("a script that answers after close starts no wait on the closed origin", async () => {
  const waits = watchOriginWaits();
  let release: () => void = () => {};
  const scriptHeld = new Promise<void>((resolve) => {
    release = resolve;
  });
  const server = await startScriptedServer(async () => {
    await scriptHeld;

    return { delayMs: HELD_BACK_MS, text: "{}" };
  });
  const held = fetch(`${server.baseUrl}/`).then(
    () => "answered",
    () => "dropped",
  );

  await vi.waitFor(() => {
    expect(server.requests).toHaveLength(1);
  });
  await server.close();
  await expect(held).resolves.toBe("dropped");

  // The script answers on a closed origin. A turn of the loop later the handler has read the
  // answer, which is where it reaches the span the script asked for.
  release();
  await new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
  await new Promise<void>((resolve) => {
    setImmediate(resolve);
  });

  try {
    expect(waits.live()).toHaveLength(0);
  } finally {
    waits.end();
  }
});
