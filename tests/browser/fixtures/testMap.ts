/**
 * The real-WebGL harness, in the workspace that runs it.
 *
 * It reaches the glyph table the way any other consumer would, and the table it reaches is this
 * family's own. Nucleo's cannot stand here: its licence forbids redistribution outright, and
 * `packages/elements/src/boundary.test.ts` asserts that no package in this family carries that
 * path data. `lucideIconProvider` is the set these packages generate and ship, so a harness
 * built on it is also the standing proof that a consumer who installs nothing else gets a map
 * with markers on it.
 */

import type { Map as MapLibreMap, StyleSpecification } from "maplibre-gl";

import { Mountaya } from "@mountaya/client";
import { MountayaMap } from "@mountaya/elements";
import { MapLibreClient } from "@mountaya/elements/editor";
import { lucideIconProvider } from "@mountaya/elements/icons";

/**
 * TestMap pairs a real MountayaMap with the MapLibreClient wrapping it. The
 * client is the command surface the studio drives in production; the raw map is
 * exposed alongside it so a real-WebGL harness can seed inline-GeoJSON fixtures
 * and symbol layers the URL-only tile API cannot express, then assert the real
 * renderer paints them. Both share one canvas, so a command issued through the
 * client and a fixture added through the map land on the same scene.
 */
export interface TestMap {
  client: MapLibreClient;
  /**
   * The facade a consumer holds, for the commands it publishes and the client does not wrap:
   * `fitBounds` is one, and its options reach a real camera only here.
   */
  facade: MountayaMap;
  map: MapLibreMap;
}

/**
 * TestMapOptions is what a harness varies about the map it is handed.
 *
 * One member, and it is the one the video pipeline turns on: `preserveDrawingBuffer` keeps the
 * WebGL back buffer readable after the browser's present step, which is what a frame capture
 * taken outside a render window depends on. It is a parameter rather than a default because
 * turning it on for every harness would hide the failure it exists to make visible: a capture
 * that reads black is the signature of a map built without it, and a scene where every map has
 * it can never produce that reading.
 */
interface TestMapOptions {
  preserveDrawingBuffer?: boolean;
}

/**
 * createTestMap constructs a real MapLibre map over the given container from an
 * inline style document and wraps it in the production MapLibreClient, resolving
 * once the map's first style has loaded. It is the single construction seam a
 * real-WebGL harness uses, so a harness names the renderer in one place rather than in each
 * of its own entry points. The map is built with a
 * fixed device-pixel ratio and no fade so a headless software-GL frame is
 * deterministic to sample, and an inline style keeps the scene fully offline (no
 * tile network). The harness exercises the real client commands (addTileSources,
 * setBaseTerrain, the emphasis/exclusion paint overrides, the styleimagemissing
 * sprite generator) against this map; the raw handle lets it add the inline
 * fixtures those commands' URL-tile inputs cannot carry.
 */
export const createTestMap = (
  container: HTMLElement,
  style: StyleSpecification,
  options: TestMapOptions = {},
): Promise<TestMap> =>
  new Promise((resolve) => {
    const mountayaMap = new MountayaMap({
      // The harness scene is fully inline and nothing here fetches, so the client
      // is the shape the map holds rather than a configured one. It is real (never
      // a stub) so the harness runs the same construction path the app does, and it
      // defers to ambient credentials because that is the one credential carrying no
      // secret of its own.
      client: new Mountaya({ credential: { cookie: true } }),
      container,
      icons: lucideIconProvider,
      maplibre: {
        attributionControl: false,
        // No fade so the first idle is a fully-opaque frame the harness can sample
        // without waiting out a raster ramp.
        fadeDuration: 0,
        // Pin the device pixel ratio so the canvas dimensions the harness reads back
        // are deterministic regardless of the headless DPR.
        pixelRatio: 1,
        // Through `canvasContextAttributes`, which is where MapLibre 6 reads it and where
        // `EditorMapView` passes it: a top-level `preserveDrawingBuffer` is accepted by the
        // options object, ignored by the renderer, and reported as false by the context, which
        // is the same reading a map that was never asked gives. Off unless a harness asks,
        // because the flag costs a copy of the back buffer every frame and only a recorder
        // needs one.
        canvasContextAttributes: { preserveDrawingBuffer: options.preserveDrawingBuffer === true },
      },
      style,
    });
    // No recorder: a pixel harness never records, which makes this the standing proof
    // that the map mounts without one. The glyph set rides in on the map above.
    const client = new MapLibreClient(mountayaMap);
    // The raw map is handed back on purpose and only here: the harness samples real
    // pixels and seeds inline-GeoJSON fixtures the URL-only tile commands cannot
    // express, neither of which the facade wraps. Production reaches the map through
    // the client and the facade; this is the harness half of the same scene.
    const map = mountayaMap.raw;

    // Resolve once the facade reports the style ready to take sources and layers (the same
    // readiness gate MapView waits on before handing the client to the app), so the harness
    // drives commands against a loaded style rather than racing the initial load.
    void mountayaMap.whenReady().then(() => resolve({ client, facade: mountayaMap, map }));
  });
