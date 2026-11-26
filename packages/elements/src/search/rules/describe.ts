/**
 * The title and the one-line description a search result reads as.
 *
 * Every kind arrives with a different set of fields and the same job: say what this is, and
 * say enough about it to tell it from the next result down. The two are separate because a
 * fallback in one drives suppression in the other: an unnamed restaurant takes "Restaurant"
 * as its title, so the description must not lead with it again.
 *
 * The tokens are joined by a centred middle dot, which is what makes every kind of result
 * read as one list rather than several.
 */

import { unitFigure, unitText } from "../../profile/rules/unitPatterns.js";
import {
  distanceUnitFor,
  elevationUnitFor,
  formatElevation,
  type UnitFormatOptions,
} from "../../profile/rules/units.js";
import { convertLength, METERS_PER_KILOMETER } from "../../units/rules/conversions.js";
import { roundHalfAwayFromZero } from "../../units/rules/rounding.js";
import type { PlaceRow, PoiRow, SearchLabel, SearchWording, WayRow, ZoneRow } from "./types.js";

/** SEPARATOR joins secondary tokens, so every kind reads with the same rhythm. */
const SEPARATOR = " · ";

/**
 * ELEVATION_MIN_METERS suppresses near-zero readings.
 *
 * An OSM `ele=*` tag that is missing or malformed reads as 0, and a POI genuinely at sea
 * level reads close to it, where the number distinguishes nothing anyway. Below this it is
 * dropped and the distance takes the slot.
 */
const ELEVATION_MIN_METERS = 100;

/**
 * DISTANCE_FIGURE_CEILING is the first figure a distance is not stated at in its small unit: a
 * distance that rounds to a thousand meters, or to a thousand feet, is stated in kilometers or
 * miles.
 */
const DISTANCE_FIGURE_CEILING = 1000;

/**
 * titleCase makes a raw OSM enum readable. Underscores become spaces, so
 * `demanding_mountain_hiking` renders as "Demanding mountain hiking" rather than as the
 * token. It is the fallback for a value no localized label covers.
 */
const titleCase = (value: string): string => {
  if (value.length === 0) {
    return value;
  }

  const cleaned = value.replace(/_/g, " ");

  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
};

/**
 * wordFor words one wire value for the reader: the word the wording's resolver answers, or
 * `fallback`, the value's English title, when there is no resolver or it has no word for the value.
 */
const wordFor = (
  label: SearchLabel,
  fallback: string,
  wording: SearchWording | undefined,
): string => {
  const word = wording?.resolveLabel?.(label);

  return word === null || word === undefined || word.length === 0 ? fallback : word;
};

/** placeCategoryWord is a place's category as the reader reads it. */
const placeCategoryWord = (place: PlaceRow, wording: SearchWording | undefined): string =>
  wordFor(
    { kind: "placeCategory", value: place.category },
    titleCase(place.category.toLowerCase()),
    wording,
  );

/** poiCategoryWord is a POI's category as the reader reads it. */
const poiCategoryWord = (poi: PoiRow, wording: SearchWording | undefined): string =>
  wordFor(
    { kind: "poiCategory", value: poi.category },
    titleCase(poi.category.toLowerCase()),
    wording,
  );

/** highwayWord is a way's `highway` tag as the reader reads it. */
const highwayWord = (way: WayRow, wording: SearchWording | undefined): string =>
  wordFor({ kind: "highway", value: way.highway }, titleCase(way.highway), wording);

/**
 * joinTokens drops the empty tokens and joins the rest, so a caller lists the slots
 * positionally without pre-filtering the ones its result did not fill.
 */
const joinTokens = (tokens: (string | null | undefined)[]): string =>
  tokens.filter((token): token is string => Boolean(token && token.length > 0)).join(SEPARATOR);

/**
 * suppressIfMatchesName drops a token that would repeat the row's title verbatim, ignoring
 * case: the "Train station · Train station" double-print, which happens whenever a name
 * equals its own category.
 */
const suppressIfMatchesName = (token: string | null | undefined, name: string): string => {
  if (!token || token.length === 0) {
    return "";
  }

  if (token.toLowerCase() === name.toLowerCase()) {
    return "";
  }

  return token;
};

/**
 * countryFlagEmoji turns an ISO 3166-1 alpha-2 code into its flag, through the Unicode
 * regional-indicator pair. Anything that is not exactly two ASCII letters yields "", which
 * `joinTokens` then drops.
 */
const countryFlagEmoji = (code: string): string => {
  if (code.length !== 2) {
    return "";
  }

  const upper = code.toUpperCase();
  const a = upper.charCodeAt(0);
  const b = upper.charCodeAt(1);

  if (a < 65 || a > 90 || b < 65 || b > 90) {
    return "";
  }

  return String.fromCodePoint(0x1f1e6 + (a - 65), 0x1f1e6 + (b - 65));
};

/**
 * formatCountryToken pairs a country's localized name with its flag, so cross-border
 * namesakes (Annecy in France against Annecy in Belgium) differ at a glance rather than on
 * a second read. Either half alone still renders; neither yields "".
 */
const formatCountryToken = (
  code: string | null | undefined,
  name: string | null | undefined,
): string => {
  const flag = code ? countryFlagEmoji(code) : "";

  if (name && flag) {
    return `${name} ${flag}`;
  }

  if (name) {
    return name;
  }

  if (flag) {
    return flag;
  }

  return "";
};

/**
 * placeTitle is a place's name, then the geocoder's pre-joined address label for an unnamed
 * address, then its category. Geocoded data does not always carry a name, and a
 * row with a blank title is unreadable and unclickable-looking.
 *
 * The category is worded by `wording.resolveLabel`, and reads as the English title of the wire
 * value ("Populated place") without one. A caller passes the wording it passes
 * {@link describePlace}, so the second line drops the word the title already is.
 */
export const placeTitle = (place: PlaceRow, wording?: SearchWording): string => {
  if (place.name.length > 0) {
    return place.name;
  }

  if (place.category === "ADDRESS" && place.label.length > 0) {
    return place.label;
  }

  return placeCategoryWord(place, wording);
};

/**
 * poiTitle is a POI's name, else its category. OSM POIs frequently carry no
 * `name` tag at all, so the category (the same token the description would lead with)
 * stands in.
 *
 * The category is worded by `wording.resolveLabel`, and reads as the English title of the wire
 * value ("Hut") without one, on the terms {@link placeTitle} states.
 */
export const poiTitle = (poi: PoiRow, wording?: SearchWording): string =>
  poi.name.length > 0 ? poi.name : poiCategoryWord(poi, wording);

/**
 * wayTitle is a way's name, else its `highway` tag. Trails and service roads are
 * often unnamed, on the same terms as an unnamed POI.
 *
 * The tag is worded by `wording.resolveLabel`, and reads as its English title ("Footway") without
 * one, on the terms {@link placeTitle} states.
 */
export const wayTitle = (way: WayRow, wording?: SearchWording): string =>
  way.name.length > 0 ? way.name : highwayWord(way, wording);

/**
 * describePlace leads with the category, then the region, then the flagged country.
 *
 * The category is worded by `wording.resolveLabel`, and reads as the English title of the wire
 * value ("Populated place") without one. The region and the country's name are the API's own, in
 * the language the round asked for. A place with no region states its country once, in the
 * flagged token.
 *
 * Two kinds break that shape and both earn it. An ADDRESS prefers the geocoder's pre-joined
 * label, which already reads as a street line and would be worse split into tokens. A
 * COUNTRY has nothing to place it inside, so it collapses to its category alone.
 */
export const describePlace = (place: PlaceRow, wording?: SearchWording): string => {
  const name = placeTitle(place, wording);
  const primary = placeCategoryWord(place, wording);
  const countryToken = formatCountryToken(place.country, place.countryName);

  if (place.category === "ADDRESS") {
    if (place.label.length > 0 && place.label.toLowerCase() !== name.toLowerCase()) {
      if (countryToken.length === 0) {
        return place.label;
      }

      return joinTokens([place.label, countryToken]);
    }

    return joinTokens([suppressIfMatchesName(primary, name), countryToken]);
  }

  if (place.category === "COUNTRY") {
    return primary;
  }

  return joinTokens([
    suppressIfMatchesName(primary, name),
    suppressIfMatchesName(place.region, name),
    countryToken,
  ]);
};

/**
 * formatDistanceToken renders meters as a short token: rounded to the nearest ten meters, because
 * a search hit reported to the meter claims a precision the geocoder does not have, and in
 * kilometers to one decimal once that figure reaches a thousand. The unit is chosen on the rounded
 * figure, the one a reader sees, so 995 m reads "1.0 km" and never "1000 m". A distance that
 * rounds to zero in the small unit is not stated, and the token is empty: "0 m" claims a
 * measurement of a hit the reader is standing on.
 *
 * Every figure rounds half away from zero on the decimal it reads as, so 1,150 m is "1.2 km" in
 * every SDK, where rounding the binary value 1.15 is held as, 1.1499999…, would write "1.1 km".
 *
 * With `units` the same rule runs in the reader's system and digits: meters and kilometers, or
 * feet and miles, the figure written by the locale's number format and set in the pattern the
 * contract's CLDR table gives the reader's language for its unit, as every other measure is. With
 * none it writes metric in Latin digits.
 */
const formatDistanceToken = (meters: number, units: UnitFormatOptions | undefined): string => {
  if (units === undefined) {
    const tens = roundHalfAwayFromZero(meters / 10, 0) * 10;
    if (tens === 0) {
      return "";
    }

    // The tenth is rounded on its decimal value first, and `toFixed` then writes that double
    // exactly, with no rounding of its own left to do.
    return tens >= DISTANCE_FIGURE_CEILING
      ? `${roundHalfAwayFromZero(meters / METERS_PER_KILOMETER, 1).toFixed(1)} km`
      : `${tens} m`;
  }

  const small = elevationUnitFor(units.length);
  const large = distanceUnitFor(units.length);
  const tens = roundHalfAwayFromZero(convertLength(meters, "meter", small) / 10, 0) * 10;
  if (tens === 0) {
    return "";
  }

  return tens >= DISTANCE_FIGURE_CEILING
    ? unitText(
        unitFigure(convertLength(meters, "meter", large), units.language, {
          maximumFractionDigits: 1,
          minimumFractionDigits: 1,
          signDisplay: "negative",
        }),
        large,
        units.language,
      )
    : unitText(
        unitFigure(tens, units.language, { maximumFractionDigits: 0, signDisplay: "negative" }),
        small,
        units.language,
      );
};

/**
 * describePoi leads with the category, then elevation when it is meaningful and
 * distance from the search origin otherwise, then the admin context and the flagged country.
 * A distance that rounds to zero (under five meters, or under five feet) is left out, and the
 * row reads without it.
 *
 * The category is worded by `wording.resolveLabel`, and reads as the English title of the wire
 * value ("Hut") without one. The elevation and the distance are stated in `wording.units`, the
 * reader's system and digits, and in metric with Latin digits without them.
 *
 * Elevation before distance because it is the more distinguishing of the two in the terrain
 * this search runs over: three huts within a kilometer of each other are told apart by their
 * altitude, not by which is nearer the query.
 */
export const describePoi = (poi: PoiRow, wording?: SearchWording): string => {
  const name = poiTitle(poi, wording);
  const primary = suppressIfMatchesName(poiCategoryWord(poi, wording), name);
  const units = wording?.units;

  let secondary = "";

  if (
    poi.elevation !== null &&
    poi.elevation !== undefined &&
    poi.elevation >= ELEVATION_MIN_METERS
  ) {
    secondary =
      units === undefined
        ? `${Math.round(poi.elevation)} m`
        : formatElevation(poi.elevation, units);
  } else if (
    poi.distanceMeters !== null &&
    poi.distanceMeters !== undefined &&
    poi.distanceMeters > 0
  ) {
    secondary = formatDistanceToken(poi.distanceMeters, units);
  }

  const admin = suppressIfMatchesName(poi.city ?? poi.region ?? "", name);

  return joinTokens([primary, secondary, admin, formatCountryToken(poi.country, poi.countryName)]);
};

/**
 * describeWay leads with the `highway` tag, then the SAC scale grade or the
 * surface, then the admin context and the flagged country.
 *
 * The tag, the grade and the surface are each worded by `wording.resolveLabel`, which answers a
 * surface as the whole token, since where the word for "surface" goes is the language's. Without
 * a word they read as the English titles of the OpenStreetMap values: "Footway", "Alpine hiking",
 * "gravel surface".
 *
 * The grade is dropped when it is `hiking`, the unremarkable default that every third path
 * carries: a token every row shares distinguishes none of them.
 */
export const describeWay = (way: WayRow, wording?: SearchWording): string => {
  const name = wayTitle(way, wording);
  const primary = suppressIfMatchesName(highwayWord(way, wording), name);

  let secondary = "";

  if (way.sacScale && way.sacScale !== "hiking") {
    secondary = wordFor(
      { kind: "sacScale", value: way.sacScale },
      titleCase(way.sacScale),
      wording,
    );
  } else if (way.surface) {
    secondary = wordFor(
      { kind: "surface", value: way.surface },
      `${titleCase(way.surface).toLowerCase()} surface`,
      wording,
    );
  }

  const admin = suppressIfMatchesName(way.city ?? way.region ?? "", name);

  return joinTokens([primary, secondary, admin, formatCountryToken(way.country, way.countryName)]);
};

/**
 * describeZone is a zone's own description, or nothing. The zone's name is its title, so this
 * line is whatever the author wrote beside it; a zone with no description reads title-only.
 */
export const describeZone = (zone: ZoneRow): string | undefined => zone.description ?? undefined;
