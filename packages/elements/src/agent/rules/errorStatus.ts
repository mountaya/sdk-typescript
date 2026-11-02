/**
 * statusOf reads the HTTP status off an error the client raised for an answer, or undefined for
 * an error no answer produced: a connection that failed, a fault in a host seam, a value that
 * is no object.
 *
 * It reads the member structurally and never with `instanceof`. The error is thrown by
 * `@mountaya/client`, which is a peer of this package and of every consumer of it. A tree that
 * resolves two copies of that peer (an ESM and a CJS build, a linked checkout beside an
 * installed one) loads two class objects, and an error thrown through one fails `instanceof`
 * against the other. Every branch on the class then takes its fallback without a word: a member
 * with no access reads a generic failure, and a stream answered 503 is given up on. A numeric
 * `status` is the one fact both copies agree on.
 *
 * It is the one reader of that member in this package: the run engine judges a failed open and a
 * failed start by it, the conversation's fault handling reads a start's refusal through it, and
 * the collaboration session tells an edit signal refused for want of the write role by it.
 */
export const statusOf = (error: unknown): number | undefined => {
  if (typeof error !== "object" || error === null || !("status" in error)) {
    return undefined;
  }

  const status: unknown = error.status;

  return typeof status === "number" ? status : undefined;
};

/**
 * retryAfterMsOf reads the wait a 429 names, in milliseconds, off an error the client raised for
 * it, or undefined for any other error and for a 429 that names none.
 *
 * The client carries `Retry-After` as the seconds of `retryAfter` on the error it raises for a 429,
 * a stream's refused open among them. Read structurally, as {@link statusOf} reads the status and
 * for the same reason. A reopen sooner than it is refused again, and counted: the open-streams
 * bound that refuses a fourth tab of the same member answers the same until a stream ends.
 */
export const retryAfterMsOf = (error: unknown): number | undefined => {
  if (statusOf(error) !== 429 || typeof error !== "object" || error === null) {
    return undefined;
  }

  const seconds: unknown = "retryAfter" in error ? error.retryAfter : undefined;

  return typeof seconds === "number" && Number.isFinite(seconds) && seconds > 0
    ? seconds * 1_000
    : undefined;
};
