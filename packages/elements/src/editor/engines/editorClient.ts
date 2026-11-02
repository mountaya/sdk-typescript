import { TerraDrawBoundaryEngine } from "../../draw/engines/boundaryEngine.js";
import { TerraDrawLinestringSegmentEngine } from "../../draw/engines/segmentEngine.js";
import { TerraDrawPointWaypointEngine } from "../../draw/engines/waypointEngine.js";
import { TerraDrawZoneEngine } from "../../draw/engines/zoneEngine.js";
import { refuseSegmentSeed, refuseZoneSeed } from "../../draw/rules/seeds.js";
import { readEditColor, readEditPosition } from "../../editing/rules/positions.js";
import { DirectionsSegmentEngine, refuseUnroutableEdit } from "./directions.js";
import { PoiPickWaypointEngine } from "./poiPick.js";
import { bindEditEngines, type EditEngineFactories, MapLibreViewClient } from "./viewClient.js";

/**
 * The editor's map client: the view client with its edit engines built in.
 *
 * This is the one module that names both the client and the drawing engines. Everything a map
 * client does lives in `viewClient.ts`, whose import graph reaches no drawing library, and the
 * engines stand on `terra-draw`, its MapLibre adapter and `@maplibre/maplibre-gl-directions`.
 * Joining them here, in a module no entry that publishes the view client reaches, is what lets a
 * host that shows a map and never edits one install none of them.
 */

/**
 * The engine behind each edit family, as the editor's client builds it.
 *
 * A segment edit takes the directions engine in `directions` mode and the freehand TerraDraw
 * engine in `linestring` mode. A waypoint edit takes the TerraDraw point engine in `point`
 * mode and the POI-pick engine in `poi-pick` mode. A zone and a boundary each have one engine.
 * Every engine attaches and seeds itself in its constructor.
 */
export const editEngines: EditEngineFactories = {
  boundary: (seams, options, emitDraft) =>
    new TerraDrawBoundaryEngine(
      seams.map,
      options,
      emitDraft,
      undefined,
      seams.events,
      seams.cursor,
    ),
  refuseBoundary: (options) => {
    readEditColor(options.color, "TerraDrawBoundaryEngine");
  },
  refuseSegment: (options) => {
    if (options.mode === "directions") {
      refuseUnroutableEdit(options);
      readEditColor(options.color, "DirectionsSegmentEngine");
    } else {
      refuseSegmentSeed(options, "TerraDrawLinestringSegmentEngine");
      readEditColor(options.color, "TerraDrawLinestringSegmentEngine");
    }
  },
  refuseWaypoint: (options) => {
    readEditPosition(
      options.initialLngLat,
      options.mode === "point" ? "TerraDrawPointWaypointEngine" : "PoiPickWaypointEngine",
      "initialLngLat",
      "pass null for a waypoint not placed yet",
    );
  },
  refuseZone: (options) => {
    refuseZoneSeed(options, "TerraDrawZoneEngine");
    readEditColor(options.color, "TerraDrawZoneEngine");
  },
  segment: (seams, options, emitDraft, emitViaPrompt) =>
    options.mode === "directions"
      ? new DirectionsSegmentEngine(
          seams.map,
          seams.events,
          seams.cursor,
          options,
          emitDraft,
          emitViaPrompt,
        )
      : new TerraDrawLinestringSegmentEngine(
          seams.map,
          seams.events,
          seams.cursor,
          options,
          emitDraft,
          emitViaPrompt,
        ),
  waypoint: (seams, options, emitDraftChange) =>
    options.mode === "point"
      ? // The draw factory is left at the engine's default, so the snap provider, the event
        // engine, the cursor engine and the cursor's glyphs land in their named positions.
        new TerraDrawPointWaypointEngine(
          seams.map,
          seams.placement,
          options,
          emitDraftChange,
          undefined,
          seams.snapSegments,
          seams.events,
          seams.cursor,
          seams.cursorOptions,
        )
      : new PoiPickWaypointEngine(
          seams.map,
          seams.placement,
          options,
          emitDraftChange,
          seams.pick,
          seams.events,
          seams.cursor,
        ),
  zone: (seams, options, emitDraft) =>
    new TerraDrawZoneEngine(seams.map, options, emitDraft, undefined, seams.events, seams.cursor),
};

/**
 * MapLibreClient is the MapLibre implementation of `MapClient` an editor drives: every member
 * of {@link MapLibreViewClient}, with the edit engines built in.
 *
 * `beginSegmentEdit`, `beginWaypointEdit`, `beginZoneEdit` and `beginBoundaryEdit` arm an
 * engine that draws through `terra-draw` or the directions plugin, so a host of this class
 * installs `terra-draw`, `terra-draw-maplibre-gl-adapter` and
 * `@maplibre/maplibre-gl-directions`, which `@mountaya/elements/editor` loads as it is imported.
 * A host that never edits takes `MapLibreViewClient` from `@mountaya/elements/view` and
 * installs none of them.
 *
 * @example
 * ```ts
 * import type { MountayaMap } from "@mountaya/elements";
 * import { MapLibreClient } from "@mountaya/elements/editor";
 *
 * declare const map: MountayaMap;
 *
 * const client = new MapLibreClient(map);
 * ```
 */
export class MapLibreClient extends MapLibreViewClient {
  static {
    bindEditEngines(MapLibreClient.prototype, editEngines);
  }
}
