import { type ReactNode, useMemo } from "react";

import type { ItineraryWaypoint } from "@mountaya/elements/data";

import { usePluginSlot } from "../../headless/hooks/usePluginSlot.js";
import { PluginProfilePlot } from "../../plugins/components/PluginProfilePlot.js";
import { type WaypointMark, WaypointMarkers } from "../components/WaypointMarkers.js";

/** ProfileOverlayOptions carry what is drawn over the curve and who may draw there. */
interface ProfileOverlayOptions {
  /** Whether the profile is drawn in an embed, which draws no host layer. */
  readonly embedded: boolean;
  /** The itinerary a host's layer is drawn for, or null in a preview. */
  readonly itineraryId: string | null;
  /** Told the id of a waypoint mark the reader clicks. */
  readonly onWaypointSelect: (waypointId: string) => void;
  /** The waypoints the marks name. */
  readonly waypoints: ItineraryWaypoint[];
  /** The waypoint marks, placed against the route's own distances. */
  readonly waypointMarks: WaypointMark[];
}

/**
 * useProfileOverlay answers what is drawn over the curve: the waypoint marks, and a host's own
 * layer beside them off the embed.
 *
 * The plot's plugin region is read here, on every render path of the profile, so its hook count
 * is the same on each. It is not drawn on the public embed: the gate is the `embedded` flag and
 * no capability, as its render site says.
 */
export const useProfileOverlay = ({
  embedded,
  itineraryId,
  onWaypointSelect,
  waypointMarks,
  waypoints,
}: ProfileOverlayOptions): ReactNode => {
  const pluginPlot = usePluginSlot("profile.plot", { itineraryId: itineraryId ?? null });

  // What is drawn over the curve, as one node that keeps its identity across a scrub: the
  // element is memoized on its props, and its children are one of them.
  return useMemo(
    () => (
      <>
        {/* Waypoint marks place themselves from the plot, so they sit on the curve the
            element actually drew rather than on a copy of its scale. */}
        <WaypointMarkers
          marks={waypointMarks}
          onWaypointSelect={onWaypointSelect}
          waypoints={waypoints}
        />
        {/* A host's own layer over the curve, a second child beside the waypoint marks and
            placed the same way: through `useProfilePlot`, against the scale the element
            actually drew, so a mark and the line under it cannot disagree. Off the embed, like
            the header region. */}
        {embedded ? null : <PluginProfilePlot items={pluginPlot} />}
      </>
    ),
    [embedded, onWaypointSelect, pluginPlot, waypointMarks, waypoints],
  );
};
