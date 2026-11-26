/**
 * The credential each request a map's own transform claims leaves with, kept until a refusal of it
 * may arrive.
 *
 * MapLibre asks the transform for a request's headers as the request leaves, and reports a failure
 * of it frames later, by the address it left for. The transform reads the client's session token
 * at each request, so a request that left before the client's first token arrived, or before the
 * client replaced its token, can be refused while the map already sends the token the client holds
 * now. Such a refusal refuses a credential the map has given up
 * (`compose/rules/accessRefusal.ts`), and the credential the request left with is the one thing
 * that tells it apart: so the map keeps it here, by the address, and reads the credential it sends
 * now through the same transform. What this works out is whether a request was superseded; what a
 * refusal of one means is the map's to decide, in its access handling.
 *
 * A transform of the host's own is no transform of the map's: the map cannot read what credential
 * it attaches next, so the map keeps nothing of the requests it claims, and every refusal of one is
 * told.
 */

import {
  isSameCredential,
  SENT_CREDENTIALS_KEPT,
  type SentCredential,
  sentCredentialOf,
} from "../../auth/rules/sentCredential.js";
import type { RequestTransform, TransformedRequest } from "../../auth/rules/transformRequest.js";

/**
 * SentRequest is a request the map's own transform claimed: the address MapLibre asked for, as it
 * asked for it, and the credential the request left with.
 */
interface SentRequest {
  /**
   * The address MapLibre asked the transform for, before the transform resolved it: for a style,
   * the address the map asked MapLibre for.
   */
  readonly asked: string;
  /** The credential the request left with. */
  readonly credential: SentCredential;
}

/**
 * SentCredentialsEngine keeps the credential each request a map's own transform claims leaves
 * with, and answers whether a request left under a credential the map has replaced since.
 *
 * Built by the map over the transform it derives from its client, before MapLibre is: the map hands
 * MapLibre {@link SentCredentialsEngine.transform} in its place.
 */
export class SentCredentialsEngine {
  /**
   * The requests kept, by the address each left for, the newest last: a `Map` iterates in the order
   * its keys were set, so the first key is the oldest.
   */
  private readonly sent = new Map<string, SentRequest>();

  /**
   * The transform the map hands MapLibre: the map's own, keeping the credential each request it
   * claims leaves with, by the address the request leaves for, which is the address MapLibre reports
   * a failure of the request at. What it answers is what the map's own transform answered.
   */
  readonly transform: RequestTransform;

  /**
   * @param claim The transform the map derives from its client, which attaches the client's
   *   credential to each request it claims and reads the session token at each.
   */
  constructor(private readonly claim: RequestTransform) {
    this.transform = (url, resourceType) => {
      const request = claim(url, resourceType);
      this.keep(url, request);

      return request;
    };
  }

  /**
   * isSuperseded answers whether the request that left for `url` left under a credential other
   * than the one the map's own transform attaches now: its key, its session token or its share
   * token differs from a fresh read through the transform, as the next request to the address
   * reads it.
   *
   * False where the map cannot tell: the transform claimed no request to the address, the request
   * was dropped from those kept, or the credential sent now cannot be read, a session token whose
   * function throws or answers what no header carries.
   *
   * @param url The address a failure names, as MapLibre reports it.
   */
  isSuperseded(url: string): boolean {
    const sent = this.sent.get(url);
    if (sent === undefined) {
      return false;
    }

    const now = this.sentNow(url);

    return now !== undefined && !isSameCredential(sent.credential, now);
  }

  /**
   * askedFor answers the address MapLibre asked the transform for, for the request that left for
   * `url`, or undefined where the map kept no such request: a style's address is the one the map
   * asked MapLibre for, which a style refused under a superseded credential is asked for again by.
   *
   * @param url The address a failure names, as MapLibre reports it.
   */
  askedFor(url: string): string | undefined {
    return this.sent.get(url)?.asked;
  }

  /**
   * sentNow reads the credential the map's own transform attaches to a request for `url` now, or
   * undefined where it attaches none or reading it throws.
   */
  private sentNow(url: string): SentCredential | undefined {
    try {
      return sentCredentialOf(this.claim(url));
    } catch {
      // A session token's function that throws, or answers what no header carries: the transform
      // refuses the read, and the credential the map sends is none this can compare.
      return undefined;
    }
  }

  /**
   * keep records the credential a claimed request leaves with, as the newest, and drops the oldest
   * kept past {@link SENT_CREDENTIALS_KEPT}. A request that carries no key and no token, one the
   * transform did not claim among them, is kept by nobody.
   */
  private keep(asked: string, request: TransformedRequest): void {
    const credential = sentCredentialOf(request);
    if (credential === undefined) {
      return;
    }

    // Kept again as the newest: a later request to the address answers for it from here on.
    this.sent.delete(request.url);
    this.sent.set(request.url, { asked, credential });

    if (this.sent.size > SENT_CREDENTIALS_KEPT) {
      const oldest = this.sent.keys().next();
      if (oldest.done !== true) {
        this.sent.delete(oldest.value);
      }
    }
  }
}
