/**
 * What a pointer over a drawn itinerary is over: the leg and the place the features under it name.
 *
 * A map tells its hover with the features of the itinerary's lines and points under the pointer,
 * topmost first. An element beside the map (a table row, a profile's leg) lights what the pointer
 * is over, and reads it here, so two elements beside one map never disagree about it.
 */

/** SEGMENT_ID_PROPERTY is the property a drawn itinerary carries a leg's id on. */
export const SEGMENT_ID_PROPERTY = "segment_id";

/** WAYPOINT_ID_PROPERTY is the property a drawn itinerary carries a place's id on. */
export const WAYPOINT_ID_PROPERTY = "waypoint_id";

/** HoveredItinerary is what a pointer is over: a leg, a place, both or neither. */
export interface HoveredItinerary {
  /** The id of the leg under the pointer, or null where it is over none. */
  readonly segmentId: string | null;
  /** The id of the place under the pointer, or null where it is over none. */
  readonly waypointId: string | null;
}

/** The part of a feature the read takes: its properties. */
interface HoverFeature {
  readonly properties?: Readonly<Record<string, unknown>> | null | undefined;
}

/** idOn reads one property of a feature as an id: a string that is not empty, and null otherwise. */
const idOn = (feature: HoverFeature, property: string): string | null => {
  const value = feature.properties?.[property];

  return typeof value === "string" && value !== "" ? value : null;
};

/**
 * hoveredItinerary reads what a pointer is over from the features under it, topmost first: the
 * first leg and the first place they name.
 *
 * Each is read from the feature's properties, `segment_id` and `waypoint_id`, as a string that is
 * not empty, and never from the feature's own id: the itinerary's vector tiles leave that unset, so
 * a read of it would find nothing under the pointer, ever. A feature naming no leg, or naming one
 * by a value that is no id, gives way to the next, and a feature naming both answers both: a place
 * standing on its own leg is one answer to two questions.
 *
 * @param features The features under the pointer, topmost first.
 * @returns The leg and the place, each null where no feature names one.
 *
 * @example
 * ```ts
 * import { hoveredItinerary } from "@mountaya/elements/layers";
 *
 * hoveredItinerary([
 *   { properties: { waypoint_id: "hut" } },
 *   { properties: { segment_id: "climb" } },
 * ]); // { segmentId: "climb", waypointId: "hut" }
 * ```
 */
export const hoveredItinerary = (features: readonly HoverFeature[]): HoveredItinerary => {
  let segmentId: string | null = null;
  let waypointId: string | null = null;
  for (const feature of features) {
    segmentId ??= idOn(feature, SEGMENT_ID_PROPERTY);
    waypointId ??= idOn(feature, WAYPOINT_ID_PROPERTY);
  }

  return { segmentId, waypointId };
};
