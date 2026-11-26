/**
 * Verifying a webhook delivery, and reading the event it carries.
 *
 * Mountaya signs every delivery with the endpoint's secret and sends the signature in the
 * `Mountaya-Signature` header, `t=<unix seconds>,v1=<signature>`, with one `v1` for each secret in
 * force: two while a rotated secret overlaps its successor. Each `v1` is the lowercase hexadecimal
 * HMAC-SHA256 of `<t>.<body>`, keyed by the secret's UTF-8 bytes, `whsk_` included, where
 * `<body>` is the request body exactly as it arrived. The rule is the contract's, and its cases are
 * the signature vectors `mountaya/schemas` publishes beside its bundle, in
 * openapi/api/webhooks/signature-vectors.json.
 *
 * The order is part of the rule: the header is read first, then the signature, then the time. `t`
 * is inside what is signed, so it is compared with the clock only once a signature vouches for it,
 * and a forged delivery is refused for its signature whatever time it claims.
 *
 * The clock is the receiver's: the machine's wall clock, read once the signature verifies, unless
 * the caller states the instant as `now`. A rule whose answer moves with the wall clock is one no
 * test can pin, so a receiver's tests and the conformance suite state the instant, and a receiver
 * that keeps a clock of its own hands it.
 *
 * The MAC is computed with Web Crypto, which Node, the browsers, workers and edge runtimes provide,
 * and which answers a promise. The comparison is this module's own and reads every character of
 * every `v1` whatever the first difference, so the time it takes says nothing about how much of a
 * forged signature was right.
 */

import { decodeRestSchema, decodeSchemaInstants } from "../../core/rules/decode.js";
import {
  describeType,
  MountayaConfigurationError,
  MountayaError,
  refuseOption,
} from "../../core/rules/errors.js";
import type { WebhookEvent } from "./webhookEvent.js";

/** The name refusals give the call they refuse. */
const CONTEXT = "constructWebhookEvent";

/** The seconds a delivery's timestamp may stand from the receiver's clock, either way, by default. */
const DEFAULT_TOLERANCE_SECONDS = 300;

/** The prefix of every endpoint's signing secret, which the MAC is keyed with as well. */
const SECRET_PREFIX = "whsk_";

/** A timestamp of the header: whole seconds, in digits alone. */
const wholeSeconds = /^\d+$/;

/** The last Unix second an instant is written for, 9999-12-31T23:59:59Z, the end of a 4-digit year. */
const LATEST_WRITTEN_SECONDS = 253_402_300_799;

/**
 * signedAt writes the instant a header's `t` names, or the `t` itself past the year 9999, where an
 * instant has no 4-digit year to write and, past the year 275760, the runtime's date throws.
 */
const signedAt = (timestamp: number): string =>
  timestamp <= LATEST_WRITTEN_SECONDS ? new Date(timestamp * 1000).toISOString() : `t=${timestamp}`;

/**
 * WebhookSignatureFailure is why {@link constructWebhookEvent} refused a delivery, as
 * {@link MountayaWebhookSignatureError} carries it:
 *
 * - `missing-header`: the request carries no `Mountaya-Signature` header, or an empty one.
 * - `malformed-header`: the header is not `t=<unix seconds>,v1=<signature>`. It holds no `t` or
 *   more than one, a `t` that is not whole seconds, or no `v1`.
 * - `signature`: no `v1` is the signature of this body under this secret. The body was changed on
 *   the way, the secret is another endpoint's or one rotated away, or the delivery is not
 *   Mountaya's.
 * - `timestamp`: the signature verifies and `t` stands further from the receiver's clock than the
 *   tolerance, either way: a delivery replayed later, or a clock that is wrong.
 */
export type WebhookSignatureFailure =
  | "malformed-header"
  | "missing-header"
  | "signature"
  | "timestamp";

/**
 * MountayaWebhookSignatureError is a webhook delivery {@link constructWebhookEvent} cannot trust:
 * a signature header missing or malformed, a signature no `v1` matches, or a timestamp outside
 * the tolerance. `reason` says which.
 *
 * Answer such a delivery with a `400` and do nothing it asks. Mountaya repeats a delivery that
 * failed, so a refusal a wrong secret or a wrong clock caused costs an attempt and not the event:
 * once the secret or the clock is right, the next attempt verifies.
 */
export class MountayaWebhookSignatureError extends MountayaError {
  override readonly name = "MountayaWebhookSignatureError";

  /** Why the delivery was refused: see {@link WebhookSignatureFailure}. */
  readonly reason: WebhookSignatureFailure;

  /**
   * @param message - what was refused, and what to do about it.
   * @param reason - why the delivery was refused.
   */
  constructor(message: string, reason: WebhookSignatureFailure) {
    super(message);
    this.reason = reason;
  }
}

/** ConstructWebhookEventOptions is how {@link constructWebhookEvent} judges a delivery's time. */
export interface ConstructWebhookEventOptions {
  /**
   * The instant the receiver's clock reads, which a delivery's timestamp is judged against. Pass it
   * where the receiver keeps a clock of its own, or where a test pins the time; left out, it is the
   * machine's wall clock, read once the signature verifies.
   *
   * @default the machine's wall clock, as `Date.now()` reads it
   */
  readonly now?: Date | undefined;

  /**
   * How far a delivery's timestamp may stand from the receiver's clock, in seconds, either way. A
   * delivery signed longer ago is refused as a replay. Raise it for a receiver whose clock drifts,
   * never to accept a delivery a queue held back: verify a delivery as it arrives, then queue it.
   *
   * @default 300
   */
  readonly toleranceSeconds?: number | undefined;
}

/** What a `Mountaya-Signature` header states: when it was signed, and each signature. */
interface SignatureHeader {
  /** Every `v1` of the header, in the order written. */
  readonly signatures: readonly string[];
  /** The header's `t` as written, which is what a `v1` signs. */
  readonly stated: string;
  /** The header's `t`: the Unix time, in seconds, the attempt was signed at. */
  readonly timestamp: number;
}

/**
 * parseSignatureHeader reads a `Mountaya-Signature` header, or answers undefined where it is not
 * one: no `t` or more than one, a `t` that is not whole seconds, no `v1`, or an element that is
 * no `key=value` pair.
 *
 * A key other than `t` and `v1` names a signature scheme this release does not compute, and is
 * passed over, so a header that adds one beside `v1` still verifies here.
 */
const parseSignatureHeader = (header: string): SignatureHeader | undefined => {
  const signatures: string[] = [];
  const timestamps: string[] = [];

  for (const element of header.split(",")) {
    const separator = element.indexOf("=");
    if (separator === -1) {
      return undefined;
    }

    const key = element.slice(0, separator).trim();
    const value = element.slice(separator + 1).trim();

    if (key === "t") {
      timestamps.push(value);
    } else if (key === "v1") {
      signatures.push(value);
    }
  }

  const [stated] = timestamps;
  if (timestamps.length !== 1 || stated === undefined || !wholeSeconds.test(stated)) {
    return undefined;
  }

  const timestamp = Number(stated);
  if (!Number.isSafeInteger(timestamp) || signatures.length === 0) {
    return undefined;
  }

  return { signatures, stated, timestamp };
};

/**
 * subtleCrypto resolves the Web Crypto implementation, or nothing where the runtime has none.
 *
 * The widened binding is what lets the check compile: `lib.dom` declares `crypto` as always
 * present, and React Native and a page served over plain HTTP have none.
 */
const subtleCrypto = (): SubtleCrypto | undefined => {
  const runtime: { readonly crypto?: Crypto | undefined } = globalThis;

  return runtime.crypto?.subtle;
};

/** hexOf spells bytes as lowercase hexadecimal, two characters a byte. */
const hexOf = (bytes: ArrayBuffer): string =>
  Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");

/**
 * equalInConstantTime reports whether two strings are equal, reading every character of both
 * whatever the first difference, so the time it takes says nothing about where they differ. A
 * length is no secret: a `v1` of another length than a signature is unequal at once.
 */
const equalInConstantTime = (candidate: string, expected: string): boolean => {
  if (candidate.length !== expected.length) {
    return false;
  }

  let difference = 0;
  for (let index = 0; index < expected.length; index += 1) {
    difference |= candidate.charCodeAt(index) ^ expected.charCodeAt(index);
  }

  return difference === 0;
};

/**
 * signedBytes is what a `v1` signs: the header's `t` as written, a dot, and the body's own bytes.
 */
const signedBytes = (stated: string, body: Uint8Array): Uint8Array<ArrayBuffer> => {
  const prefix = new TextEncoder().encode(`${stated}.`);
  const signed = new Uint8Array(prefix.length + body.length);

  signed.set(prefix);
  signed.set(body, prefix.length);

  return signed;
};

/** isRecord narrows a parsed value to an object that is no list. */
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * envelopeOf reads the envelope a verified body holds: the JSON object every event is delivered
 * in.
 *
 * The body verified, so it is what this endpoint's secret signed, and one that holds no envelope
 * is no delivery a receiver can act on: no event reads from it, and no answer and no status stands
 * behind it for a reason to name. It is refused as a configuration error, carrying the parser's
 * failure as its `cause` where the body is not even JSON, rather than as the runtime's own
 * `SyntaxError`, outside the family a receiver catches.
 *
 * @throws `MountayaConfigurationError` for a body that is not JSON, or JSON that is no object.
 */
const envelopeOf = (body: Uint8Array): Record<string, unknown> => {
  const refusal =
    `${CONTEXT}: the delivery verified and its body holds no webhook event, not even the ` +
    "envelope every event is delivered in. Answer the request with a 400 and act on nothing it asks.";

  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(body));
  } catch (cause) {
    throw new MountayaConfigurationError(refusal, { cause });
  }

  if (!isRecord(parsed)) {
    throw new MountayaConfigurationError(refusal);
  }

  return parsed;
};

/**
 * withPreviousAttributes answers `event` with the instants of its `data.previous_attributes`
 * decoded, by the mask `data.object` is decoded with: each field there is a field of the object,
 * and holds the value it held before the change, an instant where the object's field is one. It
 * writes no null there: a field the object types required and nullable that `previous_attributes`
 * leaves out is one the change left as it was.
 */
const withPreviousAttributes = (event: unknown): unknown => {
  if (!isRecord(event) || !isRecord(event.data) || !isRecord(event.data.previous_attributes)) {
    return event;
  }

  const held = event.data.previous_attributes;
  const decoded = decodeSchemaInstants("WebhookEventObject", held);

  return decoded === held
    ? event
    : { ...event, data: { ...event.data, previous_attributes: decoded } };
};

/**
 * millisecondsOf answers the instant a `Date` names, in milliseconds since the epoch, or undefined
 * for a value that is no `Date`. `Date.prototype.getTime` reads the date's own slot, so a `Date`
 * built in another realm (a frame, another context) is read as the instant it is, and an object
 * that only claims the tag is none.
 */
const millisecondsOf = (value: unknown): number | undefined => {
  try {
    return Date.prototype.getTime.call(value);
  } catch {
    return undefined;
  }
};

/**
 * constructWebhookEvent verifies a webhook delivery's signature and answers the event its body
 * holds, typed by its `type`.
 *
 * Pass the body exactly as it arrived, before any JSON parser reads it: the signature covers those
 * bytes, and a body parsed and written out again is another string, which does not verify. A
 * `Uint8Array`, a Node `Buffer` among them, is verified as it is, and a string as its UTF-8 bytes,
 * which is what `await request.text()` answers for a body Mountaya sent.
 *
 * The header is read first, then the signature, then the time, so a forged delivery is refused
 * for its signature whatever time it claims. A `v1` that matches is enough: while a rotated secret
 * overlaps its successor the header carries one for each, and either secret verifies it. The time
 * is judged against the receiver's clock: `options.now` where the caller states it, and the
 * machine's wall clock otherwise.
 *
 * The event's instants are `Date`s, as a method of this client answers them: its `created_at`,
 * those of `data.object` and those `data.previous_attributes` holds. A member of the event or of
 * its `data.object` the contract types required and nullable reads null where the delivery leaves
 * it out, as in an answer, and `data.previous_attributes` holds only what it was sent with. An
 * event of a type a newer contract added is answered too, with the type it arrived with, which no
 * case of a `switch` over the types this release knows reaches.
 *
 * @param rawBody - The request body, exactly as it arrived.
 * @param signatureHeader - The request's `Mountaya-Signature` header, as `request.headers.get`
 *   answers it: `null` or `undefined` where the request carries none.
 * @param secret - The signing secret of the endpoint the delivery was sent to, `whsk_` included.
 * @param options - How far a timestamp may stand from the receiver's clock, and the instant that
 *   clock reads.
 * @returns The event, once a `v1` verifies and its timestamp is within the tolerance.
 * @throws `MountayaWebhookSignatureError` for a delivery that cannot be trusted, its `reason`
 *   saying why: answer it with a `400`.
 * @throws `MountayaConfigurationError` for a body that is no string or `Uint8Array`, a secret
 *   that does not start with `whsk_`, a `toleranceSeconds` that is no finite number from 0, a
 *   `now` that is no `Date` naming an instant, or a runtime with no Web Crypto; and, once the
 *   delivery verifies, for a body that holds no event, not even the envelope every event is
 *   delivered in, with the parser's failure as its `cause` where the body is not JSON. It names no
 *   `reason`: answer it with a `400` as well.
 *
 * @example
 * ```ts
 * declare const webhookSecret: string; // The endpoint's signing secret, whsk_…
 *
 * export const POST = async (request: Request): Promise<Response> => {
 *   let event: WebhookEvent;
 *   try {
 *     event = await constructWebhookEvent(
 *       await request.text(),
 *       request.headers.get("Mountaya-Signature"),
 *       webhookSecret,
 *     );
 *   } catch (error) {
 *     if (error instanceof MountayaWebhookSignatureError) {
 *       return new Response(error.reason, { status: 400 });
 *     }
 *     throw error;
 *   }
 *
 *   if (event.type === "organization.member.deleted") {
 *     console.log(`${event.data.object.user_id} left: ${event.data.object.reason}`);
 *   }
 *
 *   return new Response(null, { status: 204 });
 * };
 * ```
 */
export const constructWebhookEvent = async (
  rawBody: string | Uint8Array,
  signatureHeader: string | null | undefined,
  secret: string,
  options?: ConstructWebhookEventOptions | undefined,
): Promise<WebhookEvent> => {
  if (typeof rawBody !== "string" && !(rawBody instanceof Uint8Array)) {
    throw new MountayaConfigurationError(
      `${CONTEXT}: rawBody is ${describeType(rawBody)}; pass the body exactly as it arrived, as a ` +
        "string or a Uint8Array, before any JSON parser reads it.",
    );
  }

  // The secret is never quoted: a refusal is logged, and the value is a credential whatever it holds.
  if (typeof secret !== "string" || !secret.startsWith(SECRET_PREFIX)) {
    throw new MountayaConfigurationError(
      `${CONTEXT}: secret is ${typeof secret === "string" ? "a string that does not start with whsk_" : describeType(secret)}; ` +
        "pass the signing secret of the endpoint the delivery was sent to, whsk_ included.",
    );
  }

  if (options !== undefined && (typeof options !== "object" || options === null)) {
    throw refuseOption(
      "options",
      options,
      "pass an object such as { toleranceSeconds: 600 }, or leave it out for the defaults.",
      CONTEXT,
    );
  }

  const toleranceSeconds = options?.toleranceSeconds ?? DEFAULT_TOLERANCE_SECONDS;
  if (
    typeof toleranceSeconds !== "number" ||
    !Number.isFinite(toleranceSeconds) ||
    toleranceSeconds < 0
  ) {
    throw refuseOption(
      "toleranceSeconds",
      toleranceSeconds,
      `pass a finite number of seconds from 0, or leave it out for ${DEFAULT_TOLERANCE_SECONDS}.`,
      CONTEXT,
    );
  }

  // The stated instant is checked with the tolerance, before the header is read; the wall clock is
  // read only once the signature verifies, as the time is judged last.
  const stated = options?.now;
  const statedMilliseconds = stated === undefined ? undefined : millisecondsOf(stated);
  if (
    stated !== undefined &&
    (statedMilliseconds === undefined || !Number.isFinite(statedMilliseconds))
  ) {
    throw refuseOption(
      "now",
      stated,
      "pass a Date that names an instant, or leave it out for the machine's wall clock.",
      CONTEXT,
    );
  }

  const subtle = subtleCrypto();
  if (subtle === undefined) {
    throw new MountayaConfigurationError(
      `${CONTEXT}: this runtime provides no Web Crypto (crypto.subtle) to compute the signature ` +
        "with. Verify the delivery on a server, in Node 22.18 or later, a worker or an edge runtime.",
    );
  }

  if (signatureHeader === null || signatureHeader === undefined || signatureHeader.trim() === "") {
    throw new MountayaWebhookSignatureError(
      `${CONTEXT}: the request carries no Mountaya-Signature header. Pass the header the request ` +
        'carries, such as request.headers.get("Mountaya-Signature"), and answer a request ' +
        "without one with a 400.",
      "missing-header",
    );
  }

  const header = parseSignatureHeader(signatureHeader);
  if (header === undefined) {
    throw new MountayaWebhookSignatureError(
      `${CONTEXT}: the Mountaya-Signature header ${JSON.stringify(signatureHeader)} is not ` +
        "t=<unix seconds>,v1=<signature>. Pass the header exactly as the request carries it.",
      "malformed-header",
    );
  }

  const body = typeof rawBody === "string" ? new TextEncoder().encode(rawBody) : rawBody;
  const key = await subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { hash: "SHA-256", name: "HMAC" },
    false,
    ["sign"],
  );
  const expected = hexOf(await subtle.sign("HMAC", key, signedBytes(header.stated, body)));

  // Every `v1` is compared, a match found early included, so the time taken does not say which
  // of the secrets in force signed the delivery.
  const verified = header.signatures.reduce(
    (found, candidate) => equalInConstantTime(candidate, expected) || found,
    false,
  );
  if (!verified) {
    throw new MountayaWebhookSignatureError(
      `${CONTEXT}: no v1 of the Mountaya-Signature header is the signature of this body under ` +
        "this secret. Pass the body exactly as it arrived, before any JSON parser reads it, and " +
        "the secret of the endpoint the delivery was sent to.",
      "signature",
    );
  }

  const skew = Math.abs((statedMilliseconds ?? Date.now()) / 1000 - header.timestamp);
  if (skew > toleranceSeconds) {
    throw new MountayaWebhookSignatureError(
      `${CONTEXT}: the delivery was signed at ${signedAt(header.timestamp)}, ` +
        `${Math.round(skew)} seconds from this clock, past the tolerance of ${toleranceSeconds} ` +
        "seconds. A delivery replayed later is refused this way; where the clock is wrong, set it " +
        "right.",
      "timestamp",
    );
  }

  // The body verified, so it is the event Mountaya signed: the contract types it, and nothing
  // past its envelope is validated, as nothing is in a response a method answers.
  const event = withPreviousAttributes(decodeRestSchema("WebhookEvent", envelopeOf(body)));

  return event as WebhookEvent;
};
