import type { StudioToolDefinition } from "../../viewer/rules/context.js";
import { entitlementWithheld } from "../../viewer/rules/viewer.js";
import { POIS_OVERLAY_SLUG } from "../rules/layers.js";

/**
 * setEnrichment toggles an enrichment overlay (hillshade or pois, say) on or off by slug.
 * Enrichment overlays stack on top of the active classic overlay, so the store keeps a set of
 * active slugs rather than a single value, which is why they are toggled here instead of being
 * set through studio.overlay.set.
 *
 * Turning one on is refused with `upgrade-required` ({@link entitlementWithheld}), and the store
 * keeps what it held, for a viewer the map would draw it for nobody: the points of interest need
 * `map-pois`, and every other enrichment `map-overlays`, each held as the scope in view answers
 * it, which follows the organization's agreement and, under a publishable key, its safety rules
 * (the overlay allowlist). Turning one off is answered for every viewer. ctx is the first
 * positional parameter.
 */
export const setEnrichment: StudioToolDefinition<"studio.overlay.enrichment.set"> = {
  handler: (ctx, input) => {
    if (input.enabled) {
      const needs = input.overlay === POIS_OVERLAY_SLUG ? "map-pois" : "map-overlays";
      if (!ctx.viewer.hasEntitlement(needs)) {
        return entitlementWithheld(needs);
      }
    }

    ctx.ui.getState().setEnrichment(input.overlay, input.enabled);

    return {
      ok: true,
      summary: input.enabled
        ? `Enabled the ${input.overlay} enrichment.`
        : `Disabled the ${input.overlay} enrichment.`,
    };
  },
};
