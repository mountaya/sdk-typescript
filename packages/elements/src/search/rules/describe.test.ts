import { expect, test } from "vite-plus/test";

import { defaultUnits } from "../../profile/rules/units.js";
import {
  describePlace,
  describePoi,
  describeWay,
  describeZone,
  placeTitle,
  poiTitle,
  wayTitle,
} from "./describe.js";
import type {
  PlaceRow,
  PoiRow,
  SearchLabel,
  SearchLabelResolver,
  SearchWording,
  WayRow,
  ZoneRow,
} from "./types.js";

/**
 * osm is a minimal OpenStreetMap reference: the one structural field these fixtures need
 * and none of the describers read.
 */
const osm = { id: "1", key: "place", type: "NODE" as const, value: "city" };

/** place builds a Place fixture, defaulting the structural fields the describers ignore. */
const place = (overrides: Partial<PlaceRow>): PlaceRow => ({
  category: "POPULATED_PLACE",
  label: "",
  layer: "CITY",
  name: "Annecy",
  osm,
  point: [6.13, 45.9],
  ...overrides,
});

/** poi builds a Poi fixture from a partial. */
const poi = (overrides: Partial<PoiRow>): PoiRow => ({
  category: "RESTAURANT",
  name: "Le Sommet",
  osm,
  point: [6.13, 45.9],
  tags: [],
  ...overrides,
});

/** way builds a Way fixture from a partial. */
const way = (overrides: Partial<WayRow>): WayRow => ({
  activityCompatible: [],
  highway: "path",
  name: "GR 5",
  osm,
  point: [6.13, 45.9],
  ...overrides,
});

/** zone builds a Zone fixture from a partial, defaulting the fields the describer ignores. */
const zone = (overrides: Partial<ZoneRow>): ZoneRow => ({
  id: "zone-1",
  isPrivate: true,
  level: "WARNING",
  matchedField: "NAME",
  mode: "POLYGON",
  name: "Couloir Nord",
  organizationId: "org-1",
  score: 1,
  ...overrides,
});

test("describePlace leads with the category and layers a region and a flagged country", () => {
  const subtitle = describePlace(
    place({ country: "FR", countryName: "France", region: "Haute-Savoie" }),
  );

  expect(subtitle).toBe("Populated place · Haute-Savoie · France 🇫🇷");
});

test("describePlace title-cases an unknown enum value by splitting on underscores", () => {
  const subtitle = describePlace(
    place({ category: "NATURAL_FEATURE", country: undefined, region: undefined }),
  );

  expect(subtitle).toBe("Natural feature");
});

test("describePlace collapses a COUNTRY result to just its category", () => {
  // There is nothing to place a country inside, so the admin tokens have nothing to say.
  expect(describePlace(place({ category: "COUNTRY", name: "France" }))).toBe("Country");
});

test("describePlace prefers the geocoder label for an ADDRESS", () => {
  const subtitle = describePlace(
    place({
      category: "ADDRESS",
      country: "FR",
      countryName: "France",
      label: "12 Rue du Lac, Annecy",
      name: "12 Rue du Lac",
    }),
  );

  expect(subtitle).toBe("12 Rue du Lac, Annecy · France 🇫🇷");
});

test("describePlace suppresses a region token that duplicates the place name", () => {
  // A region equal to the name, ignoring case, is dropped so the row does not read
  // "Annecy · Annecy".
  const subtitle = describePlace(
    place({ country: undefined, countryName: undefined, name: "Annecy", region: "annecy" }),
  );

  expect(subtitle).toBe("Populated place");
});

test("a malformed ISO code drops the flag but keeps the localized country name", () => {
  const subtitle = describePlace(
    place({ country: "FRA", countryName: "France", region: "Haute-Savoie" }),
  );

  expect(subtitle).toBe("Populated place · Haute-Savoie · France");
});

test("a country with no localized name still renders its flag", () => {
  // The flag alone is enough to tell cross-border namesakes apart, which is the whole job
  // of the trailing slot.
  const subtitle = describePlace(
    place({ country: "CH", countryName: undefined, region: "Valais" }),
  );

  expect(subtitle).toBe("Populated place · Valais · 🇨🇭");
});

test("describePoi leads with the category and adds a meaningful elevation", () => {
  const subtitle = describePoi(poi({ category: "HUT", elevation: 2483, name: "Refuge du Goûter" }));

  expect(subtitle).toBe("Hut · 2483 m");
});

test("describePoi suppresses a near-zero elevation and falls back to distance", () => {
  // Below the floor the reading is an untagged 0 as often as it is a real sea-level POI,
  // and distinguishes nothing either way.
  const subtitle = describePoi(
    poi({ category: "CAFE", distanceMeters: 350, elevation: 12, name: "Café de la Gare" }),
  );

  expect(subtitle).toBe("Cafe · 350 m");
});

test("describePoi renders kilometer distances with one decimal", () => {
  expect(describePoi(poi({ category: "PARKING", distanceMeters: 4200, name: "P1" }))).toBe(
    "Parking · 4.2 km",
  );
});

test("describePoi states a distance of a kilometer or more in kilometers", () => {
  // A kilometer exactly is the first distance that reads in kilometers.
  expect(describePoi(poi({ category: "PARKING", distanceMeters: 1000, name: "P1" }))).toBe(
    "Parking · 1.0 km",
  );
  expect(describePoi(poi({ category: "PARKING", distanceMeters: 12_430, name: "P1" }))).toBe(
    "Parking · 12.4 km",
  );
});

test("describePoi rounds sub-kilometer distances to the nearest 10 m", () => {
  expect(describePoi(poi({ category: "PARKING", distanceMeters: 137, name: "P1" }))).toBe(
    "Parking · 140 m",
  );
});

test("describePoi suppresses a category token that duplicates the name", () => {
  // A POI literally named "Restaurant" must not read "Restaurant · Restaurant".
  expect(describePoi(poi({ category: "RESTAURANT", name: "Restaurant" }))).toBe("");
});

test("describePoi suppresses the category when an unnamed POI uses it as the title", () => {
  // The title falls back to "Restaurant", so the description leads with the distance.
  expect(describePoi(poi({ category: "RESTAURANT", distanceMeters: 200, name: "" }))).toBe("200 m");
});

test("describeWay leads with the highway tag and uses the SAC grade as its secondary", () => {
  const subtitle = describeWay(
    way({ highway: "path", name: "Sentier", sacScale: "alpine_hiking" }),
  );

  expect(subtitle).toBe("Path · Alpine hiking");
});

test("describeWay drops the default hiking grade and falls back to the surface tag", () => {
  // A token every third path carries distinguishes none of them.
  const subtitle = describeWay(way({ highway: "track", sacScale: "hiking", surface: "gravel" }));

  expect(subtitle).toBe("Track · gravel surface");
});

test("describeWay adds an admin token and a flagged country", () => {
  const subtitle = describeWay(
    way({ city: "Chamonix", country: "FR", countryName: "France", highway: "footway", name: "X" }),
  );

  expect(subtitle).toBe("Footway · Chamonix · France 🇫🇷");
});

test("describeWay suppresses the highway type when an unnamed way uses it as the title", () => {
  const subtitle = describeWay(
    way({ city: "Chamonix", highway: "footway", name: "", surface: "gravel" }),
  );

  expect(subtitle).toBe("gravel surface · Chamonix");
});

test("describeZone surfaces the zone's own description, or nothing", () => {
  expect(describeZone(zone({ description: "Avalanche zone" }))).toBe("Avalanche zone");
  expect(describeZone(zone({ description: null }))).toBeUndefined();
});

test("describeZone never repeats the zone's name or reads out its severity", () => {
  // The name is the row's title and the severity is a taxonomy, not a sentence: the second
  // line is the author's description alone.
  const described = describeZone(zone({ description: "Wind slab", level: "DANGER" }));

  expect(described).toBe("Wind slab");
  expect(describeZone(zone({ description: undefined }))).toBeUndefined();
});

test("poiTitle keeps a name, else falls back to the title-cased category", () => {
  expect(poiTitle(poi({ name: "Le Sommet" }))).toBe("Le Sommet");
  expect(poiTitle(poi({ category: "PARKING", name: "" }))).toBe("Parking");
});

test("wayTitle keeps a name, else falls back to the title-cased highway type", () => {
  expect(wayTitle(way({ name: "GR 5" }))).toBe("GR 5");
  expect(wayTitle(way({ highway: "footway", name: "" }))).toBe("Footway");
});

test("placeTitle keeps a name, else the address label, else the title-cased category", () => {
  expect(placeTitle(place({ name: "Annecy" }))).toBe("Annecy");
  expect(placeTitle(place({ category: "ADDRESS", label: "12 Rue du Lac", name: "" }))).toBe(
    "12 Rue du Lac",
  );
  expect(placeTitle(place({ category: "POPULATED_PLACE", label: "", name: "" }))).toBe(
    "Populated place",
  );
});

test("describePlace states a country once when the place has no region", () => {
  // The trailing token already names the country beside its flag. A region slot that fell back
  // to the same name would print it twice, on the results that most often carry no region: an
  // administrative area, a natural feature.
  const subtitle = describePlace(
    place({ country: "FR", countryName: "France", name: "Lyon", region: undefined }),
  );

  expect(subtitle).toBe("Populated place · France 🇫🇷");
});

test("describePoi states no distance that rounds to zero", () => {
  // A hit the reader is standing on. "0 m" claims a measurement, and the row says more without
  // the token than with it.
  for (const distanceMeters of [0.4, 1, 4.9]) {
    expect(describePoi(poi({ category: "PARKING", distanceMeters, name: "P1" }))).toBe("Parking");
  }

  // Five meters is the first distance that rounds to a figure.
  expect(describePoi(poi({ category: "PARKING", distanceMeters: 5, name: "P1" }))).toBe(
    "Parking · 10 m",
  );
  // In feet the figure is the reader's: four meters is thirteen feet, which rounds to ten.
  const imperial = { units: { ...defaultUnits, length: "imperial" } } as const;
  const parkingAt = (distanceMeters: number): string =>
    describePoi(poi({ category: "PARKING", distanceMeters, name: "P1" }), imperial).replace(
      /\s/gu,
      " ",
    );
  expect(parkingAt(1.5)).toBe("Parking");
  expect(parkingAt(4)).toBe("Parking · 10 ft");
  // The context after it keeps its place.
  expect(
    describePoi(poi({ category: "PARKING", city: "Chamonix", distanceMeters: 2, name: "P1" })),
  ).toBe("Parking · Chamonix");
});

test("describePoi states a distance that rounds to a thousand meters as the kilometer it is", () => {
  // The unit switches on the figure a reader sees. Chosen on the raw distance, 995 m is under a
  // kilometer and then rounds to "1000 m".
  for (const distanceMeters of [995, 997.4, 999.9]) {
    expect(describePoi(poi({ category: "PARKING", distanceMeters, name: "P1" }))).toBe(
      "Parking · 1.0 km",
    );
  }

  expect(describePoi(poi({ category: "PARKING", distanceMeters: 994, name: "P1" }))).toBe(
    "Parking · 990 m",
  );
});

test("describePoi rounds a kilometer's tenth half away from zero on the decimal it reads as", () => {
  // 1,150 m is 1.15 km, which a double holds as 1.1499999…: rounding that binary value writes
  // "1.1 km", where the reader, the units path and every other SDK read "1.2 km".
  const parkingAt = (distanceMeters: number, wording?: SearchWording): string =>
    describePoi(poi({ category: "PARKING", distanceMeters, name: "P1" }), wording);

  expect(parkingAt(1150)).toBe("Parking · 1.2 km");
  expect(parkingAt(1450)).toBe("Parking · 1.5 km");
  expect(parkingAt(2650)).toBe("Parking · 2.7 km");
  expect(parkingAt(1149)).toBe("Parking · 1.1 km");
  expect(parkingAt(1150, { units: defaultUnits }).replace(/\s/gu, " ")).toBe("Parking · 1.2 km");
});

/** A line as a reader sees it: a locale's no-break spaces read as spaces. */
const spaced = (line: string): string => line.replace(/\s/gu, " ");

test("describePoi states a distance and an elevation in the reader's units and digits", () => {
  const parking = (distanceMeters: number): PoiRow =>
    poi({ category: "PARKING", distanceMeters, name: "P1" });
  const hut = poi({ category: "HUT", elevation: 2483, name: "Refuge du Goûter" });
  const french = { units: { ...defaultUnits, language: "fr" } } as const;
  const imperial = { units: { ...defaultUnits, length: "imperial" } } as const;

  expect(spaced(describePoi(parking(4200), french))).toBe("Parking · 4,2 km");
  expect(spaced(describePoi(parking(137), french))).toBe("Parking · 140 m");
  expect(spaced(describePoi(parking(997), french))).toBe("Parking · 1,0 km");
  expect(spaced(describePoi(hut, french))).toBe("Hut · 2 483 m");

  // One rule in both systems: the small unit to the nearest ten, and the large one from the
  // distance that rounds to a thousand of the small.
  expect(spaced(describePoi(parking(4200), imperial))).toBe("Parking · 2.6 mi");
  expect(spaced(describePoi(parking(137), imperial))).toBe("Parking · 450 ft");
  expect(spaced(describePoi(parking(300), imperial))).toBe("Parking · 980 ft");
  expect(spaced(describePoi(parking(304), imperial))).toBe("Parking · 0.2 mi");
  expect(spaced(describePoi(hut, imperial))).toBe("Hut · 8,146 ft");
});

test("describePoi writes a distance's unit from the contract's table, as every other measure", () => {
  const parking = (distanceMeters: number): PoiRow =>
    poi({ category: "PARKING", distanceMeters, name: "P1" });

  // A language outside the table sets its own number in the English pattern, where the runtime's
  // locale services write a word of their own ("1,2 mili", "330 м").
  expect(
    spaced(
      describePoi(parking(1931), {
        units: { ...defaultUnits, language: "pl", length: "imperial" },
      }),
    ),
  ).toBe("Parking · 1,2 mi");
  expect(spaced(describePoi(parking(330), { units: { ...defaultUnits, language: "ru" } }))).toBe(
    "Parking · 330 m",
  );
});

/** The words a French reader is given, for the values these tests name. */
const frenchWords: Readonly<Record<SearchLabel["kind"], Readonly<Record<string, string>>>> = {
  highway: { path: "Sentier" },
  placeCategory: { POPULATED_PLACE: "Localité" },
  poiCategory: { HUT: "Refuge", RESTAURANT: "Restaurant" },
  sacScale: { alpine_hiking: "Randonnée alpine" },
  surface: { gravel: "Revêtement en gravier" },
};

const resolveLabel: SearchLabelResolver = ({ kind, value }) =>
  Object.hasOwn(frenchWords[kind], value) ? (frenchWords[kind][value] ?? null) : null;

test("a describer words each wire value through the reader's resolver", () => {
  // The country name arrives in the language the round asked for. Beside it, a category
  // title-cased from the wire enum reads as English in every other language.
  expect(
    describePlace(place({ country: "FR", countryName: "France", region: "Haute-Savoie" }), {
      resolveLabel,
    }),
  ).toBe("Localité · Haute-Savoie · France 🇫🇷");
  expect(
    describePoi(poi({ category: "HUT", elevation: 2483, name: "Refuge du Goûter" }), {
      resolveLabel,
    }),
  ).toBe("Refuge · 2483 m");
  expect(
    describeWay(way({ highway: "path", name: "GR 5", sacScale: "alpine_hiking" }), {
      resolveLabel,
    }),
  ).toBe("Sentier · Randonnée alpine");
  // A surface is worded as the whole token: where the word for "surface" goes is the language's.
  expect(
    describeWay(way({ highway: "path", name: "GR 5", surface: "gravel" }), { resolveLabel }),
  ).toBe("Sentier · Revêtement en gravier");
});

test("a value the resolver has no word for reads as its English title", () => {
  expect(describePoi(poi({ category: "CAFE", name: "Café de la Gare" }), { resolveLabel })).toBe(
    "Cafe",
  );
  expect(
    describeWay(way({ highway: "track", name: "X", surface: "asphalt" }), { resolveLabel }),
  ).toBe("Track · asphalt surface");
  // A name every object inherits is a value like any other.
  expect(describeWay(way({ highway: "constructor", name: "X" }), { resolveLabel })).toBe(
    "Constructor",
  );
});

test("the resolver is asked for each word by its kind and its wire value", () => {
  const asked: SearchLabel[] = [];
  const recording: SearchLabelResolver = (label) => {
    asked.push(label);

    return null;
  };

  describePlace(place({ category: "NATURAL_FEATURE" }), { resolveLabel: recording });
  describePoi(poi({ category: "HUT" }), { resolveLabel: recording });
  describeWay(way({ highway: "path", sacScale: "alpine_hiking" }), { resolveLabel: recording });
  describeWay(way({ highway: "track", surface: "gravel" }), { resolveLabel: recording });

  expect(asked).toEqual([
    { kind: "placeCategory", value: "NATURAL_FEATURE" },
    { kind: "poiCategory", value: "HUT" },
    { kind: "highway", value: "path" },
    { kind: "sacScale", value: "alpine_hiking" },
    { kind: "highway", value: "track" },
    { kind: "surface", value: "gravel" },
  ]);
});

test("an unnamed result is titled by the reader's word, which its second line does not repeat", () => {
  // The title falls back to the category, so the description must not lead with it again, in
  // whichever language the fallback was worded.
  const unnamed = poi({ category: "HUT", distanceMeters: 200, name: "" });

  expect(poiTitle(unnamed, { resolveLabel })).toBe("Refuge");
  expect(describePoi(unnamed, { resolveLabel })).toBe("200 m");
  expect(placeTitle(place({ label: "", name: "" }), { resolveLabel })).toBe("Localité");
  expect(describePlace(place({ label: "", name: "" }), { resolveLabel })).toBe("");
  expect(wayTitle(way({ highway: "path", name: "" }), { resolveLabel })).toBe("Sentier");
  expect(describeWay(way({ highway: "path", name: "", surface: "gravel" }), { resolveLabel })).toBe(
    "Revêtement en gravier",
  );
});
