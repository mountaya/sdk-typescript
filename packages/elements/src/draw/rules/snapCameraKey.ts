/**
 * PROJECTION_PROBE_OFFSET_DEG is how far, in degrees of longitude and of latitude, the second
 * probe of {@link snapCameraKey} sits from the map's centre: about a hundred meters, far enough
 * for the two probes to land on different pixels at any zoom an edit is made at.
 */
const PROJECTION_PROBE_OFFSET_DEG = 0.001;

/**
 * SnapCameraMap is the part of a MapLibre map {@link snapCameraKey} reads: the camera's named
 * channels, the canvas size and the projection. A MapLibre `Map` is one, and so is a test's
 * double written as plain objects.
 */
interface SnapCameraMap {
  getBearing: () => number;
  getCanvas: () => { readonly height: number; readonly width: number };
  getCenter: () => { readonly lat: number; readonly lng: number };
  getPitch: () => number;
  getZoom: () => number;
  project: (lngLat: { lat: number; lng: number }) => { readonly x: number; readonly y: number };
}

/**
 * snapCameraKey fingerprints the projection the waypoint magnet's snap index caches: it changes
 * whenever a `project` result does, so the cache is rebuilt after a pan, a zoom, a rotation, a
 * tilt, a resize, and a change of padding, roll or field of view, while a steady camera reuses it.
 *
 * Zoom, centre, bearing, pitch and the canvas size are named. The rest are read off the
 * projection itself, as the pixels two probes land on: the map's centre and a point
 * {@link PROJECTION_PROBE_OFFSET_DEG} beside it. Padding moves both, a roll turns one about the
 * other, a field of view under a tilt changes their spacing, and a terrain lifts them with the
 * ground under them. A terrain that changes under the line and not under the probes is the one
 * case this does not see.
 *
 * One template string and two projections per query, against one projection per coordinate of
 * every segment for a rebuild.
 *
 * @param map - The map the magnet snaps on.
 * @returns A string that differs whenever the map's projection does.
 */
export const snapCameraKey = (map: SnapCameraMap): string => {
  const center = map.getCenter();
  const canvas = map.getCanvas();
  const at = map.project(center);
  const beside = map.project({
    lat: center.lat + PROJECTION_PROBE_OFFSET_DEG,
    lng: center.lng + PROJECTION_PROBE_OFFSET_DEG,
  });

  return `${map.getZoom()}|${center.lng}|${center.lat}|${map.getBearing()}|${map.getPitch()}|${canvas.width}|${canvas.height}|${at.x}|${at.y}|${beside.x}|${beside.y}`;
};
