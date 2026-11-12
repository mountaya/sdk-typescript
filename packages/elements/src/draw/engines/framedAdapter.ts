import type { Map as MapLibreMap } from "maplibre-gl";
import type { GeoJSONStoreFeatures, TerraDrawChanges, TerraDrawStylingFunction } from "terra-draw";
import { TerraDrawMapLibreGLAdapter } from "terra-draw-maplibre-gl-adapter";

import { type DrawFrame, shownCopyOffset } from "../rules/drawFrame.js";

/**
 * shiftedBy answers a feature the library holds with every longitude moved east by a number of
 * degrees, as a feature of its own: the library's copy is left as it is.
 */
const shiftedBy = (feature: GeoJSONStoreFeatures, degrees: number): GeoJSONStoreFeatures => {
  const { geometry } = feature;
  switch (geometry.type) {
    case "Point": {
      const [lng = 0, lat = 0] = geometry.coordinates;

      return { ...feature, geometry: { coordinates: [lng + degrees, lat], type: "Point" } };
    }
    case "LineString":
      return {
        ...feature,
        geometry: {
          coordinates: geometry.coordinates.map(([lng = 0, lat = 0]) => [lng + degrees, lat]),
          type: "LineString",
        },
      };
    case "Polygon":
      return {
        ...feature,
        geometry: {
          coordinates: geometry.coordinates.map((ring) =>
            ring.map(([lng = 0, lat = 0]) => [lng + degrees, lat]),
          ),
          type: "Polygon",
        },
      };
  }
};

/**
 * inertSource is the source the library's adapter writes into for a source the map does not
 * hold: a write there draws nothing.
 */
const inertSource = { setData: (): void => {} };

/**
 * styleGuarded answers the map handed to the library's adapter: the map itself, every member read
 * from it and every method called on it, except where the map's style does not hold what the
 * adapter reaches for. A source it does not hold reads as {@link inertSource}, and a layer or a
 * source it does not hold is not removed.
 *
 * While the renderer's WebGL context is lost MapLibre holds no style at all, so none of the edit's
 * sources or layers. The adapter writes into its sources unguarded, on the animation frame after
 * a change and inside a clear, and removes its layers and sources unguarded as the library stops.
 * A write meanwhile (an applied draft, an undo, a collaborator's change) would throw in the page,
 * and so would the end of the edit, a client disposed then included, where MapLibre removes
 * through the style it no longer holds. Nothing written in that window needs drawing then: the
 * client draws every live edit again as the context returns, and the style kept aside for that
 * return goes with the map when the map goes. A layer or a source a base-map switch has already
 * taken off the map is not removed twice either.
 */
const styleGuarded = (map: MapLibreMap): MapLibreMap => {
  const getSource = (id: string): unknown => map.getSource(id) ?? inertSource;
  const removeLayer = (id: string): MapLibreMap =>
    map.getLayer(id) === undefined ? map : map.removeLayer(id);
  const removeSource = (id: string): MapLibreMap =>
    map.getSource(id) === undefined ? map : map.removeSource(id);
  // A method is bound to the map once, so a call made through the guard runs on the map itself
  // and a pointer move allocates nothing.
  const bound = new Map<PropertyKey, unknown>();

  return new Proxy(map, {
    get: (target, key) => {
      if (key === "getSource") {
        return getSource;
      }

      if (key === "removeLayer") {
        return removeLayer;
      }

      if (key === "removeSource") {
        return removeSource;
      }

      const value: unknown = Reflect.get(target, key, target);
      if (typeof value !== "function") {
        return value;
      }

      let method = bound.get(key);
      if (method === undefined) {
        method = value.bind(target);
        bound.set(key, method);
      }

      return method;
    },
  });
};

/**
 * FramedMapLibreAdapter is the adapter TerraDraw draws through when the edit is held in a
 * {@link DrawFrame}: it is TerraDraw's MapLibre adapter, with the frame added on the way to the
 * map and taken off on the way back.
 *
 * TerraDraw holds a longitude from -180 to 180, so an engine writes a shape astride the
 * antimeridian into it as longitudes measured from a frame. This adapter is the other half of
 * that: what the library renders is drawn at its world longitude, a position it projects lands
 * on the pixel the shape is drawn at, and a pointer reads the longitude the library holds for
 * the place under it. With the frame at 0 it is the library's adapter, call for call.
 *
 * Every TerraDraw engine draws through it, the frame of an engine that holds no other at 0. A
 * source the map does not hold, as while the renderer's WebGL context is lost, takes a write as
 * a write to nothing, and a layer or a source it does not hold is not removed as the library
 * stops ({@link styleGuarded}).
 *
 * A map that renders copies of the world keeps its centre within one turn, so the same place
 * reads 180.3 with the centre at 179.9 and -179.7 with the centre at -179.9. The adapter measures
 * through the copy the map shows ({@link shownCopyOffset}), so a shape astride the line stays
 * under the pointer whichever side the centre sits.
 *
 * Every TerraDraw an engine builds is built over this adapter and the frame the engine holds.
 * Over the library's own adapter, a shape held in a frame other than 0 is drawn half a turn from
 * where it is.
 */
export class FramedMapLibreAdapter extends TerraDrawMapLibreGLAdapter<MapLibreMap> {
  private readonly framedMap: MapLibreMap;

  /**
   * @param config The map the edit draws on and the prefix its sources and layers are named
   * under, as TerraDraw's MapLibre adapter takes them.
   * @param frame The frame of the edit. The adapter reads it on every call and never writes it.
   */
  constructor(
    config: { map: MapLibreMap; prefixId: string },
    private readonly frame: DrawFrame,
  ) {
    super({ ...config, map: styleGuarded(config.map) });
    this.framedMap = config.map;
  }

  /**
   * project answers the pixel a position the library holds is drawn at, on the copy of the world
   * the map shows.
   */
  override project(lng: number, lat: number): { x: number; y: number } {
    return super.project(lng + this.worldOffset(), lat);
  }

  /**
   * unproject answers the position the library holds for a pixel of the map's container. It is
   * what a pointer event's position is read through.
   */
  override unproject(x: number, y: number): { lat: number; lng: number } {
    const { lat, lng } = super.unproject(x, y);

    return { lat, lng: lng - this.worldOffset() };
  }

  /**
   * render draws what the library holds at its world longitude: every feature moved east by the
   * frame, as copies, since the library keeps reading the ones it handed over.
   */
  override render(changes: TerraDrawChanges, styling: TerraDrawStylingFunction): void {
    const degrees = this.frame.longitude;
    if (degrees === 0) {
      super.render(changes, styling);

      return;
    }

    super.render(
      {
        created: changes.created.map((feature) => shiftedBy(feature, degrees)),
        deletedIds: changes.deletedIds,
        unchanged: changes.unchanged.map((feature) => shiftedBy(feature, degrees)),
        updated: changes.updated.map((feature) => shiftedBy(feature, degrees)),
      },
      styling,
    );
  }

  /**
   * worldOffset is what separates a longitude the library holds from the one the map shows it
   * at: the frame, and the copy of the world on screen.
   */
  private worldOffset(): number {
    const frameLongitude = this.frame.longitude;
    // The frame at 0 is the library's own range, read as the library's adapter reads it: a
    // projection there asks the map for nothing more than it did.
    if (frameLongitude === 0) {
      return 0;
    }

    return frameLongitude + shownCopyOffset(frameLongitude, this.framedMap.getCenter().lng);
  }
}
