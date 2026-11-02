/**
 * A scriptable HTTP origin on a loopback port, for the transport behaviours a `fetch` double
 * is structurally blind to.
 *
 * Every other suite in this repository hands the client a `fetch` of its own, and that is
 * exactly right for asserting what a request LOOKS like: the URL it built, the headers it
 * attached, the body it encoded. It is blind to what a connection DOES. A double returns a
 * `Response` that was never on a wire, so a socket reset mid-body, a slow body racing an
 * abort, a backoff that has to stay interruptible, and a `text/event-stream` whose frames
 * arrive split across reads have no shape to test against: each one resolves instantly and
 * intact, which is the one thing a real network never guarantees.
 *
 * It costs nothing to reach for. `ClientOptions` already takes `baseUrls` per surface and
 * `fetch` is left alone, so pointing a real client at `127.0.0.1` is one option and no
 * dependency: what comes back is whatever the script says, including nothing at all.
 *
 * The recorded requests are the other half of why it is worth a real socket. A count is an
 * assertion a stub can also make, but a count taken from the SERVER counts what was actually
 * sent rather than what the client believed it sent, which is the difference between proving
 * a retry happened and proving a retry was scheduled.
 */

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";

/** RecordedRequest is one request as it arrived, read off the socket rather than off a spy. */
export interface RecordedRequest {
  readonly body: string;
  /** Header names lowercased, as Node reports them. A repeated header is joined with `, `. */
  readonly headers: Readonly<Record<string, string>>;
  readonly method: string;
  /** The request target (path and query), exactly as it was written on the wire. */
  readonly url: string;
}

/**
 * ScriptedResponse is what the origin does about one request, which is not always "answer
 * it".
 *
 * The members that are not a status and a body are the whole reason this file exists: each
 * one names a way a connection can behave that no `Response` object can represent.
 */
export interface ScriptedResponse {
  /** Milliseconds between chunks. Defaults to a tick, which is enough to split a read. */
  readonly chunkDelayMs?: number;
  /**
   * Writes the body in pieces under `Transfer-Encoding: chunked`, with a pause between them.
   *
   * This is how a frame gets split across network reads, which is the case `SseFrameParser`
   * buffers for and the one a single-string body can never produce.
   */
  readonly chunks?: readonly string[];
  /** Held before anything at all is written, so a caller's abort has something to race. */
  readonly delayMs?: number;
  readonly headers?: Readonly<Record<string, string>>;
  /**
   * Destroys the socket instead of finishing, in one of the two places it matters.
   *
   * `"before"` answers nothing, which is the failure the retry loop's `catch` is written for.
   * `"mid-body"` sends a status line and a `Content-Length` promising more than it delivers,
   * then drops the connection: a failure that arrives AFTER `fetch` has already resolved,
   * which is outside that `catch` entirely.
   */
  readonly reset?: "before" | "mid-body";
  readonly status?: number;
  /** The body. Under `reset: "mid-body"` it is the prefix that arrives before the drop. */
  readonly text?: string;
}

/**
 * ResponseScript decides each response from the request and its ordinal.
 *
 * The ordinal is what makes a retry ladder expressible: "fail, fail, then succeed" is a
 * property of the sequence rather than of any one request, and a handler that could only see
 * the request would have to keep that count itself in every suite that wanted one.
 */
type ResponseScript = (
  request: RecordedRequest,
  index: number,
) => ScriptedResponse | Promise<ScriptedResponse>;

/**
 * SCRIPT_OVERRUN_STATUS is what a request past the end of an `inOrder` script is answered
 * with.
 *
 * It is deliberately a status no rule retries and no error class claims, so an overrun
 * surfaces as itself (one failure naming the ordinal that was unscripted) rather than as
 * another round of the ladder under test. A script that silently repeated its last entry
 * would let a client retrying forever look like a client retrying correctly.
 */
const SCRIPT_OVERRUN_STATUS = 599;

/** inOrder answers each request with the next entry, and an overrun with a refusal naming it. */
export const inOrder =
  (responses: readonly ScriptedResponse[]): ResponseScript =>
  (_request, index) =>
    responses[index] ?? {
      status: SCRIPT_OVERRUN_STATUS,
      text: JSON.stringify({
        errors: [{ message: `the script holds no entry for request ${String(index)}` }],
      }),
    };

/** always answers every request the same way. */
export const always =
  (response: ScriptedResponse): ResponseScript =>
  () =>
    response;

export interface ScriptedServer {
  /** The origin, with no trailing slash: pass it as one or more `baseUrls` entries. */
  readonly baseUrl: string;
  close: () => Promise<void>;
  /** Every request this origin has received, in arrival order. Live, not a snapshot. */
  readonly requests: readonly RecordedRequest[];
}

/** A wait an origin owns: it ends after `ms`, or never where the origin closed first. */
type Delay = (ms: number) => Promise<void>;

/**
 * SCRIPT_FAILURE_STATUS is what a request is answered with when its script throws, or when
 * the request itself cannot be read.
 *
 * Answered, where a handler that let the fault go would answer nothing: the case that wrote
 * the script would then wait out the client's whole timeout, and the fault would surface as a
 * rejection no test owns. The body names the fault, so the case fails on the request that
 * misbehaved, with the reason.
 */
const SCRIPT_FAILURE_STATUS = 500;

/** flatten collapses Node's `string | string[]` header values to the one shape a test reads. */
const flatten = (message: IncomingMessage): Record<string, string> => {
  const headers: Record<string, string> = {};

  for (const [name, value] of Object.entries(message.headers)) {
    if (value !== undefined) {
      headers[name] = Array.isArray(value) ? value.join(", ") : value;
    }
  }

  return headers;
};

const readBody = async (message: IncomingMessage): Promise<string> => {
  const chunks: Buffer[] = [];

  for await (const chunk of message) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  }

  return Buffer.concat(chunks).toString("utf8");
};

/**
 * The bytes a `mid-body` reset promises and does not send.
 *
 * Any positive number works; what matters is that the header and the delivery disagree, which
 * is what makes the client's body read fail rather than succeed on a truncated document.
 */
const WITHHELD_BYTES = 64;

const answer = async (
  scripted: ScriptedResponse,
  response: ServerResponse,
  delay: Delay,
): Promise<void> => {
  const status = scripted.status ?? 200;
  const headers = { ...scripted.headers };

  if (scripted.reset === "mid-body") {
    const prefix = scripted.text ?? "{";

    response.writeHead(status, {
      ...headers,
      "Content-Length": String(Buffer.byteLength(prefix) + WITHHELD_BYTES),
    });
    response.write(prefix);
    // A tick before the drop, so the prefix leaves as its own segment and the client has a
    // response in hand when the connection dies. Destroying in the same turn races the flush
    // and can present as a connect failure instead, which is the other test's case.
    await delay(5);
    response.socket?.destroy();

    return;
  }

  if (scripted.chunks !== undefined) {
    response.writeHead(status, headers);

    for (const chunk of scripted.chunks) {
      response.write(chunk);
      await delay(scripted.chunkDelayMs ?? 5);
    }

    response.end();

    return;
  }

  response.writeHead(status, headers);
  response.end(scripted.text ?? "");
};

/**
 * startScriptedServer binds a loopback origin driven by `script`.
 *
 * `127.0.0.1` rather than `localhost`, and it is not a preference: `localhost` resolves to
 * both loopback families on a modern machine, and a client that reaches for the one the
 * server did not bind sees a connect failure that looks exactly like the one two of these
 * suites are deliberately provoking.
 */
export const startScriptedServer = async (script: ResponseScript): Promise<ScriptedServer> => {
  const requests: RecordedRequest[] = [];

  // Every wait this origin started and has not finished. `close` clears them, so a response
  // scripted seconds out leaves no timer behind the case that asked for it.
  const pending = new Set<ReturnType<typeof setTimeout>>();
  let closed = false;
  const delay: Delay = (ms) =>
    new Promise((resolve) => {
      // A wait asked for on a closed origin never ends and starts no timer: `close` has run,
      // so nothing is left to clear one. A script that answers after the close reaches here.
      if (closed) {
        return;
      }

      const timer = setTimeout(() => {
        pending.delete(timer);
        resolve();
      }, ms);

      pending.add(timer);
    });

  const handle = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const recorded: RecordedRequest = {
      body: await readBody(request),
      headers: flatten(request),
      method: request.method ?? "GET",
      url: request.url ?? "/",
    };
    requests.push(recorded);

    const scripted = await script(recorded, requests.length - 1);

    if (scripted.reset === "before") {
      request.socket.destroy();

      return;
    }

    if (scripted.delayMs !== undefined) {
      await delay(scripted.delayMs);
    }

    await answer(scripted, response, delay);
  };

  const server = createServer((request, response) => {
    handle(request, response).catch((fault: unknown) => {
      // Past the status line there is no answer left to give, so the connection ends there.
      if (response.headersSent) {
        response.socket?.destroy();

        return;
      }

      response.writeHead(SCRIPT_FAILURE_STATUS, { "Content-Type": "application/json" });
      response.end(
        JSON.stringify({
          errors: [
            {
              message: `the script failed on request ${String(requests.length - 1)}: ${
                fault instanceof Error ? fault.message : String(fault)
              }`,
            },
          ],
        }),
      );
    });
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });

  const address = server.address();

  if (address === null || typeof address === "string") {
    throw new Error("The scripted origin bound no port.");
  }

  return {
    baseUrl: `http://127.0.0.1:${String(address.port)}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        // Keep-alive is what undici does by default, so an open pool would hold `close`
        // waiting out a socket timeout at the end of every suite that used one.
        server.closeAllConnections();

        closed = true;

        for (const timer of pending) {
          clearTimeout(timer);
        }
        pending.clear();

        server.close((error) => {
          if (error === undefined) {
            resolve();
          } else {
            reject(error);
          }
        });
      }),
    requests,
  };
};
