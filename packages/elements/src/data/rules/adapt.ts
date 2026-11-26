/**
 * Turning one itinerary, as the API returns it, into what an element draws.
 *
 * Four answers out of one response, which is the whole reason an element takes an id: the
 * geometry it profiles, the figures it states, the legs it tabulates, and the places it pins.
 * Every one of them is a projection of what `getItinerary` already returned: nothing here
 * requests anything, and nothing here is a second source of truth.
 *
 * The legs and the places answer different questions, and the split is the design: SEGMENTS
 * divide the itinerary, so they are the table's rows and the chart's chips; WAYPOINTS mark it,
 * so they are the pins on the curve and the names under the axis. A leg is authored and carries
 * the server's own figures; a place is a coordinate that has to be projected onto the curve.
 *
 * This is the edge where the wire's vocabulary stops. Below it the elements know
 * `ItinerarySegmentInput`, `Waypoint` and `ProfileCharacteristics`; above it the API knows
 * `ItinerarySegment`, `ItineraryWaypoint` and per-segment columns. Mapping in one place is what
 * keeps `snake_case`, a nullable name and an ordinal `position` from leaking into a chart.
 */

import type { GeometryCollection } from "geojson";

import { flattenGeometries } from "../../geo/rules/geometry.js";
import { namesPlace } from "../../geo/rules/lineWalk.js";
import type { ProfileInput } from "../../profile/rules/elevation.js";
import {
  type ProfileCharacteristics,
  profileCharacteristics,
} from "../../profile/rules/routeProfile.js";
import type {
  ItinerarySegmentInput,
  Waypoint,
  WaypointDetails,
} from "../../profile/rules/sections.js";
import type { ItineraryWaypoint, ItineraryWithDetails } from "./itinerary.js";
import { applySegmentGroups } from "./segmentGroups.js";
import { inChainOrder } from "./selectors.js";

/**
 * itineraryGeometry collects an itinerary's segments into one geometry a profile can walk.
 *
 * A `GeometryCollection` in chain order, because that is exactly what the profile already
 * accepts and already walks head-to-tail onto one distance axis: the jump between two
 * segments costs no distance, which is what makes an itinerary stored as many legs profile as
 * one curve.
 *
 * `null` when nothing in the chain carries geometry yet, so a caller renders the same empty
 * state a missing itinerary gets rather than an empty collection that reads as a zero-length one.
 */
export const itineraryGeometry = (
  itinerary: Pick<ItineraryWithDetails, "segments">,
): GeometryCollection | null => {
  // The cast names the contract's geometry by the `geojson` package's type. The two state one
  // shape under two names, and the profile's walk reads each member before it uses it.
  const geometries = inChainOrder(itinerary.segments).flatMap((segment) =>
    segment.geojson === null ? [] : [segment.geojson as GeometryCollection["geometries"][number]],
  );

  return geometries.length === 0 ? null : { geometries, type: "GeometryCollection" };
};

/**
 * itineraryCharacteristics answers an itinerary's figures, as the summary an element draws
 * states them: the distance, the duration and whether it is a sum over some legs alone, the
 * ascent and the descent, the altitude and slope bands, the stops its waypoints plan and the
 * range of its graded terrain.
 *
 * The server computed these, and the geometry only implies them. Handing them to an element as
 * `characteristics` is what makes a chart agree with the rest of a product rather than with its
 * own DEM-sampled estimate.
 *
 * They are the whole summary {@link profileCharacteristics} folds from the chain and the
 * waypoints, by the same folds: absent is `null` and never zero, so a chain whose segments carry
 * no ascent has no ascent, and an itinerary whose waypoints plan no stop has no stop duration.
 *
 * @param itinerary The itinerary's chain, and its waypoints where it states them.
 */
export const itineraryCharacteristics = (
  itinerary: Pick<ItineraryWithDetails, "segments"> & {
    readonly waypoints?: ItineraryWithDetails["waypoints"] | undefined;
  },
): ProfileCharacteristics => profileCharacteristics(itinerary.segments, itinerary.waypoints ?? []);

/**
 * itinerarySegments maps an itinerary's authored chain onto the rows a table draws.
 *
 * **A group collapses into one leg**, which is the studio's own reading of its chain and the
 * table's too: `applySegmentGroups` folds each group's contiguous run into a single synthetic
 * segment carrying the group's name, colour and speed, and summing its members' distance,
 * ascent, descent, duration and altitude band. A chain with no groups comes back BY REFERENCE,
 * which is the overwhelmingly common case and costs nothing.
 *
 * Chain order first, because the distance axis is the legs concatenated in that order (the same
 * order {@link itineraryGeometry} hands the profile), so a row's span is its own geometry's
 * length measured on an axis it actually sits on.
 *
 * **The figures are the server's**, carried through `metrics` where they override what the
 * geometry implies. That is the point of a segment over a projected place: `distance`, `ascent`,
 * `descent` and the altitude band were computed once, server-side, from the full-resolution
 * track, where an element re-deriving them reads a DEM-sampled, downsampled copy.
 *
 * `difficulty` is deliberately NOT folded: reducing a leg's difficulty spans to one grade is
 * RANKING them, which {@link profileCharacteristics} does for a whole selection. A consumer who
 * holds a grade per leg states it per row.
 */
export const itinerarySegments = (
  itinerary: Pick<ItineraryWithDetails, "segments" | "groups">,
): ItinerarySegmentInput[] => {
  // Which real segments each group swallowed, read off the chain BEFORE it is collapsed. A
  // collapsed run comes back under a synthetic id, and without this the members' own ids (the
  // ones the drawn tiles carry, and so the ones a map reports under its cursor) are not
  // reachable from the row that stands for them.
  const chain = inChainOrder(itinerary.segments);
  const membersByGroup = new Map<string, string[]>();
  for (const segment of chain) {
    const groupId = segment.group_id;
    if (groupId === null) {
      continue;
    }

    const bucket = membersByGroup.get(groupId);
    if (bucket === undefined) {
      membersByGroup.set(groupId, [segment.id]);
    } else {
      bucket.push(segment.id);
    }
  }

  // A collapsed entry is precisely one whose id no real segment carries. Testing that rather
  // than testing for a group id: a segment whose group the itinerary does not list is not
  // collapsed, comes through as itself, and stands in for nothing.
  const authored = new Set(itinerary.segments.map((segment) => segment.id));

  return applySegmentGroups(chain, itinerary.groups).map((segment) => {
    const memberIds =
      segment.group_id === null || authored.has(segment.id)
        ? undefined
        : membersByGroup.get(segment.group_id);

    return {
      ...(segment.color === null ? {} : { color: segment.color }),
      // The contract's geometry under the name the profile reads it by, as in
      // `itineraryGeometry`.
      geojson: segment.geojson as ProfileInput | null,
      id: segment.id,
      ...(memberIds === undefined ? {} : { memberIds }),
      metrics: {
        altitudeMax: segment.altitude_max,
        altitudeMin: segment.altitude_min,
        ascent: null,
        descent: null,
        difficulty: null,
        // Cumulatives are the ROW's to accumulate, not a leg's to state: a segment knows its own
        // climb and nothing about the legs before it. Left null so the walk carries them.
        distance: null,
        duration: segment.duration,
        sectionAscent: segment.ascent,
        sectionDescent: segment.descent,
        sectionDistance: segment.distance,
      },
      // `name` is non-nullable on the wire, unlike a waypoint's: a leg is always named, even if
      // only by the default the studio gives it. A collapsed group carries the group's name.
      name: segment.name,
    };
  });
};

/**
 * itineraryWaypoints maps an itinerary's stored waypoints onto the shape an element draws.
 *
 * A named place divides the itinerary and an unnamed one only pins it, which needs no
 * configuration here because it is what the two waypoint modes already mean: a point of
 * interest carries a name, a bare marker usually does not.
 *
 * Two things the wire does not carry, stated rather than guessed. `position` is an **ordinal**
 * (nothing anywhere records a distance along the itinerary), so every waypoint is placed by
 * projecting its coordinate, which is also what marks a lollipop's junction once per pass. And
 * a waypoint with no geometry is skipped: there is no place to put it, and a row that names
 * one would be a row about nowhere.
 *
 * The icon carries through under the name the glyph seam uses. An itinerary states one per
 * waypoint out of a closed vocabulary, and the default provider answers every name in it, so a
 * summit, a refuge and a water point read as three different pins with no icon set to supply.
 * Dropped here, they would all read as the same pin.
 *
 * Everything the waypoint says about the PLACE (its services, its cut-off, how to reach it,
 * what the author wanted published about it) travels under `details`, as one optional object
 * rather than as five loose fields. This function is the only seam between the wire record and
 * what an element draws, so a field that stops here reaches nothing.
 */
export const itineraryWaypoints = (
  itinerary: Pick<ItineraryWithDetails, "waypoints">,
): Waypoint[] =>
  inChainOrder(itinerary.waypoints).flatMap((waypoint) => {
    const point = pointOf(waypoint);
    // Each is painted or printed as it comes, so each is copied only where it is text.
    const color = textOf(waypoint.color);
    const glyph = textOf(waypoint.icon);
    const name = textOf(waypoint.name);

    return point === null
      ? []
      : [
          {
            ...(color === undefined ? {} : { color }),
            ...detailsOf(waypoint),
            ...(glyph === undefined ? {} : { glyph }),
            id: waypoint.id,
            lngLat: point,
            ...(name === undefined ? {} : { name }),
          } satisfies Waypoint,
        ];
  });

/**
 * detailsOf gathers a waypoint's enrichment into the sub-shape an element reads, or nothing at
 * all where the waypoint carries none.
 *
 * **This is where the wire's four spellings of "nothing" collapse into one.** A field can be
 * absent, explicitly null, an empty array, or an object whose every member is null, which is
 * what a partial write stores and so the ordinary case. Each read folds the first two together,
 * `pick` drops the fourth, and an object left with no keys is dropped entirely rather than
 * carried as `{}`. What reaches an element is optional-and-non-empty throughout, so a renderer
 * asks whether a key is there and has its answer.
 *
 * It copies nothing it has not read. The contract's type is a claim about a deployment this
 * package does not control, and what a place states reaches an `href`, an image source and a
 * `tel:` address. So a member is copied where it is in the shape the element states (text, a
 * finite number, an instant, a list, an object), and left out in any other, at the cost of that
 * member alone: a list entry that is no object takes neither its list nor the itinerary with it.
 *
 * The snake_case-to-camelCase rename is not cosmetic either. `WaypointDetails` is part of this
 * package's own published surface, where every other field is camelCase; carrying
 * `stop_duration` through would put one wire convention in the middle of an element
 * API, and would tie that API to a REST spelling the Data API does not even use.
 */
const detailsOf = (waypoint: ItineraryWaypoint): { details?: WaypointDetails | undefined } => {
  // `amenities` is non-nullable on the contract and is still read through `listOf`, because
  // the contract is not the only thing this reads. A published SDK is pointed at whatever
  // deployment the consumer has, and an itinerary served by one older than this field simply
  // has no such key: reading `.length` off it directly would throw on every waypoint of every
  // itinerary, which is a hard failure in place of a missing badge.
  const amenities = listOf(waypoint.amenities).filter((amenity) => typeof amenity === "string");

  const details = pick<WaypointDetails>({
    amenities: amenities.length > 0 ? amenities : undefined,
    contact: contactOf(waypoint.contact),
    description: textOf(waypoint.description),
    media: mediaOf(waypoint.media),
    properties: propertiesOf(waypoint.properties),
    timing: timingOf(waypoint.timing),
  });

  return details === undefined ? {} : { details };
};

/**
 * Reads an instant as RFC 3339, whether the caller's transport parsed it into a Date or not, or
 * `undefined` where the wire holds neither, or a Date that names no instant.
 */
const isoOf = (value: Date | string | null | undefined): string | undefined => {
  if (typeof value === "string") {
    return value;
  }

  return value instanceof Date && !Number.isNaN(value.getTime()) ? value.toISOString() : undefined;
};

/** Reads a finite number, or `undefined` where the wire holds anything else. */
const numberOf = (value: number | null | undefined): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;

/**
 * Reads a block the wire states as an object, or `undefined` where it holds anything else: the
 * wire's two absent states, missing and explicitly null, among them.
 */
const blockOf = <T extends object>(value: T | null | undefined): T | undefined =>
  typeof value === "object" && value !== null ? value : undefined;

/** Reads a list, or an empty one where the wire holds anything else. */
const listOf = <T>(value: T[] | null | undefined): T[] => (Array.isArray(value) ? value : []);

/**
 * Reads the entries of a list that are objects, in the order the list states them. An entry is
 * read before its members are, so one `null` in a list costs that entry and nothing beside it.
 */
const entriesOf = <T extends object>(value: T[] | null | undefined): T[] =>
  listOf(value).filter((entry) => blockOf(entry) !== undefined);

/**
 * pick drops the `undefined` members of an object, and the object itself once nothing is left.
 *
 * One helper rather than a `delete` at each site, because "an object of all-nulls is the same
 * as no object" is the rule that has to hold for every one of these shapes, not just the ones
 * somebody remembered.
 */
const pick = <T extends object>(source: { [K in keyof T]: T[K] | undefined }): T | undefined => {
  // `Object.fromEntries` answers a record of its values. The cast restates the members the
  // filter kept, each of which `source` typed.
  const out = Object.fromEntries(
    Object.entries(source).filter(([, value]) => value !== undefined),
  ) as T;

  return Object.keys(out).length === 0 ? undefined : out;
};

/** Maps a stored timing block onto the element's camelCase shape. */
const timingOf = (timing: ItineraryWaypoint["timing"]): WaypointDetails["timing"] | undefined => {
  const value = blockOf(timing);

  return value === undefined
    ? undefined
    : pick<NonNullable<WaypointDetails["timing"]>>({
        // The client parses a `date-time` into a Date; the element shape states an RFC 3339
        // string. Serializing here rather than carrying the Date keeps `WaypointDetails`
        // structurally comparable across the REST and Data API paths, where the latter has no
        // Date at all, and keeps a mutable object out of a readonly shape.
        //
        // A string is accepted as well as a Date, and not out of caution: an itinerary that
        // reached this function through anything other than the client's own parse (a cached
        // JSON blob, a server-rendered payload, a hand-built fixture) carries the raw wire
        // string, and `.toISOString()` on it is a TypeError that takes out the whole itinerary
        // rather than one label.
        cutoffAt: isoOf(value.cutoff_at),
        stopDuration: numberOf(value.stop_duration),
      });
};

/**
 * Maps a stored contact block onto the element's camelCase shape, each member where it is text.
 *
 * A card turns the phone into `tel:`, the email into `mailto:`, and the website and the booking
 * address into an `href` where `isWebAddress` accepts them.
 */
const contactOf = (
  contact: ItineraryWaypoint["contact"],
): WaypointDetails["contact"] | undefined => {
  const value = blockOf(contact);

  return value === undefined
    ? undefined
    : pick<NonNullable<WaypointDetails["contact"]>>({
        address: textOf(value.address),
        bookingUrl: textOf(value.booking_url),
        email: textOf(value.email),
        openingHours: textOf(value.opening_hours),
        phone: textOf(value.phone),
        website: textOf(value.website),
      });
};

/**
 * Reads a member the element shape states as text, or `undefined` where the wire holds anything
 * else.
 *
 * The parameter is `unknown` because the contract's type is a claim about a deployment this
 * package does not control: a media entry reaches an `href` and an image source, and a value
 * copied on the type's word alone reaches them unread.
 */
const textOf = (value: unknown): string | undefined =>
  typeof value === "string" ? value : undefined;

/**
 * mediaOf maps a stored media block onto the element's shape, dropping either list where empty.
 *
 * It copies nothing it has not read: each list where it is a list, each entry where it is an
 * object, a link where its `label` and its `url` are text, a photo where its `url` is, and a
 * caption where it is. A list or an entry in any other shape is left out. An address the API
 * would refuse is still copied, because a card states it as text: `waypointMediaLinkIsLink`
 * decides which entry a renderer anchors.
 */
const mediaOf = (media: ItineraryWaypoint["media"]): WaypointDetails["media"] | undefined => {
  const value = blockOf(media);
  if (value === undefined) {
    return undefined;
  }

  const photos = entriesOf(value.photos).flatMap((photo) => {
    const url = textOf(photo.url);
    const caption = textOf(photo.caption);

    return url === undefined ? [] : [{ ...(caption === undefined ? {} : { caption }), url }];
  });

  const links = entriesOf(value.links).flatMap((link) => {
    const label = textOf(link.label);
    const url = textOf(link.url);

    return label === undefined || url === undefined ? [] : [{ label, url }];
  });

  return pick<NonNullable<WaypointDetails["media"]>>({
    links: links.length > 0 ? links : undefined,
    photos: photos.length > 0 ? photos : undefined,
  });
};

/**
 * Maps stored custom fields onto the element's shape, preserving their order.
 *
 * A field is kept where it is an object whose `key`, `label` and `value` are text: a card prints
 * all three, and `waypointPropertyIsLink` reads the value before a renderer anchors it. A `format`
 * is kept where it is a word, and a field with none reads as text.
 */
const propertiesOf = (
  properties: ItineraryWaypoint["properties"],
): WaypointDetails["properties"] | undefined => {
  const fields = entriesOf(properties).flatMap((property) => {
    const key = textOf(property.key);
    const label = textOf(property.label);
    const value = textOf(property.value);
    const format = typeof property.format === "string" ? property.format : undefined;

    return key === undefined || label === undefined || value === undefined
      ? []
      : [{ ...(format === undefined ? {} : { format }), key, label, value }];
  });

  return fields.length === 0 ? undefined : fields;
};

/**
 * pointOf reads a waypoint's coordinate, or `null` where it has none to read.
 *
 * **It flattens first, because the wire wraps.** A waypoint stores a `GeometryCollection`
 * holding one `Point` (the same one-level wrapper an itinerary's own geometry uses), and a
 * reader that matched `type === "Point"` directly would find nothing on any real itinerary. It
 * would fail the quiet way: every waypoint dropped, so the table renders its empty state and
 * the profile draws no pins, no axis labels and no section chips, all without an error. That
 * is why this walks rather than narrows.
 *
 * `flattenGeometries` is the same recursion `profileLines` uses for the itinerary itself, so both
 * halves of one itinerary are unwrapped by one rule rather than by two that agree until a
 * nested collection turns up.
 *
 * The FIRST point wins. A waypoint is one place; a collection carrying several is malformed,
 * and picking the first is a better answer than pinning a centroid nothing recorded.
 */
const pointOf = (waypoint: ItineraryWaypoint): readonly [number, number] | null => {
  const geometry = waypoint.geojson;
  if (geometry === null || typeof geometry !== "object" || !("type" in geometry)) {
    return null;
  }

  for (const leaf of flattenGeometries(geometry)) {
    if (leaf.type !== "Point" || !Array.isArray(leaf.coordinates)) {
      continue;
    }

    // A point names its place where it states a longitude and a latitude, both finite: one
    // written short, or at no finite number, is passed over for the next.
    if (namesPlace(leaf.coordinates)) {
      return [leaf.coordinates[0], leaf.coordinates[1]];
    }
  }

  return null;
};

/**
 * itineraryWaypoint maps ONE stored waypoint onto the shape an element draws.
 *
 * The single-record door onto {@link itineraryWaypoints}, for the surfaces that hold one place
 * rather than an itinerary: a card about the pin somebody clicked, an editor showing what a
 * visitor will read while the author writes it. It is the same mapping rather than a second one
 * (it delegates), so a field that reaches a table row reaches a card, and a field that stops
 * here stops in both.
 *
 * Null for a waypoint with no geometry, which the list form skips for the same reason: there is
 * no place to put it, and a card about nowhere is a card about nothing.
 */
export const itineraryWaypoint = (
  waypoint: ItineraryWithDetails["waypoints"][number],
): Waypoint | null => itineraryWaypoints({ waypoints: [waypoint] })[0] ?? null;
