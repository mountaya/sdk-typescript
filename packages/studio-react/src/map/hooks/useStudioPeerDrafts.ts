import { useEffect, useRef } from "react";

import type { PeerNameResolver } from "@mountaya/elements/collab";
import type { MapClient, PeerDraftEntity } from "@mountaya/elements/editor";
import { useLatestRef } from "@mountaya/elements-react";
import {
  type CollabPeerDraft,
  peerDraftGhosts,
  selectCollabPeerDrafts,
  selectCollabPeers,
} from "@mountaya/studio";

import { useActiveCollabResources } from "../../headless/hooks/useCollabResources.js";
import { useUiStore } from "../../headless/hooks/useUiStore.js";
import { useUiStoreShallow } from "../../headless/hooks/useUiStoreShallow.js";

/**
 * useStudioPeerDrafts paints each collaborator's in-flight edit on the local map as a
 * read-only ghost, and clears it when the edit ends or the hook unmounts.
 *
 * `peerDraftGhosts` in `@mountaya/studio` decides which drafts are ghosts and what each one
 * shows: a segment's routed line or a zone's polygon, in its author's color, labeled with
 * their name, and none for the entity the local user is editing. This hook reconciles the
 * map against that answer: a ghost in it is painted with `setPeerDraft`, and one painted
 * before that is no longer in it is cleared with `clearPeerDraft`. It reads the slice the
 * collaboration tools mirror into the store and drives the map client, and writes no store.
 *
 * What the binding adds to the rule:
 *
 * - **It folds every open editor resource**, an open itinerary's segment drafts and an open
 *   zone's zone draft, so no resource is a special case and a draft on a resource that is not
 *   open is never read.
 * - **It subscribes narrowly.** The drafts are selected by value and the present peers as
 *   their ids alone, so a peer's selection frame changes neither and runs no reconcile.
 * - **It resolves the color.** The rule answers a palette name, and the map needs a concrete
 *   value, read once per color scheme off the live theme.
 *
 * @param client The map to paint on, or null while none is mounted.
 * @param resolveName Resolves a peer's display name, as the roster and the lock badges do.
 *   Without one, or until it answers for a peer, the ghost carries the peer's initials.
 */
export const useStudioPeerDrafts = (
  client: MapClient | null,
  resolveName?: PeerNameResolver,
): void => {
  const resources = useActiveCollabResources();

  // Every open resource's peer drafts merged into one map, under one subscription: a
  // subscription per resource would change the number of hooks with the open set. Each
  // resource's map is the same object until a mutation replaces it, and the shallow comparison
  // answers the same merged reference until a draft's value changes.
  const drafts = useUiStoreShallow((state) => {
    const merged: Record<string, CollabPeerDraft> = {};
    for (const resource of resources) {
      Object.assign(merged, selectCollabPeerDrafts(resource)(state));
    }

    return merged;
  });
  // The present peers' ids across every open resource. A selection frame replaces a resource's
  // peers object and never its key set, so the ids are what is compared.
  const peerIds = useUiStoreShallow((state) => {
    const ids: string[] = [];
    for (const resource of resources) {
      ids.push(...Object.keys(selectCollabPeers(resource)(state)));
    }

    return ids;
  });
  const localSegmentEditId = useUiStore((state) => state.segmentEditSession?.segmentId ?? null);
  const localZoneEditId = useUiStore((state) => state.zoneEditSession?.zoneId ?? null);

  // The ghosts on the map, by draft key, so a reconcile clears the ones that dropped out.
  const paintedRef = useRef<Map<string, PeerDraftEntity>>(new Map());

  // The map the ghosts are on, for the unmount below to read.
  const clientRef = useLatestRef(client);

  useEffect(() => {
    if (!client) {
      // The map is gone and its ghosts with it: the next client is painted from nothing.
      paintedRef.current = new Map();

      return;
    }

    const ghosts = peerDraftGhosts({
      drafts,
      localSegmentEditId,
      localZoneEditId,
      presentPeerIds: peerIds,
      resolveName,
    });
    const wanted = new Map(ghosts.map((ghost) => [ghost.key, ghost.entity]));

    for (const [key, entity] of paintedRef.current) {
      if (!wanted.has(key)) {
        client.clearPeerDraft(entity);
      }
    }

    for (const ghost of ghosts) {
      client.setPeerDraft(ghost.entity, ghost.geometry, ghost.color, ghost.label);
    }

    paintedRef.current = wanted;
  }, [client, drafts, peerIds, localSegmentEditId, localZoneEditId, resolveName]);

  // A map may outlive the component that holds this hook, and a ghost left on it would show an
  // edit nothing follows any more. So unmounting clears every ghost painted, from the map they
  // are on. Declared after the reconcile, so a set-up that follows a teardown paints from
  // nothing.
  useEffect(
    () => () => {
      const mounted = clientRef.current;
      if (mounted) {
        for (const entity of paintedRef.current.values()) {
          mounted.clearPeerDraft(entity);
        }
      }

      paintedRef.current = new Map();
    },
    [clientRef],
  );
};
