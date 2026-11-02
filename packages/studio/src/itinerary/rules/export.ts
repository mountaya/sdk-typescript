import type { ExportFormat, ExportVariant } from "@mountaya/client";

/**
 * ItinerarySurface names WHICH VERSION of an itinerary a read returns. "published" asks for the
 * last publication, the one a share link or an embed serves, instead of the version the caller's
 * own credential resolves to. It is the preview wizards' opt-in: they authenticate as the owner,
 * so without it they would paint the editor's draft rather than what the public sees. Omitted, a
 * read returns the version the credential resolves to, which is the draft for every signed-in
 * caller.
 */
export type ItinerarySurface = "published";

/**
 * exportFormats is every download format the contract declares, each keyed by itself, in display
 * order.
 *
 * The `satisfies` clause ties it to the generated `ExportFormat` in both directions: a format the
 * contract adds leaves a missing key, and a key the contract does not declare is an excess
 * property of the literal, so `tsc` fails either way.
 */
const exportFormats = {
  gpx: "gpx",
  fit: "fit",
  tcx: "tcx",
  geojson: "geojson",
  kml: "kml",
  kmz: "kmz",
  csv: "csv",
} as const satisfies { [K in ExportFormat]: K };

/**
 * exportVariants is every flavour the contract declares for a time-series format, each keyed by
 * itself, the server's default first. Tied to the generated `ExportVariant` as
 * {@link exportFormats} is to `ExportFormat`.
 */
const exportVariants = {
  course: "course",
  activity: "activity",
} as const satisfies { [K in ExportVariant]: K };

/**
 * EXPORT_FORMATS lists every offered download format in display order. It is the single
 * source the picker, the tool schema and the tests all read, so a format cannot be offered in
 * one place and missing from another.
 *
 * Its members are {@link exportFormats}, so the list holds every format the contract declares
 * and no other. The cast states what `Object.values` cannot: a record the contract keys holds
 * at least one member, so the list has a first entry.
 */
export const EXPORT_FORMATS: readonly [ExportFormat, ...ExportFormat[]] = Object.values(
  exportFormats,
) as [ExportFormat, ...ExportFormat[]];

/**
 * EXPORT_VARIANTS lists the flavours a time-series format can be written in. The first entry
 * is the default the server applies when none is requested.
 *
 * Its members are {@link exportVariants}, under the cast {@link EXPORT_FORMATS} takes and for
 * the same reason.
 */
export const EXPORT_VARIANTS: readonly [ExportVariant, ...ExportVariant[]] = Object.values(
  exportVariants,
) as [ExportVariant, ...ExportVariant[]];

/**
 * exportFormatVariants names the formats that take a variant. FIT and TCX both encode
 * either a planned course or a recorded activity; every other format has a single form, and
 * asking for a variant there is rejected rather than ignored.
 */
export const exportFormatVariants: Partial<Record<ExportFormat, readonly ExportVariant[]>> = {
  fit: EXPORT_VARIANTS,
  tcx: EXPORT_VARIANTS,
};

/**
 * exportExtension maps each export format to the file extension appended to the download
 * name. Exhaustive over ExportFormat, so a newly generated format fails to compile until its
 * extension is chosen.
 */
export const exportExtension: Record<ExportFormat, string> = {
  csv: "csv",
  fit: "fit",
  geojson: "geojson",
  gpx: "gpx",
  kml: "kml",
  kmz: "kmz",
  tcx: "tcx",
};

/**
 * safeFilename strips the characters an OS rejects in a filename from a name and falls back
 * to a constant when the result is empty, so a download always has a usable name. It is the
 * client-side twin of the server export's own sanitizer, kept minimal (path and reserved
 * characters only).
 */
const safeFilename = (name: string): string => {
  const stripped = name.replace(/[\\/:*?"<>|]/g, "-").trim();

  return stripped.length > 0 ? stripped : "itinerary";
};

/**
 * ExportStemSource is what {@link exportFileStem} reads of an itinerary: its name, and its
 * segments by id and name. A persisted itinerary satisfies it as it stands.
 */
interface ExportStemSource {
  readonly name: string;
  readonly segments?: readonly { readonly id: string; readonly name: string }[] | null | undefined;
}

/**
 * exportFileStem composes the name an export's file carries ahead of its extension: the
 * itinerary's name, or `<itinerary> - <segment>` for an export scoped to one segment.
 *
 * It is the one statement of the stem. The export tool hands it to the download, a dialog shows
 * it as the file about to land, and {@link buildExportFilename} sanitizes it and appends the
 * extension, so what a reader is shown is what is saved.
 *
 * A segment the itinerary does not hold names the whole itinerary: the stem promises no segment
 * the copy being exported has not got.
 *
 * @param segmentId - The segment the export is scoped to, or null or undefined for the whole
 *   itinerary.
 *
 * @example
 * ```ts
 * import { buildExportFilename, exportExtension, exportFileStem } from "@mountaya/studio";
 *
 * declare const publication: { name: string; segments: { id: string; name: string }[] };
 *
 * const filename = buildExportFilename(exportFileStem(publication, "seg-b"), exportExtension.gpx);
 * ```
 */
export const exportFileStem = (
  itinerary: ExportStemSource,
  segmentId?: string | null | undefined,
): string => {
  const segment =
    segmentId === null || segmentId === undefined
      ? undefined
      : itinerary.segments?.find((entry) => entry.id === segmentId);

  return segment === undefined ? itinerary.name : `${itinerary.name} - ${segment.name}`;
};

/**
 * buildExportFilename composes a download filename from an itinerary name and a file
 * extension: the name is sanitized (reserved characters replaced, trimmed, a constant
 * fallback when empty), then the extension is appended. It is the single source of the
 * "<name>.<ext>" download name every export shares (the GPX/GeoJSON export, the directions
 * PDF, and the video export), so the three never drift apart. A single-segment export
 * composes "<itinerary> - <segment>" upstream, through {@link exportFileStem}, and passes it as
 * `name`, mirroring the server's composed sanitizer.
 *
 * @param name - The file's stem, as {@link exportFileStem} composes it.
 * @param extension - The extension, as {@link exportExtension} maps a format to one.
 */
export const buildExportFilename = (name: string, extension: string): string =>
  `${safeFilename(name)}.${extension}`;
