/**
 * Which session token a studio takes, read off the token itself.
 *
 * A session token is minted for a surface and keeps it for its whole life, and every studio host,
 * the editor and its read-only viewer alike, runs on one minted for `studio-embedded`: it is the
 * only token a `studio-embedded` operation accepts, and what a studio asks of the Data API and
 * the Tile API under it is recorded apart and never counted toward the organization's limits,
 * allowances or invoice. A studio host is the one place an SDK reads a token. Everywhere else a
 * token is opaque and is sent as given, for the API to decide.
 *
 * The token is `sess_`, then its payload as unpadded base64url JSON, a `.` and its signature. The
 * payload's `surface` member names the surface, and a payload naming none was minted for `api`.
 * The signature is the API's to check and is never read here: what this answers is only whether a
 * studio sends the token.
 *
 * A port reads the same three parts the same way: `studio.session-surface` in the contract's
 * conformance fixtures holds the cases.
 */

import type { RestSchema } from "@mountaya/client";

/**
 * The prefix a session token's layout starts with, read here to find the payload after it. The
 * client checks the same prefix as a credential's, and this package takes no value from the
 * client.
 */
const SESSION_TOKEN_PREFIX = "sess_";

/**
 * The surface a payload naming none was minted for, as the API reads it. Typed by the contract's
 * own vocabulary, so a rename there fails the build here.
 */
const DEFAULT_SURFACE: RestSchema.SessionSurface = "api";

/** The surface every studio host's session token is minted for. */
const STUDIO_SURFACE: RestSchema.SessionSurface = "studio-embedded";

/** The base64url alphabet, each character at the index of the six bits it stands for. */
const BASE64URL_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/**
 * base64UrlBytes decodes unpadded base64url into its bytes, or undefined where the text holds a
 * character outside the alphabet, padding included, or a length no encoding produces.
 */
const base64UrlBytes = (text: string): Uint8Array | undefined => {
  // One character left over carries six bits, which is no whole byte.
  if (text.length % 4 === 1) {
    return undefined;
  }

  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const character of text) {
    const value = BASE64URL_ALPHABET.indexOf(character);
    if (value === -1) {
      return undefined;
    }

    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
      // Only the bits not yet read are kept, so the buffer never outgrows a byte and a half.
      buffer &= (1 << bits) - 1;
    }
  }

  return Uint8Array.from(bytes);
};

/**
 * payloadOf reads a session token's payload as the object it encodes, or undefined where the
 * token is not `sess_`, a payload, a `.` and a signature, or its payload is not the base64url of
 * a JSON object.
 */
const payloadOf = (token: string): object | undefined => {
  if (!token.startsWith(SESSION_TOKEN_PREFIX)) {
    return undefined;
  }

  const body = token.slice(SESSION_TOKEN_PREFIX.length);
  const dot = body.indexOf(".");
  // No `.` is no signature, and nothing after it is none either.
  if (dot <= 0 || dot === body.length - 1) {
    return undefined;
  }

  const bytes = base64UrlBytes(body.slice(0, dot));
  if (bytes === undefined) {
    return undefined;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return undefined;
  }

  return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
    ? parsed
    : undefined;
};

/**
 * sessionTokenSurface answers the surface a session token was minted for, as its payload names
 * it: the payload's `surface` member, and `api` where the payload names none.
 *
 * It reads the payload and nothing else: the signature is the API's to check, so a token this
 * answers for may still be one the API refuses.
 *
 * @param token - A session token, as `postSession` answered it.
 * @returns The surface, or undefined where the token is not `sess_`, a payload, a `.` and a
 *   signature, where its payload is not the base64url of a JSON object, or where the payload's
 *   `surface` is not a string.
 *
 * @example
 * ```ts
 * import { sessionTokenSurface } from "@mountaya/studio";
 *
 * declare const token: string;
 *
 * if (sessionTokenSurface(token) === "api") {
 *   console.warn("Mint the studio's token with surface: \"studio-embedded\".");
 * }
 * ```
 */
export const sessionTokenSurface = (token: string): string | undefined => {
  const payload = payloadOf(token);
  if (payload === undefined) {
    return undefined;
  }

  if (!("surface" in payload) || payload.surface === undefined) {
    return DEFAULT_SURFACE;
  }

  return typeof payload.surface === "string" ? payload.surface : undefined;
};

/**
 * isStudioSessionToken answers whether a studio host takes a session token: one whose payload
 * names `studio-embedded`, exactly as written.
 *
 * A token minted for another surface, one naming none (which the API reads as `api`), and one
 * whose payload does not decode to a JSON object or that carries no signature are refused, before
 * the studio sends anything: the API would answer every `studio-embedded` operation under them
 * with a `401` that names no rule.
 *
 * @param token - A session token, as `postSession` answered it.
 * @returns Whether a studio host runs on the token.
 */
export const isStudioSessionToken = (token: string): boolean =>
  sessionTokenSurface(token) === STUDIO_SURFACE;
