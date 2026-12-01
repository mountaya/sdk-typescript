import { describe, expect, it } from "vite-plus/test";

import { restSchemaDates } from "../../rest/dates.gen.js";
import type { components } from "../../rest/schema.gen.js";
import { type DateMask, decodeDates } from "./dates.js";
import { decodeRestSchema } from "./decode.js";
import { type NullableMask, withAbsentNulls } from "./nullMask.js";
import {
  itineraryWaypointNulls,
  itineraryWithDetailsNulls,
  restSchemaNulls,
} from "./nullMasks.gen.js";

/**
 * `decodeRestSchema` gives JSON a caller already holds the instants a response would have given
 * it. A cast is what a caller writes without it, and a cast fails in the direction the compiler
 * cannot see: every `created_at` stays a string behind a type that says `Date`, and the first
 * `.getTime()` throws far from the line that made the mistake. The opposite failure is as quiet:
 * a decoder that read any timestamp-shaped string as an instant would turn a track named by its
 * device's clock into a `Date` behind a type that says `string`.
 */

/** Refuses anything but `false`, so a probe that stopped being false fails to compile. */
const refuted = <T extends false>(_probe: T): void => {};

/** Requires `true`, so a positive control cannot go vacuous. */
const held = <T extends true>(_probe: T): void => {};

/** A timestamp as the API writes one. */
const INSTANT = "2026-05-12T09:14:00Z";

/**
 * An itinerary as a fixture bakes it: the JSON text of a `getItinerary` answer's `data`, reduced
 * to the members this suite reads. Its name and one waypoint field hold a timestamp the contract
 * declares a string.
 */
const BAKED_ITINERARY = JSON.stringify({
  created_at: "2026-05-12T09:14:00Z",
  groups: [{ created_at: "2026-05-13T10:00:00Z", id: "group-1", name: "Day one" }],
  id: "itinerary-1",
  name: INSTANT,
  published_at: "2026-06-01T08:00:00+02:00",
  segments: [
    {
      created_at: "2026-05-12T09:15:00Z",
      geojson: {
        coordinates: [
          [6.8652, 45.9237],
          [6.9106, 45.901],
        ],
        type: "LineString",
      },
      id: "segment-1",
      name: INSTANT,
      start_at: "2026-07-14T06:30:00Z",
    },
    { created_at: "2026-05-12T09:16:00Z", geojson: null, id: "segment-2", start_at: null },
  ],
  updated_at: "2026-06-28T16:02:00Z",
  waypoints: [
    {
      created_at: "2026-05-12T09:20:00Z",
      id: "waypoint-1",
      properties: [{ key: "opened", label: "Opened", value: INSTANT }],
      timing: { cutoff_at: "2026-07-14T18:00:00Z", stop_duration: 600 },
    },
    { created_at: "2026-05-12T09:21:00Z", id: "waypoint-2", properties: null, timing: null },
  ],
});

/** The baked itinerary as `JSON.parse` hands it over: every instant still a string. */
const bakedItinerary = (): unknown => JSON.parse(BAKED_ITINERARY);

/** at reads a value by the path of keys and indexes that leads to it, or undefined. */
const at = (value: unknown, ...path: ReadonlyArray<string | number>): unknown =>
  path.reduce<unknown>(
    (inner, key) =>
      typeof inner === "object" && inner !== null ? Reflect.get(inner, key) : undefined,
    value,
  );

/** Every path of the baked itinerary the contract declares an instant, with its JSON string. */
const DECLARED_INSTANTS: ReadonlyArray<readonly [ReadonlyArray<string | number>, string]> = [
  [["created_at"], "2026-05-12T09:14:00Z"],
  [["updated_at"], "2026-06-28T16:02:00Z"],
  [["published_at"], "2026-06-01T08:00:00+02:00"],
  [["groups", 0, "created_at"], "2026-05-13T10:00:00Z"],
  [["segments", 0, "created_at"], "2026-05-12T09:15:00Z"],
  [["segments", 0, "start_at"], "2026-07-14T06:30:00Z"],
  [["segments", 1, "created_at"], "2026-05-12T09:16:00Z"],
  [["waypoints", 0, "created_at"], "2026-05-12T09:20:00Z"],
  [["waypoints", 0, "timing", "cutoff_at"], "2026-07-14T18:00:00Z"],
  [["waypoints", 1, "created_at"], "2026-05-12T09:21:00Z"],
];

/** Every path of the baked itinerary that holds a timestamp the contract declares a string. */
const DECLARED_STRINGS: ReadonlyArray<ReadonlyArray<string | number>> = [
  ["name"],
  ["segments", 0, "name"],
  ["waypoints", 0, "properties", 0, "value"],
];

/**
 * statedNulls answers null at each member `mask` marks required and nullable, for a value that
 * states every such member, so that none is written into it.
 */
const statedNulls = (mask: { readonly [member: string]: NullableMask }): Record<string, null> =>
  Object.fromEntries(
    Object.entries(mask)
      .filter(([, inner]) => inner === true || (Array.isArray(inner) && inner[0] === true))
      .map(([member]) => [member, null]),
  );

/** deepFreeze freezes a JSON value at every depth, and answers it. */
const deepFreeze = <T>(value: T): T => {
  if (typeof value === "object" && value !== null) {
    for (const member of Object.values(value)) {
      deepFreeze(member);
    }

    Object.freeze(value);
  }

  return value;
};

/**
 * sampleOf builds a JSON value that holds a timestamp at every instant `mask` declares, two
 * members in every list, and beside each object's declared fields a `name` holding a timestamp
 * the mask does not declare.
 */
const sampleOf = (mask: DateMask): unknown => {
  if (mask === true) {
    return INSTANT;
  }

  if (Array.isArray(mask)) {
    return [sampleOf(mask[0]), sampleOf(mask[0])];
  }

  return {
    ...Object.fromEntries(
      Object.entries(mask).map(([field, fieldMask]) => [field, sampleOf(fieldMask)]),
    ),
    name: INSTANT,
  };
};

/** instantsIn counts the `Date`s a decoded value holds, at any depth. */
const instantsIn = (value: unknown): number => {
  if (value instanceof Date) {
    return 1;
  }

  return typeof value === "object" && value !== null
    ? Object.values(value).reduce<number>((count, member) => count + instantsIn(member), 0)
    : 0;
};

describe("decoding JSON a caller already holds", () => {
  it("decodes every instant an itinerary declares, where a cast leaves each a string", () => {
    const baked = bakedItinerary();

    // What a cast hands a caller: the parsed JSON itself, its instants strings.
    for (const [path, text] of DECLARED_INSTANTS) {
      expect(at(baked, ...path), path.join(".")).toBe(text);
    }

    const itinerary = decodeRestSchema("ItineraryWithDetails", baked);

    for (const [path, text] of DECLARED_INSTANTS) {
      const decoded = at(itinerary, ...path);

      expect(decoded, path.join(".")).toBeInstanceOf(Date);
      expect(decoded, path.join(".")).toEqual(new Date(text));
    }

    // Typed as the schema says, so a reader calls a `Date`'s methods with no conversion.
    expect(itinerary.created_at.getTime()).toBe(Date.parse("2026-05-12T09:14:00Z"));
    expect(itinerary.segments[0]?.start_at?.toISOString()).toBe("2026-07-14T06:30:00.000Z");
  });

  it("leaves a timestamp a string wherever the schema declares a string", () => {
    const itinerary = decodeRestSchema("ItineraryWithDetails", bakedItinerary());

    for (const path of DECLARED_STRINGS) {
      expect(at(itinerary, ...path), path.join(".")).toBe(INSTANT);
    }

    expect(itinerary.name).toBe(INSTANT);
  });

  it("leaves a null where the schema declares an instant or an object that holds one", () => {
    const itinerary = decodeRestSchema("ItineraryWithDetails", bakedItinerary());

    expect(itinerary.segments[1]?.start_at).toBeNull();
    expect(itinerary.waypoints[1]?.timing).toBeNull();
  });

  it("reads null at each member the schema types required and nullable that the JSON leaves out", () => {
    const baked = bakedItinerary();

    // What a cast hands a caller: a member the JSON leaves out is undefined, behind a type that
    // says null.
    expect(at(baked, "description")).toBeUndefined();
    expect(at(baked, "segments", 0, "color")).toBeUndefined();
    expect(at(baked, "waypoints", 1, "name")).toBeUndefined();

    const itinerary = decodeRestSchema("ItineraryWithDetails", baked);

    expect(itinerary.description).toBeNull();
    expect(itinerary.segments[0]?.color).toBeNull();
    expect(itinerary.waypoints[1]?.name).toBeNull();
    // A member the JSON states keeps what it holds.
    expect(itinerary.segments[1]?.geojson).toBeNull();
    expect(itinerary.waypoints[0]?.properties).toEqual([
      { key: "opened", label: "Opened", value: INSTANT },
    ]);
  });

  it("leaves a member the schema types optional out where the JSON leaves it out", () => {
    const event = decodeRestSchema("ItineraryEventObject", { id: "it-1", object: "itinerary" });

    expect(event.description).toBeNull();
    expect(Object.hasOwn(event, "origin")).toBe(false);
  });

  it("never writes to the value it is given", () => {
    const baked = deepFreeze(bakedItinerary());

    const itinerary = decodeRestSchema("ItineraryWithDetails", baked);

    // A frozen value decodes like any other, and still reads as the JSON it was.
    expect(itinerary.created_at).toBeInstanceOf(Date);
    expect(itinerary.waypoints[0]?.timing?.cutoff_at).toBeInstanceOf(Date);
    expect(itinerary.description).toBeNull();
    expect(baked).toEqual(bakedItinerary());
  });

  it("shares with its answer everything that holds no instant", () => {
    const baked = bakedItinerary();

    const itinerary = decodeRestSchema("ItineraryWithDetails", baked);

    // A geometry is the bulk of an itinerary, and it is not copied.
    expect(itinerary.segments[0]?.geojson).toBe(at(baked, "segments", 0, "geojson"));
    expect(itinerary.waypoints[0]?.properties).toBe(at(baked, "waypoints", 0, "properties"));
  });

  it("answers a value that holds nothing to decode as itself", () => {
    const decoded = decodeRestSchema("ItineraryWithDetails", bakedItinerary());

    // Decoded once already, so a second pass finds no string where an instant is declared.
    expect(decodeRestSchema("ItineraryWithDetails", decoded)).toBe(decoded);

    // A schema that declares no instant has no mask, and its value comes back as given.
    const activity = { id: "activity-1", name: INSTANT };
    refuted<"Activity" extends keyof typeof restSchemaDates ? true : false>(false);
    expect(decodeRestSchema("Activity", activity)).toBe(activity);
  });

  it.each([
    ["null", null],
    ["a string", INSTANT],
    ["a number", 7],
    ["a list where an object is declared", [{ created_at: INSTANT }]],
  ])("leaves %s as it arrived where the schema declares an object", (_label, value) => {
    expect(decodeRestSchema("ItineraryWithDetails", value)).toBe(value);
  });

  it("reads a declared field only where the value owns it", () => {
    // Each member the schema types required and nullable is stated, so none is written and the
    // answer can be the value itself.
    const inherited: unknown = Object.assign(
      Object.create({ created_at: INSTANT }),
      statedNulls(itineraryWithDetailsNulls),
    );

    // JSON parses to own members alone, so a field a prototype holds is no field of the record:
    // decoding it would answer a copy that owns an instant the value never did.
    expect(decodeRestSchema("ItineraryWithDetails", inherited)).toBe(inherited);
  });

  it("leaves a list that owns a declared field as it arrived", () => {
    const list: unknown = Object.assign(["a"], { created_at: INSTANT });

    // A parsed list owns its indices alone, so only a list that also owns a declared field shows
    // the refusal: read as a record it would come back as an object with the field decoded.
    expect(decodeRestSchema("ItineraryWithDetails", list)).toBe(list);
  });

  it("leaves a member whose shape differs from its declaration as it arrived", () => {
    const mismatched = {
      ...statedNulls(itineraryWithDetailsNulls),
      created_at: "2026-02-30T00:00:00Z",
      segments: { created_at: INSTANT },
      updated_at: 1_778_577_240_000,
      waypoints: [
        null,
        INSTANT,
        { ...statedNulls(itineraryWaypointNulls), created_at: "2026-05-12" },
      ],
    };

    // A day February does not have, an object where a list is declared, a number where a string
    // is, and list members that are no objects: none names an instant, so nothing decodes. Each
    // member that reads null is stated, so none is written either.
    expect(decodeRestSchema("ItineraryWithDetails", mismatched)).toBe(mismatched);
  });
});

describe("every schema that declares an instant", () => {
  const schemas = Object.entries<DateMask>(restSchemaDates);

  it("is read from the record the generator writes", () => {
    // The control on the comparison below: over an empty record it would hold for nothing.
    expect(schemas.length).toBeGreaterThan(10);
    expect(Object.keys(restSchemaDates)).toContain("ItineraryWithDetails");
  });

  it.each(schemas)("decodes %s as a response declaring it decodes", (schema, mask) => {
    const sample = sampleOf(mask);
    const decoded: unknown = Reflect.apply(decodeRestSchema, undefined, [schema, sample]);

    // The response path decodes in place, so it is given a copy to write to, and then reads null
    // at each member the schema types required and nullable that the sample leaves out.
    expect(decoded).toEqual(
      withAbsentNulls(decodeDates(structuredClone(sample), mask), restSchemaNulls[schema]),
    );
    expect(instantsIn(decoded)).toBeGreaterThan(0);
    expect(instantsIn(sample)).toBe(0);
  });
});

describe("the type decodeRestSchema answers with", () => {
  it("is the schema its first argument names", () => {
    type Schemas = components["schemas"];

    held<
      ReturnType<
        typeof decodeRestSchema<"ItineraryWithDetails">
      > extends Schemas["ItineraryWithDetails"]
        ? true
        : false
    >(true);
    held<Schemas["Zone"] extends ReturnType<typeof decodeRestSchema<"Zone">> ? true : false>(true);

    // A name the contract does not declare is a type error at the call, not a value typed `any`.
    refuted<"ItineraryWithDetail" extends Parameters<typeof decodeRestSchema>[0] ? true : false>(
      false,
    );
    held<"ItineraryWithDetails" extends Parameters<typeof decodeRestSchema>[0] ? true : false>(
      true,
    );
  });
});
