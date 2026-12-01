import { expect, test } from "vite-plus/test";

import {
  buildExportFilename,
  EXPORT_FORMATS,
  EXPORT_VARIANTS,
  exportExtension,
  exportFileStem,
  exportFormatVariants,
} from "./export.js";

test("buildExportFilename appends the extension to the itinerary name", () => {
  expect(buildExportFilename("Mont Blanc Tour", "gpx")).toBe("Mont Blanc Tour.gpx");
});

test("buildExportFilename keeps accented Latin characters", () => {
  expect(buildExportFilename("Ensoleillé Gorge", "pdf")).toBe("Ensoleillé Gorge.pdf");
});

test("buildExportFilename replaces reserved path characters with a hyphen", () => {
  expect(buildExportFilename("North/South: Loop", "geojson")).toBe("North-South- Loop.geojson");
});

test("buildExportFilename trims surrounding whitespace before appending the extension", () => {
  expect(buildExportFilename("  Evening Stroll  ", "gpx")).toBe("Evening Stroll.gpx");
});

test("buildExportFilename falls back to a constant when the name is blank", () => {
  expect(buildExportFilename("   ", "gpx")).toBe("itinerary.gpx");
  expect(buildExportFilename("", "geojson")).toBe("itinerary.geojson");
});

test("exportExtension names an extension for every offered format", () => {
  for (const format of EXPORT_FORMATS) {
    expect(exportExtension[format]).toBeTruthy();
  }

  // The extension is what the download filename ends in, so it must stay a bijection:
  // two formats sharing one extension would make the two downloads indistinguishable.
  const extensions = EXPORT_FORMATS.map((format) => exportExtension[format]);
  expect(new Set(extensions).size).toBe(EXPORT_FORMATS.length);
});

test("only the time-series formats declare a variant", () => {
  expect(Object.keys(exportFormatVariants).sort()).toEqual(["fit", "tcx"]);

  for (const variants of Object.values(exportFormatVariants)) {
    expect(variants).toEqual(EXPORT_VARIANTS);
  }
});

test("exportFileStem names the whole itinerary, or the itinerary and the one segment an export is scoped to", () => {
  const itinerary = {
    name: "Mont Blanc Tour",
    segments: [
      { id: "seg-a", name: "Approach" },
      { id: "seg-b", name: "Summit" },
    ],
  };

  expect(exportFileStem(itinerary)).toBe("Mont Blanc Tour");
  expect(exportFileStem(itinerary, null)).toBe("Mont Blanc Tour");
  expect(exportFileStem(itinerary, "seg-b")).toBe("Mont Blanc Tour - Summit");
  // The stem is what buildExportFilename sanitizes, so the two compose into the saved name.
  expect(buildExportFilename(exportFileStem(itinerary, "seg-b"), "gpx")).toBe(
    "Mont Blanc Tour - Summit.gpx",
  );
});

test("exportFileStem names the itinerary alone for a segment it does not hold, or with no segment list", () => {
  expect(exportFileStem({ name: "Loop", segments: [] }, "seg-gone")).toBe("Loop");
  expect(exportFileStem({ name: "Loop" }, "seg-a")).toBe("Loop");
  expect(exportFileStem({ name: "Loop", segments: null }, "seg-a")).toBe("Loop");
});
