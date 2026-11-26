/**
 * What a map credits: the credit a Mountaya-tiled map always carries, and the rules that answer
 * the credits of the style a map shows.
 *
 * In the entry that owns how a map LOOKS: the renderer reads the credit, so it sits on the
 * renderer's side of every boundary, and a consumer composing their own style reaches it
 * without taking the studio's stores and schemas to get one string.
 */

import type { StyleSpecification } from "maplibre-gl";

/**
 * BASEMAP_ATTRIBUTION is the credit shown when nothing else carries one.
 *
 * Terrain variant tiles have no `attribution` field, so a map showing only a base map would
 * otherwise credit nobody, and an empty attribution control is the one state the licences
 * do not allow. HTML, so the renderer turns it into a real link.
 *
 * The `&copy;` entity is load-bearing and must not be "simplified" to a literal ©. Every
 * Mountaya-owned tile source carries this exact string from the tile API, and the renderer's
 * attribution control removes duplicates by comparing the strings it was handed, before any
 * of them is parsed as HTML. Two spellings of one credit are two different strings there, and
 * both survive: the control reads "© Mountaya | © Mountaya". Pinned byte-for-byte to the
 * credit the tile API writes on every Mountaya source.
 */
export const BASEMAP_ATTRIBUTION =
  '<a href="https://mountaya.com/" target="_blank">&copy; Mountaya</a>';

/** A source of a style, as its credit is read: its own attribution, and whether a layer draws it. */
interface CreditedSource {
  /** The credit the source states, which may be absent or blank. */
  readonly attribution?: string | null | undefined;
  /** Whether a layer of the style draws the source at the zoom the camera stands at. */
  readonly drawn: boolean;
}

/**
 * mapCredits answers the credits a map shows: Mountaya's first, then each source the map draws by
 * the credit it states, in the order the style lists them.
 *
 * Each credit is shown once, compared by its exact text, so a Mountaya source stating
 * {@link BASEMAP_ATTRIBUTION} adds nothing to the credit the map always shows, and two spellings
 * of one credit are two credits. A credit that is blank, or white space alone, is left out, and so
 * is the credit of a source no layer draws.
 *
 * @param sources Every source of the style, in the order it lists them.
 * @returns The credits, each as the source states it.
 */
export const mapCredits = (sources: readonly CreditedSource[]): readonly string[] => {
  const credits = [BASEMAP_ATTRIBUTION];
  for (const { attribution, drawn } of sources) {
    if (
      drawn &&
      typeof attribution === "string" &&
      attribution.trim() !== "" &&
      !credits.includes(attribution)
    ) {
      credits.push(attribution);
    }
  }

  return credits;
};

/** A layer of a style, as whether it draws is read: its source, its zoom range, its visibility. */
type DrawingLayer = StyleSpecification["layers"][number];

/**
 * drawsAt tells whether a layer draws at a zoom, as the renderer decides it for its credit line:
 * hidden below a `minzoom` it states, from a `maxzoom` it states up, and where its `visibility` is
 * `"none"`. A zoom bound of 0 bounds nothing, as the renderer reads it. A visibility written as an
 * expression is read as drawing: the expression is evaluated by the renderer alone, and a credit
 * shown for a source hidden that way wrongs nobody, where one left out would.
 */
const drawsAt = (layer: DrawingLayer, zoom: number): boolean => {
  if (layer.minzoom !== undefined && layer.minzoom !== 0 && zoom < layer.minzoom) {
    return false;
  }
  if (layer.maxzoom !== undefined && layer.maxzoom !== 0 && zoom >= layer.maxzoom) {
    return false;
  }

  return layer.layout?.visibility !== "none";
};

/**
 * creditedSourcesOf reads a style for its credits: each source it lists, in its order, with the
 * credit the renderer holds for it and whether a layer draws it at the camera's zoom. The source
 * the style's terrain is raised from draws whatever its layers do.
 *
 * @param style The style the map shows, or undefined where no style has loaded.
 * @param zoom The camera's zoom.
 * @param attributionOf The credit the renderer holds for a source, by its id: the one its
 *   specification states, or the one its TileJSON states once read.
 * @returns The sources, as {@link mapCredits} reads them.
 */
export const creditedSourcesOf = (
  style: Pick<StyleSpecification, "layers" | "sources" | "terrain"> | undefined,
  zoom: number,
  attributionOf: (sourceId: string) => string | null | undefined,
): CreditedSource[] => {
  if (style === undefined) {
    return [];
  }

  const drawn = new Set(
    style.layers.flatMap((layer) =>
      "source" in layer && drawsAt(layer, zoom) ? [layer.source] : [],
    ),
  );
  if (style.terrain !== undefined) {
    drawn.add(style.terrain.source);
  }

  return Object.keys(style.sources).map((id) => ({
    attribution: attributionOf(id),
    drawn: drawn.has(id),
  }));
};
