import { useUiStore } from "../../headless/hooks/useUiStore.js";

/**
 * useCollabOrganizationId resolves the owning organization of the resource the studio
 * is collaborating on right now: the open zone's org when a zone panel is bound, else
 * the open itinerary's. Both editor surfaces mirror their peers/locks/drafts into the
 * one shared collaboration slice, so every receive-side surface that resolves a peer's
 * NAME (the roster, the lock badge, the ghost label) reads the org from here rather
 * than hardcoding the itinerary, and a zone opened on its own (no itinerary loaded)
 * still names its collaborators from the zone's org. The zone wins when both are open
 * because the zone is the surface under edit; the two are same-tenant in practice, so
 * the fallback only matters when a zone is open without an itinerary.
 *
 * The choice is made on which resource is OPEN, never on whether its organization is
 * set: a personal resource belongs to no organization (`null`), and falling through
 * to the other record on that null would name a personal zone's collaborators from
 * an organization it does not belong to.
 */
export const useCollabOrganizationId = (): string | null =>
  useUiStore((state) =>
    state.activeZone
      ? state.activeZone.organization_id
      : (state.activeItinerary?.organization_id ?? null),
  );
