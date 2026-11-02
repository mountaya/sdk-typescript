/**
 * The variant of a catalogue terrain a map draws, and the rule it is read by.
 *
 * Every terrain of the layers manifest lists a light and a dark rendition. Which one a map draws
 * is the host's choice, stated apart from the colour scheme of the page around the map: a page in
 * a dark theme may well show the light topographic map, and the other way round.
 */

import type { StyleSpecification } from "maplibre-gl";

import type { RestSchema } from "@mountaya/client";

import { MountayaElementsError } from "../../errors/rules/errors.js";
import { printValue } from "../../errors/rules/print.js";

/** TerrainVariant names a terrain's rendition, as the layers manifest keys its `variants`. */
export type TerrainVariant = keyof RestSchema.Terrain["variants"];

/** The variants a terrain lists, in the order a refusal names them. */
const TERRAIN_VARIANTS: readonly TerrainVariant[] = ["light", "dark"];

/**
 * readTerrainVariant reads the variant a host asks for.
 *
 * @param variant The variant as the host wrote it.
 * @param operation The call it was handed to, which a refusal names first.
 * @param member The option or the argument that holds it, which a refusal names next.
 * @returns The variant.
 * @throws {MountayaElementsError} When `variant` is neither `"light"` nor `"dark"`.
 */
export const readTerrainVariant = (
  variant: unknown,
  operation: string,
  member: string,
): TerrainVariant => {
  const found = TERRAIN_VARIANTS.find((known) => known === variant);
  if (found === undefined) {
    throw new MountayaElementsError(
      `${operation}: ${member} is ${printValue(variant)}; pass "light" or "dark".`,
    );
  }

  return found;
};

/**
 * terrainVariantOfStyle reads which variant of a terrain a style document is.
 *
 * @param terrain The terrain, as the layers manifest lists it.
 * @param style The style a switch asked the renderer for: a document's URL, or a document.
 * @returns The variant whose style is `style`, or undefined where the two variants share it, or
 *   where neither is it.
 */
export const terrainVariantOfStyle = (
  terrain: RestSchema.Terrain,
  style: StyleSpecification | string | null,
): TerrainVariant | undefined => {
  const matching = TERRAIN_VARIANTS.filter(
    (variant) => terrain.variants[variant].style.url === style,
  );

  return matching.length === 1 ? matching[0] : undefined;
};
