/**
 * The waypoint glyph vocabulary.
 *
 * Every icon an itinerary's waypoints can state, in the wire's own spelling. Unlike the control
 * roles beside it, this list is not ours to choose: it is a closed enum on the API, and
 * `itineraryWaypoints` carries the stated name straight through to `Waypoint.glyph`, so the
 * names here and the names the API emits must be the same set or a pin draws nothing.
 *
 * That equality is a type check at the declaration. The list is the keys of a record the
 * schema's own union keys, so an icon removed from the API fails this file's build on the entry
 * that no longer exists, and an icon added to the API fails it on the key that is missing: it
 * fails here and never as a blank pin in somebody's chart.
 *
 * The bundled marker set answers every one of them. That is what the accompanying test holds,
 * and it is the difference between a profile whose waypoints read as a summit, a refuge and a
 * water point and one that draws the same pin for every place.
 */

import type { RestSchema } from "@mountaya/client";

/**
 * waypointGlyphs is every icon the contract lets a waypoint carry, each keyed by itself, in the
 * order {@link WAYPOINT_GLYPHS} lists them.
 *
 * The `satisfies` clause ties it to the generated `WaypointIcon` in both directions: an icon the
 * contract adds leaves a missing key, and one it does not declare is an excess property of the
 * literal, so `tsc` fails at this declaration either way. Each value is typed by its own key, so
 * none can name another icon in place of its own.
 */
const waypointGlyphs = {
  "apartment-building": "apartment-building",
  bed: "bed",
  bus: "bus",
  "cable-car": "cable-car",
  "camper-van": "camper-van",
  camping: "camping",
  "charging-station": "charging-station",
  "circle-check": "circle-check",
  "circle-info": "circle-info",
  "circle-warning": "circle-warning",
  climbing: "climbing",
  cutlery: "cutlery",
  droplet: "droplet",
  eye: "eye",
  flag: "flag",
  // The two endpoint glyphs. An itinerary marks where it begins and where it ends, and a
  // reader scanning a curve needs those two to differ from the service points between
  // them, so they are their own names rather than `flag` twice.
  "flag-end": "flag-end",
  "flag-start": "flag-start",
  gate: "gate",
  helicopter: "helicopter",
  hut: "hut",
  ladder: "ladder",
  "map-pin": "map-pin",
  "medical-cross": "medical-cross",
  megaphone: "megaphone",
  "parking-sign": "parking-sign",
  picnic: "picnic",
  shop: "shop",
  shower: "shower",
  signal: "signal",
  toilet: "toilet",
  train: "train",
  trash: "trash",
  trophy: "trophy",
} as const satisfies { [K in RestSchema.WaypointIcon]: K };

/**
 * WAYPOINT_GLYPHS is every icon a waypoint can state, in the wire's own spelling and in the
 * order an icon set is walked.
 *
 * Read off the keys of a record the contract's own type keys, in the order that record is
 * written in, so an icon the contract adds or drops fails to compile at the record.
 */
export const WAYPOINT_GLYPHS: readonly WaypointGlyph[] = Object.keys(
  waypointGlyphs,
) as WaypointGlyph[];

/** One of the icons a waypoint can state. */
export type WaypointGlyph = keyof typeof waypointGlyphs;

/** The pin drawn for a waypoint that states no icon, or one no installed set answers. */
export const WAYPOINT_FALLBACK_GLYPH = "map-pin" satisfies WaypointGlyph;

/**
 * EndpointGlyph is the two glyphs an itinerary's own ends are drawn with, which no user claims:
 * the backend emits them at the head and the tail of a segment chain.
 */
type EndpointGlyph = "flag-end" | "flag-start";

/**
 * userWaypointIcons is every icon a user may claim, each keyed by itself, in the order
 * {@link USER_WAYPOINT_ICONS} lists them.
 *
 * It is keyed by the generated `WaypointIcon` less the two glyphs of {@link EndpointGlyph}, so
 * it is tied to the contract as {@link waypointGlyphs} is: an icon the contract adds leaves a
 * missing key here too, and an endpoint glyph written among them is an excess property.
 */
const userWaypointIcons = {
  "apartment-building": "apartment-building",
  bed: "bed",
  bus: "bus",
  "cable-car": "cable-car",
  "camper-van": "camper-van",
  camping: "camping",
  "charging-station": "charging-station",
  "circle-check": "circle-check",
  "circle-info": "circle-info",
  "circle-warning": "circle-warning",
  climbing: "climbing",
  cutlery: "cutlery",
  droplet: "droplet",
  eye: "eye",
  flag: "flag",
  gate: "gate",
  helicopter: "helicopter",
  hut: "hut",
  ladder: "ladder",
  "map-pin": "map-pin",
  "medical-cross": "medical-cross",
  megaphone: "megaphone",
  "parking-sign": "parking-sign",
  picnic: "picnic",
  shop: "shop",
  shower: "shower",
  signal: "signal",
  toilet: "toilet",
  train: "train",
  trash: "trash",
  trophy: "trophy",
} as const satisfies { [K in Exclude<RestSchema.WaypointIcon, EndpointGlyph>]: K };

/**
 * USER_WAYPOINT_ICONS is the subset of {@link WAYPOINT_GLYPHS} a USER may claim, and the list
 * the icon picker walks.
 *
 * `flag-start` and `flag-end` are excluded because they are not a user's to choose: the backend
 * auto-emits them at the head and tail of a segment chain, so a waypoint carrying one would
 * draw as an endpoint it is not. The tool layer rejects the attempt before a write goes out and
 * the backend applies the same rule as defence in depth; this is the third statement of it, the
 * one the picker reads.
 *
 * Written out as a record of its own rather than derived with `.filter()`: a contract that
 * validates an icon reads the members where they are declared, and a filtered list declares
 * none. The relationship to {@link WAYPOINT_GLYPHS} is held by the type that keys the record,
 * in both directions: a glyph added to the wire and forgotten here fails to compile, and so
 * does an entry here that the wire dropped.
 */
export const USER_WAYPOINT_ICONS: readonly UserWaypointIcon[] = Object.keys(
  userWaypointIcons,
) as UserWaypointIcon[];

/** UserWaypointIcon is the icon vocabulary a user-supplied waypoint may carry. */
export type UserWaypointIcon = keyof typeof userWaypointIcons;

/**
 * DEFAULT_WAYPOINT_ICON is the initial pin glyph a fresh waypoint carries: the catalog's pin
 * matches the visual the tile-overlay POI markers reference, and is safe across every activity.
 */
export const DEFAULT_WAYPOINT_ICON: UserWaypointIcon = "map-pin";

/**
 * DEFAULT_WAYPOINT_COLOR is the color a waypoint is drawn in until a POI capture or a manual
 * edit overwrites it. The tile-overlay POI markers default to the same hex when the category
 * contract has no opinion.
 *
 * A raw hex literal rather than a CSS custom property, and that is a constraint rather than a
 * preference: it seeds map paint and a color picker, and MapLibre paint expressions do not
 * resolve CSS variables. Spelled in `var(--…)` it would render as nothing on the map while
 * looking correct in the swatch.
 */
export const DEFAULT_WAYPOINT_COLOR = "#3b82f6";

/**
 * WaypointIconGroupId names one section of the icon picker. The ids are the
 * question the user is answering when they scan that section: where does this
 * point sit on the itinerary, how do you reach it, where do you sleep, what does it
 * offer, what does it warn you about.
 */
export type WaypointIconGroupId = "access" | "facilities" | "markers" | "safety" | "stay";

/**
 * WAYPOINT_ICON_GROUPS partitions the user-pickable vocabulary into the sections
 * the picker renders. A flat grid fails past roughly twenty glyphs: the user has to
 * recognise a shape rather than look up a meaning, and a single unlabelled block makes
 * that a scan of the whole set every time.
 *
 * The partition is exhaustive and disjoint over USER_WAYPOINT_ICONS, pinned by a
 * test rather than by the type system (TypeScript cannot express "these arrays
 * union to exactly this set"), so a new icon that lands in no group, or in two,
 * fails the suite instead of quietly disappearing from the picker.
 */
export const WAYPOINT_ICON_GROUPS: ReadonlyArray<{
  readonly icons: readonly UserWaypointIcon[];
  readonly id: WaypointIconGroupId;
}> = [
  {
    icons: ["map-pin", "flag", "circle-info", "circle-check", "megaphone", "trophy", "eye"],
    id: "markers",
  },
  {
    icons: ["parking-sign", "bus", "train", "cable-car", "charging-station", "gate"],
    id: "access",
  },
  { icons: ["bed", "hut", "apartment-building", "camping", "camper-van"], id: "stay" },
  {
    icons: ["droplet", "cutlery", "shop", "toilet", "shower", "picnic", "trash"],
    id: "facilities",
  },
  {
    icons: ["circle-warning", "medical-cross", "helicopter", "signal", "climbing", "ladder"],
    id: "safety",
  },
];
