import { canEditOwnedResource } from "@mountaya/studio";

import { useStudioUserId } from "../../headless/hooks/useStudioUserId.js";
import { useStudioOrganizations } from "../../headless/providers/organizations.js";

/**
 * ShareLinkOwner is the slice of a shareable resource that decides who may manage
 * its link: who created it and which organization owns it, `null` for a personal
 * resource, which belongs to no organization. The itinerary draft already carries
 * both fields, so a caller passes the record it holds rather than fetching anything
 * new.
 */
interface ShareLinkOwner {
  createdById: string;
  organizationId: string | null;
}

/**
 * useCanManageShareLink reports whether the signed-in user may manage an ITINERARY's
 * share link: read it, create it, reset it or disable it.
 *
 * All four take the edit grant and the API enforces that, so this is one question rather
 * than four: a link hands the itinerary to people outside the organization, and breaking it
 * acts on every one of them. The share dialog reads the link only where it answers true, and
 * offers the controls only there, so a viewer whose role reads only is never sent the 403 the
 * API would answer.
 *
 * It is derived rather than read, through {@link canEditOwnedResource}, because an
 * itinerary's wire shape carries no role: a write role in the owning organization, whoever
 * authored the itinerary. A PERSONAL itinerary is owned by no organization (`organizationId`
 * null), so its author alone is answered true, which is the API's rule too, and there the
 * answer covers DISABLING alone.
 * A share link belongs to an organization, so the API creates and resets none for a
 * personal itinerary, whoever asks. That half is the resource's scope rather than the
 * viewer's capability, and `ShareLinkManage` takes it as its own `scope`; disabling stays
 * the author's, so a link made before that rule can still be cleared.
 *
 * A collection asks the same question of its own record instead: its by-id read
 * carries the caller's role, so the share dialog there reads `canEditCollection` rather
 * than re-deriving the rule on this side of the wire.
 *
 * Resolves false while the record is still loading (`owner` null), which is the
 * right default: the controls appear once the answer is known rather than
 * flickering in and then out.
 */
export const useCanManageShareLink = (owner: ShareLinkOwner | null): boolean => {
  const currentUserId = useStudioUserId();
  const { writableOrgIds } = useStudioOrganizations().writable;

  return owner !== null && canEditOwnedResource(owner, currentUserId, writableOrgIds);
};
