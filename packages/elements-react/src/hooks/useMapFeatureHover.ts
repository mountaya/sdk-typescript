import { useEffect, useState } from "react";

import type { MountayaMap } from "@mountaya/elements";

import { useMountayaMap } from "../headless/providers/MountayaElementsProvider.js";

/**
 * The properties a drawn itinerary carries the ids on.
 *
 * Read from the feature's PROPERTIES rather than from its `id`, because the vector tiles leave
 * the feature id unset: a reader that took `feature.id` finds `undefined` on every hit and
 * reports that nothing is under the cursor, forever, with nothing to blame.
 */
const SEGMENT_PROPERTY = "segment_id";
const WAYPOINT_PROPERTY = "waypoint_id";

/** What the pointer is over, on the map. */
export interface MapFeatureHover {
  /** The leg under the cursor, or `null` when the pointer is not on the route. */
  readonly segmentId: string | null;
  /** The place under the cursor, or `null`. */
  readonly waypointId: string | null;
}

const nothingHovered: MapFeatureHover = { segmentId: null, waypointId: null };

/** idOn reads one string property off a feature, or `null` where it carries none. */
const idOn = (feature: GeoJSON.Feature, property: string): string | null => {
  const value = feature.properties?.[property];

  return typeof value === "string" && value !== "" ? value : null;
};

/**
 * useMapFeatureHover reports what the pointer is over on the map, if there is a map.
 *
 * The inbound half of the elements' map seam. A row lights a leg on the map, and this is the way
 * back: a reader tracing the route with their cursor gets an answer from the table or the chart
 * beside it.
 *
 * It subscribes to the facade's own `featurehover`. The map hit-tests only while a handler is
 * attached, over the itinerary's layers alone and at most once per animation frame, so every
 * element that listens shares that one query, and a burst of pointer moves inside a frame costs
 * one.
 *
 * Returns `null`s rather than staying on the last answer when the pointer leaves. A hover that
 * persisted after the cursor left would leave a row lit with nothing under the pointer, which
 * reads as a selection the reader did not make. At the canvas edge the map reports an empty
 * list as the pointer leaves, which is what clears the answer there.
 *
 * The answer is the provider's map's own: a replaced map, no map and a hook switched off each
 * read as nothing hovered from the render that carries the change.
 *
 * @param enabled Whether to listen, `true` by default. `false` attaches no handler, so the map
 *   hit-tests nothing on this hook's account.
 */
export const useMapFeatureHover = (enabled = true): MapFeatureHover => {
  const map = useMountayaMap();
  // The hover with the map it was reported by, so it is never read as another map's.
  const [held, setHeld] = useState<{ hover: MapFeatureHover; map: MountayaMap | null }>({
    hover: nothingHovered,
    map,
  });

  useEffect(() => {
    if (map === null || !enabled) {
      return;
    }

    const unsubscribe = map.on("featurehover", ({ features }) => {
      let segmentId: string | null = null;
      let waypointId: string | null = null;

      // First match wins per kind. The features arrive topmost-first, and a hit that crosses a
      // waypoint standing on its own leg is one answer to two questions, not two answers.
      for (const feature of features) {
        segmentId ??= idOn(feature, SEGMENT_PROPERTY);
        waypointId ??= idOn(feature, WAYPOINT_PROPERTY);
      }

      setHeld((current) =>
        current.map === map &&
        current.hover.segmentId === segmentId &&
        current.hover.waypointId === waypointId
          ? current
          : { hover: { segmentId, waypointId }, map },
      );
    });

    return () => {
      unsubscribe();
      // Reset rather than leave the last answer standing: an element that stops listening has
      // stopped knowing, and the final hover would be read again when it listens once more.
      setHeld((current) =>
        current.hover === nothingHovered ? current : { hover: nothingHovered, map },
      );
    };
  }, [enabled, map]);

  return enabled && held.map === map ? held.hover : nothingHovered;
};
