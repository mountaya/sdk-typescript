import { WaypointCard } from "@mountaya/elements-react/elements";
import { type ItineraryWaypoint, itineraryWaypoint } from "@mountaya/elements/data";

import { useStudioUnits } from "../../headless/hooks/useStudioUnits.js";
import { useStudioFormatters } from "../../headless/providers/studio.js";
import { useWaypointCardWords } from "../hooks/useWaypointCardWords.js";

/** WaypointPreviewCardProps carry the place to state and the name it resolves to. */
interface WaypointPreviewCardProps {
  /** The RESOLVED display name: a nameless place reads its icon's word and its occurrence. */
  readonly name: string;
  readonly waypoint: ItineraryWaypoint;
}

/**
 * WaypointPreviewCard is the published `<WaypointCard>`, bound to the studio.
 *
 * **It is a BINDING and nothing else**, which is the whole point of it: the card is the
 * element an application built on the elements draws for a place, so the summary an author
 * edits beside is that component and no second rendering to keep in agreement with it. The
 * studio's read-only dialog states the same facts through `useWaypointCard`, the derivation the
 * element draws from. What this adds is the answers the element cannot resolve for itself and the
 * studio already holds: the reader's units, how their locale writes an instant, the mapping
 * from the wire record onto the shape an element draws, and the editor's own names for a
 * waypoint's sections and facts, so the card beside the form says what the form says.
 *
 * It renders whatever it is handed, which is what lets it mirror an EDIT in progress: the editor
 * projects its draft back into a waypoint through `previewWaypoint`, and this draws it.
 *
 * A waypoint with no geometry maps to nothing and renders nothing: the same rule
 * `itineraryWaypoints` keeps for a list, because a card about a place with nowhere to be is a
 * card about nothing.
 */
export const WaypointPreviewCard = ({ name, waypoint }: WaypointPreviewCardProps) => {
  const units = useStudioUnits();
  const formatters = useStudioFormatters();
  const strings = useWaypointCardWords();

  const place = itineraryWaypoint(waypoint);

  if (place === null) {
    return null;
  }

  return (
    <WaypointCard
      // A wall-clock cut-off needs a time zone, which an element cannot know and the studio's
      // formatting seam already answers for every other instant on screen.
      formatCutoffAt={(instant) => formatters.formatDateTime(instant)}
      name={name}
      strings={strings}
      units={units}
      waypoint={place}
    />
  );
};
