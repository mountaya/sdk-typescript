import { Avatar, Group, Tooltip } from "@mantine/core";
import type { CSSProperties, ReactElement } from "react";
import { useCallback, useMemo } from "react";

import { collabPeerColor, selectCollabLockHolder, selectCollabPeers } from "@mountaya/studio";

import { useActiveItineraryResource } from "../../headless/hooks/useCollabResources.js";
import { useUiStore } from "../../headless/hooks/useUiStore.js";
import { useUiStoreShallow } from "../../headless/hooks/useUiStoreShallow.js";
import { useStudioPeerName } from "../../headless/providers/studio.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { flattenLockLabel, lockTooltipStyles } from "../../rows/components/lockChrome.js";
import { iconSizes } from "../../rules/sizing.js";
import { useCollabOrganizationId } from "../hooks/useCollabOrganizationId.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["collab"] as const;

/**
 * PeerEntityIndicatorProps name the itinerary entity a row renders: a segment, a
 * segment group, or a waypoint, keyed by its id. A zone lives in its own editor
 * session and is never surfaced on an itinerary row, so the kind stops short of the
 * full lock vocabulary.
 *
 * Only a segment and a waypoint can be SELECTED, so a group entity resolves no
 * viewers: its indicator is the lock badge alone, which is exactly right, since a peer
 * editing a group's name and colour contends for the group, not for its members.
 */
export interface PeerEntityIndicatorProps {
  /** The entity's id. */
  readonly id: string;
  /** What the entity is. */
  readonly kind: "segment" | "segment-group" | "waypoint";
}

/**
 * PeerEntityBadgesProps carry the resolved live-collaboration state for one row: the
 * user ids of peers viewing the entity and the id of the peer holding its lock (null
 * when unheld). Only rendered when there is at least one of them.
 */
interface PeerEntityBadgesProps {
  lockHolderId: string | null;
  viewerIds: string[];
}

/**
 * PeerEntityBadges paints the awareness adornment for a contested row: a small
 * avatar per collaborator viewing the entity (their initials in their palette color,
 * tooltip "{name} is viewing"), plus an `action-edit` badge in the holder's color when a
 * collaborator holds the entity's soft-lock (tooltip "{name} is editing"). It
 * resolves the collaborator names through the host's peer-name seam, and because it
 * mounts ONLY when there is presence, an uncontested row never asks the seam. Read-only
 * display; blocking a local edit on a locked entity is separate.
 */
const PeerEntityBadges = ({ lockHolderId, viewerIds }: PeerEntityBadgesProps): ReactElement => {
  const words = useStudioScopedStrings(SECTIONS);
  const resolveName = useStudioPeerName(useCollabOrganizationId());

  const nameFor = useCallback(
    (userId: string): string => resolveName(userId) ?? words.collab.roster.unknownPeer,
    [resolveName, words],
  );

  // The pencil badge surfaces the SAME lock copy as the row's disabled actions menu, so
  // the two never read differently for the same held entity.
  const editingLabel = lockHolderId === null ? null : words.collab.lockedBy(nameFor(lockHolderId));

  // mantine:exempt: the badge paints in the HOLDER's palette hue, resolved per peer at
  // runtime, so no token names it. A style rather than a prop because the glyph paints from
  // `currentColor` and takes no colour of its own.
  const holderTint = useMemo(
    (): CSSProperties => (lockHolderId === null ? {} : { color: collabPeerColor(lockHolderId) }),
    [lockHolderId],
  );

  return (
    <Group gap="xxs">
      {viewerIds.map((userId) => {
        const viewingLabel = words.collab.peerViewing(nameFor(userId));

        return (
          <Tooltip key={userId} label={viewingLabel} position="right" withArrow>
            {/* role="img" + aria-label voice the "{name} is viewing" awareness to a
                screen reader; the tooltip is the pointer-only echo. */}
            <Avatar
              aria-label={viewingLabel}
              color={collabPeerColor(userId)}
              name={nameFor(userId)}
              role="img"
              size="xs"
            />
          </Tooltip>
        );
      })}
      {lockHolderId !== null && editingLabel !== null ? (
        <Tooltip label={editingLabel} position="right" styles={lockTooltipStyles} withArrow>
          {/* The glyph sits inside a role="img" span carrying the "{name} is editing"
              label: a bare <svg> the tooltip only describes is not reliably announced, so
              the wrapping element owns the accessible name. */}
          <span aria-label={flattenLockLabel(editingLabel)} role="img">
            <Glyph name="action-edit" size={iconSizes.sm} style={holderTint} />
          </span>
        </Tooltip>
      ) : null}
    </Group>
  );
};

/**
 * PeerEntityIndicator reads the live collaboration state for one segment or waypoint row and
 * renders the awareness badges only when a peer is viewing or holding the entity. A segment and
 * a waypoint are itinerary sub-entities, so it scopes its reads to the OPEN ITINERARY resource:
 * a concurrently-open zone's peers or locks never badge an itinerary row. The narrow slice reads
 * (a value-stable viewer-id list and this entity's lock holder) are keyed so a peer's selection
 * moving to another entity never re-renders the row: only a change to who is viewing or editing
 * this entity does. When uncontested, or when no itinerary is open, it renders nothing, so a row
 * with no live collaboration shows no chrome.
 */
export const PeerEntityIndicator = ({
  id,
  kind,
}: PeerEntityIndicatorProps): ReactElement | null => {
  const itineraryResource = useActiveItineraryResource();
  const viewerIds = useUiStoreShallow((state) => {
    const ids: string[] = [];
    if (itineraryResource === null) {
      return ids;
    }

    for (const peer of Object.values(selectCollabPeers(itineraryResource)(state))) {
      if (peer.selection?.kind === kind && peer.selection.id === id) {
        ids.push(peer.userId);
      }
    }

    return ids;
  });
  const lockHolderId = useUiStore((state) =>
    itineraryResource === null
      ? null
      : (selectCollabLockHolder(itineraryResource, kind, id)(state) ?? null),
  );

  if (viewerIds.length === 0 && lockHolderId === null) {
    return null;
  }

  return <PeerEntityBadges lockHolderId={lockHolderId} viewerIds={viewerIds} />;
};
