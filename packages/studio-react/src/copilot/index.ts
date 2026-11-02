/**
 * `@mountaya/studio-react/copilot`: the studio's co-pilot, for a host that arranges its own
 * studio.
 *
 * {@link CopilotPanel} is the column the co-pilot talks through: the header with the provider and
 * model line, the gates that stand in front of a conversation the run would refuse, and the
 * transcript under its composer. It takes no props and reads the studio `MountayaStudioHost`
 * provides around it.
 *
 * **Where it stands.** The panel docks over the left edge of its nearest positioned ancestor, full
 * height and above the map, and slides in over whatever stands there. It opens when a co-pilot
 * tab is active over an open itinerary, a saved zone or a zone being created, and shuts when the
 * reader returns to Search, leaves the editor or starts a zone's setup step. For a viewer the
 * co-pilot is withheld from, it opens only where the host states a notice to show.
 * {@link useStudioCopilotInset} reports how much of the edge it covers at each moment, so the
 * host's own left-anchored chrome moves past it.
 *
 * **It is separate because it is the heaviest surface the studio draws.** Behind it sit a
 * markdown renderer and a syntax highlighter, and a session that never asks the co-pilot
 * anything should fetch neither. `<MountayaStudio>` already mounts the panel, loaded on its first
 * opening, so a host that mounts the assembled studio imports nothing from here. Importing this
 * entry is the decision to place the co-pilot in a layout of the host's own.
 *
 * What a conversation IS lives in `@mountaya/studio/agent`: the threads store, the run's
 * lifecycle and the gates a run is scoped by. This entry renders them.
 */

export { CopilotPanel } from "../agent/components/CopilotPanel.js";
export { useStudioCopilotInset } from "./hooks/useStudioCopilotInset.js";
