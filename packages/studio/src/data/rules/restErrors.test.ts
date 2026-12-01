import { expect, test } from "vite-plus/test";

import {
  MountayaApiError,
  MountayaIdempotencyKeyInUseError,
  MountayaIdempotentAnswerUnavailableError,
  type RestSchema,
} from "@mountaya/client";

import {
  createdIdOf,
  isAnswerUnavailable,
  isKeyInUse,
  isPreconditionFailed,
  isRevisionConflict,
  isSegmentDeleteNotEdge,
  madeAnswerOf,
  RevisionConflictError,
  reconcileMadeWrite,
  rethrowSegmentWriteError,
  SegmentDeleteNotEdgeError,
} from "./restErrors.js";

/**
 * apiError builds the typed error a segment write fails with, so a test can drive
 * rethrowSegmentWriteError through each branch without a Response.
 *
 * The message mirrors how the client composes one: the operation, the status, then the
 * envelope's first sentence. That last part is not decoration: the backend resolves it
 * in the caller's language, and the domain errors this seam raises carry it forward as
 * the only text that tells the user what to do differently.
 */
const apiError = (status: number, errors: MountayaApiError["errors"] = []) => {
  const detail = errors[0]?.message;

  return new MountayaApiError(
    detail === undefined ? `updateSegment: ${status}` : `updateSegment: ${status} ${detail}`,
    status,
    errors,
  );
};

/** rethrow returns the error rethrowSegmentWriteError raised, whatever its class. */
const rethrow = (error: unknown): unknown => {
  try {
    rethrowSegmentWriteError(error);
  } catch (thrown) {
    return thrown;
  }

  throw new Error("rethrowSegmentWriteError must always throw");
};

test("rethrowSegmentWriteError raises RevisionConflictError on a 409 that names no lock holder", () => {
  // The editor answers this one by refetching the whole itinerary. Collapsed into a
  // generic failure it would report a concurrent edit as an error instead of recovering.
  expect(rethrow(apiError(409))).toBeInstanceOf(RevisionConflictError);
  expect(rethrowDelete(apiError(409))).toBeInstanceOf(RevisionConflictError);
});

test("rethrowSegmentWriteError raises RevisionConflictError on a 412: a version the itinerary moved past", () => {
  // A write made conditional on a version the itinerary has since left recovers as a lost
  // revision does: the editor reads the itinerary again and says the change did not take.
  const stale = apiError(412, [
    { extensions: { code: "PRECONDITION_FAILED" }, message: "The itinerary changed." },
  ]);

  expect(rethrow(stale)).toBeInstanceOf(RevisionConflictError);
  expect(rethrow(stale)).toMatchObject({ cause: stale });
  expect(rethrowDelete(apiError(412))).toBeInstanceOf(RevisionConflictError);
});

test("isPreconditionFailed answers for a 412 and for nothing else, read structurally", () => {
  expect(isPreconditionFailed(apiError(412))).toBe(true);
  // Another copy of the client's error class answers the same, as every failure here is read.
  expect(isPreconditionFailed(Object.assign(new Error("412"), { errors: [], status: 412 }))).toBe(
    true,
  );
  expect(isPreconditionFailed(apiError(409))).toBe(false);
  expect(isPreconditionFailed(new RevisionConflictError("stale"))).toBe(false);
  expect(isPreconditionFailed({ status: 412 })).toBe(false);
  expect(isPreconditionFailed(undefined)).toBe(false);
});

test("a stale revision keeps the API error as its cause, as the delete's refusal does", () => {
  // The API error holds the envelope, the status and the request the server answered. A log or
  // a host's reporter reads them off the cause, since the domain error states the meaning alone.
  const conflict = apiError(409, [
    { extensions: { code: "CONFLICT" }, message: "The itinerary changed since it was read." },
  ]);
  const refusal = apiError(409, [
    { extensions: { code: "CONFLICT" }, message: NOT_AN_EDGE_SENTENCE },
  ]);

  const stale = rethrow(conflict);
  const notAnEdge = rethrowDelete(refusal);

  expect(stale).toBeInstanceOf(RevisionConflictError);
  expect(stale instanceof Error ? stale.cause : undefined).toBe(conflict);
  expect(rethrow(apiError(412))).toHaveProperty("cause");
  // The control: the refusal read ahead of it in the module.
  expect(notAnEdge).toBeInstanceOf(SegmentDeleteNotEdgeError);
  expect(notAnEdge instanceof Error ? notAnEdge.cause : undefined).toBe(refusal);
});

/** The metadata a write refused for a held lock carries, typed by the contract. */
const lockMetadata: RestSchema.ResponseMetadataLockConflict = {
  holder: { id: "8f14e45f-ceea-467a-9575-3f1b1a2d9c47" },
};

/** A 409 refused because a collaborator holds the segment's lock. */
const lockConflict = (): MountayaApiError =>
  new MountayaApiError(
    "deleteItinerarySegment: 409",
    409,
    [{ extensions: { code: "CONFLICT" }, message: "Another member is editing this segment." }],
    { metadata: lockMetadata },
  );

test("a 409 naming a lock holder is re-thrown as itself, never as a stale revision", () => {
  // A delete's only 409 is a lock, and refetching the itinerary answers nothing about it: the
  // bus classifies the untouched error as collab-locked, holder named, instead.
  const locked = lockConflict();

  expect(rethrowDelete(locked)).toBe(locked);
  expect(rethrow(locked)).toBe(locked);
  expect(isRevisionConflict(rethrowDelete(locked))).toBe(false);
});

/**
 * The refusal a delete of an interior segment meets, exactly as the API sends it: a 409 whose one
 * entry carries `CONFLICT` and the server's own sentence, naming no lock holder, since the chain's
 * shape forbids the delete and no member holds anything.
 */
const NOT_AN_EDGE_SENTENCE = "Only the first or last segment of an itinerary can be deleted";

/** rethrowDelete returns what the delete's rethrow raised for a thrown value. */
const rethrowDelete = (error: unknown): unknown => {
  try {
    rethrowSegmentWriteError(error, "delete");
  } catch (thrown) {
    return thrown;
  }

  throw new Error("rethrowSegmentWriteError must always throw");
};

test("a delete's 409 coded CONFLICT naming no holder is the chain-shape refusal, keeping the server's sentence", () => {
  const thrown = rethrowDelete(
    apiError(409, [{ extensions: { code: "CONFLICT" }, message: NOT_AN_EDGE_SENTENCE }]),
  );

  expect(thrown).toBeInstanceOf(SegmentDeleteNotEdgeError);
  // The sentence is already in the reader's language and names the rule, so it rides as the
  // detail a surface renders, not only inside the technical message.
  expect((thrown as SegmentDeleteNotEdgeError).detail).toBe(NOT_AN_EDGE_SENTENCE);
  expect((thrown as Error).message).toContain(NOT_AN_EDGE_SENTENCE);
});

test("a delete's 400 is no chain-shape refusal, whatever it names", () => {
  // A malformed segment id is refused on the request's own path, and saying "only an end may be
  // deleted" about it would send the reader after the wrong fix.
  const malformed = apiError(400, [
    {
      extensions: { code: "VALIDATION_FAILED" },
      message: "The segment id is not a UUID.",
      path: ["request", "params", "segment_id"],
    },
  ]);

  expect(rethrowDelete(malformed)).toBe(malformed);
});

test("a 409 answering the write's Idempotency-Key is re-thrown as it came, on every write", () => {
  // The key's own 409s carry a code of their own and name no holder: the write was made, or is
  // still being made. Neither is a chain-shape refusal, and neither a lost revision, which a
  // caller would undo and repeat.
  for (const code of ["IDEMPOTENCY_KEY_IN_USE", "IDEMPOTENCY_ANSWER_UNAVAILABLE"]) {
    const failure = apiError(409, [{ extensions: { code }, message: "m" }]);

    expect(rethrowDelete(failure), code).toBe(failure);
    expect(rethrow(failure), code).toBe(failure);
  }
});

test("the key's two 409s are told apart by their code, and from every other failure", () => {
  const unavailable = apiError(409, [
    { extensions: { code: "IDEMPOTENCY_ANSWER_UNAVAILABLE" }, message: "m" },
  ]);
  const inUse = apiError(409, [{ extensions: { code: "IDEMPOTENCY_KEY_IN_USE" }, message: "m" }]);

  expect(isAnswerUnavailable(unavailable)).toBe(true);
  expect(isKeyInUse(unavailable)).toBe(false);
  expect(isKeyInUse(inUse)).toBe(true);
  expect(isAnswerUnavailable(inUse)).toBe(false);

  // Another status carrying the code, another 409, and a throw that is no API failure.
  for (const other of [
    apiError(400, [{ extensions: { code: "IDEMPOTENCY_ANSWER_UNAVAILABLE" }, message: "m" }]),
    apiError(409, [{ extensions: { code: "CONFLICT" }, message: "m" }]),
    new Error("IDEMPOTENCY_KEY_IN_USE"),
    undefined,
  ]) {
    expect(isAnswerUnavailable(other)).toBe(false);
    expect(isKeyInUse(other)).toBe(false);
  }
});

test("another write's 409 coded CONFLICT naming no holder is a stale revision, never the delete's refusal", () => {
  // A merge the chain as the API holds it forbids was offered on a chain read before it
  // changed: the itinerary is read again.
  const merge = apiError(409, [
    {
      extensions: { code: "CONFLICT" },
      message: "This segment has no following segment to merge into.",
    },
  ]);

  expect(rethrow(merge)).toBeInstanceOf(RevisionConflictError);
});

test("another write's pathless VALIDATION_FAILED stays the typed API error", () => {
  // A merge, a split and a mode change each refuse on the chain's rules with the same shape, and
  // each of those sentences is the one the reader needs; none of them is a delete.
  const merge = apiError(400, [
    {
      extensions: { code: "VALIDATION_FAILED" },
      message: "This segment has no following segment to merge into.",
    },
  ]);

  expect(rethrow(merge)).toBe(merge);
});

test("rethrowSegmentWriteError leaves an unrelated 400 as the typed API error", () => {
  // A split too close to an endpoint is a 400 with its own sentence, which the tool bus
  // already classifies as invalid-input and lifts onto the result. Rewrapping it here
  // would replace the backend's copy with this seam's guess.
  const thrown = rethrow(
    apiError(400, [
      { message: "The split point is too close to the start or the end of the segment." },
    ]),
  );

  expect(thrown).toBeInstanceOf(MountayaApiError);
  expect(thrown).not.toBeInstanceOf(SegmentDeleteNotEdgeError);
});

test("rethrowSegmentWriteError passes through any other status untouched", () => {
  const forbidden = apiError(403, [{ message: "You cannot edit this itinerary." }]);

  expect(rethrow(forbidden)).toBe(forbidden);
});

test("rethrowSegmentWriteError passes through a throw that is not an API error", () => {
  // A network fault or an abort arrives as something else entirely; it is not a domain
  // refusal and must reach the caller as itself.
  const network = new Error("network down");

  expect(rethrow(network)).toBe(network);
  expect(rethrow("a bare string")).toBe("a bare string");
});

/**
 * The two recognizers are STRUCTURAL, and these assertions are what makes that claim mean
 * something rather than being a spelling of `instanceof`.
 *
 * The failure they exist for is silent by construction. When a handler that branches on one
 * of these lives in another package, or a consumer's graph resolves a second copy of this
 * module, an `instanceof` goes false against a value that is otherwise intact. Nothing throws.
 * The recovery branch is skipped, and a conflict the editor knows how to recover from starts
 * reporting as a generic error. So the second test in each pair below is the real one: a value
 * carrying the right name but NOT built by the constructor here must still be recognised.
 */

test("isRevisionConflict recognises the error this module throws", () => {
  expect(isRevisionConflict(new RevisionConflictError("stale"))).toBe(true);
});

test("isRevisionConflict recognises a conflict raised by a second copy of this module", () => {
  // A structural stand-in for the same class loaded twice: same shape, different identity.
  // `instanceof` answers false here, which is the bug.
  const fromAnotherCopy = Object.assign(new Error("stale"), { name: "RevisionConflictError" });

  expect(isRevisionConflict(fromAnotherCopy)).toBe(true);
  expect(fromAnotherCopy instanceof RevisionConflictError).toBe(false);
});

test("isSegmentDeleteNotEdge recognises the error this module throws", () => {
  expect(isSegmentDeleteNotEdge(new SegmentDeleteNotEdgeError("not an edge"))).toBe(true);
});

test("isSegmentDeleteNotEdge recognises a refusal raised by a second copy of this module", () => {
  const fromAnotherCopy = Object.assign(new Error("not an edge"), {
    name: "SegmentDeleteNotEdgeError",
  });

  expect(isSegmentDeleteNotEdge(fromAnotherCopy)).toBe(true);
  expect(fromAnotherCopy instanceof SegmentDeleteNotEdgeError).toBe(false);
});

test("neither recognizer claims an unrelated throw", () => {
  for (const value of [
    new Error("network down"),
    apiError(500, [{ message: "boom" }]),
    "a bare string",
    null,
    undefined,
    { name: 42 },
  ]) {
    expect(isRevisionConflict(value)).toBe(false);
    expect(isSegmentDeleteNotEdge(value)).toBe(false);
  }
});

test("the two recognizers do not answer for each other", () => {
  expect(isSegmentDeleteNotEdge(new RevisionConflictError("stale"))).toBe(false);
  expect(isRevisionConflict(new SegmentDeleteNotEdgeError("not an edge"))).toBe(false);
});

test("a foreign copy of the API error class is classified the same as the local one", () => {
  // The failure the structural read exists for. `@mountaya/client` is a PEER, so a consumer
  // with a linked checkout beside a published copy has two `MountayaApiError` constructors for
  // one shape, and an `instanceof` against either answers false for the other. The branch is
  // then skipped silently: the editor stops recovering from a concurrent edit and starts
  // reporting it as a generic failure.
  //
  // This stand-in is that second copy: the same fields, a different constructor.
  class ForeignApiError extends Error {
    readonly errors: { message: string }[] = [];
    readonly status: number;

    constructor(status: number, message: string) {
      super(message);
      this.name = "MountayaApiError";
      this.status = status;
    }
  }

  expect(() => rethrowSegmentWriteError(new ForeignApiError(409, "stale"))).toThrow(
    RevisionConflictError,
  );
});

test("a value that is not an API failure at all is re-thrown untouched", () => {
  // The reciprocal of the case above: reading structurally must not turn every object with a
  // `status` into a revision conflict. A plain Error and a fetch-shaped object both pass
  // through, so the recovery path stays scoped to what the platform actually sent.
  const plain = new Error("network down");

  expect(() => rethrowSegmentWriteError(plain)).toThrow(plain);
  expect(() => rethrowSegmentWriteError({ status: 409 })).toThrow();
  expect(() => rethrowSegmentWriteError({ status: 409 })).not.toThrow(RevisionConflictError);
});

/** A 409 saying the write was made, its first answer described by `metadata`, as the client raises it. */
const madeError = (metadata?: Readonly<Record<string, unknown>>) =>
  new MountayaIdempotentAnswerUnavailableError(
    "postZone: 409 IDEMPOTENCY_ANSWER_UNAVAILABLE",
    409,
    [{ extensions: { code: "IDEMPOTENCY_ANSWER_UNAVAILABLE" }, message: "Made." }],
    metadata === undefined ? {} : { metadata },
  );

/** A 409 saying the write's first request is still running, as the client raises it. */
const runningError = () =>
  new MountayaIdempotencyKeyInUseError("postZone: 409 IDEMPOTENCY_KEY_IN_USE", 409, [
    { extensions: { code: "IDEMPOTENCY_KEY_IN_USE" }, message: "Still running." },
  ]);

test("madeAnswerOf reads the Location and the ETag a made write's first answer carried", () => {
  expect(
    madeAnswerOf(madeError({ etag: '"r3"', location: "/v1/zones/zone-9", status: 201 })),
  ).toEqual({ etag: '"r3"', location: "/v1/zones/zone-9" });
  // A 5xx answered after the write names neither.
  expect(madeAnswerOf(madeError({ status: 504 }))).toEqual({
    etag: undefined,
    location: undefined,
  });
  // A member of another type, or an empty one, is no member.
  expect(madeAnswerOf(madeError({ etag: 3, location: "" }))).toEqual({
    etag: undefined,
    location: undefined,
  });
});

test("madeAnswerOf answers nothing for a failure that made no write", () => {
  expect(madeAnswerOf(runningError())).toBeUndefined();
  expect(
    madeAnswerOf(apiError(409, [{ extensions: { code: "CONFLICT" }, message: "Taken." }])),
  ).toBe(undefined);
  expect(madeAnswerOf(new Error("network"))).toBeUndefined();
});

test.each([
  ["/v1/zones/zone-9", "zone-9"],
  ["/v1/collections/col%201/", "col 1"],
  ["/v1/itineraries/itin-4?surface=draft", "itin-4"],
  ["/v1/itineraries/itin-4#top", "itin-4"],
])("createdIdOf reads %s as the id %s", (location, id) => {
  expect(createdIdOf({ location })).toBe(id);
});

test("createdIdOf names nothing where the answer carried no Location", () => {
  expect(createdIdOf({})).toBeUndefined();
  expect(createdIdOf({ location: "/" })).toBeUndefined();
});

test("reconcileMadeWrite answers the write's own answer where it answered", async () => {
  await expect(
    reconcileMadeWrite(
      async () => "answered",
      () => "read again",
    ),
  ).resolves.toBe("answered");
});

test("reconcileMadeWrite answers what the caller reads for a write the API made, and sends it once", async () => {
  let sent = 0;
  const seen: unknown[] = [];

  const answer = await reconcileMadeWrite(
    async () => {
      sent += 1;
      throw madeError({ location: "/v1/zones/zone-9", status: 201 });
    },
    (made) => {
      seen.push(made);

      return "read again";
    },
  );

  expect(answer).toBe("read again");
  expect(sent).toBe(1);
  expect(seen).toEqual([{ etag: undefined, location: "/v1/zones/zone-9" }]);
});

test("reconcileMadeWrite throws a write still running, and every other failure, as it came", async () => {
  const running = runningError();
  const taken = apiError(409, [{ extensions: { code: "CONFLICT" }, message: "Taken." }]);
  const made = () => "never asked";

  await expect(
    reconcileMadeWrite(async () => {
      throw running;
    }, made),
  ).rejects.toBe(running);
  await expect(
    reconcileMadeWrite(async () => {
      throw taken;
    }, made),
  ).rejects.toBe(taken);
});
