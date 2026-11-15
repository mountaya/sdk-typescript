import {
  returnFromZoneSurface,
  returnToStudioList,
  teardownActiveEditSession,
} from "../../edit/handlers/editLock.js";
import { isZoneWorkUnsaved, selectUnsavedWork } from "../../edit/rules/unsavedWork.js";
import { askToDiscard, leaveDraftSurface } from "../../itinerary/handlers/surfaceOpen.js";
import type { StudioToolDefinition } from "../../viewer/rules/context.js";

/**
 * sidenavBack goes back from what the studio sidenav shows. Every secondary sidenav body (the
 * itinerary's editor, and the zone, the create, the import and the suggest surfaces) routes its
 * back affordance through this one tool, so the chrome contract stays uniform.
 *
 * The back closes the surface the body slot shows once the reader has answered its prompt, and
 * reveals what was behind it. The zone, the create, the import and the suggest surfaces are each
 * opened over whatever the sidenav was showing, so the back from one shows the itinerary the
 * reader came from, or the list when there was none. Only from an itinerary with no surface over
 * it does the back leave the editor for the list: the handler first writes the URL without its
 * detail keys, which makes the route the source of truth for "no itinerary, no openContent",
 * and then clears the matching store keys, so the layout collapses back to the tree even when
 * the URL seam is absent (render-free tests, the embed).
 *
 * The seam merges search with the current URL search to preserve the overlay and terrain facets
 * the studio route owns, so the back passes the detail-driving keys (`creating`,
 * `itinerary_id`) explicitly as undefined for the merge to strip them from the URL: left in, the
 * chrome stays hidden and the detail body stays mounted.
 *
 * Back asks before it drops work the reader has not saved, with the shared unsaved-changes
 * prompt ({@link askToDiscard}), the one the router blocker and the cross-entity switch show. It
 * asks over unsaved work (`selectUnsavedWork`): a segment, a waypoint or a zone changed and not
 * saved, or a form holding what the reader typed. An editor opened and left untouched holds none,
 * so the back closes it unasked. A decline, or a confirm gate that throws, answers
 * `confirmation-denied` and leaves everything as it was: nothing is torn down and nothing
 * navigates. A yes, or no confirm seam at all (the
 * embed, a render-free test), goes on, so a surface nobody can answer for is never wedged.
 *
 * From the zone and the create surfaces the back closes the surface alone: the open itinerary's
 * slot and the url's `itinerary_id` stay, and the create surface's own `creating` key is the one
 * key written. The zone surface's back ends the zone's own session and asks about that one
 * alone: an edit of the itinerary behind it stays armed, as {@link returnFromZoneSurface} sets
 * out.
 *
 * The import and the suggest surfaces are closed by {@link leaveDraftSurface}, which ends their
 * session: over a session that stages a draft, or with an edit of its draft armed, it asks once
 * with the same prompt and a yes discards the draft; a session that stages none ends unasked. A
 * session whose draft is being committed is held, and the back answers `conflict`.
 */
export const sidenavBack: StudioToolDefinition<"studio.sidenav.back"> = {
  handler: async (ctx) => {
    // The import and the suggest surfaces ask about their draft and an edit of it in one
    // question, and write no url key: neither surface has one of its own.
    const content = ctx.ui.getState().openContent;
    if (content === "import" || content === "suggest") {
      return leaveDraftSurface(ctx, content);
    }

    // The work this back would discard. From the zone surface that is the zone's own alone: a
    // segment edit or a waypoint session armed while the surface showed is work on the itinerary
    // behind it, which the close shows again and leaves armed, so nothing is asked about it.
    const state = ctx.ui.getState();
    const unsaved = content === "zone" ? isZoneWorkUnsaved(state) : selectUnsavedWork(state);

    // The confirm runs BEFORE the teardown, so a decline leaves the edit untouched; once
    // approved, the session is torn down synchronously and the router blocker, which reads the
    // live store, sees no unsaved work and raises no second prompt.
    if (unsaved) {
      const kept = await askToDiscard(
        ctx,
        "studio.sidenav.back",
        {},
        "discard declined: kept the open edit and stayed in the editor",
      );
      if (kept) {
        return kept;
      }
    }

    // The surface that shows once the prompt is answered is the one this back closes: a surface
    // opened while the prompt stood is read here, not the one read before it.
    const shown = ctx.ui.getState().openContent;
    if (shown === "import" || shown === "suggest") {
      return leaveDraftSurface(ctx, shown);
    }

    // The zone surface is a panel opened OVER whatever the sidenav was showing, so
    // leaving it reveals that again rather than unwinding the whole editor: the
    // itinerary the user was working on when they opened a zone stays open, and a
    // zone opened from the tree still lands back on the tree.
    if (shown === "zone") {
      returnFromZoneSurface(ctx);

      return { ok: true, summary: "Closed the zone surface." };
    }

    // The create surface is opened over whatever the sidenav was showing, as the zone surface
    // is, and this back is its only close. Its `creating` key is the one thing of its own in
    // the URL, so that key is written and the detail key behind it stays.
    if (shown === "create") {
      teardownActiveEditSession(ctx);
      ctx.ui.getState().setOpenContent(null);
      ctx.url?.write({ creating: undefined });

      return { ok: true, summary: "Closed the create surface." };
    }

    // Hand off to the shared leave-the-editor path: it tears down the armed session (segment,
    // waypoint, or zone), writes the URL without its detail keys, and clears the openContent, the
    // active itinerary and zone, and the selection, so the layout collapses back to the tree.
    // The delete tools run the same helper when the open entity is removed, so every leave path
    // lands identically.
    returnToStudioList(ctx);

    return { ok: true, summary: "Returned the sidenav to the itinerary list." };
  },
};
