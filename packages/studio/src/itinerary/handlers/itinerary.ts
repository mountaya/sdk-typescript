import type { ItineraryWithDetails } from "@mountaya/client";

import type { StudioToolOutputs } from "../../bus/contracts/studioTools.js";
import type { ToolFailure, ToolResult } from "../../bus/rules/types.js";
import { resolveMutationSink } from "../../data/handlers/mutationSink.js";
import { evictResources, invalidateLanded } from "../../data/rules/cache.js";
import { settleLanded } from "../../edit/handlers/draftCommit.js";
import {
  guardEditorTaken,
  leaveDeletedItinerary,
  teardownActiveEditSession,
} from "../../edit/handlers/editLock.js";
import type { StudioToolContext, StudioToolDefinition } from "../../viewer/rules/context.js";
import { withItineraryAnalysis } from "../rules/analysis.js";
import { showingDraft } from "../rules/draftSurface.js";
import { editorHolds } from "./itinerarySelection.js";
import { leaveForSurface, openItinerarySurface } from "./surfaceOpen.js";

/**
 * deletedItineraries names, per UI store, the itineraries `studio.itinerary.delete` removed and
 * the ones a collaborator deleted.
 *
 * The cache seam drops an entry by marking it stale, and a cache that does so goes on answering
 * the deleted record until a read replaces it. An activation that read it back would mirror an
 * itinerary the server has deleted into the editor. So the delete writes the id here once the
 * server has confirmed it, and the activation reads it before it reads the cache. An open reads
 * it too, once its record has loaded: a read the server answered before the delete may arrive
 * after it. Keyed weakly by the store, so a studio that is gone keeps nothing alive.
 */
const deletedItineraries = new WeakMap<object, Set<string>>();

/**
 * recordItineraryDeleted writes an itinerary the server has deleted into the record an
 * activation reads, so the id resolves to nothing whatever the cache still answers for it.
 *
 * `studio.itinerary.delete` calls it once its own request is confirmed, and the collaboration
 * handler calls it for a delete a collaborator made.
 */
export const recordItineraryDeleted = (
  ctx: Pick<StudioToolContext, "ui">,
  itineraryId: string,
): void => {
  const deleted = deletedItineraries.get(ctx.ui) ?? new Set<string>();
  deleted.add(itineraryId);
  deletedItineraries.set(ctx.ui, deleted);
};

/**
 * activateItinerary is the activation itself: what `studio.itinerary.activate` runs, and what
 * `studio.itinerary.openForEdit` runs once its itinerary has loaded.
 *
 * One function, so the two cannot differ on which session a switch ends or which selection it
 * keeps. It is called, never dispatched, by the open: the activation is part of that verb, and
 * a context granted the open is not asked for the display capability that gates the bare
 * activation.
 *
 * `loaded` is the record a caller already holds for `itineraryId`, and it stands in for the
 * cache read. The open passes what it fetched: the cache seam promises no read of a write in
 * the same turn, so an activation that read back what the open had just seeded would clear the
 * slot over a host's cache that applies its writes later.
 */
const activateItinerary = (
  ctx: StudioToolContext,
  itineraryId: string | null,
  loaded?: ItineraryWithDetails,
): ToolResult<StudioToolOutputs["studio.itinerary.activate"]> => {
  // An itinerary this studio deleted is not loaded, whatever the cache still answers for it and
  // whatever record the caller holds: it resolves to nothing, as any id the cache does not hold,
  // and the sentence says why.
  const deletedId =
    itineraryId !== null && deletedItineraries.get(ctx.ui)?.has(itineraryId) ? itineraryId : null;

  // A document loads exactly ONE surface of a given itinerary: the studio loads the
  // draft, the embed preview loads the publication. Read the draft first (where both
  // entries exist, as in the studio, whose video wizard also holds a publication, the
  // editor's own version is the one to activate), then the publication, which is the
  // only entry an embed preview ever populates. Neither read invents anything: at
  // most one is filled for the surface asking, so this resolves "the itinerary this
  // document loaded" rather than choosing between two live candidates.
  //
  // Normalized on the way OUT of the cache rather than trusted, because the cache holds
  // whatever the writer put there: a surface's own read caches the WIRE record, where a
  // segment's analysis arrays are null for both "not computed" and "not entitled", while a
  // tool's write-through caches the normalized one. Two shapes for one resource is not
  // something a reader of `activeItinerary` should have to know about, and the normalizer is
  // idempotent, so applying it here makes the store's shape the same whoever filled the entry.
  const cached =
    itineraryId && deletedId === null
      ? (loaded ??
        ctx.api?.cache.get({ id: itineraryId, kind: "itinerary" }) ??
        ctx.api?.cache.get({
          id: itineraryId,
          kind: "itinerary",
          surface: "published",
        }) ??
        null)
      : null;
  const itinerary = cached === null ? null : withItineraryAnalysis(cached);

  // Tear down any in-flight authoring slot when the active itinerary is
  // about to change (a switch to a different id, or a clear). Each slot is
  // itinerary-scoped, so a leave or a switch ends it the same way Escape
  // does, through the shared `teardownActiveEditSession`, the one
  // navigate-away teardown both families route through: the segment edit's
  // map engine is disposed and the base-map lock released, and the waypoint
  // session's enrichment snapshot is restored (so a `poi-pick` that
  // auto-enabled the POIs overlay turns it back off) before its map seam is
  // released and the store slot cleared. A re-activate of the SAME id (the
  // cache resolution fires the effect a second time after a hit) skips the
  // teardown so an in-flight authoring action survives. An activate with no
  // authoring in flight tears nothing down.
  const state = ctx.ui.getState();
  const currentId = state.activeItinerary?.id ?? null;
  const resolvedId = itinerary?.id ?? null;
  if (currentId !== resolvedId) {
    teardownActiveEditSession(ctx);
  }

  // Keep a selection that still resolves against the itinerary being activated; drop
  // it otherwise. Clearing unconditionally would wipe a selection the user just made:
  // the effect that dispatches activate re-fires whenever the itinerary query hands
  // back a fresh object (a refetch, the cache resolving on a second pass), so a picked
  // segment would snap back to "all segments" a few frames after the pick. Switching to
  // a different itinerary still clears it, and so does a selection whose entity is gone
  // (its segment was deleted out from under it), which would otherwise dangle.
  //
  // A selection in a staged draft that shows resolves against the draft, whichever itinerary
  // stands behind its surface and whether one does: the draft is what the reader works on, and
  // an activation behind it leaves the draft where it is.
  const selection = state.selection;
  const selectionSurvives =
    selection !== null &&
    editorHolds(showingDraft(state), itinerary, selection.kind, selection.id) === true;

  ctx.ui.getState().setActiveItinerary(itinerary);
  if (!selectionSurvives) {
    ctx.ui.getState().select(null);
  }

  // The answer follows what was found, never what was asked: an id the cache does not hold
  // clears the slot, and a run told the itinerary was activated would go on as if it were open.
  // `activated` is the member a caller reads, and the sentence says why for a reader.
  if (itinerary !== null) {
    return {
      data: { activated: true },
      ok: true,
      summary: `Activated itinerary ${itinerary.id}.`,
    };
  }

  if (deletedId !== null) {
    return {
      data: { activated: false },
      ok: true,
      summary: `Cleared the active itinerary: itinerary ${deletedId} was deleted.`,
    };
  }

  return {
    data: { activated: false },
    ok: true,
    summary: itineraryId
      ? `Cleared the active itinerary: itinerary ${itineraryId} is not loaded.`
      : "Cleared the active itinerary.",
  };
};

/**
 * LatestOpen is what was asked last of one editor: the itinerary, the mark that tells this
 * asking from every other, and whether it was an activation that overtook an open.
 */
interface LatestOpen {
  byActivation: boolean;
  itineraryId: string;
  mark: symbol;
}

/**
 * latestOpens names, per UI store, what was asked last: a `studio.itinerary.openForEdit`, or a
 * `studio.itinerary.activate` of another itinerary that overtook one.
 *
 * An open is a fetch, and two can be out at once. The mark is what lets the one that answers
 * late see that another was asked after it, or that the reader activated another itinerary
 * while it loaded. Keyed weakly by the store, so a studio that is gone keeps nothing alive.
 */
const latestOpens = new WeakMap<object, LatestOpen>();

/**
 * activate is the editor's activation seam, the one place that mirrors the server-state itinerary
 * into the UI store's active slot.
 *
 * It keeps a segment or waypoint selection that still names an entity of the activated itinerary
 * or of a staged draft, and clears any other. An id the cache does not hold clears the slot: the
 * answer's `activated` is false, and the summary says the itinerary is not loaded. The URL-driven
 * mount path dispatches it as the itinerary query resolves, and openForEdit runs the same
 * activation ({@link activateItinerary}) after fetching, so a search-result click and a route
 * load follow one seam, and even the lifecycle mirror routes through the bus rather than through
 * a direct getState write.
 *
 * The handler reads the loaded value through the cache seam (`ctx.api.cache`), so the input
 * stays a small primitive and the host's cache is the single source of truth for the itinerary's
 * shape. The lookup therefore has to know which SURFACE the calling document loaded (an embed
 * preview holds the publication where the editor holds the draft), which
 * {@link activateItinerary} spells out.
 */
export const activate: StudioToolDefinition<"studio.itinerary.activate"> = {
  handler: (ctx, input) => {
    const pending = latestOpens.get(ctx.ui);
    const activeBefore = ctx.ui.getState().activeItinerary?.id ?? null;
    const result = activateItinerary(ctx, input.itineraryId);

    // The reader going to another itinerary overtakes an open that is still loading, as a newer
    // open does. An activation of the itinerary that is open (a refetch fires the route's
    // effect again) or of the one being opened (a url that moved before the open answered) is
    // no such departure. Neither is one that put no itinerary in the editor, an id the cache
    // does not hold or one this studio deleted: it cleared the slot, and a clear is a leave,
    // which the open's own gates read. So the mark is written once the slot holds the itinerary.
    if (
      pending !== undefined &&
      input.itineraryId !== null &&
      input.itineraryId !== activeBefore &&
      input.itineraryId !== pending.itineraryId &&
      ctx.ui.getState().activeItinerary?.id === input.itineraryId
    ) {
      latestOpens.set(ctx.ui, {
        byActivation: true,
        itineraryId: input.itineraryId,
        mark: Symbol("activation"),
      });
    }

    return result;
  },
};

/**
 * openForEdit loads an itinerary by id, then runs the activation studio.itinerary.activate runs
 * to mirror it into the UI store, and frames it on the map. It is the activation path the
 * search-result tab dispatches when a user picks an itinerary row, so the same path serves a
 * human click and an agent-issued open. It needs the api seam to fetch the full itinerary, and
 * the bus seam to chain into studio.map.fitBoundsToSegment; absent either, it returns a
 * structured failure. It is view-level: the editing itself is gated elsewhere.
 *
 * Only the open asked last lands. An open that another was asked after writes nothing and
 * frames nothing, whichever fetch answers first, and says so: it answers `ok` with
 * `data.opened` false, since nothing failed. So does an open the reader overtook by activating
 * another itinerary through `studio.itinerary.activate` while it loaded: the editor stays on
 * that itinerary, and an activation that put no itinerary in the editor overtakes nothing. A
 * reader who went to another itinerary and came back to the one being opened overtook nothing
 * either: the open lands and answers `data.opened` true. An open of an itinerary
 * `studio.itinerary.delete` removed in this studio, whose record a read the server answered
 * before the delete may still carry, writes nothing and answers `data.opened` false too, and
 * the summary says it was deleted.
 *
 * Any other itinerary than the one open is refused with `edit-in-progress` while the editor is
 * taken ({@link guardEditorTaken}): an armed edit of a segment, a waypoint or a zone, a split
 * pick, or a create whose request is out, whether an itinerary is open or not. The gate is asked
 * again once the itinerary has loaded, so an edit armed while it was loading is not torn down by
 * it.
 */
export const openForEdit: StudioToolDefinition<"studio.itinerary.openForEdit"> = {
  handler: async (ctx, input) => {
    if (!ctx.api) {
      return { code: "no-api", error: "open itinerary: no persistence seam", ok: false };
    }

    if (!ctx.bus) {
      return { code: "internal", error: "open itinerary: no tool bus available", ok: false };
    }

    // One edit at a time: the activation below tears down whatever is armed whenever the id
    // changes, with no itinerary open before it as well (a zone created from the list, an edit
    // of an import draft with nothing behind it). So any other itinerary is refused with the
    // shared failure while the editor is taken, and the human map-click path surfaces the same
    // banner the begin and select gates do. Opening the itinerary that is open again is allowed:
    // its activation keeps the open session.
    const refusedByEdit = (): ToolFailure | null =>
      ctx.ui.getState().activeItinerary?.id === input.itineraryId
        ? null
        : guardEditorTaken(ctx.ui.getState());

    const refused = refusedByEdit();
    if (refused) {
      return refused;
    }

    const open = Symbol("open");
    latestOpens.set(ctx.ui, { byActivation: false, itineraryId: input.itineraryId, mark: open });

    const full = await ctx.api.persistence.fetchItineraryRecord(input.itineraryId);

    // Another open was asked while this one loaded, or the reader activated another itinerary.
    // They are on their way to that itinerary, so this one writes nothing: not the cache's
    // active entry, not the slot, not the camera. An activation of the itinerary this open
    // loads is the reader coming back to it after they went elsewhere: nothing overtook the
    // open then, and it lands.
    const latest = latestOpens.get(ctx.ui);
    const cameBack = latest?.byActivation === true && latest.itineraryId === input.itineraryId;
    if (latest?.mark !== open && !cameBack) {
      return {
        data: { opened: false },
        ok: true,
        summary: latest?.byActivation
          ? `Left the editor on the itinerary activated since: itinerary ${input.itineraryId} was not opened.`
          : `Left the editor to a newer open: itinerary ${input.itineraryId} was not opened.`,
      };
    }

    // The itinerary was deleted by this studio, before the open or while its record loaded, and
    // the read answers what the server held before the delete. There is nothing to open, so
    // this one writes nothing either: the entry the delete dropped stays dropped.
    if (deletedItineraries.get(ctx.ui)?.has(input.itineraryId)) {
      return {
        data: { opened: false },
        ok: true,
        summary: `Left the editor as it is: itinerary ${input.itineraryId} was deleted and was not opened.`,
      };
    }

    // Asked again, now that the load is done: an edit armed on the open itinerary while this
    // one loaded would be torn down by the activation below.
    const refusedSince = refusedByEdit();
    if (refusedSince) {
      return refusedSince;
    }

    // Seed the itinerary detail cache so the activation the route effect dispatches after
    // navigation reads the loaded value through the cache the activate handler reads, instead
    // of racing the fetching query and clobbering the active slot until the cache resolves.
    ctx.api.cache.set({ id: input.itineraryId, kind: "itinerary" }, full);

    // The activation `studio.itinerary.activate` runs, the one seam that mirrors an itinerary
    // into the store: it ends a session armed on the itinerary being left and clears a
    // selection that names nothing in the one being opened, which a bare write of the slot
    // would skip. It is handed the record in hand, so it does not depend on the seed above
    // being readable yet.
    activateItinerary(ctx, input.itineraryId, full);

    await ctx.bus.dispatch(ctx, "studio.map.fitBoundsToSegment", { segmentId: null });

    return {
      data: { opened: true },
      ok: true,
      summary: `Opened itinerary ${input.itineraryId} for edit.`,
    };
  },
};

/**
 * setEmphasis dims the itinerary geometries on the map to focus one (or none). `dimAll` dims
 * every itinerary (the cursor is over the list but no row); `itinerary`/`segment` keep the
 * matching id at full opacity and dim the rest; `segments` does the same for a whole set of
 * segment ids at once, which is how a row standing for several chain entries (a collapsed group)
 * focuses all of them; `none` restores full opacity.
 *
 * It is imperative on the map client, since a hover is transient, high-frequency state and not
 * store state, and a no-op when no map is mounted (the agent still receives a structured
 * outcome). View-level. ctx is the first positional parameter.
 */
export const setEmphasis: StudioToolDefinition<"studio.itinerary.emphasis.set"> = {
  handler: (ctx, input) => {
    ctx.map?.setItineraryEmphasis(input);

    return { ok: true, summary: `Set itinerary emphasis to ${input.mode}.` };
  },
};

/**
 * setExclusions suppresses the listed segments and waypoints from the itinerary tile render, so
 * a feature drawn as an editable element elsewhere is not also painted by the tiles. Empty lists
 * draw the full itinerary. The parsed input IS the map's ItineraryExclusions shape, so the
 * handler forwards it unchanged.
 *
 * It is imperative on the map client (render state, not store state) and a no-op when no map is
 * mounted (the agent still receives a structured outcome). ctx is the first positional
 * parameter.
 */
export const setExclusions: StudioToolDefinition<"studio.itinerary.exclusions.set"> = {
  handler: (ctx, input) => {
    ctx.map?.setItineraryExclusions(input);

    return { ok: true, summary: "Set itinerary tile exclusions." };
  },
};

/**
 * renameItinerary persists a new display name for one itinerary, then evicts every itinerary
 * listing so the sidenav reads the renamed entry again. When the renamed itinerary is the one open
 * in the editor it also patches the active slot's name in the store, so the open editor updates
 * at once without waiting for the refetch. It persists, so it needs the api seam: absent (a
 * render-free context), it returns a failure rather than silently dropping the write.
 */
export const renameItinerary: StudioToolDefinition<"studio.itinerary.rename"> = {
  handler: (ctx, input) =>
    resolveMutationSink(ctx).renameItinerary(ctx, {
      itineraryId: input.itineraryId,
      name: input.name,
    }),
};

/**
 * updateItinerary persists a privacy change for one itinerary. The update is a patch, where
 * an omitted field keeps its value, so the request carries `is_private` alone: the itinerary
 * need not be loaded, and the name another writer gave it since this session read it is left
 * as it is.
 *
 * On success it writes the refreshed itinerary the server returns into the active slot (when it
 * is the open one) and the detail cache, then evicts every itinerary listing so the sidenav
 * reads the entry again. It mirrors the rename's write-back, but writes the WHOLE refreshed
 * itinerary (not just the name) so the privacy flag the panel reflects updates in place. It
 * persists, so it needs the api seam.
 */
export const updateItinerary: StudioToolDefinition<"studio.itinerary.update"> = {
  handler: async (ctx, input) => {
    if (!ctx.api) {
      return { code: "no-api", error: "update itinerary: no persistence seam", ok: false };
    }

    const updated = await ctx.api.persistence.updateItinerary(input.itineraryId, {
      is_private: input.isPrivate,
    });

    // Write the refreshed itinerary the server returned into the open editor (when it is this
    // itinerary) and the detail cache, so the privacy flag the panel reads updates in place
    // without waiting for a refetch.
    if (ctx.ui.getState().activeItinerary?.id === input.itineraryId) {
      ctx.ui.getState().setActiveItinerary(updated);
    }

    // The update has landed: a cache that fails here fails nothing of it.
    const api = ctx.api;
    settleLanded(() => api.cache.set({ id: input.itineraryId, kind: "itinerary" }, updated));

    await invalidateLanded(ctx.api.cache, { kind: "itineraries" });

    return {
      ok: true,
      summary: `Set itinerary ${input.itineraryId} to ${input.isPrivate ? "private" : "public"}.`,
    };
  },
};

/**
 * deleteWithoutApi is the refusal `studio.itinerary.delete` answers a context with no persistence
 * seam, ahead of its confirmation and in its handler.
 */
const deleteWithoutApi: ToolFailure = {
  code: "no-api",
  error: "delete itinerary: no persistence seam",
  ok: false,
};

/**
 * deleteItinerary removes one itinerary for good. It is destructive, so it sets
 * requiresConfirmation and attaches an acknowledge prompt: the confirm surface demands the user
 * tick "I understand…" before enabling Confirm, which raises the bar above the plain
 * segment/waypoint removals. After the delete it evicts every itinerary listing so the sidenav
 * drops the entry, and busts the itinerary tile source so the map drops the deleted route at
 * once. It persists, so it needs the api seam: absent, it refuses with `no-api` before the
 * confirmation.
 *
 * When the deleted itinerary is the one open, the handler closes what the studio holds of it
 * before it sends the request, never after it: its slot, the URL key of its detail, and an edit
 * or a selection on one of its segments or waypoints. A surface the reader opened over it, a
 * zone with its reshape or a create, an import or a suggestion with its draft, is theirs and
 * stays, and lands on the list when it closes. The request and the eviction are round trips,
 * and whatever the reader opens during them is theirs: a leave that waited would close that
 * instead. A refused delete therefore answers its failure with the itinerary closed and still
 * in the list.
 *
 * Once the server has confirmed the delete, the itinerary is gone for this studio: its detail
 * entries are removed from a cache that evicts and marked stale in one that does not, with the
 * listing; `studio.itinerary.activate` of its id clears the slot and says it was deleted; and an
 * editor the reader opened on it again while the request was out is closed the same way.
 */
export const deleteItinerary: StudioToolDefinition<"studio.itinerary.delete"> = {
  confirmation: {
    acknowledgeLabel: "confirm.deleteItineraryAcknowledge",
    confirmLabel: "confirm.delete",
    descriptionLabel: "confirm.deleteItinerary.body",
    titleLabel: "confirm.deleteItinerary.title",
  },
  handler: async (ctx, input) => {
    if (!ctx.api) {
      return deleteWithoutApi;
    }

    // Deleting the open itinerary closes its detail, which has nothing left to show, and
    // deleting another one leaves the current view as it is. A surface opened over the
    // itinerary is not asked about here, so it is not closed here either.
    // Read and acted on here, before the first await: nothing is read now and acted on later,
    // so nothing the reader opens while the request is out is closed by it.
    if (ctx.ui.getState().activeItinerary?.id === input.itineraryId) {
      leaveDeletedItinerary(ctx, input.itineraryId);
    }

    await ctx.api.persistence.deleteItinerary(input.itineraryId);

    // The server has confirmed the delete: from here an activation of this id finds nothing,
    // whatever the cache still answers for it.
    recordItineraryDeleted(ctx, input.itineraryId);

    // The reader opened it again while the request was out, when it still existed. Asked here,
    // of this id alone: another itinerary opened meanwhile is theirs and stays. The leave reaches
    // the host's url seam, and the delete has landed, so a seam that fails here fails nothing.
    if (ctx.ui.getState().activeItinerary?.id === input.itineraryId) {
      settleLanded(() => leaveDeletedItinerary(ctx, input.itineraryId));
    }

    // Bust the combined itinerary tile source so the deleted route disappears at the current
    // camera without a pan or a zoom: the row is gone server-side, so the refetched tiles no
    // longer carry it. The delete has landed, so a map that fails here fails nothing, and the
    // evictions below still run.
    settleLanded(() => ctx.map?.refreshItineraryTiles());

    // The itinerary's own entries are removed where the cache evicts, so no later read answers
    // a record the server has deleted. A cache that states no `evict` keeps them marked stale
    // below, and the record of deleted ids above answers for it.
    evictResources(
      ctx.api.cache,
      { id: input.itineraryId, kind: "itinerary" },
      { id: input.itineraryId, kind: "itinerary", surface: "published" },
    );

    // Every itinerary listing, every collection listing and every collection's contents, since
    // the collections that held it count one fewer, and with them both detail entries of the
    // itinerary, the draft's and the publication's: neither names anything the server still
    // holds. The delete has landed, so a cache that fails here fails nothing.
    await invalidateLanded(
      ctx.api.cache,
      { kind: "itineraries" },
      { kind: "collections" },
      { kind: "collectionItineraries" },
      { id: input.itineraryId, kind: "itinerary" },
      { id: input.itineraryId, kind: "itinerary", surface: "published" },
    );

    return { ok: true, summary: `Deleted itinerary ${input.itineraryId}.` };
  },
  // A context with no persistence seam has nowhere to send the delete, which is known before the
  // reader is asked to confirm it.
  precondition: (ctx) => (ctx.api ? null : deleteWithoutApi),
  requiresConfirmation: true,
};

/**
 * createOpen opens the studio's create-itinerary sidenav surface, the entry point
 * for authoring a new itinerary from scratch. It sets the openContent slot to
 * `"create"` (the setter clears any other content) and mirrors the surface into
 * the URL seam's `creating` key so a reload reopens it; with no URL seam the store
 * flag alone drives the layout.
 *
 * The open itinerary's slot and its `itinerary_id` stand behind the surface, as the import and
 * suggest opens leave them. What the slot was showing is left through {@link leaveForSurface}:
 * an import or a suggestion that shows ends with its session, and a staged draft or an armed edit
 * (a zone's create or reshape, or an edit of the itinerary behind) is asked about first. A
 * decline answers `confirmation-denied` and opens nothing, and a draft whose commit is out
 * answers `conflict`.
 */
export const createOpen: StudioToolDefinition<"studio.itinerary.createOpen"> = {
  handler: async (ctx, input) => {
    const kept = await leaveForSurface(ctx, "studio.itinerary.createOpen", "create", input);
    if (kept) {
      return kept;
    }

    openItinerarySurface(ctx, "create");
    ctx.url?.write({ creating: true });

    return { ok: true, summary: "Opened the create-itinerary surface." };
  },
};
