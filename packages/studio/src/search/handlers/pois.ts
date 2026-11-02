import type { StudioToolDefinition } from "../../viewer/rules/context.js";
import { entitlementWithheld } from "../../viewer/rules/viewer.js";

/**
 * setPoiGroup toggles a single POI group (e.g. water, lodging, health) on or
 * off. The store flips the group in activePoiGroups and reconciles the whole-
 * source `pois` enrichment so the source is present iff at least one group is
 * visible: turning the last group off removes the source, turning one back on
 * re-adds it. The rendering hook reads the resulting group set to show or hide
 * the group's manifest layers.
 *
 * Showing a group is refused with `upgrade-required` ({@link entitlementWithheld}) for a viewer
 * who does not hold `map-pois`, and the store keeps what it held: the map draws no point of
 * interest for them. Hiding one is answered for every viewer. ctx is the first positional
 * parameter.
 */
export const setPoiGroup: StudioToolDefinition<"studio.overlay.pois.group.set"> = {
  handler: (ctx, input) => {
    if (input.enabled && !ctx.viewer.hasEntitlement("map-pois")) {
      return entitlementWithheld("map-pois");
    }

    ctx.ui.getState().setPoiGroup(input.group, input.enabled);

    return {
      ok: true,
      summary: input.enabled
        ? `Showed the ${input.group} POI group.`
        : `Hid the ${input.group} POI group.`,
    };
  },
};

/**
 * setPoiDisplay shows every POI group (enabled) or hides every group (disabled)
 * in one call: the show-all / hide-all switch the overlay menu header drives.
 * It delegates to the store's setAllPoiGroups, which runs the same `pois`
 * enrichment reconcile as a single-group toggle, so hiding all removes the
 * source and showing all re-adds it.
 *
 * Showing them is refused to a viewer who does not hold `map-pois`, as {@link setPoiGroup}
 * refuses showing one. ctx is the first positional parameter.
 */
export const setPoiDisplay: StudioToolDefinition<"studio.overlay.pois.display.set"> = {
  handler: (ctx, input) => {
    if (input.enabled && !ctx.viewer.hasEntitlement("map-pois")) {
      return entitlementWithheld("map-pois");
    }

    ctx.ui.getState().setAllPoiGroups(input.enabled);

    return {
      ok: true,
      summary: input.enabled ? "Showed every POI group." : "Hid every POI group.",
    };
  },
};
