import type { MountayaMap } from "@mountaya/elements";

import { TILE_EXTENT, type TilePosition } from "../vectorTile";

/**
 * What the pages of the studio-viewer harness share of one scene: the base style, the pieces of
 * a layers manifest, the line a drawn tile holds, and the search for a point of the canvas.
 *
 * One statement of each, so a page that changes the scene changes it for the pages beside it,
 * and a case that reads a point of the line on one page reads the line the other pages draw.
 */

/** The renderer under the facade, typed through it so a page imports no second copy. */
type SceneMap = MountayaMap["raw"];

/** The languages a manifest entry is named in, none of which the scene reads. */
export const locales = { de: null, en: null, es: null, fr: null, it: null, ja: null, zh: null };

/**
 * The base style: a solid background and nothing else, behind a `data:` URL because the manifest
 * names a terrain's style by its address.
 */
export const STYLE_URL = `data:application/json,${encodeURIComponent(
  JSON.stringify({
    layers: [{ id: "bg", paint: { "background-color": "rgb(0, 0, 40)" }, type: "background" }],
    sources: {},
    version: 8,
  }),
)}`;

/** An overlay the manifest names and a scene draws nothing from. */
export const emptyOverlay = (slug: string) => ({
  capabilities: { client: { timestamp: false }, server: { timestamp: false } },
  content_type: "application/x-protobuf",
  id: `overlay-${slug}`,
  locales,
  slug,
  sources: [],
});

/** How many times the line of a drawn tile crosses the tile from side to side. */
const TILE_LINE_PASSES = 16;

/**
 * The line a drawn tile holds: one zigzag from the tile's top to its bottom, so a canvas of any
 * size the cases mount shows a stretch of it wherever the camera stands.
 */
export const tileLine: readonly TilePosition[] = Array.from(
  { length: TILE_LINE_PASSES + 1 },
  (_, pass) => [pass % 2 === 0 ? 0 : TILE_EXTENT, (pass * TILE_EXTENT) / TILE_LINE_PASSES],
);

/** json answers one request the way the API does: a body, and the status that goes with it. */
export const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    headers: { "content-type": "application/json" },
    status,
  });

/** nextFrame resolves on the next animation frame. */
export const nextFrame = (): Promise<void> =>
  new Promise((resolve) => {
    requestAnimationFrame(() => resolve());
  });

/**
 * The layers a map draws from one source layer, by their type.
 *
 * By type as well as by source layer: the client draws direction chevrons and zone stripes from
 * the source layers a line and a fill are drawn from, and a hit on one of those is no hit on the
 * line or the fill.
 *
 * @param map The mounted map's renderer.
 * @param sourceLayer The source layer the layers read.
 * @param type The type of layer asked for.
 * @returns The id of each such layer, bottom first.
 */
export const layersDrawnFrom = (
  map: SceneMap,
  sourceLayer: string,
  type: "fill" | "line",
): string[] =>
  (map.getStyle()?.layers ?? [])
    .filter(
      (layer) =>
        layer.type === type && "source-layer" in layer && layer["source-layer"] === sourceLayer,
    )
    .map((layer) => layer.id);

/**
 * The first point of the canvas a case may click that a page's own reading holds for.
 *
 * The middle half of the canvas is searched row by row, away from the edges, where a control or
 * the attribution may stand over the canvas.
 *
 * @param map The mounted map's renderer.
 * @param step How far apart the points tried are, in CSS pixels.
 * @param holds Whether a point, in CSS pixels from the canvas's top-left corner, is one the page
 *   asks for.
 * @returns The point, or null when the middle of the canvas holds none.
 */
export const canvasPointWhere = (
  map: SceneMap,
  step: number,
  holds: (point: [number, number]) => boolean,
): [number, number] | null => {
  const canvas = map.getCanvas();

  for (let y = canvas.clientHeight / 4; y < (canvas.clientHeight * 3) / 4; y += step) {
    for (let x = canvas.clientWidth / 4; x < (canvas.clientWidth * 3) / 4; x += step) {
      if (holds([x, y])) {
        return [x, y];
      }
    }
  }

  return null;
};
