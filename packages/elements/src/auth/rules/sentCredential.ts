/**
 * The credential a request left with, read off the request a map's own transform answered.
 *
 * A refusal of access answering a request that left with a credential the map has since replaced
 * is told to nobody (`compose/rules/accessRefusal.ts`), so a map keeps the credential each request
 * its transform claims leaves with and compares it with the one the transform attaches as the
 * refusal arrives (`compose/engines/sentCredentials.ts`). The credential is read here as the request
 * carries it, header by header, so what is compared is what went out: a session token a function
 * answers is the value it answered for that request.
 *
 * A browser's own cookies ride a claimed request under the cookie flag, and no header carries
 * them, so a cookie is read off no request and compared by nobody.
 */

import type { TransformedRequest } from "./transformRequest.js";

/**
 * SentCredential is the credential a request carried, by the header each value rode in, and
 * undefined for a header the request did not carry.
 */
export interface SentCredential {
  /** What `X-API-Key` carried: the publishable key. */
  readonly publishableKey: string | undefined;
  /** What `X-Session-Token` carried: the session token beside the key. */
  readonly sessionToken: string | undefined;
  /** What `X-Share-Token` carried: the share token, in place of both. */
  readonly shareToken: string | undefined;
}

/**
 * SENT_CREDENTIALS_KEPT is how many requests a map keeps the credential of while their answers are
 * on their way, the newest kept. An answer to a request dropped from them is read as the answer to
 * one that left with the credential the map sends as it arrives, and is told as it is.
 */
export const SENT_CREDENTIALS_KEPT = 1024;

/**
 * headerOf reads one header off a request's headers, its name read without regard to case, as
 * `fetch` reads it.
 */
const headerOf = (headers: Readonly<Record<string, string>>, name: string): string | undefined => {
  const wanted = name.toLowerCase();

  return Object.entries(headers).find(([stated]) => stated.toLowerCase() === wanted)?.[1];
};

/**
 * sentCredentialOf reads the credential a request carries off its headers.
 *
 * @param request The request as the transform answered it.
 * @returns The credential, or undefined where the request carries no key and no token: one the
 *   transform did not claim, and one it claimed under no credential, a cookie alone included.
 */
export const sentCredentialOf = (request: TransformedRequest): SentCredential | undefined => {
  const headers = request.headers ?? {};
  const credential: SentCredential = {
    publishableKey: headerOf(headers, "X-API-Key"),
    sessionToken: headerOf(headers, "X-Session-Token"),
    shareToken: headerOf(headers, "X-Share-Token"),
  };

  return credential.publishableKey === undefined &&
    credential.sessionToken === undefined &&
    credential.shareToken === undefined
    ? undefined
    : credential;
};

/**
 * isSameCredential answers whether two requests carried the same credential: the same value in
 * each credential header, and the same headers left off.
 */
export const isSameCredential = (a: SentCredential, b: SentCredential): boolean =>
  a.publishableKey === b.publishableKey &&
  a.sessionToken === b.sessionToken &&
  a.shareToken === b.shareToken;
