import { expect, test } from "vite-plus/test";

import {
  createIconProvider,
  lucideIconProvider,
  lucideUiIconProvider,
} from "@mountaya/elements/icons";

import { buildDirectionsPdf, type DirectionsPdfContent } from "./directionsPdf.js";

/**
 * sampleContent is one segment carrying every row kind the sheet draws (a depart, an interleaved
 * waypoint and an arrival) and the metric strips, so a render draws the maneuver arrows, a marker
 * glyph and the metric captions.
 */
const sampleContent = (glyph = "droplet"): DirectionsPdfContent => ({
  sections: [
    {
      entries: [
        {
          cumulative: "0 m",
          cumulativeTime: "",
          id: "s0",
          kind: "step",
          leg: "then 120 m",
          number: 1,
          text: "Head out",
          type: "depart",
        },
        {
          coordinates: "45.9231°N 6.8712°E",
          cumulative: "120 m",
          cumulativeTime: "2 min",
          glyph,
          id: "w0",
          kind: "waypoint",
          name: "Water source",
        },
        {
          cumulative: "120 m",
          cumulativeTime: "2 min",
          id: "s1",
          kind: "step",
          leg: "",
          number: 2,
          text: "Arrive at your destination",
          type: "goal",
        },
      ],
      id: "seg-1",
      name: "Segment #1",
      stats: { ascent: "+1 152 m", descent: "-654 m", distance: "8,9 km", duration: "2h 53min" },
    },
  ],
  stats: { ascent: "+1 152 m", descent: "-654 m", distance: "8,9 km", duration: "2h 53min" },
  subtitle: "Turn-by-turn directions",
  title: "Sample itinerary",
});

/** The first bytes of a file, as the Latin-1 text a PDF's header is written in. */
const headerOf = (bytes: ArrayBuffer): string =>
  new TextDecoder("latin1").decode(new Uint8Array(bytes).subarray(0, 5));

test("renders a PDF with interleaved step and waypoint rows, drawing from the host's sets", async () => {
  const bytes = await buildDirectionsPdf(sampleContent(), {
    markers: lucideIconProvider,
    ui: lucideUiIconProvider,
  });

  // A produced PDF carries the `%PDF-` header and real content, so the maneuver arrows, the
  // marker glyph and the metric captions all drew without throwing.
  expect(headerOf(bytes)).toBe("%PDF-");
  expect(bytes.byteLength).toBeGreaterThan(1000);
});

test("renders every shape a set may draw, filled or stroked, and leaves out a glyph a set lacks", async () => {
  // A filled set whose one glyph is drawn with every shape the parser keeps, transformed, and a
  // stroked set with none of the glyphs the sheet asks for: the sheet still renders, the metric
  // captions and the unknown waypoint glyph simply left out.
  const everyShape = createIconProvider({
    markup: {
      "map-pin":
        '<g transform="translate(1 1)"><path d="M2 2h4v4z"/><circle cx="12" cy="12" r="3"/>' +
        '<ellipse cx="6" cy="18" rx="2" ry="1"/><line x1="0" x2="24" y1="0" y2="24"/>' +
        '<polygon points="1,1 3,1 2,3"/><polyline points="4,4 6,6 8,4"/>' +
        '<rect height="2" rx="1" width="4" x="16" y="2"/></g>',
    },
    name: "every-shape",
    paint: "fill",
  });
  const empty = createIconProvider({ markup: {}, name: "empty", paint: "stroke", strokeWidth: 2 });

  const drawn = await buildDirectionsPdf(sampleContent("map-pin"), {
    markers: everyShape,
    ui: empty,
  });
  const missing = await buildDirectionsPdf(sampleContent("summit-that-no-set-draws"), {
    markers: everyShape,
    ui: empty,
  });

  expect(headerOf(drawn)).toBe("%PDF-");
  expect(headerOf(missing)).toBe("%PDF-");
});
