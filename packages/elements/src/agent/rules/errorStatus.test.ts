import { describe, expect, test } from "vite-plus/test";

import { MountayaApiError, MountayaRateLimitError, MountayaServerError } from "@mountaya/client";

import { retryAfterMsOf, statusOf } from "./errorStatus.js";

describe("statusOf", () => {
  test("reads the status off an error the client raised for an answer", () => {
    expect(statusOf(new MountayaApiError("postAgentRun: 403", 403, []))).toBe(403);
  });

  test("reads it off an error of another copy of the client, which is no instance of this one", () => {
    // Two copies of the peer load two class objects, so the read cannot rest on `instanceof`.
    const foreign = Object.assign(new Error("postAgentRun: 409"), { status: 409 });

    expect(foreign).not.toBeInstanceOf(MountayaApiError);
    expect(statusOf(foreign)).toBe(409);
  });

  test.each([
    ["an error no answer produced", new TypeError("Failed to fetch")],
    ["a status that is not a number", { status: "403" }],
    ["a status that is absent", {}],
    ["null", null],
    ["undefined", undefined],
    ["a string", "403"],
    ["a number", 403],
  ])("answers undefined for %s", (_label, error) => {
    expect(statusOf(error)).toBeUndefined();
  });
});

describe("retryAfterMsOf", () => {
  test("reads the wait a 429 names, in milliseconds", () => {
    const refused = new MountayaRateLimitError("getItineraryEvents: 429", 429, [], {
      retryAfter: 30,
    });

    expect(retryAfterMsOf(refused)).toBe(30_000);
  });

  test("reads the wait a 503 names, in milliseconds", () => {
    // What the API answers a stream it cannot open for a moment: come back in a second.
    const unavailable = new MountayaServerError("getAgentRunEvents: 503", 503, [], {
      retryAfter: 1,
    });

    expect(retryAfterMsOf(unavailable)).toBe(1_000);
  });

  test("reads it off an error of another copy of the client", () => {
    expect(retryAfterMsOf(Object.assign(new Error("429"), { retryAfter: 2, status: 429 }))).toBe(
      2_000,
    );
  });

  test.each([
    ["a 429", 429],
    ["a 503", 503],
  ])(
    "reads a wait of zero seconds that %s names as a wait of no milliseconds",
    (_label, status) => {
      // SPEC §2: a `Retry-After` replaces the schedule whatever seconds it names, so `0` is a named
      // wait, and the draw above it is the whole wait, never the schedule's.
      expect(retryAfterMsOf({ retryAfter: 0, status })).toBe(0);
    },
  );

  test.each([
    ["a 429 naming no wait", { status: 429 }],
    ["a 429 naming a negative wait", { retryAfter: -1, status: 429 }],
    ["a 429 naming a wait that is no number", { retryAfter: "30", status: 429 }],
    ["a 429 naming an infinite wait", { retryAfter: Number.POSITIVE_INFINITY, status: 429 }],
    ["a 503 naming no wait", { status: 503 }],
    ["another status naming a wait", { retryAfter: 30, status: 504 }],
    ["an error no answer produced", new TypeError("Failed to fetch")],
    ["undefined", undefined],
  ])("answers undefined for %s", (_label, error) => {
    expect(retryAfterMsOf(error)).toBeUndefined();
  });
});
