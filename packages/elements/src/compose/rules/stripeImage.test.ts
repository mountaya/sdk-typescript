import type { Map as MapLibreMap } from "maplibre-gl";
import { expect, test, vi } from "vite-plus/test";

import { ROAD_ACCESS_KINDS } from "../../data/rules/roadAccess.js";
import { roadAccessColors } from "../../style/rules/roadAccessColors.js";
import { answerRoadAccessStripe, roadAccessStripePattern } from "./stripeImage.js";

/**
 * A map whose image registry is a record, and whose canvas strokes a blank tile: the test runtime
 * provides no 2D context, so the context is stubbed for the pattern to be drawn at all.
 */
const mapWithImages = () => {
  const images = new Map<string, unknown>();
  const map = {
    addImage: (id: string, image: unknown) => {
      images.set(id, image);
    },
    hasImage: (id: string) => images.has(id),
    triggerRepaint: () => {},
  } as unknown as MapLibreMap;

  return { images, map };
};

const stubCanvas = () => {
  const context = {
    beginPath: () => {},
    fillRect: () => {},
    getImageData: () => ({ data: new Uint8ClampedArray(16 * 16 * 4), height: 16, width: 16 }),
    lineTo: () => {},
    moveTo: () => {},
    stroke: () => {},
  };
  const canvas = { getContext: () => context, height: 0, width: 0 };
  vi.stubGlobal("document", { createElement: () => canvas });
};

test("a restricted stretch's stripe pattern is a 16 pixel tile of round-ended stripes rising at 45 degrees", () => {
  expect(roadAccessStripePattern("permit")).toEqual({
    color: "#9c36b5",
    ground: "#ffffff",
    lineCap: "round",
    // The stripe through the tile, and the two halves that complete it across the tile's edge.
    segments: [
      [
        [-8, 8],
        [8, -8],
      ],
      [
        [0, 16],
        [16, 0],
      ],
      [
        [8, 24],
        [24, 8],
      ],
    ],
    size: 16,
    width: 6,
  });

  for (const kind of ROAD_ACCESS_KINDS) {
    expect(roadAccessStripePattern(kind).color, kind).toBe(roadAccessColors[kind]);
  }
});

test("a map answers the stripe pattern a road-access-stripe id names, and only such an id", () => {
  stubCanvas();
  const { images, map } = mapWithImages();

  expect(answerRoadAccessStripe(map, "road-access-stripe-private")).toBe(true);
  // A tail that is no kind is the stripes' own id all the same, and draws nothing.
  expect(answerRoadAccessStripe(map, "road-access-stripe-tolled")).toBe(true);
  expect(answerRoadAccessStripe(map, "zone-stripe-warning")).toBe(false);
  expect(answerRoadAccessStripe(map, "section-icon-hut-1c7ed6")).toBe(false);

  expect([...images.keys()]).toEqual(["road-access-stripe-private"]);
});

test("a map whose canvas cannot draw leaves the stripe missing, and throws nothing", () => {
  vi.stubGlobal("document", {
    createElement: () => ({ getContext: () => null }),
  });
  const { images, map } = mapWithImages();

  expect(() => answerRoadAccessStripe(map, "road-access-stripe-service")).not.toThrow();
  expect(images.size).toBe(0);
});
