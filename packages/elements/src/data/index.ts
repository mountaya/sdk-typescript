/**
 * `@mountaya/elements/data` reads one Mountaya resource, for an element handed an id.
 *
 * **Nothing here fetches.** Every function takes a source the caller constructed and calls a
 * method on it, which is the arrangement `MountayaMap` already has with its client: one
 * credential, one retry policy, one error taxonomy, and no second HTTP stack in the rendering
 * family. The built artifact contains no client code, so that stays a property of the bundle
 * rather than a promise about the source.
 *
 * It is a separate entry for the reason `./geo` is. An element that resolves an itinerary needs
 * the client's shape and nothing else: not the renderer, which the package root brings, and not
 * `@mountaya/studio`'s stores and schemas either. A consumer importing this takes
 * the mapping and the one method signature, and pays for neither.
 *
 * The type coupling is `import type` only, and `@mountaya/client` is a peer, so a consumer
 * resolves the copy they already installed.
 *
 * `ItineraryResourceEngine` is the resolve lifecycle an element handed an id runs: one request per
 * client, id and surface, shared by every engine in the page, projected into `ItineraryResource`.
 * `invalidateItineraryResource` reads an itinerary again for every element over it once the host
 * has changed it.
 */

export {
  type ItineraryCharacteristics,
  type ItineraryResource,
  ItineraryResourceEngine,
  type ItineraryResourceEngineOptions,
  type ItinerarySegmentInput,
  invalidateItineraryResource,
  type ProfileCharacteristics,
  type ProfileInput,
  type Waypoint,
} from "./engines/itineraryResource.js";
export {
  itineraryCharacteristics,
  itineraryGeometry,
  itinerarySegments,
  itineraryWaypoint,
  itineraryWaypoints,
} from "./rules/adapt.js";
export {
  SEGMENT_EDIT_MODES,
  type SegmentEditMode,
  WAYPOINT_EDIT_MODES,
  type WaypointEditMode,
} from "./rules/editModes.js";
export {
  type FetchItineraryOptions,
  fetchItinerary,
  type ItinerarySegment,
  type ItinerarySegmentGroup,
  type ItinerarySource,
  type ItineraryWaypoint,
  type ItineraryWithDetails,
} from "./rules/itinerary.js";
export { maxOrNull, minOrNull, sumOrNull } from "./rules/nullable.js";
export {
  ROAD_ACCESS_KINDS,
  type RoadAccessKind,
  roadAccessFeatures,
  roadAccessKindOf,
} from "./rules/roadAccess.js";
export {
  applySegmentGroups,
  groupIdForSegment,
  SEGMENT_GROUP_ID_PREFIX,
  SEGMENT_GROUP_MIN_MEMBERS,
  segmentGroupOptionId,
  segmentIdsForOption,
} from "./rules/segmentGroups.js";
export {
  segmentGeometries,
  segmentsForSelection,
  waypointGeometries,
  waypointsForSelection,
} from "./rules/selectors.js";
export { ZONE_LEVELS, ZONE_MODES, type ZoneLevel, type ZoneMode } from "./rules/zones.js";
