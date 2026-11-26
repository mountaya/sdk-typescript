import { MapLibreViewClient } from "@mountaya/elements/view";

import { MapWatermark } from "../../components/MapWatermark.js";
import { type MapSurfaceProps, useMapSurface } from "../hooks/useMapSurface.js";

/** ViewerMapViewProps configure the map `<ViewerMapView>` builds and name where it reports. */
export interface ViewerMapViewProps extends MapSurfaceProps {}

/** The client of a map that is shown and never edited. */
const buildViewerClient = (...args: ConstructorParameters<typeof MapLibreViewClient>) =>
  new MapLibreViewClient(...args);

/**
 * ViewerMapView owns one map's lifecycle and hands out the `MapClient` a viewer drives it
 * through: it draws an itinerary and the tile layers, moves the camera, answers a map query and
 * records through a `VideoSeam`.
 *
 * Its client is `MapLibreViewClient`, which refuses every edit verb and builds no edit engine, so
 * this component loads neither `terra-draw` nor `@maplibre/maplibre-gl-directions`, and a bundle
 * that mounts it alone keeps none of their code. Its entry names them all the same, through
 * {@link EditorMapView}, so they are installed for a build to resolve. An editor mounts
 * {@link EditorMapView}, which takes the same props.
 *
 * @example
 * ```tsx
 * import { ViewerMapView, type ViewerMapViewProps } from "@mountaya/elements-react/editor";
 *
 * declare const client: ViewerMapViewProps["client"];
 *
 * const RouteMap = () => (
 *   <ViewerMapView
 *     ariaLabel="Route map"
 *     client={client}
 *     onClientReady={(map) => map.fitBounds([6.8, 45.8, 6.95, 45.9], 24)}
 *   />
 * );
 * ```
 */
export const ViewerMapView = (props: ViewerMapViewProps) => (
  // The map draws the Mountaya mark itself, over its canvas, as every map does: no host turns it
  // off (`geo.organization.watermark`).
  <div {...useMapSurface(props, buildViewerClient)}>
    <MapWatermark client={props.client} />
  </div>
);
