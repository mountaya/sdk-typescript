import { lazy, Suspense, useEffect } from "react";

import {
  resolveWaypointName,
  selectWaypointDetails,
  type WaypointIcon,
  waypointDefaultName,
} from "@mountaya/studio";

import { useUiStore } from "../../headless/hooks/useUiStore.js";
import { useWaypointDetailsDialog } from "../../headless/hooks/useWaypointDetailsDialog.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { useOpenItineraryEditable } from "../hooks/useOpenItineraryEditable.js";
import { useItineraryView } from "../providers/ItineraryViewProvider.js";
import { WaypointDetailsView } from "./WaypointDetailsView.js";

/**
 * LazyWaypointWorkbench is the full-screen editor, code-split behind the grant that opens it.
 *
 * The two halves of this dialog have very different weights and very different audiences. The
 * reader's is a few lists of facts; the editor brings a colour wheel, an icon grid, a grid of
 * service tiles, a date field and a live summary of the waypoint, and an embed visitor or a
 * share-link recipient, who is most of the traffic a published itinerary sees, can never open
 * it. Splitting here is what keeps that reader from downloading a form the capability set
 * already refuses them.
 *
 * The local binding is named apart from the component it loads on purpose: a bare
 * `WaypointWorkbench` here would read as a second implementation of it.
 */
const LazyWaypointWorkbench = lazy(() =>
  import("./WaypointWorkbench.js").then((module) => ({ default: module.WaypointWorkbench })),
);

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = [
  "actions",
  "amenities",
  "amenityGroups",
  "editor",
  "placeEditor",
  "segments",
  "waypointDetails",
  "waypointEditor",
] as const;

/**
 * WaypointDetailsModal is the studio's one waypoint dialog, mounted once at the studio root.
 *
 * **It takes no props, and that is what makes one click on a waypoint mean the same thing
 * wherever it lands.** A `useState` inside the sidenav list would be reachable from that list's
 * `…` menu and from nowhere else, so a marker on the map and a mark on the elevation profile,
 * the two places a reader actually points at a waypoint, could not open it. This reads the
 * store slot the `detailsOpen` tool writes, on the same arrangement the share, export and
 * duplicate dialogs use.
 *
 * The place is RESOLVED from the open itinerary rather than captured at the click, so a peer's
 * rename or the co-pilot's edit landing while the dialog is open is reflected, and a place deleted
 * underneath it resolves to nothing and closes. The resolved display name is computed the same way
 * the sidenav row and the profile mark compute theirs, so the dialog says what the thing that was
 * clicked said.
 *
 * Which HALF renders is decided by the capability set and the itinerary's scope, not by a prop: a
 * surface granting `editor` gets the full-screen editor, and the embed and share viewers (which
 * grant neither), like an itinerary whose organization's agreement does not include Map Studio,
 * get the read-only dialog, centred. The asymmetry is deliberate. Writing a place down is a job
 * with several sections to it and deserves the screen; reading one is a glance, and a full-screen
 * takeover for a glance is a surface a reader has to escape from. The two share one arrangement
 * all the same, the sections down one side and the open one beside them, so the half a member
 * meets on an itinerary they may edit and the half they meet on one they may not read alike.
 */
export const WaypointDetailsModal = () => {
  const target = useUiStore(selectWaypointDetails);
  const { close } = useWaypointDetailsDialog();
  const canEdit = useOpenItineraryEditable();
  const words = useStudioScopedStrings(SECTIONS);
  const { source } = useItineraryView();

  const index = source.waypoints.findIndex((entry) => entry.id === target?.waypointId);
  const waypoint = index === -1 ? null : source.waypoints[index];

  // A slot that names a place the itinerary no longer holds is closed, and not only left
  // undrawn: it would open the dialog again, with no click, on the next itinerary that holds
  // the id.
  const unresolved = target !== null && (waypoint === undefined || waypoint === null);
  useEffect(() => {
    if (unresolved) {
      close();
    }
  }, [close, unresolved]);

  if (target === null || waypoint === undefined || waypoint === null) {
    return null;
  }

  const automaticName = waypointDefaultName(source.waypoints, index, words.waypointEditor.iconName);
  const name = resolveWaypointName(waypoint.name, automaticName);

  if (!canEdit || source.id === null) {
    return (
      <WaypointDetailsView key={waypoint.id} name={name} onClose={close} waypoint={waypoint} />
    );
  }

  // An emptied name field clears a point's name, which puts it back on its automatic one: its
  // glyph's word and its occurrence among the places that carry the glyph. A save sends the
  // form's glyph with the clear, so the name is counted with the form's glyph stood in for the
  // saved one. A point of interest is never unnamed, so an emptied field leaves it the name it
  // has, whatever glyph the form holds.
  const autoNameOf = (icon: WaypointIcon | null): string =>
    waypoint.mode === "point"
      ? waypointDefaultName(
          source.waypoints.map((entry, position) => (position === index ? { icon } : entry)),
          index,
          words.waypointEditor.iconName,
        )
      : name;

  // Keyed on the place, so reopening on a different one remounts with its values rather than
  // reconciling one draft into another.
  //
  // No fallback: the chunk lands in a frame or two after a deliberate click, and a spinner that
  // flashes for one frame is worse than nothing appearing for one frame.
  return (
    <Suspense fallback={null}>
      <LazyWaypointWorkbench
        autoNameOf={autoNameOf}
        itineraryId={source.id}
        key={waypoint.id}
        onClose={close}
        waypoint={waypoint}
      />
    </Suspense>
  );
};
