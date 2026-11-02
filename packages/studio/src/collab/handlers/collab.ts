import type { z } from "zod";

import type { ResourceRef } from "@mountaya/client";

import type { studioToolContracts } from "../../bus/contracts/studioTools.js";
import { evictResources } from "../../data/rules/cache.js";
import { leaveDeletedItinerary, teardownActiveEditSession } from "../../edit/handlers/editLock.js";
import { recordItineraryDeleted } from "../../itinerary/handlers/itinerary.js";
import type { StudioToolContext, StudioToolDefinition } from "../../viewer/rules/context.js";
import { recordZoneDeleted } from "../../zones/handlers/zones.js";

/**
 * The collab tools are the receive side of real-time collaboration: the collaboration
 * session dispatches them as it decodes remote frames, and each one reconciles the
 * local studio with a change another collaborator made (a cache eviction, a tile
 * refetch, or a presence/lock/draft mirror into the UI store). None prompts for
 * confirmation: they present what already happened elsewhere, they do not initiate a
 * local write.
 *
 * Every collab tool sets `agentHidden`, so none appears in the co-pilot's
 * manifest: they are peer-frame reconcilers the collaboration session dispatches,
 * never verbs an agent should invoke. They stay fully dispatchable for that
 * session (the flag shapes only the LLM's visible surface).
 */

/**
 * CollabChangeApplyInput is the input the change-apply tool receives: the entity kind
 * + id, the lifecycle action, the owning itinerary (null for a zone and a collection,
 * which are org-scoped rather than itinerary-scoped), and the change frame's stream id
 * as the tile bust token. Exported so the collaboration session that builds and
 * dispatches it derives its shape from the published contract rather than
 * hand-mirroring it.
 */
export type CollabChangeApplyInput = z.infer<
  (typeof studioToolContracts)["studio.collab.change.apply"]["input"]
>;

/**
 * isActiveItinerary reports whether the itinerary open in the editor, at the moment of the
 * call, is the one named. A change is applied across an await, so each step that acts on the
 * open itinerary asks when it acts and keeps no earlier answer.
 */
const isActiveItinerary = (ctx: StudioToolContext, itineraryId: string): boolean =>
  ctx.ui.getState().activeItinerary?.id === itineraryId;

/**
 * leaveDeletedZone closes what the studio holds of a zone deleted elsewhere, read at the moment
 * of the call, and nothing else the reader has open.
 *
 * The zone slot (`activeZone`) is no reading of what is shown. The itinerary's own surfaces
 * (an import, a create, a suggestion) unbind the zone as they open over it, and the slot can
 * still outlive the zone's surface by a host's own write. So each thing a zone can hold is
 * asked for by name:
 *
 * - A zone edit session armed on the zone. It is torn down where it is, with its engine and its
 *   soft-lock. One authoring session is armed at a time, so a session of another family (a
 *   segment edit begun beside the zone surface) is the reader's and stays.
 * - The zone surface, when it is the open content and the zone it shows is this one. It shows
 *   the zone its slot names, or the one the armed zone edit session names when the slot names
 *   none, which is a proposal. The surface closes and what it was opened over is revealed.
 * - A slot that names the zone, or the slot of the surface that showed it. It is cleared with
 *   the preview configured on it.
 *
 * The selection is the reader's in every case and stays. The surface's own leave path
 * (`returnFromZoneSurface`) is not taken: it ends the zone's own session and clears the
 * selection, which a reader's own close asks about first and a peer's delete cannot.
 */
const leaveDeletedZone = (ctx: StudioToolContext, zoneId: string): void => {
  const ui = ctx.ui.getState();
  const isBound = ui.activeZone?.id === zoneId;
  const isArmed = ui.zoneEditSession?.zoneId === zoneId;
  const isShown =
    ui.openContent === "zone" && (ui.activeZone?.id ?? ui.zoneEditSession?.zoneId) === zoneId;

  if (isArmed) {
    // One authoring session is armed at a time, so the one torn down is the zone's.
    teardownActiveEditSession(ctx);
  }

  if (isShown) {
    ctx.ui.getState().setOpenContent(null);
  }

  if (isBound || isShown) {
    ctx.ui.getState().setActiveZone(null);
    ctx.ui.getState().setZonePreview(null);
  }
};

/**
 * changeApply reconciles the local studio with one persisted change a
 * collaborator made. It evicts the server-state cache the change invalidates so
 * the next read refetches the truth, and, when the affected itinerary is the
 * one open locally, refetches its vector tiles keyed to the change frame's
 * bust token so every peer converges on one deterministic fresh read:
 *
 * - itinerary: evict every itinerary listing, the detail, and the tile
 *   specification; when it is the ACTIVE itinerary, an `updated` refreshes the
 *   tiles with the change's bust token and a `deleted` closes what is the
 *   itinerary's ({@link leaveDeletedItinerary}): its detail, the edit armed on one
 *   of its segments or waypoints with its collaboration soft-lock, and its
 *   selection, so nothing keeps painting the deleted document. A surface the reader
 *   opened over it stays, a zone surface with its reshape included. The studio shows
 *   no notice of the delete.
 * - segment / waypoint: evict the owning itinerary's detail + specification, and
 *   refresh its tiles with the change's bust token when it is the active
 *   itinerary.
 * - zone: evict the zone's detail, every zone listing and the collections holding it, and refetch the
 *   zone tiles (zones carry no token-scoped tile param, so the queries are the
 *   authoritative scope and the tile refresh is the wall-clock zone bust). A
 *   `deleted` evicts every collection listing and every collection's zones instead of
 *   the collections holding it, since each serves the counts it changed, and it
 *   first closes what is the zone's: the zone surface when it shows that
 *   zone, the reshape armed on it with its soft-lock, and the zone slot with its
 *   preview. What the surface was opened over stays open, and so does a surface
 *   the reader opened over the zone, a session they armed since and their
 *   selection.
 * - collection: evict every collection listing and every itinerary listing, so a
 *   folder a colleague created, renamed or deleted (and a route or a zone they filed
 *   into one) appears in the reader's sidebar without a reload. The
 *   collection's own record and its specification are marked stale with them, so a read of
 *   the collection by its id answers the new name and a map rendered from it draws what
 *   was filed.
 *
 * A `deleted` of an itinerary, a zone or a collection also removes that resource's own entries
 * where the cache states an `evict` ({@link evictResources}): the draft, the publication and the
 * specification of an itinerary, a zone's record, a collection's record. No read will replace
 * them, so a cache that keeps stale data would answer the deleted record until it aged out.
 *
 * The evictions are awaited, and a binding may hold them for a refetch. What is open is
 * read at each step that acts on it: a `deleted` leaves the editor before the evictions,
 * and an `updated` refreshes the tiles of the itinerary open after them, so neither
 * touches what the reader opened in between.
 *
 * It needs the api seam to evict the cache; absent it, it returns a structured failure
 * rather than dropping the frame silently.
 */
export const changeApply: StudioToolDefinition<"studio.collab.change.apply"> = {
  agentHidden: true,
  handler: async (ctx, input) => {
    const { api } = ctx;
    if (!api) {
      return { code: "no-api", error: "collab change: no persistence seam", ok: false };
    }

    if (input.kind === "itinerary") {
      if (input.action === "deleted" && isActiveItinerary(ctx, input.id)) {
        // The open itinerary was deleted elsewhere. A bare slot clear would strand an edit
        // of one of its segments or waypoints: the authoring engine armed on the map and
        // the collaboration soft-lock it took, with the overlay still painting the deleted
        // document and a later commit sent to an itinerary that is gone.
        // leaveDeletedItinerary ends that edit, releases its soft-lock, clears the
        // selection and the slot and writes the URL key of the detail, and leaves a
        // surface the reader opened over the itinerary: a zone and its reshape still
        // exist. Every seam it touches is optional, so it is a plain store clear where
        // the router, the map or the collab seam is absent (an embed, a render-free test).
        // The reader is shown no notice of the delete.
        //
        // Before the evictions, and for these reasons. A cache that refetches what is on
        // screen would ask for the deleted detail while the editor still shows it.
        // And the evictions are a round trip: whatever the reader opens during it is
        // theirs, and a teardown that waited would close that instead.
        leaveDeletedItinerary(ctx, input.id);
      }

      // A deleted itinerary's own entries are removed where the cache can, beside the
      // invalidations below: no read will replace them. The delete is recorded first, for a
      // cache that states no `evict` and goes on answering the record.
      if (input.action === "deleted") {
        recordItineraryDeleted(ctx, input.id);
        evictResources(
          api.cache,
          { id: input.id, kind: "itinerary" },
          { id: input.id, kind: "itinerary", surface: "published" },
          { id: input.id, kind: "itinerarySpecification" },
        );
      }

      await Promise.all([
        api.cache.invalidate({ kind: "itineraries" }),
        api.cache.invalidate({ id: input.id, kind: "itinerary" }),
        api.cache.invalidate({ id: input.id, kind: "itinerarySpecification" }),
      ]);

      // Read after the evictions, never before them: the token is this change's, and
      // it refreshes the tiles of the itinerary open once they settle, or of none.
      if (input.action === "updated" && isActiveItinerary(ctx, input.id)) {
        // A remote update to the open itinerary lands while the local map is
        // idle, so the synchronous token-keyed refetch repaints the persisted
        // geometry in place without a pan/zoom.
        ctx.map?.refreshItineraryTiles(input.bustToken);
      }

      return { ok: true, summary: `Applied a remote itinerary ${input.action} (${input.id}).` };
    }

    if (input.kind === "segment" || input.kind === "waypoint") {
      // A segment/waypoint change scopes its refetch to the owning itinerary,
      // which the shared itineraryId names (the change's own id is the segment or
      // waypoint). A null owner has nothing to scope, so nothing to evict.
      if (input.itineraryId !== null) {
        await Promise.all([
          api.cache.invalidate({ id: input.itineraryId, kind: "itinerary" }),
          api.cache.invalidate({ id: input.itineraryId, kind: "itinerarySpecification" }),
        ]);

        // Read after the evictions, as the itinerary branch reads it.
        if (isActiveItinerary(ctx, input.itineraryId)) {
          ctx.map?.refreshItineraryTiles(input.bustToken);
        }
      }

      return {
        ok: true,
        summary: `Applied a remote ${input.kind} ${input.action} (${input.id}).`,
      };
    }

    if (input.kind === "collection") {
      // A deleted collection's own entry is removed where the cache can, beside the
      // invalidations below: no read will replace it.
      if (input.action === "deleted") {
        evictResources(api.cache, { id: input.id, kind: "collection" });
      }

      // Two listings move with a collection: every collection listing, by its family, since
      // each serves the collection's own record (its name, its counts) whatever it was
      // filtered by, and every itinerary listing, since a route filed or unfiled changes which
      // itineraries a listing filtered by `in_collection` holds.
      //
      // The collection's own entries go with them, named by its id: its record, which a
      // rename replaces, and its specification, the layers a map renders it from, which a route
      // or a zone filed into it changes. Neither listing above holds either.
      await Promise.all([
        api.cache.invalidate({ kind: "itineraries" }),
        api.cache.invalidate({ kind: "collections" }),
        api.cache.invalidate({ id: input.id, kind: "collection" }),
        api.cache.invalidate({ id: input.id, kind: "collectionSpecification" }),
      ]);

      return { ok: true, summary: `Applied a remote collection ${input.action} (${input.id}).` };
    }

    // kind === "zone". A zone deleted elsewhere while it is open here is left for
    // the reason the open itinerary is, and before the evictions for the same
    // reasons: its reshape holds an engine and a soft-lock, and a later Save would
    // write to a zone that is gone. The zone surface is a panel over whatever the
    // sidenav showed, so leaving it reveals that again: the itinerary the reader had
    // open beside the zone is theirs and stays open. A surface the reader put over the
    // zone is theirs too, so only the zone's own slots go from under it.
    if (input.action === "deleted") {
      leaveDeletedZone(ctx, input.id);

      // A write of the zone this studio sent may still be out. Its answer is written nowhere
      // from here on, whatever the cache still holds for the zone.
      recordZoneDeleted(ctx, input.id);

      // The zone's own entry is removed where the cache can, beside the invalidations below.
      evictResources(api.cache, { id: input.id, kind: "zone" });
    }

    // Evict the zone's detail so a re-open reads the new revision, every zone listing, which
    // serves the zone's record, and the collections holding it so the manage picker reflects
    // any add/remove; then refetch the zone tiles so a persisted or deleted zone repaints.
    // Zones carry no token-scoped tile param, so the queries are the authoritative scope and
    // the refresh is the wall-clock zone bust.
    //
    // A delete reaches further, as the studio's own delete does: the collections that held the
    // zone count one fewer, and every collection listing serves those counts, so every
    // collection listing and every collection's zones go, whatever they were filtered by.
    const collectionRefs: readonly ResourceRef[] =
      input.action === "deleted"
        ? [{ kind: "collections" }, { kind: "collectionZones" }]
        : [{ filters: { zone_id: input.id }, kind: "collections" }];
    await Promise.all([
      api.cache.invalidate({ id: input.id, kind: "zone" }),
      api.cache.invalidate({ kind: "zones" }),
      ...collectionRefs.map((ref) => api.cache.invalidate(ref)),
    ]);

    ctx.map?.refreshZoneTiles();

    return { ok: true, summary: `Applied a remote zone ${input.action} (${input.id}).` };
  },
};

/**
 * listApply refetches every itinerary listing after a remote change to the SET of
 * itineraries (a create or delete elsewhere), so the sidenav shows the new
 * membership. It needs the api seam to evict the cache; absent it, it returns a
 * structured failure.
 */
export const listApply: StudioToolDefinition<"studio.collab.list.apply"> = {
  agentHidden: true,
  handler: async (ctx) => {
    const { api } = ctx;
    if (!api) {
      return { code: "no-api", error: "collab list: no persistence seam", ok: false };
    }

    await api.cache.invalidate({ kind: "itineraries" });

    return { ok: true, summary: "Refreshed the itineraries listing." };
  },
};

/**
 * presenceSnapshot replaces the tracked collaborators with the session's
 * authoritative connected list (sent on connect / reconnect). Peers absent from
 * the snapshot are dropped; peers present keep their live selection so a
 * reconnect does not flicker an active collaborator's focus. UI-only, so it
 * needs no api seam.
 */
export const presenceSnapshot: StudioToolDefinition<"studio.collab.presence.snapshot"> = {
  agentHidden: true,
  handler: (ctx, input) => {
    ctx.ui.getState().collabApplyPresenceSnapshot(input.resource, input.peers);

    return {
      ok: true,
      summary: `Applied a presence snapshot of ${input.peers.length} collaborator(s).`,
    };
  },
};

/**
 * presenceSet tracks a collaborator that joined (or refreshes one already
 * tracked, keeping their live selection). UI-only.
 */
export const presenceSet: StudioToolDefinition<"studio.collab.presence.set"> = {
  agentHidden: true,
  handler: (ctx, input) => {
    ctx.ui.getState().collabPeerJoin(input.resource, {
      connectedAt: input.connectedAt,
      userId: input.userId,
    });

    return { ok: true, summary: `Collaborator ${input.userId} joined.` };
  },
};

/**
 * presenceClear stops tracking a collaborator that left, dropping their live
 * selection and any drafts they were authoring. UI-only.
 */
export const presenceClear: StudioToolDefinition<"studio.collab.presence.clear"> = {
  agentHidden: true,
  handler: (ctx, input) => {
    ctx.ui.getState().collabPeerLeave(input.resource, input.userId);

    return { ok: true, summary: `Collaborator ${input.userId} left.` };
  },
};

/**
 * peerSelectionSet mirrors the entity a collaborator has focused (null clears
 * their focus). A no-op when the peer is not tracked yet. UI-only.
 */
export const peerSelectionSet: StudioToolDefinition<"studio.collab.peerSelection.set"> = {
  agentHidden: true,
  handler: (ctx, input) => {
    ctx.ui.getState().collabSetPeerSelection(input.resource, input.userId, input.selection);

    return { ok: true, summary: `Mirrored ${input.userId}'s selection.` };
  },
};

/**
 * lockSet marks an entity as being edited by a collaborator, so the local UI can
 * surface a "locked by …" affordance. UI-only.
 */
export const lockSet: StudioToolDefinition<"studio.collab.lock.set"> = {
  agentHidden: true,
  handler: (ctx, input) => {
    ctx.ui.getState().collabSetLock(input.resource, input.kind, input.id, input.userId);

    return { ok: true, summary: `Locked ${input.kind} ${input.id} for ${input.userId}.` };
  },
};

/**
 * lockSnapshot replaces the tracked locks with the session's authoritative held-lock
 * set (sent on connect / reconnect and re-sent periodically), so an entity absent
 * from the snapshot has its lock cleared. It is what lets a stale "locked by …" badge
 * self-heal when its holder departs uncleanly and drops off the next snapshot. Every
 * entry is a PEER lock (the session filters the local user's own out), so it is not
 * echo-suppressed the way a single lock frame is. UI-only, so it needs no api seam.
 */
export const lockSnapshot: StudioToolDefinition<"studio.collab.lock.snapshot"> = {
  agentHidden: true,
  handler: (ctx, input) => {
    ctx.ui.getState().collabApplyLockSnapshot(input.resource, input.locks);

    return {
      ok: true,
      summary: `Applied a lock snapshot of ${input.locks.length} held lock(s).`,
    };
  },
};

/**
 * lockClear releases the live lock on one entity (its holder committed or
 * cancelled their edit). UI-only.
 */
export const lockClear: StudioToolDefinition<"studio.collab.lock.clear"> = {
  agentHidden: true,
  handler: (ctx, input) => {
    ctx.ui.getState().collabClearLock(input.resource, input.kind, input.id);

    return { ok: true, summary: `Released the lock on ${input.kind} ${input.id}.` };
  },
};

/**
 * peerDraftSet records a collaborator's in-flight projection so the local map (and,
 * for a segment, the elevation panel) can preview a peer's edit before it persists: a
 * segment routes through the segment peer-draft slice, a zone through the zone one.
 * UI-only.
 */
export const peerDraftSet: StudioToolDefinition<"studio.collab.peerDraft.set"> = {
  agentHidden: true,
  handler: (ctx, input) => {
    if (input.kind === "zone") {
      ctx.ui.getState().collabSetPeerZoneDraft(input.resource, input.id, input.userId, input.zone);

      return { ok: true, summary: `Previewing ${input.userId}'s draft of zone ${input.id}.` };
    }

    ctx.ui
      .getState()
      .collabSetPeerDraft(input.resource, input.kind, input.id, input.userId, input.segment);

    return {
      ok: true,
      summary: `Previewing ${input.userId}'s draft of ${input.kind} ${input.id}.`,
    };
  },
};

/**
 * peerDraftClear drops the live draft preview on one entity (the peer's edit
 * ended). UI-only.
 */
export const peerDraftClear: StudioToolDefinition<"studio.collab.peerDraft.clear"> = {
  agentHidden: true,
  handler: (ctx, input) => {
    ctx.ui.getState().collabClearPeerDraft(input.resource, input.kind, input.id);

    return { ok: true, summary: `Cleared the draft preview on ${input.kind} ${input.id}.` };
  },
};

/**
 * reset drops one editor resource's mirrored collaboration picture (its peers,
 * locks, and drafts) when that session tears down (an itinerary switch, a close, or
 * the studio unmounting). The collaboration provider dispatches it on editor-session
 * disposal, the single seam that ends a resource's live picture, so a stale
 * collaborator never lingers into the next document. Scoped to the named resource,
 * so a concurrent session's picture is untouched. UI-only, so it needs no api seam.
 */
export const reset: StudioToolDefinition<"studio.collab.reset"> = {
  agentHidden: true,
  handler: (ctx, input) => {
    ctx.ui.getState().collabReset(input.resource);

    return { ok: true, summary: "Cleared the collaboration state for the resource." };
  },
};
