import * as z from "zod";

import type { RestSchema } from "@mountaya/client";

import { descriptionSchema, displayNameSchema } from "../../edit/rules/draftMetadata.js";

/**
 * Who may act on a collection, and on what.
 *
 * The platform runs these gates server-side and will refuse a write that fails them. They are
 * restated here so a surface can grey out an action rather than offer it and answer with a 403,
 * and, more importantly, so a picker can be FILTERED to the folders a caller may actually write
 * to, which is not something a per-row failure can express.
 *
 * Two gates, not one, and the difference is easy to get backwards: contributing to a collection
 * is wider than managing it. A contributor fills a colleague's folder and cannot rename or
 * delete it.
 *
 * Both are ALLOWLISTS, and that shape is load-bearing rather than incidental. A role the
 * contract does not list (the ordinary state during a rolling deploy, where the platform has
 * shipped a vocabulary this build has not regenerated against) grants nothing, so the surface
 * renders the row read-only while the platform goes on enforcing. Refusing the whole response
 * instead, which is what a runtime schema check would do, turns one unfamiliar row into a broken
 * picker.
 */

/**
 * The roles permitted to add, remove or reorder a collection's contents.
 *
 * A viewer reads an organization's collections and writes nothing, so it is excluded, which is
 * what lets a listing be narrowed to the folders an itinerary or a zone can actually be moved
 * into.
 */
const collectionContentRoles: ReadonlySet<RestSchema.OrganizationRole> =
  new Set<RestSchema.OrganizationRole>(["owner", "admin", "contributor"]);

/**
 * The roles permitted to act on a collection ITSELF: renaming it, changing its description or
 * privacy, deleting it.
 */
const collectionMetadataRoles: ReadonlySet<RestSchema.OrganizationRole> =
  new Set<RestSchema.OrganizationRole>(["owner", "admin"]);

/**
 * canEditCollection reports whether a role may add, remove or reorder a collection's contents.
 *
 * The role is the caller's in the organization that OWNS the collection, which every collection
 * the wire returns carries. A personal collection reports `"owner"`, because its author is the
 * only caller who can reach it at all, so the same predicate answers both scopes and a surface
 * never has to branch on whether a folder is personal.
 */
export const canEditCollection = (role: RestSchema.OrganizationRole): boolean =>
  collectionContentRoles.has(role);

/**
 * canEditCollectionMetadata reports whether the caller may rename a collection or change its
 * description or privacy.
 *
 * It mirrors the contract's gate: a write role, and on top of it either the collection's
 * authorship or owner or admin in the owning organization. The author passes on any write role,
 * which is what makes a personal collection manageable (its author reports `"owner"` there),
 * and does NOT pass without one: authorship is on top of a write role, never instead of it, so an
 * author demoted to viewer is answered 403 and is offered nothing here.
 *
 * @param role - The caller's role in the organization that owns the collection.
 * @param isAuthor - Whether the caller created the collection.
 */
export const canEditCollectionMetadata = (
  role: RestSchema.OrganizationRole,
  isAuthor: boolean,
): boolean => collectionMetadataRoles.has(role) || (isAuthor && collectionContentRoles.has(role));

/**
 * canDeleteCollection reports whether the caller may delete a collection.
 *
 * Deleting carries the same gate as editing the metadata (the platform runs one authorization
 * for both), so this names the rule at the call site without inviting the two to drift. It
 * takes what {@link canEditCollectionMetadata} takes.
 */
export const canDeleteCollection = canEditCollectionMetadata;

/**
 * collectionFormSchema is the create/edit collection form's validation contract: the package's
 * display-name rule for the name ({@link displayNameSchema}), its description rule for the
 * description ({@link descriptionSchema}), and a privacy flag. The collection tools validate
 * the same name and description schemas, so an invalid form never reaches the bus.
 *
 * It is the one source of truth a form validates against, and it is here and not beside the
 * form because a rule is not a rendering decision: a consumer wiring their own design system to
 * `studio.collection.create` gets the same bounds without installing a component.
 */
export const collectionFormSchema = z.object({
  description: descriptionSchema,
  isPrivate: z.boolean(),
  name: displayNameSchema,
});

/**
 * CollectionFormValues is the validated create/edit collection form payload, derived from
 * {@link collectionFormSchema}. A form seeds, edits and submits this shape; the wrappers map it
 * onto the create and update tool inputs.
 */
export type CollectionFormValues = z.infer<typeof collectionFormSchema>;

/**
 * collectionCreateScope answers the `organizationId` a `studio.collection.create` carries for a
 * collection filed in `organizationId`: undefined for the reader's own scope, and the id for an
 * organization.
 *
 * The personal scope has one spelling on a create, the absent key, and the listing endpoints
 * refuse a second. A resource's record may name that scope either way: `null`, or the id of an
 * organization the host reads as the reader's own (a root organization). So every surface that
 * creates a collection beside a resource folds the record's id through this rule, and the
 * collection lands where the resource can be added to it.
 *
 * @param organizationId - The scope as the record or the surface names it.
 * @param isPersonalScope - The host's predicate for the reader's own scope,
 *   `StudioScopeSeam.isPersonalScope`.
 *
 * @example
 * ```ts
 * import { collectionCreateScope } from "@mountaya/studio";
 *
 * declare const itinerary: { organization_id: string | null };
 * declare const isPersonalScope: (organizationId: string | null | undefined) => boolean;
 *
 * const input = {
 *   isPrivate: true,
 *   name: "Alps",
 *   organizationId: collectionCreateScope(itinerary.organization_id, isPersonalScope),
 * };
 * ```
 */
export const collectionCreateScope = (
  organizationId: string | null | undefined,
  isPersonalScope: (organizationId: string | null | undefined) => boolean,
): string | undefined =>
  isPersonalScope(organizationId) ? undefined : (organizationId ?? undefined);
