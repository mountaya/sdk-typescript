import { fetchLayers } from "../../layers/handlers/restLayers.js";
import type { StudioToolDefinition } from "../../viewer/rules/context.js";
import { activeStudioScope } from "../../viewer/rules/scope.js";
import type { CatalogOverlay } from "../contracts/snapshot.js";
import {
  buildOverlayCatalog,
  buildStudioSnapshot,
  selectionOf,
  summarizeItinerary,
} from "./snapshot.js";

/**
 * stateGet returns the full point-in-time studio snapshot: the same shape the
 * agent run is seeded with at start (active itinerary, selection, overlays,
 * viewport, unit/locale preferences, the classified overlay catalog, and the
 * activity vocabulary). The model calls it to REFRESH that state mid-run, after
 * it has changed the workspace (enabled an overlay, selected a segment), so it
 * never reasons over stale context. It reuses buildStudioSnapshot, so the
 * mid-run read and the start-of-run seed can never drift.
 *
 * It reads the ui store, the live map, the viewer seam, and the layers manifest,
 * tolerating an absent map/api. ctx is the first positional parameter.
 */
export const stateGet: StudioToolDefinition<"studio.state.get"> = {
  handler: async (ctx) => {
    const snapshot = await buildStudioSnapshot(ctx);

    return {
      data: snapshot,
      ok: true,
      summary: snapshot.itinerary
        ? `Studio state: itinerary “${snapshot.itinerary.name}” with ${snapshot.itinerary.segments.length} segment(s).`
        : "Studio state: no itinerary open.",
    };
  },
};

/**
 * listAvailable returns the classified overlay catalog: every overlay's slug, the
 * category that owns it, its inspection `kind` (vector | dem-surface |
 * raster-visual), whether it is timestamp-aware (a forecast the model must set a
 * timestamp on before sampling), and the zoom range it paints at. It is the
 * catalog that drives the model's correct tool choice: a vector overlay routes
 * to studio.overlay.sampleAt, a dem-surface one to the studio.terrain.* tools, a
 * raster-visual one is display-only. It reuses buildOverlayCatalog so the
 * classification matches the snapshot's catalog exactly.
 *
 * A viewer who does not hold `map-overlays` in the scope in view is offered none, and the
 * manifest is not requested for them. That answer follows the organization's agreement and,
 * under a publishable key, its safety rules (the overlay allowlist), so the summary names neither:
 * it says what is not drawn, as a verb's entitlement refusal does (`entitlementWithheld`). The
 * manifest is the one of the scope the studio is in ({@link activeStudioScope}), the same one the
 * map draws from.
 *
 * It needs the api seam (the manifest) and is a read. Returns a structured failure when
 * the api seam is absent. ctx is the first positional parameter.
 */
export const listAvailable: StudioToolDefinition<"studio.overlay.listAvailable"> = {
  handler: async (ctx) => {
    if (!ctx.api) {
      return { code: "no-api", error: "no data-api seam", ok: false };
    }

    if (!ctx.viewer.hasEntitlement("map-overlays")) {
      return {
        data: { overlays: [] },
        ok: true,
        summary:
          "0 overlay(s) available: the overlays are not drawn for this viewer in the scope in view.",
      };
    }

    const layers = await fetchLayers(ctx.api.client, ctx.api.cache, activeStudioScope(ctx));
    const overlays: CatalogOverlay[] = buildOverlayCatalog(layers.overlays ?? []);

    return {
      data: { overlays },
      ok: true,
      summary: `${overlays.length} overlay(s) available.`,
    };
  },
};

/**
 * getActiveOverlay returns the studio's active overlay state: the single base
 * overlay (null = none), the stacked enrichment slugs, the base terrain slug, and
 * the shared overlay timestamp (RFC3339; null = now). It is the thin selector the
 * model reads to learn which layers are currently on before deciding what to
 * enable or sample. It reads the ui store, so it needs neither the map nor the
 * api, and is a read declaring the "authenticated" capability. ctx is the first
 * positional parameter.
 */
export const getActiveOverlay: StudioToolDefinition<"studio.overlay.getActive"> = {
  handler: (ctx) => {
    const ui = ctx.ui.getState();

    return {
      data: {
        active: ui.activeOverlay,
        enrichments: [...ui.activeEnrichments],
        terrain: ui.terrain,
        timestamp: ui.overlayTimestamp,
      },
      ok: true,
      summary: ui.activeOverlay ? `Active overlay: ${ui.activeOverlay}.` : "No active overlay.",
    };
  },
};

/**
 * getActiveItinerary returns the active itinerary's summary (id, name, the
 * per-segment id/name/mode/length-km/elevation, and the per-waypoint
 * id/name/position/mode), or null when none is open. It is the thin selector the
 * model reads to learn what "this route" / "this segment" refers to, and to
 * re-read each segment's stored elevation profile (ascent/descent, altitude
 * min/max, steepest up/down gradient) fresh, without pulling the full snapshot. It
 * reuses the snapshot's summarizeItinerary, so its shape (itinerary wrapper plus
 * the per-entry elevation metrics) matches studio.state.get exactly. It reads
 * the ui store, so it needs neither the map nor the api. ctx is the first
 * positional parameter.
 */
export const getActiveItinerary: StudioToolDefinition<"studio.itinerary.getActive"> = {
  handler: (ctx) => {
    const itinerary = summarizeItinerary(ctx.ui.getState().activeItinerary);
    if (!itinerary) {
      return { data: { itinerary: null }, ok: true, summary: "No itinerary is open." };
    }

    return {
      data: { itinerary },
      ok: true,
      summary: `Itinerary “${itinerary.name}”: ${itinerary.segments.length} segment(s), ${itinerary.waypoints.length} waypoint(s).`,
    };
  },
};

/**
 * getSelection returns the studio's current selection: a focused segment or
 * waypoint by id, or null when nothing is focused (the whole itinerary shows). It
 * is the thin selector the model reads to resolve "this" in a prompt to a
 * concrete entity. It reads the ui store, so it needs neither the map nor the
 * api. ctx is the first positional parameter.
 */
export const getSelection: StudioToolDefinition<"studio.selection.get"> = {
  handler: (ctx) => {
    // The members the output states and no other, whatever else the store's object holds.
    const selection = selectionOf(ctx.ui.getState());

    return {
      data: { selection },
      ok: true,
      summary: selection ? `Selected ${selection.kind}: ${selection.id}.` : "Nothing is selected.",
    };
  },
};

/**
 * getView returns the live map camera (center [lng, lat], zoom, and bearing in
 * degrees) read off the live map client. It is the thin selector the model
 * reads to learn where the map is looking. Returns a structured failure when no
 * map is mounted (a render-free surface) so the model sees the viewport as
 * unavailable rather than a zeroed default. ctx is the first positional
 * parameter.
 */
export const getView: StudioToolDefinition<"studio.map.getView"> = {
  handler: (ctx) => {
    const { map } = ctx;
    if (!map) {
      return { code: "no-map", error: "no map is currently mounted", ok: false };
    }

    const viewport = map.getViewport();

    return {
      data: { bearing: map.getBearing(), center: viewport.center, zoom: viewport.zoom },
      ok: true,
      summary: `View centered at [${viewport.center[0]}, ${viewport.center[1]}], zoom ${viewport.zoom}.`,
    };
  },
};
