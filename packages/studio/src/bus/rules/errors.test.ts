import { describe, expect, test } from "vite-plus/test";

import {
  type ErrorEntry,
  errorForStatus,
  MountayaApiError,
  MountayaPreconditionFailedError,
  MountayaRateLimitError,
  type RestSchema,
} from "@mountaya/client";

import { SegmentDeleteNotEdgeError } from "../../data/rules/restErrors.js";
import { collabLockedError } from "../../edit/handlers/editLock.js";
import { codeForThrown, failureFromThrown } from "./errors.js";

/** The member a lock refusal names, as the contract's example writes one. */
const HOLDER_ID = "8f14e45f-ceea-467a-9575-3f1b1a2d9c47";

/**
 * The metadata a write refused for a held lock carries, typed by the contract, so a rename of
 * `holder` or of its `id` there fails this suite's type-check rather than every lock refusal
 * quietly reading as a stale revision.
 */
const lockMetadata: RestSchema.ResponseMetadataLockConflict = { holder: { id: HOLDER_ID } };

/** The one entry both 409 causes share: the status and the code do not tell them apart. */
const conflictEntry: ErrorEntry = {
  extensions: { code: "CONFLICT" },
  message: "The segment could not be saved.",
};

/** A 409 refused because a collaborator holds the entity's lock. */
const lockConflict = (): MountayaApiError =>
  new MountayaApiError(
    "patchItinerarySegment: 409 The segment could not be saved.",
    409,
    [conflictEntry],
    { metadata: lockMetadata },
  );

/** A 409 refused because another write landed first, which names nothing. */
const staleRevision = (): MountayaApiError =>
  new MountayaApiError("patchItinerarySegment: 409 The segment could not be saved.", 409, [
    conflictEntry,
  ]);

test("a 409 naming a lock holder answers collab-locked, with the holder tagged as a lock edit does", () => {
  const failure = failureFromThrown(lockConflict());

  expect(failure.code).toBe("collab-locked");
  expect(failure.error).toBe(`collab-locked: ${HOLDER_ID}`);
  // The same tagged form a lock-aware editBegin returns, so a host's collab-locked branch reads
  // a server refusal and a local one alike.
  expect(collabLockedError(HOLDER_ID)).toMatchObject({ code: failure.code, error: failure.error });
  // The API's own sentence still rides as the detail a surface renders.
  expect(failure.detail).toBe(conflictEntry.message);
  expect(codeForThrown(lockConflict())).toBe("collab-locked");
});

test("a 409 naming no holder stays a conflict, with the error's own message", () => {
  const failure = failureFromThrown(staleRevision());

  expect(failure.code).toBe("conflict");
  expect(failure.error).toBe(staleRevision().message);
});

test("a 412 is a conflict: a write made on a version the resource has moved past", () => {
  // The same recovery as a lost revision: the caller reads the resource again before it
  // writes, so the code a surface branches on is the one a 409 with no holder answers.
  const stale = errorForStatus("patchCollection: 412", 412, [
    { extensions: { code: "PRECONDITION_FAILED" }, message: "The collection changed." },
  ]);

  expect(codeForThrown(stale)).toBe("conflict");
  expect(failureFromThrown(stale)).toMatchObject({ code: "conflict" });
});

test("a 409 whose metadata names something other than a holder stays a conflict", () => {
  // A name already taken names the resource holding the name, not a member holding a lock.
  const nameTaken = new MountayaApiError("postItinerary: 409", 409, [conflictEntry], {
    metadata: { itinerary: { id: "itin-2" } },
  });

  expect(codeForThrown(nameTaken)).toBe("conflict");
  expect(failureFromThrown(nameTaken).error).toBe("postItinerary: 409");
});

test("a holder on any status other than 409 is not read as a lock", () => {
  const forbidden = new MountayaApiError("patchItinerarySegment: 403", 403, [], {
    metadata: lockMetadata,
  });

  expect(codeForThrown(forbidden)).toBe("forbidden");
  expect(failureFromThrown(forbidden).error).toBe("patchItinerarySegment: 403");
});

test("a holder that is not a non-empty string is no holder at all", () => {
  for (const metadata of [
    { holder: { id: "" } },
    { holder: { id: 42 } },
    { holder: null },
    { holder: "user-2" },
  ]) {
    const refused = new MountayaApiError("patchItinerarySegment: 409", 409, [], { metadata });

    expect(codeForThrown(refused), JSON.stringify(metadata)).toBe("conflict");
  }
});

test("a host recognizer is asked before the lock is read", () => {
  // A host's domain error is more specific than the envelope it travels with.
  expect(codeForThrown(lockConflict(), [() => "forbidden"])).toBe("forbidden");
  expect(failureFromThrown(lockConflict(), [() => "forbidden"]).error).toBe(lockConflict().message);
});

test("a lock refusal from a second copy of the client classifies the same", () => {
  // Read structurally: a peer resolved twice gives two constructors for one shape.
  const foreign = Object.assign(new Error("patchItinerarySegment: 409"), {
    errors: [],
    metadata: { holder: { id: HOLDER_ID } },
    name: "MountayaApiError",
    status: 409,
  });

  expect(failureFromThrown(foreign)).toMatchObject({
    code: "collab-locked",
    error: `collab-locked: ${HOLDER_ID}`,
  });
});

test("a domain error keeps the detail it carries through the bus", () => {
  // The chain-shape refusal carries the server's sentence as its own `detail` and no envelope:
  // a surface renders that sentence, and a failure built without it falls back to generic copy.
  const refusal = new SegmentDeleteNotEdgeError(
    "deleteItinerarySegment: 400 Only the first or last segment of an itinerary can be deleted",
    "Only the first or last segment of an itinerary can be deleted",
  );

  expect(failureFromThrown(refusal, [() => "invalid-input"])).toEqual({
    code: "invalid-input",
    detail: "Only the first or last segment of an itinerary can be deleted",
    error: refusal.message,
    ok: false,
  });
});

test("an API envelope's first sentence is still the detail when the throw carries no detail", () => {
  const refused = new MountayaApiError("postItinerarySegmentSplit: 400", 400, [
    { message: "The split point is too close to the start or the end of the segment." },
  ]);

  expect(failureFromThrown(refused).detail).toBe(
    "The split point is too close to the start or the end of the segment.",
  );
});

test("a detail that is not a string is no detail", () => {
  const odd = Object.assign(new Error("boom"), { detail: 42 });

  expect(failureFromThrown(odd).detail).toBeUndefined();
});

/** An Error whose `message` getter throws: the one read every narration of a throw makes. */
const unreadableError = (): Error =>
  Object.defineProperty(new Error(), "message", {
    get: () => {
      throw new Error("the message cannot be read");
    },
  });

/** A recognizer with a defect of its own: host code on the path that must not throw. */
const faultyRecognizer = (): never => {
  throw new Error("the recognizer has a bug");
};

test("a thrown Error whose message cannot be read still answers a failure", () => {
  expect(failureFromThrown(unreadableError())).toEqual({
    code: "internal",
    detail: undefined,
    error: "a value that cannot be printed",
    ok: false,
  });
});

test("a thrown object with no prototype still answers a failure", () => {
  // `String()` throws for an object that has no `toString` to call.
  expect(failureFromThrown(Object.create(null))).toEqual({
    code: "internal",
    detail: undefined,
    error: "a value that cannot be printed",
    ok: false,
  });
});

test("a message that is not a string is printed, so `error` is always a sentence", () => {
  const odd = Object.defineProperty(new Error(), "message", { value: Symbol("unprintable") });

  expect(failureFromThrown(odd).error).toBe("Symbol(unprintable)");
  expect(failureFromThrown(Object.assign(new Error(), { message: 42 })).error).toBe("42");
});

test("an envelope entry whose message is not a string gives no detail", () => {
  const refused = Object.assign(new Error("conflict"), {
    errors: [{ code: "CONFLICT", message: Symbol("unprintable") }],
    status: 409,
  });

  expect(failureFromThrown(refused)).toEqual({
    code: "conflict",
    detail: undefined,
    error: "conflict",
    ok: false,
  });
});

test("a recognizer that throws leaves the status table to classify the throw", () => {
  const notFound = Object.assign(new Error("not found"), { errors: [], status: 404 });

  expect(codeForThrown(notFound, [faultyRecognizer])).toBe("not-found");
  expect(failureFromThrown(notFound, [faultyRecognizer])).toMatchObject({
    code: "not-found",
    error: "not found",
  });
  // No recognizer is asked once one has thrown: a table half applied is not the host's table.
  expect(codeForThrown(notFound, [faultyRecognizer, () => "forbidden"])).toBe("not-found");
});

test("a thrown value whose members cannot be read is unclassified, and answers internal", () => {
  const hostile = new Proxy(
    {},
    {
      get: () => {
        throw new Error("no member can be read");
      },
    },
  );

  expect(codeForThrown(hostile)).toBeUndefined();
  expect(failureFromThrown(hostile)).toMatchObject({ code: "internal", ok: false });
});

/** The entry the API answers a ceiling with: its sentence, and the code that names it. */
const limitEntry: ErrorEntry = {
  extensions: { code: "LIMIT_REACHED" },
  message: "The organization has published as many itineraries as its agreement allows.",
  path: ["request", "params", "itinerary_id"],
};

/** The entry of a 402 refusing a product the organization does not hold. */
const productEntry: ErrorEntry = {
  extensions: { code: "PAYMENT_REQUIRED" },
  message: "Map Studio is not part of this organization's agreement.",
};

/** The entry every 429 carries, whichever limit refused it. */
const rateEntry: ErrorEntry = {
  extensions: { code: "TOO_MANY_REQUESTS" },
  message: "Too many requests.",
};

/** The seconds a spent monthly allowance names: eleven days until the next billing period. */
const UNTIL_NEXT_PERIOD = 11 * 24 * 60 * 60;

describe("a refusal of a ceiling", () => {
  test("a 429 whose entry carries LIMIT_REACHED and names no wait answers limit-reached, with the API's sentence", () => {
    // Every ceiling is a 429 naming no wait: the seats and the published itineraries an agreement
    // allows, the itineraries a personal space keeps. The class is the 429's.
    const refused = errorForStatus("postItineraryPublication: 429", 429, [limitEntry]);

    expect(refused).toBeInstanceOf(MountayaRateLimitError);
    expect(codeForThrown(refused)).toBe("limit-reached");
    expect(failureFromThrown(refused)).toEqual({
      code: "limit-reached",
      detail: limitEntry.message,
      error: "postItineraryPublication: 429",
      ok: false,
    });
  });

  test("a ceiling is told from a rate by its code, never by the wait it lacks", () => {
    // A 429 naming no wait is a per-minute rate unless its entry names a ceiling.
    const personal = errorForStatus("postItinerary: 429", 429, [
      { extensions: { code: "LIMIT_REACHED" }, message: "Your personal space is full." },
    ]);
    const rate = errorForStatus("postItinerary: 429", 429, [rateEntry]);

    expect(codeForThrown(personal)).toBe("limit-reached");
    expect(codeForThrown(rate)).toBe("rate-limited");
  });

  test("the code is read on any entry of the envelope, not on the first alone", () => {
    const refused = errorForStatus("postOrganizationInvitation: 429", 429, [rateEntry, limitEntry]);

    expect(codeForThrown(refused)).toBe("limit-reached");
  });

  test("a 402 and a 403 each keep their status's own code", () => {
    // A ceiling is never a 402 or a 403: the first is a product not held, the second a role.
    expect(codeForThrown(errorForStatus("postItinerary: 402", 402, [productEntry]))).toBe(
      "upgrade-required",
    );
    expect(
      codeForThrown(
        errorForStatus("postItinerary: 403", 403, [
          { extensions: { code: "FORBIDDEN" }, message: "Your role reads only." },
        ]),
      ),
    ).toBe("forbidden");
  });

  test("a plain 402 stays upgrade-required, wherever the API answered it", () => {
    // A product not held is the 402 a ceiling is told apart from, and the field an entry is
    // about says nothing about which of the two it is.
    const atAField = errorForStatus("postOrganizationMembers: 402", 402, [
      { ...productEntry, path: ["request", "body", "invitations"] },
    ]);

    expect(codeForThrown(errorForStatus("postItinerary: 402", 402, [productEntry]))).toBe(
      "upgrade-required",
    );
    expect(codeForThrown(errorForStatus("postItinerary: 402", 402))).toBe("upgrade-required");
    expect(codeForThrown(atAField)).toBe("upgrade-required");
  });

  test("LIMIT_REACHED written anywhere but an entry's code is not read", () => {
    const refused = errorForStatus("postItinerary: 429 LIMIT_REACHED", 429, [
      { message: "LIMIT_REACHED", path: ["request", "body", "LIMIT_REACHED"] },
      { extensions: { code: "limit_reached" }, message: "A code of another spelling." },
    ]);

    expect(codeForThrown(refused)).toBe("rate-limited");
  });

  test("a 429 naming a wait longer than a minute answers limit-reached: the daily bound or monthly allowance, which names when it lifts", () => {
    const refused = errorForStatus("getItineraries: 429", 429, [rateEntry], {
      retryAfter: UNTIL_NEXT_PERIOD,
    });

    expect(refused).toBeInstanceOf(MountayaRateLimitError);
    expect(codeForThrown(refused)).toBe("limit-reached");
    expect(failureFromThrown(refused).code).toBe("limit-reached");
    // The shortest wait a client does not take itself.
    expect(
      codeForThrown(errorForStatus("getItineraries: 429", 429, [rateEntry], { retryAfter: 61 })),
    ).toBe("limit-reached");
  });

  test("a 429 naming no wait stays rate-limited: the per-minute quota, which a moment clears", () => {
    expect(codeForThrown(errorForStatus("getItineraries: 429", 429, [rateEntry]))).toBe(
      "rate-limited",
    );
    // A wait of zero is a period already over, and a wait that is no number is no wait at all.
    expect(
      codeForThrown(errorForStatus("getItineraries: 429", 429, [rateEntry], { retryAfter: 0 })),
    ).toBe("rate-limited");
    expect(
      codeForThrown(
        Object.assign(new Error("429"), { errors: [], retryAfter: "3600", status: 429 }),
      ),
    ).toBe("rate-limited");
    expect(
      codeForThrown(Object.assign(new Error("429"), { errors: [], retryAfter: -5, status: 429 })),
    ).toBe("rate-limited");
  });

  test("a 429 naming a wait of a minute or less stays rate-limited: a client waits it out itself", () => {
    // A proxy's short 429, and the last minute of a billing period, are both a moment's wait.
    expect(
      codeForThrown(errorForStatus("getItineraries: 429", 429, [rateEntry], { retryAfter: 5 })),
    ).toBe("rate-limited");
    expect(
      codeForThrown(errorForStatus("getItineraries: 429", 429, [rateEntry], { retryAfter: 60 })),
    ).toBe("rate-limited");
    expect(
      failureFromThrown(errorForStatus("getItineraries: 429", 429, [rateEntry], { retryAfter: 60 }))
        .code,
    ).toBe("rate-limited");
  });

  test("a wait on any status but a 429 is not read as an allowance", () => {
    const paymentWithWait = Object.assign(new Error("402"), {
      errors: [productEntry],
      retryAfter: UNTIL_NEXT_PERIOD,
      status: 402,
    });

    expect(codeForThrown(paymentWithWait)).toBe("upgrade-required");
  });

  test("a ceiling from a second copy of the client classifies the same", () => {
    // Read structurally: a peer resolved twice gives two constructors for one shape.
    const foreignLimit = Object.assign(new Error("postItineraryPublication: 429"), {
      errors: [limitEntry],
      name: "MountayaRateLimitError",
      status: 429,
    });
    const foreignAllowance = Object.assign(new Error("getItineraries: 429"), {
      errors: [rateEntry],
      name: "MountayaRateLimitError",
      retryAfter: UNTIL_NEXT_PERIOD,
      status: 429,
    });

    expect(codeForThrown(foreignLimit)).toBe("limit-reached");
    expect(codeForThrown(foreignAllowance)).toBe("limit-reached");
  });

  test("a throw with no status is no API failure, whatever its entries carry", () => {
    const unanswered = Object.assign(new Error("not sent"), { errors: [limitEntry] });

    expect(codeForThrown(unanswered)).toBeUndefined();
  });

  test("a host recognizer is still asked before the ceiling is read", () => {
    const refused = errorForStatus("postItineraryPublication: 429", 429, [limitEntry]);

    expect(codeForThrown(refused, [() => "forbidden"])).toBe("forbidden");
  });

  test("entries that cannot be read leave the status table to classify the throw", () => {
    const unreadable = new Proxy([limitEntry], {
      get: (target, member, receiver) => {
        if (member === "length") {
          throw new Error("the entries cannot be counted");
        }

        return Reflect.get(target, member, receiver);
      },
    });
    const refused = Object.assign(new Error("429"), { errors: unreadable, status: 429 });

    expect(codeForThrown(refused)).toBe("rate-limited");
  });
});

/** A 409 answering the request's Idempotency-Key with `code`, as the client raises it. */
const keyAnswer = (code: "IDEMPOTENCY_ANSWER_UNAVAILABLE" | "IDEMPOTENCY_KEY_IN_USE") =>
  new MountayaApiError(`postZone: 409 ${code}`, 409, [
    { extensions: { code }, message: "The key answered." },
  ]);

test.each([
  ["IDEMPOTENCY_KEY_IN_USE", "write still running"],
  ["IDEMPOTENCY_ANSWER_UNAVAILABLE", "write made"],
] as const)("a 409 coded %s is a conflict whose error opens with the %s tag", (code, tag) => {
  // Neither is a name another resource carries nor a lost revision: the write is being made, or
  // was, and a surface that read it as either would ask for it again, under a new key.
  const failure = failureFromThrown(keyAnswer(code));

  expect(failure).toEqual({
    code: "conflict",
    detail: "The key answered.",
    error: `${tag}: postZone: 409 ${code}`,
    ok: false,
  });
});

test("a 409 coded CONFLICT carries no keyed-write tag", () => {
  expect(failureFromThrown(staleRevision()).error).toBe(
    "patchItinerarySegment: 409 The segment could not be saved.",
  );
});

test("a keyed code on another status, or classified otherwise by a host, carries no tag", () => {
  const onAnotherStatus = new MountayaApiError("postZone: 400", 400, [
    { extensions: { code: "IDEMPOTENCY_KEY_IN_USE" }, message: "Odd." },
  ]);

  expect(failureFromThrown(onAnotherStatus).error).toBe("postZone: 400");
  expect(failureFromThrown(keyAnswer("IDEMPOTENCY_KEY_IN_USE"), [() => "timeout"]).error).toBe(
    "postZone: 409 IDEMPOTENCY_KEY_IN_USE",
  );
});

test("a 412 is a conflict whose error opens with the version-moved tag", () => {
  // The write was made conditional on a version the resource has moved past: no field of a form
  // is wrong, and a surface that read it as a taken name would send the reader after a name.
  const failure = failureFromThrown(
    new MountayaPreconditionFailedError("patchCollection: 412", 412, [
      { extensions: { code: "PRECONDITION_FAILED" }, message: "The collection changed." },
    ]),
  );

  expect(failure).toEqual({
    code: "conflict",
    detail: "The collection changed.",
    error: "version moved: patchCollection: 412",
    ok: false,
  });
});

test("a 412 a host classifies otherwise carries no version-moved tag", () => {
  const refused = new MountayaPreconditionFailedError("patchCollection: 412", 412, []);

  expect(failureFromThrown(refused, [() => "invalid-input"]).error).toBe("patchCollection: 412");
});
