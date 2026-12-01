/**
 * The error family as a caller meets it: thrown out of a real response, carrying what the
 * platform said.
 *
 * The status ladder itself is settled elsewhere: the conformance suite runs it against the
 * contract's golden fixtures, which is what holds every language's SDK to one mapping. What a
 * fixture cannot carry is the plumbing around it: a body read off a `Response`, a header
 * parsed into a number, a code read out of an entry rather than off the status, and the
 * multi-entry envelope a validation failure actually sends.
 *
 * The 402 split is the one with a user-visible consequence and it is the reason 402 is more
 * than one class. A missing subscription, a missing card and a limit of the agreement are three
 * different answers, and a reader a host sends to the wrong one is stuck there with nothing to
 * act on. The rule matches on the per-entry CODE and never on the bare status, so a 402 carrying
 * no code at all is the agreement's gate and must not open a card prompt.
 *
 * A mapping table is no response, so each class is driven here as a real status off a real
 * socket.
 */

import { expect, test } from "vite-plus/test";

import {
  errorForStatus,
  isMountayaApiError,
  isMountayaError,
  Mountaya,
  MountayaApiError,
  MountayaConnectionError,
  MountayaRateLimitError,
  PAYMENT_REQUIRED_CODE,
} from "@mountaya/client";

import { failure, type ScriptedErrorEntry } from "./scripts.js";
import { always, type ScriptedResponse, startScriptedServer } from "./server.js";

/**
 * raise drives one scripted failure through a real read and hands back what was thrown.
 *
 * Retrying is turned off rather than left at the default, because two of these statuses are
 * retryable and the suite is about the class a caller receives rather than about how many
 * attempts preceded it: the ladder has its own file.
 */
const raise = async (
  status: number,
  entries: readonly ScriptedErrorEntry[],
  headers: Readonly<Record<string, string>> = {},
): Promise<unknown> => {
  const server = await startScriptedServer(always(failure(status, entries, headers)));

  try {
    const client = new Mountaya({
      baseUrls: { rest: server.baseUrl },
      credential: { publishableKey: "pk_test_errors" },
      retry: { maxRetries: 0 },
    });

    return await client.studio.itineraries.getItineraries().then(
      () => undefined,
      (error: unknown) => error,
    );
  } finally {
    await server.close();
  }
};

/**
 * raiseScripted drives one scripted answer, whatever it is, through a real read and hands back
 * what was thrown.
 */
const raiseScripted = async (response: ScriptedResponse): Promise<unknown> => {
  const server = await startScriptedServer(always(response));

  try {
    const client = new Mountaya({
      baseUrls: { rest: server.baseUrl },
      credential: { publishableKey: "pk_test_errors" },
      retry: { maxRetries: 0 },
    });

    return await client.studio.itineraries.getItineraries().then(
      () => undefined,
      (error: unknown) => error,
    );
  } finally {
    await server.close();
  }
};

/**
 * raiseUnanswered makes one read of a server that is gone, so no answer comes back to it, and
 * hands back what was thrown.
 */
const raiseUnanswered = async (): Promise<unknown> => {
  const server = await startScriptedServer(always({ status: 200, text: "{}" }));
  await server.close();

  const client = new Mountaya({
    baseUrls: { rest: server.baseUrl },
    credential: { publishableKey: "pk_test_errors" },
    retry: { maxRetries: 0 },
  });

  return await client.studio.itineraries.getItineraries().then(
    () => undefined,
    (error: unknown) => error,
  );
};

/** The class name, which is the property that survives a consumer's minifier. */
const classOf = (thrown: unknown): string =>
  thrown instanceof Error ? thrown.name : `(not an error: ${typeof thrown})`;

test("every 402 lands on the billing class, whatever its entry carries", async () => {
  const billingDetails = await raise(402, [
    { code: PAYMENT_REQUIRED_CODE, message: "the organization has no payment method on file" },
  ]);
  const notHeld = await raise(402, [
    { code: PAYMENT_REQUIRED_CODE, message: "the organization does not hold Map Studio" },
  ]);
  const arrangement = await raise(402, [{ message: "the agreement's cap is reached" }]);

  // Each is answered by changing the agreement or its billing details, so a caller branches on
  // one class and reads the message for which.
  expect([classOf(billingDetails), classOf(notHeld), classOf(arrangement)]).toEqual([
    "MountayaBillingError",
    "MountayaBillingError",
    "MountayaBillingError",
  ]);
});

test("a 429 carries the platform's Retry-After to the caller in seconds", async () => {
  const thrown = await raise(429, [{ code: "TOO_MANY_REQUESTS", message: "quota exhausted" }], {
    "Retry-After": "42",
  });

  expect(thrown).toBeInstanceOf(MountayaRateLimitError);
  // The quota is per organization AND per surface, so a caller that hit this on tiles has
  // learned nothing about its headroom on data: the seconds are the only thing it can act on.
  expect((thrown as MountayaRateLimitError).retryAfter).toBe(42);
});

test("a multi-entry validation envelope reports its classifying code and answers for every entry it holds", async () => {
  const thrown = await raise(400, [
    { code: "VALIDATION_FAILED", message: "name must not be empty", path: ["name"] },
    { code: "BAD_REQUEST", message: "activity is unknown", path: ["segments", 2, "activity"] },
  ]);

  expect(thrown).toBeInstanceOf(MountayaApiError);
  const error = thrown as MountayaApiError;

  // `code` is the first entry's, which is the classification for the response as a whole, and
  // `hasCode` is how a caller asks about the rest without walking the array itself.
  expect(error.code).toBe("VALIDATION_FAILED");
  expect(error.hasCode("BAD_REQUEST")).toBe(true);
  expect(error.hasCode("CONFLICT")).toBe(false);
  // The index stays a number, because it is the most specific thing the platform can say about
  // a rejected request and a string would discard it.
  expect(error.errors.map((entry) => entry.path)).toEqual([["name"], ["segments", 2, "activity"]]);
  expect(error.status).toBe(400);
});

test("the statuses with one class each arrive as that class off a real response", async () => {
  const seen: Record<string, string> = {};
  for (const status of [405, 409, 413, 404, 403, 401]) {
    seen[String(status)] = classOf(await raise(status, [{ message: "refused" }]));
  }

  // A 404 says the resource is wrong and a 405 says the verb is; a caller that folded them
  // together would retry a correct path with the same wrong method forever.
  expect(seen).toEqual({
    "401": "MountayaAuthenticationError",
    "403": "MountayaForbiddenError",
    "404": "MountayaNotFoundError",
    "405": "MountayaMethodNotAllowedError",
    "409": "MountayaConflictError",
    "413": "MountayaPayloadTooLargeError",
  });
});

test("a 403 says its code and what to check, in the message a log line carries", async () => {
  // An error tracker and a console show the message and nothing else. "403" alone leaves a
  // reader to guess which of three refusals it was, and what to do about it.
  const thrown = await raise(403, [{ code: "FORBIDDEN", message: "Access is forbidden" }]);

  expect((thrown as MountayaApiError).message).toMatch(
    /^getItineraries: 403 FORBIDDEN Access is forbidden\. Check that the key carries the scope/,
  );
});

test("a bodiless 502 from a proxy still gets its class", async () => {
  const server = await startScriptedServer(always({ status: 502, text: "" }));

  try {
    const client = new Mountaya({
      baseUrls: { rest: server.baseUrl },
      credential: { publishableKey: "pk_test_errors" },
      retry: { baseDelayMs: 0, maxDelayMs: 0, maxRetries: 0 },
    });
    const thrown: unknown = await client.studio.itineraries.getItineraries().then(
      () => undefined,
      (error: unknown) => error,
    );

    // A proxy failing in front of the platform sends no envelope at all, and it is still a real
    // error that still deserves its class, and a message naming the call and the status.
    expect(classOf(thrown)).toBe("MountayaServerError");
    expect((thrown as MountayaApiError).message).toContain("getItineraries: 502");
  } finally {
    await server.close();
  }
});

test("errorForStatus classifies for a caller holding a status and no body to read", () => {
  // A `text/event-stream` open is that caller: the body is the stream it did not get. It is
  // split out of the response classifier rather than copied, so the two cannot disagree about
  // which class a 402 is, which a second, bespoke class beside the family would guarantee.
  const opened = errorForStatus("collab stream: 403", 403);

  expect(opened.name).toBe("MountayaForbiddenError");
  expect(opened.status).toBe(403);
  expect(opened.errors).toEqual([]);
});

test("a 402 is one class whatever its entries, and its code is its first entry's", async () => {
  // The status alone decides the class: every 402 is answered by changing the agreement or its
  // billing details, so no entry, first or not, moves it to another class. `code` reports the
  // first entry as sent, and `hasCode` still answers for the rest.
  const entries: readonly ScriptedErrorEntry[] = [
    { code: PAYMENT_REQUIRED_CODE, message: "the agreement's cap is reached" },
    { code: "FORBIDDEN", message: "the key does not reach the scope" },
  ];

  for (const order of [entries, [...entries].reverse()]) {
    const thrown = await raise(402, order);

    expect(classOf(thrown)).toBe("MountayaBillingError");
    expect(thrown).toHaveProperty("code", order[0]?.code);
    expect(isMountayaApiError(thrown) && thrown.hasCode(PAYMENT_REQUIRED_CODE)).toBe(true);
    expect(isMountayaApiError(thrown) && thrown.hasCode("FORBIDDEN")).toBe(true);
  }
});

test("a 409 carries the envelope's metadata, naming the member holding a lock", async () => {
  // Two 409s share a status and a code: one refused by a collaborator's lock, which names the
  // holder, and one refused because another write landed first, which names nothing.
  const envelope = (metadata?: unknown): ScriptedResponse => ({
    headers: { "Content-Type": "application/json" },
    status: 409,
    text: JSON.stringify({
      errors: [{ extensions: { code: "CONFLICT" }, message: "refused" }],
      ...(metadata === undefined ? {} : { extensions: { metadata } }),
    }),
  });

  const locked = await raiseScripted(envelope({ holder: { id: "member_2" } }));
  const lostRace = await raiseScripted(envelope());

  expect(isMountayaApiError(locked)).toBe(true);
  expect((locked as MountayaApiError).metadata).toEqual({ holder: { id: "member_2" } });
  expect((lostRace as MountayaApiError).metadata).toBeUndefined();
});

test("the structural predicates classify what a call throws, the failures no answer came with included", async () => {
  const answered = await raise(404, [{ code: "NOT_FOUND", message: "gone" }]);
  const undecodable = await raiseScripted({
    headers: { "Content-Type": "text/html" },
    status: 200,
    text: "<html><body>Sign in to the network</body></html>",
  });
  const unanswered = await raiseUnanswered();

  expect([isMountayaError(answered), isMountayaApiError(answered)]).toEqual([true, true]);
  // A captive portal's page in place of the API's JSON is an answer all the same: it arrives as
  // the base API error, with its status, rather than as the runtime's parse error.
  expect([isMountayaError(undecodable), isMountayaApiError(undecodable)]).toEqual([true, true]);
  expect(classOf(undecodable)).toBe("MountayaApiError");
  expect((undecodable as MountayaApiError).status).toBe(200);
  // A read no answer came back to is the network's failure, and no API error.
  expect([isMountayaError(unanswered), isMountayaApiError(unanswered)]).toEqual([true, false]);
  expect(unanswered).toBeInstanceOf(MountayaConnectionError);
});
