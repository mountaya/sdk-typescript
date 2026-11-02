/**
 * Which files an itinerary import accepts, and what each one submits under.
 *
 * One table, {@link IMPORT_FILE_FORMATS}: an extension, the provider it routes to, and the mime
 * types a browser may report for it.
 *
 * It lives in `@mountaya/studio` rather than beside the dropzone of `@mountaya/studio-react`
 * that reads it, because it names no React, which is the test this repository states. The
 * ceiling, the allowlist and the detection rule are the studio's answer to
 * "what can be imported", not the dropzone's: an agent submitting a file, a CLI validating one
 * before upload, and a Dart or Swift port with its own file picker all need the same table and
 * none of them has a dropzone. The dropzone keeps the markup.
 */

import { convertDataSize } from "@mountaya/elements/units";

import type { ImportProviderId } from "./import.js";

/**
 * IMPORT_FILE_MAX_SIZE is the largest track file an import takes, in bytes: 20 megabytes of
 * 1,000,000 bytes, as `convertDataSize` states one. A surface that prints the cap reads it back
 * through `convertDataSize(…, "byte", "megabyte")`, so the number a reader is told is the number
 * a file is held to.
 *
 * It always sits at or under the 25 MiB (26,214,400 bytes) the contract states for a file
 * uploaded to `postItineraryPreview`, so a file the studio admits is never refused with a `413`
 * for its size once sent. A track export of even a long multi-day route sits far under it: the
 * cap is the picker's floor against a mis-dropped photo or archive reaching the preview request.
 * One constant, so every file provider shares one limit.
 */
export const IMPORT_FILE_MAX_SIZE = convertDataSize(20, "megabyte", "byte");

/**
 * ImportFileFormat pairs one accepted extension with the provider it submits under
 * and the mime types a browser may report for it.
 */
interface ImportFileFormat {
  extension: string;
  mimeTypes: readonly string[];
  provider: ImportProviderId;
}

/**
 * IMPORT_FILE_FORMATS is the single table describing every file the import dropzone
 * accepts. The accept list, the extension-to-provider lookup and the dropzone's
 * mime-enriched accept map are all derived from it, so adding a format is one row
 * rather than three lists that can drift apart.
 *
 * Mime types are enrichment only: the extension stays the source of truth, because a platform
 * reports no useful type for a `.fit` or a `.gpx` often enough that a mime-first rule rejects
 * real files. KMZ is a zip, so it arrives under whichever archive type the platform reports.
 */
export const IMPORT_FILE_FORMATS = [
  { extension: ".gpx", mimeTypes: ["application/gpx+xml"], provider: "gpx" },
  {
    extension: ".geojson",
    mimeTypes: ["application/geo+json", "application/json"],
    provider: "geojson",
  },
  {
    extension: ".kml",
    mimeTypes: ["application/vnd.google-earth.kml+xml", "text/xml"],
    provider: "kml",
  },
  {
    extension: ".kmz",
    mimeTypes: [
      "application/vnd.google-earth.kmz",
      "application/zip",
      "application/x-zip-compressed",
    ],
    provider: "kmz",
  },
  {
    extension: ".fit",
    mimeTypes: ["application/vnd.ant.fit", "application/octet-stream"],
    provider: "fit",
  },
  {
    extension: ".tcx",
    mimeTypes: ["application/vnd.garmin.tcx+xml", "application/xml"],
    provider: "tcx",
  },
] as const satisfies readonly ImportFileFormat[];

/**
 * IMPORT_FILE_ACCEPT are the file extensions the file providers accept, in the table's order:
 * the list a picker that reads extensions alone takes, and the values {@link importDropzoneAccept}
 * files under their mime types.
 */
export const IMPORT_FILE_ACCEPT = IMPORT_FILE_FORMATS.map((format) => format.extension);

/**
 * importDropzoneAccept is the accept map a file picker takes: each mime type a browser may
 * report for an accepted file, keyed to the extensions it stands for.
 *
 * It is the shape the File System Access API's open-file picker takes and react-dropzone reads.
 * Both read every key as a mime type and skip one that is not, so an extension is always a value
 * here and never a key: a drop is admitted by its extension whatever type the platform reports (a
 * FIT file often arrives with none), and by its type when the platform reports a useful one.
 */
export const importDropzoneAccept: Readonly<Record<string, readonly string[]>> =
  IMPORT_FILE_FORMATS.reduce<Record<string, string[]>>((accept, format) => {
    for (const mimeType of format.mimeTypes) {
      accept[mimeType] = [...(accept[mimeType] ?? []), format.extension];
    }

    return accept;
  }, {});

/**
 * fileProviderByExtension maps each accepted file extension to the provider id
 * a dropped file of that extension submits under. Held as a Map for an O(1) lookup
 * off the drop path. An extension the map does not name resolves to null, which the
 * dropzone reads as a rejected drop.
 */
const fileProviderByExtension = new Map<string, ImportProviderId>(
  IMPORT_FILE_FORMATS.map((format) => [format.extension, format.provider]),
);

/**
 * detectFileProvider resolves the file provider a dropped file submits under from
 * its name, by lowercasing the name and matching its extension against the file
 * allowlist. It is how the always-mounted dropzone auto-detects the format with no
 * source chooser, so each accepted file routes to its own preview branch off one
 * dropzone. Returns null for any other extension, which the dropzone surfaces as a
 * rejected drop rather than guessing a format. The match is suffix-based so a
 * compound name (`route.2024.gpx`) still resolves on its trailing extension.
 */
export const detectFileProvider = (fileName: string): ImportProviderId | null => {
  const lowered = fileName.toLowerCase();

  for (const [extension, provider] of fileProviderByExtension) {
    if (lowered.endsWith(extension)) {
      return provider;
    }
  }

  return null;
};
