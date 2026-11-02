import type { StudioToolDefinition } from "../../viewer/rules/context.js";
import { exportFileStem } from "../rules/export.js";
import { requireOrganizationOwned } from "./publicationScope.js";
import { downloadItineraryExport } from "./restItineraryExport.js";

/**
 * openExport opens the export modal for one itinerary (optionally scoped to
 * a single segment) by setting the export target in the UI store. The modal
 * reads the target and dispatches studio.itinerary.export when the user
 * picks a format. It writes only the UI store (the export target) and
 * mutates no server state. ctx is the first positional parameter.
 *
 * A personal itinerary produces no file, so it is refused with `forbidden` before the target is
 * written, as the download itself is ({@link requireOrganizationOwned}): a dialog that could
 * only end in that refusal is not opened.
 */
export const openExport: StudioToolDefinition<"studio.itinerary.export.open"> = {
  handler: (ctx, input) => {
    const personal = requireOrganizationOwned(ctx, input.itineraryId, "exported");
    if (personal) {
      return personal;
    }

    ctx.ui.getState().setExportTarget({
      itineraryId: input.itineraryId,
      segmentId: input.segmentId ?? null,
    });

    return { ok: true, summary: `Opened the export dialog for itinerary ${input.itineraryId}.` };
  },
};

/**
 * closeExport closes the export modal by clearing the export target. It writes only the UI
 * store: the embed Download flow opens and closes the same modal as the authenticated studio.
 */
export const closeExport: StudioToolDefinition<"studio.itinerary.export.close"> = {
  handler: (ctx) => {
    ctx.ui.getState().setExportTarget(null);

    return { ok: true, summary: "Closed the export dialog." };
  },
};

/**
 * exportItinerary downloads the published version of one itinerary (or of a single segment of
 * it) in the requested format, then closes the export modal. An itinerary never published has
 * nothing to download, and a personal one is refused before any request.
 *
 * The download authenticates through the config's strategy (no credentials ride the URL), so it
 * needs the api seam; absent (a render-free context), it returns a failure rather than silently
 * dropping the request. It writes no server state: it reads the cached publication for the
 * file's name and hands the file the server renders to the `saveFile` seam. The public embedded
 * studio's Download control generates the same file (authenticating as the visitor through the
 * embed strategy), and the authenticated studio drives it from the export modal.
 */
export const exportItinerary: StudioToolDefinition<"studio.itinerary.export"> = {
  handler: async (ctx, input) => {
    if (!ctx.api) {
      return { code: "no-api", error: "export itinerary: no persistence seam", ok: false };
    }

    // A personal itinerary produces no downloadable file, for anyone. A UX and
    // agent-containment gate, not the security boundary: the server refuses every caller,
    // whatever their agreement, on the same fact.
    const personal = requireOrganizationOwned(ctx, input.itineraryId, "exported");
    if (personal) {
      return personal;
    }

    // Compose the download name from the itinerary (and the exported segment when one is
    // scoped) so the file saves as "<itinerary>.<ext>" or "<itinerary> - <segment>.<ext>",
    // mirroring the server's composed export name and keeping every studio download
    // consistent with the directions PDF. The stem is exportFileStem's, the one a dialog shows.
    //
    // The name is read from the PUBLISHED entry, because that is the itinerary the
    // server is about to render. Preferring the live editor draft makes a
    // renamed-but-unpublished itinerary produce a file whose contents and whose name
    // come from two different versions, and the dialog SHOWS this filename, so the user
    // is promised the one they do not get. Leaving it undefined is the safe fallback:
    // the server's Content-Disposition takes over, whose sanitizer strips more than the
    // client's but is never wrong.
    const itinerary =
      ctx.api.cache.get({
        id: input.itineraryId,
        kind: "itinerary",
        surface: "published",
      }) ?? null;

    const downloadName =
      itinerary === null ? undefined : exportFileStem(itinerary, input.segmentId);

    await downloadItineraryExport(
      ctx.api.client,
      input.itineraryId,
      {
        format: input.format,
        segmentId: input.segmentId ?? undefined,
        // Always the publication, and not a choice the caller gets to make. A download
        // is one of the things the studio hands to somebody else, so it carries what
        // those people were given; a member's own credential would otherwise have
        // served the draft, silently, on every export a signed-in editor took.
        surface: "published",
        variant: input.variant,
      },
      ctx.saveFile,
      downloadName,
    );

    ctx.ui.getState().setExportTarget(null);

    return {
      ok: true,
      summary: `Exported itinerary ${input.itineraryId} as ${input.format.toUpperCase()}.`,
    };
  },
};
