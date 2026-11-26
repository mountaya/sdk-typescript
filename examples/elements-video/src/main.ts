import { Mountaya } from "@mountaya/client/browser";
import { MountayaMap } from "@mountaya/elements";
import {
  cameraPlanGenerators,
  type RouteGeometry,
  VideoFlightEngine,
} from "@mountaya/elements/camera";
import { convertProportion } from "@mountaya/elements/units";
import { MapLibreViewClient, VideoRunEngine } from "@mountaya/elements/video";
import "@mountaya/elements/styles.css";

import { tourDuMontBlanc } from "./route.js";

/**
 * A fly-through video over a line you already hold, and nothing else.
 *
 * This example exists to be a manifest. Its `package.json` names `@mountaya/client`,
 * `@mountaya/elements` and a renderer (no `@mountaya/studio`, no `@mountaya/studio-react`, no
 * React at all), and `npm run build:examples` compiles it with a real bundler. That build is the
 * boundary claim: the orchestration between a camera plan and a map is `VideoFlightEngine`, which
 * the elements publish, so a fly-through needs no studio, no tool bus and no wizard.
 *
 * It is also the shortest statement of the engine's contract. `getSnapshot` and `subscribe` are
 * what a UI reads; the commands are what it writes; `dispose` is what it calls on the way out.
 * There is no framework here, which is the point: the same three lines are a React
 * `useSyncExternalStore`, a Vue `shallowRef`, or the two click listeners below.
 */

const PUBLISHABLE_KEY = "pk_…";

/** How long a recording's download address outlives the click that saves it. */
const OBJECT_URL_REVOKE_DELAY_MS = 40_000;

const mountaya = new Mountaya({ credential: { publishableKey: PUBLISHABLE_KEY } });

const map = new MountayaMap({
  client: mountaya,
  container: "map",
  // The flight reads the drawing buffer back frame by frame, so the buffer has to survive the
  // browser's present step. MapLibre reads this once at construction and it cannot be toggled
  // later, which is why a recording surface is built for recording rather than switched into it.
  maplibre: { canvasContextAttributes: { preserveDrawingBuffer: true } },
});

/**
 * The map as the flight drives it.
 *
 * `MapLibreViewClient` carries the terrain warms and the DEM readout, and the `video` seam it is
 * given carries the preview and the capture. Two objects because recording is the optional
 * half: a map that only draws a route never constructs the seam and never resolves an encoder.
 * It is the map client with no edit engine, so this page installs no drawing library.
 */
const client = new MapLibreViewClient(map, {
  video: new VideoRunEngine(map.raw, map.events, () => map.loadOrganization()),
});

/** A route is a flattened line plus its elevations, whatever your own data already is. */
const route: RouteGeometry = tourDuMontBlanc;

const flight = new VideoFlightEngine({
  map: client,
  plan: cameraPlanGenerators.overview(route, { targetDurationMs: 20_000 }),
});
flight.setRoute(route);
flight.setProfile({ enabled: true, length: "metric", slope: "percentage" });

const status = document.querySelector("#status");
const preview = document.querySelector("#preview");
const record = document.querySelector("#record");

/**
 * The flight's progress as the status line states it: a ratio of the whole flight, read as a
 * whole percent through the one conversion every `@mountaya/*` package shares.
 */
const progressLabel = (fraction: number): string =>
  `${Math.round(convertProportion(fraction, "ratio", "percent"))}%`;

/**
 * The whole of the binding: read the snapshot, write the DOM, subscribe.
 *
 * A framework binding is this function plus its framework's own subscribe primitive. Nothing about
 * the engine knows which one it is.
 */
const render = (): void => {
  const { status: state } = flight.getSnapshot();

  if (status) {
    status.textContent =
      state.kind === "idle"
        ? "idle"
        : state.kind === "recording"
          ? `${state.phase} ${progressLabel(state.fraction)}`
          : `${state.kind} ${progressLabel(state.fraction)}`;
  }
};

flight.subscribe(render);
render();

preview?.addEventListener("click", () => {
  void flight.preview();
});

record?.addEventListener("click", () => {
  void flight.record().then((result) => {
    if (!result.ok) {
      if (status) {
        status.textContent = `no video: ${result.reason}`;
      }

      return;
    }

    // Saved the way any blob is. The engine keeps the last recording (`flight.recording`), so
    // saving a second time costs nothing: a download is not a re-encode. The address is revoked
    // a while after the click, since a browser reads it after the click's task ends and a revoke
    // in the same task can cancel the download.
    const url = URL.createObjectURL(result.blob);
    const anchor = document.createElement("a");
    anchor.download = `flight.${result.extension}`;
    anchor.href = url;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), OBJECT_URL_REVOKE_DELAY_MS);
  });
});

// The three objects this page owns, torn down in the order they depend on each other.
// `flight.dispose()` aborts whatever is running and drops its listeners, and `client.dispose()`
// removes the listeners it attached to the map; neither destroys the map, because each was
// handed one and does not own it.
// Every engine of `@mountaya/elements` keeps that one-way dependency, so the page that built the
// map destroys it, last.
window.addEventListener("pagehide", () => {
  flight.dispose();
  client.dispose();
  map.destroy();
});
