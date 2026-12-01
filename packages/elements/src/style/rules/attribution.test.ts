import { describe, expect, test } from "vite-plus/test";

import { BASEMAP_ATTRIBUTION, creditedSourcesOf, mapCredits } from "./attribution.js";

const provider = '<a href="https://www.openstreetmap.org/copyright">&copy; OpenStreetMap</a>';

test("the Mountaya credit is the one the tile API writes on every Mountaya source", () => {
  expect(BASEMAP_ATTRIBUTION).toBe(
    '<a href="https://mountaya.com/" target="_blank">&copy; Mountaya</a>',
  );
});

test("credits Mountaya first, then each source drawn, each credit once by its exact text", () => {
  expect(
    mapCredits([
      { attribution: BASEMAP_ATTRIBUTION, drawn: true },
      { attribution: provider, drawn: true },
      { attribution: BASEMAP_ATTRIBUTION, drawn: true },
      { attribution: provider, drawn: true },
    ]),
  ).toEqual([BASEMAP_ATTRIBUTION, provider]);
});

test("a map that draws only a base map crediting nobody still credits Mountaya", () => {
  expect(mapCredits([{ drawn: true }, { attribution: null, drawn: true }])).toEqual([
    BASEMAP_ATTRIBUTION,
  ]);
});

test("leaves out a blank credit, a source no layer draws, and keeps two spellings of one", () => {
  const singleQuoted = BASEMAP_ATTRIBUTION.replaceAll('"', "'");

  expect(
    mapCredits([
      { attribution: "  ", drawn: true },
      { attribution: provider, drawn: false },
      { attribution: singleQuoted, drawn: true },
    ]),
  ).toEqual([BASEMAP_ATTRIBUTION, singleQuoted]);
});

describe("creditedSourcesOf", () => {
  /** A line layer drawing `source`, with the members a case states. */
  const lineOf = (id: string, source: string, members: Record<string, unknown> = {}) =>
    ({ id, source, type: "line", ...members }) as never;

  /** A style listing `sources` in their order, drawn by `layers`. */
  const styleOf = (sources: readonly string[], layers: readonly never[], terrain?: string) => ({
    layers: [...layers],
    sources: Object.fromEntries(sources.map((id) => [id, { type: "vector" as const }])),
    ...(terrain === undefined ? {} : { terrain: { source: terrain } }),
  });

  /** The credit each source holds: its own id, as text. */
  const byId = (id: string) => `© ${id}`;

  test("reads each source in the style's order, with the credit the renderer holds for it", () => {
    expect(
      creditedSourcesOf(
        styleOf(["satellite", "openmaptiles"], [lineOf("roads", "openmaptiles")]),
        12,
        byId,
      ),
    ).toEqual([
      { attribution: "© satellite", drawn: false },
      { attribution: "© openmaptiles", drawn: true },
    ]);
  });

  test("a layer draws inside its zoom range, from its minzoom up to below its maxzoom", () => {
    const zoned = styleOf(
      ["low", "high"],
      [lineOf("below", "low", { maxzoom: 12 }), lineOf("above", "high", { minzoom: 12 })],
    );

    expect(creditedSourcesOf(zoned, 11.5, byId).map(({ drawn }) => drawn)).toEqual([true, false]);
    expect(creditedSourcesOf(zoned, 12, byId).map(({ drawn }) => drawn)).toEqual([false, true]);
  });

  test("a zoom bound of 0 bounds nothing, as the renderer reads it", () => {
    const unbounded = styleOf(["any"], [lineOf("line", "any", { maxzoom: 0, minzoom: 0 })]);

    expect(creditedSourcesOf(unbounded, -1, byId)).toEqual([{ attribution: "© any", drawn: true }]);
    expect(creditedSourcesOf(unbounded, 22, byId)).toEqual([{ attribution: "© any", drawn: true }]);
  });

  test("a hidden layer draws nothing, and a visibility the renderer evaluates is read as drawing", () => {
    const hidden = styleOf(
      ["hidden", "evaluated"],
      [
        lineOf("hidden", "hidden", { layout: { visibility: "none" } }),
        lineOf("evaluated", "evaluated", {
          layout: { visibility: ["case", ["global-state", "on"], "visible", "none"] },
        }),
      ],
    );

    expect(creditedSourcesOf(hidden, 12, byId).map(({ drawn }) => drawn)).toEqual([false, true]);
  });

  test("the terrain's source draws whatever its layers do", () => {
    expect(creditedSourcesOf(styleOf(["dem"], [], "dem"), 12, byId)).toEqual([
      { attribution: "© dem", drawn: true },
    ]);
  });

  test("a map with no style loaded credits no source", () => {
    expect(creditedSourcesOf(undefined, 12, byId)).toEqual([]);
  });
});
