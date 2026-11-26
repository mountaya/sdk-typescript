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
 * WAIT_NAMING_STATUSES are the answers whose `Retry-After` an engine waits out before it asks
 * again: 429, a limit that says when its window ends, and 503, the API unable to answer for a
 * moment and saying when to come back.
 */
const WAIT_NAMING_STATUSES: readonly number[] = [429, 503];

/**
 * retryAfterMsOf reads the wait a 429 or a 503 names, in milliseconds, off an error the client
 * raised for it, or undefined for any other error and for one that names no wait. A wait of zero
 * seconds is a wait it names, answered as 0, since SPEC §2 has a `Retry-After` replace the schedule
 * whatever seconds it names: the one waited is then the draw above it alone.
 *
 * The client carries `Retry-After` as the seconds of `retryAfter` on the error it raises for an
 * answer, a stream's refused open among them. Read structurally, as {@link statusOf} reads the
 * status and for the same reason. A reopen sooner than a 429's wait is refused again, and counted:
 * the open-streams bound that refuses a fourth tab of the same member answers the same until a
 * stream ends. A 503's is what the API asks of a reader while the events of a stream cannot be
 * reached, as while the store behind them fails over: a second, after which the stream opens
 * again from the last event read and nothing is missed.
 */
export const retryAfterMsOf = (error: unknown): number | undefined => {
  const status = statusOf(error);
  if (
    status === undefined ||
    !WAIT_NAMING_STATUSES.includes(status) ||
    typeof error !== "object" ||
    error === null
  ) {
    return undefined;
  }

  const seconds: unknown = "retryAfter" in error ? error.retryAfter : undefined;

  return typeof seconds === "number" && Number.isFinite(seconds) && seconds >= 0
    ? seconds * 1_000
    : undefined;
};
