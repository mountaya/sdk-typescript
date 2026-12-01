import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { fc, test } from "@fast-check/vitest";
import { beforeAll, describe, expect, expectTypeOf, it, vi } from "vite-plus/test";

import * as adminUnit from "../../admin/index.js";
import type * as DataSchema from "../../data/schema.gen.js";
import * as events from "../../events/index.js";
import * as sdk from "../../index.js";
import type * as RestSchema from "../../rest/schema.gen.js";
import type * as TileSchema from "../../tiles/schema.gen.js";
import {
  type ErrorCode,
  errorForStatus,
  errorFromResponse,
  isMountayaApiError,
  isMountayaError,
  MOUNTAYA_API_ERROR_NAMES,
  MOUNTAYA_ERROR_NAMES,
  MountayaApiError,
  MountayaAuthenticationError,
  MountayaBillingError,
  MountayaConfigurationError,
  MountayaConflictError,
  MountayaConnectionError,
  MountayaError,
  MountayaForbiddenError,
  MountayaIdempotencyKeyInUseError,
  MountayaIdempotentAnswerUnavailableError,
  MountayaNotFoundError,
  MountayaPreconditionFailedError,
  MountayaRateLimitError,
  MountayaServerError,
  parseRetryAfter,
} from "./errors.js";

/** sourceFiles walks a directory for the .ts modules a declaration could live in. */
const sourceFiles = (dir: string, acc: string[] = []): string[] => {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      sourceFiles(path, acc);
      continue;
    }

    if (/\.ts$/.test(entry) && !/\.test\.ts$/.test(entry)) {
      acc.push(path);
    }
  }

  return acc;
};

const envelope = (
  status: number,
  entries: Array<{ message: string; code?: string }>,
  headers: Record<string, string> = {},
): Response =>
  new Response(
    JSON.stringify({
      errors: entries.map((e) => ({
        extensions: e.code === undefined ? undefined : { code: e.code },
        message: e.message,
      })),
    }),
    { headers: { "content-type": "application/json", ...headers }, status },
  );

describe("errorFromResponse", () => {
  it("maps each status to its class", async () => {
    const cases: Array<[number, unknown]> = [
      [401, MountayaAuthenticationError],
      [403, MountayaForbiddenError],
      [404, MountayaNotFoundError],
      [409, MountayaConflictError],
      [429, MountayaRateLimitError],
      [500, MountayaServerError],
      [503, MountayaServerError],
    ];

    for (const [status, expected] of cases) {
      const error = await errorFromResponse(envelope(status, [{ message: "no" }]), "op");
      expect(error, `status ${status}`).toBeInstanceOf(expected as never);
    }
  });

  it("answers every 402 with one class, whatever its code", async () => {
    // A 402 is one fact about the agreement on every surface: a product not held, or a Data API
    // organization with no payment method on file.
    // Each is answered by changing the agreement or the billing details, so there is one class.
    for (const code of ["PAYMENT_REQUIRED", undefined, "A_CODE_FROM_A_NEWER_API"]) {
      const error = await errorFromResponse(envelope(402, [{ code, message: "refused" }]), "op");

      expect(error, String(code)).toBeInstanceOf(MountayaBillingError);
    }
  });

  it("reports a 402's first entry's code, and answers for every entry", async () => {
    // `code` reads the entry that classifies the response, and `hasCode` reads them all.
    const error = await errorFromResponse(
      envelope(402, [
        { code: "PAYMENT_REQUIRED", message: "seat cap reached" },
        { code: "FORBIDDEN", message: "the second entry" },
      ]),
      "postMember",
    );

    expect(error).toBeInstanceOf(MountayaBillingError);
    expect(error.code).toBe("PAYMENT_REQUIRED");
    expect(error.hasCode("FORBIDDEN")).toBe(true);
    expect(error.message).toMatch(
      /^postMember: 402 PAYMENT_REQUIRED seat cap reached\. The API's message says which applies: /,
    );
  });

  it("raises a ceiling, a 429 coded LIMIT_REACHED, as a rate-limit error carrying its figures and no wait", async () => {
    // Every ceiling is a 429 whose entry names it by its code, with the ceiling, what it allows
    // and what is held at the top-level metadata. It sends no Retry-After, since no wait lifts it.
    const ceiling = { allowed: 3, limit: "personal-itineraries", used: 3 };
    const personal = await errorFromResponse(
      new Response(
        JSON.stringify({
          errors: [{ extensions: { code: "LIMIT_REACHED" }, message: "personal space full" }],
          extensions: { metadata: ceiling },
        }),
        { headers: { "content-type": "application/json" }, status: 429 },
      ),
      "postItinerary",
    );

    expect(personal).toBeInstanceOf(MountayaRateLimitError);
    expect(personal.code).toBe("LIMIT_REACHED");
    expect(personal.hasCode("LIMIT_REACHED")).toBe(true);
    expect(personal.metadata).toEqual(ceiling);
    expect(personal.retryAfter).toBeUndefined();
  });

  it("tells a ceiling from a spent limit by its code, never by the wait it lacks", async () => {
    const limit = await errorFromResponse(
      envelope(429, [{ code: "TOO_MANY_REQUESTS", message: "slow down" }]),
      "getItineraries",
    );
    const ceiling = await errorFromResponse(
      envelope(429, [{ code: "LIMIT_REACHED", message: "no seat left" }]),
      "postOrganizationInvitation",
    );

    expect(limit).toBeInstanceOf(MountayaRateLimitError);
    expect(ceiling).toBeInstanceOf(MountayaRateLimitError);
    expect(limit.retryAfter).toBeUndefined();
    expect(ceiling.retryAfter).toBeUndefined();
    expect(limit.hasCode("LIMIT_REACHED")).toBe(false);
    expect(ceiling.hasCode("LIMIT_REACHED")).toBe(true);
  });

  it("keeps a 403 apart from billing, whatever its message", async () => {
    const error = await errorFromResponse(
      envelope(403, [{ message: "calling page not allowed" }]),
      "op",
    );

    expect(error).toBeInstanceOf(MountayaForbiddenError);
    expect(error).not.toBeInstanceOf(MountayaBillingError);
  });

  it("survives a bodiless or non-JSON error", async () => {
    // A 502 from a proxy carries no envelope and is still a real error.
    const error = await errorFromResponse(new Response("<html>bad gateway", { status: 502 }), "op");

    expect(error).toBeInstanceOf(MountayaServerError);
    expect(error.errors).toEqual([]);
    expect(error.message).toBe("op: 502");
  });

  it("reads an envelope's entries one at a time, keeping each that is an entry", async () => {
    // Something on the network path wrote part of this body. What the API wrote in it is still
    // the message the caller acts on, so one member that is no entry does not cost the rest.
    const error = await errorFromResponse(
      new Response(
        JSON.stringify({
          errors: [
            null,
            { extensions: { code: "FORBIDDEN" }, message: "Access is forbidden." },
            "bad gateway",
            { extensions: { code: "FORBIDDEN" } },
            { message: 42 },
          ],
        }),
        { status: 403 },
      ),
      "getItinerary",
    );

    expect(error).toBeInstanceOf(MountayaForbiddenError);
    expect(error.errors).toEqual([
      { extensions: { code: "FORBIDDEN" }, message: "Access is forbidden." },
    ]);
    expect(error.code).toBe("FORBIDDEN");
    expect(error.message).toMatch(/^getItinerary: 403 FORBIDDEN Access is forbidden\./);
  });

  it.each<[string, unknown]>([
    ["a string", "bad gateway"],
    ["an object", { message: "bad gateway" }],
    ["a list of nothing that is an entry", [null, 7, "bad gateway", {}]],
  ])(
    "reads no entry off errors that are %s, and classifies by the status",
    async (_what, errors) => {
      const error = await errorFromResponse(
        new Response(JSON.stringify({ errors }), { status: 502 }),
        "getItinerary",
      );

      expect(error).toBeInstanceOf(MountayaServerError);
      expect(error.errors).toEqual([]);
      expect(error.message).toBe("getItinerary: 502");
    },
  );

  it("carries the platform message and every entry", async () => {
    const error = await errorFromResponse(
      envelope(400, [
        { code: "VALIDATION_FAILED", message: "name is required" },
        { code: "VALIDATION_FAILED", message: "geojson is invalid" },
      ]),
      "postItinerary",
    );

    expect(error.message).toBe("postItinerary: 400 VALIDATION_FAILED name is required");
    expect(error.errors).toHaveLength(2);
    expect(error.code).toBe("VALIDATION_FAILED");
    expect(error.hasCode("VALIDATION_FAILED")).toBe(true);
  });

  it("names the code in a 403's message, and the next step", async () => {
    // A log line, an error tracker and a developer's console see the message and nothing else.
    // "403" alone leaves them to guess which of three refusals it was, and what to do about it.
    const error = await errorFromResponse(
      envelope(403, [{ code: "FORBIDDEN", message: "Access is forbidden" }]),
      "getItinerary",
    );

    expect(error.message).toContain("getItinerary: 403 FORBIDDEN Access is forbidden.");
    expect(error.message).toMatch(/scope/);
  });

  it("names a next step for each status a caller can act on", async () => {
    const messageFor = async (
      status: number,
      code?: string,
      headers: Record<string, string> = {},
    ): Promise<string> =>
      (await errorFromResponse(envelope(status, [{ code, message: "refused" }], headers), "op"))
        .message;

    expect(await messageFor(401, "UNAUTHORIZED")).toMatch(/credential/);
    // A 402 defers to the API's message for which fact applies, and names where each remedy is
    // taken: the agreement with Mountaya, and a payment method or an invoice still owed in the
    // billing settings.
    for (const code of ["PAYMENT_REQUIRED", undefined]) {
      const message = await messageFor(402, code);

      expect(message).toContain("The API's message says which applies");
      expect(message).toMatch(
        /a product of the organization's agreement is changed with Mountaya \(https:\/\/mountaya\.com\/en\/contact\/\)/,
      );
      // A ceiling is a 429 now, so a 402 never sends its reader after one.
      expect(message).not.toMatch(/ceiling/);
      expect(message).toMatch(
        /a missing payment method is added, or an invoice still owed paid, in the organization's billing settings/,
      );
      expect(message).not.toMatch(/Talk to us/);
    }
    expect(await messageFor(403, "FORBIDDEN")).toMatch(
      /the page calling is one the organization allows/,
    );
    // A product not held is a 402 and a ceiling a 429, so a 403 never sends its reader to the
    // agreement.
    expect(await messageFor(403, "FORBIDDEN")).not.toMatch(/agreement/);
    expect(await messageFor(412, "PRECONDITION_FAILED")).toMatch(
      /changed since the etag this write names was read: read it again/,
    );
    expect(await messageFor(429, "TOO_MANY_REQUESTS")).toMatch(/Wait before calling again/);
    expect(await messageFor(429, "TOO_MANY_REQUESTS", { "Retry-After": "120" })).toMatch(
      /Wait 120 seconds/,
    );
  });

  it("names a ceiling's remedies on a 429 coded LIMIT_REACHED, never a wait", async () => {
    // No wait lifts a ceiling: something is freed, or the agreement changes.
    const error = await errorFromResponse(
      envelope(429, [{ code: "LIMIT_REACHED", message: "No seat left." }]),
      "postOrganizationInvitation",
    );

    expect(error.message).toBe(
      "postOrganizationInvitation: 429 LIMIT_REACHED No seat left. No wait lifts a ceiling, so this call is not repeated: free a place in what the error's metadata names, or change the organization's agreement with Mountaya (https://mountaya.com/en/contact/) where it sets that ceiling.",
    );
    expect(error.message).not.toMatch(/Wait/);
  });

  it("spells a wait of one second in the singular, and a wait of none without a number", async () => {
    const messageFor = async (retryAfter: string): Promise<string> =>
      (
        await errorFromResponse(
          envelope(429, [{ code: "TOO_MANY_REQUESTS", message: "slow down" }], {
            "Retry-After": retryAfter,
          }),
          "search",
        )
      ).message;

    expect(await messageFor("1")).toBe(
      "search: 429 TOO_MANY_REQUESTS slow down. Wait 1 second before calling again.",
    );
    expect(await messageFor("0")).toBe(
      "search: 429 TOO_MANY_REQUESTS slow down. Wait before calling again.",
    );
  });

  it("names a spent monthly allowance and when it renews, never a wait to sit out", async () => {
    // A refusal for the allowance is weighed before every per-minute bound, so its state lists the
    // month alone, spent; its Retry-After runs to the next billing period, days away. The moment
    // it renews is placed on the clock the answer is read at, a quarter of a second past midnight
    // here, which the moment truncates to its second.
    vi.useFakeTimers({ now: Date.UTC(2026, 10, 14, 0, 0, 0, 250), toFake: ["Date"] });
    try {
      const refusal = (headers: Record<string, string>) =>
        errorFromResponse(
          envelope(429, [{ code: "TOO_MANY_REQUESTS", message: "Allowance used." }], headers),
          "directions",
        );

      const spent = await refusal({
        "Retry-After": "1468800",
        RateLimit: '"month";r=0;t=1468800',
        "RateLimit-Policy": '"month";q=300000;w=2592000',
      });

      expect(spent).toBeInstanceOf(MountayaRateLimitError);
      expect(spent.message).toBe(
        "directions: 429 TOO_MANY_REQUESTS Allowance used. The organization's monthly allowance on this API is spent: it renews when the next billing period begins in 1468800 seconds (at 2026-12-01T00:00:00Z), so this call is not repeated before then. A larger allowance is set in the organization's agreement with Mountaya (https://mountaya.com/en/contact/).",
      );
      expect(spent.message).not.toMatch(/Wait/);
      expect((spent as MountayaRateLimitError).retryAfter).toBe(1468800);

      // In the last seconds of a period the wait is shorter than a minute's: the state, not the
      // wait, says it is the allowance. Answered a second before November ends, it renews on the
      // 1st.
      vi.setSystemTime(Date.UTC(2026, 10, 30, 23, 59, 59));
      expect(
        (
          await refusal({
            "Retry-After": "1",
            RateLimit: '"month";r=0;t=1',
            "RateLimit-Policy": '"month";q=300000;w=2592000',
          })
        ).message,
      ).toMatch(
        /monthly allowance on this API is spent: it renews when the next billing period begins in 1 second \(at 2026-12-01T00:00:00Z\), so/,
      );
      vi.setSystemTime(Date.UTC(2026, 10, 14, 0, 0, 0, 250));

      // A wait past the last moment a date holds names its seconds and no moment, rather than
      // throwing from the message it is spelled into.
      expect(
        (
          await refusal({
            "Retry-After": "9999999999999",
            RateLimit: '"month";r=0;t=9999999999999',
            "RateLimit-Policy": '"month";q=300000;w=2592000',
          })
        ).message,
      ).toMatch(/begins in 9999999999999 seconds, so this call is not repeated before then\./);

      // A per-minute refusal lists its own bound spent beside the month, which may be at its last
      // unit: it stays a wait.
      expect(
        (
          await refusal({
            "Retry-After": "23",
            RateLimit: '"month";r=0;t=1468800, "minute";r=0;t=23',
            "RateLimit-Policy": '"month";q=300000;w=2592000, "minute";q=60;w=60',
          })
        ).message,
      ).toMatch(/Wait 23 seconds before calling again\.$/);

      // A month with something left is not spent.
      expect(
        (
          await refusal({
            "Retry-After": "23",
            RateLimit: '"month";r=41;t=1468800',
            "RateLimit-Policy": '"month";q=300000;w=2592000',
          })
        ).message,
      ).toMatch(/Wait 23 seconds before calling again\.$/);
    } finally {
      vi.useRealTimers();
    }
  });

  it("adds nothing to a message whose status names no step to take", async () => {
    const error = await errorFromResponse(
      envelope(404, [{ code: "NOT_FOUND", message: "Itinerary not found." }]),
      "getItinerary",
    );

    expect(error.message).toBe("getItinerary: 404 NOT_FOUND Itinerary not found.");
  });

  it("reads Retry-After onto the rate-limit error", async () => {
    const error = await errorFromResponse(
      envelope(429, [{ code: "TOO_MANY_REQUESTS", message: "slow down" }], { "Retry-After": "30" }),
      "search",
    );

    expect(error).toBeInstanceOf(MountayaRateLimitError);
    expect((error as MountayaRateLimitError).retryAfter).toBe(30);
  });

  it("carries the answer's request id exactly as sent, and ends its message on it", async () => {
    // The one thing a caller quotes to support, on every answer of every surface.
    const error = await errorFromResponse(
      envelope(404, [{ code: "NOT_FOUND", message: "gone" }], {
        "X-Request-Id": "4bf92f3577b34da6a3ce929d0e0e4736",
      }),
      "getItinerary",
    );

    expect(error.requestId).toBe("4bf92f3577b34da6a3ce929d0e0e4736");
    expect(error.message).toBe(
      "getItinerary: 404 NOT_FOUND gone (request 4bf92f3577b34da6a3ce929d0e0e4736)",
    );
  });

  it("makes no request id up where the answer names none", async () => {
    const answers: ReadonlyArray<Record<string, string>> = [{}, { "X-Request-Id": "  " }];

    for (const headers of answers) {
      const error = await errorFromResponse(
        envelope(500, [{ code: "INTERNAL_ERROR", message: "boom" }], headers),
        "getItinerary",
      );

      expect(error.requestId).toBeUndefined();
      expect(error.message).not.toMatch(/request/);
    }
  });

  it("carries the rate-limit state the answer describes, and none where it describes none", async () => {
    const limited = await errorFromResponse(
      envelope(429, [{ code: "TOO_MANY_REQUESTS", message: "slow down" }], {
        RateLimit: '"minute";r=0;t=17',
        "RateLimit-Policy": '"minute";q=60;w=60',
        "Retry-After": "17",
      }),
      "directions",
    );
    const plain = await errorFromResponse(
      envelope(404, [{ code: "NOT_FOUND", message: "gone" }]),
      "getItinerary",
    );

    expect(limited.rateLimit).toStrictEqual({
      policies: [{ name: "minute", quota: 60, remaining: 0, resetSeconds: 17, windowSeconds: 60 }],
    });
    expect(plain.rateLimit).toBeUndefined();
  });

  it("answers a stale tag with the precondition class, never repeated", async () => {
    const error = await errorFromResponse(
      envelope(412, [{ code: "PRECONDITION_FAILED", message: "changed" }], { ETag: '"d43"' }),
      "patchItinerary",
    );

    expect(error).toBeInstanceOf(MountayaPreconditionFailedError);
    expect(error.name).toBe("MountayaPreconditionFailedError");
    expect(error.code).toBe("PRECONDITION_FAILED");
  });

  it("carries the wait every answer names, whatever its status, and none where it names none", async () => {
    // A 503 the API knows the end of and a key still in use each name when to ask again, which a
    // caller the client stopped repeating for schedules the next call from.
    const inUse = await errorFromResponse(
      envelope(409, [{ code: "IDEMPOTENCY_KEY_IN_USE", message: "running" }], {
        "Retry-After": "1",
      }),
      "postItinerary",
    );
    const unavailable = await errorFromResponse(
      envelope(503, [{ code: "SERVICE_UNAVAILABLE", message: "busy" }], { "Retry-After": "7" }),
      "postItinerary",
    );
    const silent = await errorFromResponse(
      envelope(503, [{ code: "SERVICE_UNAVAILABLE", message: "busy" }]),
      "postItinerary",
    );

    expect(inUse).toBeInstanceOf(MountayaConflictError);
    expect(inUse.retryAfter).toBe(1);
    expect(unavailable).toBeInstanceOf(MountayaServerError);
    expect(unavailable.retryAfter).toBe(7);
    expect(silent.retryAfter).toBeUndefined();
  });

  it("answers a 409 whose key's answer is unavailable with its own class, carrying that answer", async () => {
    // The one 409 whose write WAS made. A caller that reads it as a conflict would send the
    // write again under a new key and make it twice, so it is a class of its own beneath the
    // conflict, carrying what the first answer said: its status, its Location and its ETag.
    const answer = { etag: '"d1"', location: "/v1/itineraries/it_1", status: 201 };
    const error = await errorFromResponse(
      new Response(
        JSON.stringify({
          errors: [
            { extensions: { code: "IDEMPOTENCY_ANSWER_UNAVAILABLE" }, message: "too large" },
          ],
          extensions: { metadata: answer },
        }),
        { status: 409 },
      ),
      "postItineraryImport",
    );

    expect(error).toBeInstanceOf(MountayaIdempotentAnswerUnavailableError);
    expect(error).toBeInstanceOf(MountayaConflictError);
    expect(error.name).toBe("MountayaIdempotentAnswerUnavailableError");
    expect(error.status).toBe(409);
    expect(error.code).toBe("IDEMPOTENCY_ANSWER_UNAVAILABLE");
    expect(error.metadata).toEqual(answer);
    if (!(error instanceof MountayaIdempotentAnswerUnavailableError)) {
      throw new Error("unreachable: asserted above");
    }
    expect(error.answer).toEqual({ etag: '"d1"', location: "/v1/itineraries/it_1", status: 201 });
    expect(error.message).toContain("The write was made");
  });

  it.each([
    ["no metadata", undefined, {}],
    [
      "a changed resource, with no Location",
      { etag: '"d43"', status: 200 },
      { etag: '"d43"', status: 200 },
    ],
    // A request that failed after its write was made: its status, and no header of it.
    ["a failure after the write", { status: 504 }, { status: 504 }],
    // A create whose operation notes what it made (postOrganization, postOrganizationInvitation)
    // names it after a 5xx too, so the caller carries on with that one.
    [
      "a create that failed once it was made",
      { location: "/v1/organizations/org_1", status: 502 },
      { location: "/v1/organizations/org_1", status: 502 },
    ],
    // A credential shown only once is never kept: the 2xx it was answered with, and where it is.
    [
      "an answer carrying a credential shown once",
      { location: "/v1/organizations/org_1/secret-keys/key_1", status: 201 },
      { location: "/v1/organizations/org_1/secret-keys/key_1", status: 201 },
    ],
    ["members of the wrong types", { etag: 42, location: null, status: "201" }, {}],
    ["a fractional status", { status: 200.5 }, {}],
  ])(
    "reads the first answer off the metadata member by member: %s",
    async (_label, metadata, read) => {
      const error = await errorFromResponse(
        new Response(
          JSON.stringify({
            errors: [
              { extensions: { code: "IDEMPOTENCY_ANSWER_UNAVAILABLE" }, message: "too large" },
            ],
            ...(metadata === undefined ? {} : { extensions: { metadata } }),
          }),
          { status: 409 },
        ),
        "patchItinerary",
      );

      expect(error).toBeInstanceOf(MountayaIdempotentAnswerUnavailableError);
      if (!(error instanceof MountayaIdempotentAnswerUnavailableError)) {
        throw new Error("unreachable: asserted above");
      }
      expect(error.answer).toEqual({
        etag: undefined,
        location: undefined,
        status: undefined,
        ...read,
      });
    },
  );

  it("answers a 409 whose key is still in use with its own class, telling the caller to keep the key", async () => {
    // The client asked again for as long as its budget lasted, and the first request with the
    // key still runs: the caller sends the same call again with that key, never a new one.
    const error = await errorFromResponse(
      new Response(
        JSON.stringify({
          errors: [{ extensions: { code: "IDEMPOTENCY_KEY_IN_USE" }, message: "m" }],
        }),
        { headers: { "Retry-After": "1" }, status: 409 },
      ),
      "postItineraryImport",
      undefined,
      "order-7f3a",
    );

    expect(error).toBeInstanceOf(MountayaIdempotencyKeyInUseError);
    expect(error).toBeInstanceOf(MountayaConflictError);
    expect(error).not.toBeInstanceOf(MountayaIdempotentAnswerUnavailableError);
    expect(error.name).toBe("MountayaIdempotencyKeyInUseError");
    expect(error.idempotencyKey).toBe("order-7f3a");
    expect(error.message).toContain("send the same call again with the error's idempotencyKey");
    // The second it names is when to send the call again.
    expect(error.retryAfter).toBe(1);
  });

  it("keeps every other 409 a plain conflict, whatever its metadata says", async () => {
    // Classified by the first entry's code, never by the shape of the metadata: a conflict
    // whose metadata happens to carry a status is still a conflict.
    const error = await errorFromResponse(
      new Response(
        JSON.stringify({
          errors: [{ extensions: { code: "CONFLICT" }, message: "m" }],
          extensions: { metadata: { status: 201 } },
        }),
        { status: 409 },
      ),
      "op",
    );

    expect(error).toBeInstanceOf(MountayaConflictError);
    expect(error).not.toBeInstanceOf(MountayaIdempotentAnswerUnavailableError);
    expect(error).not.toBeInstanceOf(MountayaIdempotencyKeyInUseError);
    expect(error.name).toBe("MountayaConflictError");
    expect(error.message).not.toContain("The write was made");
  });

  it("carries the tag a 412 names in its ETag, and no other status carries one", async () => {
    // The tag the resource carries now: a caller reads the resource again before naming it.
    const stale = await errorFromResponse(
      new Response(
        JSON.stringify({ errors: [{ extensions: { code: "PRECONDITION_FAILED" }, message: "m" }] }),
        { headers: { ETag: '"d44"' }, status: 412 },
      ),
      "patchItinerary",
    );

    expect(stale).toBeInstanceOf(MountayaPreconditionFailedError);
    if (!(stale instanceof MountayaPreconditionFailedError)) {
      throw new Error("unreachable: asserted above");
    }
    expect(stale.etag).toBe('"d44"');

    const untagged = await errorFromResponse(new Response(null, { status: 412 }), "patchItinerary");
    expect(untagged).toBeInstanceOf(MountayaPreconditionFailedError);
    expect((untagged as MountayaPreconditionFailedError).etag).toBeUndefined();

    const conflict = await errorFromResponse(
      new Response(null, { headers: { ETag: '"d44"' }, status: 409 }),
      "patchItinerary",
    );
    expect("etag" in conflict).toBe(false);
  });

  it("carries the Idempotency-Key the call sent, and none where it sent none", async () => {
    const keyed = await errorFromResponse(
      new Response(null, { status: 503 }),
      "op",
      undefined,
      "k1",
    );
    const unkeyed = await errorFromResponse(new Response(null, { status: 503 }), "op");

    expect(keyed.idempotencyKey).toBe("k1");
    expect(unkeyed.idempotencyKey).toBeUndefined();
    expect(new MountayaConnectionError("m", undefined, "k2").idempotencyKey).toBe("k2");
    expect(new MountayaConfigurationError("m", { idempotencyKey: "k3" }).idempotencyKey).toBe("k3");
  });

  it("carries the envelope's extensions.metadata, so a lock names the member holding it", async () => {
    // Two 409s share `CONFLICT` and differ only here: a write refused by a held lock names the
    // holder, and one refused because another write landed first names nothing. Without the
    // metadata a caller cannot tell a collaborator's lock from a stale revision.
    const locked = await errorFromResponse(
      new Response(
        JSON.stringify({
          errors: [{ extensions: { code: "CONFLICT" }, message: "The segment is locked." }],
          extensions: { metadata: { holder: { id: "u9" } } },
        }),
        { status: 409 },
      ),
      "patchItinerarySegment",
    );
    const lostRace = await errorFromResponse(
      new Response(
        JSON.stringify({
          errors: [{ extensions: { code: "CONFLICT" }, message: "The segment changed." }],
        }),
        { status: 409 },
      ),
      "patchItinerarySegment",
    );

    expect(locked).toBeInstanceOf(MountayaConflictError);
    expect(locked.metadata).toEqual({ holder: { id: "u9" } });
    expect(locked.metadata?.holder).toEqual({ id: "u9" });
    expect(lostRace).toBeInstanceOf(MountayaConflictError);
    expect(lostRace.metadata).toBeUndefined();
  });

  it("carries the metadata exactly as sent, even with no entries beside it", async () => {
    // A name conflict names the resource holding the name, in a shape the operation declares
    // and this package does not restate.
    const taken = await errorFromResponse(
      new Response(JSON.stringify({ extensions: { metadata: { itinerary: { id: "it_1" } } } }), {
        status: 409,
      }),
      "postItinerary",
    );

    expect(taken.errors).toEqual([]);
    expect(taken.metadata).toEqual({ itinerary: { id: "it_1" } });
  });

  it.each([
    ["null", null],
    ["a string", "holder"],
    ["an array", [{ id: "u9" }]],
  ])("carries no metadata where the envelope's is %s", async (_label, metadata) => {
    const error = await errorFromResponse(
      new Response(JSON.stringify({ errors: [], extensions: { metadata } }), { status: 409 }),
      "op",
    );

    expect(error.metadata).toBeUndefined();
  });

  it("types the field an entry is about on both surfaces, keeping indices as numbers", async () => {
    // REST puts it on the entry, from the root of the request; the Data API under
    // `extensions.path`, from the root of the input. Both are typed, so a caller can read either
    // without a cast.
    const body = {
      errors: [
        {
          extensions: { code: "VALIDATION_FAILED" },
          message: "too long",
          path: ["request", "body", "segments", 2, "name"],
        },
        {
          extensions: { code: "VALIDATION_FAILED", path: ["input", "waypoints", 0] },
          message: "unreachable",
        },
      ],
    };
    const error = await errorFromResponse(
      new Response(JSON.stringify(body), { status: 400 }),
      "postItinerary",
    );

    const rest: ReadonlyArray<string | number> | undefined = error.errors[0]?.path;
    const data: ReadonlyArray<string | number> | undefined = error.errors[1]?.extensions?.path;

    expect(rest).toEqual(["request", "body", "segments", 2, "name"]);
    expect(data).toEqual(["input", "waypoints", 0]);
    expect(typeof data?.[2]).toBe("number");
  });
});

describe("errorForStatus", () => {
  it("hands every detail to every class, the wait included, and the tag to a 412 alone", () => {
    const details = {
      metadata: { holder: { id: "u9" } },
      rateLimit: { policies: [{ name: "minute", quota: 60 }] },
      requestId: "4bf92f3577b34da6a3ce929d0e0e4736",
      retryAfter: 30,
    };

    const conflict = errorForStatus("op: 409", 409, [], details);
    const limited = errorForStatus("op: 429", 429, [], details);
    const stale = errorForStatus("op: 412", 412, [], details);

    expect(conflict).toBeInstanceOf(MountayaConflictError);
    expect(stale).toBeInstanceOf(MountayaPreconditionFailedError);
    for (const error of [conflict, limited, stale]) {
      expect(error.metadata).toBe(details.metadata);
      expect(error.rateLimit).toBe(details.rateLimit);
      expect(error.requestId).toBe(details.requestId);
      expect(error.retryAfter).toBe(30);
    }
    expect(limited).toBeInstanceOf(MountayaRateLimitError);
    expect(new MountayaRateLimitError("op: 429", 429, [], { retryAfter: 5 }).retryAfter).toBe(5);
    expect(new MountayaApiError("op: 503", 503, []).retryAfter).toBeUndefined();
    expect(errorForStatus("op: 412", 412, [], { etag: '"d1"' })).toHaveProperty("etag", '"d1"');
    expect("etag" in errorForStatus("op: 409", 409, [], { etag: '"d1"' })).toBe(false);
    expect(new MountayaApiError("op: 409", 409, []).metadata).toBeUndefined();
  });

  it("carries what kept the answer from being read as its cause, and no cause where nothing did", () => {
    // The standard `Error.cause`, which every tool that unwraps a chained error reads, set only
    // where there is one: an own `cause` of `undefined` would print as one in a log.
    const failure = new SyntaxError("Unexpected token '<'");
    const unread = new MountayaApiError("op: 200", 200, [], { cause: failure, requestId: "r1" });

    expect(unread.cause).toBe(failure);
    expect(unread.requestId).toBe("r1");
    expect(errorForStatus("op: 503", 503, [], { cause: failure }).cause).toBe(failure);
    expect("cause" in new MountayaApiError("op: 409", 409, [])).toBe(false);
    expect("cause" in errorForStatus("op: 409", 409, [], { requestId: "r1" })).toBe(false);
  });
});

/** Compiles only where `T` is `true`, so a probe that stopped holding fails the type check. */
const confirmed = <T extends true>(_probe: T): void => {};

/** The declared codes of an open union: every literal member, without the `string & {}` tail. */
type DeclaredCodes<T> = T extends string ? (string extends T ? never : T) : never;

describe("ErrorCode", () => {
  it("declares every code the contract's surfaces declare, including the Map Studio API's own", () => {
    // Derived from the generated enums, the list cannot fall behind them. The Map Studio API
    // refines a 409 with AI_PROVIDER_NOT_CONFIGURED, and a hand-kept list that missed it would
    // leave an editor not offering it and an exhaustive switch never learning it exists. A code
    // the contract retired leaves with it.
    confirmed<"SUBSCRIPTION_REQUIRED" extends DeclaredCodes<ErrorCode> ? false : true>(true);
    confirmed<"AI_PROVIDER_NOT_CONFIGURED" extends DeclaredCodes<ErrorCode> ? true : false>(true);

    // Every declared code of every surface, and nothing a surface does not declare.
    confirmed<
      [DeclaredCodes<ErrorCode>] extends [
        | RestSchema.HTTPError["extensions"]["code"]
        | TileSchema.HTTPError["extensions"]["code"]
        | DataSchema.ErrorCode,
      ]
        ? true
        : false
    >(true);
    confirmed<
      [
        | RestSchema.HTTPError["extensions"]["code"]
        | TileSchema.HTTPError["extensions"]["code"]
        | DataSchema.ErrorCode,
      ] extends [DeclaredCodes<ErrorCode>]
        ? true
        : false
    >(true);

    // The runtime half: a code this build has never heard of still reads as a code.
    const unknownCode: ErrorCode = "A_CODE_FROM_A_NEWER_PLATFORM";
    expect(unknownCode).toBe("A_CODE_FROM_A_NEWER_PLATFORM");
  });

  it("declares LIMIT_REACHED, the code a refusal of a ceiling carries, on the Map Studio API", () => {
    // Declared rather than reaching a caller through the open tail: an editor offers it beside
    // the other codes, and `hasCode` takes it as a code the contract names. The Map Studio API is
    // the surface that answers a ceiling with a 429, the seats and the published itineraries an
    // agreement allows and the itineraries a personal space keeps.
    confirmed<"LIMIT_REACHED" extends DeclaredCodes<ErrorCode> ? true : false>(true);
    confirmed<"LIMIT_REACHED" extends RestSchema.HTTPError["extensions"]["code"] ? true : false>(
      true,
    );
  });
});

describe("parseRetryAfter", () => {
  /**
   * The instant the date form subtracts from, fixed so each answer is one exact number. Read off
   * the wall clock, the same assertion can only be a range, and a range wide enough to survive a
   * slow machine is wide enough to pass a rounding defect.
   */
  const now = (): number => Date.UTC(2026, 0, 15, 8, 0, 0);

  it("reads the seconds form", () => {
    expect(parseRetryAfter("120")).toBe(120);
  });

  it("reads the HTTP-date form", () => {
    // Both forms appear in the wild behind proxies.
    expect(parseRetryAfter("Thu, 15 Jan 2026 08:01:00 GMT", now)).toBe(60);
  });

  it("clamps a past date to zero rather than going negative", () => {
    // A negative delay would be treated as an error by a backoff that expects a duration.
    expect(parseRetryAfter("Thu, 15 Jan 2026 07:59:00 GMT", now)).toBe(0);
    // A date less than a second past is in the past all the same.
    expect(parseRetryAfter("Thu, 15 Jan 2026 08:00:00 GMT", () => now() + 400)).toBe(0);
  });

  it("rounds a date's distance up to whole seconds, so a caller waiting it out never comes back early", () => {
    // A date names a second, and the clock reading it stands somewhere inside one: 59.4 seconds
    // ahead is waited as 60, and 0.4 seconds as 1, never as the 59 and 0 that come back early.
    expect(parseRetryAfter("Thu, 15 Jan 2026 08:01:00 GMT", () => now() + 600)).toBe(60);
    expect(parseRetryAfter("Thu, 15 Jan 2026 08:01:00 GMT", () => now() + 59_600)).toBe(1);
    expect(parseRetryAfter("Thu, 15 Jan 2026 08:01:00 GMT", () => now() + 100)).toBe(60);
  });

  it("returns undefined for an absent or unparseable value", () => {
    expect(parseRetryAfter(null)).toBeUndefined();
    expect(parseRetryAfter("")).toBeUndefined();
    expect(parseRetryAfter("soon please")).toBeUndefined();
  });

  it.each(["-5", " ", "0x10", "1e3", "1.5", "+7", "0b11", "Infinity", "30 seconds"])(
    "ignores %j, which is neither whole seconds nor an HTTP date",
    (header) => {
      // `Number` reads each of these as a delay: a blank as zero seconds, "0x10" as sixteen and
      // "1e3" as a thousand. The header's grammar is digits alone, and anything else is ignored in
      // favour of the backoff schedule rather than guessed at.
      expect(parseRetryAfter(header, now)).toBeUndefined();
    },
  );

  it("reads whole seconds whatever their leading zeros or surrounding whitespace", () => {
    expect(parseRetryAfter("030", now)).toBe(30);
    expect(parseRetryAfter(" 30\t", now)).toBe(30);
  });

  it("ignores a count of seconds past 64 bits, and reads one within them as at most the greatest safe delay", () => {
    // Past the largest signed 64-bit integer a count is neither form the header defines, which is
    // where the natives' own integer parse ends. Within it, a count past what a double holds
    // exactly is still a wait no retry sits out.
    expect(parseRetryAfter("100000000000000000000", now)).toBeUndefined();
    expect(parseRetryAfter("9223372036854775808", now)).toBeUndefined();
    expect(parseRetryAfter("9223372036854775807", now)).toBe(Number.MAX_SAFE_INTEGER);
    expect(parseRetryAfter("0009223372036854775807", now)).toBe(Number.MAX_SAFE_INTEGER);
  });

  it("reads the two obsolete date forms the header also allows", () => {
    expect(parseRetryAfter("Thursday, 15-Jan-26 08:01:00 GMT", now)).toBe(60);
    expect(parseRetryAfter("Thu Jan 15 08:01:00 2026", now)).toBe(60);
    expect(parseRetryAfter("Thu Jan  1 08:01:00 2026", now)).toBe(0);
  });

  it("reads a two-digit year in the current century, or the one before where that is more than 50 years ahead", () => {
    // RFC 9110's rule for the RFC 850 form. From 2026, "76" is 2076, fifty years ahead and no
    // more, and "77" is 1977, since 2077 would be more than fifty.
    expect(parseRetryAfter("Wednesday, 15-Jan-76 08:00:00 GMT", now)).toBe(
      (Date.UTC(2076, 0, 15, 8) - now()) / 1_000,
    );
    expect(parseRetryAfter("Friday, 15-Jan-77 08:00:00 GMT", now)).toBe(0);
    // Never the century after: from 2090, "30" is 2030, a date in the past.
    const later = (): number => Date.UTC(2090, 0, 15, 8, 0, 0);
    expect(parseRetryAfter("Tuesday, 15-Jan-30 08:00:00 GMT", later)).toBe(0);
  });

  it("refuses a date the runtime's own parser would accept but the header's grammar does not", () => {
    // `Date.parse` reads far more than an HTTP date, and reads "-5" as a date in 2001.
    expect(parseRetryAfter("2026-01-15T08:01:00Z", now)).toBeUndefined();
    expect(parseRetryAfter("15 Jan 2026 08:01:00 GMT", now)).toBeUndefined();
    expect(parseRetryAfter("thu, 15 jan 2026 08:01:00 gmt", now)).toBeUndefined();
    expect(parseRetryAfter("Thu, 15 Jan 2026 08:01:00 UTC", now)).toBeUndefined();
    // A day the month does not have is refused rather than rolled into the next month.
    expect(parseRetryAfter("Mon, 30 Feb 2026 08:01:00 GMT", now)).toBeUndefined();
    expect(parseRetryAfter("Thu, 15 Jan 2026 24:01:00 GMT", now)).toBeUndefined();
  });

  test.prop([fc.nat(), fc.nat({ max: 3 })])(
    "reads every run of digits as the whole number it spells",
    (seconds, zeros) => {
      expect(parseRetryAfter(`${"0".repeat(zeros)}${seconds}`, now)).toBe(seconds);
    },
  );

  test.prop([fc.string({ unit: "grapheme" })])(
    "answers any header with a whole number of seconds from 0 up, or with nothing",
    (header) => {
      const seconds = parseRetryAfter(header, now);

      expect(seconds === undefined || (Number.isSafeInteger(seconds) && seconds >= 0)).toBe(true);
    },
  );

  test.prop([
    fc.date({ max: new Date(Date.UTC(9999, 11, 31)), min: new Date(0), noInvalidDate: true }),
  ])(
    "reads every IMF-fixdate as the seconds between the instant and now, never below zero",
    (date) => {
      // `toUTCString` prints IMF-fixdate, to the second.
      const instant = Math.floor(date.getTime() / 1000) * 1000;

      expect(parseRetryAfter(date.toUTCString(), now)).toBe(
        Math.max(0, Math.ceil((instant - now()) / 1000)),
      );
    },
  );
});

describe("the structural predicates", () => {
  /**
   * Every class of the family, read off the barrels that publish one: the root, the
   * event-stream entry whose parser throws `SseBufferOverflowError`, and the admin unit, whose
   * webhook verification throws `MountayaWebhookSignatureError`.
   *
   * Derived rather than listed, so a class added to the family without joining the predicates'
   * name list fails here rather than in a consumer holding a second copy of the package.
   */
  const family = Object.entries({ ...sdk, ...events, ...adminUnit }).flatMap(([name, value]) => {
    const inFamily =
      typeof value === "function" &&
      (value === MountayaError || Object.prototype.isPrototypeOf.call(MountayaError, value));

    // Cast rather than a type predicate, for the reason the name check below gives.
    return inFamily ? [[name, value as unknown as new (...args: unknown[]) => Error] as const] : [];
  });

  /**
   * The family as a second copy of this package declares it: the same modules loaded again, so
   * every class is another constructor with the same shape, which is what a package resolved
   * once as ESM and once as CJS, or installed twice, hands a consumer.
   */
  let secondCopy: ReadonlyMap<string, new (...args: unknown[]) => Error> = new Map();

  beforeAll(async () => {
    vi.resetModules();
    const [root, stream, unit] = await Promise.all([
      import("../../index.js"),
      import("../../events/index.js"),
      import("../../admin/index.js"),
    ]);
    const published: Record<string, unknown> = { ...root, ...stream, ...unit };

    secondCopy = new Map(
      family.map(([name]) => [name, published[name] as new (...args: unknown[]) => Error]),
    );
  });

  /** An error of the family built by the second copy's class of that name. */
  const foreign = (name: string, ...args: unknown[]): unknown => {
    const Klass = secondCopy.get(name);
    if (Klass === undefined) {
      throw new Error(`the second copy publishes no ${name}`);
    }

    return new Klass("from another copy", ...args);
  };

  /** Plain data that declares a name of the family, built by no class at all. */
  const data = (name: string, members: Record<string, unknown> = {}): unknown => ({
    ...members,
    message: "plain data",
    name,
  });

  it("covers the whole family, the stream parser's and the webhook verification's errors included", () => {
    // The derivation's own control: a filter that matched nothing would hold every rule below.
    expect(family.length).toBeGreaterThan(12);
    expect(family.map(([name]) => name)).toContain("SseBufferOverflowError");
    expect(family.map(([name]) => name)).toContain("MountayaSelectionError");
    expect(family.map(([name]) => name)).toContain("MountayaWebhookSignatureError");
  });

  it("names exactly the family, in both directions", () => {
    // A class the list misses fails to classify; a name the list keeps after its class is gone
    // classifies a value nothing throws. Both are drift, and each direction catches one.
    expect([...MOUNTAYA_ERROR_NAMES].sort()).toEqual(family.map(([name]) => name).sort());
    expect([...MOUNTAYA_API_ERROR_NAMES].sort()).toEqual(
      family
        .filter(
          ([, Klass]) => Klass === MountayaApiError || Klass.prototype instanceof MountayaApiError,
        )
        .map(([name]) => name)
        .sort(),
    );
  });

  it.each(family)("classifies a %s this copy built", (_name, Klass) => {
    const error = new Klass("boom", 404, [], 30);

    expect(isMountayaError(error)).toBe(true);
    expect(isMountayaApiError(error)).toBe(error instanceof MountayaApiError);
  });

  it.each(family)("classifies a %s another copy built, by the name it declares", (name, Klass) => {
    // A package resolved once as ESM and once as CJS loads two class objects, and an error
    // thrown from one fails `instanceof` against the other. The name is data, so it survives.
    const api = Klass === MountayaApiError || Klass.prototype instanceof MountayaApiError;
    const error = foreign(name, 404, [], 30);

    // The control: another constructor built it, so `instanceof` here refuses it.
    expect(error).not.toBeInstanceOf(Klass);
    expect(isMountayaError(error)).toBe(true);
    expect(isMountayaApiError(error)).toBe(api);
  });

  it("answers for an API error from another copy, and narrows to what its class adds", () => {
    const entries = [{ extensions: { code: "CONFLICT" }, message: "taken" }];
    const error = foreign("MountayaConflictError", 409, entries);

    expect(error).not.toBeInstanceOf(MountayaConflictError);
    expect(isMountayaApiError(error)).toBe(true);
    expect(isMountayaError(error)).toBe(true);

    if (isMountayaApiError(error)) {
      expectTypeOf(error).toEqualTypeOf<MountayaApiError>();
      // Everything the narrowed type promises is there to read, whichever copy built it.
      expect(error.status).toBe(409);
      expect(error.errors).toEqual(entries);
      expect(error.code).toBe("CONFLICT");
      expect(error.hasCode("CONFLICT")).toBe(true);
      expect(error.hasCode("FORBIDDEN")).toBe(false);
    }
  });

  it("refuses an API error revived from JSON, which holds the data and none of what the class adds", () => {
    // Narrowed to the class, `code` would read undefined and `hasCode` would throw. Plain data
    // is read through its `errors` member, which is all of it that survives a serialization.
    const thrown = new MountayaConflictError("patchItinerary: 409 CONFLICT taken", 409, [
      { extensions: { code: "CONFLICT" }, message: "taken" },
    ]);
    const revived: unknown = JSON.parse(
      JSON.stringify({ ...thrown, message: thrown.message, name: thrown.name }),
    );

    expect(revived).toMatchObject({ errors: thrown.errors, name: thrown.name, status: 409 });
    expect(isMountayaApiError(revived)).toBe(false);
    // The base predicate promises a name and nothing more, and still answers for it.
    expect(isMountayaError(revived)).toBe(true);
  });

  it("refuses an API error whose entries are not objects, which no envelope yields", () => {
    for (const entries of [[null], ["refused"], [undefined], [42]]) {
      expect(
        isMountayaApiError(foreign("MountayaConflictError", 409, entries)),
        String(entries),
      ).toBe(false);
    }
  });

  it("refuses an API error's name without the status and entries an API error carries", () => {
    const hasCode = (): boolean => false;

    expect(isMountayaApiError(data("MountayaConflictError", { hasCode }))).toBe(false);
    expect(
      isMountayaApiError(data("MountayaConflictError", { errors: [], hasCode, status: "409" })),
    ).toBe(false);
    expect(
      isMountayaApiError(data("MountayaConflictError", { errors: {}, hasCode, status: 409 })),
    ).toBe(false);
    // The data alone, with no `hasCode` to call.
    expect(isMountayaApiError(data("MountayaConflictError", { errors: [], status: 409 }))).toBe(
      false,
    );
    // And a family error that is not an API error, whatever it carries beside its name.
    expect(
      isMountayaApiError(data("MountayaConnectionError", { errors: [], hasCode, status: 409 })),
    ).toBe(false);
  });

  it("refuses a value that declares no name of the family, whatever status it carries", () => {
    const outsiders: readonly unknown[] = [
      new Error("boom"),
      new TypeError("boom"),
      { errors: [], name: "TypeError", status: 409 },
      { errors: [], status: 500 },
      // The rendering family's own base, which extends `Error` and not this family's.
      data("MountayaElementsError"),
      // A class is not an error of the family, though its `name` is the class's.
      MountayaConflictError,
      "MountayaConflictError",
      null,
      undefined,
      409,
    ];

    for (const value of outsiders) {
      expect(isMountayaError(value), String(value)).toBe(false);
      expect(isMountayaApiError(value), String(value)).toBe(false);
    }
  });

  it("narrows to the family's base", () => {
    const error: unknown = new MountayaConnectionError("offline");

    if (isMountayaError(error)) {
      expectTypeOf(error).toEqualTypeOf<MountayaError>();
    }

    expect(isMountayaError(error)).toBe(true);
    expect(isMountayaApiError(error)).toBe(false);
  });
});

describe("every published error reports its own name", () => {
  /**
   * The whole family, read off the package barrel rather than listed.
   *
   * Derived because a hand-kept list narrows silently: an error class added to the barrel and
   * forgotten here ships with no check while the gate goes on passing over the ones it still
   * knows about. The barrel is also the surface a consumer sees, so anything reachable from it
   * is in scope by definition.
   */
  const published = Object.entries(sdk).flatMap(([name, value]) => {
    const isErrorClass =
      typeof value === "function" &&
      (value === Error || Object.prototype.isPrototypeOf.call(Error, value));

    // Cast rather than a type predicate: the barrel's entry type is the union of every
    // export, and a predicate narrowing to a constructor is not assignable to it.
    return isErrorClass
      ? [[name, value as unknown as new (...args: unknown[]) => Error] as const]
      : [];
  });

  it("covers the whole family", () => {
    // The derivation's own control. A filter that matched nothing would report every rule
    // below as holding while checking no class at all.
    expect(published.length).toBeGreaterThan(12);
    expect(published.map(([name]) => name)).toContain("MountayaNotFoundError");
  });

  it.each(published)("%s", (name, Klass) => {
    // Constructed with a permissive argument list: the shapes in this family take one, two,
    // three or four arguments, and every one of them ignores what it does not read.
    const error = new Klass("boom", 404, [], 30);

    // The claim that matters to a consumer, and the one `new.target.name` cannot make in a
    // minified bundle: the string identifies the class, whatever the bundler renamed it to.
    expect(error.name).toBe(name);

    // And the claim `name` alone cannot make: it is an OWN property, so it survives being
    // serialized, structured-cloned or sent to an error tracker, where a prototype-only `name`
    // would be dropped by all three.
    expect(Object.hasOwn(error, "name")).toBe(true);
  });

  it("reads no name off the constructor anywhere in the package", () => {
    // The source-level half, and the direct regression guard. `this.name = new.target.name`
    // is the spelling that reads correctly, passes every test in a development build, and is
    // wrong the moment a consumer minifies, so it is worth failing on the spelling itself
    // rather than only on its effect.
    //
    // Comments are stripped FIRST, and the order is the trap: the docblock on `MountayaError`
    // quotes the very spelling this rule forbids, in order to explain why. Matching the raw
    // file reports the explanation as the offence.
    const src = join(import.meta.dirname, "..");
    const code = sourceFiles(src).map((file) => ({
      file,
      source: readFileSync(file, "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/(^|[^:])\/\/.*$/gm, "$1"),
    }));

    // The strip's own control: it must leave the code behind, not just the comments' absence.
    // A stripper that ate the file would report a clean package having read nothing.
    expect(code.some(({ source }) => source.includes("class MountayaError extends Error"))).toBe(
      true,
    );

    const offenders = code
      .filter(({ source }) => /new\.target/.test(source))
      .map(({ file }) => relative(src, file));

    expect(offenders.sort()).toEqual([]);
  });
});

describe("the wording of a refusal about the agreement", () => {
  it("offers nothing to buy: no 402 or 403 names an upgrade, a plan, a subscription or a card", async () => {
    // An agreement is quoted to scope and changed with Mountaya, and the one billing detail a
    // caller supplies is the Data API's payment method, which the organization's billing settings
    // take. A message that tells a developer to upgrade or subscribe points at a flow that does
    // not exist.
    for (const [status, code] of [
      [402, "PAYMENT_REQUIRED"],
      [402, undefined],
      [403, "FORBIDDEN"],
    ] as const) {
      const error = await errorFromResponse(envelope(status, [{ code, message: "refused" }]), "op");

      expect(error.message, `${String(status)} ${String(code)}`).not.toMatch(
        /upgrade|subscribe|\bplan\b|\bcard\b/i,
      );
    }
  });

  it("does not choose a 402's remedy for the API: it names both, and defers to the message", async () => {
    // The status alone does not say whether the agreement or a payment method is missing, so a
    // 402 coded for neither still names both, and a 403 names no payment method at all.
    const billing = await errorFromResponse(
      envelope(402, [
        {
          code: "PAYMENT_REQUIRED",
          message: "No payment method is on file for this organization.",
        },
      ]),
      "search",
    );
    const forbidden = await errorFromResponse(
      envelope(403, [{ code: "FORBIDDEN", message: "refused" }]),
      "op",
    );

    expect(billing.message).toBe(
      "search: 402 PAYMENT_REQUIRED No payment method is on file for this organization. The API's message says which applies: a product of the organization's agreement is changed with Mountaya (https://mountaya.com/en/contact/), and a missing payment method is added, or an invoice still owed paid, in the organization's billing settings.",
    );
    expect(forbidden.message).not.toMatch(/payment method/i);
  });
});
