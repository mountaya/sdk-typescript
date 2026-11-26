/**
 * How the client prints a secret it holds: a session token, a share token and a secret key.
 *
 * A credential is one for as long as it lives, and a log is read by more people than hold it, so
 * no holder of one the client keeps prints it (the contract's SPEC §1, in `mountaya/schemas`):
 * the credential a client is built with and a session token engine's snapshot each print a secret
 * by its prefix alone, which says what kind of secret it is and nothing of it. A printed form is
 * not a read: `snapshot.token` is still the token, and the request a credential authenticates
 * still carries the whole of it.
 *
 * A holder answers each way JavaScript prints a value: `JSON.stringify` asks it for `toJSON`,
 * `String` and a template literal ask it for `toString`, and Node's `util.inspect`, which
 * `console.log` prints through, asks it for the method its registered symbol keys. Each is a
 * property of the holder's own that no enumeration reads, so a spread, `Object.keys`, an equality
 * and a structured clone read the holder as they would without them. A browser's console shows a
 * logged object live rather than printing it, so what it shows is the object itself.
 *
 * A decoded answer is not a holder the client keeps: a parsed `Session` is a plain object, and it
 * prints every member, its token included.
 */

import type { Credential } from "./auth.js";

/**
 * INSPECT is the key Node's `util.inspect` reads a value's own way of printing itself by. It is
 * the registered symbol rather than the one `node:util` exports, which is the same symbol, so a
 * module that runs in a page, a worker or React Native imports nothing of Node to declare it.
 */
const INSPECT = Symbol.for("nodejs.util.inspect.custom");

/**
 * CREDENTIAL_MEMBERS are the members a credential holds, each read from it at every read, and for
 * a secret one the prefix it starts with, the part of it a printed credential shows. A publishable
 * key is no secret: a page carries it to every visitor, so a printed credential shows it whole.
 */
const CREDENTIAL_MEMBERS: readonly (readonly [member: string, secretPrefix?: string])[] = [
  ["cookie"],
  ["publishableKey"],
  ["secretKey", "sk_"],
  ["sessionToken", "sess_"],
  ["shareToken", "share_"],
];

/**
 * redactedSecret is how a secret prints: by `prefix` alone where it starts with it, followed by an
 * ellipsis, and by the ellipsis alone where it does not, since the start of a value that is not
 * the secret it should be may be the start of another one.
 *
 * @example
 * ```ts
 * redactedSecret("sess_8f14e45fceea", "sess_"); // "sess_…"
 * ```
 */
export const redactedSecret = (value: string, prefix: string): string =>
  value.startsWith(prefix) ? `${prefix}…` : "…";

/**
 * redactedSessionToken is how a session token prints: by the prefix every session token starts
 * with, which {@link CREDENTIAL_MEMBERS} states once for the credential and the snapshot alike.
 *
 * @example
 * ```ts
 * redactedSessionToken("sess_8f14e45fceea"); // "sess_…"
 * ```
 */
export const redactedSessionToken = (token: string): string => {
  const [, prefix] = CREDENTIAL_MEMBERS.find(([member]) => member === "sessionToken") ?? [];

  return prefix === undefined ? "…" : redactedSecret(token, prefix);
};

/**
 * printedText is the text `String` prints a holder as: the JSON of its printed form, or what
 * `String` prints any object as where that form holds a member JSON cannot write, such as a cycle.
 */
const printedText = (printed: Readonly<Record<string, unknown>>): string => {
  try {
    return JSON.stringify(printed);
  } catch {
    return "[object Object]";
  }
};

/**
 * printsAs gives `holder` its printed form, `printed`, in every form JavaScript prints a value in:
 * `JSON.stringify` writes it, `String` writes its JSON, and Node's `util.inspect` and
 * `console.log` print it. It answers `holder` itself, every member of it read as before.
 *
 * `printed` is called at each print with the holder, so a form built from the holder's own members
 * prints what the holder holds then.
 */
export const printsAs = <THolder extends object>(
  holder: THolder,
  printed: (holder: THolder) => Readonly<Record<string, unknown>>,
): THolder =>
  Object.defineProperties(holder, {
    [INSPECT]: { value: () => printed(holder) },
    toJSON: { value: () => printed(holder) },
    toString: { value: () => printedText(printed(holder)) },
  });

/**
 * printedSecret is how a credential member holding `value` prints, `secretPrefix` being the prefix
 * of a secret member: a secret string by its prefix alone, and a session token held as a source as
 * the snapshot the source holds now, its token by the same prefix alone, since the source is the
 * caller's own object and what else it holds is not the client's to print. Any other value prints
 * as it is: a function as its name, never its body.
 */
const printedSecret = (value: unknown, secretPrefix: string | undefined): unknown => {
  if (secretPrefix === undefined) {
    return value;
  }

  if (typeof value === "string") {
    return redactedSecret(value, secretPrefix);
  }

  if (typeof value !== "object" || value === null) {
    return value;
  }

  const getSnapshot: unknown = Reflect.get(value, "getSnapshot");
  if (typeof getSnapshot !== "function") {
    return value;
  }

  // Read as unknown: a source of the caller's own may answer anything there.
  const snapshot: unknown = Reflect.apply(getSnapshot, value, []);
  if (typeof snapshot !== "object" || snapshot === null) {
    return snapshot;
  }

  const token: unknown = Reflect.get(snapshot, "token");

  return {
    ...snapshot,
    token: typeof token === "string" ? redactedSecret(token, secretPrefix) : token,
  };
};

/**
 * printedCredential is a credential's printed form, or that of a projection of one: each member it
 * holds, each secret redacted.
 */
const printedCredential = (credential: object): Readonly<Record<string, unknown>> => {
  const printed: Record<string, unknown> = {};

  for (const [member, secretPrefix] of CREDENTIAL_MEMBERS) {
    const value: unknown = Reflect.get(credential, member);
    if (value !== undefined) {
      printed[member] = printedSecret(value, secretPrefix);
    }
  }

  return printed;
};

/**
 * printableCredential answers the credential a client keeps: a view of `credential` that reads
 * each member from it at every read, as the client reads the caller's own object, and that prints
 * each secret it holds by its prefix alone.
 *
 * A view rather than a copy, so a member the caller's object computes as it is read, or changes
 * once the client is built, reads as it would without it.
 */
export const printableCredential = (credential: Credential): Credential => {
  const view = {};

  for (const [member] of CREDENTIAL_MEMBERS) {
    Object.defineProperty(view, member, {
      enumerable: true,
      get: (): unknown => Reflect.get(credential, member),
    });
  }

  // The boundary of the view: every member a credential declares is a getter reading the caller's
  // own credential, so the view reads as that credential does, and the compiler cannot see it.
  return printsAs(view as Credential, () => printedCredential(credential));
};

/**
 * printableProjection answers `projection`, an object holding members of a credential (the
 * browser-safe half a transport hands a renderer), printing each secret it holds by its prefix
 * alone, as the credential the client keeps prints it. Every member reads as it did: a renderer
 * reads the token whole, and a log of the projection shows its prefix.
 */
export const printableProjection = <TProjection extends object>(
  projection: TProjection,
): TProjection => printsAs(projection, () => printedCredential(projection));

/**
 * secretDigest names a secret in a value read by more than its holder, a cache key above all,
 * without holding the secret: the same secret is named alike in every process, so a key written
 * on a server and read in a page agree, and two secrets are named apart. It is a 53-bit digest
 * written in base 36, a name and no protection, from which no secret of a credential's length is
 * recovered.
 *
 * @example
 * ```ts
 * secretDigest("sess_8f14e45fceea"); // the same text at every call, holding no part of the token
 * ```
 */
export const secretDigest = (secret: string): string => {
  // Two 32-bit lanes multiplied through the text and mixed into each other, written as one
  // 53-bit integer, the most a number holds exactly.
  let first = 0xdeadbeef;
  let second = 0x41c6ce57;
  for (let index = 0; index < secret.length; index += 1) {
    const unit = secret.charCodeAt(index);
    first = Math.imul(first ^ unit, 2654435761);
    second = Math.imul(second ^ unit, 1597334677);
  }
  first =
    Math.imul(first ^ (first >>> 16), 2246822507) ^ Math.imul(second ^ (second >>> 13), 3266489909);
  second =
    Math.imul(second ^ (second >>> 16), 2246822507) ^ Math.imul(first ^ (first >>> 13), 3266489909);

  return (4294967296 * (2097151 & second) + (first >>> 0)).toString(36);
};
