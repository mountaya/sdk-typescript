import type { ToolFailure } from "../../bus/rules/types.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import { defaultStudioScope } from "../../viewer/rules/scope.js";
import { entitlementWithheld } from "../../viewer/rules/viewer.js";

/**
 * requirePublishEntitlement refuses a viewer without the `publish` entitlement, else answers
 * null. Publishing an itinerary or a zone and opening an embed each run it, so a viewer whose
 * organization holds no Map Publishing, or that viewer's agent, is told so before anything is
 * sent rather than by the API's refusal after it. The gate asks the viewer seam, the answer the
 * surfaces read to hide the same acts.
 */
export const requirePublishEntitlement = (ctx: StudioToolContext): ToolFailure | null =>
  ctx.viewer.hasEntitlement("publish") ? null : entitlementWithheld("publish");

/**
 * resolveItineraryOrganization finds the organization an itinerary belongs to, from whatever
 * the session already holds. It never fetches: a gate that issued a request would make every
 * gated verb slower and would fail for a reason unrelated to the rule it enforces.
 *
 * Two sources, in order of how current they are:
 *
 * 1. The open itinerary in the UI store, when its id matches. This is the copy the reader is
 *    looking at, and the one a click almost always targets.
 * 2. The draft cache entry, the same read `itineraryExport` already makes for the download
 *    name. This covers a verb dispatched against an itinerary that is not the open one: a
 *    sidenav row's menu, or the agent naming an id.
 *
 * `undefined` means UNKNOWN, and unknown is not a refusal (see {@link requireOrganizationOwned}).
 * `null` is an answer rather than a gap: a record the session holds naming no organization,
 * which is how the API spells a PERSONAL itinerary.
 */
export const resolveItineraryOrganization = (
  ctx: StudioToolContext,
  itineraryId: string,
): string | null | undefined => {
  const active = ctx.ui.getState().activeItinerary;
  if (active && active.id === itineraryId) {
    return active.organization_id;
  }

  const cached = ctx.api?.cache.get({
    id: itineraryId,
    kind: "itinerary",
    surface: "draft",
  });

  return cached?.organization_id;
};

/**
 * isKnownPersonal answers whether an organization, as the session knows it, makes a resource
 * PERSONAL: owned by no organization.
 *
 * `undefined` is no answer and never refuses. `null` is personal whatever the host's seam says
 * of it, because it is the API's own spelling of a resource owned by none, and a predicate that
 * missed it would leave the gate open for exactly the resources it exists for. Any other id is
 * personal when the seam says so, which is how a host that files personal resources under an
 * organization of its own is heard.
 */
export const isKnownPersonal = (
  ctx: StudioToolContext,
  organizationId: string | null | undefined,
): boolean => {
  if (organizationId === undefined) {
    return false;
  }

  if (organizationId === null) {
    return true;
  }

  const { isPersonalScope } = ctx.scope ?? defaultStudioScope;

  return isPersonalScope(organizationId);
};

/**
 * requireOrganizationOwned refuses a verb that would produce PUBLISHED OUTPUT for a PERSONAL
 * itinerary, returning the refusal to return or `null` to continue.
 *
 * This is a UX and AGENT-CONTAINMENT gate. It is NOT the security boundary: the server is,
 * and it refuses the same acts on the same fact with a 403. What this buys is that the studio
 * stops offering and stops dispatching what it knows will be refused, including when the caller
 * is the co-pilot: the agent dispatches through this same bus, so a gate that lived only in the
 * menu would be bypassed by every agent turn.
 *
 * `forbidden` rather than a new code, and rather than `upgrade-required`. A 403 already maps to
 * `forbidden` (see restStatusCodes), so the local pre-gate and the remote refusal speak one
 * vocabulary and a surface needs no second recognizer to tell them apart. `upgrade-required`
 * would be a lie: nothing is missing from an agreement, the itinerary is kept in no organization.
 *
 * An UNKNOWN organization ALLOWS. The gate is a convenience over a cache the session may simply
 * not have warmed (an itinerary the reader has never opened has no entry), and refusing on a
 * cache miss would break a legitimate publish for a reason that has nothing to do with scope.
 * The server is the one that must be total; this one must not be wrong about the cases it
 * cannot see.
 *
 * @param act - The act the gated verb performs, as the refusal names it: `"exported"` for the
 *   file download and its dialog, `"printed"` for the turn-by-turn directions dialog,
 *   `"recorded"` for the video wizard, `"published"` otherwise.
 * @default "published"
 */
export const requireOrganizationOwned = (
  ctx: StudioToolContext,
  itineraryId: string,
  act: "exported" | "printed" | "published" | "recorded" = "published",
): ToolFailure | null => {
  if (!isKnownPersonal(ctx, resolveItineraryOrganization(ctx, itineraryId))) {
    return null;
  }

  return {
    code: "forbidden",
    error: `this itinerary is personal: only an organization's itineraries can be ${act}`,
    ok: false,
  };
};
