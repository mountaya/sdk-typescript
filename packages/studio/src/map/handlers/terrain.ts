import type { Layers, Mountaya } from "@mountaya/client";
import { segmentsForSelection } from "@mountaya/elements/data";
import { segmentLineCoordinates } from "@mountaya/elements/geo";
import type { MapClient } from "@mountaya/elements/map-client";
import { classifySteepness } from "@mountaya/elements/profile";

import type { StudioToolInputs, StudioToolOutputs } from "../../bus/contracts/studioTools.js";
import type { ToolFailure, ToolResult } from "../../bus/rules/types.js";
import { selectBaseMapLocked } from "../../chrome/stores/uiStore.js";
import type { StudioCache } from "../../data/rules/cache.js";
import { fetchLayers, loadedLayers } from "../../layers/handlers/restLayers.js";
import type { TerrainVariant } from "../../search/rules/params.js";
import { pointAtFraction } from "../../segments/rules/metrics.js";
import type { StudioToolContext, StudioToolDefinition } from "../../viewer/rules/context.js";
import { AREA_GRID_MIN } from "../contracts/terrain.js";
import { type OverlaySampleResult, terrainChannelsOf } from "../rules/terrainReading.js";

/** What `studio.terrain.set` is asked for: a terrain's slug and, when one is named, its tint. */
type TerrainChoice = StudioToolInputs["studio.terrain.set"];

/** listsTerrain answers whether `layers` lists a terrain under `slug`. */
const listsTerrain = (layers: Layers, slug: string): boolean =>
  layers.terrains.some((terrain) => terrain.slug === slug);

/**
 * The `studio.terrain.set` dispatched last per studio, counted and keyed by its UI store.
 *
 * A switch whose manifest is read settles after the switches dispatched meanwhile. Each
 * dispatch takes the next count as it begins, on every path, and a switch whose manifest is
 * read again writes the store only while its count is still the latest: an earlier pick never
 * overwrites a later one. The count is also the name a pick is recorded under while a pick
 * written ahead waits on its manifest ({@link UnheldPicks}).
 */
const latestSwitches = new WeakMap<StudioToolContext["ui"], number>();

/** The base terrain a studio's store holds: the slug, and the tint it is drawn in. */
interface StoredTerrain {
  readonly terrain: string;
  readonly variant: TerrainVariant;
}

/**
 * RecordedWrite is one entry of a studio's {@link UnheldPicks}: a pick the verb stored, or a
 * value another hand stored that the verb met in the store.
 */
interface RecordedWrite {
  /** What the store was put on. */
  readonly choice: TerrainChoice;
  /**
   * The count of the dispatch that stored it ({@link latestSwitches}), or null for a value no
   * pick of the verb stored (a host writing its own store), which no refusal takes back.
   */
  readonly ticket: number | null;
}

/**
 * UnheldPicks is the record of one studio's store while a pick written to it ahead of its
 * manifest ({@link storeAhead}) still waits on the read: what the store held before the first
 * such pick, and every write since that the verb made or met, on any of its paths.
 *
 * It is what a refused pick is taken back against ({@link takeBack}). The refusal lands after
 * later picks were stored, by the same path or by another, so what the refused pick alone wrote
 * is told apart from theirs by playing the record with it and without it.
 */
interface UnheldPicks {
  /** What the store held before the first pick written ahead. */
  readonly before: StoredTerrain;
  /** How many picks written ahead still wait on their read. */
  pending: number;
  /**
   * Every write since, in the order stored. A pick is stored in the order dispatched: one whose
   * manifest is read again is stored only while it is the latest. A refused pick leaves the
   * list, and a value another hand stored never does.
   */
  readonly written: RecordedWrite[];
}

/** The {@link UnheldPicks} of each studio, keyed by its UI store, while any waits on its read. */
const unheldPicks = new WeakMap<StudioToolContext["ui"], UnheldPicks>();

/**
 * standingOf plays a record: what a store that held `before` holds once each pick of `written`
 * is applied in order, a pick that names no tint keeping the one before it.
 */
const standingOf = (before: StoredTerrain, written: Iterable<RecordedWrite>): StoredTerrain => {
  let standing = before;
  for (const { choice } of written) {
    standing = { terrain: choice.terrain, variant: choice.variant ?? standing.variant };
  }

  return standing;
};

/**
 * recordWhatStands puts on a record what the store holds where that is none of the record's: a
 * value another hand stored since the last write the record holds (a host writing its own
 * store). It goes on under no count, ahead of the pick about to be stored, so a pick that is
 * taken back lands on it.
 */
const recordWhatStands = (ui: StudioToolContext["ui"], picks: UnheldPicks): void => {
  const held = ui.getState();
  const standing = standingOf(picks.before, picks.written);
  if (held.terrain !== standing.terrain || held.terrainVariant !== standing.variant) {
    picks.written.push({
      choice: { terrain: held.terrain, variant: held.terrainVariant },
      ticket: null,
    });
  }
};

/**
 * storeTerrain writes the chosen terrain, and its tint when one is named, to the UI store and
 * answers the switch. While an edit holds the base map the answer says the switch waits for
 * the edit's end.
 *
 * `ticket` is the dispatch's count. While a pick written ahead waits on its manifest, the pick
 * stored here goes on the studio's record under it, whichever path stores it, behind what
 * another hand stored before it ({@link recordWhatStands}).
 */
const storeTerrain = (
  ctx: StudioToolContext,
  choice: TerrainChoice,
  ticket: number,
): ToolResult<undefined> => {
  const picks = unheldPicks.get(ctx.ui);
  if (picks) {
    recordWhatStands(ctx.ui, picks);
  }

  ctx.ui.getState().setTerrain(choice.terrain);
  if (choice.variant) {
    ctx.ui.getState().setTerrainVariant(choice.variant);
  }

  picks?.written.push({ choice, ticket });

  return {
    ok: true,
    summary: selectBaseMapLocked(ctx.ui.getState())
      ? `Terrain set to ${choice.terrain}. An edit holds the base map, so the switch applies when the edit ends.`
      : `Terrain set to ${choice.terrain}.`,
  };
};

/**
 * takeBack undoes a pick that was written ahead and then refused: the pick leaves the record,
 * and the store is put on what the record plays to without it.
 *
 * Member by member, and only where the store still holds what the record played to with the
 * pick. A later pick's slug, and a tint a later pick named, are what the record plays to either
 * way, so they stay. A value another hand stored after the pick (a host writing its own store)
 * is not what the record played to, and stays as well. One stored before the pick is on the
 * record ({@link recordWhatStands}), and is what the store is put back on.
 */
const takeBack = (ui: StudioToolContext["ui"], picks: UnheldPicks, ticket: number): void => {
  const withIt = standingOf(picks.before, picks.written);
  const at = picks.written.findIndex((write) => write.ticket === ticket);
  if (at !== -1) {
    picks.written.splice(at, 1);
  }

  const withoutIt = standingOf(picks.before, picks.written);

  const held = ui.getState();
  if (held.terrain === withIt.terrain && held.terrain !== withoutIt.terrain) {
    held.setTerrain(withoutIt.terrain);
  }

  if (held.terrainVariant === withIt.variant && held.terrainVariant !== withoutIt.variant) {
    held.setTerrainVariant(withoutIt.variant);
  }
};

/**
 * terrainNotFound is the refusal for a slug `layers` does not list. It names the terrains the
 * manifest does list, so a caller picks one of them, and says so when it lists none.
 */
const terrainNotFound = (layers: Layers, slug: string): ToolFailure => {
  const held = layers.terrains.map((terrain) => terrain.slug);

  return {
    code: "not-found",
    error: `set terrain: the layers manifest holds no terrain "${slug}". ${
      held.length > 0 ? `It holds: ${held.join(", ")}.` : "It lists no terrain."
    }`,
    ok: false,
  };
};

/**
 * The first read of the manifest in flight for each client, so the picks written ahead of it
 * share one request and are answered in the order they were dispatched.
 */
const firstReads = new WeakMap<Mountaya, Promise<Layers | null>>();

/**
 * readFirstManifest reads the manifest for a client that has read none, once however many picks
 * wait on it, and resolves null for a read that failed. It never rejects.
 */
const readFirstManifest = (
  client: Mountaya,
  cache: StudioCache | undefined,
): Promise<Layers | null> => {
  const inFlight = firstReads.get(client);
  if (inFlight) {
    return inFlight;
  }

  const read = fetchLayers(client, cache)
    .catch(() => null)
    .finally(() => {
      firstReads.delete(client);
    });
  firstReads.set(client, read);

  return read;
};

/**
 * storeAhead is `studio.terrain.set` on a client that has read no manifest, where the host's
 * cache holds none either: the pick is in the store before the dispatch yields, and is held
 * against the manifest once it is read.
 *
 * The write comes first because a cold start relies on it: the verb seeds a terrain from a link
 * or an embed's configuration, and a request awaited ahead of the write would let the map draw
 * the default terrain first. The answer waits on the read, and nothing else does.
 *
 * A slug the manifest lists stands. One it lacks is refused with `not-found`, and what the pick
 * wrote is taken back ({@link takeBack}): the store reads as if the pick had not been made,
 * whatever was picked after it and whichever path stored that. A manifest that cannot be read
 * refuses nothing, since nothing then says the slug is wrong, and the pick stands as the
 * preference it is.
 */
const storeAhead = (
  ctx: StudioToolContext,
  client: Mountaya,
  choice: TerrainChoice,
  ticket: number,
): Promise<ToolResult<undefined>> => {
  const { ui } = ctx;
  const before = ui.getState();
  const picks = unheldPicks.get(ui) ?? {
    before: { terrain: before.terrain, variant: before.terrainVariant },
    pending: 0,
    written: [],
  };
  picks.pending += 1;
  unheldPicks.set(ui, picks);
  const stored = storeTerrain(ctx, choice, ticket);

  return readFirstManifest(client, ctx.api?.cache).then((layers) => {
    picks.pending -= 1;
    if (picks.pending === 0) {
      unheldPicks.delete(ui);
    }

    if (layers === null || listsTerrain(layers, choice.terrain)) {
      return stored;
    }

    takeBack(ui, picks, ticket);

    return terrainNotFound(layers, choice.terrain);
  });
};

/**
 * setTerrain switches the studio's base layer to a terrain by slug and, when one is supplied,
 * its light or dark tint, through the UI store. It is a display verb: the embedded studio seeds
 * its base terrain and tint from the organization's embed configuration through it, and the
 * in-app terrain switcher changes the slug alone.
 *
 * A slug the layers manifest does not hold is refused with `not-found`, naming the slugs it
 * does hold, and nothing is stored: answering "set" for a mistyped slug would report a switch
 * the map never makes, since a stored slug the manifest lacks draws the first terrain
 * (`resolveBaseTerrain`). The slug is held against the manifest this context's client last
 * read (`loadedLayers`) and, when that one lacks it, against the manifest read again
 * (`fetchLayers`): a manifest gains terrains while a client lives, and a binding that reads it
 * through its own cache can offer one the remembered copy does not list. A read that fails
 * leaves the remembered manifest to answer.
 *
 * A slug the remembered manifest lists is in the store before the dispatch yields, and no
 * request is made for it. So is any slug while the client has read no manifest, which is what a
 * cold start relies on ({@link storeAhead}): that pick is then held against the manifest the
 * handler reads for it, once for the client, and a slug it lacks is refused with what the pick
 * wrote taken back. The store then reads as if the pick had not been made: on what stood before
 * it, with every pick stored since, by this path or another, as it stands. A context with no
 * data seam has no manifest to read, and its slug is stored as the preference it is.
 *
 * While an edit holds the base map (a segment, a waypoint or a zone session) the terrain is
 * stored all the same and the answer says so: a map client keeps the switch and applies it
 * when the edit ends, so the answer tells a caller the base layer has not changed yet.
 *
 * Of two switches in flight the later dispatch is the one stored ({@link latestSwitches}). A
 * switch whose manifest is read again stores nothing once a later one was dispatched, and
 * answers `ok` with a summary that says so. A slug the fresh manifest lacks is refused all the
 * same.
 */
export const setTerrain: StudioToolDefinition<"studio.terrain.set"> = {
  handler: (ctx, input) => {
    const ticket = (latestSwitches.get(ctx.ui) ?? 0) + 1;
    latestSwitches.set(ctx.ui, ticket);

    const client = ctx.api?.client;
    if (!client) {
      return storeTerrain(ctx, input, ticket);
    }

    const remembered = loadedLayers(client, ctx.api?.cache);
    if (!remembered) {
      return storeAhead(ctx, client, input, ticket);
    }

    if (listsTerrain(remembered, input.terrain)) {
      return storeTerrain(ctx, input, ticket);
    }

    return fetchLayers(client, ctx.api?.cache)
      .catch(() => remembered)
      .then((layers) => {
        if (!listsTerrain(layers, input.terrain)) {
          return terrainNotFound(layers, input.terrain);
        }

        if (latestSwitches.get(ctx.ui) !== ticket) {
          return {
            ok: true,
            summary: `Left the terrain as it is: a later switch replaced the one to ${input.terrain}.`,
          };
        }

        return storeTerrain(ctx, input, ticket);
      });
  },
};

/**
 * SAMPLES_DEFAULT is how closely this studio reads a segment when the caller did not say. A
 * handler's judgement rather than the contract's: twelve points read a day's route closely
 * enough to see the surface change along it.
 */
const SAMPLES_DEFAULT = 12;

/** AREA_GRID_DEFAULT is the per-axis resolution an omitted cols/rows resolves to. */
const AREA_GRID_DEFAULT = 8;

/**
 * AREA_CELLS_MAX caps the total cell count of an area sample (cols × rows). Each
 * cell is one DEM read through the same per-point reader the point/segment
 * samplers use, so an unbounded grid would issue thousands of synchronous reads
 * and stall the frame. When a caller's cols × rows exceeds this, the grid is
 * clamped down to the largest cols × rows that fits while preserving the
 * requested aspect, and the clamp is reported in the result so the agent can
 * coarsen deliberately rather than silently losing resolution.
 */
const AREA_CELLS_MAX = 256;

/**
 * TERRAIN_NOT_LOADED_REASON is the reason of the structured outcome the DEM samplers return
 * when the client DEM yields no value at a point: terrain is not enabled in this session, or
 * the point falls outside the loaded terrain coverage. It is an `ok` result (not a throw)
 * carrying a `loaded: false` flag and a `reason` the model reads to decide whether to enable
 * terrain rather than conclude the surface is flat. The studio bakes 3D terrain into every
 * session, so an unloaded sample usually means the point is off coverage: frame it first, then
 * sample again.
 */
const TERRAIN_NOT_LOADED_REASON =
  "no terrain sample at this point: 3D terrain is not loaded here. Frame the point on the map (it must be in view with terrain active) and re-sample, or enable terrain.";

/**
 * sampleDem reads the client DEM at one [lng, lat] through the map's `sampleOverlayAt` and
 * answers the elevation, slope and aspect it holds, with the steepness band of a slope that
 * has one (`classifySteepness`, the derivation the right-click readout applies, so a tool and
 * the tooltip state one number). Null when the DEM has no value there: terrain off, or the
 * point off the loaded coverage.
 *
 * The reading is read through {@link terrainChannelsOf}, as the context menu reads it: a
 * channel is kept when it is a finite number and dropped otherwise, and a reading that holds
 * no channel at all is no reading. Nothing here throws, since each sampler promises a
 * structured outcome. Every terrain sampler reads the DEM through it, so all read it alike.
 */
const sampleDem = (map: MapClient, lngLat: [number, number]): OverlaySampleResult | null => {
  const sample = terrainChannelsOf(map.sampleOverlayAt(lngLat));
  if (!sample) {
    return null;
  }

  if (sample.slope !== undefined) {
    const steepnessClass = classifySteepness(sample.slope);
    if (steepnessClass !== null) {
      sample.steepness_class = steepnessClass;
    }
  }

  return sample;
};

/**
 * terrainSampleAt reads the surface at one [lng, lat] from the client DEM: elevation
 * (meters), slope (degrees), and aspect (0..360° compass bearing pointing downhill). It is the
 * surface-analysis path the dem-surface overlays (steepness, aspectslope) are read through,
 * distinct from the vector overlay sampleAt: the "how steep is it here" and "which way does
 * this face" reader.
 *
 * It needs the map, since the DEM it samples is the one the browser holds.
 * Returns the not-loaded outcome ({@link TERRAIN_NOT_LOADED_REASON}), an `ok` result and not a
 * throw, when the DEM has no value at the point, with terrain off or the point off the loaded
 * coverage, so the model can frame and sample again or enable terrain rather than read the
 * absence as flat ground. Returns a structured failure when no map is mounted. ctx is the
 * first positional parameter.
 */
export const terrainSampleAt: StudioToolDefinition<"studio.terrain.sampleAt"> = {
  // Hidden from the model's manifest: DEM sampling in the browser reads only tiles
  // the map has ALREADY rendered, so it is blind outside the viewport and
  // reports loaded:false for ground it simply has not drawn. The agent reads the
  // surface through the Data API's terrainSamples / terrainProfile / terrainGrid
  // operations, which have no such limit. This stays for interactive
  // UI, where an instant GPU read drives the hover readout and the live
  // elevation profile and a network call would wreck the feel.
  agentHidden: true,
  handler: (ctx, input) => {
    const { map } = ctx;
    if (!map) {
      return { code: "no-map", error: "no map is currently mounted", ok: false };
    }

    const sample = sampleDem(map, input.lngLat);
    if (!sample) {
      return {
        data: { lngLat: input.lngLat, loaded: false, reason: TERRAIN_NOT_LOADED_REASON },
        ok: true,
        summary: "No terrain sample at this point (terrain not loaded here).",
      };
    }

    return {
      data: { lngLat: input.lngLat, loaded: true, sample },
      ok: true,
      summary: `Surface at [${input.lngLat[0]}, ${input.lngLat[1]}]: ${describeSample(sample)}.`,
    };
  },
};

/**
 * TerrainSegmentSample is one DEM reading along a segment, as the verb's output states it: its
 * fraction (0 to 1) along the line, the [lng, lat] sampled, and the surface triple there, or
 * `loaded: false` when the DEM has no value at that point, so a partially-covered segment
 * reports per-point coverage rather than failing the whole read.
 */
type TerrainSegmentSample =
  StudioToolOutputs["studio.terrain.sampleAlongSegment"]["samples"][number];

/**
 * terrainSampleAlongSegment reads the surface at evenly spaced points along an itinerary
 * segment from the client DEM (elevation, slope, and aspect per point): the along-route
 * surface-analysis read behind "how steep is the second half of this segment". It reuses
 * pointAtFraction so the sample points land on the true along-path locations, and reuses the
 * same DEM reader as the point sampler.
 *
 * It needs the map, since the DEM it samples is the one the browser holds. It answers
 * `no-map` with no map mounted, `no-session` with no itinerary open, `not-found` for a
 * segment the open itinerary does not hold and `invalid-input` for one with no line to read
 * along: no geometry, a line under two points, which is the line
 * `studio.overlay.sampleAlongSegment` refuses, or a line that cannot be measured (a coordinate
 * that is no finite longitude and latitude). Per-point coverage is reported inline
 * (loaded:false for an off-coverage point) rather than failing the whole sample. With no
 * `samples` named it reads `SAMPLES_DEFAULT` points. ctx is the first positional parameter.
 */
export const terrainSampleAlongSegment: StudioToolDefinition<"studio.terrain.sampleAlongSegment"> =
  {
    // Hidden from the model's manifest, for the reason stated on terrainSampleAt's handler:
    // a browser DEM read is blind to ground the map has not drawn.
    agentHidden: true,
    handler: (ctx, input) => {
      const { map } = ctx;
      if (!map) {
        return { code: "no-map", error: "no map is currently mounted", ok: false };
      }

      const itinerary = ctx.ui.getState().activeItinerary;
      if (!itinerary) {
        return { code: "no-session", error: "no itinerary is currently open", ok: false };
      }

      const segment = segmentsForSelection(itinerary, input.segmentId)[0];
      if (!segment) {
        return { code: "not-found", error: `segment not found: ${input.segmentId}`, ok: false };
      }

      // One point is a place and no line: every fraction of it is that point, and a sample
      // along it would read one place as many times as it was asked for points.
      if (segmentLineCoordinates(segment.geojson).length < 2) {
        return {
          code: "invalid-input",
          error: `segment ${input.segmentId} has no line geometry`,
          ok: false,
        };
      }

      // A line of two points can still hold nowhere to read: the walk answers no location, at
      // any fraction, for a line that cannot be measured.
      if (pointAtFraction(segment.geojson, 0) === null) {
        return {
          code: "invalid-input",
          error: `segment ${input.segmentId} holds a line that cannot be measured`,
          ok: false,
        };
      }

      const samples = input.samples ?? SAMPLES_DEFAULT;
      const readings: TerrainSegmentSample[] = [];
      for (let index = 0; index < samples; index += 1) {
        const fraction = index / (samples - 1);
        const point = pointAtFraction(segment.geojson, fraction);
        if (!point) {
          continue;
        }

        const sample = sampleDem(map, point);
        readings.push(
          sample
            ? { fraction, lngLat: point, loaded: true, sample }
            : { fraction, lngLat: point, loaded: false },
        );
      }

      const loaded = readings.filter((reading) => reading.loaded).length;

      return {
        data: { samples: readings, segmentId: input.segmentId },
        ok: true,
        summary: `Sampled the surface at ${readings.length} points along segment ${input.segmentId} (${loaded} with terrain).`,
      };
    },
  };

/**
 * TerrainAreaCell is one DEM reading on the area grid, as the verb's output states it: its
 * integer row (0 at the south edge) and col (0 at the west edge), the [lng, lat] sampled, and
 * the surface triple there, or `loaded: false` when the DEM has no value at that point, so a
 * partially-covered area reports per-cell coverage rather than failing the whole read. It
 * mirrors the along-segment sampler's per-point coverage shape so a caller reads area and
 * segment samples the same way.
 */
type TerrainAreaCell = StudioToolOutputs["studio.terrain.sampleArea"]["cells"][number];

/**
 * clampGrid reduces a requested cols × rows grid to the largest grid whose total
 * cell count is within AREA_CELLS_MAX while preserving the requested aspect ratio
 * and keeping at least AREA_GRID_MIN on each axis, the floor the contract holds a
 * request to: two points along an axis still span the bbox edges. It returns the resolved grid
 * and whether it had to clamp, so the tool can report a deliberate coarsening to
 * the agent. A grid already within the cap passes through unchanged.
 */
const clampGrid = (
  cols: number,
  rows: number,
): { clamped: boolean; cols: number; rows: number } => {
  if (cols * rows <= AREA_CELLS_MAX) {
    return { clamped: false, cols, rows };
  }

  // Scale both axes by the same factor so the grid keeps its shape, then floor to
  // at least the minimum so neither axis collapses below a spanning 2 points.
  const scale = Math.sqrt(AREA_CELLS_MAX / (cols * rows));
  const clampedCols = Math.max(AREA_GRID_MIN, Math.floor(cols * scale));
  const clampedRows = Math.max(AREA_GRID_MIN, Math.floor(rows * scale));

  return { clamped: true, cols: clampedCols, rows: clampedRows };
};

/**
 * terrainSampleArea reads the surface over a bounding box from the client DEM, sampling a
 * cols × rows grid of evenly spaced points and returning the same
 * elevation/slope/aspect/steepness reading per cell as the point and along-segment samplers.
 * It is the area read that lets the agent threshold or contour the grid into a zone (a >30°
 * slope-band polygon, an N-facing aspect sector, an above-2500 m elevation band). It reuses
 * the one DEM reader (sampleDem → map.sampleOverlayAt), so the area read honors the exact same
 * DEM contract; raw terrain-RGB is never exposed. The grid edges land on the bbox corners
 * (col 0 = west, row 0 = south), and the total cell count is clamped to AREA_CELLS_MAX: a
 * clamp is reported in the result so the agent coarsens deliberately rather than silently
 * losing resolution.
 *
 * It needs the map, since the DEM it samples is the one the browser holds. Returns a
 * structured failure when no map is mounted; per-cell coverage is reported inline
 * (loaded:false for an off-coverage cell) rather than failing the whole sample. ctx is
 * the first positional parameter.
 */
export const terrainSampleArea: StudioToolDefinition<"studio.terrain.sampleArea"> = {
  // Hidden from the model's manifest, for the reason stated on terrainSampleAt's handler:
  // a browser DEM read is blind to ground the map has not drawn.
  agentHidden: true,
  handler: (ctx, input) => {
    const { map } = ctx;
    if (!map) {
      return { code: "no-map", error: "no map is currently mounted", ok: false };
    }

    const [west, south, east, north] = input.bbox;
    const requestedCols = input.cols ?? AREA_GRID_DEFAULT;
    const requestedRows = input.rows ?? AREA_GRID_DEFAULT;
    const { clamped, cols, rows } = clampGrid(requestedCols, requestedRows);

    const cells: TerrainAreaCell[] = [];
    let loaded = 0;
    for (let row = 0; row < rows; row += 1) {
      // Step the grid edges onto the bbox corners: fraction 0 at the south/west
      // edge, 1 at the north/east edge. Both axes are at least 2 (the schema floor
      // and the clamp lower bound), so the denominators never divide by zero.
      const lat = south + (row / (rows - 1)) * (north - south);
      for (let col = 0; col < cols; col += 1) {
        const lng = west + (col / (cols - 1)) * (east - west);
        const lngLat: [number, number] = [lng, lat];

        const sample = sampleDem(map, lngLat);
        if (sample) {
          loaded += 1;
          cells.push({ col, lngLat, loaded: true, row, sample });
        } else {
          cells.push({ col, lngLat, loaded: false, row });
        }
      }
    }

    return {
      data: {
        bbox: input.bbox,
        cells,
        clamped,
        cols,
        rows,
      },
      ok: true,
      summary: `Sampled the surface over a ${cols}×${rows} grid (${cells.length} cells, ${loaded} with terrain)${clamped ? ", with the grid clamped to the cell cap" : ""}.`,
    };
  },
};

/**
 * describeSample renders the elevation/slope/aspect triple into the human/LLM summary line,
 * dropping any field the DEM did not resolve. Used only for the one-line
 * summary; the structured `data` carries the raw triple.
 */
const describeSample = (sample: OverlaySampleResult): string => {
  const parts: string[] = [];
  if (sample.elevation !== undefined) {
    parts.push(`${sample.elevation} m`);
  }

  if (sample.slope !== undefined) {
    parts.push(`${sample.slope}° slope`);
  }

  if (sample.aspect !== undefined) {
    parts.push(`aspect ${sample.aspect}°`);
  }

  if (sample.steepness_class !== undefined) {
    parts.push(`steepness ${sample.steepness_class}`);
  }

  return parts.length > 0 ? parts.join(", ") : "no data";
};
