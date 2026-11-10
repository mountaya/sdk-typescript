import type { ToolErrorCode, ToolResult } from "./types.js";

/**
 * Turning a thrown value into the structured failure a handler returns.
 *
 * The wire half of this is universal: every Mountaya API failure arrives as a
 * `MountayaApiError` carrying an HTTP status and a localized envelope, and the mapping from its
 * status, and from what its envelope names (a lock holder, a ceiling), to {@link ToolErrorCode}
 * is the same for every consumer. The application half is not: a host throws its own domain
 * errors, and only it knows what they mean. So the universal half ships here and the
 * application half arrives as {@link ThrownRecognizer}s.
 *
 * This module deliberately does not import `@mountaya/client`: matching on the error's SHAPE
 * rather than on a class keeps the package's "no client code in the bundle" rule intact, and
 * it means a consumer whose client is a different copy of the package (a duplicated install,
 * a monorepo link) still gets its errors classified. An `instanceof` across two copies
 * silently returns false, which would degrade every wire failure to "internal".
 */

/**
 * restStatusCodes maps the HTTP statuses an API error carries to the {@link ToolResult}
 * error code a consumer branches on. Only the statuses with a real consumer are mapped; any
 * other status (and any non-envelope throw) resolves to the "internal" catch-all via
 * {@link codeForThrown} returning undefined.
 *
 * A 400 is the API REFUSING the request on its own rules: a split too close to an endpoint,
 * a geometry the router cannot follow. That is an input problem the user can act on, so it
 * maps to "invalid-input" rather than falling through to "internal", which would read as a
 * bug in the application.
 *
 * A 402 is a product the agreement does not include and maps to "upgrade-required", and a 429 is
 * a rate limit spent and maps to "rate-limited". The 429 is the fallback for its status: a
 * refusal of a ceiling is a 429 too, and names itself by its entry's code, which
 * {@link codeForThrown} reads before this table.
 *
 * A 412 is a write made conditional on a version the resource has since moved past: the same
 * recovery as a lost revision, so it maps to "conflict" with it, and the caller reads the
 * resource again before it writes.
 *
 * A 504 is the API abandoning a request that outlived its budget. It maps to "timeout" rather
 * than "internal" so a surface can answer it with what would make the work smaller, which is
 * the only thing that helps: a plain retry re-runs the same request into the same budget. 502
 * and 503 fall through: those are a dependency being down, where retrying IS the answer.
 */
export const restStatusCodes: Readonly<Record<number, ToolErrorCode>> = {
  400: "invalid-input",
  402: "upgrade-required",
  403: "forbidden",
  404: "not-found",
  409: "conflict",
  412: "conflict",
  429: "rate-limited",
  504: "timeout",
};

/**
 * memberOf reads one member off a value that may not be an object, or undefined.
 *
 * Total: a getter or a proxy trap that throws reads as undefined, because every read here is of
 * a thrown value on the path that turns a throw into a result. The cast is the one structural
 * read this module makes at that boundary, and every caller narrows what it answers.
 */
export const memberOf = (value: unknown, member: string | number): unknown => {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }

  try {
    return (value as Record<string | number, unknown>)[member];
  } catch {
    return undefined;
  }
};

/**
 * statusOf reads the HTTP status an API envelope carries off a thrown value, structurally and
 * without naming its class, or undefined where the throw is no envelope.
 */
const statusOf = (error: unknown): number | undefined => {
  const status = memberOf(error, "status");

  return typeof status === "number" ? status : undefined;
};

/**
 * LIMIT_REACHED_CODE is the per-entry code the API stamps on a refusal of a ceiling, a 429 naming
 * no wait: the seats, the published itineraries or the published zones an agreement allows, the
 * itineraries a personal space keeps, or the invitations an organization may hold waiting.
 */
const LIMIT_REACHED_CODE = "LIMIT_REACHED";

/**
 * carriesEntryCode reports whether an API failure carries `code` on any entry of its envelope,
 * read off each entry's `extensions.code`, structurally and without naming its class.
 *
 * A throw with no numeric status is no API failure, and answers false whatever it carries. Total:
 * a list whose length or members cannot be read answers false.
 */
const carriesEntryCode = (error: unknown, code: string): boolean => {
  const entries = memberOf(error, "errors");
  if (statusOf(error) === undefined || !Array.isArray(entries)) {
    return false;
  }

  try {
    return entries.some(
      (entry: unknown) => memberOf(memberOf(entry, "extensions"), "code") === code,
    );
  } catch {
    return false;
  }
};

/**
 * LONGEST_CLIENT_WAIT_SECONDS is the longest `Retry-After` a client waits out itself, in seconds:
 * the per-minute window of every quota the API states, so a 429 naming that wait or a shorter one
 * is a rate rather than a ceiling.
 */
const LONGEST_CLIENT_WAIT_SECONDS = 60;

/**
 * namesALongWait reports whether a 429 names a wait longer than a client waits out itself, in its
 * `retryAfter` (the whole seconds of its `Retry-After`, which `MountayaRateLimitError` carries):
 * more than {@link LONGEST_CLIENT_WAIT_SECONDS}.
 *
 * Only the 429 refusing a spent daily bound or monthly allowance names one: the seconds until the
 * next day begins in UTC, or until the organization's next billing period begins. A wait of a
 * minute or less is a rate whatever sent it: a spent per-minute quota, a proxy's short 429, or the
 * last minute of a billing period, which a client waits out as it waits out any other.
 */
const namesALongWait = (error: unknown): boolean => {
  if (statusOf(error) !== 429) {
    return false;
  }

  const seconds = memberOf(error, "retryAfter");

  return typeof seconds === "number" && seconds > LONGEST_CLIENT_WAIT_SECONDS;
};

/**
 * isLimitReached reports whether an API failure refuses a ceiling rather than a product not held,
 * a role or a moment's rate: an entry carrying `LIMIT_REACHED`, read before the status as the
 * contract reads it, or a 429 naming a wait longer than a minute (see {@link namesALongWait}).
 */
const isLimitReached = (error: unknown): boolean =>
  carriesEntryCode(error, LIMIT_REACHED_CODE) || namesALongWait(error);

/**
 * lockHolderOf reads the member holding the edit lock a 409 was refused for, or undefined where
 * the throw names none.
 *
 * Several causes share a 409 and its `CONFLICT` code, and only the envelope's
 * `extensions.metadata` tells them apart: a write refused because a collaborator holds the
 * entity's lock names that member at `metadata.holder.id` (the contract's
 * `ResponseMetadataLockConflict`), a write refused because another resource already carries the
 * name names that resource, and a write refused because another write landed first names
 * nothing. `@mountaya/client` carries the metadata on the error as it arrived, and this reads it
 * structurally for the reason the module docblock gives. A holder that is not a non-empty string
 * is no holder.
 */
export const lockHolderOf = (error: unknown): string | undefined => {
  if (statusOf(error) !== 409) {
    return undefined;
  }

  const id = memberOf(memberOf(memberOf(error, "metadata"), "holder"), "id");

  return typeof id === "string" && id !== "" ? id : undefined;
};

/**
 * detailOf reads the sentence a failure carries for a reader: a domain error's own `detail`, or
 * the first entry of an API envelope, or undefined where the throw carries neither.
 *
 * A domain error states its own detail because it chose which entry names the refusal, as the
 * chain-shape refusal of a segment delete does; the envelope's first entry is the sentence for
 * every other API failure. A detail or an entry's message of any type but a string is no
 * sentence, and answers undefined.
 */
const detailOf = (error: unknown): string | undefined => {
  const own = memberOf(error, "detail");
  if (typeof own === "string") {
    return own;
  }

  if (statusOf(error) === undefined) {
    return undefined;
  }

  const first = memberOf(memberOf(memberOf(error, "errors"), 0), "message");

  return typeof first === "string" ? first : undefined;
};

/**
 * messageOf is a thrown value's sentence: an Error's message, or the value printed.
 *
 * Total, and always a string, because a throw is narrated on the path that must never throw
 * again and every step of the narration can: reading `message` can run a getter that throws,
 * `String` of an object with no prototype throws, and a message of another type than a string
 * throws at the template literal that interpolates it.
 */
export const messageOf = (error: unknown): string => {
  try {
    const message: unknown = error instanceof Error ? error.message : error;

    return typeof message === "string" ? message : String(message);
  } catch {
    return "a value that cannot be printed";
  }
};

/**
 * ThrownRecognizer classifies a thrown value a host knows about and this package does not:
 * its own domain errors. It returns undefined for anything it does not recognise, so
 * recognizers compose: each is asked in turn and the first answer wins.
 */
export type ThrownRecognizer = (error: unknown) => ToolErrorCode | undefined;

/**
 * recognizedCode asks each host recognizer in turn and answers the first code one gives, or
 * undefined when none recognises the throw.
 *
 * A recognizer is host code on the error path. One that throws ends the asking and answers
 * undefined, so the status table classifies the throw: the recognizers after it are not asked,
 * because a table half applied is not the host's table.
 */
const recognizedCode = (
  error: unknown,
  recognizers: readonly ThrownRecognizer[],
): ToolErrorCode | undefined => {
  try {
    for (const recognize of recognizers) {
      const code = recognize(error);
      if (code !== undefined) {
        return code;
      }
    }
  } catch {
    return undefined;
  }

  return undefined;
};

/**
 * codeForThrown classifies a thrown value into the machine-readable {@link ToolErrorCode} a
 * consumer branches on, or undefined when the throw is unclassified (the caller then falls
 * back to "internal").
 *
 * Total: it never throws, whatever was thrown and whatever a recognizer does. A member of the
 * thrown value that cannot be read reads as absent, and a recognizer that throws leaves the
 * status table to classify the throw, with no recognizer after it asked.
 *
 * Host recognizers are asked FIRST, and deliberately: a host's domain error is more specific
 * than the status it happens to travel with, so a revision conflict that arrives as a 409
 * should be classified by the host that knows it is a revision conflict rather than by the
 * generic status table.
 *
 * A 409 whose error carries `metadata.holder.id`, a non-empty string naming the member who holds
 * the entity's edit lock (the contract's `ResponseMetadataLockConflict`), answers
 * `"collab-locked"`, the code a lock-aware edit already answers when it finds the lock held
 * locally, so a host's `collab-locked` branch receives the server's lock refusals too.
 * `"conflict"` is any other 409: a stale revision, a name another resource already carries, or
 * one of the two answering the request's `Idempotency-Key`, which {@link failureFromThrown} tags
 * so a surface never reads a write being saved, or saved, as either of the others.
 *
 * A refusal of a ceiling answers `"limit-reached"`, read off what the API answers and never off
 * where it answers it:
 *
 * - an entry carrying the code `LIMIT_REACHED`, read before the status: the seats, the published
 *   itineraries or the published zones an agreement allows, the itineraries a personal space
 *   keeps and the invitations an organization may hold waiting, each a 429 naming no wait;
 * - a 429 whose `retryAfter` is longer than a minute: a daily bound or a monthly allowance spent,
 *   which names when it lifts. A 429 not coded `LIMIT_REACHED` naming no wait, or a wait of a
 *   minute or less, is a rate, `"rate-limited"`, which a moment's wait clears: a per-minute quota,
 *   a proxy's short 429, or the last minute of a billing period.
 *
 * So a 402 stays `"upgrade-required"`, a product the organization's agreement does not include,
 * and a 403 `"forbidden"`.
 */
export const codeForThrown = (
  error: unknown,
  recognizers: readonly ThrownRecognizer[] = [],
): ToolErrorCode | undefined => {
  const recognized = recognizedCode(error, recognizers);
  if (recognized !== undefined) {
    return recognized;
  }

  if (lockHolderOf(error) !== undefined) {
    return "collab-locked";
  }

  // The API names a ceiling on the refusal itself, so telling it from a moment's rate, which shares
  // its 429, is the contract's to state and this module's to read, for every host alike. Asked
  // before the status table, whose 429 is the fallback.
  if (isLimitReached(error)) {
    return "limit-reached";
  }

  const status = statusOf(error);

  return status === undefined ? undefined : restStatusCodes[status];
};

/**
 * WRITE_STILL_RUNNING opens the `error` of the refusal a write meets when its first request is
 * still running: the 409 coded `IDEMPOTENCY_KEY_IN_USE` that outlived the client's own repeats
 * under the same key. The write may still be made, so a surface says it is being saved rather
 * than asking for it again, which under a new key would make it twice.
 */
export const WRITE_STILL_RUNNING = "write still running";

/**
 * WRITE_MADE opens the `error` of the refusal a write meets when the API made it and cannot give
 * its answer again: the 409 coded `IDEMPOTENCY_ANSWER_UNAVAILABLE`. A studio verb reconciles it
 * as a landed write, so this is what reaches a reader only from a verb that does not, and it
 * says the write was saved rather than asking for it again.
 */
export const WRITE_MADE = "write made";

/**
 * VERSION_MOVED opens the `error` of the refusal a write meets when it was made conditional on a
 * version the resource has since moved past: a 412. Somebody changed the resource since the
 * studio read it, so a surface says it changed rather than naming a field the reader could
 * correct, a taken name above all, which no other name would get past.
 */
export const VERSION_MOVED = "version moved";

/**
 * keyedWriteOf reads which of the two 409s answering a request's `Idempotency-Key` a throw is,
 * by its first entry's code, structurally: {@link WRITE_STILL_RUNNING}, {@link WRITE_MADE}, or
 * undefined for any other throw.
 */
const keyedWriteOf = (error: unknown): string | undefined => {
  if (statusOf(error) !== 409) {
    return undefined;
  }

  const code = memberOf(memberOf(memberOf(memberOf(error, "errors"), 0), "extensions"), "code");
  if (code === "IDEMPOTENCY_KEY_IN_USE") {
    return WRITE_STILL_RUNNING;
  }

  return code === "IDEMPOTENCY_ANSWER_UNAVAILABLE" ? WRITE_MADE : undefined;
};

/**
 * conflictTagOf reads the tag a `conflict` failure's `error` opens with: a keyed write's
 * ({@link keyedWriteOf}), {@link VERSION_MOVED} for a 412, or undefined for any other conflict,
 * a name another resource carries among them.
 */
const conflictTagOf = (error: unknown): string | undefined =>
  keyedWriteOf(error) ?? (statusOf(error) === 412 ? VERSION_MOVED : undefined);

/**
 * failureFromThrown builds the structured {@link ToolResult} a handler (or the bus catch
 * boundary) returns for a thrown value: the classified code when {@link codeForThrown}
 * recognises the throw, "internal" otherwise, and the thrown Error's message (or its String
 * form) as the human-readable error. It is the single seam that turns a throw into the
 * documented "handlers never throw" structured result, so the catch path and a handler's own
 * fallback produce one shape.
 *
 * Total: it never throws, and `error` is always a string. A message that cannot be read or
 * printed reads `a value that cannot be printed`, and a message of another type is printed.
 *
 * `detail` is the sentence the throw carries for a reader: a domain error's own `detail`,
 * otherwise an API envelope's FIRST entry, and undefined where neither is a string. The API
 * already resolved that sentence into the viewer's language and it names the actual refusal,
 * which no client-side per-code copy can reproduce. `error` is the technical string analytics
 * and an agent read, except for a lock refusal: classified `"collab-locked"` with a holder named
 * at `metadata.holder.id`, it is `collab-locked: <holderId>`, the tagged form a lock-aware edit
 * returns, so a host resolves the holder's name the same way whichever side refused. The two
 * 409s answering the request's `Idempotency-Key` are `conflict`s whose `error` opens with
 * {@link WRITE_STILL_RUNNING} or {@link WRITE_MADE}, so a surface tells a write that is being
 * saved, or was, from a name another resource carries, and never asks for it again; the 412 of a
 * conditional write opens with {@link VERSION_MOVED}, so it reads as a change since the reader
 * opened the resource and never as a taken name.
 */
export const failureFromThrown = (
  error: unknown,
  recognizers: readonly ThrownRecognizer[] = [],
): Extract<ToolResult, { ok: false }> => {
  const code = codeForThrown(error, recognizers) ?? "internal";
  const holderId = code === "collab-locked" ? lockHolderOf(error) : undefined;
  const keyed = code === "conflict" ? conflictTagOf(error) : undefined;

  return {
    code,
    detail: detailOf(error),
    error:
      holderId !== undefined
        ? `${code}: ${holderId}`
        : keyed !== undefined
          ? `${keyed}: ${messageOf(error)}`
          : messageOf(error),
    ok: false,
  };
};
