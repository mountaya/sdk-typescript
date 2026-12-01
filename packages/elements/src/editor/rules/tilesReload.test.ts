import { describe, expect, it, vi } from "vite-plus/test";

import type { TileSchema } from "@mountaya/client";

import { bustItineraryTileCache } from "./tilesReload.js";

/**
 * fakeMap returns a `getSource(id)` lookup that resolves the given record of
 * source-id → setTiles spy. An absent id resolves to undefined, matching the
 * MapLibre `Map.getSource` contract. The cast lands the partial shape on the
 * `Pick<MapLibreMap, "getSource">` slot the helper accepts.
 */
const fakeMap = (sources: Record<string, { setTiles: (urls: string[]) => void }>) =>
  ({
    getSource: (id: string) => sources[id],
  }) as unknown as Parameters<typeof bustItineraryTileCache>[0];

/**
 * itinerarySource builds a TileSource carrying its tile-url template list, the
 * input shape the helper reads to compose the busted urls.
 */
const itinerarySource = (id: string, tiles: string[]): TileSchema.TileSource =>
  ({
    id,
    layers: [],
    tiles,
    type: "vector",
    zoom_max: 14,
    zoom_min: 0,
  }) as unknown as TileSchema.TileSource;

/** firstUrls reads the single URL array a spy's first setTiles call received. */
const firstUrls = (setTiles: ReturnType<typeof vi.fn>): string[] =>
  (setTiles.mock.calls[0] as [string[]])[0];

/** occurrences counts how many times a `key=` param appears in a URL. */
const occurrences = (url: string, key: string): number => url.split(`${key}=`).length - 1;

describe("bustItineraryTileCache", () => {
  it("carries a change-feed token on the `revision` query param when one is given", () => {
    const setTiles = vi.fn();
    const sources = [
      itinerarySource("itineraries-src", ["https://tiles.test/v1/itineraries/{z}/{x}/{y}"]),
    ];
    const map = fakeMap({ "itineraries-src": { setTiles } });

    bustItineraryTileCache(map, sources, "1700000000042-0");

    expect(setTiles).toHaveBeenCalledWith([
      "https://tiles.test/v1/itineraries/{z}/{x}/{y}?revision=1700000000042-0",
    ]);
  });

  it("falls back to a wall-clock `_t` token when no change-feed token is given", () => {
    vi.spyOn(Date, "now").mockReturnValue(1_700_000_000_000);
    const setTiles = vi.fn();
    const sources = [
      itinerarySource("itineraries-src", ["https://tiles.test/v1/itineraries/{z}/{x}/{y}"]),
    ];
    const map = fakeMap({ "itineraries-src": { setTiles } });

    bustItineraryTileCache(map, sources);

    expect(setTiles).toHaveBeenCalledWith([
      "https://tiles.test/v1/itineraries/{z}/{x}/{y}?_t=1700000000000",
    ]);
  });

  it("reads the wall-clock token from the clock it is handed", () => {
    // The seam, and why it is one. The tests above pin `Date.now` with a spy, which works here
    // and works nowhere else: a second language has no `vi.spyOn`, and the token this produces
    // is part of the URL every peer resolves. A parameter makes the rule a function of its
    // arguments, so the same inputs give the same URL in any language and a conformance fixture
    // can state the pair.
    const setTiles = vi.fn();
    const sources = [
      itinerarySource("itineraries-src", ["https://tiles.test/v1/itineraries/{z}/{x}/{y}"]),
    ];
    const map = fakeMap({ "itineraries-src": { setTiles } });

    bustItineraryTileCache(map, sources, undefined, () => 4_242);

    expect(setTiles).toHaveBeenCalledWith([
      "https://tiles.test/v1/itineraries/{z}/{x}/{y}?_t=4242",
    ]);
  });

  it("ignores the clock entirely when a change-feed token is given", () => {
    // The branch the parameter must not reach. A revision-scoped bust is deterministic across
    // every peer BECAUSE it does not read a clock, and a seam threaded into the wrong arm would
    // make one peer's URL differ from another's for the same change.
    const setTiles = vi.fn();
    const sources = [
      itinerarySource("itineraries-src", ["https://tiles.test/v1/itineraries/{z}/{x}/{y}"]),
    ];
    const map = fakeMap({ "itineraries-src": { setTiles } });

    bustItineraryTileCache(map, sources, "9", () => {
      throw new Error("the clock was read for a revision-scoped bust");
    });

    expect(setTiles).toHaveBeenCalledWith([
      "https://tiles.test/v1/itineraries/{z}/{x}/{y}?revision=9",
    ]);
  });

  it("merges the token onto a URL that already carries a query string with `&`", () => {
    const setTiles = vi.fn();
    const sources = [
      itinerarySource("itineraries-src", [
        "https://tiles.test/v1/itineraries/{z}/{x}/{y}?signature=abc",
      ]),
    ];
    const map = fakeMap({ "itineraries-src": { setTiles } });

    bustItineraryTileCache(map, sources, "7");

    expect(setTiles).toHaveBeenCalledWith([
      "https://tiles.test/v1/itineraries/{z}/{x}/{y}?signature=abc&revision=7",
    ]);
  });

  it("replaces a prior `_t` token so a re-bust with no change-feed token does not stack params", () => {
    vi.spyOn(Date, "now").mockReturnValue(222);
    const setTiles = vi.fn();
    const sources = [
      itinerarySource("itineraries-src", ["https://tiles.test/v1/itineraries/{z}/{x}/{y}?_t=111"]),
    ];
    const map = fakeMap({ "itineraries-src": { setTiles } });

    bustItineraryTileCache(map, sources);

    const [url] = firstUrls(setTiles);
    expect(url).toBe("https://tiles.test/v1/itineraries/{z}/{x}/{y}?_t=222");
    expect(occurrences(url ?? "", "_t")).toBe(1);
  });

  it("strips a prior `_t` token when switching to a change-feed token, landing exactly one bust param", () => {
    const setTiles = vi.fn();
    const sources = [
      itinerarySource("itineraries-src", ["https://tiles.test/v1/itineraries/{z}/{x}/{y}?_t=999"]),
    ];
    const map = fakeMap({ "itineraries-src": { setTiles } });

    bustItineraryTileCache(map, sources, "5");

    const [url] = firstUrls(setTiles);
    // The wall-clock token is gone and only the change-feed token remains: the
    // URL must never carry both bust params.
    expect(url).toBe("https://tiles.test/v1/itineraries/{z}/{x}/{y}?revision=5");
    expect(url).not.toContain("_t=");
    expect(occurrences(url ?? "", "revision")).toBe(1);
  });

  it("replaces a prior `revision` param so advancing the token does not duplicate it", () => {
    const setTiles = vi.fn();
    const sources = [
      itinerarySource("itineraries-src", [
        "https://tiles.test/v1/itineraries/{z}/{x}/{y}?revision=5",
      ]),
    ];
    const map = fakeMap({ "itineraries-src": { setTiles } });

    bustItineraryTileCache(map, sources, "6");

    const [url] = firstUrls(setTiles);
    expect(url).toBe("https://tiles.test/v1/itineraries/{z}/{x}/{y}?revision=6");
    expect(occurrences(url ?? "", "revision")).toBe(1);
  });

  it("preserves a non-bust query param while replacing the bust param on a re-bust", () => {
    const setTiles = vi.fn();
    const sources = [
      itinerarySource("itineraries-src", [
        "https://tiles.test/v1/itineraries/{z}/{x}/{y}?key=abc&revision=1",
      ]),
    ];
    const map = fakeMap({ "itineraries-src": { setTiles } });

    bustItineraryTileCache(map, sources, "2");

    const [url] = firstUrls(setTiles);
    expect(url).toBe("https://tiles.test/v1/itineraries/{z}/{x}/{y}?key=abc&revision=2");
  });

  it("keeps the studio scope a catalog template carries through every bust", () => {
    // The layer catalog hands the itinerary and zone templates out carrying the
    // `organization_id` the map draws in, and the tile routes draw only that space.
    // A bust that dropped it would repaint the personal space in its place.
    const organizationId = "d5a83e17-92c6-4b0f-a7d3-1e6482f9c05b";
    const setTiles = vi.fn();
    const zonesSet = vi.fn();
    const sources = [
      itinerarySource("itineraries-src", [
        `https://tiles.test/v1/itineraries/{z}/{x}/{y}?organization_id=${organizationId}`,
      ]),
      itinerarySource("zones-src", [
        `https://tiles.test/v1/zones/{z}/{x}/{y}?organization_id=${organizationId}&_t=1`,
      ]),
    ];
    const map = fakeMap({ "itineraries-src": { setTiles }, "zones-src": { setTiles: zonesSet } });

    bustItineraryTileCache(map, sources, undefined, () => 2);
    bustItineraryTileCache(map, sources, "3");

    expect(setTiles.mock.calls).toEqual([
      [[`https://tiles.test/v1/itineraries/{z}/{x}/{y}?organization_id=${organizationId}&_t=2`]],
      [
        [
          `https://tiles.test/v1/itineraries/{z}/{x}/{y}?organization_id=${organizationId}&revision=3`,
        ],
      ],
    ]);
    expect(zonesSet.mock.calls).toEqual([
      [[`https://tiles.test/v1/zones/{z}/{x}/{y}?organization_id=${organizationId}&_t=2`]],
      [[`https://tiles.test/v1/zones/{z}/{x}/{y}?organization_id=${organizationId}&revision=3`]],
    ]);
  });

  it("calls setTiles once per source, each carrying its own URL templates", () => {
    const lineSet = vi.fn();
    const pointSet = vi.fn();
    const sources = [
      itinerarySource("itineraries-lines", ["https://tiles.test/v1/lines/{z}/{x}/{y}"]),
      itinerarySource("itineraries-points", ["https://tiles.test/v1/points/{z}/{x}/{y}"]),
    ];
    const map = fakeMap({
      "itineraries-lines": { setTiles: lineSet },
      "itineraries-points": { setTiles: pointSet },
    });

    bustItineraryTileCache(map, sources, "3");

    expect(lineSet).toHaveBeenCalledWith(["https://tiles.test/v1/lines/{z}/{x}/{y}?revision=3"]);
    expect(pointSet).toHaveBeenCalledWith(["https://tiles.test/v1/points/{z}/{x}/{y}?revision=3"]);
  });

  it("skips a source the style does not currently carry without throwing", () => {
    const setTiles = vi.fn();
    const sources = [
      itinerarySource("itineraries-src", ["https://tiles.test/v1/itineraries/{z}/{x}/{y}"]),
      itinerarySource("missing-overlay", ["https://tiles.test/v1/missing/{z}/{x}/{y}"]),
    ];
    const map = fakeMap({ "itineraries-src": { setTiles } });

    expect(() => bustItineraryTileCache(map, sources, "1")).not.toThrow();
    expect(setTiles).toHaveBeenCalledTimes(1);
  });

  it("skips a source whose entry exposes no setTiles function (a render-only seam)", () => {
    const sources = [itinerarySource("dem-src", ["https://tiles.test/v1/dem/{z}/{x}/{y}"])];
    const map = fakeMap({
      "dem-src": {} as unknown as { setTiles: (urls: string[]) => void },
    });

    expect(() => bustItineraryTileCache(map, sources, "1")).not.toThrow();
  });

  it("is a no-op on an empty source list", () => {
    const setTiles = vi.fn();
    const map = fakeMap({ "itineraries-src": { setTiles } });

    bustItineraryTileCache(map, [], "1");

    expect(setTiles).not.toHaveBeenCalled();
  });

  it("two successive token busts emit different URLs so MapLibre evicts its in-memory tile cache", () => {
    const setTiles = vi.fn();
    const sources = [
      itinerarySource("itineraries-src", ["https://tiles.test/v1/itineraries/{z}/{x}/{y}"]),
    ];
    const map = fakeMap({ "itineraries-src": { setTiles } });

    bustItineraryTileCache(map, sources, "1");
    bustItineraryTileCache(map, sources, "2");

    const firstCall = setTiles.mock.calls[0] as [string[]];
    const secondCall = setTiles.mock.calls[1] as [string[]];
    expect(firstCall[0]).not.toEqual(secondCall[0]);
    expect(firstCall[0][0]).toContain("?revision=1");
    expect(secondCall[0][0]).toContain("?revision=2");
  });
});
