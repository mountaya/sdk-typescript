import { createHash } from "node:crypto";
import { Readable } from "node:stream";

import { describe, expect, it, vi } from "vite-plus/test";

import packageJson from "../../../package.json" with { type: "json" };
import { exportItinerary, itinerary } from "../../data/operations.gen.js";
import type * as DataSchema from "../../data/schema.gen.js";
import {
  isMountayaApiError,
  MountayaApiError,
  MountayaAuthenticationError,
  MountayaBadRequestError,
  MountayaBillingError,
  MountayaConfigurationError,
  MountayaConnectionError,
  MountayaDataError,
  MountayaError,
  MountayaForbiddenError,
  MountayaMethodNotAllowedError,
  MountayaNotFoundError,
  MountayaRateLimitError,
  MountayaServerError,
} from "./errors.js";
import { runOperation } from "./graphql.js";
import { MountayaTransport } from "./transport.js";

/** Compiles only where `T` is `true`, so a probe that stopped holding fails the type check. */
const confirmed = <T extends true>(_probe: T): void => {};

/**
 * The document every test in this file sends.
 *
 * It carries a non-ASCII character on purpose. The APQ digest is over the document's UTF-8
 * bytes and the server recomputes it, so an ASCII-only fixture would agree with a latin1 or
 * UTF-16 implementation and prove nothing about the one property that has to hold.
 */
const DOCUMENT = "query Directions { … }";

/** What the fake `directions` operation answers with. */
interface Directions {
  readonly routes: number;
}

/**
 * The credential every test here calls with: a publishable key and the session token the Data
 * API requires beside it on every request.
 */
const dataCredential = { publishableKey: "pk_1", sessionToken: "sess_1" } as const;

/** A transport whose fetch answers once, with whatever the test needs. */
const transportAnswering = (body: unknown, init: ResponseInit = {}): MountayaTransport =>
  new MountayaTransport({
    credential: dataCredential,
    fetch: async () =>
      new Response(typeof body === "string" ? body : JSON.stringify(body), {
        headers: { "content-type": "application/json" },
        ...init,
      }),
    retry: { maxRetries: 0 },
  });

const run = (transport: MountayaTransport) =>
  runOperation<Directions>(transport, "directions", DOCUMENT, {});

/**
 * Runs `test` with `AbortSignal.any` removed, as React Native before 0.87 and Safari before 17.4
 * lack it, and puts it back afterwards whatever the test did.
 */
const withoutAbortSignalAny = async (test: () => Promise<void>): Promise<void> => {
  const any = Object.getOwnPropertyDescriptor(AbortSignal, "any");
  Reflect.deleteProperty(AbortSignal, "any");

  try {
    expect(typeof Reflect.get(AbortSignal, "any")).toBe("undefined");
    await test();
  } finally {
    if (any !== undefined) {
      Object.defineProperty(AbortSignal, "any", any);
    }
  }
};

/**
 * Settles as `call` does, or with `"pending"` once `ms` have passed and it has not: a call that
 * never settles fails an assertion here rather than the test's timeout.
 */
const within = async <T>(call: Promise<T>, ms: number): Promise<T | "pending"> => {
  let timer: ReturnType<typeof setTimeout> | undefined;

  try {
    return await Promise.race([
      call,
      new Promise<"pending">((resolve) => {
        timer = setTimeout(() => {
          resolve("pending");
        }, ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
};

describe("runOperation", () => {
  it("unwraps the operation's own field from the data object", async () => {
    // The response is keyed by the Query field name, so a caller receiving
    // { directions: { … } } would have to unwrap it on every call.
    await expect(run(transportAnswering({ data: { directions: { routes: 3 } } }))).resolves.toEqual(
      {
        routes: 3,
      },
    );
  });

  it("throws on a 200 that carries GraphQL errors", async () => {
    // The failure a generic client reports as success. GraphQL puts errors in the body,
    // so branching on response.ok alone returns undefined and calls it a result.
    await expect(
      run(
        transportAnswering({
          data: null,
          errors: [{ extensions: { code: "VALIDATION_FAILED" }, message: "waypoints too few" }],
        }),
      ),
    ).rejects.toThrow(/waypoints too few/);
  });

  it("classifies a GraphQL envelope carried under a non-2xx status through the ladder", async () => {
    // The Data API answers a failure as a GraphQL body under that failure's own HTTP status, so
    // an entitlement failure is a 402 with an errors array. Reading only the status loses the
    // message; reading only the body misses that it was a 402. The class is the one the REST
    // surface raises for the same status: the Data API reports a bare PAYMENT_REQUIRED for every
    // 402, which is the billing class.
    const error = await run(
      transportAnswering(
        {
          errors: [
            { extensions: { code: "PAYMENT_REQUIRED" }, message: "data capability required" },
          ],
        },
        { status: 402 },
      ),
    ).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(MountayaBillingError);
    expect(error).not.toBeInstanceOf(MountayaDataError);
    expect((error as MountayaBillingError).status).toBe(402);
    expect((error as MountayaBillingError).code).toBe("PAYMENT_REQUIRED");
    expect((error as MountayaBillingError).message).toMatch(/data capability required/);
  });

  it.each([
    [400, "BAD_REQUEST", MountayaBadRequestError],
    [401, "UNAUTHORIZED", MountayaAuthenticationError],
    [402, "PAYMENT_REQUIRED", MountayaBillingError],
    [403, "FORBIDDEN", MountayaForbiddenError],
    [404, "NOT_FOUND", MountayaNotFoundError],
    [405, "METHOD_NOT_ALLOWED", MountayaMethodNotAllowedError],
    [429, "TOO_MANY_REQUESTS", MountayaRateLimitError],
    [500, "INTERNAL_ERROR", MountayaServerError],
    [501, "NOT_IMPLEMENTED", MountayaServerError],
    [503, "SERVICE_UNAVAILABLE", MountayaServerError],
    [422, "GRAPHQL_VALIDATION_FAILED", MountayaApiError],
  ] as const)("raises the ladder's class for an enveloped %i", async (status, code, Klass) => {
    // One ladder for every surface: a caller that handles a 401 as an authentication failure,
    // a 429 as a spent quota and a 5xx as the API's fault handles the Data API the same
    // way, and the entries the envelope carried ride on the error either way. A status with
    // no class of its own is the base class, as it is on REST.
    const error = await run(
      transportAnswering(
        { errors: [{ extensions: { code }, message: `refused ${status}` }] },
        { status },
      ),
    ).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(Klass);
    expect(error).not.toBeInstanceOf(MountayaDataError);
    expect((error as MountayaApiError).name).toBe(Klass.name);
    expect((error as MountayaApiError).status).toBe(status);
    expect((error as MountayaApiError).code).toBe(code);
  });

  it("names a spent monthly allowance on an enveloped 429, as REST does", async () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 10, 30), toFake: ["Date"] });
    try {
      const error = await run(
        transportAnswering(
          { errors: [{ extensions: { code: "TOO_MANY_REQUESTS" }, message: "Allowance used." }] },
          {
            headers: {
              "content-type": "application/json",
              "Retry-After": "86400",
              RateLimit: '"month";r=0;t=86400',
              "RateLimit-Policy": '"month";q=300000;w=2592000',
            },
            status: 429,
          },
        ),
      ).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(MountayaRateLimitError);
      expect((error as MountayaRateLimitError).retryAfter).toBe(86400);
      expect((error as MountayaRateLimitError).message).toMatch(
        /monthly allowance on this API is spent: it renews when the next billing period begins in 86400 seconds \(at 2026-12-01T00:00:00Z\), so this call is not repeated before then\./,
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("reads a 504 coded INTERNAL_ERROR as the server class, and asks again", async () => {
    // The Data API's `ErrorCode` has no GATEWAY_TIMEOUT: a request that outlived its time budget
    // is answered 504 with its code clamped to INTERNAL_ERROR. The status classifies it, as it
    // does every 5xx, and a Data API operation is a query, so the attempt is repeated.
    const timedOut = (): Response =>
      new Response(
        JSON.stringify({
          errors: [{ extensions: { code: "INTERNAL_ERROR" }, message: "Internal error." }],
        }),
        { headers: { "content-type": "application/json" }, status: 504 },
      );
    const sent = vi.fn<typeof fetch>(async () => timedOut());
    const transport = new MountayaTransport({
      credential: dataCredential,
      fetch: sent,
      retry: { baseDelayMs: 0, maxRetries: 1 },
    });

    const error = await run(transport).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(MountayaServerError);
    expect(error).toHaveProperty("status", 504);
    expect(error).toHaveProperty("code", "INTERNAL_ERROR");
    expect(sent).toHaveBeenCalledTimes(2);
  });

  it("classifies an enveloped 402 as the REST surface does", async () => {
    // The Data API reports a self-serve organization with no payment method on file as a 402
    // PAYMENT_REQUIRED, and it lands on the class every 402 does, because it is the same ladder
    // rather than a copy of it.
    const error = await run(
      transportAnswering(
        {
          errors: [
            {
              extensions: { code: "PAYMENT_REQUIRED" },
              message: "The organization's billing details are incomplete.",
            },
          ],
        },
        { status: 402 },
      ),
    ).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(MountayaBillingError);
    expect((error as MountayaBillingError).code).toBe("PAYMENT_REQUIRED");
  });

  it("carries the envelope's extensions.metadata, as a REST failure does", async () => {
    // One classifier for every surface, so the metadata a REST failure carries rides on a Data
    // API one too, whichever status carried it.
    const refused = await run(
      transportAnswering(
        {
          errors: [{ extensions: { code: "CONFLICT" }, message: "locked" }],
          extensions: { metadata: { holder: { id: "u9" } } },
        },
        { status: 409 },
      ),
    ).catch((e: unknown) => e);
    const field = await run(
      transportAnswering({
        data: null,
        errors: [{ extensions: { code: "VALIDATION_FAILED" }, message: "unreachable" }],
        extensions: { metadata: { waypoint: { index: 0 } } },
      }),
    ).catch((e: unknown) => e);

    expect((refused as MountayaApiError).metadata).toEqual({ holder: { id: "u9" } });
    expect(field).toBeInstanceOf(MountayaDataError);
    expect((field as MountayaDataError).metadata).toEqual({ waypoint: { index: 0 } });
  });

  it("leaves a failure's metadata as the envelope carried it, timestamps included, as a REST failure does", async () => {
    // A failure's envelope is decoded by no mask, on this surface as on REST, so the same 409
    // names its lock's `acquired_at` as the same string whichever surface answered it.
    const refused = await run(
      transportAnswering(
        {
          errors: [{ extensions: { code: "CONFLICT" }, message: "locked" }],
          extensions: { metadata: { holder: { acquired_at: "2026-07-28T12:10:00Z", id: "u9" } } },
        },
        { status: 409 },
      ),
    ).catch((e: unknown) => e);

    expect(isMountayaApiError(refused) ? refused.metadata : undefined).toEqual({
      holder: { acquired_at: "2026-07-28T12:10:00Z", id: "u9" },
    });
  });

  it("spells an enveloped failure as a REST one is spelled: status, code, message, next step", async () => {
    const error = await run(
      transportAnswering(
        { errors: [{ extensions: { code: "FORBIDDEN" }, message: "the key lacks DATA" }] },
        { status: 403 },
      ),
    ).catch((e: unknown) => e);

    expect((error as Error).message).toContain("directions: 403 FORBIDDEN the key lacks DATA.");
    expect((error as Error).message).toMatch(/scope/);
  });

  it("names the code of a field's failure carried by a 200", async () => {
    const error = await run(
      transportAnswering({
        data: null,
        errors: [{ extensions: { code: "VALIDATION_FAILED" }, message: "waypoints too few" }],
      }),
    ).catch((e: unknown) => e);

    expect((error as Error).message).toBe("directions: VALIDATION_FAILED waypoints too few");
  });

  it("is catchable as a plain API error", async () => {
    // Both surfaces render one transport-agnostic domain error, so a caller that already
    // handles MountayaApiError should not need a second branch for the Data API.
    const error = await run(
      transportAnswering({ errors: [{ message: "nope" }] }, { status: 403 }),
    ).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(MountayaForbiddenError);
    expect(error).toBeInstanceOf(MountayaApiError);
    expect(error).toBeInstanceOf(Error);
    expect((error as MountayaApiError).status).toBe(403);
  });

  it("keeps a field's failure in a 200 as the Data API's own class", async () => {
    // What is left for MountayaDataError: GraphQL puts a field's failure in the body of a 200,
    // which no status classifies. The input path the SDL describes rides under extensions.
    const error = await run(
      transportAnswering({
        data: null,
        errors: [
          {
            extensions: { code: "VALIDATION_FAILED", path: ["input", "waypoints", 0] },
            message: "unreachable",
            path: ["directions"],
          },
        ],
      }),
    ).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(MountayaDataError);
    expect((error as MountayaDataError).status).toBe(200);
    expect((error as MountayaDataError).errors[0]?.extensions?.path).toEqual([
      "input",
      "waypoints",
      0,
    ]);
  });

  it("falls back to the shared classifier for a bodiless failure", async () => {
    // A 502 from a proxy has no GraphQL envelope at all, and is still a real error.
    const error = await run(transportAnswering("<html>bad gateway", { status: 502 })).catch(
      (e: unknown) => e,
    );

    expect(error).toBeInstanceOf(MountayaServerError);
  });

  it("reports an answer whose body the fetch took before handing it back, a success as a body that broke off and a failure by its status", async () => {
    // A `fetch` wrapped around the runtime's own that reads a response without cloning it leaves
    // a body no reader can be taken on. A success is then the connection failure a body that
    // broke off is, and a failure is still classified by its status: neither is the runtime's
    // own TypeError.
    const taking = (status: number): MountayaTransport =>
      new MountayaTransport({
        credential: dataCredential,
        fetch: async () => {
          const response = new Response(JSON.stringify({ data: { directions: { routes: 3 } } }), {
            headers: { "content-type": "application/json" },
            status,
          });
          await response.text();

          return response;
        },
        retry: { maxRetries: 0 },
      });

    const success = await run(taking(200)).catch((e: unknown) => e);

    expect(success).toBeInstanceOf(MountayaConnectionError);
    expect((success as Error).message).toMatch(
      /^directions: the response arrived and its body broke off before it was complete/,
    );

    const failure = await run(taking(502)).catch((e: unknown) => e);

    expect(failure).toBeInstanceOf(MountayaServerError);
    expect((failure as Error).message).toBe("directions: 502");
  });

  it("reads an answer whose body is no web stream through the response's own text", async () => {
    // What a `fetch` built on Node's own streams answers: a `body` that is a Node `Readable`,
    // which hands out no reader, beside a `text` that reads the bytes itself.
    const text = JSON.stringify({ data: { directions: { routes: 3 } } });
    const transport = new MountayaTransport({
      credential: dataCredential,
      fetch: async () =>
        // A double of another library's response, which the compiler knows as no `Response`.
        ({
          body: Readable.from([new TextEncoder().encode(text)]),
          bodyUsed: false,
          headers: new Headers({ "content-type": "application/json" }),
          ok: true,
          status: 200,
          text: async () => text,
        }) as unknown as Response,
      retry: { maxRetries: 0 },
    });

    await expect(run(transport)).resolves.toEqual({ routes: 3 });
  });

  it("classifies a failure whose status no Response can be rebuilt with, by that status", async () => {
    // A 304 carries no body by definition, and a runtime hands back whatever status something on
    // the network path sent. Rebuilt into a `Response` to be classified, either one throws from
    // the constructor: a TypeError or a RangeError, outside the family a caller catches.
    const notModified = await run(
      new MountayaTransport({
        credential: dataCredential,
        fetch: async () => new Response(null, { status: 304 }),
        retry: { maxRetries: 0 },
      }),
    ).catch((e: unknown) => e);

    expect(notModified).toBeInstanceOf(MountayaApiError);
    expect((notModified as MountayaApiError).status).toBe(304);
    expect((notModified as Error).message).toBe("directions: 304");

    const outOfRange = await run(
      new MountayaTransport({
        credential: dataCredential,
        fetch: async () => {
          const response = new Response("upstream said so", { status: 500 });
          Object.defineProperty(response, "status", { value: 999 });

          return response;
        },
        retry: { maxRetries: 0 },
      }),
    ).catch((e: unknown) => e);

    expect(outOfRange).toBeInstanceOf(MountayaServerError);
    expect((outOfRange as MountayaApiError).status).toBe(999);
  });

  it.each<[string, unknown]>([
    ["an entry that is null", { errors: [null] }],
    ["an entry with no message", { errors: [{ extensions: { code: "BAD_GATEWAY" } }] }],
    ["errors that are a string", { errors: "bad gateway" }],
    ["errors that are an object", { errors: { message: "bad gateway" } }],
  ])(
    "classifies a failure whose envelope holds %s by its status, as a REST failure is",
    async (_what, body) => {
      // Entries are read before they are trusted, one at a time: an object carrying a message is
      // an entry, and anything else is none. Taken as they parsed, the persisted-query check reads
      // `message` off whatever is there and throws a TypeError.
      const error = await run(transportAnswering(body, { status: 502 })).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(MountayaServerError);
      expect((error as MountayaApiError).errors).toEqual([]);
      expect((error as Error).message).toBe("directions: 502");
    },
  );

  it("keeps the entries a failure's envelope holds beside one that is none", async () => {
    const error = await run(
      transportAnswering(
        { errors: [null, { extensions: { code: "FORBIDDEN" }, message: "Access is forbidden." }] },
        { status: 403 },
      ),
    ).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(MountayaForbiddenError);
    expect((error as MountayaApiError).errors).toEqual([
      { extensions: { code: "FORBIDDEN" }, message: "Access is forbidden." },
    ]);
    expect((error as MountayaApiError).code).toBe("FORBIDDEN");
  });

  it.each<[string, unknown, readonly unknown[], string]>([
    [
      "an entry beside one that is null",
      [{ message: "upstream failed" }, null],
      [{ message: "upstream failed" }],
      "directions: upstream failed",
    ],
    [
      "an entry with no message",
      [{ extensions: { code: "INTERNAL" } }],
      [],
      "directions: the Data API returned an error",
    ],
    ["an entry that is null", [null], [], "directions: the Data API returned an error"],
    ["a string", "upstream failed", [], "directions: the Data API returned an error"],
    ["an object", { message: "upstream failed" }, [], "directions: the Data API returned an error"],
    [
      "a value that is neither null nor a list",
      false,
      [],
      "directions: the Data API returned an error",
    ],
  ])(
    "raises a 200 whose errors hold %s beside its data, and never answers the data",
    async (_what, errors, entries, message) => {
      // The case a generic client reports as success. An `errors` member that holds anything
      // says the operation failed, whether or not what it holds is an entry to read.
      const error = await run(
        transportAnswering({ data: { directions: { routes: 3 } }, errors }),
      ).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(MountayaDataError);
      expect((error as MountayaDataError).status).toBe(200);
      expect((error as MountayaDataError).errors).toEqual(entries);
      expect((error as Error).message).toBe(message);
    },
  );

  it.each<[string, unknown]>([
    ["an empty list", []],
    ["null", null],
  ])(
    "answers the data of a 200 whose errors are %s, which state no error",
    async (_what, errors) => {
      await expect(
        run(transportAnswering({ data: { directions: { routes: 3 } }, errors })),
      ).resolves.toEqual({ routes: 3 });
    },
  );

  it("settles on a failure whose body never ends, from the status alone, once the wait for it is over", async () => {
    vi.useFakeTimers();

    try {
      const cancelled = vi.fn();
      const transport = new MountayaTransport({
        credential: dataCredential,
        fetch: async () =>
          new Response(
            new ReadableStream<Uint8Array>({
              cancel: cancelled,
              start(controller) {
                controller.enqueue(new TextEncoder().encode('{"errors":[{"message":"half'));
              },
            }),
            { status: 503 },
          ),
        retry: { maxRetries: 0 },
      });

      let outcome: unknown = "pending";
      run(transport).catch((error: unknown) => {
        outcome = error;
      });

      await vi.advanceTimersByTimeAsync(4_999);
      expect(outcome).toBe("pending");

      await vi.advanceTimersByTimeAsync(1);
      expect(outcome).toBeInstanceOf(MountayaServerError);
      expect((outcome as Error).message).toBe("directions: 503");
      expect(cancelled).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("classifies a bodiless 402 exactly as an enveloped one", async () => {
    // With no envelope there is no code to split on, and a 402 carrying no code is the
    // billing class on every surface.
    const bodiless = await run(transportAnswering("", { status: 402 })).catch((e: unknown) => e);

    expect(bodiless).toBeInstanceOf(MountayaBillingError);
  });

  it("throws rather than returning undefined when data is absent", async () => {
    await expect(run(transportAnswering({}))).rejects.toThrow(/returned no data/);
  });

  it("reports a body that breaks off as a connection error, not as an answer with no data", async () => {
    // Read as an empty answer, a dropped connection would become "the Data API returned no
    // data": a claim about the API's answer the API never made.
    const dropped = new TypeError("terminated");
    const transport = new MountayaTransport({
      credential: dataCredential,
      fetch: async () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(new TextEncoder().encode('{"data":'));
              controller.error(dropped);
            },
          }),
          { headers: { "content-type": "application/json" } },
        ),
      retry: { maxRetries: 0 },
    });

    const error = await run(transport).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(MountayaConnectionError);
    expect((error as MountayaConnectionError).cause).toBe(dropped);
  });

  it("reports a success whose body is not JSON as the base API error naming the call", async () => {
    // A captive portal, or a proxy in front of the API, answers 200 with a page of its own. Read
    // as an answer with no data, it would be a Data API failure the API never reported. An answer
    // came, so it is reported as a REST call reports it: the base API error, which no status of
    // the ladder names and no `DataError` stands for, carrying the status and the request id with
    // the parse failure as its cause, neither retried nor sent again as a document registration.
    const portal = vi.fn<typeof fetch>(
      async () =>
        new Response("<html><body>Sign in to the network</body></html>", {
          headers: {
            "content-type": "text/html",
            "x-request-id": "7308d69df25b8aa5a2d2c872e8321cf3",
          },
        }),
    );
    const transport = new MountayaTransport({
      credential: dataCredential,
      fetch: portal,
      retry: { maxRetries: 2 },
    });

    const failure = await run(transport).catch((e: unknown) => e);

    expect(failure).toBeInstanceOf(MountayaApiError);
    expect(failure).not.toBeInstanceOf(MountayaDataError);
    expect(failure).not.toBeInstanceOf(MountayaConnectionError);
    expect(isMountayaApiError(failure)).toBe(true);
    expect((failure as MountayaApiError).status).toBe(200);
    expect((failure as MountayaApiError).requestId).toBe("7308d69df25b8aa5a2d2c872e8321cf3");
    expect((failure as MountayaApiError).cause).toBeInstanceOf(SyntaxError);
    expect((failure as Error).message).toMatch(/^directions: the 200 answer is not JSON/);
    expect((failure as Error).message).toContain("baseUrls.data");
    expect(portal).toHaveBeenCalledTimes(1);
  });

  it("reports a result holding a declared instant that names none as the base API error naming the field", async () => {
    // As a REST body does: the answer does not decode, so the operation answers nothing a caller
    // could rely on, and the failure is the base class, carrying the status and the request id
    // with the decoder's failure as its cause.
    const failure = await runOperation(
      transportAnswering(
        { data: { directions: { departed_at: "2026-03-14T09:26:53", routes: 1 } } },
        { headers: { "x-request-id": "7308d69df25b8aa5a2d2c872e8321cf4" } },
      ),
      "directions",
      DOCUMENT,
      {},
      undefined,
      { departed_at: true },
    ).catch((e: unknown) => e);

    expect(failure).toBeInstanceOf(MountayaApiError);
    expect(failure).not.toBeInstanceOf(MountayaDataError);
    expect((failure as MountayaApiError).status).toBe(200);
    expect((failure as MountayaApiError).requestId).toBe("7308d69df25b8aa5a2d2c872e8321cf4");
    expect((failure as MountayaApiError).cause).toBeInstanceOf(MountayaError);
    expect((failure as Error).message).toMatch(
      /^directions: the 200 answer does not decode, since departed_at, which the contract declares an instant, holds a string that names none/,
    );
  });

  it("still reads an empty success as an answer with no data, which it parses as", async () => {
    // The control on the rule above: an empty body is no body rather than one that failed to
    // parse, so it stays the Data API's own failure.
    const failure = await run(transportAnswering("")).catch((e: unknown) => e);

    expect(failure).toBeInstanceOf(MountayaDataError);
    expect((failure as Error).message).toBe("directions: the Data API returned no data");
  });

  it("rethrows a caller's abort during the body read untouched", async () => {
    const controller = new AbortController();
    const reason = new Error("the reader left the page");
    let delivered: () => void = () => {};
    const headersIn = new Promise<void>((resolve) => {
      delivered = resolve;
    });
    const transport = new MountayaTransport({
      credential: dataCredential,
      fetch: async (_input, init) => {
        delivered();

        // Headers at once, and a body that never finishes on its own and fails with the
        // signal's reason once it aborts, as a real fetch's does.
        const signal = init?.signal;
        const body = new ReadableStream<Uint8Array>({
          start(stream) {
            signal?.addEventListener("abort", () => stream.error(signal.reason), { once: true });
          },
        });

        return new Response(body, { headers: { "content-type": "application/json" } });
      },
      retry: { maxRetries: 0 },
    });

    const call = runOperation<Directions>(
      transport,
      "directions",
      DOCUMENT,
      {},
      { signal: controller.signal },
    );
    await headersIn;
    controller.abort(reason);

    await expect(call).rejects.toBe(reason);
  });

  it.each(["with", "without"] as const)(
    "rejects with the caller's reason when it aborts while a failure's body is being read, %s AbortSignal.any",
    async (runtime) => {
      // A failure's body only improves a message its status already classifies, and a caller who
      // left waits for neither. Read without the signal, the call would wait for the body to end
      // on a runtime without AbortSignal.any, and settle as the server's error on one with it.
      const test = async () => {
        const controller = new AbortController();
        const reason = new Error("the reader left the page");
        let started: () => void = () => {};
        const reading = new Promise<void>((resolve) => {
          started = resolve;
        });
        const transport = new MountayaTransport({
          credential: dataCredential,
          fetch: async (_input, init) => {
            const signal = init?.signal;
            const body = new ReadableStream<Uint8Array>(
              {
                pull(stream) {
                  stream.enqueue(new TextEncoder().encode('{"errors":'));
                  started();

                  // Nothing more arrives.
                  return new Promise<void>(() => {});
                },
                start(stream) {
                  signal?.addEventListener("abort", () => stream.error(signal.reason), {
                    once: true,
                  });
                },
              },
              { highWaterMark: 0 },
            );

            return new Response(body, {
              headers: { "content-type": "application/json" },
              status: 500,
            });
          },
          retry: { maxRetries: 0 },
        });

        const call = runOperation<Directions>(
          transport,
          "directions",
          DOCUMENT,
          {},
          { signal: controller.signal },
        );
        await reading;
        controller.abort(reason);

        await expect(within(call, 1_000)).rejects.toBe(reason);
      };

      await (runtime === "with" ? test() : withoutAbortSignalAny(test));
    },
  );

  it("types the DateTime and URL scalars as what the transport hands back", () => {
    // Neither is `unknown`, a type a caller can do nothing with but cast. A `DateTime` arrives
    // decoded, as the test below shows, and a `URL` is the string it is on the wire.
    confirmed<DataSchema.ExportItineraryResult["expiresAt"] extends Date ? true : false>(true);
    confirmed<unknown extends DataSchema.ExportItineraryResult["expiresAt"] ? false : true>(true);
    confirmed<DataSchema.ExportItineraryResult["url"] extends string ? true : false>(true);
    confirmed<unknown extends DataSchema.ExportItineraryResult["url"] ? false : true>(true);
  });

  it("decodes the DateTime its operation declares, and leaves a timestamp-valued filename a string", async () => {
    // `exportItinerary` answers `expiresAt`, a DateTime the generated type says is a Date: a
    // string there is a `getTime is not a function` waiting for the first reader. `filename`
    // is a String the API chooses, and one that is exactly a timestamp stays one.
    const answer = await exportItinerary(
      transportAnswering({
        data: {
          exportItinerary: {
            expiresAt: "2026-07-28T12:10:00Z",
            filename: "2026-07-28T12:10:00Z",
            format: "GPX",
            url: "https://data.test/exports/1",
          },
        },
      }),
      { format: "GPX", id: "itin_1" },
    );

    expect(answer.expiresAt).toEqual(new Date("2026-07-28T12:10:00Z"));
    expect(answer.filename).toBe("2026-07-28T12:10:00Z");
  });

  it("follows its operation's mask into a list, as `itinerary` declares a waypoint's cut-off", async () => {
    const answer = await itinerary(
      transportAnswering({
        data: {
          itinerary: {
            name: "2026-07-28T12:10:00Z",
            waypoints: [
              { name: "2026-07-28T12:10:00Z", timing: { cutoffAt: "2026-07-28T18:00:00+02:00" } },
              { name: "Refuge", timing: null },
            ],
          },
        },
      }),
      { id: "itin_1" },
    );

    expect(answer.name).toBe("2026-07-28T12:10:00Z");
    expect(answer.waypoints[0]?.name).toBe("2026-07-28T12:10:00Z");
    expect(answer.waypoints[0]?.timing?.cutoffAt).toEqual(new Date("2026-07-28T16:00:00Z"));
    expect(answer.waypoints[1]?.timing).toBeNull();
  });

  it("decodes no Date where an operation passes no mask", async () => {
    const answer = await runOperation<{ readonly at: unknown }>(
      transportAnswering({ data: { directions: { at: "2026-07-28T12:10:00Z" } } }),
      "directions",
      DOCUMENT,
      {},
    );

    expect(answer.at).toBe("2026-07-28T12:10:00Z");
  });

  it("refuses a credential with no session token before sending, as every operation requires one", async () => {
    // The Data API answers a publishable key alone with a 401. The refusal is local, and names
    // the session token, rather than a round trip that names nothing.
    const sent = vi.fn<typeof fetch>(async () => new Response("{}"));

    for (const credential of [
      { publishableKey: "pk_1" },
      { secretKey: "sk_1" },
      { shareToken: "share_1" },
    ]) {
      const transport = new MountayaTransport({ credential, fetch: sent });

      await expect(run(transport)).rejects.toBeInstanceOf(MountayaConfigurationError);
    }

    expect(sent).not.toHaveBeenCalled();
  });

  it("sends the session token beside the key", async () => {
    const sent = vi.fn<typeof fetch>(
      async () => new Response(JSON.stringify({ data: { directions: { routes: 3 } } })),
    );
    const transport = new MountayaTransport({
      credential: dataCredential,
      fetch: sent,
      retry: { maxRetries: 0 },
    });

    await run(transport);

    const headers = new Headers(sent.mock.calls[0]?.[1]?.headers);
    expect(headers.get("X-API-Key")).toBe("pk_1");
    expect(headers.get("X-Session-Token")).toBe("sess_1");
  });

  it("names the SDK beside the credential, as every request does", async () => {
    const sent = vi.fn<typeof fetch>(
      async () =>
        new Response(JSON.stringify({ data: { itinerary: { name: "Tour", waypoints: [] } } }), {
          headers: { "content-type": "application/json" },
        }),
    );
    const transport = new MountayaTransport({
      credential: dataCredential,
      fetch: sent,
      retry: { maxRetries: 0 },
    });

    await itinerary(transport, { id: "itin_1" });

    const headers = new Headers(sent.mock.calls[0]?.[1]?.headers);
    expect(new URL(String(sent.mock.calls[0]?.[0])).host).toBe("data.mountaya.com");
    expect(headers.get("X-Mountaya-Client")).toBe(`mountaya-typescript/${packageJson.version}`);
  });

  it("takes a per-call retry from the options bag, as a REST call does", async () => {
    // The client repeats a 503 on every Data API operation, which is idempotent; this call
    // asked it not to.
    const sent = vi.fn<typeof fetch>(
      async () => new Response(JSON.stringify({ errors: [] }), { status: 503 }),
    );
    const transport = new MountayaTransport({
      credential: dataCredential,
      fetch: sent,
      retry: { baseDelayMs: 0, maxRetries: 2 },
    });

    await expect(
      runOperation<Directions>(transport, "directions", DOCUMENT, {}, { retry: { maxRetries: 0 } }),
    ).rejects.toBeInstanceOf(MountayaServerError);
    expect(sent).toHaveBeenCalledTimes(1);
  });

  it("names the missing field when the answer carries no result for the operation", async () => {
    // `noUncheckedIndexedAccess` types the lookup as possibly undefined, and a cast that erased
    // it would have a contract rename return `undefined` typed as the result, first observed
    // as a property read on undefined in the caller's own code. The throw names the operation,
    // which is the one thing that says where to look.
    await expect(
      run(transportAnswering({ data: { somethingElse: { routes: 3 } } })),
    ).rejects.toThrow(/directions: the Data API answered without a 'directions' field/);
  });

  it("reads the response body exactly once", async () => {
    // Reading off `response.clone()` would leave the ORIGINAL undrained on the success path:
    // undici tees the stream and buffers it with nobody reading the other half. A cloned
    // Response is not observable from here, so this asserts the property that follows from not
    // cloning: the body is consumed, exactly once, and reading it again would throw.
    let served: Response | undefined;
    const transport = new MountayaTransport({
      credential: dataCredential,
      fetch: async () => {
        served = new Response(JSON.stringify({ data: { directions: { routes: 3 } } }), {
          headers: { "content-type": "application/json" },
        });

        return served;
      },
      retry: { maxRetries: 0 },
    });

    await expect(run(transport)).resolves.toEqual({ routes: 3 });
    expect(served?.bodyUsed, "the response body was left undrained").toBe(true);
  });
});

/** One request body, as the seam serialized it. */
interface SentBody {
  readonly query?: string;
  readonly variables: { readonly input: unknown };
  readonly extensions?: {
    readonly persistedQuery: { readonly sha256Hash: string; readonly version: number };
  };
}

/** One scripted answer: the body to serialize, and the init to send it under. */
interface Answer {
  readonly body: unknown;
  readonly init?: ResponseInit;
}

/**
 * A transport that records what each call sent and answers from a script, one entry per
 * attempt. The last entry answers everything after it, so a test that only cares about the
 * first attempt does not have to pad the script out.
 */
const transportScripted = (
  ...script: readonly Answer[]
): { readonly sent: readonly SentBody[]; readonly transport: MountayaTransport } => {
  const sent: SentBody[] = [];

  const transport = new MountayaTransport({
    credential: dataCredential,
    fetch: async (_input: RequestInfo | URL, init?: RequestInit) => {
      sent.push(JSON.parse(String(init?.body)) as SentBody);
      const answer = script[Math.min(sent.length - 1, script.length - 1)] ?? { body: {} };

      return new Response(JSON.stringify(answer.body), {
        headers: { "content-type": "application/json" },
        ...answer.init,
      });
    },
    retry: { maxRetries: 0 },
  });

  return { sent, transport };
};

/** The answer a server gives when it already holds the document behind the hash. */
const hit: Answer = { body: { data: { directions: { routes: 3 } } } };

/**
 * The digest the server will recompute, derived from Node's own SHA-256.
 *
 * Deliberately not the seam's: the implementation goes through Web Crypto, so hashing here
 * with `node:crypto` is an independent second opinion rather than a restatement. A test that
 * asked the implementation for the expected value would pass against any digest at all.
 */
const digestOf = (query: string): string => createHash("sha256").update(query).digest("hex");

/**
 * Loads a copy of the seam whose module state nothing has touched yet, and binds the one
 * call these tests make: the same `run` as above, against a module graph of its own.
 *
 * The digest memo outlives a call by design (a per-client copy would rehash a document for
 * every client an application builds), so anything exercising it, or asserting on how many
 * times Web Crypto was reached, needs a graph of its own. The "this server does not speak
 * APQ" set is module state too, though it is keyed by transport, so resetting is belt and
 * braces there rather than the point.
 *
 * `errors.js` is re-imported from the SAME reset graph rather than reused from the top of
 * this file, because a reset registry produces a second MountayaDataError class object and
 * `instanceof` against the first one is false.
 */
const freshSeam = async () => {
  vi.resetModules();

  const [seam, errors] = await Promise.all([import("./graphql.js"), import("./errors.js")]);

  return {
    errors,
    run: (transport: MountayaTransport): Promise<Directions> =>
      seam.runOperation<Directions>(transport, "directions", DOCUMENT, {}),
  };
};

describe("runOperation and automatic persisted queries", () => {
  it("sends the hash alone, with no document, when the server already holds it", async () => {
    // The whole point of the handshake. A full selection is kilobytes of upload and the
    // variables are bytes, on the surface with the tightest quota.
    const { run } = await freshSeam();
    const { sent, transport } = transportScripted(hit);

    await expect(run(transport)).resolves.toEqual({ routes: 3 });

    expect(sent).toHaveLength(1);
    expect(sent[0]?.query).toBeUndefined();
    expect(sent[0]?.extensions?.persistedQuery).toEqual({
      sha256Hash: digestOf(DOCUMENT),
      version: 1,
    });
    expect(sent[0]?.variables).toEqual({ input: {} });
  });

  it("hashes the document as lowercase hex over its UTF-8 bytes", async () => {
    // The digest is a CONTRACT, not an internal detail: the server recomputes it from the
    // document it stored and refuses a mismatch. Pinning the literal is what catches an
    // encoding that agrees with UTF-8 for ASCII and diverges on the first accented place
    // name a generated selection carries.
    const { run } = await freshSeam();
    const { sent, transport } = transportScripted(hit);

    await run(transport);

    expect(sent[0]?.extensions?.persistedQuery.sha256Hash).toBe(
      "4fa90df59d65ba47a9d93ecf3c703c9ffce8eb928c979bdc1f75313d8f0d2d4d",
    );
  });

  it("computes a document's digest once, however many calls send it", async () => {
    // Without the memo every call would hash kilobytes of document to avoid uploading them,
    // which is a poor trade on the first call and a pointless one on the thousandth.
    const digest = vi.spyOn(globalThis.crypto.subtle, "digest");
    const { run } = await freshSeam();
    const first = transportScripted(hit);
    const second = transportScripted(hit);
    const third = transportScripted(hit);

    await run(first.transport);
    await run(second.transport);
    await run(third.transport);

    expect(digest).toHaveBeenCalledTimes(1);
    // The memoised value is the right one, not merely the same one.
    expect(third.sent[0]?.extensions?.persistedQuery.sha256Hash).toBe(digestOf(DOCUMENT));
  });

  it("sends a document's first read on a later turn of the event loop, and each read after it on microtasks", async () => {
    // `crypto.subtle` answers a digest on a later turn of the event loop, so the first read of a
    // document has sent nothing once the microtasks have drained: a suite that asserts an
    // absence there has asserted nothing. The digest is computed once and held, so a later read
    // of that document sends within them. A suite that waits on microtasks alone reads the
    // document to its answer first, and holds a read that starts as the control of its absences.
    const { run } = await freshSeam();
    const first = transportScripted(hit);
    const later = transportScripted(hit);
    const microtasksDrained = async (): Promise<void> => {
      for (let turn = 0; turn < 100; turn += 1) {
        await Promise.resolve();
      }
    };

    const firstRead = run(first.transport);
    await microtasksDrained();
    expect(first.sent).toHaveLength(0);
    await firstRead;
    expect(first.sent).toHaveLength(1);

    const laterRead = run(later.transport);
    await microtasksDrained();
    expect(later.sent).toHaveLength(1);
    await laterRead;
  });

  it("registers the document when the server answers PersistedQueryNotFound", async () => {
    // The miss arrives as a 200 carrying errors, so it has to be recognized before the rule
    // that a 200 with errors is a failure. The retry carries the document AND the hash: that
    // pair is what seeds the server's cache, and sending the document alone would leave every
    // later call to miss again.
    const { run } = await freshSeam();
    const { sent, transport } = transportScripted(
      {
        body: {
          errors: [
            {
              extensions: { code: "PERSISTED_QUERY_NOT_FOUND" },
              message: "PersistedQueryNotFound",
            },
          ],
        },
      },
      hit,
    );

    await expect(run(transport)).resolves.toEqual({ routes: 3 });

    expect(sent).toHaveLength(2);
    expect(sent[0]?.query).toBeUndefined();
    expect(sent[1]?.query).toBe(DOCUMENT);
    expect(sent[1]?.extensions?.persistedQuery.sha256Hash).toBe(digestOf(DOCUMENT));
  });

  it("reads a persisted-query miss off the entries that are entries, beside one that is none", async () => {
    // Read all or nothing, one entry that is no object would hide the miss, and the call would
    // fail where the document was only waiting to be sent.
    const { run } = await freshSeam();
    const { sent, transport } = transportScripted(
      { body: { errors: [null, { message: "PersistedQueryNotFound" }] } },
      hit,
    );

    await expect(run(transport)).resolves.toEqual({ routes: 3 });

    expect(sent).toHaveLength(2);
    expect(sent[1]?.query).toBe(DOCUMENT);
  });

  it("accepts the extensions.code spelling of a persisted-query miss", async () => {
    // A server may send both the message and the code, or the message alone as Apollo Server
    // does. Matching either is what keeps the seam from being pinned to one server
    // implementation.
    const { run } = await freshSeam();
    const { sent, transport } = transportScripted(
      {
        body: {
          errors: [{ extensions: { code: "PERSISTED_QUERY_NOT_FOUND" }, message: "not in cache" }],
        },
      },
      hit,
    );

    await expect(run(transport)).resolves.toEqual({ routes: 3 });

    expect(sent).toHaveLength(2);
    expect(sent[1]?.query).toBe(DOCUMENT);
  });

  it("does not register twice when the registration is refused again", async () => {
    // A second miss is a genuine failure: a cache that cannot hold anything, or a server
    // disagreeing about the hash. Looping on it would turn one bad answer into an unbounded
    // request storm against a 60-per-minute quota.
    const { run } = await freshSeam();
    const { sent, transport } = transportScripted({
      body: {
        errors: [
          { extensions: { code: "PERSISTED_QUERY_NOT_FOUND" }, message: "PersistedQueryNotFound" },
        ],
      },
    });

    await expect(run(transport)).rejects.toThrow(/PersistedQueryNotFound/);
    expect(sent).toHaveLength(2);
  });

  it.each([
    ["by its message", { message: "PersistedQueryNotSupported" }],
    [
      "by its code",
      {
        extensions: { code: "PERSISTED_QUERY_NOT_SUPPORTED" },
        message: "persisted queries are not supported",
      },
    ],
  ])(
    "reads a protocol declined %s on a registration, sends the document alone and probes no more",
    async (_spelling, declined) => {
      // A server that asked for the document and then declines the protocol has no cache to
      // seed: the call goes out once more with its document alone, and the transport stops
      // probing, as it does where the probe itself was declined.
      const { run } = await freshSeam();
      const { sent, transport } = transportScripted(
        { body: { errors: [{ message: "PersistedQueryNotFound" }] } },
        { body: { errors: [declined] } },
        hit,
      );

      await expect(run(transport)).resolves.toEqual({ routes: 3 });
      expect(sent).toHaveLength(3);
      expect(sent[1]?.query).toBe(DOCUMENT);
      expect(sent[1]?.extensions?.persistedQuery.sha256Hash).toBe(digestOf(DOCUMENT));
      expect(sent[2]?.query).toBe(DOCUMENT);
      expect(sent[2]?.extensions).toBeUndefined();

      await expect(run(transport)).resolves.toEqual({ routes: 3 });
      expect(sent).toHaveLength(4);
      expect(sent[3]?.query).toBe(DOCUMENT);
      expect(sent[3]?.extensions).toBeUndefined();
    },
  );

  it("settles with a registration's answer where it asks for the document again or finds no operation", async () => {
    // The registration carried its document, so the Data API's own `no operation provided` names
    // no declined protocol there, and a second miss is a genuine failure: neither is read.
    for (const refused of [
      { message: "PersistedQueryNotFound" },
      { extensions: { code: "GRAPHQL_VALIDATION_FAILED" }, message: "no operation provided" },
    ]) {
      const { run } = await freshSeam();
      const { sent, transport } = transportScripted(
        { body: { errors: [{ message: "PersistedQueryNotFound" }] } },
        { body: { errors: [refused] } },
        hit,
      );

      await expect(run(transport)).rejects.toThrow(refused.message);
      expect(sent).toHaveLength(2);

      // And the transport still probes.
      await run(transport);
      expect(sent[2]?.query).toBeUndefined();
    }
  });

  it("stops attempting APQ on a transport whose server answered PersistedQueryNotSupported", async () => {
    // Falling back per call would be worse than not trying: every request for the lifetime of
    // the client would pay a wasted round trip to re-learn what the first one established.
    const { run } = await freshSeam();
    const refusal = transportScripted(
      { body: { errors: [{ message: "PersistedQueryNotSupported" }] } },
      hit,
    );

    await expect(run(refusal.transport)).resolves.toEqual({ routes: 3 });
    expect(refusal.sent).toHaveLength(2);
    expect(refusal.sent[1]?.query).toBe(DOCUMENT);
    expect(refusal.sent[1]?.extensions).toBeUndefined();

    await expect(run(refusal.transport)).resolves.toEqual({ routes: 3 });
    expect(refusal.sent).toHaveLength(3);
    expect(refusal.sent[2]?.query).toBe(DOCUMENT);
    expect(refusal.sent[2]?.extensions).toBeUndefined();
  });

  it("reads an answer carrying both refusals as a server without APQ", async () => {
    // A server that does not support persisted queries refuses a registration too, so asking it
    // to register would spend a round trip on an answer already given: the document goes out,
    // and the transport stops probing.
    const { run } = await freshSeam();
    const refusal = transportScripted(
      {
        body: {
          errors: [
            { message: "PersistedQueryNotFound" },
            { message: "PersistedQueryNotSupported" },
          ],
        },
      },
      hit,
    );

    await expect(run(refusal.transport)).resolves.toEqual({ routes: 3 });
    expect(refusal.sent[1]?.query).toBe(DOCUMENT);
    expect(refusal.sent[1]?.extensions).toBeUndefined();

    await run(refusal.transport);
    expect(refusal.sent[2]?.extensions).toBeUndefined();
  });

  it("keeps probing a second transport, which may be pointed at a different server", async () => {
    // The refusal is a fact about a SERVER, so it is remembered against the transport that
    // met it. Remembering it per process instead is a real misreading: an application holding
    // a client against production and a second against a local stack would let the one
    // without the extension speak for both, and the other would upload full documents for the
    // rest of its life with nothing anywhere to say why.
    const { run } = await freshSeam();
    const refusal = transportScripted(
      { body: { errors: [{ message: "PersistedQueryNotSupported" }] } },
      hit,
    );

    await run(refusal.transport);

    const other = transportScripted(hit);

    await expect(run(other.transport)).resolves.toEqual({ routes: 3 });
    expect(other.sent).toHaveLength(1);
    expect(other.sent[0]?.query).toBeUndefined();
    expect(other.sent[0]?.extensions?.persistedQuery.sha256Hash).toBe(digestOf(DOCUMENT));
  });

  it("reads the Data API's no-operation answer on a document-less request as a server without APQ", async () => {
    // The Data API's server has no PersistedQueryNotSupported. With the extension turned off it
    // finds no operation in a body with no query in it, and answers a 422 whose entry is coded
    // GRAPHQL_VALIDATION_FAILED with the message `no operation provided`. Reading that as an
    // ordinary error would break every Data API call the moment APQ is turned off, which is a
    // server-side flag that looks harmless.
    const { run } = await freshSeam();
    const refusal = transportScripted(
      {
        body: {
          data: null,
          errors: [
            {
              extensions: { code: "GRAPHQL_VALIDATION_FAILED" },
              message: "no operation provided",
            },
          ],
        },
        init: { status: 422 },
      },
      hit,
    );

    await expect(run(refusal.transport)).resolves.toEqual({ routes: 3 });
    expect(refusal.sent).toHaveLength(2);
    expect(refusal.sent[1]?.query).toBe(DOCUMENT);
    expect(refusal.sent[1]?.extensions).toBeUndefined();

    await expect(run(refusal.transport)).resolves.toEqual({ routes: 3 });
    expect(refusal.sent).toHaveLength(3);
    expect(refusal.sent[2]?.extensions).toBeUndefined();
  });

  it.each([
    [
      "a parse failure",
      [{ extensions: { code: "GRAPHQL_PARSE_FAILED" }, message: "input:1: Unexpected <EOF>." }],
    ],
    [
      "a validation failure with any other message",
      [
        {
          extensions: { code: "GRAPHQL_VALIDATION_FAILED" },
          message: 'Cannot query field "routes" on type "Query".',
        },
      ],
    ],
    [
      "the code on one entry and the message on another",
      [
        { extensions: { code: "GRAPHQL_VALIDATION_FAILED" }, message: "something else" },
        { message: "no operation provided" },
      ],
    ],
  ])(
    "reaches the caller untouched for %s on the probe, and keeps probing",
    async (_case, errors) => {
      // Only the code and the message together, on one entry, say the server declined the
      // protocol. Anything else on the probe is the operation's own failure: it is thrown with
      // its status, and nothing is sent again nor remembered.
      const { errors: family, run } = await freshSeam();
      const failing = transportScripted(
        { body: { data: null, errors }, init: { status: 422 } },
        hit,
      );

      const failure = await run(failing.transport).catch((e: unknown) => e);

      expect(failure).toBeInstanceOf(family.MountayaApiError);
      expect((failure as MountayaApiError).status).toBe(422);
      expect(failing.sent).toHaveLength(1);

      await expect(run(failing.transport)).resolves.toEqual({ routes: 3 });
      expect(failing.sent).toHaveLength(2);
      expect(failing.sent[1]?.query).toBeUndefined();
      expect(failing.sent[1]?.extensions?.persistedQuery.sha256Hash).toBe(digestOf(DOCUMENT));
    },
  );

  it("reads the no-operation answer to a request that carried its document as a genuine failure", async () => {
    // With no Web Crypto there is no probe: the document goes out first, so the same answer is
    // the operation's own failure and never opts the transport out.
    vi.stubGlobal("crypto", {});

    const { errors: family, run } = await freshSeam();
    const { sent, transport } = transportScripted({
      body: {
        data: null,
        errors: [
          { extensions: { code: "GRAPHQL_VALIDATION_FAILED" }, message: "no operation provided" },
        ],
      },
      init: { status: 422 },
    });

    const failure = await run(transport).catch((e: unknown) => e);

    expect(failure).toBeInstanceOf(family.MountayaApiError);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.query).toBe(DOCUMENT);
  });

  it("throws a genuine 200 that carries errors without retrying it", async () => {
    // The hazard of reading a 200 twice. A validation failure and a persisted-query miss
    // arrive in the same envelope under the same status, and re-sending the first one would
    // charge the caller a second request against quota to be told the same thing.
    const { errors, run } = await freshSeam();
    const { sent, transport } = transportScripted({
      body: {
        data: null,
        errors: [{ extensions: { code: "VALIDATION_FAILED" }, message: "waypoints too few" }],
      },
    });

    const failure = await run(transport).catch((e: unknown) => e);

    expect(failure).toBeInstanceOf(errors.MountayaDataError);
    expect((failure as MountayaDataError).message).toMatch(/waypoints too few/);
    expect(sent).toHaveLength(1);
  });

  it("classifies a 402 GraphQL envelope while APQ is in play", async () => {
    // An entitlement failure answers the hash-only request exactly as it answers a full one,
    // so the status and the API's message must survive the handshake untouched.
    const { errors, run } = await freshSeam();
    const { sent, transport } = transportScripted({
      body: {
        errors: [{ extensions: { code: "PAYMENT_REQUIRED" }, message: "data capability required" }],
      },
      init: { status: 402 },
    });

    const failure = await run(transport).catch((e: unknown) => e);

    expect(failure).toBeInstanceOf(errors.MountayaBillingError);
    expect((failure as MountayaBillingError).status).toBe(402);
    expect((failure as MountayaBillingError).message).toMatch(/data capability required/);
    expect(sent).toHaveLength(1);
  });

  it("sends the document when there is no Web Crypto digest to hash it with", async () => {
    // crypto.subtle is undefined outside a secure context (any page served over plain HTTP)
    // and absent altogether in React Native. There is no substitute to reach for: the server
    // recomputes this digest, so a hand-rolled one would not be slower, it would be refused.
    vi.stubGlobal("crypto", {});

    const { run } = await freshSeam();
    const { sent, transport } = transportScripted(hit);

    await expect(run(transport)).resolves.toEqual({ routes: 3 });

    expect(sent).toHaveLength(1);
    expect(sent[0]?.query).toBe(DOCUMENT);
    expect(sent[0]?.extensions).toBeUndefined();
  });
});

describe("runOperation's time budget and the studio's mark", () => {
  /** A transport whose fetch never answers, failing with its signal's reason once it aborts. */
  const silent = (clientTimeoutMs?: number) =>
    new MountayaTransport({
      credential: dataCredential,
      fetch: (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), {
            once: true,
          });
        }),
      retry: { maxRetries: 0 },
      ...(clientTimeoutMs === undefined ? {} : { timeoutMs: clientTimeoutMs }),
    });

  /** When an attempt that is never answered settles, and as what. */
  const settledAfter = async (
    transport: MountayaTransport,
    options?: { readonly timeoutMs?: number },
  ): Promise<{ readonly elapsedMs: number; readonly failure: unknown }> => {
    vi.useFakeTimers({ now: 0 });

    try {
      const settled = runOperation<Directions>(transport, "directions", DOCUMENT, {}, options).then(
        () => undefined,
        (error: unknown) => error,
      );
      await vi.runAllTimersAsync();
      const failure = await settled;

      return { elapsedMs: Date.now(), failure };
    } finally {
      vi.useRealTimers();
    }
  };

  it("waits the Data API's 30 seconds and the margin by default, so its own 504 arrives first", async () => {
    const { elapsedMs, failure } = await settledAfter(silent());

    expect(failure).toBeInstanceOf(MountayaConnectionError);
    expect(elapsedMs).toBe(35_000);
  });

  it("keeps a client's longer budget, and a call's own over both", async () => {
    expect((await settledAfter(silent(60_000))).elapsedMs).toBe(60_000);
    expect((await settledAfter(silent(10_000))).elapsedMs).toBe(35_000);
    expect((await settledAfter(silent(), { timeoutMs: 1_000 })).elapsedMs).toBe(1_000);
  });

  it("names no surface of its own: the session token it carries is what the API records", async () => {
    const sent = vi.fn<typeof fetch>(
      async () =>
        new Response(JSON.stringify({ data: { directions: { routes: 1 } } }), {
          headers: { "content-type": "application/json" },
        }),
    );
    const transport = new MountayaTransport({
      credential: dataCredential,
      fetch: sent,
      retry: { maxRetries: 0 },
    });

    await runOperation<Directions>(transport, "directions", DOCUMENT, {});

    const headers = new Headers(sent.mock.calls.at(-1)?.[1]?.headers);
    expect(headers.get("X-Session-Token")).toBe(dataCredential.sessionToken);
    expect(headers.get("X-Mountaya-Surface")).toBeNull();
  });
});
