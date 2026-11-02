import { useEffect, useMemo } from "react";

import { useItineraries } from "@mountaya/client-react";
import { itineraryCeiling } from "@mountaya/studio";

import { useStudioViewer } from "../headless/hooks/useStudioViewer.js";
import { useStudioViewerItineraryLimit } from "../headless/hooks/useStudioViewerItineraryLimit.js";
import {
  useStudioOrganizations,
  useStudioWritableOrganizations,
} from "../headless/providers/organizations.js";

/**
 * AgreementLimits is what {@link useAgreementLimits} resolves: the resource ceilings in force for
 * the viewer in one scope, each null where none is. Mountaya's platform answers one itinerary
 * ceiling, the personal space's, which no agreement changes; an organization drafts without one.
 *
 * It carries no entitlement, and that is the point of it. A ceiling read off an entitlement is
 * something every cap-gated surface has to AND with a number, so a scope that offers a feature
 * and still caps itineraries cannot be expressed, and one that caps nothing has a gate that fires
 * anyway. A cap is a NUMBER, and whether one applies is whether there is a number.
 * Entitlements name features, and none of them is "has no ceiling".
 */
export interface AgreementLimits {
  /**
   * How many itineraries the viewer may own in the scope, or null where no ceiling is in force:
   * exactly when `itineraryCeiling` from `@mountaya/studio` names none, so a limit that is no
   * finite number (`Infinity`, the commonest spelling of "unlimited") is no ceiling here either.
   */
  readonly itineraries: number | null;
}

/**
 * ItineraryUsage is what {@link useItineraryUsage} resolves: how many itineraries the viewer
 * owns in one scope against the itinerary ceiling of that scope.
 */
export interface ItineraryUsage {
  /**
   * Whether the viewer owns as many itineraries as the ceiling allows, or more: the one answer
   * the create, import, duplicate and suggest surfaces gate on. False where no ceiling is in
   * force.
   */
  readonly atLimit: boolean;
  /**
   * How many distinct itineraries the viewer owns in the scope. Zero while the listing loads, and
   * zero where no ceiling is in force, since the listing is then never asked for.
   */
  readonly count: number;
  /** The itinerary ceiling in force, which a surface names in its copy, or null where none is. */
  readonly limit: number | null;
}

/**
 * useAgreementLimits resolves the resource ceilings in force in the scope `organizationId` names,
 * so a surface gates proactively without deriving any.
 *
 * The ceiling comes off the VIEWER SEAM rather than from a table here, and that is the whole
 * point of the seam: what a scope allows is the platform's to answer and the host's to relay, and
 * a studio surface needs a NUMBER. The seam answers null while the session is hydrating, which
 * reads as no ceiling: refusing work the viewer may be entitled to for as long as a bootstrap
 * takes is the wrong direction to be wrong in for a proactive gate, and the platform's
 * `limit-reached` is the enforcement behind it either way. That is the opposite call from
 * `hasEntitlement`, which answers false while unsettled, and the difference is stated on the seam
 * itself.
 *
 * Subscribed rather than read once: the ceiling lands after the studio mounts, and a surface
 * mounted before it renders again with the number when the viewer tells it, through
 * `useStudioViewerItineraryLimit`.
 *
 * Render-cheap: one narrow read, no request.
 *
 * @param organizationId - The scope a create targets: an organization, or the viewer's own space
 *   in any spelling the host's scope predicate reads, an omitted id among them.
 *
 * @example
 * ```tsx
 * declare const ownedCount: number;
 *
 * const { itineraries } = useAgreementLimits(null);
 * const canCreate = itineraries === null || ownedCount < itineraries;
 * ```
 */
export const useAgreementLimits = (organizationId?: string | null | undefined): AgreementLimits => {
  const stated = useStudioViewerItineraryLimit(useStudioViewer(), organizationId);

  // The ceiling rule decides whether the ceiling is in force, whatever the seam answered; the
  // count asked about is moot, since only the ceiling it names is read here.
  const itineraries = itineraryCeiling(stated, 0).limit;

  return useMemo(() => ({ itineraries }), [itineraries]);
};

/** USAGE_PAGE_CEILING is the largest page the usage count reads, the largest a listing serves. */
const USAGE_PAGE_CEILING = 100;

/**
 * useItineraryUsage resolves how many itineraries the viewer owns in the scope `organizationId`
 * names against that scope's itinerary ceiling, for the proactive create, import, duplicate and
 * suggest gates. It counts the itineraries of the listing and reports `atLimit` only when a
 * ceiling is in force and the count has reached it. Data still loading
 * counts as zero, so a surface never blocks before the listing resolves; the backend's
 * `limit-reached` stays the authoritative backstop behind this gate.
 *
 * **The listing only runs where there is a ceiling to check.** An uncapped scope's `atLimit` is
 * false whatever the count is, so fetching the listing to compute one would be a request whose
 * answer cannot change anything, and this hook is mounted by the create, import and suggest
 * surfaces, which is most of the studio. The query is gated rather than the count, so nothing
 * downstream branches on it: an uncapped scope reads a count of zero against no ceiling.
 *
 * It counts the viewer's own space alone, the listing read UNSCOPED, and only for a target the
 * host reads as personal (`isPersonalScope`). The listing is read a page at a time, in pages the
 * size of the ceiling where it fits one, and only until it holds as many itineraries as the
 * ceiling allows: past that the answer cannot change. A ceiling a host sets on an organization is not
 * one this listing can count, since an organization's listing holds its colleagues'
 * itineraries too: such a ceiling is no proactive gate here, and the platform's own refusal
 * answers it.
 *
 * @param organizationId - The scope a create targets, as {@link useAgreementLimits} takes it.
 */
export const useItineraryUsage = (organizationId?: string | null | undefined): ItineraryUsage => {
  const { isPersonalScope } = useStudioOrganizations();
  const personal = isPersonalScope(organizationId);
  const { itineraries: stated } = useAgreementLimits(organizationId);
  const limit = personal ? stated : null;
  const pageSize = Math.min(USAGE_PAGE_CEILING, Math.max(1, limit ?? 1));
  const { data, fetchNextPage, hasNextPage, isError, isFetchingNextPage } = useItineraries(
    { limit: pageSize },
    { enabled: limit !== null },
  );

  // Each itinerary is listed once, so the rows are the count, up to the ceiling: the listing is
  // read on only while it holds fewer than the ceiling allows.
  const count = data?.length ?? 0;
  const short = limit !== null && count < limit;
  useEffect(() => {
    if (short && hasNextPage && !isFetchingNextPage && !isError) {
      // The read's own state reports a failure; there is nothing to hold here.
      void fetchNextPage();
    }
  }, [fetchNextPage, hasNextPage, isError, isFetchingNextPage, short]);

  // The rule again, over the count this time. No ceiling reads as never full.
  const atLimit = itineraryCeiling(limit, count).full;

  return useMemo(() => ({ atLimit, count, limit }), [atLimit, count, limit]);
};

/**
 * useItineraryEntryUsage is {@link useItineraryUsage} for a surface that opens a create before
 * its form settles the scope: the import dropzone and the suggest form, whose staging form picks
 * the organization later. It reads the scope the session names, or the roster's default, and
 * reports the ceiling reached only where no organization the reader may pick would lift it: an
 * organization among the targets is somewhere the create can still land.
 *
 * @param organizationId - The scope the session names, or null where it names none yet.
 */
export const useItineraryEntryUsage = (organizationId: string | null): ItineraryUsage => {
  const { isPersonalScope } = useStudioOrganizations();
  const { defaultOrganizationId, options } = useStudioWritableOrganizations("itinerary");
  const usage = useItineraryUsage(organizationId ?? defaultOrganizationId);
  const organizationTarget = options.some((option) => !isPersonalScope(option.id));
  const atLimit = usage.atLimit && !organizationTarget;

  return useMemo(() => ({ ...usage, atLimit }), [usage, atLimit]);
};
