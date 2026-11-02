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
 * isEnrichmentCategory reports whether a layers catalogue category holds overlays that stack.
 *
 * Only the category keyed {@link ENRICHMENT_CATEGORY_SLUG} does. Every other category is classic,
 * a new one included, and that is the safer default: a new classic overlay replacing the one
 * drawn before it is correct, where a new one stacking would paint over it. The slug is compared
 * exactly, as the catalogue writes it.
 */
export const isEnrichmentCategory = (category: { readonly slug: string }): boolean =>
  category.slug === ENRICHMENT_CATEGORY_SLUG;
