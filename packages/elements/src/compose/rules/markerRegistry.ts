/**
 * The markers a map pins, and what each change of them leaves pinned.
 *
 * The rule is decided here, over the markers in the order they stack, before anything reaches the
 * renderer: a change that is refused leaves every marker as it was, and a marker's element is
 * built only once the change is known to stand. The map then draws what this answers.
 */

import { MountayaElementsNotFoundError } from "../../errors/rules/errors.js";
import { statedMembers } from "./patch.js";
import type { MarkerOptions } from "./types.js";
import { readMarkerLngLat } from "./viewOptions.js";

/** PinnedMarker is one marker a map pins: what it was built from, and its position as read. */
export interface PinnedMarker {
  /** The longitude and the latitude it is pinned at, its altitude left out. */
  readonly lngLat: readonly [number, number];
  /** What the marker was built from. */
  readonly marker: MarkerOptions;
}

/**
 * markersAdded answers the markers pinned once `marker` is added: on top of the others, in place
 * of the one pinned under its id where one is.
 *
 * @param pinned The markers pinned, in the order they stack, bottom first.
 * @param marker The marker added.
 * @returns The markers pinned after it.
 * @throws {MountayaElementsError} When its position is refused ({@link readMarkerLngLat}).
 */
export const markersAdded = (
  pinned: readonly PinnedMarker[],
  marker: MarkerOptions,
): PinnedMarker[] => {
  const lngLat = readMarkerLngLat(marker.lngLat, "addMarker", "lngLat");

  return [...pinned.filter((held) => held.marker.id !== marker.id), { lngLat, marker }];
};

/**
 * markersEdited answers the markers pinned once the one under `id` is edited: each member the
 * patch states replaces the one held, a member it states as `undefined` included as left out, and
 * the marker keeps its place among the others.
 *
 * @param pinned The markers pinned, in the order they stack, bottom first.
 * @param id The id the marker is pinned under.
 * @param patch The members to change.
 * @returns The markers pinned after it.
 * @throws {MountayaElementsNotFoundError} When no marker is pinned under `id`.
 * @throws {MountayaElementsError} When the position the edit leaves is refused.
 */
export const markersEdited = (
  pinned: readonly PinnedMarker[],
  id: string,
  patch: Partial<Omit<MarkerOptions, "id">>,
): PinnedMarker[] => {
  const held = pinned.find((entry) => entry.marker.id === id);
  if (held === undefined) {
    throw new MountayaElementsNotFoundError(
      `No marker is pinned under "${id}". It was never added, or removed.`,
    );
  }

  const marker: MarkerOptions = { ...held.marker, ...statedMembers(patch), id };
  const lngLat = readMarkerLngLat(marker.lngLat, "editMarker", "lngLat");

  return pinned.map((entry) => (entry === held ? { lngLat, marker } : entry));
};

/**
 * markersRemoved answers the markers pinned once the one under `id` is removed, and the markers as
 * they were where none is.
 *
 * @param pinned The markers pinned, in the order they stack, bottom first.
 * @param id The id the marker is pinned under.
 * @returns The markers pinned after it.
 */
export const markersRemoved = (
  pinned: readonly PinnedMarker[],
  id: string,
): readonly PinnedMarker[] => {
  const kept = pinned.filter((entry) => entry.marker.id !== id);

  return kept.length === pinned.length ? pinned : kept;
};
