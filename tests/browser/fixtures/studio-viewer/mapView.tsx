import { StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";

import { Mountaya } from "@mountaya/client";
import { MapControls, MapView, MountayaElementsProvider } from "@mountaya/elements-react";
import "@mountaya/elements-react/styles.css";

import type { MapViewHarness, MapViewHeard, MapViewMountOptions } from "./mapViewWindow";
import { emptyOverlay, json, locales, nextFrame, STYLE_URL } from "./scene";

/**
 * The page the published `<MapView>` is mounted on over the map it really builds.
 *
 * The component's own suite stands a double in for the map, so what it holds is that a callback
 * is attached. What a real map then tells that callback is this page's: a manifest the API
 * refuses, read by the map the component built, and a mount React's strict mode sets up, tears
 * down and sets up again around a real WebGL context.
 */

/** The layers manifest: one terrain, and nothing drawn over it. */
const manifest = {
  itineraries: emptyOverlay("itineraries"),
  overlays: [],
  terrains: [
    {
      id: "terrain-topo",
      locales,
      slug: "topo",
      variants: {
        dark: { style: { url: STYLE_URL }, tiles: { size: 512, url: "" } },
        light: { style: { url: STYLE_URL }, tiles: { size: 512, url: "" } },
      },
    },
  ],
  zones: emptyOverlay("zones"),
};

class MapViewHarnessImpl implements MapViewHarness {
  private root: Root | null = null;
  private record: MapViewHeard = { accessRequired: [], destroyed: 0, errors: [], ready: 0 };

  canvases(): Promise<number> {
    return Promise.resolve(document.querySelectorAll("#root canvas").length);
  }

  heard(): Promise<MapViewHeard> {
    return Promise.resolve({
      ...this.record,
      accessRequired: [...this.record.accessRequired],
      errors: [...this.record.errors],
    });
  }

  async mount(options: MapViewMountOptions): Promise<void> {
    await this.unmount();

    const container = document.getElementById("root");
    if (!container) {
      throw new Error("mapViewHarness: the page has no #root to mount into");
    }

    const record: MapViewHeard = { accessRequired: [], destroyed: 0, errors: [], ready: 0 };
    this.record = record;

    const refused = options.manifestStatus;
    const client = new Mountaya({
      credential: { publishableKey: "pk_test_map_view" },
      fetch: (input) => {
        const { pathname } = new URL(input instanceof Request ? input.url : input);
        if (pathname !== "/v1/tile-layers") {
          return Promise.resolve(json({ errors: [{ code: "not_found", status: 404 }] }, 404));
        }

        return Promise.resolve(
          refused === undefined
            ? json({ data: manifest })
            : json(
                { errors: [{ code: "refused", detail: "No access.", status: refused }] },
                refused,
              ),
        );
      },
    });

    const root = createRoot(container);
    this.root = root;
    root.render(
      <StrictMode>
        <MountayaElementsProvider
          tokens={
            options.edgeInset === undefined ? undefined : { "--mtya-edge-inset": options.edgeInset }
          }
        >
          <MapView
            client={client}
            onAccessRequired={({ status, url }) => {
              record.accessRequired.push(`${status} ${url === "" ? "" : new URL(url).pathname}`);
            }}
            onDestroy={() => {
              record.destroyed += 1;
            }}
            onError={(error) => {
              record.errors.push(error.message);
            }}
            onReady={() => {
              record.ready += 1;
            }}
          >
            {options.controls === true ? (
              <MapControls layers={false} position="top-right" preferences={false} />
            ) : null}
          </MapView>
        </MountayaElementsProvider>
      </StrictMode>,
    );

    await nextFrame();
  }

  async unmount(): Promise<void> {
    this.root?.unmount();
    this.root = null;
    await nextFrame();
  }
}

window.mapViewHarness = new MapViewHarnessImpl();
