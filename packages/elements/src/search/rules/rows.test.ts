import { expect, test } from "vite-plus/test";

import { DataSelection } from "@mountaya/client";

import { defaultUnits } from "../../profile/rules/units.js";
import { collectionRow, itineraryRow, placeRow, poiRow, wayRow, zoneRow } from "./rows.js";
import type {
  CollectionRow,
  ItineraryRow,
  PlaceRow,
  PoiRow,
  SearchWording,
  WayRow,
  ZoneRow,
} from "./types.js";

const osm = { id: "42", key: "place", type: "NODE" as const, value: "city" };

test("placeRow builds a stable id from the osm reference and carries the centroid", () => {
  const place: PlaceRow = {
    category: "POPULATED_PLACE",
    label: "",
    layer: "CITY",
    name: "Annecy",
    osm: { ...osm, id: "7", type: "WAY" },
    point: [6.13, 45.9],
  };
  const row = placeRow(place, "ann");

  expect(row?.id).toBe("place:WAY:7");
  expect(row?.title).toBe("Annecy");
  expect(row?.payload).toEqual({ bounds: undefined, kind: "place", point: [6.13, 45.9] });
  // "ann" matches the head of "Annecy", so a highlight range surfaces.
  expect(row?.matched).toEqual([[0, 3]]);
});

test("placeRow drops a result whose centroid is malformed", () => {
  // A row with no centroid does nothing when clicked, which reads as a broken list rather
  // than as bad upstream data.
  const place: PlaceRow = {
    category: "POPULATED_PLACE",
    label: "",
    layer: "CITY",
    name: "Broken",
    osm,
    point: [6.13],
  };

  expect(placeRow(place, "")).toBeNull();
});

test("a point that states an altitude still names a place, so it is a row", () => {
  // Only a point that names no position is no row. The altitude is no part of the place, so the
  // payload moves the camera to the longitude and the latitude it names.
  const place: PlaceRow = {
    category: "POPULATED_PLACE",
    label: "",
    layer: "CITY",
    name: "Annecy",
    osm,
    point: [6.13, 45.9, 448],
  };
  const poi: PoiRow = { category: "HUT", name: "Refuge", osm, point: [6.5, 45.8, 3835], tags: [] };
  const way: WayRow = {
    activityCompatible: [],
    highway: "path",
    name: "GR 5",
    osm,
    point: [6.5, 45.5, 1200],
  };

  expect(placeRow(place, "")?.payload).toEqual({
    bounds: undefined,
    kind: "place",
    point: [6.13, 45.9],
  });
  expect(poiRow(poi, "")?.payload).toEqual({ category: "HUT", kind: "poi", point: [6.5, 45.8] });
  expect(wayRow(way, "")?.payload).toMatchObject({ anchor: [6.5, 45.5], kind: "way" });
});

test("placeRow omits the matched ranges when the query does not hit the title", () => {
  const place: PlaceRow = {
    category: "POPULATED_PLACE",
    label: "",
    layer: "CITY",
    name: "Annecy",
    osm,
    point: [6.13, 45.9],
  };

  expect(placeRow(place, "zurich")?.matched).toBeUndefined();
});

test("poiRow keys on the osm reference and threads the category into the payload", () => {
  const poi: PoiRow = {
    category: "HUT",
    name: "Refuge",
    osm: { ...osm, id: "9" },
    point: [6.5, 45.8],
    tags: [],
  };
  const row = poiRow(poi, "");

  expect(row?.id).toBe("poi:NODE:9");
  expect(row?.payload).toEqual({ category: "HUT", kind: "poi", point: [6.5, 45.8] });
});

test("poiRow drops a POI with no usable centroid", () => {
  const poi: PoiRow = { category: "CAFE", name: "X", osm, point: [], tags: [] };

  expect(poiRow(poi, "")).toBeNull();
});

test("wayRow carries the activity-compatible slugs and traces the polyline", () => {
  const way: WayRow = {
    activityCompatible: ["HIKING_AND_TRAIL", "RUNNING"],
    bounds: [6, 45, 7, 46],
    coordinates: [
      [6, 45],
      [7, 46],
    ],
    highway: "path",
    name: "GR 5",
    osm: { ...osm, id: "3", type: "WAY" },
    point: [6.5, 45.5],
  };
  const row = wayRow(way, "");

  expect(row?.id).toBe("way:WAY:3");
  expect(row?.activities).toEqual(["HIKING_AND_TRAIL", "RUNNING"]);
  expect(row?.payload).toEqual({
    anchor: [6.5, 45.5],
    bounds: [6, 45, 7, 46],
    coordinates: [
      [6, 45],
      [7, 46],
    ],
    kind: "way",
  });
});

test("wayRow omits the activities when no activity is compatible", () => {
  const way: WayRow = {
    activityCompatible: [],
    highway: "track",
    name: "Forest road",
    osm,
    point: [6.5, 45.5],
  };

  expect(wayRow(way, "")?.activities).toBeUndefined();
});

test("itineraryRow keys on the itinerary id, carries its metric, and lists the activity", () => {
  const itinerary: ItineraryRow = {
    activitySlug: "SKI_TOURING",
    ascent: 1450,
    bounds: [6, 45, 7, 46],
    distance: 24_500,
    id: "it-1",
    isPrivate: false,
    matchedField: "NAME",
    name: "Haute Itinerary",
    organizationId: "org-1",
    score: 1,
    start: [6.1, 45.1],
  };
  const row = itineraryRow(itinerary, "haute");

  expect(row?.id).toBe("itinerary:it-1");
  expect(row?.activities).toEqual(["SKI_TOURING"]);
  expect(row?.secondary).toEqual({ ascent: 1450, distance: 24_500, kind: "metric" });
  expect(row?.payload).toEqual({
    bounds: [6, 45, 7, 46],
    itineraryId: "it-1",
    kind: "itinerary",
    start: [6.1, 45.1],
  });
  expect(row?.matched).toEqual([[0, 5]]);
});

test("an itinerary's start and a zone's anchor that state an altitude are kept as the place", () => {
  const itinerary: ItineraryRow = {
    id: "it-3",
    isPrivate: false,
    matchedField: "NAME",
    name: "Haute Itinerary",
    organizationId: null,
    score: 1,
    start: [6.1, 45.1, 1035],
  };
  const zone: ZoneRow = {
    id: "zone-1",
    isPrivate: true,
    level: "WARNING",
    matchedField: "NAME",
    mode: "POLYGON",
    name: "Couloir closure",
    organizationId: "org-1",
    point: [6.5, 45.5, 2400],
    score: 1,
  };

  expect(itineraryRow(itinerary, "")?.payload).toMatchObject({ start: [6.1, 45.1] });
  expect(zoneRow(zone, "")?.payload).toMatchObject({ point: [6.5, 45.5] });
});

test("itineraryRow defaults an absent distance and ascent to null rather than dropping them", () => {
  // The metric variant is the row's shape whatever it holds, so a renderer lays out one row
  // height rather than reflowing when a figure is missing.
  const itinerary: ItineraryRow = {
    id: "it-2",
    isPrivate: false,
    matchedField: "NAME",
    name: "Evening Stroll",
    organizationId: null,
    score: 1,
  };
  const row = itineraryRow(itinerary, "");

  expect(row?.activities).toBeUndefined();
  expect(row?.secondary).toEqual({ ascent: null, distance: null, kind: "metric" });
});

test("collectionRow keys on the collection id, counts itineraries, and seeds the edit payload", () => {
  const collection: CollectionRow = {
    bounds: [6, 45, 7, 46],
    count: { itineraries: 7, zones: 2 },
    description: "Alpine itineraries",
    id: "col-1",
    isPrivate: true,
    matchedField: "DESCRIPTION",
    name: "Alpine Classics",
    organizationId: "org-1",
    score: 1,
  };
  const row = collectionRow(collection, "");

  expect(row?.id).toBe("collection:col-1");
  expect(row?.secondary).toEqual({ itineraries: 7, kind: "count" });
  expect(row?.payload).toEqual({
    collectionId: "col-1",
    description: "Alpine itineraries",
    isPrivate: true,
    kind: "collection",
    name: "Alpine Classics",
  });
});

test("collectionRow carries a collection with no description as null", () => {
  // The API sends null for a collection with no description, and a GraphQL client may omit
  // the field entirely. Both reach the payload as null, the one spelling an editor opened from
  // the row reads as "none", rather than as undefined beside a null.
  const collection: CollectionRow = {
    count: { itineraries: 0, zones: 0 },
    description: null,
    id: "col-2",
    isPrivate: false,
    matchedField: "NAME",
    name: "Empty set",
    organizationId: null,
    score: 1,
  };
  const row = collectionRow(collection, "");

  expect(row?.secondary).toEqual({ itineraries: 0, kind: "count" });
  expect(row?.payload).toMatchObject({ description: null, isPrivate: false, name: "Empty set" });

  const omitted = collectionRow({ ...collection, description: undefined }, "");

  expect(omitted?.payload).toMatchObject({ description: null });
});

test("zoneRow titles a zone with its name and emphasizes the part the query hit", () => {
  const zone: ZoneRow = {
    bounds: [6, 45, 7, 46],
    description: "Wind slab above the couloir",
    id: "zone-1",
    isPrivate: true,
    level: "WARNING",
    matchedField: "NAME",
    mode: "POLYGON",
    name: "Couloir Nord",
    organizationId: "org-1",
    point: [6.5, 45.5],
    score: 1,
  };
  const row = zoneRow(zone, "nord");

  expect(row?.id).toBe("zone:zone-1");
  expect(row?.title).toBe("Couloir Nord");
  // The title is the zone's name, the text the search ran against, so the hit is emphasized
  // as on an itinerary or a collection.
  expect(row?.matched).toEqual([[8, 12]]);
  expect(row?.secondary).toEqual({ kind: "text", text: "Wind slab above the couloir" });
  expect(row?.payload).toEqual({
    bounds: [6, 45, 7, 46],
    kind: "zone",
    point: [6.5, 45.5],
    zoneId: "zone-1",
  });
});

test("zoneRow reads title-only without a description and keeps a row without an anchor", () => {
  // A zone with no description has no second line, and a missing anchor costs the camera
  // framing and nothing else: the row still opens the zone by id. The severity is not a title
  // fallback: every zone has a name.
  const zone: ZoneRow = {
    description: null,
    id: "zone-2",
    isPrivate: true,
    level: "DANGER",
    matchedField: "DESCRIPTION",
    mode: "CIRCLE",
    name: "Serac band",
    organizationId: null,
    score: 1,
  };
  const row = zoneRow(zone, "avalanche");

  expect(row?.title).toBe("Serac band");
  expect(row?.matched).toBeUndefined();
  expect(row?.secondary).toBeUndefined();
  expect(row?.payload).toEqual({
    bounds: undefined,
    kind: "zone",
    point: undefined,
    zoneId: "zone-2",
  });
});

/**
 * The rows are built from what the client's default search document brings back, and nothing
 * else ties the two together.
 *
 * The row types are the schema's full result types, so a field the document does not select
 * still type-checks and simply arrives undefined, and a fixture spelling the field out passes
 * as well. A zone row titled `undefined` is what that looks like on screen. So each named row's
 * reads are held against the tree the default document is printed from.
 */
test("the default search document selects every field the named rows read", () => {
  const { collections, itineraries, zones } = DataSelection.searchFields;

  expect(zones.zones).toMatchObject({
    bounds: true,
    description: true,
    id: true,
    name: true,
    point: true,
  });
  expect(itineraries.itineraries).toMatchObject({
    activitySlug: true,
    ascent: true,
    bounds: true,
    distance: true,
    id: true,
    name: true,
    start: true,
  });
  expect(collections.collections).toMatchObject({
    count: { itineraries: true },
    description: true,
    id: true,
    isPrivate: true,
    name: true,
  });
});

test("a row words its title and its second line through one wording", () => {
  // One set of options for both lines, so an unnamed result's title and the description that
  // must not repeat it are worded by the same resolver, and a distance reads in the same units.
  const words: Readonly<Record<string, string | undefined>> = {
    "highway.path": "Sentier",
    "placeCategory.POPULATED_PLACE": "Localité",
    "poiCategory.HUT": "Refuge",
  };
  const wording: SearchWording = {
    resolveLabel: ({ kind, value }) => words[`${kind}.${value}`],
    units: { ...defaultUnits, length: "imperial" },
  };
  const poi: PoiRow = {
    category: "HUT",
    distanceMeters: 4200,
    name: "",
    osm,
    point: [6.5, 45.8],
    tags: [],
  };
  const way: WayRow = {
    activityCompatible: [],
    highway: "path",
    name: "",
    osm,
    point: [6.5, 45.8],
  };
  const place: PlaceRow = {
    category: "POPULATED_PLACE",
    country: "FR",
    countryName: "France",
    label: "",
    layer: "CITY",
    name: "",
    osm,
    point: [6.13, 45.9],
  };

  expect(poiRow(poi, "", wording)).toMatchObject({
    secondary: { kind: "text", text: "2.6 mi" },
    title: "Refuge",
  });
  expect(wayRow(way, "", wording)?.title).toBe("Sentier");
  expect(placeRow(place, "", wording)).toMatchObject({
    secondary: { kind: "text", text: "France 🇫🇷" },
    title: "Localité",
  });
});

test("a result that states no identity is no row, whatever else it holds", () => {
  // Typed as always stated, and still whatever the wire held: a row is keyed by its identity, so
  // one written null would key every such row alike.
  const noOsm = null as unknown as PlaceRow["osm"];
  const noId = null as unknown as string;
  const place: PlaceRow = {
    category: "POPULATED_PLACE",
    label: "",
    layer: "CITY",
    name: "Annecy",
    osm: noOsm,
    point: [6.13, 45.9],
  };

  expect(placeRow(place, "")).toBeNull();
  expect(
    poiRow({ category: "HUT", name: "Refuge", osm: noOsm, point: [6.5, 45.8], tags: [] }, ""),
  ).toBeNull();
  expect(
    wayRow(
      { activityCompatible: [], highway: "path", name: "Chemin", osm: noOsm, point: [6.5, 45.8] },
      "",
    ),
  ).toBeNull();
  expect(
    itineraryRow(
      {
        id: noId,
        isPrivate: false,
        matchedField: "NAME",
        name: "Evening Stroll",
        organizationId: null,
        score: 1,
      },
      "",
    ),
  ).toBeNull();
  expect(
    collectionRow(
      {
        count: { itineraries: 0, zones: 0 },
        id: noId,
        isPrivate: false,
        matchedField: "NAME",
        name: "Alpine Classics",
        organizationId: "org-1",
        score: 1,
      },
      "",
    ),
  ).toBeNull();
  expect(
    zoneRow(
      {
        id: noId,
        isPrivate: false,
        level: "WARNING",
        matchedField: "NAME",
        mode: "POLYGON",
        name: "Couloir Nord",
        organizationId: "org-1",
        score: 1,
      },
      "",
    ),
  ).toBeNull();
});
