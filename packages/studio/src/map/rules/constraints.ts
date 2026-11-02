import type { BoundingBox } from "@mountaya/elements/geo";

/**
 * StudioCameraConstraints is what a host allows the camera to do: how far it may zoom, and the
 * box it may not pan out of.
 *
 * The zoom pair is EFFECTIVE rather than raw: `effectiveZoomBounds` in `@mountaya/elements/geo`
 * clamps a stated minimum to the system floor and pulls a maximum in by the pitch buffer, so
 * what arrives here is already the range the map can honour. `maxBounds` is null for
 * unrestricted panning, which is a different answer from an empty box.
 */
export interface StudioCameraConstraints {
  maxBounds: BoundingBox | null;
  maxZoom: number;
  minZoom: number;
}

/**
 * StudioConstraintResolver answers what the camera may do, given where it currently sits.
 *
 * A FUNCTION of the centre rather than a value, because the answer depends on it: an
 * organization with regional geofences constrains panning to the region in view, so the box
 * cannot be settled before the camera is read. `null` means unconstrained, and it is also the
 * right answer while a host's rules are still in flight: a studio that guessed at a box and
 * corrected it a moment later would snap a camera the user was already moving.
 *
 * Every part of WHERE the rules come from is the host's: which organization owns the surface,
 * which endpoint serves its safety settings, and how a geofence is spelled on the wire. None of
 * that is in the published contract, and a resolver is what keeps it out: the studio is told,
 * and never asks.
 */
export type StudioConstraintResolver = (center: [number, number]) => StudioCameraConstraints | null;
