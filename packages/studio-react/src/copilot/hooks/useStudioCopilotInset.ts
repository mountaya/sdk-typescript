import { useCopilotOpen } from "../../agent/hooks/useCopilotOpen.js";
import { STUDIO_COPILOT_PANEL_WIDTH } from "../../rules/sizing.js";

/**
 * useStudioCopilotInset reports how much of the left edge the co-pilot's panel covers, in CSS
 * pixels: the panel's width while it is open, and 0 while it is shut.
 *
 * `CopilotPanel` docks over the left edge of its nearest positioned ancestor, full height, and
 * slides in over whatever stands there. A host that places it beside chrome of its own moves that
 * chrome past the inset, as `<MountayaStudio>` moves its search bar and its elevation profile.
 * The value changes as the panel opens and shuts: when a co-pilot tab is active over an open
 * itinerary, a saved zone or a zone being created, outside a zone's setup step, and, for a viewer
 * the co-pilot is withheld from, only where the host states a notice to show.
 *
 * @returns The width the panel covers at the left edge, or 0.
 * @throws {MountayaElementsError} Outside a `<MountayaStudioHost>`, whose stores the panel's
 * state is read from.
 *
 * @example
 * import { MountayaStudioHost, type MountayaStudioHostProps } from "@mountaya/studio-react";
 * import { CopilotPanel, useStudioCopilotInset } from "@mountaya/studio-react/copilot";
 *
 * const Toolbar = () => {
 *   const inset = useStudioCopilotInset();
 *
 *   return <nav style={{ left: inset + 16, position: "absolute", top: 16 }}>Itineraries</nav>;
 * };
 *
 * export const Studio = (props: MountayaStudioHostProps) => (
 *   <MountayaStudioHost {...props}>
 *     <div style={{ height: "100vh", position: "relative" }}>
 *       <CopilotPanel />
 *       <Toolbar />
 *     </div>
 *   </MountayaStudioHost>
 * );
 */
export const useStudioCopilotInset = (): number =>
  useCopilotOpen() ? STUDIO_COPILOT_PANEL_WIDTH : 0;
