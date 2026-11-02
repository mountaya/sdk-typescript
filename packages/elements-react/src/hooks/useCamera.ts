import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

import type { Camera, MountayaMap } from "@mountaya/elements";

import { useMountayaMap } from "../headless/providers/MountayaElementsProvider.js";

/**
 * Reading the live camera into React, without the feedback loop.
 *
 * The map is an imperative object and its camera changes at frame rate through a pan. The
 * mistake this avoids is mirroring the camera into state and then driving the camera from
 * that state: a user pan updates state, which re-renders, which moves the camera, which
 * fires another move. State flows one way here: the map is the source of truth and these
 * hooks only read it.
 *
 * The facade offers the pose on two channels and the hooks split across both. A narrow hook
 * takes the live one and guards on its own field, so it re-renders only when the number it
 * shows actually changed; the whole-camera hook takes the settled one, because a component
 * holding all four fields has nothing to guard on and would redraw every frame of a drag.
 *
 * A hook that answers a comparison is narrower still. It takes the live channel as well and
 * guards on the answer, so a control gated on a zoom re-renders once per crossing of its
 * threshold where a reader of the number re-renders once per frame of the pinch.
 */

const identityCamera: Camera = { bearing: 0, center: [0, 0], pitch: 0, zoom: 0 };

/** What a tree with no map unsubscribes with: it subscribed to nothing, so it releases nothing. */
const releaseNothing = (): void => undefined;

/** A settled pose, with the map it was read from so it is never read as another map's. */
interface SettledCamera {
  readonly camera: Camera;
  readonly map: MountayaMap | null;
}

/** What a map answers before it settles again: its pose now, or the identity pose with none. */
const poseOf = (map: MountayaMap | null): SettledCamera => ({
  camera: map?.getCamera() ?? identityCamera,
  map,
});

/**
 * The whole camera, refreshed when the map settles after a move.
 *
 * The pose is the provider's map's own. A render that carries another map reads that map's
 * pose, and one that carries none reads the identity pose, as the first render with no map
 * does.
 */
export const useCamera = (): Camera => {
  const map = useMountayaMap();
  const [stored, setStored] = useState(() => poseOf(map));
  // Adjusted during render rather than in an effect, so no commit pairs this map with the pose
  // of the one before it.
  const settled = stored.map === map ? stored : poseOf(map);
  if (settled !== stored) {
    setStored(settled);
  }

  useEffect(() => {
    if (map === null) {
      return;
    }

    // Seeded once on attach as well as on every settle: a control mounted after the camera
    // last settled would otherwise show the identity pose until the user moves the map.
    setStored(poseOf(map));

    // The settled channel. Every pose is a fresh object, so there is no equality guard to be
    // had here: a live subscription would be a re-render per frame for every consumer.
    return map.on("moveend", (camera) => setStored({ camera, map }));
  }, [map]);

  return settled.camera;
};

/**
 * useLiveCameraField reads one number of the live camera, and renders its caller again when
 * that number changes and for no other frame.
 *
 * The store is the map's `move` channel and the snapshot is the number itself, which React
 * compares by value: a pan and a zoom both fire per frame, and a reader of the bearing is
 * drawn for neither. Read where the store is read, so a replaced map answers its own pose in
 * the render that carries it and no map answers the identity pose.
 */
const useLiveCameraField = (field: "bearing" | "zoom"): number => {
  const map = useMountayaMap();

  const subscribe = useCallback(
    (onMove: () => void) => (map === null ? releaseNothing : map.on("move", onMove)),
    [map],
  );
  const read = useCallback(
    () => (map === null ? identityCamera : map.getCamera())[field],
    [field, map],
  );
  const readWithNoMap = useCallback(() => identityCamera[field], [field]);

  return useSyncExternalStore(subscribe, read, readWithNoMap);
};

/**
 * Just the bearing.
 *
 * A separate hook rather than `useCamera().bearing` because the compass re-renders on every
 * change and a whole-camera subscription would redraw it on zoom too, which is most of the
 * camera events a map produces.
 *
 * On the live channel, so the needle turns with the drag rather than snapping at the end of
 * it. It re-renders when the bearing itself changes: a pan and a zoom both fire per frame and
 * neither one moves the bearing, so neither one redraws this.
 *
 * @returns The bearing in degrees, and `0` with no map and in a server render.
 */
export const useBearing = (): number => useLiveCameraField("bearing");

/**
 * Just the zoom, on the same terms as `useBearing`.
 *
 * Live, so a readout counts through the pinch instead of jumping when it ends. It re-renders
 * on every frame that moves the zoom, which is every frame of a pinch, and that is the cost of
 * showing the number. A component that only compares the zoom with a threshold has an answer
 * that moves once per crossing, and is better served by {@link useZoomAtLeast}.
 *
 * @returns The zoom level, and `0` with no map and in a server render.
 */
export const useZoom = (): number => useLiveCameraField("zoom");

/**
 * Whether the zoom has reached a threshold: `true` at the threshold and above it.
 *
 * For a control that reads the zoom to decide one thing, such as a handle that is inert below a
 * zoom or a note that says the camera is too far out. It re-renders when the comparison flips
 * and never for the frames between: a pinch moves the zoom on every rendered frame, so a control
 * reading the number through `useZoom` redraws on all of them to arrive at the answer it
 * already had.
 *
 * On the live channel, as `useZoom` is, so the answer flips in the frame that crosses the
 * threshold and not when the gesture ends. The comparison is made where the store is read, so
 * a threshold that moves is answered in the render that carries it, with no camera event to
 * wait for.
 *
 * With no map the zoom reads as the identity pose's, which is also the answer on a server,
 * where no map is ever built.
 *
 * @param threshold The zoom to reach. A threshold that is not a number is never reached.
 * @returns `true` while the provider's map is at `threshold` or closer in, `false` below it.
 */
export const useZoomAtLeast = (threshold: number): boolean => {
  const map = useMountayaMap();

  const subscribe = useCallback(
    (onMove: () => void) => (map === null ? releaseNothing : map.on("move", onMove)),
    [map],
  );
  const reached = useCallback(
    () => (map === null ? identityCamera.zoom : map.getCamera().zoom) >= threshold,
    [map, threshold],
  );
  const reachedWithNoMap = useCallback(() => identityCamera.zoom >= threshold, [threshold]);

  return useSyncExternalStore(subscribe, reached, reachedWithNoMap);
};
