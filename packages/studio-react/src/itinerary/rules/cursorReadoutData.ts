/**
 * CursorReadoutData is the fully-resolved readout the header cursor strip renders for
 * the hovered point: each field is the display string (or color) the panel already
 * formatted in the viewer's units and language, so the readout stays presentational
 * and does no formatting itself. An empty string drops that cell (the metric was
 * absent at this point). slopeColor is the hex dot beside the slope value, resolved
 * from the slope palette; aspect is the slope's human-readable compass heading (e.g.
 * "South-West"), sampled live from the DEM under the cursor. distance is the cursor's
 * distance along the track from the start, formatted in the viewer's length units.
 * trailDifficulty is the hovered stretch's grade as its scale's short code (T1–T6 or
 * S0–S6), the same notation the characteristics row this strip swaps with shows.
 *
 * speed is the travel speed RESOLVED at the cursor, in the viewer's speed unit: the pace
 * the route actually moves at on this stretch, after the climb, the surface and the trail
 * grade under the point have been charged against the flat pace the segment was asked for.
 * So it reads slower up a climb, faster down a descent, and slower again over coarse or
 * technical ground: it is a property of the POINT, like every other cell here, and not of
 * the segment. The segment's own `speed` is the level-ground pace the model STARTS from,
 * which is a different number and is not what this states. The band it is read from is the
 * one the segment's duration was integrated over, so the figure under the cursor and the
 * duration in the summary strip are the same computation rather than two that agree.
 */
export interface CursorReadoutData {
  aspect: string;
  distance: string;
  elevation: string;
  progress: string;
  slope: string;
  slopeColor: string;
  speed: string;
  surface: string;
  trailDifficulty: string;
  waytype: string;
}
