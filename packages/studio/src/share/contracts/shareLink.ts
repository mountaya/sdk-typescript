/**
 * Share links: minting one, rotating it, and disabling it. Reading one is no verb: a share
 * surface reads the link through `readShareLink`, which writes nothing, and mints only when its
 * reader asks.
 *
 * One namespace per module, assembled in `studioToolContracts` (`bus/contracts/studioTools.ts`).
 * The split is not filing: a namespace is the unit a consumer adopts and the unit a reviewer
 * reads, and a single table of every verb in the studio is neither.
 *
 * All three take the same `{ kind, id }` target, so one verb spans itineraries and collections
 * rather than forking into a pair of near-identical tools per resource.
 *
 * All three are `editor`, and that is one rule rather than a simplification of two. Handing a
 * link out and breaking every URL already sent both act on people outside the organization, so
 * a member who cannot do the second does not get to do the first. The server stays the
 * authority and answers 403 either way: the declaration is what lets a surface decide what to
 * offer without asking.
 */

import * as z from "zod";

import { toolNoDataSchema } from "../../bus/contracts/noData.js";
import { shareLinkTargetSchema } from "../rules/link.js";

/**
 * issuedShareTokenSchema is what the mint and the reset answer: the share token the link is
 * built from, as the API issued it, and never empty.
 *
 * The one statement of a share token in the package. The two handlers hold their answer to it
 * before they answer `ok`, so an answer that holds no token is a refusal. A handler a host puts
 * in their place is held by its type alone, and the bus parses no answer: `mintedShareToken`
 * reads its rule for a token from here, and the `ShareLinkEngine` reads every `ok` answer
 * through it. An empty token parses as a string and builds a link that opens nothing.
 *
 * The token and not a URL, because the origin a link opens at is the host's: a surface hands
 * both to `buildShareSrc`, which composes the address.
 */
export const issuedShareTokenSchema = z.strictObject({ shareToken: z.string().min(1) });

/** Every `studio.shareLink` verb a consumer can drive, keyed by the name the bus dispatches. */
export const shareLinkToolContracts = {
  "studio.shareLink.disable": {
    capability: "editor",
    description:
      "Disable the share link for an itinerary or a collection. The token is revoked and every URL carrying it stops working; a later mint issues a different link.",
    input: shareLinkTargetSchema,
    output: toolNoDataSchema,
  },
  "studio.shareLink.mint": {
    capability: "editor",
    description:
      "Get or create the read-only share link for an itinerary or a collection and return its token. Idempotent: an existing link is returned unchanged rather than replaced.",
    input: shareLinkTargetSchema,
    output: issuedShareTokenSchema,
  },
  "studio.shareLink.rotate": {
    capability: "editor",
    description:
      "Reset the share link for an itinerary or a collection, retiring the current token and returning a fresh one. Every URL already handed out stops working.",
    input: shareLinkTargetSchema,
    output: issuedShareTokenSchema,
  },
} as const;
