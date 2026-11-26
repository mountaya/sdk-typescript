/**
 * Where a map control moves the camera: a zoom step in or out, and a reset to north.
 *
 * Each move is stated as the camera it lands on, so a renderer is handed the members that move
 * and keeps the rest, whatever its own verb for the move would keep: MapLibre Native's reset of
 * north on iOS turns the bearing and keeps the pitch, where a compass resets both.
 */

import type { Camera } from "./types.js";

/** ControlMove is a move a map control asks for, named as the control is. */
export type ControlMove = "reset-north" | "zoom-in" | "zoom-out";

/**
 * controlMoveTarget answers the camera a control's move lands on.
 *
 * A zoom step moves one level in or out from the zoom the camera stands at, unrounded, so 12.4
 * steps to 13.4, and is held within the zoom window, so a step past an end stops at it. A reset of
 * north turns the bearing and the pitch to 0. Each keeps every other member of the camera.
 *
 * @param camera The camera as it stands.
 * @param window The zoom window the camera is held to, its lowest zoom and its highest.
 * @param move The move the control asks for.
 * @returns The camera the move lands on.
 */
export const controlMoveTarget = (
  camera: Camera,
  window: { readonly max: number; readonly min: number },
  move: ControlMove,
): Camera => {
  if (move === "reset-north") {
    return { ...camera, bearing: 0, pitch: 0 };
  }

  const step = move === "zoom-in" ? 1 : -1;

  return { ...camera, zoom: Math.min(Math.max(camera.zoom + step, window.min), window.max) };
};
