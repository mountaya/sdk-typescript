import { MapLibreClient } from "@mountaya/elements/editor";

import { MapWatermark } from "../../components/MapWatermark.js";
import { type MapSurfaceProps, useMapSurface } from "../hooks/useMapSurface.js";

/** EditorMapViewProps configure the map `<EditorMapView>` builds and name where it reports. */
export interface EditorMapViewProps extends MapSurfaceProps {}

/** The client of a map an editor drives: every command, the edits included. */
const buildEditorClient = (...args: ConstructorParameters<typeof MapLibreClient>) =>
  new MapLibreClient(...args);

/**
 * EditorMapView owns one map's lifecycle and hands out the `MapClient` an editor drives it
 * through, edits included. It holds no itinerary or store knowledge: a host bridges its own state
 * to the client.
 *
 * Its client builds an edit engine for each edit, and that engine stands on `terra-draw`, its
 * MapLibre adapter and `@maplibre/maplibre-gl-directions`, which this component loads. A map
 * that is shown and never edited mounts {@link ViewerMapView}, whose client refuses every edit
 * and loads none of them. The root `<MapView>` is a map with no client at all, for a surface that
 * drives the map itself.
 */
export const EditorMapView = (props: EditorMapViewProps) => (
  // The map draws the Mountaya mark itself, over its canvas, as every map does: no host turns it
  // off (`geo.organization.watermark`).
  <div {...useMapSurface(props, buildEditorClient)}>
    <MapWatermark client={props.client} />
  </div>
);
