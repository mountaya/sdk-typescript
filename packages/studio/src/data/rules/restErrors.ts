import type { RestSchema } from "@mountaya/client";
import { MountayaElementsError } from "@mountaya/elements/errors";

import { lockHolderOf, memberOf } from "../../bus/rules/errors.js";

/** One code of the contract's error vocabulary, so a rename there fails the build here. */
type ErrorCode = NonNullable<RestSchema.HTTPError["extensions"]>["code"];

/**
 * CONFLICT is the code the Map Studio API stamps on a refusal of a write the resource's state
 * forbids. The two 409s that answer a request's `Idempotency-Key` carry codes of their own.
 */
const CONFLICT: ErrorCode = "CONFLICT";

/**
 * The code of the 409 saying the write a key was sent with was made, and its answer cannot be
 * given again: too large to keep whole, or a 5xx answered after the write.
 */
const ANSWER_UNAVAILABLE: ErrorCode = "IDEMPOTENCY_ANSWER_UNAVAILABLE";

/**
 * The code of the 409 saying the first request with the key is still running. The client asks
 * again itself, with the same key, for as long as the call's wait budget lasts, so one that
 * reaches a handler is a request whose outcome is not known yet.
 */
const KEY_IN_USE: ErrorCode = "IDEMPOTENCY_KEY_IN_USE";

/** The status a write made conditional on a version the resource has moved past answers. */
const PRECONDITION_FAILED_STATUS = 412;

/**
 * The name {@link RevisionConflictError} carries. That error marks a 409 from a
 * segment/itinerary write that names no lock holder, or a 412: the revision the client edited is
 * stale because a concurrent change (or the server's own neighbour cascade) advanced it, or the
 * write was made conditional on a version the itinerary has moved past. The caller refetches the
 * whole itinerary and surfaces the conflict rather than retrying blindly. A 409 naming a holder
 * is a held lock, which a refetch does not answer; it is never this error.
 */
const REVISION_CONFLICT_NAME = "RevisionConflictError";

export class RevisionConflictError extends MountayaElementsError {
  override readonly name: string = REVISION_CONFLICT_NAME;
}

/**
 * The name {@link SegmentDeleteNotEdgeError} carries. That error marks the 409 the backend
 * returns when a segment delete targets neither end of the chain: the chain's shape forbids it.
 * It is server-enforced (the chain may only shrink from an end), so the caller can keep the
 * segment, read the itinerary again and tell the user which segments are deletable instead of
 * treating it as a generic failure.
 */
const SEGMENT_DELETE_NOT_EDGE_NAME = "SegmentDeleteNotEdgeError";

export class SegmentDeleteNotEdgeError extends MountayaElementsError {
  override readonly name: string = SEGMENT_DELETE_NOT_EDGE_NAME;

  /**
   * The server's own sentence for the refusal, already in the reader's language, or undefined
   * where the failure carried none. It is what a surface renders; the message stays technical.
   */
  readonly detail: string | undefined;

  constructor(message: string, detail?: string, options?: ErrorOptions) {
    super(message, options);
    this.detail = detail;
  }
}

/**
 * errorName reads the `name` off a thrown value, structurally: no `instanceof`.
 *
 * Every classifier the tool bus reaches is written this way, and the reason generalizes
 * past the SDK: `instanceof` asks whether a value came from ONE constructor identity, which is
 * a stronger question than any caller here is actually asking. A handler that lives in another
 * package, a second copy of a module in a consumer's graph, a structured clone across a worker
 * boundary: each breaks the check while leaving the value intact, and none of them fails
 * loudly. The branch is simply skipped and a recoverable conflict degrades to a generic error.
 */
const errorName = (error: unknown): string | undefined => {
  if (typeof error !== "object" || error === null || !("name" in error)) {
    return undefined;
  }

  return typeof error.name === "string" ? error.name : undefined;
};

/**
 * isRevisionConflict recognises the lost-revision race above. Callers branch on this rather
 * than on the class, so the recovery (refetch the itinerary, surface the conflict) holds for a
 * handler in another package and for a second copy of this module alike.
 */
export const isRevisionConflict = (error: unknown): boolean =>
  errorName(error) === REVISION_CONFLICT_NAME;

/**
 * isSegmentDeleteNotEdge recognises the chain-shape refusal above, structurally, for the same
 * reason as {@link isRevisionConflict}.
 */
export const isSegmentDeleteNotEdge = (error: unknown): boolean =>
  errorName(error) === SEGMENT_DELETE_NOT_EDGE_NAME;

/**
 * One entry of the platform's error envelope, as narrowly as this seam reads it.
 *
 * Not the published `ErrorEntry`: what is being narrowed is an `unknown` that CAME from the
 * published class, and naming the published type here would be asserting the thing this
 * function exists to establish.
 */
interface FailureEntry {
  readonly extensions?: { readonly code?: unknown } | undefined;
  readonly message: string;
  readonly path?: readonly unknown[] | undefined;
}

const isFailureEntry = (value: unknown): value is FailureEntry =>
  typeof value === "object" &&
  value !== null &&
  "message" in value &&
  typeof value.message === "string";

/**
 * apiFailure reads the two fields a published API error carries that this seam branches on,
 * structurally, with no `instanceof`.
 *
 * The reason {@link errorName} gives, plus one specific to this class. `MountayaApiError` comes
 * from a PEER dependency, and a peer that resolves twice in a consumer's graph (a linked
 * checkout beside a published copy) gives two constructor identities for one shape.
 * `instanceof` then answers false for an error that is in every other respect the right one,
 * the branch below is skipped, and the editor stops recovering from a concurrent edit and starts
 * reporting it as a generic failure. Nothing fails loudly at any point.
 */
const apiFailure = (
  error: unknown,
): { readonly entries: readonly FailureEntry[]; readonly status: number } | undefined => {
  if (typeof error !== "object" || error === null || !("status" in error && "errors" in error)) {
    return undefined;
  }

  if (typeof error.status !== "number" || !Array.isArray(error.errors)) {
    return undefined;
  }

  return { entries: error.errors.filter(isFailureEntry), status: error.status };
};

/**
 * isAnswerUnavailable answers whether a write's failure says the write was MADE: the 409 coded
 * `IDEMPOTENCY_ANSWER_UNAVAILABLE`, whose answer alone the API cannot give again. Such a write is
 * never undone nor sent again; the resource is read again instead. Read structurally, as every
 * failure here is.
 */
export const isAnswerUnavailable = (error: unknown): boolean => {
  const failure = apiFailure(error);

  return failure?.status === 409 && failure.entries[0]?.extensions?.code === ANSWER_UNAVAILABLE;
};

/**
 * isKeyInUse answers whether a write's failure says its first request is still running: the 409
 * coded `IDEMPOTENCY_KEY_IN_USE` that outlived the client's own repeats under the same key. The
 * write may still be made, so it is never taken for one that failed, nor sent again under a new
 * key, which would make it twice.
 */
export const isKeyInUse = (error: unknown): boolean => {
  const failure = apiFailure(error);

  return failure?.status === 409 && failure.entries[0]?.extensions?.code === KEY_IN_USE;
};

/**
 * MadeAnswer is what a write the API made says of the answer it was first given, where that
 * answer cannot be given again: the `Location` of what it created and the `ETag` of the version
 * it left, each undefined where the 409 states none, as a write answered with a 5xx after it was
 * made does.
 */
interface MadeAnswer {
  /** The version of the resource the write left. */
  readonly etag?: string | undefined;
  /** The path of what the write created, relative to the API's host. */
  readonly location?: string | undefined;
}

/**
 * madeAnswerOf reads what a write's failure says of a write the API MADE
 * ({@link isAnswerUnavailable}), or answers undefined for any other failure.
 *
 * Read structurally off the error's `answer`, as the client's
 * `MountayaIdempotentAnswerUnavailableError` carries it, so a second copy of the client in a
 * consumer's graph reads the same. A member of any type but a non-empty string is no member.
 */
export const madeAnswerOf = (error: unknown): MadeAnswer | undefined => {
  if (!isAnswerUnavailable(error)) {
    return undefined;
  }

  const answer = memberOf(error, "answer");
  const etag = memberOf(answer, "etag");
  const location = memberOf(answer, "location");

  return {
    etag: typeof etag === "string" && etag !== "" ? etag : undefined,
    location: typeof location === "string" && location !== "" ? location : undefined,
  };
};

/**
 * createdIdOf reads the id of what a made create created off the `Location` its first answer
 * carried, the last segment of that path (`/v1/zones/<id>` answers the id), or answers undefined
 * where the answer named no `Location`. A query or a fragment is no part of the id.
 */
export const createdIdOf = (answer: MadeAnswer): string | undefined => {
  if (answer.location === undefined) {
    return undefined;
  }

  const [path = ""] = answer.location.split(/[?#]/, 1);
  const id = path.split("/").findLast((segment) => segment !== "");

  return id === undefined ? undefined : decodeURIComponent(id);
};

/**
 * reconcileMadeWrite runs a write and answers what it answers, or, where the API made the write
 * and cannot give its answer again ({@link isAnswerUnavailable}), what `made` reads instead.
 *
 * Such a write is never sent again under a new key, which would make it twice, nor reported as
 * a failure, which invites exactly that: the resource it wrote is read again, or, where nothing
 * names it, the caller says it was saved and reads its listings again. Every other failure, the
 * 409 saying the write's first request is still running among them ({@link isKeyInUse}), is
 * thrown as it came, and the bus answers that one as a write still being made.
 *
 * @param write - The write, sent once.
 * @param made - What the caller answers for a write the API made, from what its first answer
 *   said of itself.
 * @returns The write's answer, or the one `made` gives.
 */
export const reconcileMadeWrite = async <T>(
  write: () => Promise<T>,
  made: (answer: MadeAnswer) => Promise<T> | T,
): Promise<T> => {
  try {
    return await write();
  } catch (error) {
    const answer = madeAnswerOf(error);
    if (answer === undefined) {
      throw error;
    }

    return made(answer);
  }
};

/**
 * SegmentWrite names the segment write a failure came from, where one of its refusals means
 * something for that write alone. The delete is the one: the contract names two causes of its
 * 409, a held lock and the chain-shape refusal, while every other segment write's 409 naming no
 * holder is a write another one landed ahead of.
 */
type SegmentWrite = "delete";

/**
 * isChainShapeRefusal reports whether a delete's failure is the refusal a delete of an interior
 * segment meets: a 409 coded `CONFLICT` that names no lock holder. A 409 answering the request's
 * `Idempotency-Key` carries a code of its own, and is not it.
 */
const isChainShapeRefusal = (
  failure: { readonly entries: readonly FailureEntry[]; readonly status: number },
  error: unknown,
): boolean =>
  failure.status === 409 &&
  failure.entries[0]?.extensions?.code === CONFLICT &&
  lockHolderOf(error) === undefined;

/**
 * rethrowSegmentWriteError re-raises a segment-write failure as the structured error a
 * caller branches on.
 *
 * A typed API error carries the status and the envelope but not the two DOMAIN meanings
 * this seam adds: a 409 naming no lock holder, and a 412, is a stale revision the caller recovers
 * from by refetching the whole itinerary, and a delete's chain-shape refusal is one the caller answers
 * by telling the user which segments are deletable. Neither is distinguishable from a generic
 * failure by status alone, and losing them does not fail loudly: the editor simply stops
 * recovering from a concurrent edit and starts reporting it as an error.
 *
 * A 409 naming a lock holder (see {@link lockHolderOf}) is re-thrown untouched: the tool bus
 * classifies it `collab-locked` with the holder named, and a refetch would answer nothing about
 * who holds the segment.
 *
 * So is a 409 answering the request's `Idempotency-Key`, read before anything else: the write
 * was made and its answer cannot be given again ({@link isAnswerUnavailable}), or its first
 * request is still running ({@link isKeyInUse}). Neither lost a revision, and a caller that took
 * either for a lost revision would undo, and then repeat, a write the API holds.
 *
 * `write` names the write the failure came from, `"delete"` for a segment delete. The
 * contract answers a delete of an interior segment with a 409 coded `CONFLICT` naming no
 * holder, which only the delete can read as that refusal; the {@link SegmentDeleteNotEdgeError}
 * carries the entry's sentence as its `detail`. Each of the two domain errors carries the API
 * error as its `cause`, so the envelope, the status and the request it answered stay readable
 * behind the meaning.
 *
 * Anything else is re-thrown untouched: the error already carries the backend's own
 * sentence, and the tool bus classifies it (see codeForThrown).
 */
export const rethrowSegmentWriteError = (error: unknown, write?: SegmentWrite): never => {
  // The two 409s that answer the request's key rather than the write: a write that was made, and
  // one still being made. Neither is a revision the write lost, and reading either as one would
  // undo a write the API holds, so both are read first and re-thrown as they came.
  if (isAnswerUnavailable(error) || isKeyInUse(error)) {
    throw error;
  }

  const failure = apiFailure(error);
  if (failure !== undefined) {
    const message = error instanceof Error ? error.message : "";

    // Read ahead of the stale revision below, whose 409 it shares.
    if (write === "delete" && isChainShapeRefusal(failure, error)) {
      throw new SegmentDeleteNotEdgeError(message, failure.entries[0]?.message, { cause: error });
    }

    // A 412 is a version the write was made conditional on and the itinerary has moved past;
    // a 409 naming no holder is a revision the write lost to another. Both recover the same way.
    if (
      failure.status === PRECONDITION_FAILED_STATUS ||
      (failure.status === 409 && lockHolderOf(error) === undefined)
    ) {
      throw new RevisionConflictError(message, { cause: error });
    }
  }

  throw error;
};

/**
 * hasErrorCode asks whether a thrown API failure carries one stable machine-readable code.
 *
 * The structural twin of the published `MountayaApiError.hasCode`, and it exists for the same
 * reason {@link apiFailure} does: the method is only reachable through a constructor identity,
 * and a peer that resolves twice gives two of those for one shape. What is asked here is what
 * the envelope SAYS, which does not depend on which copy built it.
 *
 * @param error - Whatever was thrown.
 * @param code - The machine-readable code the envelope's entries are asked for.
 */
export const hasErrorCode = (error: unknown, code: string): boolean =>
  apiFailure(error)?.entries.some((entry) => entry.extensions?.code === code) ?? false;

/**
 * isPreconditionFailed answers whether a write was refused because it was made conditional on a
 * version the resource has moved past: a 412. Read structurally, as every failure here is, so an
 * API error of another bundle's copy of the client reads the same.
 */
export const isPreconditionFailed = (error: unknown): boolean =>
  apiFailure(error)?.status === PRECONDITION_FAILED_STATUS;
