/**
 * Reading the layers manifest.
 *
 * The Tile API's `GET /v1/tile-layers` answers the catalogue of everything a credential may draw:
 * terrains, overlay categories, enrichments, and the always-on itineraries and zones slots. Under
 * a publishable key or a share token it lists only the overlays the organization's allowlist
 * admits; under a person's own session, every overlay of a scope that holds Map Studio. These are
 * the lookups any consumer of that catalogue needs, and two of them are more load-bearing
 * than they look:
 *
 * - **`collectAttributions` is a legal requirement**, not a convenience. Tile licences
 *   require visible credit, and the credits depend on what is drawn *right now*: the
 *   active overlay, every active enrichment, and the always-on slots.
 * - **Which overlays stack is the catalogue's answer.** `isEnrichmentCategory` from
 *   `@mountaya/elements/layers` names the category whose overlays stack rather than replace.
 *   `enrichmentOverlays` and `classicOverlays` split the catalogue by it, so a picker and a
 *   resolver reading them cannot disagree about which overlays compose.
 *
 * None of it draws anything, and a layers picker is the main thing that reads it. The wire types
 * are aliased off `RestSchema` of `@mountaya/client`, which names no renderer.
 * `BASEMAP_ATTRIBUTION` lives in `@mountaya/elements/style`, beside the rest of how a map looks,
 * and this module reads it from there: a rule may take a rule, and neither takes a renderer. An
 * entry's display name is `localizedName` in `@mountaya/elements/i18n`, one rule for every
 * localized catalogue entry.
 */

import type { RestSchema } from "@mountaya/client";
import { findOverlay, isEnrichmentCategory } from "@mountaya/elements/layers";
import { BASEMAP_ATTRIBUTION } from "@mountaya/elements/style";

import { allowlistUnrestricted } from "../../embed/rules/safetyRules.js";

type CategoryOverlays = RestSchema.CategoryOverlays;
type Layers = RestSchema.Layers;
type Overlay = RestSchema.Overlay;
type Terrain = RestSchema.Terrain;

/**
 * POIS_OVERLAY_SLUG names the points-of-interest enrichment.
 *
 * It is a real enrichment and toggles like one, but applications commonly drive it
 * programmatically (from a place picker, say) rather than offering it as a manual switch
 * beside hillshade. Named here so a picker can omit it without hardcoding the string.
 */
export const POIS_OVERLAY_SLUG = "pois";

/**
 * HILLSHADE_OVERLAY_SLUG names the hillshade enrichment: the relief shading whose sun follows
 * the overlay timestamp.
 *
 * It is the one statement of that slug. {@link findHillshadeOverlay} resolves the overlay by
 * it, and a binding that asks whether the hillshade is among the active enrichments, to move
 * its sun with the clock, compares against it and spells no slug of its own.
 */
export const HILLSHADE_OVERLAY_SLUG = "hillshade";

/** enrichmentOverlays returns the overlays that stack, across every enrichment category. */
export const enrichmentOverlays = (layers: Layers): Overlay[] =>
  layers.overlays.filter(isEnrichmentCategory).flatMap((category) => category.children);

/** classicOverlays returns the overlays that replace one another. */
export const classicOverlays = (layers: Layers): Overlay[] =>
  layers.overlays
    .filter((category) => !isEnrichmentCategory(category))
    .flatMap((category) => category.children);

/**
 * collectAttributions gathers the distinct credits for what is currently drawn: the
 * always-on itineraries and zones slots, the active classic overlay, and every active
 * enrichment, so a hillshade's DEM credit appears exactly while it is on.
 *
 * It credits the slugs it is handed and reads no entitlement, so a caller hands what the map
 * draws: for a viewer who does not hold `map-overlays`, no overlay and no enrichment
 * (`permittedClassicOverlay`, `permittedEnrichmentOverlays`).
 *
 * Order is preserved and duplicates removed, so a source shared across overlays is credited
 * once. The base-map credit goes last, because terrain tiles carry none of their own and an
 * empty attribution is not a legal state. It goes only where the sources did not already
 * supply it: every Mountaya-owned source carries the same string, and appending it regardless
 * credits Mountaya twice on every map that draws one.
 */
export const collectAttributions = (
  layers: Layers,
  activeOverlaySlug: string | null,
  activeEnrichments: readonly string[],
): string[] => {
  // The overlays are guarded as the slots below are: the manifest crosses an OpenAPI boundary.
  const overlays = { overlays: layers.overlays ?? [] };
  const active = activeOverlaySlug === null ? null : findOverlay(overlays, activeOverlaySlug);
  const enrichmentSources = activeEnrichments.flatMap(
    (slug) => findOverlay(overlays, slug)?.sources ?? [],
  );

  // Each slot is guarded even though the type marks it present: the manifest crosses an
  // OpenAPI boundary, so a field the schema requires can still be absent at runtime, and a
  // missing attribution must not take the whole credit line down with it.
  const sources = [
    ...(layers.itineraries?.sources ?? []),
    ...(layers.zones?.sources ?? []),
    ...(active?.sources ?? []),
    ...enrichmentSources,
  ];

  const seen = new Set<string>();
  const attributions: string[] = [];
  for (const source of sources) {
    const attribution = source.attribution?.trim();
    if (attribution !== undefined && attribution !== "" && !seen.has(attribution)) {
      seen.add(attribution);
      attributions.push(attribution);
    }
  }

  if (!seen.has(BASEMAP_ATTRIBUTION)) {
    attributions.push(BASEMAP_ATTRIBUTION);
  }

  return attributions;
};

/**
 * filterTerrains narrows the manifest's terrains to the ones an allowlist permits.
 *
 * @param terrains The manifest's terrains.
 * @param allowed The terrain slugs the surface may switch to; an empty list or `"*"` permits
 *   every one.
 */
export const filterTerrains = (
  terrains: readonly Terrain[],
  allowed: readonly string[],
): Terrain[] => {
  if (allowlistUnrestricted(allowed)) {
    return [...terrains];
  }

  const allowedSlugs = new Set(allowed);

  return terrains.filter((terrain) => allowedSlugs.has(terrain.slug));
};

/**
 * filterOverlayCategories answers the overlay categories a picker offers: each category narrowed
 * to the overlays an allowlist permits, with any category left empty dropped so a picker never
 * renders a heading with nothing under it.
 *
 * A viewer who does not hold the `map-overlays` entitlement in the scope in view is offered no
 * overlay, whatever the allowlist says: that answer follows the organization's agreement and,
 * under a publishable key, its safety rules. It is the same gate a map draws by
 * (`permittedEnrichmentOverlays`) and the sample tools refuse by, so what a picker offers, what a
 * map draws and what a tool samples agree.
 *
 * @param categories The manifest's overlay categories.
 * @param allowed The overlay slugs the surface may switch to; an empty list or `"*"` permits
 *   every one.
 * @param overlaysEntitled Whether the viewer holds `map-overlays`.
 */
export const filterOverlayCategories = (
  categories: readonly CategoryOverlays[],
  allowed: readonly string[],
  overlaysEntitled: boolean,
): CategoryOverlays[] => {
  if (!overlaysEntitled) {
    return [];
  }

  const unrestricted = allowlistUnrestricted(allowed);
  const allowedSlugs = new Set(allowed);

  return categories
    .map((category) => ({
      ...category,
      children: category.children.filter(
        (overlay) => unrestricted || allowedSlugs.has(overlay.slug),
      ),
    }))
    .filter((category) => category.children.length > 0);
};

/**
 * filterEnrichmentOverlays answers the enrichment overlays a picker offers as manual switches:
 * the ones an allowlist permits, POIs left out.
 *
 * POIs stay a real enrichment, toggled programmatically by a place-picking flow, so they are
 * hidden from the panel rather than removed from the manifest. A viewer who does not hold
 * `map-overlays` is offered none, as {@link filterOverlayCategories} states.
 *
 * @param overlays The enrichment overlays of the manifest.
 * @param allowed The overlay slugs the surface may switch to; an empty list or `"*"` permits
 *   every one.
 * @param overlaysEntitled Whether the viewer holds `map-overlays`.
 */
export const filterEnrichmentOverlays = (
  overlays: readonly Overlay[],
  allowed: readonly string[],
  overlaysEntitled: boolean,
): Overlay[] => {
  if (!overlaysEntitled) {
    return [];
  }

  const unrestricted = allowlistUnrestricted(allowed);
  const allowedSlugs = new Set(allowed);

  return overlays.filter(
    (overlay) =>
      overlay.slug !== POIS_OVERLAY_SLUG && (unrestricted || allowedSlugs.has(overlay.slug)),
  );
};

/**
 * findHillshadeOverlay resolves the hillshade enrichment from the manifest, or null when it is
 * absent, so a surface renders its switch only when there is something behind it. It is read
 * among the enrichment categories alone: the switch stacks it as an enrichment, and a hillshade
 * listed under a classic category is none.
 */
export const findHillshadeOverlay = (layers: Layers): Overlay | null =>
  findOverlay({ overlays: layers.overlays ?? [] }, HILLSHADE_OVERLAY_SLUG, "enrichment");
