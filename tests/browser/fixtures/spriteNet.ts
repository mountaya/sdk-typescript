/**
 * Every sprite a style REFERENCES, checked against the sprites the map actually holds.
 *
 * A symbol layer whose `icon-image` names an id nothing registered draws nothing. It does not
 * throw, it does not fail the add, and the layer is present and correct in every listing: the
 * only trace is a console warning, and the map keeps running with a hole where the marker was.
 * So the id a layer names and the id something registered are two strings that have to match
 * byte for byte, and nothing in the type system makes them.
 *
 * The check is a WALK rather than a list for that reason. Each surface composes its own id (a
 * published builder here, a template literal there, a fixed constant in a third), and a list of
 * the ones that exist is a list that stops covering the next surface. Reading the reference off
 * the live style and asking the live map about it covers whatever is on screen, including
 * whatever arrives later.
 *
 * It lives beside `canvasSample.ts` rather than inside a harness because more than one needs it:
 * the editor's overlays compose their ids in one place and the tile manifests compose theirs in
 * another, and the failure is identical on both sides.
 */

import type { TestMap } from "./testMap";

/** The map handle, taken from the construction seam so no harness names the renderer. */
type HarnessMap = TestMap["map"];

/**
 * SpriteReference is one `icon-image` a layer names, and whether the map can answer it.
 *
 * It crosses to a spec as plain data, so a harness's own report type is structurally this.
 */
interface SpriteReference {
  imageId: string;
  layerId: string;
  registered: boolean;
}

/**
 * SpriteWalk is one pass over the style: what it found, and what it could not read yet.
 *
 * `pending` is the half that keeps the walk from lying. A data-driven `icon-image` keeps its
 * ids in the FEATURES, so reading it means asking the source, and a source whose tiles have
 * not arrived answers with nothing, which is indistinguishable from a layer that references no
 * sprite at all. A caller waits on this reaching empty before it trusts `references`.
 */
interface SpriteWalk {
  pending: string[];
  references: SpriteReference[];
}

/**
 * walkSymbolIcons collects every sprite id the live style asks for, by layer.
 *
 * Two forms, because the surfaces use both. A layout `icon-image` that is a STRING is the id
 * itself. One that is `["get", <property>]` is data-driven: the ids live in the features, so
 * the source is read and each feature contributes its own. Any other expression is skipped
 * rather than guessed at: a `case` or a `coalesce` over ids resolves per feature at paint time
 * and there is no honest way to enumerate it from here, and a walk that guessed would report a
 * reference nothing ever makes.
 */
export const walkSymbolIcons = (map: HarnessMap): SpriteWalk => {
  const references: SpriteReference[] = [];
  const pending: string[] = [];

  for (const layer of map.getStyle().layers) {
    if (layer.type !== "symbol") {
      continue;
    }

    const image = layer.layout?.["icon-image"];
    if (typeof image === "string") {
      references.push({ imageId: image, layerId: layer.id, registered: map.hasImage(image) });

      continue;
    }

    if (!Array.isArray(image) || image[0] !== "get" || typeof image[1] !== "string") {
      continue;
    }

    const property = image[1];
    const features = map.querySourceFeatures(layer.source);
    if (features.length === 0) {
      pending.push(layer.id);

      continue;
    }

    for (const feature of features) {
      const imageId = feature.properties?.[property];
      if (typeof imageId !== "string") {
        continue;
      }

      references.push({ imageId, layerId: layer.id, registered: map.hasImage(imageId) });
    }
  }

  return { pending, references };
};

/** The references whose sprite the map cannot answer. Empty is the passing state. */
export const unresolvedReferences = (references: SpriteReference[]): SpriteReference[] =>
  references.filter((reference) => !reference.registered);
