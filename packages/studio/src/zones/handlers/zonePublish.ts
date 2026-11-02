import type { Zone } from "@mountaya/client";

import { lockHolderOf } from "../../bus/rules/errors.js";
import type { ToolFailure } from "../../bus/rules/types.js";
import { selectActiveEditEngine } from "../../chrome/rules/agentSelectors.js";
import { selectZoneEditDirty, type UiState } from "../../chrome/stores/uiStore.js";
import { collabResourceKey } from "../../collab/stores/collab.js";
import { invalidateLanded, type StudioCache } from "../../data/rules/cache.js";
import {
  acquireCollabLock,
  collabLockedError,
  editInProgressError,
  releaseCollabEntity,
} from "../../edit/handlers/editLock.js";
import {
  isKnownPersonal,
  requirePublishEntitlement,
} from "../../itinerary/handlers/publicationScope.js";
import type { StudioToolContext, StudioToolDefinition } from "../../viewer/rules/context.js";
import { publishZone as publishZoneRequest } from "./restZones.js";
import { savedZoneOrganization, storeWrittenZone } from "./zones.js";

/**
 * settleZonePublication writes what a publish or a withdrawal of a zone answered, and marks
 * stale what it changed. Both verbs make the same moves, so they read as one, and they are the
 * moves the itinerary's twins make.
 *
 * - The DRAFT entry and the bound panel take the answer ({@link storeWrittenZone}), which also
 *   marks every zone listing stale, since each serves the zone's `status`.
 * - The PUBLISHED entry is what the act changed, so it is the zone key named, with its surface.
 *   Invalidation matches by prefix, and the draft key is a prefix of the published one, so naming
 *   the draft would reach both and throw away the payload seeded a line above.
 *
 * Not awaited, and never rejecting: the write has landed, whatever the cache makes of it.
 */
export const settleZonePublication = (
  ctx: StudioToolContext,
  cache: StudioCache,
  zone: Zone,
): void => {
  storeWrittenZone(ctx, cache, zone);
  void invalidateLanded(cache, { id: zone.id, kind: "zone", surface: "published" });
};

/**
 * zoneEditRefusal answers what an open edit makes of a publish of `zoneId`: an edit of anything
 * else, a reshape of this zone whose shape has not been saved, or a zone form holding what its
 * reader has not saved (the store's `zoneFormUnsaved`) refuses as `edit-in-progress`, and a
 * reshape of this zone that holds what was saved refuses nothing.
 *
 * A zone differs from an itinerary here, and on purpose. A hand-drawn zone opens with its reshape
 * armed, so an armed session on the zone is the panel at rest rather than an edit in flight:
 * refusing it would refuse every publish of a hand-drawn zone from its own panel. What publishing
 * must not freeze is what the reader has changed and not saved: the session's shape, and the
 * name, the description, the severity, the window and the reachability parameters the form
 * holds until its Save.
 */
const zoneEditRefusal = (state: UiState, zoneId: string): ToolFailure | null => {
  const engine = selectActiveEditEngine(state);
  if (engine !== null && (engine.kind !== "zone" || engine.zoneId !== zoneId)) {
    return editInProgressError(engine.kind);
  }

  return state.zoneFormUnsaved || selectZoneEditDirty(state) ? editInProgressError("zone") : null;
};

/**
 * publishWithOwnHoldReleased sends the publish, giving back for its length the hold the reader's
 * own reshape of the zone has on it, and taking it again once the publish has answered.
 *
 * Publishing is refused while ANY lock on the zone is held, the publisher's own included, since a
 * held lock is an edit that has not been committed. The reshape a hand-drawn zone opens with
 * holds the reader's lock while holding nothing unsaved ({@link zoneEditRefusal} has refused a
 * reshape that does), so its hold is ended before the request through the teardown every edit
 * ends its hold by ({@link releaseCollabEntity}: the draft a collaborator sees is cleared and the
 * lock released), and taken again after it, leaving the session armed. A collaborator who takes
 * the zone meanwhile keeps it: the lock is then theirs, and the panel reads it as any lock a peer
 * holds.
 *
 * With no reshape of the zone armed, or no collaboration seam, nothing is held and the request is
 * sent as it stands.
 */
const publishWithOwnHoldReleased = async (
  ctx: StudioToolContext,
  zoneId: string,
  send: () => Promise<Zone>,
): Promise<Zone> => {
  const held = ctx.collab !== undefined && ctx.ui.getState().zoneEditSession?.zoneId === zoneId;
  if (!held) {
    return send();
  }

  // Awaited, so the request is sent once the server has heard the lock given back.
  await releaseCollabEntity(ctx, "zone", zoneId);

  try {
    return await send();
  } finally {
    // Taken again only while the reshape it was given back for is still armed: a session that
    // ended meanwhile gave its hold up with it.
    if (ctx.ui.getState().zoneEditSession?.zoneId === zoneId) {
      void acquireCollabLock(ctx, "zone", zoneId).catch(() => null);
    }
  }
};

/**
 * publishRefusedByOwnLock reads a publish the API refused for a lock the reader holds
 * themselves: a 409 naming them as its holder. It is their own edit that has not been committed,
 * open here while the lock was being given back or in another of their sessions, so it answers
 * `edit-in-progress`, as an edit open here does, rather than naming the reader as the collaborator
 * holding the zone. Null for any other failure, which the bus classifies.
 */
const publishRefusedByOwnLock = (ctx: StudioToolContext, error: unknown): ToolFailure | null => {
  const holderId = lockHolderOf(error);

  return holderId !== undefined && holderId === ctx.viewer.getUserId()
    ? editInProgressError("zone")
    : null;
};

/**
 * publishZone freezes the zone's latest saved revision into its publication, which is what the
 * collection embeds and the collection share links holding it then serve. The studio keeps
 * reading and writing the draft, so publishing changes nothing the editor shows: it changes what
 * everyone else sees. It is the twin of `studio.itinerary.publish`, and reads as one.
 *
 * It refuses before the request, in the order the API asks the same questions:
 *
 * - a zone the session knows to be PERSONAL, with `forbidden`: the personal space publishes
 *   nothing, and the server refuses the same act on the same fact;
 * - a viewer without the `publish` entitlement, with `upgrade-required`
 *   ({@link requirePublishEntitlement});
 * - a context with no persistence seam, with `no-api`;
 * - any lock a collaborator holds on the zone, with the holder named;
 * - an edit of anything else, an unsaved reshape of this zone, or a zone form holding what its
 *   reader has not saved ({@link zoneEditRefusal}).
 *
 * The lock and the edit are courtesy pre-checks that avoid a pointless round-trip; the server
 * runs its own lock snapshot and is the authority. The reader's own reshape of the zone, armed
 * and saved, is no refusal: its hold is given back for the length of the request
 * ({@link publishWithOwnHoldReleased}). A refusal the server answers for a lock the reader
 * holds themselves is their own edit, `edit-in-progress` ({@link publishRefusedByOwnLock}).
 *
 * Hidden from the LLM manifest. Publishing is an editorial act (deciding that what the public
 * sees should now be this), and the decision stays the user's. It persists, so it needs the api
 * seam. ctx is the first positional parameter.
 */
export const publishZone: StudioToolDefinition<"studio.zone.publish"> = {
  agentHidden: true,
  handler: async (ctx, input) => {
    const { zoneId } = input;

    // A UX and agent-containment gate, not the security boundary: the server refuses the same
    // act on the same fact, and is what actually stops it.
    if (isKnownPersonal(ctx, savedZoneOrganization(ctx, zoneId))) {
      return {
        code: "forbidden",
        error: "this zone is personal: only an organization's zones can be published",
        ok: false,
      };
    }

    const withheld = requirePublishEntitlement(ctx);
    if (withheld) {
      return withheld;
    }

    if (!ctx.api) {
      return { code: "no-api", error: "publish zone: no persistence seam", ok: false };
    }

    const state = ctx.ui.getState();

    // The mirrored map holds only collaborators' locks: the session drops the reader's own.
    const resource = state.collabByResource[collabResourceKey({ id: zoneId, kind: "zones" })];
    const holder = Object.values(resource?.locks ?? {})[0];
    if (holder !== undefined) {
      return collabLockedError(holder);
    }

    const editing = zoneEditRefusal(state, zoneId);
    if (editing) {
      return editing;
    }

    const api = ctx.api;
    let zone: Zone;
    try {
      zone = await publishWithOwnHoldReleased(ctx, zoneId, () =>
        publishZoneRequest(api.client, zoneId),
      );
    } catch (error) {
      const own = publishRefusedByOwnLock(ctx, error);
      if (own) {
        return own;
      }

      throw error;
    }

    settleZonePublication(ctx, api.cache, zone);

    return { ok: true, summary: `Published zone ${zoneId}.` };
  },
};
