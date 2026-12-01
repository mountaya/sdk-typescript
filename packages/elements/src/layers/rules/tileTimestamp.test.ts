import { describe, expect, test } from "vite-plus/test";

import type { RestSchema } from "@mountaya/client";

import { ENRICHMENT_CATEGORY_SLUG } from "./enrichment.js";
import { stampedSources, TIMESTAMP_PARAMETER, timestampedSources } from "./tileTimestamp.js";

type CategoryOverlays = RestSchema.CategoryOverlays;
type Overlay = RestSchema.Overlay;
type TileSource = RestSchema.TileSource;

/** A catalogue entry's names in no language, which the rule does not read. */
const noLocales: RestSchema.Locales = {
  de: null,
  en: null,
  es: null,
  fr: null,
  it: null,
  ja: null,
  zh: null,
};

/** tileSource builds a tile source carrying the given tile addresses. */
const tileSource = (id: string, tiles: string[]): TileSource => ({
  id,
  layers: [],
  tiles,
  type: "vector",
  zoom_max: 14,
  zoom_min: 0,
});

/** overlay builds a catalogue overlay whose time the server resolves where `server` says so. */
const overlay = (slug: string, sources: TileSource[], server = true): Overlay => ({
  capabilities: { client: { timestamp: !server }, server: { timestamp: server } },
  content_type: "application/x-protobuf",
  id: `overlay-${slug}`,
  locales: noLocales,
  slug,
  sources,
});

/** category groups overlays under a category slug. */
const category = (slug: string, children: Overlay[]): CategoryOverlays => ({
  children,
  id: `category-${slug}`,
  locales: noLocales,
  slug,
});

const instant = new Date("2026-01-01T12:00:00.000Z");

/** The stamp the instant writes into an address. */
const STAMP = "timestamp=2026-01-01T12%3A00%3A00.000Z";

/** catalogueOf answers a catalogue whose one classic overlay, `temperature`, draws `tiles`. */
const catalogueOf = (tiles: string[], server = true) => ({
  overlays: [
    category("weather", [overlay("temperature", [tileSource("temperature-src", tiles)], server)]),
  ],
});

/** stampedOne answers the one address `tile` is asked at for the instant. */
const stampedOne = (tile: string): string | undefined =>
  timestampedSources(catalogueOf([tile]), "temperature", instant)[0]?.tiles[0];

describe("timestampedSources", () => {
  test("stamps each address of each source of the selected overlay, placeholders intact", () => {
    const catalogue = {
      overlays: [
        category("conditions", [
          overlay("snow-depth", [
            tileSource("depth", ["https://t.test/a/{z}/{x}/{y}.png"]),
            tileSource("labels", ["https://t.test/b/{z}/{x}/{y}", "https://t.test/c/{z}/{x}/{y}"]),
          ]),
        ]),
      ],
    };

    expect(timestampedSources(catalogue, "snow-depth", instant)).toEqual([
      { sourceId: "depth", tiles: [`https://t.test/a/{z}/{x}/{y}.png?${STAMP}`] },
      {
        sourceId: "labels",
        tiles: [`https://t.test/b/{z}/{x}/{y}?${STAMP}`, `https://t.test/c/{z}/{x}/{y}?${STAMP}`],
      },
    ]);
  });

  test("writes the instant in UTC to the millisecond, whatever offset it was read with", () => {
    expect(TIMESTAMP_PARAMETER).toBe("timestamp");
    expect(
      timestampedSources(
        catalogueOf(["https://t.test/{z}"]),
        "temperature",
        new Date("2026-01-01T13:00+01:00"),
      )[0]?.tiles,
    ).toEqual([`https://t.test/{z}?${STAMP}`]);
  });

  test("replaces a timestamp an address carries where it stands, and drops a repeated one", () => {
    expect(stampedOne("https://t.test/{z}?key=pk_1&timestamp=2020-01-01T00%3A00%3A00Z")).toBe(
      `https://t.test/{z}?key=pk_1&${STAMP}`,
    );
    expect(stampedOne("https://t.test/{z}?timestamp=1&key=pk_1&timestamp=2")).toBe(
      `https://t.test/{z}?${STAMP}&key=pk_1`,
    );
  });

  test("reads a name spelled with escapes, or with no value, as the parameter", () => {
    expect(stampedOne("https://t.test/{z}?t%69mestamp=a&key=pk_1")).toBe(
      `https://t.test/{z}?${STAMP}&key=pk_1`,
    );
    expect(stampedOne("https://t.test/{z}?timestamp&key=pk_1")).toBe(
      `https://t.test/{z}?${STAMP}&key=pk_1`,
    );
  });

  test("keeps a name in other letters, one that does not decode, or one that only ends in it", () => {
    expect(stampedOne("https://t.test/{z}?Timestamp=a")).toBe(
      `https://t.test/{z}?Timestamp=a&${STAMP}`,
    );
    expect(stampedOne("https://t.test/{z}?%zz=1")).toBe(`https://t.test/{z}?%zz=1&${STAMP}`);
    expect(stampedOne("https://t.test/{z}?mytimestamp=1")).toBe(
      `https://t.test/{z}?mytimestamp=1&${STAMP}`,
    );
  });

  test("drops every empty pair and keeps every other part byte for byte", () => {
    expect(stampedOne("https://t.test/{z}?&key=pk_1&&flag&")).toBe(
      `https://t.test/{z}?key=pk_1&flag&${STAMP}`,
    );
    expect(
      stampedOne("https://t.test/{z}?sig=a%25b&q=one%20two&plus=a+b&brace=%7Bz%7D&empty=#frag"),
    ).toBe(`https://t.test/{z}?sig=a%25b&q=one%20two&plus=a+b&brace=%7Bz%7D&empty=&${STAMP}#frag`);
  });

  test("keeps an address with no scheme as it is", () => {
    expect(stampedOne("/v1/overlays/{z}/{x}/{y}?key=pk_1")).toBe(
      "/v1/overlays/{z}/{x}/{y}?key=pk_1",
    );
    expect(stampedOne("not a url")).toBe("not a url");
    // A scheme is a letter, then letters, digits, `+`, `-` or `.`.
    expect(stampedOne("tiles+v1://host/{z}")).toBe(`tiles+v1://host/{z}?${STAMP}`);
    expect(stampedOne("1tiles://host/{z}")).toBe("1tiles://host/{z}");
  });

  test("asks nothing of an overlay whose time the server does not resolve", () => {
    expect(
      timestampedSources(catalogueOf(["https://t.test/{z}"], false), "temperature", instant),
    ).toEqual([]);
  });

  test("asks nothing with no overlay selected, or one no classic category holds", () => {
    const catalogue = catalogueOf(["https://t.test/{z}"]);

    expect(timestampedSources(catalogue, null, instant)).toEqual([]);
    expect(timestampedSources(catalogue, "wind", instant)).toEqual([]);
  });

  test("never stamps an enrichment, whatever the server resolves of it", () => {
    const catalogue = {
      overlays: [
        ...catalogueOf(["https://t.test/{z}"]).overlays,
        category(ENRICHMENT_CATEGORY_SLUG, [
          overlay("radar", [tileSource("radar", ["https://t.test/r"])]),
        ]),
      ],
    };

    expect(timestampedSources(catalogue, "radar", instant)).toEqual([]);
  });

  test("asks nothing for an instant that names no moment", () => {
    expect(
      timestampedSources(catalogueOf(["https://t.test/{z}"]), "temperature", new Date("tomorrow")),
    ).toEqual([]);
  });
});

describe("stampedSources", () => {
  test("stamps the overlay it is handed, and nothing the server does not resolve", () => {
    const sources = [tileSource("temperature-src", ["https://t.test/{z}"])];

    expect(stampedSources(overlay("temperature", sources), instant)).toEqual([
      { sourceId: "temperature-src", tiles: [`https://t.test/{z}?${STAMP}`] },
    ]);
    expect(stampedSources(overlay("temperature", sources, false), instant)).toEqual([]);
  });
});
