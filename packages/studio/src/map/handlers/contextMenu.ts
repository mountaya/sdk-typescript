import type { ZodError } from "zod";

import type { OverlayFeature } from "@mountaya/elements/map-client";
import { classifySteepness, STEEPNESS_OVERLAY_SLUG } from "@mountaya/elements/profile";

import type { ToolFailure } from "../../bus/rules/types.js";
import type { StudioToolDefinition } from "../../viewer/rules/context.js";
import { overlayFeatureSchema, poiInfoSchema } from "../rules/mapEvents.js";
import { terrainChannelsOf } from "../rules/terrainReading.js";

/** The lists a right-click reads off the map, each validated before it is stored. */
const poiListSchema = poiInfoSchema.array();
const overlayFeatureListSchema = overlayFeatureSchema.array();

/**
 * notWhatTheMenuHolds answers the refusal for a list a map client handed over that the menu's
 * slot cannot hold, naming the method that answered it: a value in another shape than the
 * client's type states, or a number that is not finite. `internal`, since nothing the caller
 * sent is wrong.
 */
const notWhatTheMenuHolds = (method: string, error: ZodError): ToolFailure => {
  const issue = error.issues[0];
  const where = issue ? `at ${issue.path.join(".") || "the list"}: ${issue.message}` : "no detail";

  return {
    code: "internal",
    error: `open context menu: the map client's ${method} answered a value the menu cannot hold (${where}), so nothing is stored.`,
    ok: false,
  };
};

/**
 * openContextMenu opens the right-click context menu at a [lng, lat]. It is a
 * client tool driving the map surface: it reads the map to project the
 * coordinate to a container pixel, to query the points-of-interest rendered
 * there, and to query the active overlay's vector features under the cursor,
 * then writes the menu slot in the UI store. It guards on a mounted map and
 * returns a structured failure rather than throwing when none is present, so an
 * agent open before the map exists is a clean no-op. The public embedded studio
 * shows the same read-only right-click readouts (elevation, POI, overlay, zone)
 * the authenticated studio does; the popup's only authoring affordance (add
 * waypoint) is itself editor-gated and hidden on the embed, so the menu surfaces
 * readouts alone there. ctx is the first positional parameter.
 *
 * The points of interest and the overlay's vector features are validated with `poiInfoSchema`
 * and `overlayFeatureSchema` before the slot is written. A map client that answers either list
 * in another shape, or with a number that is not finite, is refused with `internal` and
 * nothing is stored, so every reader of the slot reads a parsed value.
 *
 * The terrain reading is read as `studio.terrain.sampleAt` reads it ({@link terrainChannelsOf}):
 * a channel that is no finite number is dropped, the menu opens over the channels the reading
 * does hold, and a reading that holds none appends nothing.
 */
export const openContextMenu: StudioToolDefinition<"studio.contextmenu.open"> = {
  handler: (ctx, input) => {
    if (!ctx.map) {
      return { code: "no-map", error: "no map is currently mounted", ok: false };
    }

    const point = ctx.map.project(input.lngLat);
    const pois = poiListSchema.safeParse(ctx.map.queryPoisAt(input.lngLat));
    if (!pois.success) {
      return notWhatTheMenuHolds("queryPoisAt", pois.error);
    }

    const vectorFeatures = overlayFeatureListSchema.safeParse(
      ctx.map.queryOverlayFeaturesAt(input.lngLat),
    );
    if (!vectorFeatures.success) {
      return notWhatTheMenuHolds("queryOverlayFeaturesAt", vectorFeatures.error);
    }

    // The zone under the cursor (null when the right-click did not land inside
    // one). It rides through to the store slot so the popup can render the zone's
    // details (description, level, the active window) alongside the POI and
    // overlay readouts, resolved from the same map the pixel/POI/overlay come from.
    const zone = ctx.map.zoneAtPoint(input.lngLat);
    // The map returns an always-on terrain readout (elevation, slope, aspect)
    // whenever 3D terrain is loaded under the cursor; the readout rides the
    // same OverlayFeature shape as the vector-tile features so the popup
    // renders both sources through one path (humanizeOverlayKey). When the
    // slope steepness overlay is active and drawn, attach the steepness-band
    // classification derived from the sampled slope: the only
    // overlay-conditional field. The store keeps a slug a link named for a
    // viewer who does not hold `map-overlays`, whose map draws no overlay, so
    // the band is read under the same gate the map draws by.
    const reading = terrainChannelsOf(ctx.map.sampleOverlayAt(input.lngLat));
    const overlayFeatures = vectorFeatures.data;
    if (reading) {
      const enriched: OverlayFeature = {};
      for (const [channel, value] of Object.entries(reading)) {
        if (value !== undefined) {
          enriched[channel] = value;
        }
      }

      const steepnessClass =
        ctx.ui.getState().activeOverlay === STEEPNESS_OVERLAY_SLUG &&
        reading.slope !== undefined &&
        ctx.viewer.hasEntitlement("map-overlays")
          ? classifySteepness(reading.slope)
          : null;
      if (steepnessClass !== null) {
        enriched.steepness_class = steepnessClass;
      }

      overlayFeatures.push(enriched);
    }

    ctx.ui.getState().setContextMenu({
      lngLat: input.lngLat,
      overlayFeatures,
      point,
      pois: pois.data,
      zone,
    });

    const [lng, lat] = input.lngLat;

    return { ok: true, summary: `Opened the context menu at ${lng}, ${lat}.` };
  },
};

/**
 * closeContextMenu closes the right-click context menu by clearing the menu
 * slot. It writes only the UI store and pairs with the open above. ctx is the
 * first positional parameter.
 */
export const closeContextMenu: StudioToolDefinition<"studio.contextmenu.close"> = {
  handler: (ctx) => {
    ctx.ui.getState().setContextMenu(null);

    return { ok: true, summary: "Closed the context menu." };
  },
};
