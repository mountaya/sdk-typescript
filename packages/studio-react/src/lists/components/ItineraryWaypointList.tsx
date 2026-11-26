import { Menu } from "@mantine/core";
import { useCallback } from "react";

import { extractPoint } from "@mountaya/elements/geo";
import { type ItineraryViewSource, waypointIconLabel } from "@mountaya/studio";
import type { StudioStrings } from "@mountaya/studio/strings";

import { AgentEntityIndicator } from "../../agent/components/AgentEntityIndicator.js";
import { PeerEntityIndicator } from "../../collab/components/PeerEntityIndicator.js";
import { usePeerLockLabels } from "../../collab/hooks/usePeerLockLabel.js";
import { useStudioFailureAlert } from "../../headless/hooks/useStudioFailureAlert.js";
import { useUiStore } from "../../headless/hooks/useUiStore.js";
import { useWaypointDetailsDialog } from "../../headless/hooks/useWaypointDetailsDialog.js";
import type {
  WaypointRowFailure,
  WaypointRowVerb,
} from "../../headless/hooks/useWaypointRowActions.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { AddWaypointButton } from "../../itinerary/components/AddWaypointButton.js";
import { WaypointIconCircle } from "../../itinerary/components/WaypointIconCircle.js";
import { useOpenItineraryEditable } from "../../itinerary/hooks/useOpenItineraryEditable.js";
import { useItineraryView } from "../../itinerary/providers/ItineraryViewProvider.js";
import { EmptyState } from "../../primitives/components/EmptyState.js";
import { menuActionIcons } from "../../rules/menuActions.js";
import { iconSizes } from "../../rules/sizing.js";
import { useStudioReachabilityStart } from "../../zone/hooks/useStudioReachabilityStart.js";
import { WaypointList as WaypointListElement, type WaypointListRow } from "./WaypointList.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = [
  "actions",
  "agentLock",
  "amenities",
  "amenityGroups",
  "collab",
  "contextmenu",
  "editor",
  "segments",
  "waypointDetails",
  "waypointEditor",
] as const;

const EditDetailsIcon = menuActionIcons.edit;
const ReachabilityIcon = menuActionIcons.reachability;

/**
 * waypointVerbFailureSentence names the waypoint verb a refusal came from, in the studio's
 * words: a move, a delete, or a save of the name, the colour or the icon.
 */
const waypointVerbFailureSentence = (
  words: StudioStrings["waypointEditor"],
  verb: WaypointRowVerb,
): string => {
  switch (verb) {
    case "move":
      return words.moveFailed;
    case "remove":
      return words.deleteFailed;
    case "recolor":
    case "rename":
    case "setIcon":
      return words.saveFailed;
  }
};

/** WaypointListSectionProps carry the resolved itinerary every mutation qualifies by. */
interface WaypointListSectionProps {
  itineraryId: string;
  readOnly?: boolean | undefined;
  waypoints: ItineraryViewSource["waypoints"];
}

/**
 * EditorWaypointList binds the `WaypointList` primitive to the studio's own state: what an icon is
 * CALLED, what its disk draws, and who a lock holder is.
 *
 * The disk is the interesting one, and it is why the mark arrives through the glyph seam rather
 * than from a table in here. A licensed set may not have its path data redistributed, so no
 * package carries artwork: `WaypointIconCircle` draws whatever the host's `markerIcons` answers,
 * and a slug it has nothing for draws nothing rather than a broken mark. Everything around it
 * (the rename, the row's verbs, the move session, the draft row, the lock) is the primitive's.
 */
const EditorWaypointList = ({
  itineraryId,
  readOnly = false,
  waypoints,
}: WaypointListSectionProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  const resolvePeerLockLabel = usePeerLockLabels();

  // The details dialog lives in the store and is mounted once at the studio root, so the row's
  // menu item, a click on the row body, a click on the marker and a click on the elevation
  // profile's mark all open the SAME dialog. A `useState` here is a dialog the map cannot
  // open.
  const { open: openDetails } = useWaypointDetailsDialog();

  // The row hands every refusal of its verbs back rather than raising it (where it belongs on
  // screen is this tree's decision), and the answer is the shared map alert, worded by the verb,
  // with the reason appended. The one-edit-at-a-time refusal reads as its own info sentence.
  const reportFailure = useStudioFailureAlert();
  const onFailure = useCallback(
    ({ result, verb }: WaypointRowFailure) =>
      reportFailure(result, waypointVerbFailureSentence(words.waypointEditor, verb)),
    [reportFailure, words],
  );

  const iconLabel = useCallback(
    (icon: ItineraryViewSource["waypoints"][number]["icon"]) =>
      waypointIconLabel(icon, words.waypointEditor.iconName),
    [words],
  );

  // The draft disk runs COLOURLESS: a draft waypoint carries no colour until the confirm
  // persists it, so the popover offers the glyph alone rather than a control that does nothing.
  // A read-only disk is inert but present: it reads as the on-map sprite for context.
  const renderIconCircle = useCallback(
    (row: WaypointListRow) => (
      <WaypointIconCircle
        color={row.isDraft ? null : row.waypoint.color}
        disabled={readOnly || row.lockHolderId !== null}
        icon={row.waypoint.icon}
        itineraryId={row.isDraft ? undefined : itineraryId}
        label={words.waypointEditor.iconCircleLabel}
        session={row.isDraft}
        waypointId={row.waypoint.id}
      />
    ),
    [itineraryId, readOnly, words],
  );

  // A DRAFT row offers no details editing. The verb writes against a saved waypoint id, and an
  // in-flight create has none, so the item is ABSENT rather than disabled, the same answer the
  // row's own "Move on map" gives to the same question.
  //
  // It renders FIRST in the menu (the host slot sits above "Move on map"), because describing a
  // place is what an author does to every waypoint and moving one is what they do to a few.
  //
  // "Reachability from here" follows it: it opens an editor too, the zone editor measuring from
  // where the waypoint stands, as the map's right-click opens it at a point. It is offered for an
  // itinerary of an organization that keeps zones and where the reader may create one, which is
  // where the zone is kept. A personal itinerary names no organization and is offered none, nor
  // is a draft, which stands nowhere saved yet.
  const organizationId = useUiStore((state) => state.activeItinerary?.organization_id ?? null);
  const reachability = useStudioReachabilityStart();
  const reachabilityOffered = reachability.keptIn(organizationId);
  const startReachability = reachability.start;
  const renderMenuItems = useCallback(
    (row: WaypointListRow) => {
      if (row.isDraft) {
        return null;
      }

      const [lng, lat] = extractPoint(row.waypoint.geojson)?.coordinates ?? [];
      const origin: [number, number] | null =
        lng === undefined || lat === undefined ? null : [lng, lat];

      return (
        <>
          <Menu.Item
            fz="xs"
            leftSection={<EditDetailsIcon size={iconSizes.sm} />}
            onClick={() => openDetails(row.waypoint.id)}
          >
            {words.waypointDetails.menuItem}
          </Menu.Item>
          {reachabilityOffered && origin !== null ? (
            <Menu.Item
              fz="xs"
              leftSection={<ReachabilityIcon size={iconSizes.sm} />}
              onClick={() => void startReachability(origin)}
            >
              {words.contextmenu.reachability}
            </Menu.Item>
          ) : null}
        </>
      );
    },
    [openDetails, reachabilityOffered, startReachability, words],
  );

  // A single click on a row opens the same dialog the marker does, so pointing at a waypoint
  // means one thing wherever it is pointed at. A draft row keeps the move it never had: there is
  // no saved place to describe yet.
  const onOpen = useCallback(
    (row: WaypointListRow) => {
      if (!row.isDraft) {
        openDetails(row.waypoint.id);
      }
    },
    [openDetails],
  );

  // Live awareness for one waypoint: the co-pilot's badge while the active run edits it, plus a
  // coloured avatar per peer looking at it. Each self-hides when it does not apply.
  const renderIndicators = useCallback(
    (waypointId: string) => (
      <>
        <AgentEntityIndicator id={waypointId} kind="waypoint" />
        <PeerEntityIndicator id={waypointId} kind="waypoint" />
      </>
    ),
    [],
  );

  return (
    <WaypointListElement
      addControl={readOnly ? undefined : <AddWaypointButton />}
      agentLockHint={words.agentLock.rowLocked}
      emptyState={
        <EmptyState
          description={words.waypointEditor.emptyDescription}
          icon={<Glyph name="pin" size={iconSizes.lg} />}
          size="inline"
          title={words.waypointEditor.emptyTitle}
        />
      }
      iconLabel={iconLabel}
      itineraryId={itineraryId}
      label={words.waypointEditor.listLabel}
      onFailure={onFailure}
      // Open on every surface, read-only included: the dialog withholds the FORM there, not the
      // place. A visitor clicking a row gets the same card the marker gives them.
      onOpen={onOpen}
      peerLockHint={resolvePeerLockLabel}
      readOnly={readOnly}
      renderIconCircle={renderIconCircle}
      renderIndicators={readOnly ? undefined : renderIndicators}
      renderMenuItems={readOnly ? undefined : renderMenuItems}
      waypoints={waypoints}
    />
  );
};

/**
 * ItineraryWaypointList is the studio's waypoint editor for the OPEN itinerary. It reads the
 * itinerary from the nearest {@link ItineraryViewProvider}, or from the studio's store where none
 * is mounted, and renders nothing with none open, the same empty case the editor bails on.
 *
 * The read-only signal is the granted capabilities and the itinerary's scope together
 * (`useOpenItineraryEditable`): a surface that withholds "editor" (the public share view), and an
 * itinerary whose organization's agreement does not include Map Studio, get the same rows with
 * every mutating affordance absent. The bus would refuse each write anyway, so the UI never offers
 * one it cannot dispatch.
 */
export const ItineraryWaypointList = () => {
  const canEdit = useOpenItineraryEditable();
  const { source } = useItineraryView();

  if (source.id === null) {
    return null;
  }

  return (
    <EditorWaypointList itineraryId={source.id} readOnly={!canEdit} waypoints={source.waypoints} />
  );
};
