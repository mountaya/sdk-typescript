import type { RestSchema } from "@mountaya/client";
import { segmentGeometries, segmentsForSelection } from "@mountaya/elements/data";
import { boundsOf, segmentLineCoordinates } from "@mountaya/elements/geo";
import { findOverlay } from "@mountaya/elements/layers";
import type { MapClient } from "@mountaya/elements/map-client";
import { METERS_PER_KILOMETER } from "@mountaya/elements/units";

import type { StudioToolOutputs } from "../../bus/contracts/studioTools.js";
import type { ToolFailure } from "../../bus/rules/types.js";
import { studioSeamAbsences } from "../../seams/rules/seams.js";
import { pointAtFraction, segmentLengthMeters } from "../../segments/rules/metrics.js";
import type { StudioToolContext, StudioToolDefinition } from "../../viewer/rules/context.js";
import { activeStudioScope } from "../../viewer/rules/scope.js";
import { entitlementWithheld } from "../../viewer/rules/viewer.js";
import { fetchLayers, loadedLayers } from "./restLayers.js";

type Overlay = RestSchema.Overlay;

/**
 * setOverlay activates a map overlay by slug, or clears the active overlay when passed null.
 *
 * A slug is refused with `upgrade-required` ({@link entitlementWithheld}) for a viewer who does
 * not hold `map-overlays`, and the store keeps what it held: the scope in view answers it, from
 * the organization's agreement and, under a publishable key, its safety rules (the overlay
 * allowlist), and where it is not held the map draws no overlay, the layers picker offers none
 * and the sample tools refuse. A clear is answered for every viewer, so an overlay left from a
 * scope that drew it can always be taken off. A host seeding an overlay from a link reads the
 * viewer first, since a refusal here keeps nothing for later. ctx is the first positional
 * parameter.
 */
export const setOverlay: StudioToolDefinition<"studio.overlay.set"> = {
  handler: (ctx, input) => {
    if (input.overlay !== null && !ctx.viewer.hasEntitlement("map-overlays")) {
      return entitlementWithheld("map-overlays");
    }

    ctx.ui.getState().setActiveOverlay(input.overlay);

    return {
      ok: true,
      summary: input.overlay ? `Activated the ${input.overlay} overlay.` : "Cleared the overlay.",
    };
  },
};

/**
 * setOverlayCategory sets the active overlay category slug shown in the layers panel, or clears
 * the explicit choice when passed null, so a user's category pick sticks even after an overlay
 * activates. ctx is the first positional parameter.
 */
export const setOverlayCategory: StudioToolDefinition<"studio.overlay.category.set"> = {
  handler: (ctx, input) => {
    ctx.ui.getState().setActiveOverlayCategorySlug(input.slug);

    return {
      ok: true,
      summary: input.slug
        ? `Showed the ${input.slug} overlay category.`
        : "Cleared the overlay category choice.",
    };
  },
};

/**
 * SAMPLE_COUNT_DEFAULT is how closely this studio reads a route when the caller did not say.
 * A handler's judgement rather than the contract's: the published schema bounds the count and
 * leaves the choice here, because what is affordable depends on who is sampling. Twelve points
 * read a day's route closely enough to see a change along it.
 */
const SAMPLE_COUNT_DEFAULT = 12;

/**
 * PreparedVectorOverlay is the armed state sampleVectorOverlay hands back: the map
 * the caller frames + samples on, plus the resolved vector layer ids the query is
 * scoped to (returned for the caller's summary / diagnostics). The overlay is
 * already enabled and the query already scoped, so the caller only frames, awaits
 * the render, and samples.
 */
interface PreparedVectorOverlay {
  layerIds: string[];
  map: MapClient;
}

/** noMapMounted is the refusal of a sample while no map is mounted to read the overlay from. */
const noMapMounted: ToolFailure = {
  code: "no-map",
  error: "no map is currently mounted",
  ok: false,
};

/**
 * sampleVectorOverlay is the preparation every vector overlay read shares, a point sample and a
 * sample along a segment alike: it resolves the overlay in the layers manifest, makes it the
 * active overlay so the reader sees the layer the agent reasons about, and scopes the
 * overlay-feature query to that overlay's vector layers.
 *
 * It answers a refusal, and writes nothing, when the read cannot be made:
 *
 * - `upgrade-required` ({@link entitlementWithheld}) for a viewer who does not hold
 *   `map-overlays`, before anything else is read: the scope in view answers it, from the
 *   organization's agreement and, under a publishable key, its safety rules (the overlay
 *   allowlist), and where it is not held a map draws no overlay, so a sample would read nothing
 *   and answer `covered: false` where the truth is a refusal. It is the gate a map draws by and a
 *   layers picker offers by;
 * - `no-map` or `no-api` when that seam is absent, the map read again once the manifest is in
 *   since a host may unmount it meanwhile;
 * - `not-found` for a slug the manifest does not hold, naming `studio.overlay.listAvailable`,
 *   where a caller learns the slugs it does hold;
 * - `invalid-input` for an overlay with no vector layer (a raster or a terrain surface), which
 *   carries no feature to read, naming the terrain tools that read a surface.
 *
 * The query scope is set here and not left to a binding: a binding scopes the query when it
 * reacts to the store, which a tool cannot await, and setting the same scope twice is
 * harmless. Mounting the overlay's tiles stays the binding's, in reaction to the active
 * overlay written here. A `timestamp` (a forecast read at a named instant) is written to the
 * shared overlay timestamp first, so the tiles are fetched for it.
 *
 * The caller frames what it samples, awaits the overlay and its render ({@link overlayDrawn})
 * and queries: this neither frames nor samples, so a point and a segment each keep their own
 * viewport.
 */
const sampleVectorOverlay = async (
  ctx: StudioToolContext,
  slug: string,
  timestamp?: string,
): Promise<PreparedVectorOverlay | ToolFailure> => {
  if (!ctx.viewer.hasEntitlement("map-overlays")) {
    return entitlementWithheld("map-overlays");
  }

  if (!ctx.map) {
    return noMapMounted;
  }

  if (!ctx.api) {
    return { code: "no-api", error: "no data-api seam", ok: false };
  }

  // The manifest the client or the host's cache already holds for the studio's scope answers a
  // sample, and a slug it lacks reads the manifest again, since an overlay published since is the
  // likely reason.
  const scope = activeStudioScope(ctx);
  const held = loadedLayers(ctx.api.client, ctx.api.cache, scope);
  const heldOverlay = held ? findOverlay({ overlays: held.overlays ?? [] }, slug) : null;
  const overlay =
    heldOverlay ??
    findOverlay(
      { overlays: (await fetchLayers(ctx.api.client, ctx.api.cache, scope)).overlays ?? [] },
      slug,
    );
  // Read again: a host may have unmounted the map while the manifest was read.
  const { map } = ctx;
  if (!map) {
    return noMapMounted;
  }

  if (!overlay) {
    return {
      code: "not-found",
      error: `sample overlay: the layers manifest holds no overlay "${slug}". studio.overlay.listAvailable lists the slugs it holds.`,
      ok: false,
    };
  }

  const layerIds = overlayVectorLayerIds(overlay);
  if (layerIds.length === 0) {
    return {
      code: "invalid-input",
      error: `sample overlay: "${slug}" has no vector layer to read a feature from (it is a raster or a terrain surface). The studio.terrain tools read a surface.`,
      ok: false,
    };
  }

  // A forecast overlay (weather, snow) reads at the shared overlay timestamp, so
  // set it before the tiles paint when the caller asked for a specific time.
  if (timestamp !== undefined) {
    ctx.ui.getState().setOverlayTimestamp(timestamp);
  }

  // The same store write studio.overlay.set performs, so the reader sees the layer the agent
  // is reading. Then the query is scoped to the overlay's own layers.
  ctx.ui.getState().setActiveOverlay(slug);
  map.setOverlayQueryLayers(layerIds);

  return { layerIds, map };
};

/**
 * OVERLAY_MOUNT_DEADLINE_MS is how long a sample waits for the overlay it enabled to be on the
 * map, in milliseconds. A binding mounts it within a turn or two of the store write, so the
 * deadline is met only where nothing mounts it: a host whose map reacts to no overlay, or a map
 * torn down meanwhile.
 */
const OVERLAY_MOUNT_DEADLINE_MS = 10_000;

/**
 * overlayDrawn waits until the overlay a sample enabled is on the map and its tiles have
 * rendered, and answers null. It answers a refusal when the map holds no such overlay once
 * {@link OVERLAY_MOUNT_DEADLINE_MS} has passed.
 *
 * A sample writes its overlay to the store and a binding mounts the tiles in reaction, a turn
 * or more later. Until then the map has nothing queued, so `waitForRender` alone resolves within
 * a frame over a map that holds none of the overlay, and the read that follows finds no feature.
 * So the overlay is awaited first (`MapClient.waitForCategoryOverlay`), then the render of its
 * tiles, which also covers a base-map switch that draws the overlay again.
 *
 * The wait for the overlay runs no timer of its own, so it is bounded here, through the clock
 * seam: a tool that never answers would hold its caller for good. `no-map`, because the map is
 * what did not show it, and the same call may find it drawn a moment later.
 */
const overlayDrawn = async (
  ctx: StudioToolContext,
  map: MapClient,
  slug: string,
): Promise<ToolFailure | null> => {
  const deadline = new AbortController();
  const cancel = (ctx.clock ?? studioSeamAbsences.clock).after(OVERLAY_MOUNT_DEADLINE_MS, () => {
    deadline.abort();
  });
  const mounted = await map.waitForCategoryOverlay(slug, { signal: deadline.signal });
  cancel();

  if (!mounted) {
    return {
      code: "no-map",
      error: `sample overlay: the map did not draw the "${slug}" overlay, so there is nothing to read from it yet. Try again in a moment.`,
      ok: false,
    };
  }

  await map.waitForRender();

  return null;
};

/**
 * sampleAt is the tiles-first vector overlay point read: it enables the overlay so the human
 * sees the layer the agent reasons about, scopes the query to the overlay's vector layers,
 * frames the point, waits for the tiles to paint, then reads the overlay's rendered vector
 * features at that exact [lng, lat]. It answers the feature properties the model reasons over
 * (the temperature or snow depth at a trailhead, say). It is the point counterpart to
 * sampleAlongSegment, sharing the same vector-overlay preparation.
 *
 * It needs both the map (the render it samples) and the api seam (the manifest), and is a read.
 * It answers the refusals `sampleVectorOverlay` lists (a viewer who does not hold
 * `map-overlays`, an absent seam, a slug the manifest does not hold, an overlay with no vector
 * layer) and makes no overlay active when it refuses. Once the overlay is active it reads only
 * after the map has drawn it ({@link overlayDrawn}), and answers `no-map` where the map never
 * does. ctx is the first positional parameter.
 */
export const sampleAt: StudioToolDefinition<"studio.overlay.sampleAt"> = {
  // Visible to the model, unlike the studio.terrain.sample* twins. Those are
  // hidden because a browser DEM read sees only tiles the map has already
  // rendered and the Data API answers the same question without that limit.
  // Weather and snow have no such server twin, so hiding this would leave the
  // model unable to read an overlay's numbers at all while the prompt still
  // tells it to. It samples what it enables and frames, so the viewport
  // argument does not carry over. It becomes hideable when overlay sampling
  // lands on the Data API.
  handler: async (ctx, input) => {
    const prepared = await sampleVectorOverlay(ctx, input.overlay, input.timestamp);
    if ("ok" in prepared) {
      return prepared;
    }

    const { map } = prepared;

    // Frame the point so the overlay paints around it, then wait for the overlay to be on the
    // map and for its tiles to settle before reading the rendered features there.
    map.fitBounds([input.lngLat[0], input.lngLat[1], input.lngLat[0], input.lngLat[1]]);
    const undrawn = await overlayDrawn(ctx, map, input.overlay);
    if (undrawn) {
      return undrawn;
    }

    const properties = map.queryOverlayFeaturesAt(input.lngLat);

    return {
      // covered says whether the overlay actually had a feature here, in the data
      // rather than only in the prose. An empty properties array reads as "no
      // reading", not as a reading of zero, and the difference decides whether the
      // model should say it does not know.
      data: {
        covered: properties.length > 0,
        lngLat: input.lngLat,
        overlay: input.overlay,
        properties,
      },
      ok: true,
      summary: `Sampled the ${input.overlay} overlay at [${input.lngLat[0]}, ${input.lngLat[1]}] (${properties.length} feature${properties.length === 1 ? "" : "s"}).`,
    };
  },
};

/**
 * SegmentOverlaySample is one point read along a segment, as the verb's output states it: its
 * cumulative distance from the segment start (km) and the overlay vector feature properties
 * rendered under it (empty when the overlay has no feature there at the queryable zoom).
 */
type SegmentOverlaySample =
  StudioToolOutputs["studio.overlay.sampleAlongSegment"]["samples"][number];

/**
 * sampleAlongSegment is the tiles-first perception read along a route: it enables an overlay so
 * the human sees the layer the agent reasons about, frames the segment, waits for the tiles to
 * paint, then samples the overlay's rendered vector features at evenly spaced points along the
 * segment line. It answers `[{ distanceKm, properties }]`, which the model reasons over (the
 * temperature along a route, say). It shares the vector-overlay preparation with sampleAt.
 * The segment is read in one framing: a route too long to fit at the queryable zoom is not
 * panned and sampled in pieces.
 *
 * It needs both the map (the render it samples) and the api seam (the manifest), and is
 * a read. It answers `no-session` with no itinerary open, `not-found` for a segment the open
 * itinerary does not hold and `invalid-input` for one with no line to read along, each before
 * the manifest is asked for, and then the refusals `sampleVectorOverlay` lists. It reads only
 * after the map has drawn the overlay ({@link overlayDrawn}), as `sampleAt` does. ctx is the
 * first positional parameter.
 */
export const sampleAlongSegment: StudioToolDefinition<"studio.overlay.sampleAlongSegment"> = {
  // Visible to the model, for the same reason as studio.overlay.sampleAt: the
  // terrain samplers are hidden because the Data API answers their question
  // without the viewport limit, and weather and snow have no such server twin
  // yet. It enables and frames what it samples, so it is not blind the way a
  // raw DEM read is.
  handler: async (ctx, input) => {
    const itinerary = ctx.ui.getState().activeItinerary;
    if (!itinerary) {
      return { code: "no-session", error: "no itinerary is currently open", ok: false };
    }

    const segment = segmentsForSelection(itinerary, input.segmentId)[0];
    if (!segment) {
      return { code: "not-found", error: `segment not found: ${input.segmentId}`, ok: false };
    }

    const lineCoordinates = segmentLineCoordinates(segment.geojson);
    if (lineCoordinates.length < 2) {
      return {
        code: "invalid-input",
        error: `segment ${input.segmentId} has no line geometry`,
        ok: false,
      };
    }

    const prepared = await sampleVectorOverlay(ctx, input.overlay, input.timestamp);
    if ("ok" in prepared) {
      return prepared;
    }

    const { map } = prepared;

    const bounds = boundsOf(segmentGeometries([segment]));
    if (bounds) {
      map.fitBounds(bounds);
    }

    const undrawn = await overlayDrawn(ctx, map, input.overlay);
    if (undrawn) {
      return undrawn;
    }

    const totalKm = segmentLengthMeters(segment.geojson) / METERS_PER_KILOMETER;
    const samples = input.samples ?? SAMPLE_COUNT_DEFAULT;
    const readings: SegmentOverlaySample[] = [];
    for (let index = 0; index < samples; index += 1) {
      const fraction = index / (samples - 1);
      const point = pointAtFraction(segment.geojson, fraction);
      if (!point) {
        continue;
      }

      readings.push({
        distanceKm: fraction * totalKm,
        properties: map.queryOverlayFeaturesAt(point),
      });
    }

    const withFeatures = readings.filter((reading) => reading.properties.length > 0).length;

    return {
      // count and coveredCount ride the DATA, not just the summary. The model
      // reasons over the payload, and without the coverage number at the root it
      // can average temperature across points that returned nothing and report the
      // result as if the whole route were sampled.
      data: {
        count: readings.length,
        coveredCount: withFeatures,
        overlay: input.overlay,
        samples: readings,
        totalDistanceKm: totalKm,
      },
      ok: true,
      summary: `Sampled the ${input.overlay} overlay at ${readings.length} points along segment ${input.segmentId} (${withFeatures} with features).`,
    };
  },
};

/**
 * overlayVectorLayerIds answers the ids of an overlay's vector tile layers, the set an
 * overlay-feature query is scoped to. A raster overlay carries none and answers an empty list.
 * A binding scopes its own query from the same sources, so a tool and a binding read one set.
 */
const overlayVectorLayerIds = (overlay: Overlay): string[] =>
  overlay.sources
    .filter((source) => source.type === "vector")
    .flatMap((source) => source.layers.map((layer) => layer.id));
