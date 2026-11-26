/**
 * ENRICHMENT_CATEGORY_SLUG is the slug of the layers catalogue's category whose overlays STACK
 * rather than replace one another: hillshade, points of interest and the like, drawn over a
 * classic overlay rather than in place of it.
 *
 * It is the catalogue's own key for the distinction, and every surface that composes overlays
 * reads it through {@link isEnrichmentCategory}.
 */
export const ENRICHMENT_CATEGORY_SLUG = "enrichment";

/**
 * POIS_OVERLAY_SLUG is the slug of the points-of-interest overlay, an enrichment of its own kind.
 *
 * It toggles as any enrichment does, but a host drives it through the points-of-interest picker
 * (or from a place picker of its own) rather than through a switch beside the hillshade, so the
 * layers picker lists no switch for it. Named here so a surface leaves it out without spelling the
 * slug.
 */
export const POIS_OVERLAY_SLUG = "pois";

/**
 * isEnrichmentCategory reports whether a layers catalogue category holds overlays that stack.
 *
 * Only the category keyed {@link ENRICHMENT_CATEGORY_SLUG} does. Every other category is classic,
 * a new one included, and that is the safer default: a new classic overlay replacing the one
 * drawn before it is correct, where a new one stacking would paint over it. The slug is compared
 * exactly, as the catalogue writes it.
 */
export const isEnrichmentCategory = (category: { readonly slug: string }): boolean =>
  category.slug === ENRICHMENT_CATEGORY_SLUG;
