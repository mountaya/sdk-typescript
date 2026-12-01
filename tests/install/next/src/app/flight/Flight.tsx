/**
 * A fly-through mounted from a client component, so Next's bundlers build the video entry.
 *
 * `@mountaya/elements/video` publishes the map client with no edit engine and the engines that
 * fly and record. Its graph reaches no drawing library, and it reaches the muxer behind one
 * dynamic import the recorder awaits when a recording starts. The legs that build this page
 * install none of `terra-draw`, `terra-draw-maplibre-gl-adapter`,
 * `@maplibre/maplibre-gl-directions` and `mediabunny`, so a build that resolved any of them
 * statically fails here, under webpack and under Turbopack.
 *
 * `oxc.config.mjs` excuses it from the undeclared-dependency rule: the manifest beside this module is
 * the application before the SDK is installed. The install lines of the packages' READMEs bring
 * every package named here, which is what the leg proves.
 */

"use client";

import { useEffect, useRef } from "react";

import { Mountaya } from "@mountaya/client";
import { MountayaMap } from "@mountaya/elements";
import {
  cameraPlanGenerators,
  type RouteGeometry,
  VideoFlightEngine,
} from "@mountaya/elements/camera";
import { MapLibreViewClient, VideoRunEngine } from "@mountaya/elements/video";

/** The line the flight follows: two vertices and their elevations, as a host already holds one. */
const route: RouteGeometry = {
  elevations: [1035, 2130],
  line: [
    [6.8694, 45.9237],
    [6.8641, 45.8326],
  ],
};

/**
 * Flight mounts a map, the client a flight drives it through and the flight itself, and tears
 * the three down with the component.
 */
export const Flight = () => {
  const container = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = container.current;
    const overview = cameraPlanGenerators.overview;
    if (element === null || overview === undefined) {
      return;
    }

    const map = new MountayaMap({
      client: new Mountaya({ credential: { publishableKey: "pk_example" } }),
      container: element,
      // A recording reads the drawing buffer back frame by frame, and MapLibre reads this once.
      maplibre: { canvasContextAttributes: { preserveDrawingBuffer: true } },
    });
    const client = new MapLibreViewClient(map, {
      video: new VideoRunEngine(map.raw, map.events, () => map.loadOrganization()),
    });
    const flight = new VideoFlightEngine({
      map: client,
      plan: overview(route, { targetDurationMs: 20_000 }),
    });
    flight.setRoute(route);

    return () => {
      flight.dispose();
      client.dispose();
      map.destroy();
    };
  }, []);

  return <div ref={container} style={{ height: "100vh" }} />;
};
