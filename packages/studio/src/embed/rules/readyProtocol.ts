import type { BoundingBox } from "@mountaya/elements/geo";

import type { ReadyMessage } from "./bridgeMessages.js";

/**
 * EMBED_COVER_MAX_MS is how long an embed's loading cover waits for the initial view to settle
 * before it lifts anyway, in milliseconds.
 *
 * The framing lifts the cover as soon as the initial view has painted. A stalled tile fetch, or a
 * failure the framing cannot observe, must not leave a visitor facing an opaque plate, so this
 * bounds the worst case: long enough not to fire on a slow but healthy cold load, short enough
 * that nobody is left staring at the cover. It is a duration the product chose, so it is waited
 * out on the studio's `Clock` seam, and when it passes with no settle the host is told `"timeout"`
 * (see `EmbedReadyEngine`).
 */
export const EMBED_COVER_MAX_MS = 8000;

/**
 * buildReadyPayload assembles the ready event an embed posts to its host, everything but the
 * `type` the bridge stamps on: the framed bounds and the settle's error as given, the active
 * itinerary's id as it stands, and the terrain the surface shows.
 *
 * The terrain is the store's, falling back to the configured slug while the store's is still
 * empty (the display seed has not landed yet), so a payload never carries an empty terrain.
 *
 * @example
 * ```ts
 * const payload = buildReadyPayload({
 *   activeItineraryId: "itin-1",
 *   activeTerrain: "",
 *   bounds: [6.8, 45.8, 7.1, 46],
 *   configTerrain: "topo",
 *   error: null,
 * });
 * // payload.terrain is "topo"
 * ```
 */
export const buildReadyPayload = (input: {
  activeItineraryId: string | null;
  activeTerrain: string;
  bounds: BoundingBox | null;
  configTerrain: string;
  error: ReadyMessage["error"];
}): Omit<ReadyMessage, "type"> => ({
  bounds: input.bounds,
  error: input.error,
  itineraryId: input.activeItineraryId,
  terrain: input.activeTerrain || input.configTerrain,
});

/**
 * resolveFramedError maps a settled framing to the error its ready event carries: `"not_found"`
 * when the embed was configured with an itinerary whose detail failed to load, because the host
 * asked for content that never resolved, and null (a clean load) for every other settle.
 *
 * It decides the framed settle alone. The deadline that lifts the cover with no settle reports its
 * own `"timeout"`.
 *
 * @param configuredItineraryId The itinerary the embed config asks for, or null for the base map.
 * @param itineraryFailed Whether that itinerary's detail failed to load.
 */
export const resolveFramedError = (
  configuredItineraryId: string | null,
  itineraryFailed: boolean,
): ReadyMessage["error"] =>
  configuredItineraryId !== null && itineraryFailed ? "not_found" : null;
