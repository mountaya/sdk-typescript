import type { ExportFormat, ExportVariant, Mountaya } from "@mountaya/client";

import type { StudioSaveFile } from "../../seams/rules/saveFile.js";
import { buildExportFilename, exportExtension, type ItinerarySurface } from "../rules/export.js";

/**
 * ItineraryExportOptions selects the export format and, optionally, the variant,
 * a single segment to export instead of the whole itinerary, and which copy of the
 * itinerary to render. The format and variant are the generated enums; segmentId
 * limits the file to one segment when present.
 *
 * `surface` is the same opt-in the itinerary read carries: a caller authenticated as
 * a member is served the DRAFT unless it asks for "published". It only ever narrows,
 * and an itinerary that has never been published answers 404 rather than falling back.
 */
export interface ItineraryExportOptions {
  format: ExportFormat;
  segmentId?: string | undefined;
  surface?: ItinerarySurface | undefined;
  variant?: ExportVariant | undefined;
}

/**
 * downloadItineraryExport fetches an itinerary (or a single segment) in the requested format
 * and hands the file to `saveFile`, the host's save seam.
 *
 * The format, optional variant, optional segment and optional surface ride the query string;
 * authentication never does. The client projects its credential into headers or the session
 * cookie, a share token included, so the URL carries none. The one credential the export reads
 * from its query is a share link's `share_token`, for a link a browser follows directly.
 *
 * The filename is "<itineraryName>.<ext>" when the caller passes the display name (the studio
 * export tool passes the itinerary name, or "<itinerary> - <segment>" for a single segment, so
 * every download matches the directions PDF). Without one it is the name the server sent in its
 * Content-Disposition, and failing that "<itineraryId>.<ext>".
 *
 * `saveFile` is required and has no default: see `StudioToolContext.saveFile` for why a
 * fallback to the browser's is a reach into a document a headless host lacks.
 *
 * @throws The client's typed error for a non-ok response, before anything is saved.
 */
export const downloadItineraryExport = async (
  client: Mountaya,
  itineraryId: string,
  { format, segmentId, surface, variant }: ItineraryExportOptions,
  saveFile: StudioSaveFile,
  itineraryName?: string,
): Promise<void> => {
  const result = await client.studio.itineraries.getItineraryExport({
    itinerary_id: itineraryId,
    // Absent options are omitted rather than sent empty: the server rejects a variant on
    // a format that has none, and reads its own default for an omitted one.
    query: {
      format,
      ...(segmentId === undefined ? {} : { segment_id: segmentId }),
      ...(surface === undefined ? {} : { surface }),
      ...(variant === undefined ? {} : { variant }),
    },
  });

  // The itinerary name drives the filename, so every studio export shares the "<name>.<ext>"
  // shape and the server's Content-Disposition name gives way to it. With no name (a caller
  // that could not resolve one) the server's own name answers, then the id.
  const filename =
    itineraryName === undefined
      ? (result.filename ?? `${itineraryId}.${exportExtension[format]}`)
      : buildExportFilename(itineraryName, exportExtension[format]);

  saveFile({ bytes: result.bytes, contentType: result.contentType }, filename);
};
