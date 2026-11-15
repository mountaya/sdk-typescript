import type { ToolFailure } from "../../bus/rules/types.js";
import { attachItineraryToCollections } from "../../collections/handlers/collectionAttach.js";
import { invalidateLanded } from "../../data/rules/cache.js";
import type { StudioToolContext, StudioToolDefinition } from "../../viewer/rules/context.js";
import { refuseUngrantedItinerary } from "../../viewer/rules/ownership.js";
import { requireWritableScope } from "../../viewer/rules/scope.js";
import { holdEditorFor, settleLanded } from "./draftCommit.js";
import { editBeginSubject, guardEditorTaken } from "./editLock.js";

/**
 * refuseReadOnlyItinerary refuses a begin on the open itinerary that the reader may not edit,
 * before anything is armed or locked, in the order the API refuses the write it would lead to.
 *
 * - A reader who holds no write grant on it answers `forbidden` ({@link refuseUngrantedItinerary}):
 *   no write role in the organization that owns it, or, for a personal itinerary, not its author.
 * - A scope that takes no itinerary write answers as {@link requireWritableScope} does. An
 *   organization whose agreement does not include Map Studio keeps its itineraries readable,
 *   deletable and unpublishable, and the editor opens on them read-only: a begin there answers
 *   `upgrade-required`.
 *
 * A begin asked over a staged draft is the draft's, whose create answers for the scope it lands
 * in, and a begin with nothing open names no scope: neither is refused here. A personal
 * itinerary is no scope refusal, since the personal space keeps itineraries.
 *
 * @param ctx - The context of the begin.
 * @returns The refusal to return, or null to continue.
 */
export const refuseReadOnlyItinerary = (ctx: StudioToolContext): ToolFailure | null => {
  const state = ctx.ui.getState();
  const { itineraryId } = editBeginSubject(state);
  if (itineraryId === null) {
    return null;
  }

  return (
    refuseUngrantedItinerary(ctx, itineraryId) ??
    requireWritableScope(ctx, "itinerary", state.activeItinerary?.organization_id)
  );
};

/**
 * createItinerary creates the itinerary shell from an activity + name, the first
 * step of authoring before any segment exists. The activity is set ONLY here and
 * is immutable afterward (every segment shares it), so no later tool changes it.
 * It sets the created itinerary active so the editor opens it without a refetch,
 * evicts every itinerary listing so the sidenav shows the new entry, and
 * returns the new id in data so the caller can route the studio URL to it
 * (?itinerary_id=). When the create-form picker chose collections, it attaches the
 * new itinerary to each best-effort AFTER the create: a failed attach never fails
 * the create, it surfaces in the result data's `failedCollectionIds`. It persists,
 * so it needs the api seam. ctx is the first positional parameter.
 *
 * The created itinerary takes the editor, which is the switch `studio.itinerary.openForEdit`
 * refuses under an armed edit: the engine would stand on an entity the editor no longer holds,
 * its soft-lock held. So an armed edit, a split pick or another create's request refuses the
 * create with `edit-in-progress` before anything is sent ({@link guardEditorTaken}). The request
 * is a round trip, and the create holds the editor for its span: a segment, waypoint or zone edit
 * begin, a split pick and every verb that would put another itinerary in the editor answer
 * `edit-in-progress: create` until it settles, so the created itinerary always takes the editor
 * as it lands. The create surface it was made from closes as it does, so the panel shows the
 * itinerary rather than the form ({@link closeCreateSurface}).
 *
 * A scope that takes no itinerary ({@link requireWritableScope}) is refused before anything is
 * written: an organization whose agreement does not include Map Studio answers
 * `upgrade-required`.
 *
 * A create the API made and could not answer again, that nothing names, is saved all the same:
 * it answers `ok` with an empty `itineraryId` and is never sent again
 * ({@link settleCreatedUnnamed}).
 */
export const createItinerary: StudioToolDefinition<"studio.itinerary.create"> = {
  handler: async (ctx, input) => {
    const { api } = ctx;
    if (!api) {
      return { code: "no-api", error: "create itinerary: no persistence seam", ok: false };
    }

    const refused = requireWritableScope(ctx, "itinerary", input.organizationId);
    if (refused) {
      return refused;
    }

    const armed = guardEditorTaken(ctx.ui.getState());
    if (armed) {
      return armed;
    }

    // The editor is held for the span of the request, so the itinerary takes it as it lands.
    const created = await holdEditorFor(ctx, () =>
      api.persistence.createItinerary({
        activity_id: input.activityId,
        is_private: input.isPrivate,
        name: input.name,
        // Omitted when the user has no writable organization, so the backend
        // defaults to the authenticated user's org; set to the chosen id when the
        // form's organization picker offered a choice.
        organization_id: input.organizationId,
      }),
    );

    if (created === null) {
      await settleCreatedUnnamed(ctx);

      return {
        data: { failedCollectionIds: [...(input.collectionIds ?? [])], itineraryId: "" },
        ok: true,
        summary: CREATED_UNNAMED,
      };
    }

    // Seed the itinerary detail cache so the activation effect that fires next
    // (the route effect mirrors the new id into ?itinerary_id=, and StudioProvider
    // dispatches studio.itinerary.activate as the query resolves) reads the same
    // value the store already holds. Without the seed, getQueryData returns
    // undefined on the first dispatch and activate would clobber the freshly-set
    // active itinerary until the fetch settled. The create has landed, so a cache that fails
    // the seed fails nothing (see settleLanded).
    settleLanded(() => api.cache.set({ id: created.id, kind: "itinerary" }, created));

    // Open the new itinerary in the editor without a refetch; the route effect mirrors its id
    // into ?itinerary_id= so a reload reopens it. The editor was held for the request, so nothing
    // was armed under it.
    ctx.ui.getState().setActiveItinerary(created);
    ctx.ui.getState().select(null);

    // The itinerary holds the editor now, so the create surface it was made from closes and the
    // panel shows it. Left open, the panel would keep the form over it, its Create still spinning
    // for a create that has landed. One the reader left while the request was out keeps what
    // they opened.
    closeCreateSurface(ctx);

    // The create has landed. A cache that fails to evict says nothing about it, and reported as
    // the create's failure it would leave the form open on an itinerary that exists.
    await invalidateLanded(api.cache, { kind: "itineraries" });

    // Attach the chosen collections best-effort AFTER the create succeeds: the
    // itinerary already exists and is open, so a failed attach must not fail or
    // roll back the create. It returns the failed ids, which ride in the result
    // data as a non-fatal signal while the result stays ok:true.
    const failedCollectionIds = await attachItineraryToCollections(
      ctx,
      created.id,
      input.collectionIds ?? [],
    );

    return {
      data: { failedCollectionIds, itineraryId: created.id },
      ok: true,
      summary: `Created itinerary “${created.name}”.`,
    };
  },
};

/**
 * closeCreateSurface closes the create surface where it still shows, once a create has landed:
 * the slot is freed and the url's `creating` key goes with it. The detail key is not written here:
 * a create that names its itinerary is opened by its caller, and one that names none opens
 * nothing. A surface the reader opened while the request was out is theirs and stays.
 *
 * What the form held is saved now, so it stops counting as unsaved work before anything moves the
 * url. The form reports a change from what it opened with (another activity, a name typed, another
 * organization) for as long as it is mounted, and it is still mounted when the create lands: left
 * standing, that report holds this url write, and the caller's route to the new itinerary after
 * it, behind the "Unsaved changes" prompt, so every create the reader changed anything in asked
 * whether to discard what it had just saved.
 */
const closeCreateSurface = (ctx: StudioToolContext): void => {
  if (ctx.ui.getState().openContent !== "create") {
    return;
  }

  ctx.ui.getState().setFormUnsaved("itinerary", false);
  ctx.ui.getState().setOpenContent(null);
  settleLanded(() => ctx.url?.write({ creating: undefined }));
};

/**
 * CREATED_UNNAMED is the summary of a create the API made and could not answer again, whose
 * itinerary nothing names ({@link settleCreatedUnnamed}).
 */
const CREATED_UNNAMED =
  "Saved the itinerary. Its answer could not be given again, so the itinerary listings are read again and it shows once they answer. It is not opened, and it was added to no collection.";

/**
 * settleCreatedUnnamed reconciles a create the API made and could not answer again, whose
 * itinerary nothing names: the write's first answer carried no `Location`, or the itinerary it
 * named could not be read.
 *
 * The itinerary is saved, so the verb answers `ok` and the create is never sent again. The create
 * surface closes where it still shows, so its Create cannot make the itinerary a second time; one
 * the reader left keeps what they opened. The itinerary tiles are asked for again and every
 * itinerary listing is marked stale, so it shows as soon as those answer. With no id, nothing
 * takes the editor and the url names nothing.
 */
const settleCreatedUnnamed = async (ctx: StudioToolContext): Promise<void> => {
  closeCreateSurface(ctx);

  settleLanded(() => ctx.map?.refreshItineraryTiles());

  if (ctx.api) {
    await invalidateLanded(ctx.api.cache, { kind: "itineraries" });
  }
};
