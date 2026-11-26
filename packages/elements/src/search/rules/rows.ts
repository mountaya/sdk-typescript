/**
 * Turning one Data API entity into one rendered row.
 *
 * One mapper per kind, one shape out. Each owns the three decisions that would otherwise be made
 * differently by each renderer: what the row is CALLED, what its stable ID is, and what
 * picking it hands back.
 *
 * The ids are the part to leave alone. They are built from the entity's own identity (an
 * OSM type and number, or a platform UUID) and prefixed by kind so two entities that happen
 * to share a number never collide. A caller keying a list by them, or matching a selection
 * back to the row it came from, is relying on their exact spelling. So a result that states no
 * identity, its OpenStreetMap reference or its id written null, is no row: keyed by nothing, every
 * such row would be one row.
 */

import { boundsTuple, pointTuple } from "../../geo/rules/tuples.js";
import {
  describePlace,
  describePoi,
  describeWay,
  describeZone,
  placeTitle,
  poiTitle,
  wayTitle,
} from "./describe.js";
import { highlightRanges } from "./highlight.js";
import type {
  CollectionRow,
  ItineraryRow,
  PlaceRow,
  PoiRow,
  SearchRow,
  SearchWording,
  WayRow,
  ZoneRow,
} from "./types.js";

/**
 * matchedFor returns the ranges of a title the query hit, or undefined when it hit none, so
 * a renderer branches on the field's presence rather than on an empty array.
 */
const matchedFor = (title: string, query: string): SearchRow["matched"] => {
  const ranges = highlightRanges(title, query);

  return ranges.length === 0 ? undefined : ranges;
};

/**
 * textSecondary wraps a description into the `text` variant, or undefined when there is
 * none, so the row renders title-only. Places, POIs, ways and zones all build their second
 * line from a describer and share this one shape.
 */
const textSecondary = (text: string | undefined): SearchRow["secondary"] =>
  text && text.length > 0 ? { kind: "text", text } : undefined;

/**
 * hasOsmReference reports whether a result states the OpenStreetMap reference its id is built
 * from. Typed as always stated, and still whatever the wire held: one written null keys no row.
 */
const hasOsmReference = (entity: { readonly osm: PlaceRow["osm"] | null | undefined }): boolean =>
  entity.osm !== null && entity.osm !== undefined;

/**
 * hasId reports whether a result states the id its row is keyed by. Typed as always stated, and
 * still whatever the wire held: one written null keys no row.
 */
const hasId = (entity: { readonly id: string | null | undefined }): boolean =>
  typeof entity.id === "string";

/**
 * placeRow maps a geocoded place.
 *
 * `null` for a place whose centroid names no position, rather than a row with a hole in it:
 * the centroid is what picking the row moves the camera to, so a row without one is a row that
 * does nothing when clicked. A centroid that states an altitude still names its place, and the
 * payload carries the longitude and the latitude. `null` as well for a place that states no
 * OpenStreetMap reference, which its id is built from.
 *
 * `wording` words the title's fallback and the second line alike, as {@link SearchWording}
 * states.
 *
 * @param place The geocoded place.
 * @param query The query the round asked, whose matches the title emphasizes.
 * @param wording How the title's fallback and the second line are worded.
 */
export const placeRow = (
  place: PlaceRow,
  query: string,
  wording?: SearchWording,
): SearchRow | null => {
  const point = pointTuple(place.point);

  if (!point || !hasOsmReference(place)) {
    return null;
  }

  const bounds = boundsTuple(place.bounds);
  const title = placeTitle(place, wording);

  return {
    id: `place:${place.osm.type}:${place.osm.id}`,
    matched: matchedFor(title, query),
    payload: { bounds, kind: "place", point },
    secondary: textSecondary(describePlace(place, wording)),
    title,
  };
};

/**
 * poiRow maps a point of interest. Its category rides to the payload, where it picks the pin.
 * `null` for one whose point names no position or that states no OpenStreetMap reference.
 *
 * `wording` words the title's fallback and the second line alike, as {@link SearchWording}
 * states.
 *
 * @param poi The point of interest.
 * @param query The query the round asked, whose matches the title emphasizes.
 * @param wording How the title's fallback and the second line are worded.
 */
export const poiRow = (poi: PoiRow, query: string, wording?: SearchWording): SearchRow | null => {
  const point = pointTuple(poi.point);

  if (!point || !hasOsmReference(poi)) {
    return null;
  }

  const title = poiTitle(poi, wording);

  return {
    id: `poi:${poi.osm.type}:${poi.osm.id}`,
    matched: matchedFor(title, query),
    payload: { category: poi.category, kind: "poi", point },
    secondary: textSecondary(describePoi(poi, wording)),
    title,
  };
};

/**
 * wayRow maps a way. The polyline traces a highlight when the branch verified the geometry,
 * the bounds frame the camera, and the activities it is compatible with ride as row metadata
 * rather than into the description: they are glyphs, not a sentence. `null` for one whose point
 * names no position or that states no OpenStreetMap reference.
 *
 * `wording` words the title's fallback and the second line alike, as {@link SearchWording}
 * states.
 */
export const wayRow = (way: WayRow, query: string, wording?: SearchWording): SearchRow | null => {
  const anchor = pointTuple(way.point);

  if (!anchor || !hasOsmReference(way)) {
    return null;
  }

  const bounds = boundsTuple(way.bounds);
  const title = wayTitle(way, wording);

  return {
    activities: way.activityCompatible.length > 0 ? way.activityCompatible : undefined,
    id: `way:${way.osm.type}:${way.osm.id}`,
    matched: matchedFor(title, query),
    payload: { anchor, bounds, coordinates: way.coordinates ?? undefined, kind: "way" },
    secondary: textSecondary(describeWay(way, wording)),
    title,
  };
};

/**
 * itineraryRow maps an itinerary. Its second line is the distance-and-ascent pair rather than
 * a sentence, so the surface formats both in whatever units its reader uses.
 *
 * An itinerary is addressed by id, so a missing extent costs the camera framing and nothing else,
 * and one that states no id is no row: `null`.
 *
 * @param itinerary The itinerary the search answered.
 * @param query The query the round asked, whose matches the title emphasizes.
 */
export const itineraryRow = (itinerary: ItineraryRow, query: string): SearchRow | null => {
  if (!hasId(itinerary)) {
    return null;
  }

  return {
    activities: itinerary.activitySlug ? [itinerary.activitySlug] : undefined,
    id: `itinerary:${itinerary.id}`,
    matched: matchedFor(itinerary.name, query),
    payload: {
      bounds: boundsTuple(itinerary.bounds),
      itineraryId: itinerary.id,
      kind: "itinerary",
      start: pointTuple(itinerary.start),
    },
    secondary: {
      ascent: itinerary.ascent ?? null,
      distance: itinerary.distance ?? null,
      kind: "metric",
    },
    title: itinerary.name,
  };
};

/**
 * collectionRow maps a collection. Its second line is the itinerary count, and the payload
 * carries the collection's own fields: a collection with no description carries null, which
 * is what the API sends for one, so an editor opened from the row shows an empty field rather
 * than a placeholder string nobody wrote. A collection that states no id is no row: `null`.
 *
 * @param collection The collection the search answered.
 * @param query The query the round asked, whose matches the title emphasizes.
 */
export const collectionRow = (collection: CollectionRow, query: string): SearchRow | null => {
  if (!hasId(collection)) {
    return null;
  }

  return {
    id: `collection:${collection.id}`,
    matched: matchedFor(collection.name, query),
    payload: {
      collectionId: collection.id,
      description: collection.description ?? null,
      isPrivate: collection.isPrivate,
      kind: "collection",
      name: collection.name,
    },
    secondary: { itineraries: collection.count.itineraries, kind: "count" },
    title: collection.name,
  };
};

/**
 * zoneRow maps a zone. Its title is the zone's name, the text the search matched against, so
 * the ranges of it the query hit are emphasized as on every other named row; its second line
 * is the zone's own description when it has one.
 *
 * On the same terms as an itinerary: a zone is addressed by id, so a missing anchor costs the
 * camera framing and nothing else, and one that states no id is no row: `null`.
 *
 * @param zone The zone the search answered.
 * @param query The query the round asked, whose matches the title emphasizes.
 */
export const zoneRow = (zone: ZoneRow, query: string): SearchRow | null => {
  if (!hasId(zone)) {
    return null;
  }

  return {
    id: `zone:${zone.id}`,
    matched: matchedFor(zone.name, query),
    payload: {
      bounds: boundsTuple(zone.bounds),
      kind: "zone",
      point: pointTuple(zone.point),
      zoneId: zone.id,
    },
    secondary: textSecondary(describeZone(zone)),
    title: zone.name,
  };
};
