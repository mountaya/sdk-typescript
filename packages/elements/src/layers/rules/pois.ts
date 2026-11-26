/**
 * Points of interest: the tile vocabulary, and the icon and colour each category renders
 * with.
 *
 * Two vocabularies meet here. The POI vector tiles and the OpenMapTiles base style speak
 * lower-case `class`/`subclass` strings (`restaurant`, `camp_site`, `alpine_hut`), while
 * the Data API speaks the upper-snake `PoiCategory` enum. Anything that turns a clicked
 * tile feature into an API value crosses that line, and this module is the crossing.
 */

import type { DataSchema } from "@mountaya/client";

import { foldAsciiCapitals } from "../../rules/asciiFold.js";

type PoiCategory = DataSchema.PoiCategory;

/**
 * The OpenMapTiles category strings the POI tiles emit, mapped onto the API enum.
 *
 * Several tile categories collapse onto one API value (a spring, a drinking fountain and
 * a well are all a water source), because the API vocabulary describes what a thing is
 * *for*, and that is the question an itinerary planner is asking.
 */
const poiCategoryByOmtCategory: Record<string, PoiCategory> = {
  alpine_hut: "HUT",
  cafe: "CAFE",
  camp_site: "CAMPSITE",
  caravan_site: "CARAVAN_SITE",
  chalet: "ACCOMMODATION",
  drinking_water: "WATER_SOURCE",
  fast_food: "RESTAURANT",
  food_court: "RESTAURANT",
  guest_house: "ACCOMMODATION",
  hospital: "HOSPITAL",
  hostel: "ACCOMMODATION",
  hotel: "ACCOMMODATION",
  parking: "PARKING",
  pharmacy: "PHARMACY",
  restaurant: "RESTAURANT",
  shelter: "SHELTER",
  spring: "WATER_SOURCE",
  toilets: "TOILETS",
  viewpoint: "VIEWPOINT",
  water_well: "WATER_SOURCE",
  wilderness_hut: "HUT",
};

/**
 * omtCategoryToPoiEnum resolves an OpenMapTiles tile category string to the API's
 * `PoiCategory`, or null when the category is outside the mapped vocabulary.
 *
 * Null rather than a guess: a caller turning a map click into an API call should decline
 * rather than send a category the user did not point at. The input's ASCII capitals are folded
 * first, so a `Restaurant` from a style variant still resolves, and nothing else is: a Kelvin
 * sign is no `k`.
 */
export const omtCategoryToPoiEnum = (category: string): PoiCategory | null => {
  const key = foldAsciiCapitals(category);

  // An own key alone: a name every object inherits (`constructor`, `toString`) is a category
  // outside the vocabulary, and a plain read would answer the inherited member for it.
  return Object.hasOwn(poiCategoryByOmtCategory, key)
    ? (poiCategoryByOmtCategory[key] ?? null)
    : null;
};

/**
 * PoiCategoryStyle is the glyph name and feature colour one POI category renders with.
 */
export interface PoiCategoryStyle {
  /** The feature colour, as a CSS hex colour. */
  readonly color: string;
  /** The glyph name the category is drawn with. */
  readonly icon: string;
}

/**
 * poiCategoryStyles maps every `PoiCategory` to the icon and colour it is drawn in.
 *
 * The categories the POI tile overlay also renders mirror the platform's own tile styling
 * exactly, which is what makes a search-result marker sit on top of the tile-rendered POI
 * at the zooms where both are visible instead of beside it in a different colour. The
 * search-only categories (returnable by search, absent from the tile overlay) use
 * palette-aligned colours and category-appropriate glyphs.
 *
 * Exhaustive over the enum with no fallback, so a category added to the API surfaces here
 * as a compile error rather than an unstyled marker.
 *
 * The `icon` values name glyphs, and whether a given set carries one is a property of that
 * set: see {@link IconProvider}. A provider missing a glyph is a marker to answer with
 * your own default, not an error.
 */
export const poiCategoryStyles: Readonly<Record<PoiCategory, PoiCategoryStyle>> = {
  ACCOMMODATION: { color: "#7b1fa2", icon: "apartment-building" },
  AIRPORT: { color: "#455a64", icon: "airport" },
  BUS_STATION: { color: "#455a64", icon: "bus" },
  CABLE_CAR: { color: "#455a64", icon: "tram" },
  CAFE: { color: "#e53935", icon: "cutlery" },
  CAMPSITE: { color: "#2e7d32", icon: "camping" },
  CARAVAN_SITE: { color: "#6d4c41", icon: "camper-van" },
  HOSPITAL: { color: "#d81b60", icon: "medical-cross" },
  HUT: { color: "#ff9800", icon: "hut" },
  PARKING: { color: "#1565c0", icon: "parking-sign" },
  PASS: { color: "#795548", icon: "pass" },
  PEAK: { color: "#5d4037", icon: "mountain" },
  PHARMACY: { color: "#4caf50", icon: "medical-cross" },
  RESTAURANT: { color: "#e53935", icon: "cutlery" },
  SHELTER: { color: "#ff9800", icon: "campground" },
  SUPERMARKET: { color: "#8e24aa", icon: "cart" },
  TOILETS: { color: "#0288d1", icon: "toilet" },
  TRAIN_STATION: { color: "#455a64", icon: "train" },
  VIEWPOINT: { color: "#00897b", icon: "eye" },
  WATER_SOURCE: { color: "#2196f3", icon: "droplet" },
};
