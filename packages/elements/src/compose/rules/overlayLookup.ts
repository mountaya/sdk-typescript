/**
 * The overlay a map draws by slug, read off the layers manifest with the refusal a developer
 * reads when the slug names none.
 */

import type { RestSchema } from "@mountaya/client";

import { MountayaElementsNotFoundError } from "../../errors/rules/errors.js";
import { isEnrichmentCategory } from "../../layers/rules/enrichment.js";
import { findOverlay, type OverlayKind } from "../../layers/rules/overlays.js";

/**
 * requireOverlay reads one overlay of one kind off the manifest: a classic overlay, which
 * replaces the one drawn, or an enrichment, which stacks. The lookup is {@link findOverlay}'s,
 * the rule every surface that composes overlays reads.
 *
 * @param layers The layers manifest, already read.
 * @param slug The overlay's slug, as the manifest spells it.
 * @param kind Whether a classic overlay or an enrichment is asked for.
 * @returns The manifest's own entry for the overlay.
 * @throws {MountayaElementsNotFoundError} When no overlay of that kind has the slug: the
 *   manifest does not hold it, or holds it as the other kind, which the message says. Either
 *   way it names the slugs of the kind asked for.
 */
export const requireOverlay = (
  layers: Pick<RestSchema.Layers, "overlays">,
  slug: string,
  kind: OverlayKind,
): RestSchema.Overlay => {
  const found = findOverlay(layers, slug, kind);
  if (found !== null) {
    return found;
  }

  const stacks = kind === "enrichment";
  const isOtherKind = findOverlay(layers, slug, stacks ? "classic" : "enrichment") !== null;
  const otherKind = stacks
    ? ": it is a classic overlay, which setOverlay draws"
    : ": it is an enrichment, which addEnrichment draws";
  const available = layers.overlays
    .filter((category) => isEnrichmentCategory(category) === stacks)
    .flatMap((category) => category.children.map((child) => child.slug))
    .join(", ");

  throw new MountayaElementsNotFoundError(
    `No ${stacks ? "enrichment" : "classic overlay"} named "${slug}"` +
      `${isOtherKind ? otherKind : ""}. Available: ${available}.`,
  );
};
