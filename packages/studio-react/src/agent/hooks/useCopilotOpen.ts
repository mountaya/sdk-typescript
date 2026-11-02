import type { ReactNode } from "react";

import { selectZoneCreateSetup } from "@mountaya/studio";
import { copilotOrganizationId, SEARCH_TAB_ID } from "@mountaya/studio/agent";

import { useStudioEntitlement } from "../../headless/hooks/useStudioEntitlement.js";
import { useUiStore } from "../../headless/hooks/useUiStore.js";
import { useCopilotAnswer } from "../../headless/providers/copilot.js";
import { useAgentThreadsStore } from "../providers/AgentThreadsProvider.js";
import { drawsNothing } from "../rules/drawnNode.js";

/**
 * useCopilotOpen reports whether the co-pilot panel is revealed. It is open when an AI
 * tab is active AND an editor resource is present: an open itinerary, a saved zone, OR an
 * armed zone CREATE (whose org rides the session before anything persists, so the
 * co-pilot is offered from the moment the create is armed, mirroring the itinerary
 * editor). The co-pilot is editor-scoped, so leaving the editor (stepping back to the
 * itinerary list, the open resource being deleted, or the create draft being discarded)
 * derives the panel closed with no tab-state change. Deriving the close rather than
 * dispatching a tab switch is deliberate: a switch while the editor is unwinding would
 * trigger the tab-URL sync mid-navigation and re-assert the editor route, wedging the
 * back button; a pure derivation leaves the leave navigation the sole writer. Re-entering
 * an editor with a live thread reopens it. The one derivation both the panel (its slide)
 * and the studio surface (its left inset) read, so the two can never disagree on whether
 * the co-pilot occupies the left edge.
 *
 * It ALSO steps aside while a zone is being set up. That step is spent reading and
 * clicking the map (placing an origin, watching a reachability band redraw), and the
 * co-pilot occupies the left edge of exactly that map. Suppressing it is a third term on
 * the same derivation rather than a saved "was it open" flag, so the restore is free:
 * creating the zone binds it, cancelling clears the surface, and arming a draw create
 * opens a session, each flipping the term back on its own, with the thread untouched.
 *
 * And it stays closed for a viewer the co-pilot is withheld from under a host that shows nothing
 * in its place. That viewer has no conversation to reach: the engine seeds them none and drops
 * what they send. With a notice from the host the panel opens on it, and with none there is
 * nothing to draw. "None" is every node React draws nothing for (see `drawsNothing`), so a seam
 * that states `showNotice && <Card />` keeps the panel closed while it shows no card. The panel's
 * body reads the same rule, so the panel never opens on an empty body. A host whose viewers all
 * hold the co-pilot grants `copilot` through its viewer, and the panel opens on the conversation.
 */
export const useCopilotOpen = (): boolean =>
  useCopilotOpenOver(
    useCopilotAnswer(useUiStore(copilotOrganizationId) ?? undefined).withheldNotice,
  );

/**
 * useCopilotOpenOver is {@link useCopilotOpen} for a surface that already holds the host's
 * withheld notice for the co-pilot's organization, so the host's seam is asked once per render.
 *
 * @param notice - The `withheldNotice` the host answers for the organization the co-pilot is
 * scoped to.
 * @returns Whether the co-pilot panel is revealed.
 */
export const useCopilotOpenOver = (notice: ReactNode): boolean => {
  const hasEditorResource = useUiStore(
    (state) =>
      state.activeItinerary !== null ||
      state.activeZone !== null ||
      state.zoneEditSession?.intent === "create",
  );
  const zoneCreateSetup = useUiStore(selectZoneCreateSetup);
  const tabOpen = useAgentThreadsStore((state) => state.activeTabId !== SEARCH_TAB_ID);
  const withheld = !useStudioEntitlement("copilot");
  const nothingToDraw = withheld && drawsNothing(notice);

  return tabOpen && hasEditorResource && !zoneCreateSetup && !nothingToDraw;
};
