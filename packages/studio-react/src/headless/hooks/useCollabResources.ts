import { useMemo } from "react";

import type { CollabLockKind, CollabResource } from "@mountaya/studio";
import { selectCollabLockHolder, selectCollabLockHolderIds } from "@mountaya/studio";

import { useUiStore } from "./useUiStore.js";
import { useUiStoreShallow } from "./useUiStoreShallow.js";

/**
 * useActiveItineraryResource resolves the open itinerary as the {@link CollabResource} handle
 * its collaboration surfaces scope by: the presence roster, the segment and waypoint awareness
 * badges, the peer-draft ghosts and the live-aware segment fold each read ONLY this resource's
 * peers, locks and drafts, so a concurrent zone session never bleeds into an itinerary surface.
 *
 * The handle is memoised on the itinerary id, so it is one stable object per open itinerary: a
 * selector or effect keyed on it never churns while the same itinerary stays open.
 *
 * @returns The open itinerary's handle, or null when no itinerary is open.
 */
export const useActiveItineraryResource = (): CollabResource | null => {
  const itineraryId = useUiStore((state) => state.activeItinerary?.id ?? null);

  return useMemo<CollabResource | null>(
    () => (itineraryId === null ? null : { id: itineraryId, kind: "itineraries" }),
    [itineraryId],
  );
};

/**
 * useActiveZoneResource resolves the open zone as the {@link CollabResource} handle its
 * collaboration surfaces scope by: the zone panel's roster and lock badge and the zone
 * peer-draft ghost each read ONLY this resource's live picture, so a concurrent itinerary
 * session never bleeds into the zone panel. The handle is memoised on the zone id, the
 * zone-family twin of {@link useActiveItineraryResource}.
 *
 * @returns The open zone's handle, or null when no zone is open.
 */
export const useActiveZoneResource = (): CollabResource | null => {
  const zoneId = useUiStore((state) => state.activeZone?.id ?? null);

  return useMemo<CollabResource | null>(
    () => (zoneId === null ? null : { id: zoneId, kind: "zones" }),
    [zoneId],
  );
};

/**
 * useActiveCollabResources is the single source of truth for the studio's OPEN editor set: the
 * {@link CollabResource} handles a collaboration surface folds across.
 *
 * It composes the two singular resource hooks into one array, the itinerary before the zone,
 * and is the seam a multi-editor UI extends: a surface that reconciles every open resource at
 * once iterates THIS list rather than naming the itinerary and the zone by hand. A studio opens
 * at most one itinerary and one zone, so the set holds neither, either or both. The array is
 * memoised on the two handles, each already stable, so a selector or effect keyed on it never
 * churns.
 */
export const useActiveCollabResources = (): readonly CollabResource[] => {
  const itineraryResource = useActiveItineraryResource();
  const zoneResource = useActiveZoneResource();

  return useMemo<readonly CollabResource[]>(() => {
    const resources: CollabResource[] = [];
    if (itineraryResource !== null) {
      resources.push(itineraryResource);
    }

    if (zoneResource !== null) {
      resources.push(zoneResource);
    }

    return resources;
  }, [itineraryResource, zoneResource]);
};

/**
 * usePeerLockHolderId reports the id of the PEER holding one entity's soft-lock in the given
 * editor resource, or null when it is unheld.
 *
 * It is scoped by `resource` so an itinerary row reads only its itinerary session's locks and
 * a zone panel only its zone session's: a lock in a concurrently-open document never makes an
 * unrelated row inert. The collaboration session filters the local user's own locks out of
 * the store, so a present holder is always a PEER, which is why a row reads this to decide
 * whether to render itself inert without comparing against the local user.
 *
 * The narrow selector keys on THIS resource and entity's holder, so a lock elsewhere never
 * renders the row again; a null resource (no document open) or a null id (a draft or create
 * row with no server identity a peer could lock) is never locked.
 *
 * The holder is an ID rather than a name on purpose. Who that id belongs to is a directory
 * question (a member list, an organization, a display-name policy), and answering it here
 * would make this hook the second place a consumer's identity model has to be taught.
 */
export const usePeerLockHolderId = (
  resource: CollabResource | null,
  kind: CollabLockKind,
  id: string | null,
): string | null =>
  useUiStore((state) =>
    resource === null || id === null
      ? null
      : (selectCollabLockHolder(resource, kind, id)(state) ?? null),
  );

/** The one map a list holding no lock answers, so an unlocked chain keeps one identity. */
const noLockHolders: ReadonlyMap<string, string> = new Map();

/**
 * usePeerLockHolderIds reports who holds the soft-lock of each entity in a list, in one editor
 * resource, keyed by the entity's id: an entity absent from the map is free.
 *
 * The list form of {@link usePeerLockHolderId}, for a surface that renders every row of a chain:
 * one subscription for the whole list where the per-row hook is one per row, and one read of
 * the store per notification, through `selectCollabLockHolderIds`, whatever the length of the
 * list. The answer holds the listed entities alone and is compared member by member, so a lock
 * on an entity outside the list, in another document, or any other write to the store, never
 * hands back a new map. A null resource (no document open) holds no lock.
 *
 * The list is read at each render and at each notification, so a fresh list per render costs
 * one walk and hands back the same map.
 */
export const usePeerLockHolderIds = (
  resource: CollabResource | null,
  kind: CollabLockKind,
  entities: readonly { readonly id: string }[],
): ReadonlyMap<string, string> =>
  useUiStoreShallow((state): ReadonlyMap<string, string> => {
    if (resource === null) {
      return noLockHolders;
    }

    // Every holder of this kind in the resource, in one read. The studio answers the same map
    // for as long as the resource's locks stand.
    const holders = selectCollabLockHolderIds(resource, kind)(state);
    if (holders.size === 0) {
      return noLockHolders;
    }

    const held = new Map<string, string>();
    for (const entity of entities) {
      const holder = holders.get(entity.id);
      if (holder !== undefined) {
        held.set(entity.id, holder);
      }
    }

    return held.size === 0 ? noLockHolders : held;
  });
