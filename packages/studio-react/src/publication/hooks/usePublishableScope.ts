import { isPublishableScope } from "@mountaya/studio";

import { useStudioOrganizations } from "../../headless/providers/organizations.js";

/**
 * usePublishableScope answers whether a resource's owning organization can produce published
 * output: {@link isPublishableScope} bound to the host's own notion of personal scope, read from
 * the organizations roster the studio is mounted with.
 *
 * Every surface that offers publish, download, share, embed, video or printed directions should
 * gate on this rather than re-derive the rule, because two predicates for one rule is the drift the
 * rule exists to prevent.
 *
 * @param organizationId The organization that owns the resource: `null` for a personal resource,
 * and `undefined` while the resource has not loaded.
 * @returns True for an organization the host's roster does not read as a personal scope, and
 * false for an absent or empty id.
 */
export const usePublishableScope = (organizationId: string | null | undefined): boolean => {
  const { isPersonalScope } = useStudioOrganizations();

  return isPublishableScope(organizationId, isPersonalScope);
};
