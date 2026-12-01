// @vitest-environment happy-dom

import type { Map as MapLibreMap } from "maplibre-gl";
import { expect, test, vi } from "vite-plus/test";

import { MARKER_SPRITE_PX } from "../../compose/rules/markerSprite.js";
import { ROAD_ACCESS_KINDS } from "../../data/rules/roadAccess.js";
import { ZONE_LEVELS } from "../../data/rules/zones.js";
import { describeWaypointSvg } from "../../editing/rules/waypointCursor.js";
import { lucideIconProvider } from "../../icons/rules/lucideMarkers.gen.js";
import {
  createIconProvider,
  isDrawableStrokeWidth,
  isDrawableViewBox,
} from "../../icons/rules/provider.js";
import { WAYPOINT_GLYPHS } from "../../icons/rules/waypoints.js";
import { poiCategoryStyles } from "../../layers/rules/pois.js";
import { zoneLevelColors } from "../../layers/rules/zones.js";
import { roadAccessColors } from "../../style/rules/roadAccessColors.js";
import { roadAccessIconImageId } from "../../style/rules/roadAccessLine.js";
import {
  DIRECTION_ARROW_IMAGE_ID,
  hasMarkerIconPath,
  loadDirectionArrowIcon,
  loadMissingIcon,
  loadPoiIcon,
  loadRoadAccessIcons,
  loadWaypointIcon,
  loadZoneClockIcon,
  loadZoneStripeIcons,
  prebakeMarkerIcons,
  refuseUndrawableProvider,
  schedulePrebakeMarkerIcons,
} from "./icons.js";

/**
 * fakeIconMap returns a minimal map stub exposing only the image registry methods
 * the icon loader touches, plus the hasImage result the test wants to simulate. No
 * canvas is constructed: every assertion stays on the synchronous prefix/glyph
 * matching, short of the rasterization branch (which a browser, not the test
 * runtime, provides).
 */
const fakeIconMap = (hasImage: boolean) => {
  const calls = {
    addImage: vi.fn(),
    hasImage: vi.fn(() => hasImage),
    triggerRepaint: vi.fn(),
  };

  return { calls, map: calls as unknown as MapLibreMap };
};

/**
 * registryMap is a richer image-registry stub: hasImage reads from the same
 * set addImage writes to, so a sequence of `addImage` → `hasImage` reads the
 * just-added id back. The prebake assertions count on this because they prove
 * every bounded-vocabulary id lands on the registry.
 */
const registryMap = () => {
  const images = new Set<string>();

  return {
    images,
    map: {
      addImage: vi.fn((id: string) => {
        images.add(id);
      }),
      hasImage: vi.fn((id: string) => images.has(id)),
      triggerRepaint: vi.fn(),
    } as unknown as MapLibreMap,
  };
};

test("loadMissingIcon ignores an image id that carries no marker prefix", () => {
  const { calls, map } = fakeIconMap(false);

  loadMissingIcon(map, "some-basemap-sprite", lucideIconProvider);

  expect(calls.hasImage).not.toHaveBeenCalled();
  expect(calls.addImage).not.toHaveBeenCalled();
});

test("loadMissingIcon ignores a marker id whose glyph is outside the known set", () => {
  const { calls, map } = fakeIconMap(false);

  loadMissingIcon(map, "section-icon-unknown-1c7ed6", lucideIconProvider);

  expect(calls.hasImage).not.toHaveBeenCalled();
  expect(calls.addImage).not.toHaveBeenCalled();
});

test("loadMissingIcon skips generation when the sprite is already registered", () => {
  const { calls, map } = fakeIconMap(true);

  // The waypoint prefix and glyph both match, but the sprite is already present, so
  // the loader short-circuits before rasterizing: no addImage.
  loadMissingIcon(map, "section-icon-mountain-1c7ed6", lucideIconProvider);

  expect(calls.hasImage).toHaveBeenCalledWith("section-icon-mountain-1c7ed6");
  expect(calls.addImage).not.toHaveBeenCalled();
});

/**
 * WAYPOINT_ICONS is every WaypointIcon enum value the backend tile-overlay contract
 * emits, read off the published schema.
 *
 * `WAYPOINT_GLYPHS` is the vocabulary itself (the tuple `@mountaya/studio` builds
 * `waypointIconSchema` out of), so the list cannot fall behind the contract. A hand-written
 * tuple under `satisfies readonly WaypointIcon[]` would not hold it: that constraint rejects
 * an entry that is NOT a WaypointIcon and says nothing about the ones missing.
 */
const WAYPOINT_ICONS = WAYPOINT_GLYPHS;

/**
 * DEFAULT_WAYPOINT_PALETTE mirrors the closed segment / waypoint color set the
 * prebake walks in icons.ts (the Mantine 6-shade rainbow plus the waypoint
 * default color). Held here too so the test asserts the prebake registers every
 * {WaypointIcon × default color} pair without reaching into icons.ts internals:
 * if either list drifts, the count assertion below catches the drift at the
 * bounded-vocabulary boundary.
 */
const DEFAULT_WAYPOINT_PALETTE = [
  "#fa5252",
  "#e64980",
  "#be4bdb",
  "#7950f2",
  "#4c6ef5",
  "#228be6",
  "#15aabf",
  "#12b886",
  "#40c057",
  "#82c91e",
  "#fab005",
  "#fd7e14",
  "#3b82f6",
] as const;

test("every WaypointIcon enum value resolves to a registered marker glyph", () => {
  // The tile contract emits `section-icon-{icon}-{hex}` image ids; the
  // missing-image resolver answers them by looking up the icon name in the
  // glyph registry. A missing entry would surface as a blank marker the first
  // time the user lands on an itinerary that carries that icon, caught here
  // at the package contract boundary instead.
  const missing = WAYPOINT_ICONS.filter((icon) => !hasMarkerIconPath(icon, lucideIconProvider));

  expect(missing, `missing glyph paths for waypoint icons: ${missing.join(", ")}`).toEqual([]);
});

/**
 * stubImageDecodeAndCanvas stubs `HTMLImageElement.prototype.decode` so the test environment
 * (jsdom / happy-dom: neither carries a real image decoder) resolves the
 * rasterization await without throwing. The mock returns a sentinel ImageData
 * shape the canvas mock then reads back. Called per-test inside a try/finally
 * (or via afterEach) so it never leaks between tests.
 */
const stubImageDecodeAndCanvas = () => {
  const decode = vi
    .spyOn(HTMLImageElement.prototype, "decode")
    .mockImplementation(() => Promise.resolve());

  // Stub the 2D context so getImageData returns a fixed pixel block. The
  // prebake never reads the pixels; it only forwards the ImageData to
  // addImage, so a zeroed Uint8ClampedArray is enough.
  const getContext = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
    () =>
      ({
        drawImage: () => {},
        getImageData: () => ({
          colorSpace: "srgb" as const,
          data: new Uint8ClampedArray(48 * 48 * 4),
          height: 48,
          width: 48,
        }),
      }) as unknown as CanvasRenderingContext2D,
  );

  return () => {
    decode.mockRestore();
    getContext.mockRestore();
  };
};

test("prebakeMarkerIcons registers every WaypointIcon × default-palette pair plus every poiCategoryStyles entry", async () => {
  const restore = stubImageDecodeAndCanvas();
  try {
    const { images, map } = registryMap();

    await prebakeMarkerIcons(map, lucideIconProvider);

    // Every waypoint id is `section-icon-{icon}-{hex}` with the hex lower-cased
    // and stripped of the `#`. The expected count is the cross product of the
    // enum and the palette.
    const expectedWaypointIds = WAYPOINT_ICONS.flatMap((icon) =>
      DEFAULT_WAYPOINT_PALETTE.map(
        (color) => `section-icon-${icon}-${color.slice(1).toLowerCase()}`,
      ),
    );

    for (const id of expectedWaypointIds) {
      expect(images.has(id), `prebake missed waypoint id ${id}`).toBe(true);
    }

    // Every POI style is registered once at its canonical color, so the id is
    // `poi-icon-{icon}-{hex}` for each PoiCategoryStyle entry.
    const expectedPoiIds = Object.values(poiCategoryStyles).map(
      (style) => `poi-icon-${style.icon}-${style.color.slice(1).toLowerCase()}`,
    );

    for (const id of expectedPoiIds) {
      expect(images.has(id), `prebake missed POI id ${id}`).toBe(true);
    }
  } finally {
    restore();
  }
});

test("prebakeMarkerIcons replay after setStyle re-registers every sprite without re-rasterizing", async () => {
  const restore = stubImageDecodeAndCanvas();
  try {
    // First prebake on a fresh map: every id is rasterized, the bitmap cache is
    // warmed, and the registry fills up.
    const first = registryMap();
    await prebakeMarkerIcons(first.map, lucideIconProvider);

    const initialDecodes = (
      HTMLImageElement.prototype.decode as unknown as ReturnType<typeof vi.fn>
    ).mock.calls.length;

    // Simulate the setStyle replay: a fresh map (the style swap discards the
    // image registry, so hasImage reports false for every id again) on the
    // same module-level cache. The prebake re-runs every registration; the
    // cache hit means the canvas decode is NOT called a second time per id.
    const second = registryMap();
    await prebakeMarkerIcons(second.map, lucideIconProvider);

    const replayDecodes =
      (HTMLImageElement.prototype.decode as unknown as ReturnType<typeof vi.fn>).mock.calls.length -
      initialDecodes;

    // The replay rasterizes nothing: every id sits in the hot cache.
    expect(replayDecodes).toBe(0);

    // Every id is on the second map's registry, proving the replay is complete.
    const expectedWaypointId = `section-icon-camping-${DEFAULT_WAYPOINT_PALETTE[0].slice(1).toLowerCase()}`;
    expect(second.images.has(expectedWaypointId)).toBe(true);

    const aPoiStyle = Object.values(poiCategoryStyles)[0];
    if (aPoiStyle) {
      expect(
        second.images.has(`poi-icon-${aPoiStyle.icon}-${aPoiStyle.color.slice(1).toLowerCase()}`),
      ).toBe(true);
    }
  } finally {
    restore();
  }
});

test("loadMissingIcon short-circuits to addImage when the prebake has warmed the cache", async () => {
  const restore = stubImageDecodeAndCanvas();
  try {
    // Warm the cache through a prebake on one map: the bitmap cache is now
    // hot for every bounded-vocabulary id.
    const warm = registryMap();
    await prebakeMarkerIcons(warm.map, lucideIconProvider);

    const decodesAfterPrebake = (
      HTMLImageElement.prototype.decode as unknown as ReturnType<typeof vi.fn>
    ).mock.calls.length;

    // A fresh map (the registry-image set is empty again, mimicking a setStyle
    // wipe) is asked by the missing-image resolver for a prebaked id. loadMissingIcon
    // must hit the hot cache and addImage synchronously: no fresh decode.
    const fresh = registryMap();
    const campingId = `section-icon-camping-${DEFAULT_WAYPOINT_PALETTE[0].slice(1).toLowerCase()}`;

    // The answer settles once the id is on the fresh registry, and no new decode was issued.
    await loadMissingIcon(fresh.map, campingId, lucideIconProvider);

    const newDecodes =
      (HTMLImageElement.prototype.decode as unknown as ReturnType<typeof vi.fn>).mock.calls.length -
      decodesAfterPrebake;

    expect(newDecodes).toBe(0);
    expect(fresh.images.has(campingId)).toBe(true);
  } finally {
    restore();
  }
});

test("loadMissingIcon resolves once a sprite it had to rasterize is registered", async () => {
  const restore = stubImageDecodeAndCanvas();
  try {
    const { images, map } = registryMap();
    // A waypoint color outside the prebaked palette, so nothing warm answers it: the sprite is
    // rasterized on demand, and a caller awaiting the answer (MapLibre's missing-image
    // resolver, before it lays the marker out) needs it registered by the time it settles.
    const imageId = "section-icon-hut-e8590c";

    await loadMissingIcon(map, imageId, lucideIconProvider);

    expect(images.has(imageId)).toBe(true);
  } finally {
    restore();
  }
});

test("loadMissingIcon resolves rather than rejecting when the sprite cannot be drawn", async () => {
  // No 2D context to draw into: the sprite stays missing, which MapLibre reports on its own,
  // and the answer still settles so the map is not left waiting on it.
  const getContext = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  const decode = vi
    .spyOn(HTMLImageElement.prototype, "decode")
    .mockImplementation(() => Promise.resolve());
  try {
    const { images, map } = registryMap();

    await expect(
      loadMissingIcon(map, "section-icon-hut-a61e4d", lucideIconProvider),
    ).resolves.toBeUndefined();
    expect(images.has("section-icon-hut-a61e4d")).toBe(false);
  } finally {
    decode.mockRestore();
    getContext.mockRestore();
  }
});

/**
 * stubStripeCanvas stubs the 2D canvas context the stripe rasterizer strokes onto.
 * Unlike the marker rasterizer the stripe generator decodes no SVG (it draws
 * diagonal lines directly) so the stub only needs the path-stroking methods plus
 * getImageData returning a fixed pixel block (the generator forwards the ImageData
 * to addImage; it never reads the pixels back). Returns a restore that drops the
 * spy so it never leaks between tests.
 */
const stubStripeCanvas = () => {
  const getContext = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
    () =>
      ({
        beginPath: () => {},
        getImageData: () => ({
          colorSpace: "srgb" as const,
          data: new Uint8ClampedArray(16 * 16 * 4),
          height: 16,
          width: 16,
        }),
        lineCap: "butt",
        lineTo: () => {},
        lineWidth: 1,
        moveTo: () => {},
        stroke: () => {},
        strokeStyle: "",
      }) as unknown as CanvasRenderingContext2D,
  );

  return () => {
    getContext.mockRestore();
  };
};

test("loadZoneStripeIcons registers one stripe image per zone level under its zone-stripe-<level> id", () => {
  const restore = stubStripeCanvas();
  try {
    const { images, map } = registryMap();

    const ids = loadZoneStripeIcons(map);

    // Every level the palette knows resolves to a registered `zone-stripe-<level>`
    // image: the data-driven fill-pattern expression keys off exactly these ids.
    for (const level of Object.keys(zoneLevelColors)) {
      const id = `zone-stripe-${level}`;
      expect(ids, `loadZoneStripeIcons did not return ${id}`).toContain(id);
      expect(images.has(id), `stripe image ${id} not registered`).toBe(true);
    }

    // The returned id count matches the level count exactly: no stray ids, none
    // missing.
    expect(ids).toHaveLength(Object.keys(zoneLevelColors).length);
  } finally {
    restore();
  }
});

test("loadZoneStripeIcons is idempotent: a re-call with the images present adds nothing new", () => {
  const restore = stubStripeCanvas();
  try {
    const { map } = registryMap();
    const addImage = map.addImage as ReturnType<typeof vi.fn>;

    loadZoneStripeIcons(map);
    const afterFirst = addImage.mock.calls.length;

    // The second call sees every id already on the registry (hasImage true), so it
    // short-circuits before addImage: no double-add of the same stripe.
    loadZoneStripeIcons(map);
    expect(addImage.mock.calls.length).toBe(afterFirst);
  } finally {
    restore();
  }
});

test("loadZoneStripeIcons replay after a setStyle wipe re-registers every stripe off the warm cache", () => {
  const restore = stubStripeCanvas();
  try {
    // First registration warms the module-level stripe cache.
    const first = registryMap();
    loadZoneStripeIcons(first.map);

    // A fresh map (the style swap discards the image registry, so hasImage reports
    // false again) re-runs the registration off the warm cache: every id lands on
    // the new registry.
    const second = registryMap();
    const ids = loadZoneStripeIcons(second.map);

    for (const id of ids) {
      expect(second.images.has(id), `replay missed stripe ${id}`).toBe(true);
    }
  } finally {
    restore();
  }
});

test("loadMissingIcon registers the stripe pattern for a zone-stripe-<level> id", () => {
  const restore = stubStripeCanvas();
  try {
    const { images, map } = registryMap();

    // A missing image for a known-level stripe id is answered: the pattern is
    // rasterized and registered, then a repaint is triggered so it draws.
    loadMissingIcon(map, "zone-stripe-warning", lucideIconProvider);

    expect(images.has("zone-stripe-warning")).toBe(true);
    expect((map.triggerRepaint as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThan(0);
  } finally {
    restore();
  }
});

test("loadMissingIcon ignores a zone-stripe id whose level is outside the known set", () => {
  const restore = stubStripeCanvas();
  try {
    const { calls, map } = fakeIconMap(false);

    // The prefix matches but the trailing level is unknown, so the guard rejects it
    // before rasterizing: no addImage against an undefined color.
    loadMissingIcon(map, "zone-stripe-bogus", lucideIconProvider);

    expect(calls.addImage).not.toHaveBeenCalled();
  } finally {
    restore();
  }
});

/**
 * stubArrowCanvas stubs the 2D canvas context the direction-chevron rasterizer
 * strokes onto. Like the stripe rasterizer it decodes no SVG (it strokes the halo +
 * white chevron directly) so the stub provides the path-stroking methods plus
 * getImageData returning a fixed pixel block (the rasterizer forwards the ImageData
 * to addImage; it never reads the pixels back). Returns a restore that drops the spy.
 */
const stubArrowCanvas = () => {
  const getContext = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
    () =>
      ({
        beginPath: () => {},
        getImageData: () => ({
          colorSpace: "srgb" as const,
          data: new Uint8ClampedArray(28 * 28 * 4),
          height: 28,
          width: 28,
        }),
        lineCap: "butt",
        lineJoin: "miter",
        lineTo: () => {},
        lineWidth: 1,
        moveTo: () => {},
        stroke: () => {},
        strokeStyle: "",
      }) as unknown as CanvasRenderingContext2D,
  );

  return () => {
    getContext.mockRestore();
  };
};

test("loadDirectionArrowIcon registers the chevron sprite and resolves its fixed id", () => {
  const restore = stubArrowCanvas();
  try {
    const { images, map } = registryMap();

    const id = loadDirectionArrowIcon(map);

    // The warm path resolves the fixed id and registers the sprite under it, so the
    // first paint of a direction chevron layer finds it present.
    expect(id).toBe(DIRECTION_ARROW_IMAGE_ID);
    expect(images.has(DIRECTION_ARROW_IMAGE_ID)).toBe(true);
  } finally {
    restore();
  }
});

test("loadDirectionArrowIcon is idempotent: a re-call with the image present adds nothing new", () => {
  const restore = stubArrowCanvas();
  try {
    const { map } = registryMap();
    const addImage = map.addImage as ReturnType<typeof vi.fn>;

    loadDirectionArrowIcon(map);
    const afterFirst = addImage.mock.calls.length;

    // The second call sees the id already on the registry (hasImage true), so it
    // short-circuits before addImage: no double-add of the chevron.
    loadDirectionArrowIcon(map);
    expect(addImage.mock.calls.length).toBe(afterFirst);
  } finally {
    restore();
  }
});

test("loadMissingIcon answers the direction chevron id by exact match", () => {
  const restore = stubArrowCanvas();
  try {
    const { images, map } = registryMap();

    // A missing image for the fixed direction id is answered ahead of the marker
    // prefix scan: the chevron is rasterized, registered, and a repaint triggered.
    loadMissingIcon(map, DIRECTION_ARROW_IMAGE_ID, lucideIconProvider);

    expect(images.has(DIRECTION_ARROW_IMAGE_ID)).toBe(true);
    expect((map.triggerRepaint as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThan(0);
  } finally {
    restore();
  }
});

/** The head of the address a sprite's document is handed to the image decoder under. */
const SPRITE_DATA_URL_HEAD = "data:image/svg+xml;charset=utf-8,";

/**
 * captureSpriteDocuments stubs the image decoder and the canvas as {@link stubImageDecodeAndCanvas}
 * does, and keeps the SVG document of every sprite handed to the decoder, in order.
 */
const captureSpriteDocuments = () => {
  const documents: string[] = [];
  const decode = vi.spyOn(HTMLImageElement.prototype, "decode").mockImplementation(function (
    this: HTMLImageElement,
  ) {
    documents.push(decodeURIComponent(this.src.slice(SPRITE_DATA_URL_HEAD.length)));

    return Promise.resolve();
  });
  const getContext = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
    () =>
      ({
        drawImage: () => {},
        getImageData: () => ({
          colorSpace: "srgb" as const,
          data: new Uint8ClampedArray(48 * 48 * 4),
          height: 48,
          width: 48,
        }),
      }) as unknown as CanvasRenderingContext2D,
  );

  return {
    documents,
    restore: () => {
      decode.mockRestore();
      getContext.mockRestore();
    },
  };
};

/** glyphGroupOf reads the group a sprite's document wraps its glyph in. */
const glyphGroupOf = (svg: string): Element => {
  const group = new DOMParser().parseFromString(svg, "image/svg+xml").querySelector("g");
  if (!group) {
    throw new Error(`the sprite document holds no glyph group: ${svg}`);
  }

  return group;
};

test("a sprite of the bundled set is stroked at the set's width and never filled", async () => {
  const { documents, restore } = captureSpriteDocuments();
  try {
    const { map } = registryMap();
    const poi = Object.values(poiCategoryStyles)[0];
    if (!poi) {
      throw new Error("the POI vocabulary holds no category");
    }

    await loadWaypointIcon(map, "camping", "#0b7285", lucideIconProvider);
    await loadPoiIcon(map, poi.icon, "#0b7286", lucideIconProvider);
    await loadZoneClockIcon(map, lucideIconProvider);

    expect(documents).toHaveLength(3);
    for (const svg of documents) {
      const glyph = glyphGroupOf(svg);

      // Lucide's shapes are open outlines: filled, the tent is a triangle and the clock a disc.
      expect(glyph.getAttribute("fill")).toBe("none");
      expect(glyph.getAttribute("stroke")).toBe("currentColor");
      expect(glyph.getAttribute("color")).toBe("#ffffff");
      expect(glyph.getAttribute("stroke-width")).toBe(String(lucideIconProvider.strokeWidth));
    }
  } finally {
    restore();
  }
});

test("a sprite reads its provider's paint, stroke width and view box", async () => {
  const { documents, restore } = captureSpriteDocuments();
  try {
    const markup = { tent: '<path d="M2 20 12 4l10 16z"/>' };
    const filled = createIconProvider({ markup, name: "filled", paint: "fill" });
    const stroked = createIconProvider({
      markup,
      name: "stroked",
      paint: "stroke",
      strokeWidth: 3,
      viewBox: 48,
    });

    await loadWaypointIcon(registryMap().map, "tent", "#5f3dc4", filled);
    await loadWaypointIcon(registryMap().map, "tent", "#5f3dc5", stroked);

    const [filledSvg, strokedSvg] = documents;
    if (filledSvg === undefined || strokedSvg === undefined) {
      throw new Error("a sprite was not handed to the decoder");
    }

    const filledGlyph = glyphGroupOf(filledSvg);
    expect(filledGlyph.getAttribute("fill")).toBe("currentColor");
    expect(filledGlyph.getAttribute("stroke")).toBe("none");
    // A 24 unit box is drawn at its own size in the 24 pixel square at the sprite's centre.
    expect(filledGlyph.getAttribute("transform")).toBe("translate(12 12) scale(1)");

    const strokedGlyph = glyphGroupOf(strokedSvg);
    expect(strokedGlyph.getAttribute("fill")).toBe("none");
    expect(strokedGlyph.getAttribute("stroke")).toBe("currentColor");
    expect(strokedGlyph.getAttribute("stroke-width")).toBe("3");
    // A 48 unit box is fitted to the same square, at half its size.
    expect(strokedGlyph.getAttribute("transform")).toBe("translate(12 12) scale(0.5)");
  } finally {
    restore();
  }
});

test.each([16, 24, 48])(
  "the cursor that previews a marker fits a glyph drawn on a %s unit grid where the sprite fits it",
  async (viewBox) => {
    const { documents, restore } = captureSpriteDocuments();
    try {
      const provider = createIconProvider({
        markup: { tent: '<path d="M2 20 12 4l10 16z"/>' },
        name: `grid-${String(viewBox)}`,
        paint: "stroke",
        viewBox,
      });

      await loadWaypointIcon(registryMap().map, "tent", "#5f3dc4", provider);
      const [sprite] = documents;
      if (sprite === undefined) {
        throw new Error("a sprite was not handed to the decoder");
      }

      const cursor = describeWaypointSvg({
        color: "#5f3dc4",
        icon: "tent",
        provider,
        size: MARKER_SPRITE_PX,
      });
      const cursorGlyph = cursor.children?.find((node) => node.tag === "g");

      expect(cursorGlyph?.attributes.transform).toBe(
        glyphGroupOf(sprite).getAttribute("transform"),
      );
    } finally {
      restore();
    }
  },
);

test("a renderer refuses a glyph set by the bounds createIconProvider holds one to", () => {
  const handed = (viewBox: number, strokeWidth: number, paint: "fill" | "stroke") => ({
    ...lucideIconProvider,
    paint,
    strokeWidth,
    viewBox,
  });

  for (const paint of ["fill", "stroke"] as const) {
    for (const value of [-1, 0, 0.5, 2, Number.NaN, Number.POSITIVE_INFINITY]) {
      const byViewBox = (): void => refuseUndrawableProvider("probe", handed(value, 2, paint));
      const byStrokeWidth = (): void => refuseUndrawableProvider("probe", handed(24, value, paint));

      if (isDrawableViewBox(value)) {
        expect(byViewBox).not.toThrow();
      } else {
        expect(byViewBox).toThrow(`probe: icons.viewBox is ${String(value)}`);
      }

      if (isDrawableStrokeWidth(value, paint)) {
        expect(byStrokeWidth).not.toThrow();
      } else {
        expect(byStrokeWidth).toThrow(`probe: icons.strokeWidth is ${String(value)}`);
      }
    }
  }
});

test("a colour is written into the sprite's document as the value of one attribute, whatever it holds", async () => {
  const { documents, restore } = captureSpriteDocuments();
  try {
    const hostile = '#1c7ed6" onload="x" data-more="<y>&';

    await loadWaypointIcon(registryMap().map, "hut", hostile, lucideIconProvider);

    const [sprite] = documents;
    if (sprite === undefined) {
      throw new Error("a sprite was not handed to the decoder");
    }

    const parsed = new DOMParser().parseFromString(sprite, "image/svg+xml");
    const disc = parsed.querySelector("circle");

    // The document still parses, and the disc carries the colour as given and nothing more.
    expect(parsed.querySelector("parsererror")).toBeNull();
    expect(disc?.getAttribute("fill")).toBe(hostile);
    expect(disc?.getAttributeNames().sort()).toEqual(
      ["cx", "cy", "fill", "r", "stroke", "stroke-width"].sort(),
    );
  } finally {
    restore();
  }
});

test.each([
  ["a tail that is no hex colour", "section-icon-hut-zzzzzz"],
  ["a tail that would close the attribute it is written in", 'section-icon-hut-"/><a>'],
  ["a colour with no separator before it", "section-icon-hut1c7ed6"],
  ["a colour and no glyph name", "section-icon--1c7ed6"],
  ["a POI id whose tail is no hex colour", "poi-icon-camping-nothex"],
])("loadMissingIcon draws no sprite for a marker id with %s", async (_label, imageId) => {
  const { documents, restore } = captureSpriteDocuments();
  try {
    const { images, map } = registryMap();

    await loadMissingIcon(map, imageId, lucideIconProvider);

    // The id is not the contract's, so it is left to the renderer's own handling: no document
    // is handed to the decoder and nothing is registered.
    expect(documents).toEqual([]);
    expect(images.size).toBe(0);
  } finally {
    restore();
  }
});

test("loadMissingIcon reads a marker id's colour whichever case its hex is written in", async () => {
  const { documents, restore } = captureSpriteDocuments();
  try {
    const { images, map } = registryMap();

    await loadMissingIcon(map, "section-icon-hut-1C7ED6", lucideIconProvider);

    expect(images.has("section-icon-hut-1C7ED6")).toBe(true);
    expect(documents[0]).toContain('fill="#1C7ED6"');
  } finally {
    restore();
  }
});

test("a shape that paints itself with the current colour is drawn in the glyph's white", async () => {
  const { documents, restore } = captureSpriteDocuments();
  try {
    const dotted = createIconProvider({
      markup: { dot: '<circle cx="12" cy="12" r="1" fill="currentColor"/>' },
      name: "dotted",
      paint: "stroke",
    });

    await loadWaypointIcon(registryMap().map, "dot", "#5f3dc6", dotted);

    const [svg] = documents;
    if (svg === undefined) {
      throw new Error("the sprite was not handed to the decoder");
    }

    expect(glyphGroupOf(svg).getAttribute("color")).toBe("#ffffff");
  } finally {
    restore();
  }
});

test("a sprite builds its glyph from the parsed shapes, never from the markup as handed over", async () => {
  const { documents, restore } = captureSpriteDocuments();
  try {
    const hostile = createIconProvider({
      markup: {
        flag: '<script>alert(1)</script><path d="M4 4h16" onload="alert(2)" style="x"/><image href="y"/>',
      },
      name: "hostile",
      paint: "stroke",
    });

    await loadWaypointIcon(registryMap().map, "flag", "#5f3dc7", hostile);

    const [svg] = documents;
    if (svg === undefined) {
      throw new Error("the sprite was not handed to the decoder");
    }

    const shapes = [...glyphGroupOf(svg).children];
    expect(shapes.map((shape) => shape.tagName)).toEqual(["path"]);
    expect(shapes[0]?.getAttributeNames()).toEqual(["d"]);
    expect(svg).not.toContain("script");
    expect(svg).not.toContain("onload");
  } finally {
    restore();
  }
});

test("a fill set strokes a shape that asks for a stroke at the set's width, with round ends", async () => {
  const { documents, restore } = captureSpriteDocuments();
  try {
    const filled = createIconProvider({
      markup: { dot: '<path d="M12 12h.01" fill="none" stroke="currentColor"/>' },
      name: "filled-with-a-stroked-dot",
      paint: "fill",
      strokeWidth: 2.5,
    });

    await loadWaypointIcon(registryMap().map, "dot", "#5f3dc8", filled);

    const [svg] = documents;
    if (svg === undefined) {
      throw new Error("the sprite was not handed to the decoder");
    }

    // A stroke a hundredth of a unit long is a dot only with round caps: with SVG's own width of
    // 1 and butt caps it is nothing.
    const glyph = glyphGroupOf(svg);
    expect(glyph.getAttribute("stroke-width")).toBe("2.5");
    expect(glyph.getAttribute("stroke-linecap")).toBe("round");
    expect(glyph.getAttribute("stroke-linejoin")).toBe("round");
    expect(glyph.querySelector("path")?.getAttribute("stroke")).toBe("currentColor");
  } finally {
    restore();
  }
});

/** A map whose image registry throws on every read and write, as a removed map's does. */
const removedMap = (): MapLibreMap =>
  ({
    addImage: () => {
      throw new TypeError("Cannot read properties of undefined (reading 'addImage')");
    },
    hasImage: () => {
      throw new TypeError("Cannot read properties of undefined (reading 'getImage')");
    },
    triggerRepaint: () => {},
  }) as unknown as MapLibreMap;

test("loadWaypointIcon resolves its id when the glyph cannot be decoded", async () => {
  const decode = vi
    .spyOn(HTMLImageElement.prototype, "decode")
    .mockImplementation(() =>
      Promise.reject(new DOMException("The source image cannot be decoded.")),
    );
  try {
    const { images, map } = registryMap();

    await expect(loadWaypointIcon(map, "hut", "#2b8a3e", lucideIconProvider)).resolves.toBe(
      "section-icon-hut-2b8a3e",
    );
    expect(images.has("section-icon-hut-2b8a3e")).toBe(false);
  } finally {
    decode.mockRestore();
  }
});

test("loadPoiIcon resolves its id when the canvas has no 2D context", async () => {
  const getContext = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  const decode = vi
    .spyOn(HTMLImageElement.prototype, "decode")
    .mockImplementation(() => Promise.resolve());
  try {
    const { images, map } = registryMap();

    await expect(loadPoiIcon(map, "camping", "#2B8A3F", lucideIconProvider)).resolves.toBe(
      "poi-icon-camping-2b8a3f",
    );
    expect(images.has("poi-icon-camping-2b8a3f")).toBe(false);
  } finally {
    decode.mockRestore();
    getContext.mockRestore();
  }
});

test("loadWaypointIcon resolves its id when the map is removed while the glyph decodes", async () => {
  const restore = stubImageDecodeAndCanvas();
  try {
    // The registry answers until the decode is asked for, then throws as a removed map's does.
    let removed = false;
    const hasImage = vi.fn(() => {
      if (removed) {
        throw new TypeError("Cannot read properties of undefined (reading 'getImage')");
      }

      return false;
    });
    const addImage = vi.fn();
    const map = { addImage, hasImage } as unknown as MapLibreMap;
    vi.spyOn(HTMLImageElement.prototype, "decode").mockImplementation(() => {
      removed = true;

      return Promise.resolve();
    });

    await expect(loadWaypointIcon(map, "hut", "#2b8a40", lucideIconProvider)).resolves.toBe(
      "section-icon-hut-2b8a40",
    );
    expect(addImage).not.toHaveBeenCalled();
  } finally {
    restore();
  }
});

test("loadZoneClockIcon resolves its id on a removed map", async () => {
  const restore = stubImageDecodeAndCanvas();
  try {
    await expect(loadZoneClockIcon(removedMap(), lucideIconProvider)).resolves.toBe("zone-clock");
  } finally {
    restore();
  }
});

test("loadZoneStripeIcons answers its ids on a removed map, as its asynchronous siblings resolve theirs", () => {
  let ids: string[] = [];

  expect(() => {
    ids = loadZoneStripeIcons(removedMap());
  }).not.toThrow();
  expect(ids).toEqual(ZONE_LEVELS.map((level) => `zone-stripe-${level}`));
});

test("loadDirectionArrowIcon answers its id on a removed map", () => {
  let id = "";

  expect(() => {
    id = loadDirectionArrowIcon(removedMap());
  }).not.toThrow();
  expect(id).toBe(DIRECTION_ARROW_IMAGE_ID);
});

test("prebakeMarkerIcons resolves on a removed map", async () => {
  const restore = stubImageDecodeAndCanvas();
  try {
    await expect(prebakeMarkerIcons(removedMap(), lucideIconProvider)).resolves.toBeUndefined();
  } finally {
    restore();
  }
});

/** A registry double that counts every read and write the warm pass makes on its map. */
const countingMap = () => {
  const addImage = vi.fn();
  const hasImage = vi.fn(() => false);

  return { addImage, hasImage, map: { addImage, hasImage } as unknown as MapLibreMap };
};

test("the warm pass a timer holds is cancelled by the function its scheduling returns", async () => {
  vi.useFakeTimers();
  // No idle scheduler, as in the runtimes that have none: the pass waits on a timer.
  vi.stubGlobal("requestIdleCallback", undefined);
  const restore = stubImageDecodeAndCanvas();
  try {
    const { addImage, hasImage, map } = countingMap();

    const cancel = schedulePrebakeMarkerIcons(map, lucideIconProvider);
    cancel();
    await vi.runAllTimersAsync();

    // A map removed before the pass started is never read or written.
    expect(hasImage).not.toHaveBeenCalled();
    expect(addImage).not.toHaveBeenCalled();
  } finally {
    restore();
    vi.useRealTimers();
  }
});

test("the warm pass an idle callback holds is cancelled with that callback", () => {
  const cancelIdleCallback = vi.fn();
  vi.stubGlobal("requestIdleCallback", () => 7);
  vi.stubGlobal("cancelIdleCallback", cancelIdleCallback);

  const cancel = schedulePrebakeMarkerIcons(countingMap().map, lucideIconProvider);
  cancel();

  expect(cancelIdleCallback).toHaveBeenCalledWith(7);
});

test("a warm pass cancelled while its sprites rasterize registers none of them", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("requestIdleCallback", undefined);
  const restore = stubImageDecodeAndCanvas();
  try {
    const { addImage, hasImage, map } = countingMap();

    const cancel = schedulePrebakeMarkerIcons(map, lucideIconProvider);
    // The timer fires and the pass starts on its rasterizations, which touch no map.
    vi.advanceTimersByTime(0);
    cancel();
    await vi.runAllTimersAsync();

    expect(hasImage).not.toHaveBeenCalled();
    expect(addImage).not.toHaveBeenCalled();
  } finally {
    restore();
    vi.useRealTimers();
  }
});

test("a scheduled warm pass left to run registers the vocabulary", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("requestIdleCallback", undefined);
  const restore = stubImageDecodeAndCanvas();
  try {
    const { images, map } = registryMap();

    schedulePrebakeMarkerIcons(map, lucideIconProvider);
    await vi.runAllTimersAsync();

    expect(images.has("section-icon-camping-fa5252")).toBe(true);
  } finally {
    restore();
    vi.useRealTimers();
  }
});

test("a warm pass asks the decoder for a refused sprite once, and writes nothing after its cancel", async () => {
  // A fresh copy of the module, so no sprite a sibling case rasterized answers from its cache.
  vi.resetModules();
  const fresh = await import("./icons.js");
  vi.useFakeTimers();
  vi.stubGlobal("requestIdleCallback", undefined);
  const restore = stubImageDecodeAndCanvas();
  // The decoder refuses each document the first time it is asked, and holds a second answer
  // until the case releases it: a rasterization still in flight when the map goes away.
  const attempts = new Map<string, number>();
  const held: (() => void)[] = [];
  vi.spyOn(HTMLImageElement.prototype, "decode").mockImplementation(function (
    this: HTMLImageElement,
  ) {
    const seen = attempts.get(this.src) ?? 0;
    attempts.set(this.src, seen + 1);
    if (seen === 0) {
      return Promise.reject(new DOMException("The source image cannot be decoded."));
    }

    return new Promise<void>((resolve) => {
      held.push(resolve);
    });
  });
  try {
    const { addImage, map } = countingMap();

    const cancel = fresh.schedulePrebakeMarkerIcons(map, lucideIconProvider);
    // The timer fires, every rasterization is refused, and the pass reaches its registry.
    await vi.runAllTimersAsync();
    const writesAtCancel = addImage.mock.calls.length;
    cancel();
    for (const release of held) {
      release();
    }
    await vi.runAllTimersAsync();

    expect(addImage).toHaveBeenCalledTimes(writesAtCancel);
    expect(attempts.size).toBeGreaterThan(0);
    expect(Math.max(...attempts.values())).toBe(1);
  } finally {
    restore();
    vi.useRealTimers();
  }
});

test("a warm pass cancelled from inside a registry write registers no sprite after it", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("requestIdleCallback", undefined);
  const restore = stubImageDecodeAndCanvas();
  try {
    // A listener of the map's own events runs inside `addImage`, and this one lets the map go
    // on the first sprite it hears of.
    let cancel = (): void => {};
    const addImage = vi.fn(() => {
      cancel();
    });
    const hasImage = vi.fn(() => false);
    const map = { addImage, hasImage } as unknown as MapLibreMap;

    cancel = schedulePrebakeMarkerIcons(map, lucideIconProvider);
    await vi.runAllTimersAsync();

    expect(addImage).toHaveBeenCalledTimes(1);
    expect(hasImage).toHaveBeenCalledTimes(1);
  } finally {
    restore();
    vi.useRealTimers();
  }
});

test("a sprite the map refuses to register leaves the rest of the warm pass registered", async () => {
  const restore = stubImageDecodeAndCanvas();
  try {
    const images = new Set<string>();
    const refusedId = "section-icon-camping-fa5252";
    const map = {
      addImage: (id: string) => {
        if (id === refusedId) {
          throw new Error(`An image named "${id}" already exists.`);
        }

        images.add(id);
      },
      hasImage: (id: string) => images.has(id),
    } as unknown as MapLibreMap;

    await prebakeMarkerIcons(map, lucideIconProvider);

    expect(images.has(refusedId)).toBe(false);
    // The sprites on either side of the refused one in the vocabulary are both registered.
    expect(images.has("section-icon-camping-e64980")).toBe(true);
    expect(images.has("section-icon-hut-fa5252")).toBe(true);
  } finally {
    restore();
  }
});

test("loadZoneStripeIcons registers nothing, and throws nothing, on a canvas that cannot be built", async () => {
  const getContext = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => {
    throw new Error("Not implemented: HTMLCanvasElement.prototype.getContext");
  });
  try {
    // A fresh copy of the module, so no stripe a sibling case rasterized answers from its cache
    // and every level reaches the rasterizer.
    vi.resetModules();
    const fresh = await import("./icons.js");
    const { addImage, map } = countingMap();

    expect(() => fresh.loadZoneStripeIcons(map)).not.toThrow();
    expect(addImage).not.toHaveBeenCalled();
  } finally {
    getContext.mockRestore();
  }
});

test("loadMissingIcon registers no zone clock when the provider has no clock glyph", async () => {
  const restore = stubImageDecodeAndCanvas();
  try {
    // A fresh copy of the module: the clock a sibling case rasterized is not in its cache.
    vi.resetModules();
    const fresh = await import("./icons.js");
    const { addImage, map } = countingMap();
    const clockless = createIconProvider({
      markup: { tent: '<path d="M2 20 12 4l10 16z"/>' },
      name: "clockless",
      paint: "fill",
    });

    await fresh.loadMissingIcon(map, fresh.ZONE_CLOCK_IMAGE_ID, clockless);

    // A glyph the set does not have is dropped: a slate disc with nothing on it is no badge.
    expect(addImage).not.toHaveBeenCalled();
  } finally {
    restore();
  }
});

test("a sprite is drawn from the glyph set of the map that asks for it", async () => {
  const { documents, restore } = captureSpriteDocuments();
  try {
    const first = createIconProvider({
      markup: { tent: '<path d="M2 20 12 4l10 16z"/>' },
      name: "first",
      paint: "fill",
    });
    const second = createIconProvider({
      markup: { tent: '<circle cx="12" cy="12" r="9"/>' },
      name: "second",
      paint: "fill",
    });

    // Two maps on one page, each with its own set, painting one image id.
    await loadWaypointIcon(registryMap().map, "tent", "#364fc7", first);
    await loadWaypointIcon(registryMap().map, "tent", "#364fc7", second);

    expect(documents).toHaveLength(2);
    expect(documents[0]).toContain("<path");
    expect(documents[1]).toContain('<circle cx="12" cy="12" r="9"');
  } finally {
    restore();
  }
});

test("two maps with one glyph set share the bitmap of a sprite", async () => {
  const { documents, restore } = captureSpriteDocuments();
  try {
    const first = registryMap();
    const second = registryMap();

    await loadWaypointIcon(first.map, "hut", "#364fc8", lucideIconProvider);
    await loadWaypointIcon(second.map, "hut", "#364fc8", lucideIconProvider);

    // One rasterization, two registrations: a remount pays for no sprite twice.
    expect(documents).toHaveLength(1);
    expect(first.images.has("section-icon-hut-364fc8")).toBe(true);
    expect(second.images.has("section-icon-hut-364fc8")).toBe(true);
  } finally {
    restore();
  }
});

test("loadZoneStripeIcons answers one stripe per level of the zone vocabulary, in its order", () => {
  const restore = stubStripeCanvas();
  try {
    // The vocabulary is read, never restated: a level the contract gains is a stripe this
    // registers, and the order is the vocabulary's own.
    expect(loadZoneStripeIcons(registryMap().map)).toEqual(
      ZONE_LEVELS.map((level) => `zone-stripe-${level}`),
    );
  } finally {
    restore();
  }
});

/**
 * stubPatternCanvas stubs a canvas that draws both kinds of image a restricted stretch is drawn
 * with: the stripe tile, stroked and filled straight onto the context, and the marker sprite,
 * decoded from its SVG. It records each fill the stripe rasterizer paints, so a test reads what
 * shows between the stripes.
 */
const stubPatternCanvas = () => {
  const fills: string[] = [];
  const decode = vi
    .spyOn(HTMLImageElement.prototype, "decode")
    .mockImplementation(() => Promise.resolve());
  const getContext = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => {
    const context = {
      beginPath: () => {},
      drawImage: () => {},
      fillRect: () => {
        fills.push(context.fillStyle);
      },
      fillStyle: "",
      getImageData: () => ({
        colorSpace: "srgb" as const,
        data: new Uint8ClampedArray(4),
        height: 1,
        width: 1,
      }),
      lineCap: "butt",
      lineTo: () => {},
      lineWidth: 1,
      moveTo: () => {},
      stroke: () => {},
      strokeStyle: "",
    };

    return context as unknown as CanvasRenderingContext2D;
  });

  return {
    fills,
    restore: () => {
      decode.mockRestore();
      getContext.mockRestore();
    },
  };
};

test("loadRoadAccessIcons registers the stripe and the warning sprite of every kind", async () => {
  const { restore } = stubPatternCanvas();
  try {
    const { images, map } = registryMap();

    const ids = await loadRoadAccessIcons(map, lucideIconProvider);

    // The stripes first, then the sprites, each in the kind vocabulary's order: the ids the
    // stripe layer's pattern and the icon layer's image name.
    expect(ids).toEqual([
      ...ROAD_ACCESS_KINDS.map((kind) => `road-access-stripe-${kind}`),
      ...ROAD_ACCESS_KINDS.map((kind) => roadAccessIconImageId(kind)),
    ]);
    for (const id of ids) {
      expect(images.has(id), id).toBe(true);
    }
  } finally {
    restore();
  }
});

test("loadRoadAccessIcons resolves its ids on a removed map, as its siblings do", async () => {
  await expect(loadRoadAccessIcons(removedMap(), lucideIconProvider)).resolves.toHaveLength(
    ROAD_ACCESS_KINDS.length * 2,
  );
});

test("a restricted stretch's stripes are drawn on a white ground, and a zone's over nothing", async () => {
  const { fills, restore } = stubPatternCanvas();
  try {
    // A fresh copy of the module, so no stripe a sibling case rasterized answers from its cache.
    vi.resetModules();
    const fresh = await import("./icons.js");

    fresh.loadZoneStripeIcons(registryMap().map);
    // Terrain shows between a zone's stripes: nothing is filled under them.
    expect(fills).toEqual([]);

    await fresh.loadMissingIcon(
      registryMap().map,
      "road-access-stripe-private",
      lucideIconProvider,
    );
    // A route of any colour, the kind's own included, shows white between a stretch's stripes.
    expect(fills).toEqual(["#ffffff"]);
  } finally {
    restore();
  }
});

test("loadMissingIcon registers the stripe pattern for a road-access-stripe-<kind> id", async () => {
  const { restore } = stubPatternCanvas();
  try {
    const { images, map } = registryMap();

    await loadMissingIcon(map, "road-access-stripe-forbidden", lucideIconProvider);

    expect(images.has("road-access-stripe-forbidden")).toBe(true);
    expect((map.triggerRepaint as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThan(0);
  } finally {
    restore();
  }
});

test("loadMissingIcon ignores a road-access-stripe id whose kind is outside the vocabulary", async () => {
  const { restore } = stubPatternCanvas();
  try {
    const { calls, map } = fakeIconMap(false);

    // The prefix matches, but `military` is no kind: nothing is drawn in a colour that does not
    // exist.
    await loadMissingIcon(map, "road-access-stripe-military", lucideIconProvider);

    expect(calls.addImage).not.toHaveBeenCalled();
  } finally {
    restore();
  }
});

test("loadMissingIcon answers a stretch's warning sprite as it answers a waypoint's", async () => {
  const { restore } = stubPatternCanvas();
  try {
    const { images, map } = registryMap();
    const id = roadAccessIconImageId("permit");

    await loadMissingIcon(map, id, lucideIconProvider);

    expect(id).toBe(`section-icon-road-access-permit-${roadAccessColors.permit.slice(1)}`);
    expect(images.has(id)).toBe(true);
  } finally {
    restore();
  }
});
