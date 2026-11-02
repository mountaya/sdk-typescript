import type { ToolFailure } from "../../bus/rules/types.js";
import type { StudioToolContext } from "./context.js";
import type { StudioScopeSeam } from "./scope.js";

/**
 * canEditOwnedResource reports whether a viewer may edit a resource owned the way a zone or an
 * itinerary is: by the organization it belongs to, or, for a personal resource, by the user who
 * created it.
 *
 * It mirrors the platform's write grant, which has one arm per kind of owner. An organization's
 * resource is edited by a write role in that organization, whoever created it:
 * `writableOrganizationIds` is the set of organizations in which the viewer holds one. Its
 * creator holds nothing more than any other member, so a creator who left the organization, or
 * whose role there reads only, may not edit it. A personal resource belongs to no organization
 * (`organizationId` null), and only its creator may edit it, whatever roles the viewer holds
 * elsewhere.
 *
 * Authorship needs a creator to compare against. A personal resource whose `createdById` is null
 * or undefined was created by nobody the studio can name, so nobody may edit it, a signed-out
 * viewer (an absent `userId`) included: two absent ids are not the same user.
 *
 * A proactive gate, like every read of the viewer on this side of the wire: it decides whether a
 * surface offers the edit, and the platform refuses a write its grant does not cover either way.
 *
 * @param resource - The resource's creator and owning organization, as its record states them.
 * @param userId - The viewer's id, absent for a signed-out viewer.
 * @param writableOrganizationIds - The organizations in which the viewer holds a write role.
 */
export const canEditOwnedResource = (
  resource: {
    readonly createdById: string | null | undefined;
    readonly organizationId: string | null | undefined;
  },
  userId: string | null | undefined,
  writableOrganizationIds: ReadonlySet<string>,
): boolean =>
  resource.organizationId == null
    ? resource.createdById != null && resource.createdById === userId
    : writableOrganizationIds.has(resource.organizationId);

/**
 * canEditItinerary reports whether a viewer may edit an itinerary: change its name, its
 * segments, its waypoints, its groups or its publication.
 *
 * Two facts, and both have to hold, as the platform asks both of every such write. The viewer
 * holds the write grant {@link canEditOwnedResource} answers: a write role (an owner, an admin or
 * a contributor) in the organization that owns the itinerary, or, for a personal itinerary, its
 * authorship. And the itinerary's scope takes an itinerary write, as `writeRefusal` answers it:
 * an organization whose agreement does not include Map Studio keeps its itineraries readable,
 * and the editor opens on them read-only. The personal space keeps itineraries, so its author
 * edits one there.
 *
 * Deleting an itinerary and withdrawing its publication ask the grant alone, which is why an
 * organization whose agreement lapsed still takes them: a surface offering those asks
 * {@link canEditOwnedResource} instead.
 *
 * A proactive gate: it decides whether a surface offers the edit, and the platform refuses a
 * write its grant does not cover either way.
 *
 * @param itinerary - The itinerary's creator and owning organization, as its record states them
 *   (`created_by.id` and `organization_id`).
 * @param userId - The viewer's id, absent for a signed-out viewer.
 * @param writableOrganizationIds - The organizations in which the viewer holds a write role.
 * @param writeRefusal - Why a scope refuses a write, as the host's scope seam answers it. Left
 *   out, every scope takes the write and the grant alone answers.
 * @example
 * ```ts
 * declare const itinerary: Itinerary;
 * declare const userId: string;
 * declare const writableOrgIds: ReadonlySet<string>;
 *
 * const editable = canEditItinerary(
 *   { createdById: itinerary.created_by.id, organizationId: itinerary.organization_id },
 *   userId,
 *   writableOrgIds,
 * );
 * ```
 */
export const canEditItinerary = (
  itinerary: {
    readonly createdById: string | null | undefined;
    readonly organizationId: string | null | undefined;
  },
  userId: string | null | undefined,
  writableOrganizationIds: ReadonlySet<string>,
  writeRefusal?: StudioScopeSeam["writeRefusal"],
): boolean =>
  canEditOwnedResource(itinerary, userId, writableOrganizationIds) &&
  (writeRefusal?.("itinerary", itinerary.organizationId) ?? null) === null;

/**
 * refuseUngrantedItinerary refuses a write on the open itinerary from a reader who holds no
 * write grant on it ({@link canEditOwnedResource}), returning the refusal to return or null to
 * continue. It answers `forbidden`, the code the API's `403` reads as, before anything is sent.
 *
 * It judges only what it can see: the itinerary the store holds open, and a reader whose write
 * roles the context's scope states (`StudioScopeSeam.writable`). A write on another itinerary,
 * and one in a context whose scope states no roles, is refused nothing here: the API decides it.
 *
 * Like every gate of this kind it is a UX and agent-containment gate and NOT the security
 * boundary: the API refuses the same write on the same fact.
 *
 * @param ctx - The context of the verb that writes.
 * @param itineraryId - The itinerary the verb writes.
 */
export const refuseUngrantedItinerary = (
  ctx: Pick<StudioToolContext, "scope" | "ui" | "viewer">,
  itineraryId: string,
): ToolFailure | null => {
  const scope = ctx.scope;
  const writable = scope?.writable;
  const open = ctx.ui.getState().activeItinerary;
  if (scope === undefined || writable === undefined || open === null || open.id !== itineraryId) {
    return null;
  }

  // A personal itinerary is one whatever id the host spells the personal space with.
  const owner = {
    createdById: open.created_by.id,
    organizationId: scope.isPersonalScope(open.organization_id) ? null : open.organization_id,
  };
  if (canEditOwnedResource(owner, ctx.viewer.getUserId(), writable.writableOrgIds)) {
    return null;
  }

  return {
    code: "forbidden",
    error:
      owner.organizationId == null
        ? `itinerary ${itineraryId} is a personal itinerary, which its author alone edits: it opens read-only for anyone else`
        : `the reader holds no write role in organization ${owner.organizationId}, which owns itinerary ${itineraryId}: an owner, an admin or a contributor of that organization edits it, and it opens read-only for anyone else`,
    ok: false,
  };
};
