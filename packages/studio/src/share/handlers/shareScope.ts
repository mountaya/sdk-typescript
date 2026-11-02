import type { ToolFailure } from "../../bus/rules/types.js";
import {
  isKnownPersonal,
  resolveItineraryOrganization,
} from "../../itinerary/handlers/publicationScope.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import type { ShareLinkTarget } from "../rules/link.js";

/**
 * isKnownPersonalTarget answers whether the session knows an itinerary or a collection to be
 * PERSONAL, owned by no organization, from what it already holds: an itinerary through the open
 * itinerary and its cached draft ({@link resolveItineraryOrganization}), a collection through its
 * own record in the cache. It fetches nothing, and an organization the session does not know
 * answers false ({@link isKnownPersonal}). Each target answers for itself: the itinerary open on
 * screen never decides a collection.
 */
export const isKnownPersonalTarget = (ctx: StudioToolContext, target: ShareLinkTarget): boolean =>
  isKnownPersonal(
    ctx,
    target.kind === "itinerary"
      ? resolveItineraryOrganization(ctx, target.id)
      : ctx.api?.cache.get({ id: target.id, kind: "collection" })?.organization_id,
  );

/**
 * requireShareableScope refuses a share link for a PERSONAL itinerary or collection, returning
 * the refusal to return or `null` to continue.
 *
 * A share link belongs to an organization. The API mints and rotates none for a resource owned
 * by none, and a link such a resource still stores resolves to nothing, so there is nothing a
 * visitor could reach. Refusing here states that reason in the studio's own words rather than
 * spending a request on the 403 the API answers, and it holds for the co-pilot too: the agent
 * dispatches through this same bus. It is NOT the security boundary; the API is.
 *
 * It reads the target's organization through {@link isKnownPersonalTarget}, which fetches
 * nothing. An unknown organization ALLOWS, for the reason `requireOrganizationOwned` gives.
 *
 * Disabling is never gated. It mints nothing, and it is how an owner clears a link a personal
 * resource still stores.
 */
export const requireShareableScope = (
  ctx: StudioToolContext,
  target: ShareLinkTarget,
): ToolFailure | null => {
  if (!isKnownPersonalTarget(ctx, target)) {
    return null;
  }

  return {
    code: "forbidden",
    error: `this ${target.kind} is personal: share links belong to organizations`,
    ok: false,
  };
};
