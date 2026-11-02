import type { UiState } from "../../chrome/stores/uiStore.js";

/**
 * copilotOrganizationId reads the organization a co-pilot run is scoped to off the open editor
 * resource, and tells the two ways of having none apart.
 *
 * - A string is the organization that owns the open resource, and a run opens for it.
 * - `null` is an open resource that belongs to no organization: a personal itinerary or zone.
 *   A run belongs to an organization, whose AI provider it runs on, so there is no run to open,
 *   and the reader is told why rather than asked to open the thing they already have open.
 * - `undefined` is nothing open at all, and asking the reader to open something is right.
 *
 * The open resource decides, never whether its organization is set. A personal itinerary is an
 * answer rather than a gap, so it is not filled in from a zone open beside it, which would open
 * the run for an organization the itinerary is not in. An open itinerary decides first, then a
 * saved zone, then an armed zone create, whose organization rides the session because nothing is
 * persisted yet. An edit session carries no organization of its own: the zone it edits answers.
 *
 * One rule for every surface that asks, because the question comes up in more than one place:
 * whether the co-pilot panel offers a run at all, and which organization a run it starts opens
 * for. Reading each from here is what keeps the card a reader sees and the run that opens from
 * disagreeing about which resource the co-pilot is on.
 */
export const copilotOrganizationId = (state: UiState): string | null | undefined => {
  if (state.activeItinerary) {
    return state.activeItinerary.organization_id;
  }

  if (state.activeZone) {
    return state.activeZone.organization_id;
  }

  return state.zoneEditSession?.intent === "create"
    ? state.zoneEditSession.organizationId
    : undefined;
};
