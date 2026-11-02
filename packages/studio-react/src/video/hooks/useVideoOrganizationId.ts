import { useUiStore } from "../../headless/hooks/useUiStore.js";
import { useStudioItinerary } from "../../itinerary/hooks/useStudioItinerary.js";

/**
 * useVideoOrganizationId reads the organization that owns the WIZARD's exported
 * itinerary: its id, `null` for a personal itinerary, which belongs to none, and `undefined`
 * until the itinerary's detail has loaded. A surface waits under `undefined` and has its
 * answer under `null`, which is why they are told apart. The wizard is deliberately
 * decoupled from the studio's active itinerary (it opens from a list row, which is not
 * necessarily the active one), so the director's run scope must come from the
 * wizard's own itinerary, never from activeItinerary, which may be a different
 * itinerary or absent entirely. It reuses the SAME disabled-query pattern the
 * route sync uses (the same read under the same credential) on the DRAFT
 * surface: ownership is a property of the itinerary, not of a
 * publication, and this is the key the name + publication hooks already share, so the
 * read is a free cache hit. Shared by the director provider (the run's organization)
 * and the wizard's director-slot gating (availability), so both read one truth.
 *
 * @returns The owning organization's id, `null` for a personal itinerary, or `undefined` while
 * no detail says which.
 */
export const useVideoOrganizationId = (): string | null | undefined => {
  const itineraryId = useUiStore((state) => state.videoExport?.itineraryId ?? null);

  // Without an itinerary there is nothing to fetch, so the query stays disabled and
  // no detail states an owner.
  const { data } = useStudioItinerary(itineraryId ?? undefined);

  return data?.organization_id;
};
