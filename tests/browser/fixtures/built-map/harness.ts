import { getWorkerUrl, type StyleSpecification } from "maplibre-gl";

import { Mountaya } from "@mountaya/client";
import { MountayaMap } from "@mountaya/elements";
import "@mountaya/elements/styles.css";

/** The page a map of the published build is driven on. */
interface BuiltMapProbe {
  /** Builds the map over a style document and resolves once it has drawn everything it loads. */
  build: (style: StyleSpecification) => Promise<void>;
  /** How many features of a layer the map has drawn. */
  drawn: (layer: string) => number;
  /** The address MapLibre starts its worker from. */
  workerUrl: () => string;
}

declare global {
  interface Window {
    builtMapProbe: BuiltMapProbe;
  }
}

let map: MountayaMap | undefined;

window.builtMapProbe = {
  build: async (style) => {
    const built = new MountayaMap({
      client: new Mountaya({ credential: { cookie: true } }),
      container: "map",
      maplibre: { attributionControl: false, fadeDuration: 0 },
      style,
    });
    map = built;
    await built.whenReady();
    await built.raw.once("idle");
  },
  drawn: (layer) => map?.raw.queryRenderedFeatures({ layers: [layer] }).length ?? 0,
  workerUrl: getWorkerUrl,
};
