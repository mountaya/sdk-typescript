import { describe, expect, it } from "vite-plus/test";

import { buildElevationSeries } from "../../profile/rules/elevation.js";
import { profileCharacteristics } from "../../profile/rules/routeProfile.js";
import { dividesRoute } from "../../profile/rules/sections.js";
import {
  itineraryCharacteristics,
  itineraryGeometry,
  itinerarySegments,
  itineraryWaypoints,
} from "./adapt.js";
import type { ItinerarySegment, ItineraryWaypoint, ItineraryWithDetails } from "./itinerary.js";

const segment = (over: Partial<ItinerarySegment>): ItinerarySegment =>
  ({
    altitude_max: null,
    altitude_min: null,
    ascent: null,
    descent: null,
    distance: null,
    duration: null,
    geojson: null,
    gradient_max: null,
    gradient_min: null,
    position: 0,
    ...over,
  }) as unknown as ItinerarySegment;

const waypoint = (over: Partial<ItineraryWaypoint>): ItineraryWaypoint =>
  ({
    color: null,
    geojson: null,
    id: "w",
    name: null,
    position: 0,
    ...over,
  }) as unknown as ItineraryWaypoint;

const itinerary = (
  segments: ItinerarySegment[],
  waypoints: ItineraryWaypoint[] = [],
  groups: unknown[] = [],
): ItineraryWithDetails => ({ groups, segments, waypoints }) as unknown as ItineraryWithDetails;

/** A group as the wire carries it: flat, with each member pointing back through `group_id`. */
const group = (over: Record<string, unknown>): never =>
  ({
    color: null,
    created_at: null,
    created_by: null,
    itinerary_id: "itin",
    name: null,
    revision: 1,
    speed: null,
    ...over,
  }) as never;

const lineOf = (coordinates: number[][]): ItinerarySegment["geojson"] =>
  ({ coordinates, type: "LineString" }) as unknown as ItinerarySegment["geojson"];

describe("itineraryGeometry", () => {
  it("collects the chain in position order, whatever order it arrived in", () => {
    // A chain read out of order profiles as a different itinerary with the same length, which is
    // the kind of wrong that renders cleanly.
    const collection = itineraryGeometry(
      itinerary([
        segment({ geojson: lineOf([[6, 45.002, 1200]]), position: 1 }),
        segment({ geojson: lineOf([[6, 45.0, 1000]]), position: 0 }),
      ]),
    );

    expect(collection?.type).toBe("GeometryCollection");
    expect(collection?.geometries).toHaveLength(2);

    const first = collection?.geometries[0] as { coordinates: number[][] } | undefined;
    expect(first?.coordinates[0]?.[1]).toBe(45);
  });

  it("profiles as one curve, because that is what the profile already does with a collection", () => {
    const collection = itineraryGeometry(
      itinerary([
        segment({
          geojson: lineOf([
            [6, 45.0, 1000],
            [6, 45.001, 1100],
          ]),
          position: 0,
        }),
        segment({
          geojson: lineOf([
            [6, 45.001, 1100],
            [6, 45.002, 1200],
          ]),
          position: 1,
        }),
      ]),
    );

    expect(buildElevationSeries(collection).points.length).toBeGreaterThan(2);
  });

  it("skips a segment with no geometry yet", () => {
    const collection = itineraryGeometry(
      itinerary([
        segment({ geojson: null, position: 0 }),
        segment({ geojson: lineOf([[6, 45, 1000]]), position: 1 }),
      ]),
    );

    expect(collection?.geometries).toHaveLength(1);
  });

  it("answers null when the whole chain is empty, not an empty collection", () => {
    // An empty collection reads as a zero-length itinerary; null renders the same empty state a
    // missing itinerary gets.
    expect(itineraryGeometry(itinerary([segment({ geojson: null })]))).toBeNull();
    expect(itineraryGeometry(itinerary([]))).toBeNull();
  });
});

describe("itineraryCharacteristics", () => {
  it("sums the chain's stored metrics and maps the two renamed fields", () => {
    const folded = itineraryCharacteristics(
      itinerary([
        segment({
          altitude_max: 2400,
          altitude_min: 1000,
          ascent: 600,
          descent: 200,
          distance: 12_000,
          duration: 7200,
          gradient_max: 18,
          gradient_min: -12,
        }),
        segment({
          altitude_max: 2600,
          altitude_min: 1400,
          ascent: 400,
          descent: 900,
          distance: 8_000,
          duration: 5400,
          gradient_max: 21,
          gradient_min: -19,
        }),
      ]),
    );

    expect(folded.distance).toBe(20_000);
    expect(folded.duration).toBe(12_600);
    expect(folded.ascent).toBe(1000);
    expect(folded.descent).toBe(1100);
    // `altitude_min` on the wire, `altitudeMin` here; `gradient_max`, `slopeMax`.
    expect(folded.altitudeMin).toBe(1000);
    expect(folded.altitudeMax).toBe(2600);
    expect(folded.slopeMin).toBe(-19);
    expect(folded.slopeMax).toBe(21);
  });

  it("keeps an absent metric absent rather than folding it as zero", () => {
    // `null` coerces to 0 under `+`, so a chain carrying no ascent would report 0 m: a
    // number a reader will believe.
    const folded = itineraryCharacteristics(
      itinerary([segment({ ascent: null, distance: 100 }), segment({ ascent: null })]),
    );

    expect(folded.ascent).toBeNull();
    expect(folded.distance).toBe(100);
  });

  it("yields one present value when only one segment carries the metric", () => {
    const folded = itineraryCharacteristics(
      itinerary([segment({ ascent: null }), segment({ ascent: 400 })]),
    );

    expect(folded.ascent).toBe(400);
  });

  it("states no difficulty range for a chain no stretch of which is graded", () => {
    const folded = itineraryCharacteristics(itinerary([segment({ distance: 10 })]));

    expect(folded.trailDifficultyMin).toBeNull();
    expect(folded.trailDifficultyMax).toBeNull();
  });

  it("answers the summary profileCharacteristics folds from the chain and the waypoints", () => {
    const chain = itinerary(
      [
        segment({ altitude_max: null, ascent: 300, duration: null, gradient_min: -4 }),
        segment({ altitude_max: 2100, ascent: null, distance: 900, gradient_max: null }),
        segment({ altitude_min: 800, descent: 120, duration: 600 }),
      ],
      [waypoint({ timing: { stop_duration: 600 } } as Partial<ItineraryWaypoint>)],
    );

    expect(itineraryCharacteristics(chain)).toStrictEqual(
      profileCharacteristics(chain.segments, chain.waypoints),
    );
  });
});

describe("itineraryWaypoints", () => {
  /**
   * A waypoint's geometry, in THE SHAPE THE WIRE ACTUALLY SENDS.
   *
   * A one-level `GeometryCollection` holding one `Point`: the same wrapper an itinerary's own
   * geometry uses. No API response contains a bare `Point`, and a suite that built one would pass
   * every assertion below against a shape that does not exist while the real one dropped every
   * waypoint on the floor.
   */
  const point = (lng: number, lat: number): ItineraryWaypoint["geojson"] =>
    ({
      geometries: [{ coordinates: [lng, lat], type: "Point" }],
      type: "GeometryCollection",
    }) as unknown as ItineraryWaypoint["geojson"];

  /** The same place, unwrapped. Tolerated, and not what the API sends. */
  const barePoint = (lng: number, lat: number): ItineraryWaypoint["geojson"] =>
    ({ coordinates: [lng, lat], type: "Point" }) as unknown as ItineraryWaypoint["geojson"];

  it("passes over a point that names no place, at any depth, for the first one that does", () => {
    // A point short of a latitude, and one at no finite number, are no place to pin: the
    // waypoint stands at the first point after them that is one.
    const nested = {
      geometries: [
        { coordinates: [6.5], type: "Point" },
        { coordinates: [Number.NaN, 45.5], type: "Point" },
        {
          geometries: [
            {
              geometries: [{ coordinates: [7, 46, 1200], type: "Point" }],
              type: "GeometryCollection",
            },
          ],
          type: "GeometryCollection",
        },
      ],
      type: "GeometryCollection",
    } as unknown as ItineraryWaypoint["geojson"];

    const mapped = itineraryWaypoints(
      itinerary([segment({ geojson: null })], [waypoint({ geojson: nested, name: "Refuge" })]),
    );

    expect(mapped[0]).toMatchObject({ lngLat: [7, 46] });
  });

  it("maps a named place onto one that divides, and an unnamed one onto one that pins", () => {
    // No configuration anywhere: it is what the two waypoint modes already mean.
    const mapped = itineraryWaypoints(
      itinerary(
        [],
        [
          waypoint({ geojson: point(6, 45), id: "cha", name: "Chamonix", position: 0 }),
          waypoint({ geojson: point(6, 45.01), id: "pin", name: null, position: 1 }),
        ],
      ),
    );

    expect(mapped.map((entry) => entry.id)).toEqual(["cha", "pin"]);
    expect(mapped.map(dividesRoute)).toEqual([true, false]);
  });

  it("places by coordinate, because position is an ordinal and nothing carries a distance", () => {
    const mapped = itineraryWaypoints(
      itinerary([], [waypoint({ geojson: point(6.87, 45.92), id: "a", name: "A", position: 7 })]),
    );

    expect(mapped[0]).toMatchObject({ lngLat: [6.87, 45.92] });
    expect(mapped[0]).not.toHaveProperty("distance");
  });

  it("carries a colour through and omits the key entirely when there is none", () => {
    const [colored, bare] = itineraryWaypoints(
      itinerary(
        [],
        [
          waypoint({ color: "#c92a2a", geojson: point(6, 45), id: "a", name: "A", position: 0 }),
          waypoint({ color: null, geojson: point(6, 45.01), id: "b", name: "B", position: 1 }),
        ],
      ),
    );

    expect(colored?.color).toBe("#c92a2a");
    expect(bare).not.toHaveProperty("color");
  });

  it("carries the icon through as the glyph and omits the key entirely when there is none", () => {
    // The icon, named. Dropped here, it would leave every pin resolving the fallback, so a
    // seventeen-waypoint itinerary would draw seventeen identical pins that differ only in
    // colour, and nothing would report it, because a fallback IS the documented answer for an
    // absent name.
    const [summit, bare] = itineraryWaypoints(
      itinerary(
        [],
        [
          waypoint({ geojson: point(6, 45), icon: "hut", id: "a", name: "A", position: 0 }),
          waypoint({ geojson: point(6, 45.01), icon: null, id: "b", name: "B", position: 1 }),
        ],
      ),
    );

    expect(summit?.glyph).toBe("hut");
    expect(bare).not.toHaveProperty("glyph");
  });

  it("skips a waypoint with no geometry, and one whose geometry is not a point", () => {
    // There is no place to put it, and a row that named one would be a row about nowhere.
    const mapped = itineraryWaypoints(
      itinerary(
        [],
        [
          waypoint({ geojson: null, id: "nowhere", name: "Nowhere", position: 0 }),
          waypoint({ geojson: lineOf([[6, 45]]), id: "line", name: "Line", position: 1 }),
          waypoint({ geojson: point(6, 45), id: "real", name: "Real", position: 2 }),
        ],
      ),
    );

    expect(mapped.map((entry) => entry.id)).toEqual(["real"]);
  });

  it("reads the collection the wire wraps a waypoint's point in", () => {
    // The wrapper, named. The API stores every waypoint as a GeometryCollection of one Point,
    // and a reader that matched `type === "Point"` directly would find nothing on any real
    // itinerary, dropping all of them: the table would render its empty state and the profile
    // would draw no pins, no axis labels and no chips, with nothing anywhere reporting an error.
    const mapped = itineraryWaypoints(
      itinerary(
        [],
        [waypoint({ geojson: point(6.87, 45.92), id: "col", name: "Col", position: 0 })],
      ),
    );

    expect(mapped).toHaveLength(1);
    expect(mapped[0]).toMatchObject({ id: "col", lngLat: [6.87, 45.92], name: "Col" });
  });

  it("reads a bare point too, so a caller hand-building one is not turned away", () => {
    const mapped = itineraryWaypoints(
      itinerary(
        [],
        [waypoint({ geojson: barePoint(6, 45), id: "bare", name: "Bare", position: 0 })],
      ),
    );

    expect(mapped[0]).toMatchObject({ lngLat: [6, 45] });
  });

  it("reads them in the order the itinerary stores them", () => {
    const mapped = itineraryWaypoints(
      itinerary(
        [],
        [
          waypoint({ geojson: point(6, 45.02), id: "third", name: "C", position: 2 }),
          waypoint({ geojson: point(6, 45.0), id: "first", name: "A", position: 0 }),
        ],
      ),
    );

    expect(mapped.map((entry) => entry.id)).toEqual(["first", "third"]);
  });
});

describe("itinerarySegments", () => {
  const CLIMB = [
    [6, 45.0, 1000],
    [6, 45.001, 1100],
  ];
  const DROP = [
    [6, 45.001, 1100],
    [6, 45.002, 900],
  ];

  it("reads the chain in the order the API says it runs, not the order it arrived", () => {
    const mapped = itinerarySegments(
      itinerary([
        segment({ geojson: lineOf(DROP), id: "b", name: "Second", position: 1 }),
        segment({ geojson: lineOf(CLIMB), id: "a", name: "First", position: 0 }),
      ]),
    );

    expect(mapped.map((leg) => leg.id)).toEqual(["a", "b"]);
  });

  it("carries the server's own figures onto the row's metrics", () => {
    // The whole reason a segment beats a projected place. These were computed once, server-side,
    // over the full-resolution track; an element re-deriving them reads a downsampled copy.
    const [leg] = itinerarySegments(
      itinerary([
        segment({
          altitude_max: 1811,
          altitude_min: 810,
          ascent: 1531,
          descent: 1408,
          distance: 34_369.94,
          duration: 15_170.16,
          geojson: lineOf(CLIMB),
          id: "a",
          name: "Chamonix to Les Contamines",
          position: 0,
        }),
      ]),
    );

    expect(leg?.metrics).toMatchObject({
      altitudeMax: 1811,
      altitudeMin: 810,
      duration: 15_170.16,
      sectionAscent: 1531,
      sectionDescent: 1408,
      sectionDistance: 34_369.94,
    });
  });

  it("leaves the cumulatives to the walk, because a leg knows nothing of the legs before it", () => {
    const [leg] = itinerarySegments(
      itinerary([segment({ ascent: 1531, distance: 34_369.94, id: "a", position: 0 })]),
    );

    expect(leg?.metrics?.ascent).toBeNull();
    expect(leg?.metrics?.distance).toBeNull();
  });

  it("states no difficulty, because reducing spans to one grade is ranking them", () => {
    const [leg] = itinerarySegments(itinerary([segment({ id: "a", position: 0 })]));

    expect(leg?.metrics?.difficulty).toBeNull();
  });

  it("collapses a group into one leg carrying the group's name and its members' sums", () => {
    const mapped = itinerarySegments(
      itinerary(
        [
          segment({
            ascent: 100,
            distance: 1000,
            duration: 600,
            geojson: lineOf(CLIMB),
            group_id: "g",
            id: "a",
            name: "Up",
            position: 0,
          }),
          segment({
            ascent: 50,
            distance: 500,
            duration: 300,
            geojson: lineOf(DROP),
            group_id: "g",
            id: "b",
            name: "Down",
            position: 1,
          }),
          segment({ distance: 200, geojson: lineOf(CLIMB), id: "c", name: "Solo", position: 2 }),
        ],
        [],
        [group({ id: "g", name: "The col" })],
      ),
    );

    expect(mapped).toHaveLength(2);
    expect(mapped[0]?.name).toBe("The col");
    expect(mapped[0]?.metrics).toMatchObject({
      duration: 900,
      sectionAscent: 150,
      sectionDistance: 1500,
    });
    expect(mapped[1]?.id).toBe("c");
  });

  it("names a collapsed leg's members in chain order, and no member on any other row", () => {
    const mapped = itinerarySegments(
      itinerary(
        [
          segment({ geojson: lineOf(DROP), group_id: "g", id: "b", position: 2 }),
          segment({ geojson: lineOf(CLIMB), id: "plain", position: 0 }),
          segment({ geojson: lineOf(CLIMB), group_id: "g", id: "a", position: 1 }),
          segment({ geojson: lineOf(DROP), group_id: "unlisted", id: "orphan", position: 3 }),
        ],
        [],
        [group({ id: "g", name: "The col" })],
      ),
    );

    expect(mapped.map((leg) => leg.id)).toEqual(["plain", "group:g", "orphan"]);
    expect(mapped[1]?.memberIds).toEqual(["a", "b"]);
    // A plain segment, and one whose group the itinerary does not list, stand for nothing.
    expect(mapped[0]).not.toHaveProperty("memberIds");
    expect(mapped[2]).not.toHaveProperty("memberIds");
  });

  it("keeps a grouped leg's geometry, so its span still measures its own stretch", () => {
    // A collapsed run concatenates its members' lines. Losing them would give the row a zero
    // span and slide every later row's sparkline highlight backwards.
    const [collapsed] = itinerarySegments(
      itinerary(
        [
          segment({ geojson: lineOf(CLIMB), group_id: "g", id: "a", position: 0 }),
          segment({ geojson: lineOf(DROP), group_id: "g", id: "b", position: 1 }),
        ],
        [],
        [group({ id: "g", name: "The col" })],
      ),
    );

    expect(buildElevationSeries(collapsed?.geojson).totalDistance).toBeGreaterThan(0);
  });

  it("omits an absent colour rather than stating null, and always carries a name", () => {
    // `name` is non-nullable on the wire where a waypoint's is nullable, so the two adapters
    // differ here on purpose: a leg is always named, a place need not be.
    const [leg] = itinerarySegments(
      itinerary([segment({ color: null, id: "a", name: "Leg", position: 0 })]),
    );

    expect(leg?.name).toBe("Leg");
    expect(leg).not.toHaveProperty("color");
  });

  it("maps an empty chain to no rows", () => {
    expect(itinerarySegments(itinerary([]))).toEqual([]);
  });
});

describe("itineraryWaypoints details", () => {
  const point = (lng: number, lat: number): ItineraryWaypoint["geojson"] =>
    ({
      geometries: [{ coordinates: [lng, lat], type: "Point" }],
      type: "GeometryCollection",
    }) as unknown as ItineraryWaypoint["geojson"];

  const enriched = (over: Record<string, unknown>): ItineraryWaypoint =>
    waypoint({ geojson: point(6, 45), id: "w", name: "Refuge", position: 0, ...over });

  const first = (over: Record<string, unknown>) =>
    itineraryWaypoints(itinerary([], [enriched(over)]))[0];

  it("omits details entirely when the waypoint says nothing about the place", () => {
    // The four wire spellings of "nothing" at once: an absent array, two explicit
    // nulls, and two absent keys. A renderer must see ONE answer.
    expect(
      first({ amenities: [], contact: null, media: null, properties: null, timing: null }),
    ).not.toHaveProperty("details");
  });

  it("survives an itinerary served by a deployment older than these fields", () => {
    // No amenities key at all. Reading `.length` off it directly would throw here, which
    // would take out every waypoint of every itinerary rather than a badge.
    expect(() => first({})).not.toThrow();
    expect(first({})).not.toHaveProperty("details");
  });

  it("carries a non-empty amenity list and drops an empty one", () => {
    expect(first({ amenities: ["water", "hot-meal"] })?.details?.amenities).toEqual([
      "water",
      "hot-meal",
    ]);
    expect(first({ amenities: [] })).not.toHaveProperty("details");
  });

  it("renames the wire's snake_case onto the element's own camelCase", () => {
    const timing = first({
      timing: { cutoff_at: null, stop_duration: 900 },
    })?.details?.timing;

    expect(timing).toEqual({ stopDuration: 900 });
  });

  it("drops a timing object whose every member is null", () => {
    // This is what a PARTIAL WRITE actually stores, so it is the common case
    // rather than an edge one: an object that exists and says nothing.
    expect(
      first({
        timing: { cutoff_at: null, stop_duration: null },
      }),
    ).not.toHaveProperty("details");
  });

  it("serializes a cut-off instant, which the client parses into a Date", () => {
    const timing = first({
      timing: { cutoff_at: new Date("2026-08-28T21:30:00Z"), stop_duration: null },
    })?.details?.timing;

    expect(timing?.cutoffAt).toBe("2026-08-28T21:30:00.000Z");
  });

  it("maps contact and media, dropping the lists that are empty", () => {
    const details = first({
      contact: { address: null, booking_url: null, website: "https://example.org" },
      media: { links: [{ label: "Access", url: "https://example.org/a" }], photos: null },
    })?.details;

    expect(details?.contact).toEqual({ website: "https://example.org" });
    expect(details?.media).toEqual({ links: [{ label: "Access", url: "https://example.org/a" }] });
  });

  it("copies a media link only where its label and its address are text", () => {
    const media = first({
      media: {
        links: [
          { label: "Topo", url: "https://refuge.example/topo" },
          { label: "Page", url: { href: "https://refuge.example/page" } },
          { label: 7, url: "https://refuge.example/seven" },
          { label: "Notes", url: null },
          { label: "Bar", url: "ask at the bar" },
        ],
        photos: null,
      },
    })?.details?.media;

    // An address the card's rule refuses is still copied: the card states it as text.
    expect(media).toEqual({
      links: [
        { label: "Topo", url: "https://refuge.example/topo" },
        { label: "Bar", url: "ask at the bar" },
      ],
    });
  });

  it("copies a photo only where its address is text, and a caption only where it is text", () => {
    const media = first({
      media: {
        links: null,
        photos: [
          { caption: "The hut", url: "https://refuge.example/hut.jpg" },
          { caption: { text: "The spring" }, url: "https://refuge.example/spring.jpg" },
          { caption: "The col", url: 12 },
        ],
      },
    })?.details?.media;

    expect(media).toEqual({
      photos: [
        { caption: "The hut", url: "https://refuge.example/hut.jpg" },
        { url: "https://refuge.example/spring.jpg" },
      ],
    });
  });

  it("drops a media block whose entries are all in a shape it cannot read", () => {
    expect(
      first({ media: { links: [{ label: null, url: 3 }], photos: [{ url: null }] } }),
    ).not.toHaveProperty("details");
  });

  it("leaves out a media entry that is no object, and keeps the entries beside it", () => {
    // One entry in another shape costs that entry alone. A `null` read for its members throws,
    // and the throw takes every place of the itinerary with it.
    const media = first({
      media: {
        links: [null, "https://refuge.example/bare", { label: "Topo", url: "https://r.example/t" }],
        photos: [null, 7, { url: "https://refuge.example/a.jpg" }],
      },
    })?.details?.media;

    expect(media).toEqual({
      links: [{ label: "Topo", url: "https://r.example/t" }],
      photos: [{ url: "https://refuge.example/a.jpg" }],
    });
  });

  it("reads a media list that is no list as no entries", () => {
    expect(first({ media: { links: "nope", photos: { url: "x" } } })).not.toHaveProperty("details");
    expect(first({ media: "nope" })).not.toHaveProperty("details");
  });

  it("copies a contact member only where it is text", () => {
    // A phone and an email reach a `tel:` and a `mailto:` address, and the two web addresses
    // reach the rule that anchors them, which reads text.
    const contact = first({
      contact: {
        address: ["12 route du Col"],
        booking_url: 7,
        email: null,
        opening_hours: { from: "08:00" },
        phone: "+33 4 50 00 00 00",
        website: { href: "https://refuge.example" },
      },
    })?.details?.contact;

    expect(contact).toEqual({ phone: "+33 4 50 00 00 00" });
    expect(first({ contact: "call the hut" })).not.toHaveProperty("details");
  });

  it("copies a custom field only where its key, its label and its value are text", () => {
    const properties = first({
      properties: [
        { format: "url", key: "page", label: "Page", value: 7 },
        null,
        { format: "url", key: "topo", label: "Topo", value: "https://refuge.example/topo" },
        { format: 7, key: "beds", label: "Beds", value: "12" },
        { key: "warden", label: { text: "Warden" }, value: "Yes" },
      ],
    })?.details?.properties;

    expect(properties).toEqual([
      { format: "url", key: "topo", label: "Topo", value: "https://refuge.example/topo" },
      { key: "beds", label: "Beds", value: "12" },
    ]);
    expect(first({ properties: "nope" })).not.toHaveProperty("details");
    expect(first({ properties: [{ key: 1, label: 2, value: 3 }] })).not.toHaveProperty("details");
  });

  it("copies a service, a note and a timing only in the shape the element states", () => {
    const details = first({
      amenities: ["water", 7, null, "hot-meal"],
      description: { text: "The old refuge" },
      timing: { cutoff_at: new Date("no such day"), stop_duration: "900" },
    })?.details;

    expect(details).toEqual({ amenities: ["water", "hot-meal"] });
    expect(first({ amenities: "water" })).not.toHaveProperty("details");
    expect(first({ timing: { cutoff_at: 12, stop_duration: Number.NaN } })).not.toHaveProperty(
      "details",
    );
    expect(first({ timing: "at noon" })).not.toHaveProperty("details");
  });

  it("copies a name, a colour and an icon only where each is text", () => {
    expect(first({ color: 7, icon: { name: "hut" }, name: ["Refuge"] })).toEqual({
      id: "w",
      lngLat: [6, 45],
    });
  });

  it("preserves custom field order, which is what lines a column up across waypoints", () => {
    const properties = first({
      properties: [
        { format: null, key: "bib-check", label: "Bib check", value: "Mandatory" },
        { format: "duration", key: "drop-bag", label: "Drop bag", value: "3600" },
      ],
    })?.details?.properties;

    expect(properties?.map((property) => property.key)).toEqual(["bib-check", "drop-bag"]);
    expect(properties?.[0]).not.toHaveProperty("format");
    expect(properties?.[1]?.format).toBe("duration");
  });
});

describe("itineraryCharacteristics stating the whole summary", () => {
  it("answers every figure the profile's summary states, the planned stops and the difficulty range included", () => {
    // An element handed an itinerary's id shows what a profile handed its figures shows: the
    // stops its waypoints plan and the terrain its stretches are graded, beside the eight sums.
    const folded = itineraryCharacteristics(
      itinerary(
        [
          segment({
            altitude_max: 1480,
            altitude_min: 1035,
            ascent: 495,
            descent: 278,
            distance: 7117,
            duration: 9000,
            gradient_max: 14,
            gradient_min: -9,
            trail_difficulty_info: [
              { from_index: 0, to_index: 4, value: "hiking" },
              { from_index: 4, to_index: 9, value: "mountain-hiking" },
            ],
          } as Partial<ItinerarySegment>),
        ],
        [
          waypoint({ timing: { stop_duration: 900 } } as Partial<ItineraryWaypoint>),
          waypoint({ timing: null } as Partial<ItineraryWaypoint>),
          waypoint({ timing: { stop_duration: 300 } } as Partial<ItineraryWaypoint>),
        ],
      ),
    );

    expect(folded).toEqual({
      altitudeMax: 1480,
      altitudeMin: 1035,
      ascent: 495,
      descent: 278,
      distance: 7117,
      duration: 9000,
      durationPartial: false,
      slopeMax: 14,
      slopeMin: -9,
      stopDuration: 1200,
      trailDifficultyMax: "mountain-hiking",
      trailDifficultyMin: "hiking",
    });
  });
});
