// @vitest-environment happy-dom

import type { Map as MapLibreMap } from "maplibre-gl";
import { describe, expect, it, vi } from "vite-plus/test";

import { lucideIconProvider } from "../../icons/rules/lucideMarkers.gen.js";
import { createIconProvider } from "../../icons/rules/provider.js";
import {
  answerMarkerImage,
  describeMarkerSprite,
  MARKER_SPRITE_PX,
  markerSvg,
  poiIconImageId,
  readMarkerImageId,
} from "./markerSprite.js";

const tent = { tent: '<path d="M2 20 12 4l10 16z"/>' };

describe("describeMarkerSprite", () => {
  it("draws a disc in the feature's colour under a white border, the glyph in white at the centre", () => {
    const set = createIconProvider({
      markup: tent,
      name: "wide",
      paint: "stroke",
      strokeWidth: 3,
      viewBox: 48,
    });

    expect(describeMarkerSprite("tent", "#5f3dc5", set)).toEqual({
      disc: {
        border: { color: "#ffffff", width: 3 },
        center: [24, 24],
        fill: "#5f3dc5",
        radius: 21,
      },
      glyph: { color: "#ffffff", offset: 12, scale: 0.5 },
      size: MARKER_SPRITE_PX,
    });
  });

  it("fits a set drawn on any grid to the same square", () => {
    const narrow = createIconProvider({ markup: tent, name: "n", paint: "fill", viewBox: 16 });

    expect(describeMarkerSprite("tent", "#000000", narrow)?.glyph.scale).toBe(1.5);
  });

  it("makes no sprite of a glyph the set cannot draw", () => {
    const set = createIconProvider({ markup: tent, name: "tents", paint: "stroke" });

    expect(describeMarkerSprite("hut", "#5f3dc5", set)).toBeNull();
    expect(markerSvg("hut", "#5f3dc5", set)).toBeNull();
  });
});

describe("readMarkerImageId", () => {
  it.each([
    ["section-icon-flag-start-E03131", { color: "#E03131", glyph: "flag-start" }],
    ["section-icon-road-access-permit-9c36b5", { color: "#9c36b5", glyph: "road-access-permit" }],
    ["poi-icon-hut-1c7ed6", { color: "#1c7ed6", glyph: "hut" }],
  ])("reads %s", (imageId, read) => {
    expect(readMarkerImageId(imageId, lucideIconProvider)).toEqual(read);
  });

  it.each([
    "section-icon-hut1c7ed6",
    "section-icon--1c7ed6",
    "poi-icon-camping-nothex",
    "section-icon-hut-fff",
    "some-basemap-sprite",
    "section-icon-no-such-glyph-1c7ed6",
  ])("reads nothing from %s", (imageId) => {
    expect(readMarkerImageId(imageId, lucideIconProvider)).toBeNull();
  });
});

describe("answerMarkerImage", () => {
  it("leaves an id that names no marker sprite to the map, and never rejects", async () => {
    const map = {
      addImage: vi.fn(),
      hasImage: vi.fn(() => {
        throw new TypeError("a removed map");
      }),
      triggerRepaint: vi.fn(),
    } as unknown as MapLibreMap;

    await expect(answerMarkerImage(map, "some-basemap-sprite", lucideIconProvider)).resolves.toBe(
      undefined,
    );
    // A removed map's registry throws; the sprite stays missing and the answer still settles.
    await expect(
      answerMarkerImage(map, "section-icon-hut-1c7ed6", lucideIconProvider),
    ).resolves.toBe(undefined);
    expect(map.addImage).not.toHaveBeenCalled();
  });
});

describe("poiIconImageId", () => {
  it("drops one leading hash alone and folds the ASCII capitals alone", () => {
    expect(poiIconImageId("hut", "#1C7ED6")).toBe("poi-icon-hut-1c7ed6");
    expect(poiIconImageId("hut", "3b#82f6")).toBe("poi-icon-hut-3b#82f6");
    expect(poiIconImageId("hut", "#\u00C4BC123")).toBe("poi-icon-hut-\u00C4bc123");
  });
});
