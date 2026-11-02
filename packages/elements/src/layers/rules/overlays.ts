import type { RestSchema } from "@mountaya/client";

import { isEnrichmentCategory } from "./enrichment.js";

/**
 * OverlayKind is how an overlay of the layers manifest is drawn: a `classic` overlay replaces the
 * one drawn before it, an `enrichment` stacks over it. {@link isEnrichmentCategory} decides which
 * a category holds.
 */
export type OverlayKind = "classic" | "enrichment";

/**
 * findOverlay answers the layers manifest's own entry for an overlay, by its slug.
 *
 * The categories are read in the manifest's order, and the first overlay that carries the slug
 * is the answer. A map draws a classic overlay and an enrichment through two calls, so a caller
 * that knows which it draws names the kind, and an overlay of the other kind is no answer.
 *
 * @param layers The layers manifest, already read.
 * @param slug The overlay's slug, as the manifest spells it.
 * @param kind The kind of overlay asked for. Omitted, an overlay of either kind.
 * @returns The manifest's entry, or null where it holds no overlay of that kind under the slug.
 *
 * @example
 * ```ts
 * import { findOverlay } from "@mountaya/elements/layers";
 * import type { RestSchema } from "@mountaya/client";
 *
 * declare const layers: RestSchema.Layers;
 *
 * const hillshade = findOverlay(layers, "hillshade", "enrichment");
 * ```
 */
export const findOverlay = (
  layers: Pick<RestSchema.Layers, "overlays">,
  slug: string,
  kind?: OverlayKind | undefined,
): RestSchema.Overlay | null => {
  for (const category of layers.overlays) {
    if (kind !== undefined && isEnrichmentCategory(category) !== (kind === "enrichment")) {
      continue;
    }

    const found = category.children.find((overlay) => overlay.slug === slug);

    if (found !== undefined) {
      return found;
    }
  }

  return null;
};
