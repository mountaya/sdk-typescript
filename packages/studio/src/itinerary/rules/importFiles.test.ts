import { readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "vite-plus/test";

import { convertDataSize } from "@mountaya/elements/units";

import {
  detectFileProvider,
  IMPORT_FILE_ACCEPT,
  IMPORT_FILE_FORMATS,
  IMPORT_FILE_MAX_SIZE,
  importDropzoneAccept,
} from "./importFiles.js";

/**
 * The accept map a file picker reads.
 *
 * The File System Access API's open-file picker and react-dropzone both read an accept map the
 * same way: each key is a MIME type and each value lists the extensions it stands for. A key that
 * is not a MIME type is skipped, and react-dropzone says so in the page's console, so an
 * extension written as a key is an extension the picker never admits by name.
 */

/** A MIME type as a picker reads one: a type and a subtype. */
const mimeTypePattern = /^[a-z]+\/[a-z0-9.+-]+$/;

test("no import accept key is an extension without a MIME type", () => {
  for (const key of Object.keys(importDropzoneAccept)) {
    expect(key, `${key} is not a MIME type`).toMatch(mimeTypePattern);
  }
});

test("admits each accepted extension under every MIME type a browser may report for it", () => {
  for (const format of IMPORT_FILE_FORMATS) {
    for (const mimeType of format.mimeTypes) {
      expect(importDropzoneAccept[mimeType], `${format.extension} under ${mimeType}`).toContain(
        format.extension,
      );
    }
  }
});

test("lists only accepted extensions, so the map admits nothing the table does not", () => {
  const listed = Object.values(importDropzoneAccept).flat();

  expect(new Set(listed)).toEqual(new Set(IMPORT_FILE_ACCEPT));
});

/**
 * The size cap, and the two things it has to agree with.
 *
 * A surface states the cap to its reader in megabytes, the decimal unit `Intl` and the units home
 * both mean by the word: 1,000,000 bytes. A cap of a binary size under that word admits a file
 * the sentence beside it refuses, so the cap is a whole number of megabytes and the label is the
 * same number read back.
 *
 * The API holds its own ceiling on the upload, and the cap sits at or under it, so a file the
 * studio admits is never refused for its size once it has been sent.
 */

/**
 * The upload ceiling the contract states for `postItineraryPreview`, as the sentence that states
 * it and in bytes. The contract's prefix is binary, so the bytes are the sentence's 25 mebibytes
 * read through the units home, 26,214,400, where 25 megabytes is 25,000,000.
 */
const contractUploadCeiling = {
  bytes: convertDataSize(25, "mebibyte", "byte"),
  sentence: "at most 25 MiB",
} as const;

/** The generated REST schema, where the contract's description of the upload reaches this tree. */
const REST_SCHEMA = join(
  import.meta.dirname,
  "..",
  "..",
  "..",
  "..",
  "client",
  "src",
  "rest",
  "schema.gen.ts",
);

test("the import cap is a whole number of megabytes, the unit its label names", () => {
  const megabytes = convertDataSize(IMPORT_FILE_MAX_SIZE, "byte", "megabyte");

  expect(Number.isInteger(megabytes), `${IMPORT_FILE_MAX_SIZE} bytes is ${megabytes} MB`).toBe(
    true,
  );
  // And the label's number, converted back, is the cap: neither side rounds.
  expect(convertDataSize(megabytes, "megabyte", "byte")).toBe(IMPORT_FILE_MAX_SIZE);
});

test("the import cap sits at or under the upload ceiling the contract states", () => {
  // The sentence first, so the figure below is the contract's and a ceiling the contract moves
  // fails here by name.
  expect(readFileSync(REST_SCHEMA, "utf8")).toContain(
    `The uploaded itinerary file, ${contractUploadCeiling.sentence}.`,
  );

  expect(IMPORT_FILE_MAX_SIZE).toBeGreaterThan(0);
  expect(IMPORT_FILE_MAX_SIZE).toBeLessThanOrEqual(contractUploadCeiling.bytes);
});

test("detectFileProvider answers the provider of each accepted extension", () => {
  for (const format of IMPORT_FILE_FORMATS) {
    expect(detectFileProvider(`track${format.extension}`), format.extension).toBe(format.provider);
  }
});

test("detectFileProvider reads the extension whatever its casing, and whatever dots the name holds before it", () => {
  expect(detectFileProvider("TRACK.GPX")).toBe("gpx");
  expect(detectFileProvider("Tour.Du.Mont.Blanc.v2.Kml")).toBe("kml");
  expect(detectFileProvider("morning ride (1).FIT")).toBe("fit");
  // A name that is the extension alone is still that format's file.
  expect(detectFileProvider(".geojson")).toBe("geojson");
});

test("detectFileProvider reads the suffix that ends the name: an archive of a track is no track", () => {
  expect(detectFileProvider("track.gpx.zip")).toBeNull();
  expect(detectFileProvider("track.gpx.bak")).toBeNull();
  expect(detectFileProvider("track.gpx ")).toBeNull();
  // The extension is the last one, so a compressed keyhole file is its own format.
  expect(detectFileProvider("track.kml.kmz")).toBe("kmz");
});

test("detectFileProvider answers null for a name with no accepted extension", () => {
  for (const name of ["", "track", "gpx", "track.txt", "track.json", "track.gpxx", "track.gp"]) {
    expect(detectFileProvider(name), JSON.stringify(name)).toBeNull();
  }
});

test("no accepted extension ends another, so a name is one format's whatever the order they are read in", () => {
  const extensions: readonly string[] = IMPORT_FILE_ACCEPT;
  const shadowed = extensions.filter((extension) =>
    extensions.some((other) => other !== extension && other.endsWith(extension)),
  );

  expect(shadowed).toEqual([]);
});
