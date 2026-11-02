import { canEditItinerary, canEditOwnedResource } from "@mountaya/studio";

import { useStudioUserId } from "../../headless/hooks/useStudioUserId.js";
import {
  useStudioOrganizations,
  useStudioOrganizationsStated,
} from "../../headless/providers/organizations.js";

/**
 * ItineraryOwner is what decides who may edit an itinerary: the user who created it and the
 * organization that owns it, null for a personal itinerary.
 */
interface ItineraryOwner {
  /** The itinerary's `created_by.id`, or undefined where the surface does not hold it. */
  readonly createdById: string | null | undefined;
  /** The itinerary's `organization_id`, null for a personal itinerary. */
  readonly organizationId: string | null | undefined;
}

/**
 * scopedOwner reads an owner's organization through the host's personal-scope predicate, so a
 * personal itinerary is one whatever id the host spells the personal space with: the grant asks
 * a personal itinerary's author, and an organization's write roles.
 */
const scopedOwner = (
  owner: ItineraryOwner,
  isPersonalScope: (organizationId: string | null | undefined) => boolean,
): ItineraryOwner => ({
  createdById: owner.createdById,
  organizationId: isPersonalScope(owner.organizationId) ? null : owner.organizationId,
});

/**
 * useItineraryEditable answers whether the reader may edit the itinerary `owner` describes:
 * change its name, its segments, its waypoints, its groups or its publication.
 *
 * It is `canEditItinerary` of `@mountaya/studio` over the host's roster and the viewer: a write
 * role (owner, admin or contributor) in the organization that owns the itinerary, or its
 * authorship for a personal one, and a scope that takes an itinerary write, which an organization
 * whose agreement does not include Map Studio does not. Every itinerary edit the studio offers
 * reads this answer, so a member whose role reads only is offered none, and the roster read
 * again after a role change shows or hides them at the next render.
 *
 * A host that states no roster states no roles, so none is asked and the answer is true: the
 * API decides, as the handlers do under a scope that states no `writable`.
 *
 * @param owner - The itinerary's creator and owning organization, or null while none is known,
 *   which answers false.
 */
export const useItineraryEditable = (owner: ItineraryOwner | null): boolean => {
  const userId = useStudioUserId();
  const stated = useStudioOrganizationsStated();
  const { isPersonalScope, writable, writeRefusal } = useStudioOrganizations();

  if (owner === null) {
    return false;
  }

  return (
    !stated ||
    canEditItinerary(
      scopedOwner(owner, isPersonalScope),
      userId,
      writable.writableOrgIds,
      writeRefusal,
    )
  );
};

/**
 * useItineraryRemovable answers whether the reader may delete the itinerary `owner` describes,
 * or withdraw its publication: the write grant alone (`canEditOwnedResource`), since an
 * organization whose agreement does not include Map Studio still takes both.
 *
 * A host that states no roster states no roles, so none is asked, as in
 * {@link useItineraryEditable}.
 *
 * @param owner - The itinerary's creator and owning organization.
 */
export const useItineraryRemovable = (owner: ItineraryOwner): boolean => {
  const userId = useStudioUserId();
  const stated = useStudioOrganizationsStated();
  const { isPersonalScope, writable } = useStudioOrganizations();

  return (
    !stated ||
    canEditOwnedResource(scopedOwner(owner, isPersonalScope), userId, writable.writableOrgIds)
  );
};
