import type { z } from "zod";

import { MountayaElementsError } from "@mountaya/elements/errors";

import { attachItineraryToCollections } from "../../collections/handlers/collectionAttach.js";
import { invalidateLanded } from "../../data/rules/cache.js";
import { confirmItineraryImport } from "../../itinerary/handlers/restItineraryImport.js";
import type { DraftSurface } from "../../itinerary/rules/draftSurface.js";
import { draftToConfirmParams, type ItineraryDraft } from "../../itinerary/rules/import.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import type { createdItineraryOutputSchema } from "../contracts/itinerary.js";
import type { EditorReservation } from "../stores/editorReservation.js";
import { teardownActiveEditSession } from "./editLock.js";

/**
 * PersistDraftParams is the commit-time bag persistItineraryDraft folds into a
 * draft to turn it into a real itinerary: the editable `draft` itself, the
 * user-typed `name` (already validated against {@link displayNameSchema} by the caller), the
 * resolved `activityId`, the owning `organizationId` (null = the backend's default org),
 * the `isPrivate` visibility, and the `collectionIds` the new itinerary is
 * attached to best-effort. The caller validates each before calling, so the helper
 * trusts them and only does the persist + activation + teardown.
 */
interface PersistDraftParams {
  activityId: string;
  collectionIds: string[];
  draft: ItineraryDraft;
  isPrivate: boolean;
  name: string;
  organizationId: string | null;
  /** The session `draft` was read from, which the commit holds while it posts and then closes. */
  session: DraftSurface;
}

/**
 * PersistDraftResult is what persistItineraryDraft returns to the caller: the
 * created itinerary's id and the ids of any collections whose best-effort attach
 * failed (empty when all attached or none were chosen). Both ride back so the
 * caller surfaces them in its ToolResult data, which is why the type is read off the output the
 * committing verbs state.
 */
type PersistDraftResult = z.infer<typeof createdItineraryOutputSchema>;

/**
 * settleLanded runs one step that settles the studio around a write that has landed, in the
 * turn it is called, and holds whatever the step throws or rejects with.
 *
 * A step reaches a seam a host wrote: the cache's `set`, the map's preview and tile refresh, the
 * url's `write`. One that fails says nothing about the write, which is saved. Thrown on, it
 * would be answered as the write's failure: a create's draft would stay open, and a retry would
 * create the itinerary a second time. So the failure ends here, as it does for a step of a
 * write-through, and the steps after it still run. The seam that failed has its own way to say
 * so to its host.
 *
 * It awaits nothing: the commit decides and writes in one turn. A step that answers a promise
 * has its rejection held and is not waited for.
 */
export const settleLanded = (step: () => void): void => {
  try {
    void Promise.resolve(step()).then(undefined, () => {
      // The write has landed. Settling the view is the part that did not happen.
    });
  } catch {
    // The write has landed. Settling the view is the part that did not happen.
  }
};

/**
 * holdEditorFor runs a create's request while the editor is held for it, and answers what the
 * request answers.
 *
 * The itinerary a create makes takes the editor as it lands. The request is a round trip, and
 * while it is out a segment, waypoint or zone edit begin, a split pick and every verb that would
 * put another itinerary in the editor answer `edit-in-progress: create`
 * (`selectEditorTakenBy` of the edit rules), so no edit is armed under the itinerary that
 * arrives. The hold ends as the request settles, whether it resolves or throws, and a hold
 * another create wrote since is left as it stands.
 *
 * A create that commits a staged draft names its `session`, which the hold keeps for the same
 * span: a back, a discard, an open of another surface over it, a verb that stages another draft in
 * it, a setter of the session and a write to its draft answer `conflict` (`holdDuringDraftCommit`
 * of the itinerary rules).
 *
 * @param session - The surface whose staged draft the create commits, or undefined for a create
 *   of an itinerary shell.
 */
export const holdEditorFor = async <Created>(
  ctx: StudioToolContext,
  request: () => Promise<Created>,
  session?: DraftSurface | undefined,
): Promise<Created> => {
  // The mark is this request's own object, so the release clears no other create's hold.
  const reservation: EditorReservation =
    session === undefined ? { kind: "create" } : { kind: "create", session };
  ctx.ui.getState().reserveEditor(reservation);
  try {
    return await request();
  } finally {
    ctx.ui.getState().releaseEditor(reservation);
  }
};

/**
 * settleSavedUnnamed closes a committed session whose itinerary was saved and that nothing names:
 * the API made the POST and could not answer it again, with no `Location` to read the itinerary
 * at, or the itinerary it named could not be read.
 *
 * The itinerary exists, so the session closes as on any commit and is never committed again,
 * which would import it a second time: the preview is dropped, the itinerary tiles are asked for
 * again and every itinerary listing is marked stale, so it shows as soon as those answer. With no
 * id, nothing takes the editor and the url names nothing, the answer's `itineraryId` is the empty
 * string, and every collection chosen for it is named as not attached.
 */
const settleSavedUnnamed = async (
  ctx: StudioToolContext,
  params: PersistDraftParams,
  showed: boolean,
): Promise<PersistDraftResult> => {
  if (params.session === "import") {
    ctx.ui.getState().closeImport();
  } else {
    ctx.ui.getState().closeSuggest();
  }

  if (showed) {
    ctx.ui.getState().setOpenContent(null);
  }

  settleLanded(() => ctx.map?.setItineraryPreview(null));
  settleLanded(() => ctx.map?.refreshItineraryTiles());
  settleLanded(() => ctx.url?.write({ creating: undefined }));

  if (ctx.api) {
    await invalidateLanded(ctx.api.cache, { kind: "itineraries" });
  }

  return { failedCollectionIds: [...params.collectionIds], itineraryId: "" };
};

/**
 * persistItineraryDraft is the shared commit the import and suggest flows both run: it posts the
 * draft (projected to the wire confirm params through draftToConfirmParams) and settles the
 * studio around the itinerary the POST created.
 *
 * The POST is a round trip. The editor and the committed session are held for its span
 * ({@link holdEditorFor}): no edit is armed under the itinerary that arrives, and the session is
 * neither closed, left nor given another draft meanwhile. So everything the commit does to the
 * store, the map and the url is decided and written in the turn the POST lands:
 *
 * - An edit armed on the draft ends with it: left armed, its engine would stand on a segment of a
 *   draft that is closed.
 * - The created itinerary takes the editor: it becomes the active itinerary, the selection is
 *   cleared, the session closes, the body slot is freed where it shows the committed surface, and
 *   the url names the itinerary.
 * - The map's preview is dropped, and the combined itinerary tile source is busted so the created
 *   route paints.
 *
 * The itinerary's detail entry is seeded (before the url is written, so the activation the
 * navigation fires reads the value the store already holds), every itinerary listing is evicted so
 * the sidenav shows it, and the chosen collections are attached. An attach that fails never fails
 * the commit: it rides back in `failedCollectionIds`.
 *
 * The POST is not caught here: the caller wraps the call so its own session records the error,
 * and refuses the commit while another create is out (`guardDraftCommit` of the edit lock). Once
 * the POST has landed the listing's eviction is settled here whatever it does
 * ({@link invalidateLanded}): a cache that fails to evict says nothing about the create, and
 * reported as its failure it would send a retry that creates the itinerary a second time. Every
 * host seam the commit reaches after the POST is held the same way ({@link settleLanded}): the
 * cache's `set`, the map's preview and tile refresh, and the url's `write`.
 *
 * Call it in the turn that read `params.draft` from the session, with no await between the two.
 *
 * A POST the API made and could not answer again is a commit that landed: the itinerary its first
 * answer names is read again and the commit settles around it, or, where nothing names it, the
 * session closes with nothing opened ({@link settleSavedUnnamed}). It is never sent again.
 *
 * @throws MountayaElementsError when `ctx.api` is absent, and whatever the POST throws.
 */
export const persistItineraryDraft = async (
  ctx: StudioToolContext,
  params: PersistDraftParams,
): Promise<PersistDraftResult> => {
  const { api } = ctx;
  if (!api) {
    throw new MountayaElementsError("persist draft: no persistence seam");
  }

  const created = await holdEditorFor(
    ctx,
    () =>
      confirmItineraryImport(
        api.client,
        draftToConfirmParams(params.draft, {
          activityId: params.activityId,
          isPrivate: params.isPrivate,
          name: params.name,
          // Null is omitted by draftToConfirmParams so the backend defaults to the auth org.
          organizationId: params.organizationId,
        }),
      ),
    params.session,
  );

  // One turn from here to the url: nothing is awaited between a reading and the write it decides.
  const showed = ctx.ui.getState().openContent === params.session;

  // The draft's own edit ends with the draft, before the editor's slot changes under it.
  if (showed) {
    teardownActiveEditSession(ctx);
  }

  if (created === null) {
    return settleSavedUnnamed(ctx, params, showed);
  }

  // Seeded before the url is written, so the activation effect the navigation fires reads the
  // value the store already holds.
  settleLanded(() => api.cache.set({ id: created.id, kind: "itinerary" }, created));

  const ui = ctx.ui.getState();
  ui.setActiveItinerary(created);
  ui.select(null);

  if (params.session === "import") {
    ctx.ui.getState().closeImport();
  } else {
    ctx.ui.getState().closeSuggest();
  }

  // The slot is this commit's to free while it shows the committed session's surface. The
  // co-pilot's suggest session takes none, and then the slot shows what the reader opened.
  if (showed) {
    ctx.ui.getState().setOpenContent(null);
  }

  settleLanded(() => ctx.map?.setItineraryPreview(null));

  // Bust the combined itinerary tile source so the new route paints at the current
  // camera without a pan/zoom.
  settleLanded(() => ctx.map?.refreshItineraryTiles());

  settleLanded(() => ctx.url?.write({ creating: undefined, itinerary_id: created.id }));

  // The itinerary is created, whatever the cache makes of the eviction.
  await invalidateLanded(api.cache, { kind: "itineraries" });

  // Attach the chosen collections best-effort now that the itinerary exists, with the semantics
  // of the create flow: a failed attach never fails or rolls back the commit, it only surfaces
  // in the result. An empty set is a no-op.
  const failedCollectionIds = await attachItineraryToCollections(
    ctx,
    created.id,
    params.collectionIds,
  );

  return { failedCollectionIds, itineraryId: created.id };
};
