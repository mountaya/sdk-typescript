/**
 * The amenity badge glyph vocabulary.
 *
 * One glyph per service a waypoint can declare, drawn small and stacked above a pin on an
 * elevation profile or laid out as a chip in a table. Named `amenity-*` rather than reusing the
 * waypoint icon names beside them, and that prefix is doing real work: `picnic`, `shop`,
 * `parking-sign` and `cable-car` exist in BOTH vocabularies, and they answer different
 * questions. A waypoint icon is the picture its author chose for the pin; an amenity is a fact
 * about the place, and one hut states several at once. Sharing a key would make an installed set
 * unable to draw them differently: a badge wants a flat monochrome shape at 12px, a pin wants a
 * detailed one at 24px.
 *
 * **DOM only.** These never become map sprites. An amenity is read from a badge over a chart or
 * a chip in a row, never from a marker on a tile, and adding them to the sprite sheet would cost
 * every map consumer bytes for something no map draws.
 *
 * They are answered by the MARKER provider all the same, and the accompanying test holds that:
 * the set that knows what a refuge looks like is the one that knows what a shower looks like,
 * where a control set answers `zoom-in` and neither. Family and sprite sheet are two questions,
 * and only the second one these stay out of.
 *
 * The equality with the API's own vocabulary is a type check, exactly as it is for the waypoint
 * glyphs, and it leaves nothing in the module. Each list is held to the schema's union where it
 * is declared, so an amenity removed from the API fails this file's build on the entry that no
 * longer exists. The other direction, an amenity added to the API and missing here, is a probe
 * in `amenities.test.ts`, which the package's type-check compiles: it fails there and never as
 * a blank square at the top of somebody's chart.
 */

import type { RestSchema } from "@mountaya/client";

/** AMENITY_GLYPHS is every amenity badge glyph, one per service a waypoint can declare. */
export const AMENITY_GLYPHS = [
  "amenity-accommodation",
  "amenity-assistance",
  "amenity-cable-car",
  "amenity-camping",
  "amenity-drinks",
  "amenity-drop-bag",
  "amenity-first-aid",
  "amenity-food",
  "amenity-hot-meal",
  "amenity-luggage-storage",
  "amenity-medical",
  "amenity-mobile-signal",
  "amenity-parking",
  "amenity-pet-friendly",
  "amenity-picnic",
  "amenity-power-charging",
  "amenity-public-transport",
  "amenity-rest-area",
  "amenity-shelter",
  "amenity-shop",
  "amenity-showers",
  "amenity-shuttle",
  "amenity-snacks",
  "amenity-timing-checkpoint",
  "amenity-toilets",
  "amenity-viewpoint",
  "amenity-waste",
  "amenity-water",
  "amenity-wheelchair-access",
  "amenity-wifi",
] as const satisfies readonly GlyphOf<WireAmenity>[];

/** One of the amenity badge glyphs. */
export type AmenityGlyph = (typeof AMENITY_GLYPHS)[number];

/**
 * The amenity a waypoint carries on the wire.
 *
 * Aliased here so the two lists below and above name one type rather than reaching through the
 * schema twice, and so a reader of this file can see what it is being held against.
 */
type WireAmenity = RestSchema.ItineraryWaypoint["amenities"][number];

/**
 * The glyph name an amenity resolves to, as a type-level mapping.
 *
 * `amenity-${T}` is the whole rule: there is no table to keep in step, because the prefix is
 * the transform. So holding the list against the API is enough, and the template literal holds
 * the naming against itself.
 */
type GlyphOf<T extends string> = `amenity-${T}`;

/**
 * amenityGlyph names the glyph an amenity is drawn with.
 *
 * The prefix is applied here rather than at each call site so a renderer never spells the
 * convention out itself, and so the one place it could drift is one function rather than every
 * badge that draws one.
 *
 * It takes a `string` rather than the closed union, for the same reason `Waypoint.glyph` is a
 * string: the element layer names glyphs, it does not close them. A caller reads
 * `details.amenities`, which carries what the itinerary stated, and an installed icon set
 * either answers that name or falls back, exactly as it does for a waypoint's own icon. The
 * closed vocabulary is still held, by {@link AMENITY_GLYPHS} and the type it satisfies.
 */
export const amenityGlyph = (amenity: string): string => `amenity-${amenity}`;

/**
 * waypointAmenities is every amenity the contract lets a waypoint state, each keyed by itself, in
 * the order {@link WAYPOINT_AMENITIES} lists them.
 *
 * The `satisfies` clause ties it to the generated `WaypointAmenity` in both directions: an amenity
 * the contract adds leaves a missing key, and one it does not declare is an excess property of
 * the literal, so `tsc` fails at this declaration either way. Each value is typed by its own key,
 * so none can name another amenity in place of its own.
 */
const waypointAmenities = {
  water: "water",
  drinks: "drinks",
  food: "food",
  "hot-meal": "hot-meal",
  snacks: "snacks",
  medical: "medical",
  "first-aid": "first-aid",
  toilets: "toilets",
  showers: "showers",
  "drop-bag": "drop-bag",
  "luggage-storage": "luggage-storage",
  assistance: "assistance",
  "rest-area": "rest-area",
  accommodation: "accommodation",
  shelter: "shelter",
  camping: "camping",
  picnic: "picnic",
  shop: "shop",
  parking: "parking",
  shuttle: "shuttle",
  "public-transport": "public-transport",
  "cable-car": "cable-car",
  "power-charging": "power-charging",
  wifi: "wifi",
  "mobile-signal": "mobile-signal",
  waste: "waste",
  "pet-friendly": "pet-friendly",
  "wheelchair-access": "wheelchair-access",
  viewpoint: "viewpoint",
  "timing-checkpoint": "timing-checkpoint",
} as const satisfies { [K in RestSchema.WaypointAmenity]: K };

/**
 * WAYPOINT_AMENITIES is the amenity vocabulary a picker grid or a course legend walks.
 *
 * Declared here rather than read out of a zod enum's `.options`, which is the reason `./icons`
 * ships no schema library. `@mountaya/studio` builds `waypointAmenitySchema` from this list for
 * the one place an amenity is untrusted.
 *
 * It sits beside {@link AMENITY_GLYPHS} because the two are one vocabulary seen twice:
 * `amenityGlyph` is a template literal over these names rather than a table, so a consumer
 * drawing a badge needs the list and nothing else.
 *
 * **An amenity is not an icon.** The two overlap in places (both have a notion of parking, of a
 * cable car, of a picnic spot), and they are still different questions. An icon is the picture
 * the author chose for the pin; an amenity is a fact about the place, and a hut drawn with `hut`
 * may serve `water`, `hot-meal` and `accommodation` at once.
 *
 * Read off the keys of a record the contract's own type keys, in the order that record is
 * written in, so an amenity the contract adds or drops fails to compile at the record.
 */
export const WAYPOINT_AMENITIES: readonly WaypointAmenity[] = Object.keys(
  waypointAmenities,
) as WaypointAmenity[];

/** WaypointAmenity is one amenity a waypoint may state. */
export type WaypointAmenity = keyof typeof waypointAmenities;

/**
 * WaypointAmenityGroupId names one section of the amenity picker. The ids are the
 * question the user is answering when they scan that section: can I eat and
 * drink here, can I get help, can I sleep, what is the logistics story, how do I
 * reach it, what else is true of the place.
 */
export type WaypointAmenityGroupId =
  | "access"
  | "comfort"
  | "logistics"
  | "safety"
  | "stay"
  | "sustenance";

/**
 * WAYPOINT_AMENITY_GROUPS partitions the vocabulary into the sections a picker
 * renders, for the same reason WAYPOINT_ICON_GROUPS does: past roughly twenty
 * entries a flat grid makes the user scan the whole set every time.
 *
 * The partition is exhaustive and disjoint over WAYPOINT_AMENITIES, held by the test
 * beside this module and not by the type system (TypeScript cannot express "these arrays
 * union to exactly this set"), so an amenity that lands in no group, or in two,
 * fails the suite instead of quietly disappearing from the picker.
 */
export const WAYPOINT_AMENITY_GROUPS: ReadonlyArray<{
  readonly amenities: readonly WaypointAmenity[];
  readonly id: WaypointAmenityGroupId;
}> = [
  { amenities: ["water", "drinks", "food", "hot-meal", "snacks"], id: "sustenance" },
  { amenities: ["medical", "first-aid", "assistance", "shelter"], id: "safety" },
  { amenities: ["accommodation", "camping", "rest-area"], id: "stay" },
  { amenities: ["toilets", "showers", "picnic", "waste", "wifi", "mobile-signal"], id: "comfort" },
  {
    amenities: ["drop-bag", "luggage-storage", "shop", "timing-checkpoint"],
    id: "logistics",
  },
  {
    amenities: [
      "parking",
      "shuttle",
      "public-transport",
      "cable-car",
      "power-charging",
      "pet-friendly",
      "wheelchair-access",
      "viewpoint",
    ],
    id: "access",
  },
];

/**
 * waypointPropertyFormats is every format the contract gives a customer-defined field, each keyed
 * by itself, in the order {@link WAYPOINT_PROPERTY_FORMATS} lists them. It is tied to the
 * generated `WaypointPropertyFormat` as {@link waypointAmenities} is to `WaypointAmenity`.
 */
const waypointPropertyFormats = {
  text: "text",
  number: "number",
  duration: "duration",
  distance: "distance",
  url: "url",
  date: "date",
} as const satisfies { [K in RestSchema.WaypointPropertyFormat]: K };

/**
 * WAYPOINT_PROPERTY_FORMATS is how a customer-defined field says what its value IS, and the
 * ordered list a format picker walks.
 *
 * A closed set rather than a free string, because it exists to stop a renderer guessing from the
 * digits: `3600` is a duration, a distance or a plain number depending on what the author meant,
 * and only they know which. `text` leads because it is the default a field takes when it declares
 * no format at all.
 *
 * Read off the keys of a record the contract's own type keys, as {@link WAYPOINT_AMENITIES} is.
 */
export const WAYPOINT_PROPERTY_FORMATS: readonly WaypointPropertyFormat[] = Object.keys(
  waypointPropertyFormats,
) as WaypointPropertyFormat[];

/** WaypointPropertyFormat is how a customer-defined field says what its value is. */
export type WaypointPropertyFormat = keyof typeof waypointPropertyFormats;
