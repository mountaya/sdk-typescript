/**
 * The row model a search result renders as.
 *
 * Every wire shape a search answers (places, POIs, ways, itineraries, collections, zones)
 * reaches a list that draws one kind of row. This is the shape in between: a title, an optional
 * second line, the ranges of the title that matched, and the payload the row hands back when it
 * is picked.
 *
 * The row is the unit rather than the wire object because every consumer of a search result
 * does the same three things with it, and doing them per kind is where the divergence lives:
 * one renderer starts titling zones by their level and another by their id, and the two
 * lists stop agreeing about what the same result is called.
 *
 * Nothing here renders. `@mountaya/elements-react` draws these rows and a consumer with
 * their own component library draws them their own way, from the same mapping.
 */

import type { Position } from "geojson";

import type { DataSchema } from "@mountaya/client";

import type { BoundingBox } from "../../geo/rules/types.js";
import type { UnitFormatOptions } from "../../profile/rules/units.js";

// Published from here, where a search's contract names them, and declared with the bounds and
// the unit options they are.
export type { BoundingBox } from "../../geo/rules/types.js";
export type { UnitFormatOptions } from "../../profile/rules/units.js";

/**
 * The Data API entities the mappers below take, aliased rather than re-declared: the rule
 * `compose/rules/types.ts` states at length, for the same reason. A structural twin compiles
 * happily while missing a field the contract added.
 *
 * A `*Row` name rather than the wire name because a consumer holds these on their way INTO a
 * row and for nothing else, and because `Place` and `Way` are words a host application is
 * likely to have its own of.
 */
export type PlaceRow = DataSchema.Place;
/** PoiRow is a point of interest as the Data API answers one. */
export type PoiRow = DataSchema.Poi;
/** WayRow is a named way as the Data API answers one. */
export type WayRow = DataSchema.Way;
/** ItineraryRow is an itinerary as a search answers one. */
export type ItineraryRow = DataSchema.ItinerarySearchResult;
/** CollectionRow is a collection as a search answers one. */
export type CollectionRow = DataSchema.CollectionSearchResult;
/** ZoneRow is a zone as a search answers one. */
export type ZoneRow = DataSchema.ZoneSearchResult;

/**
 * The severity taxonomy the Data API reports a zone's level in.
 *
 * Named for its vocabulary because `ZoneLevel` is taken: `@mountaya/elements`, its `./data` and
 * `@mountaya/elements/editor` publish the REST spelling (`"info"`, `"danger"`), as
 * `@mountaya/client` does. The Data API screams its level, and a bare name here would make the
 * same word mean two incompatible things depending on which entry point a consumer imported it
 * from.
 */
export type DataZoneLevel = DataSchema.ZoneLevel;

/**
 * SearchTargetName is one branch of a search: one section of the result, and one row kind.
 *
 * Read off the request rather than declared, so the sections a renderer can show are exactly
 * the branches the API can be asked for. A target added to the contract lands here without
 * anyone remembering to add it.
 */
export type SearchTargetName = keyof DataSchema.SearchTargetsInput;

/**
 * SECTION_ORDER is the order the sections render in, whatever order they settle in.
 *
 * The branches fan out concurrently and land as they finish, so without a fixed order a
 * section would move under the pointer as a slower one arrived. Itineraries lead because they
 * are the reader's own answers to "where can I go". Places come next and before ways: a town,
 * a summit or a lake a query names is what the reader most often typed, and a way that shares
 * its name (the road to it, the trail over it) is the second reading. Collections trail
 * because a collection is a container rather than a destination.
 */
export const SECTION_ORDER: readonly SearchTargetName[] = [
  "itineraries",
  "places",
  "ways",
  "pois",
  "zones",
  "collections",
];

/**
 * MatchedRange is one `[start, end)` range of a row's title that matched the query, for the
 * renderer to emphasize. Indices into the ORIGINAL string, so the casing the source used
 * survives the highlight.
 */
export type MatchedRange = readonly [number, number];

/**
 * SearchRowPayloadPlace activates a place: the centroid is always present and drives the
 * camera, the bounds are there when the geocoder returned an extent to frame.
 */
export interface SearchRowPayloadPlace {
  readonly bounds?: BoundingBox | undefined;
  readonly kind: "place";
  readonly point: readonly [number, number];
}

/** SearchRowPayloadPoi activates a POI: the centroid moves the camera, the category the pin. */
export interface SearchRowPayloadPoi {
  readonly category: DataSchema.PoiCategory;
  readonly kind: "poi";
  readonly point: readonly [number, number];
}

/**
 * SearchRowPayloadWay activates a way: the anchor is its centroid and always present, the
 * coordinates trace it when the branch verified the geometry, the bounds frame it.
 */
export interface SearchRowPayloadWay {
  readonly anchor: readonly [number, number];
  readonly bounds?: BoundingBox | undefined;
  readonly coordinates?: readonly Position[] | undefined;
  readonly kind: "way";
}

/** SearchRowPayloadItinerary activates an itinerary by id, framed on its extent when known. */
export interface SearchRowPayloadItinerary {
  readonly bounds?: BoundingBox | undefined;
  readonly itineraryId: string;
  readonly kind: "itinerary";
  readonly start?: readonly [number, number] | undefined;
}

/**
 * SearchRowPayloadCollection activates a collection.
 *
 * It carries the collection's metadata rather than only its id, because what a picked
 * collection opens is an editor over exactly these fields, and re-fetching them would show
 * an empty form for as long as the request took. `description` is null for a collection that
 * has none.
 */
export interface SearchRowPayloadCollection {
  readonly collectionId: string;
  readonly description: string | null;
  readonly isPrivate: boolean;
  readonly kind: "collection";
  readonly name: string;
}

/** SearchRowPayloadZone activates a zone, at its anchor point when one is known. */
export interface SearchRowPayloadZone {
  readonly bounds?: BoundingBox | undefined;
  readonly kind: "zone";
  readonly point?: readonly [number, number] | undefined;
  readonly zoneId: string;
}

/**
 * SearchHighlight is what a map draws for the result a reader picked, so the answer stays on the
 * map while the list is read, in the accent the map is drawn under. The variants:
 * - `place`: the point-of-interest pin carrying a point, at the place. A place has no category of
 *   its own, so this is also how a picked itinerary's start and a picked zone's point are marked.
 * - `poi`: its category's own pin in its category's colour, the pin the tiles draw it with, so
 *   the two overlap where both are drawn. A point of interest of no category, and one of a
 *   category the style table does not hold (one the Data API names after this package was
 *   built), is pinned as a place is.
 * - `way`: its line with its two ends where `coordinates` traces one, otherwise its extent
 *   (`bounds`) washed and outlined dashed, across the antimeridian where it crosses it, and
 *   otherwise a pin at its anchor.
 *
 * One is drawn at a time, above everything else on the map, and `null` takes it down.
 */
export type SearchHighlight =
  | { kind: "place"; point: [number, number] }
  | { kind: "poi"; category?: DataSchema.PoiCategory | undefined; point: [number, number] }
  | {
      anchor: [number, number];
      bounds?: BoundingBox | undefined;
      coordinates?: Position[] | undefined;
      kind: "way";
    };

/**
 * SearchRowPayload is what one row hands back when it is picked, discriminated on `kind`,
 * so a single handler answers every section.
 */
export type SearchRowPayload =
  | SearchRowPayloadPlace
  | SearchRowPayloadPoi
  | SearchRowPayloadWay
  | SearchRowPayloadItinerary
  | SearchRowPayloadCollection
  | SearchRowPayloadZone;

/**
 * SearchLabel names one word of a result's title or second line by the wire value it stands for:
 * a place's or a POI's category, as the Data API's enum spells it, or a way's `highway`,
 * `sac_scale` or `surface` tag, as OpenStreetMap spells it.
 *
 * A way's tags are an open vocabulary, so their value is a string: a resolver words the values it
 * knows and answers nothing for the rest.
 */
export type SearchLabel =
  | { readonly kind: "placeCategory"; readonly value: PlaceRow["category"] }
  | { readonly kind: "poiCategory"; readonly value: DataSchema.PoiCategory }
  | { readonly kind: "highway" | "sacScale" | "surface"; readonly value: string };

/**
 * SearchLabelResolver answers the word a reader reads for one {@link SearchLabel}, or `null`,
 * `undefined` or an empty string for a value it has no word for, which then reads as the English
 * title of the wire value ("POPULATED_PLACE" as "Populated place").
 *
 * A seam a host fills, because the words are the host's: its own translations, or the localized
 * category names its layers manifest already carries. A `surface` is answered as the whole token
 * ("Gravel surface"), since where the word for "surface" goes is the language's.
 *
 * @example
 * const words: Record<string, string | undefined> = { "poiCategory.HUT": "Refuge" };
 * const resolveLabel: SearchLabelResolver = ({ kind, value }) => words[`${kind}.${value}`];
 */
export type SearchLabelResolver = (label: SearchLabel) => string | null | undefined;

/**
 * SearchWording is how a result's title and second line are worded for a reader: the words its
 * wire values read as, and the units a distance and an elevation are stated in.
 *
 * Every member is optional, and without one a row reads as the wire states it: English titles of
 * the wire values, and metric figures in Latin digits. The title rules, the describers and the
 * row mappers of `@mountaya/elements/search` each take one, and `SearchEngine` takes it as
 * `wording`.
 */
export interface SearchWording {
  /**
   * The word each wire value reads as. Without it, and for a value it has no word for, a value
   * reads as its English title.
   */
  readonly resolveLabel?: SearchLabelResolver | undefined;
  /**
   * How the reader wants measurements stated: `length` chooses meters and kilometers or feet and
   * miles, and `language` the digits and the unit's short name. Without it, metric in Latin
   * digits.
   */
  readonly units?: UnitFormatOptions | undefined;
}

/**
 * SearchRowSecondary is the second line under a title, discriminated like the payload above.
 *
 * Three variants because the three read differently and formatting them into one string here
 * would take the choice away from the renderer: `text` is a sentence worded for the reader by
 * the {@link SearchWording} its row was built with, and without one a sentence of English
 * wire-value titles and metric figures beside the names the API localized,
 * `metric` is an itinerary's distance and ascent for whatever unit treatment the surface
 * uses, and `count` is a number a renderer pluralizes in its own language. A row with no
 * second line omits it.
 */
export type SearchRowSecondary =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "metric"; readonly ascent: number | null; readonly distance: number | null }
  | { readonly kind: "count"; readonly itineraries: number };

/**
 * SearchRow is one rendered result, whatever section it came from: a stable id, a title with
 * the ranges of it that matched, an optional second line, the activities the row advertises,
 * and the payload picking it hands back.
 *
 * The id is stable across rounds (it is built from the entity's own identity, never from a
 * list position), so a list that re-renders as a slower section lands keeps its rows rather
 * than rebuilding them under the pointer.
 */
export interface SearchRow {
  readonly activities?: readonly DataSchema.ActivitySlug[] | undefined;
  readonly id: string;
  readonly matched?: readonly MatchedRange[] | undefined;
  readonly payload: SearchRowPayload;
  readonly secondary?: SearchRowSecondary | undefined;
  readonly title: string;
}

/**
 * SearchSectionState is one section's render state: loading while its branch is in flight,
 * errored when it failed, settled otherwise.
 *
 * Per section rather than per search, because the branches fail independently: the API
 * answers the ones that worked and reports the ones that did not, so a POI outage must not
 * blank the itineraries beside it.
 */
export type SearchSectionState =
  | { readonly kind: "loading" }
  | {
      readonly kind: "error";
      /**
       * What the failure said: the API's sentence for a branch it reported, or the message of
       * the value the transport rejected with.
       */
      readonly message: string;
      /**
       * The machine-readable code the rejection stated, as the transport spells it. Set where the
       * value a transport rejected with holds a `code` that is text, which a refused dispatch of
       * a tool bus does. A surface words the failure from it.
       */
      readonly code?: string | undefined;
      /**
       * The server's own sentence for the reader, where the rejection held a `detail` that is
       * text. A surface prints it in place of `message`, which for such a rejection is narration
       * for a log.
       */
      readonly detail?: string | undefined;
    }
  | { readonly kind: "settled" };

/** SearchSection is one section of the result: which target it is, how it stands, its rows. */
export interface SearchSection {
  readonly id: SearchTargetName;
  readonly results: readonly SearchRow[];
  readonly state: SearchSectionState;
}

/**
 * SearchSnapshot is the whole search at one moment, and names the query it answers.
 *
 * `roundsSettled` is the one count that is not obvious. A viewport-restricted search that finds
 * nothing broadens and asks again, and between the first round settling empty and the second
 * reseeding to loading there is a frame where every section is settled and empty. A renderer
 * branching on that paints its "nothing found" state and takes it back, so it branches on the
 * round count instead, which only rises when a round actually finished.
 */
export interface SearchSnapshot {
  readonly fallbackActive: boolean;
  readonly isSearching: boolean;
  /**
   * The query the sections answer, trimmed as a round asks it: the one the typing pause last
   * settled on, which inside a pause is not the text in the box, so a round still in flight that
   * lands there lands as its own query's answer. Empty for a blank query; with no transport to ask
   * it through, it names the settled query, answered with nothing. A binding compares it with the
   * text it was handed to tell an answer from a question still pending.
   */
  readonly query: string;
  readonly roundsSettled: number;
  readonly sections: readonly SearchSection[];
}
