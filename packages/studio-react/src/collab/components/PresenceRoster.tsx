import { Avatar, Tooltip } from "@mantine/core";
import type { ReactElement } from "react";
import { useCallback } from "react";

import { type CollabResource, collabPeerColor, selectCollabPeers } from "@mountaya/studio";

import { useUiStoreShallow } from "../../headless/hooks/useUiStoreShallow.js";
import { useStudioPeerName } from "../../headless/providers/studio.js";
import {
  type ScopedStudioStrings,
  StudioStringsScope,
  useStudioScopedStrings,
} from "../../headless/providers/studioStrings.js";
import { useCollabOrganizationId } from "../hooks/useCollabOrganizationId.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["collab"] as const;

/** An override of the words PresenceRoster says. */
export type PresenceRosterStrings = ScopedStudioStrings<(typeof SECTIONS)[number]>;

/**
 * MAX_VISIBLE_AVATARS caps how many peer avatars render before the group collapses
 * the remainder into a "+N" overflow avatar, so a busy session stays compact: at most
 * two faces, then a single count.
 */
const MAX_VISIBLE_AVATARS = 2;

/**
 * PresenceRosterProps name the editor resource whose collaborators the roster paints:
 * the open itinerary on the sidenav detail, the open zone on the zone panel. Scoping the
 * roster by resource keeps an itinerary's faces and a concurrently-open zone's faces
 * apart: each surface shows only ITS session's peers.
 */
export interface PresenceRosterProps {
  /** The editor resource whose session's collaborators the roster shows. */
  readonly resource: CollabResource;
  /**
   * Overrides the words this surface says, for this surface only.
   *
   * Folded onto whatever the provider resolved, so an override naming one key leaves the rest of
   * the section alone, and carried down to the rows and pickers this surface mounts. Scoped to
   * the sections it renders: a key it never says is a type error rather than a silent no-op.
   */
  readonly strings?: PresenceRosterStrings | undefined;
}

/**
 * PresenceRoster renders a compact Avatar.Group of the collaborators currently in the
 * given resource's session. The local user is never in the set (the slice holds only
 * peers), so no self-exclusion is needed here. Each avatar shows the collaborator's
 * initials in their deterministic palette color, with a tooltip carrying their
 * display name, resolved through the host's `resolvePeerName`. Beyond MAX_VISIBLE_AVATARS
 * the group collapses into a "+N" overflow avatar. The roster is silent when no peer is
 * present and while names load: a presence nicety carries no skeleton chrome.
 *
 * @example
 * ```tsx
 * declare const itineraryId: string;
 *
 * const roster = <PresenceRoster resource={{ id: itineraryId, kind: "itineraries" }} />;
 * ```
 */
export const PresenceRoster = ({ resource, strings }: PresenceRosterProps): ReactElement | null => {
  const words = useStudioScopedStrings(SECTIONS, strings);

  // The resource's connected peers, read as a value-stable list of user ids so a peer's
  // selection moving never re-renders the roster: only a join or leave (a change to the
  // id set) does. The owning org backs the name lookup.
  const peerIds = useUiStoreShallow((state) => Object.keys(selectCollabPeers(resource)(state)));
  const resolveName = useStudioPeerName(useCollabOrganizationId());

  const nameFor = useCallback(
    (userId: string): string => resolveName(userId) ?? words.collab.roster.unknownPeer,
    [resolveName, words],
  );

  if (peerIds.length === 0) {
    return null;
  }

  const visible = peerIds.slice(0, MAX_VISIBLE_AVATARS);
  const hidden = peerIds.slice(MAX_VISIBLE_AVATARS);
  const overflowLabel = words.collab.roster.overflow(hidden.length, hidden.map(nameFor).join(", "));

  return (
    <StudioStringsScope sections={SECTIONS} strings={strings}>
      <Avatar.Group aria-label={words.collab.roster.ariaLabel}>
        {visible.map((userId) => (
          <Tooltip key={userId} label={nameFor(userId)} position="bottom" withArrow>
            {/* role="img" + aria-label give the avatar the collaborator's name as its
                accessible name (a bare initials div is otherwise unnamed for a
                screen reader); the tooltip stays the pointer affordance. */}
            <Avatar
              aria-label={nameFor(userId)}
              color={collabPeerColor(userId)}
              name={nameFor(userId)}
              role="img"
              size="sm"
            />
          </Tooltip>
        ))}
        {hidden.length > 0 ? (
          <Tooltip label={overflowLabel} position="bottom" withArrow>
            {/* The overflow avatar names the collaborators it stands in for (in the
                tooltip and as its accessible name), so it is never an anonymous "+N". */}
            <Avatar aria-label={overflowLabel} role="img" size="sm">{`+${hidden.length}`}</Avatar>
          </Tooltip>
        ) : null}
      </Avatar.Group>
    </StudioStringsScope>
  );
};
