import type { ShotCamera } from "./plan.js";

/**
 * capturesSweptViewports answers whether a record captures exactly the viewports its sweep jumped
 * through, frame by frame, so the recorder needs no warm pass of its own.
 *
 * A record sweeps the sampler-free track, whose centers and bearings are the captured ones. The
 * clearance pass then lowers a frame's pitch over terrain and, as its fallback, its zoom, and a
 * frame it moved shows ground the sweep never framed, at a tile zoom nobody asked for. So any
 * difference in any field of any frame, or in the count of frames, answers false.
 *
 * A recorder told so (`warmed` on `MapClient.recordPoses`) skips its own warm pass, which a
 * caller that swept the map itself would otherwise pay twice.
 *
 * @param swept - The poses the sweep jumped through.
 * @param captured - The poses the recorder captures.
 * @returns True when both hold the same viewport at every frame.
 */
export const capturesSweptViewports = (
  swept: readonly ShotCamera[],
  captured: readonly ShotCamera[],
): boolean => {
  if (swept.length !== captured.length) {
    return false;
  }

  return swept.every((pose, index) => {
    const frame = captured[index];

    return (
      frame !== undefined &&
      frame.zoom === pose.zoom &&
      frame.pitch === pose.pitch &&
      frame.bearing === pose.bearing &&
      frame.center[0] === pose.center[0] &&
      frame.center[1] === pose.center[1]
    );
  });
};
