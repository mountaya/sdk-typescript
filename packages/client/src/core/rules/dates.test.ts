import { describe, expect, it } from "vite-plus/test";

import { type DateMask, parseJsonWithDates } from "./dates.js";
import { MountayaError } from "./errors.js";

/**
 * A response decodes a string to a `Date` only where its mask declares an instant, and there only
 * where the string is a full ISO 8601 timestamp carrying a zone and naming a real instant. Both
 * halves fail silently in the wrong direction. Too narrow, and a timestamp arrives as a string
 * behind a type that says `Date`, which throws at the first `.getTime()`. Too wide, and a name, a
 * slug or a free-form value becomes a `Date` behind a type that says `string`, which throws at the
 * first `.trim()` and reads as corruption somewhere far from here.
 */

/** decodedAt parses `{ at: value }` with `at` declared an instant, and answers what `at` became. */
const decodedAt = (value: unknown): unknown => {
  const body = parseJsonWithDates(JSON.stringify({ at: value }), { at: true });

  return typeof body === "object" && body !== null ? Reflect.get(body, "at") : undefined;
};

describe("a field the mask declares an instant", () => {
  it.each([
    ["UTC with Z", "2026-08-25T12:34:56Z"],
    ["fractional seconds", "2026-08-25T12:34:56.789Z"],
    ["microsecond precision, as PostgreSQL emits", "2026-08-25T12:34:56.789012Z"],
    ["a positive offset", "2026-08-25T12:34:56+02:00"],
    ["a negative offset", "2026-08-25T12:34:56-08:00"],
    ["the leap day of a leap year", "2024-02-29T00:00:00Z"],
    ["an offset that carries the instant into the next month", "2026-01-31T23:00:00-05:00"],
  ])("decodes %s", (_label, value) => {
    const decoded = decodedAt(value);

    expect(decoded).toBeInstanceOf(Date);
    expect(decoded instanceof Date ? decoded.toISOString() : decoded).toBe(
      new Date(value).toISOString(),
    );
  });

  it.each([
    ["a date with no time", "2026-08-25"],
    ["a time with no zone, which is ambiguous", "2026-08-25T12:34:56"],
    ["a space separator instead of T", "2026-08-25 12:34:56Z"],
    ["a lowercase t", "2026-08-25t12:34:56Z"],
    ["a lowercase z", "2026-08-25T12:34:56z"],
    ["an offset without its colon", "2026-08-25T12:34:56+0200"],
    ["a zone name after the offset", "2026-08-25T12:34:56+02:00[Europe/Paris]"],
    ["a line break after the zone", "2026-08-25T12:34:56Z\n"],
    ["a timestamp with anything before it", "updated 2026-08-25T12:34:56Z"],
    ["a timestamp with anything after it", "2026-08-25T12:34:56Z (UTC)"],
    ["a duration", "P1DT12H"],
    ["a slug that starts with digits", "2026-08-25-tour-du-mont-blanc"],
    ["an identifier", "itn_01JC8Z2Q4N7X"],
    ["an empty string", ""],
  ])("fails the decode of %s, naming the field", (_label, value) => {
    // The contract declares an instant there, so a string that names none is no value the field
    // can hold: kept, it would reach a caller as a string behind a type that says `Date`.
    expect(() => decodedAt(value)).toThrow(MountayaError);
    expect(() => decodedAt(value)).toThrow(
      "at, which the contract declares an instant, holds a string that names none: an instant is a full ISO 8601 timestamp carrying its zone.",
    );
  });

  it.each([
    ["a day past its month's end", "2026-02-30T00:00:00Z"],
    ["the leap day of a year that has none", "2025-02-29T00:00:00Z"],
    ["the thirty-first of a thirty-day month", "2026-04-31T09:26:53Z"],
    ["a thirteenth month", "2026-13-01T09:26:53Z"],
    ["a day zero", "2026-01-00T09:26:53Z"],
    ["an hour of 24", "2026-01-01T24:00:00Z"],
    ["a minute of 60", "2026-01-01T00:60:00Z"],
    ["a second of 60, which a Date cannot hold", "2026-12-31T23:59:60Z"],
    ["an offset of twenty-four hours", "2026-01-01T00:00:00+24:00"],
  ])("fails the decode of a timestamp naming no instant a Date can hold: %s", (_label, value) => {
    // The shape matches and the calendar does not. `new Date` reads the first case as the
    // second of March, a different instant from the one the value names, and reads others as
    // an Invalid Date. Neither is an instant the API wrote.
    expect(() => decodedAt(value)).toThrow(MountayaError);
  });

  it("reads the edges of the calendar it accepts: an offset of 23:59, and -00:00 as UTC", () => {
    expect(decodedAt("2026-03-15T09:25:53+23:59")).toEqual(new Date("2026-03-14T09:26:53.000Z"));
    expect(decodedAt("2026-03-14T09:26:53-00:00")).toEqual(new Date("2026-03-14T09:26:53.000Z"));
  });

  it("names the nearest field of a refused value inside a list, and the answer at the root", () => {
    expect(() =>
      parseJsonWithDates(JSON.stringify({ data: { stops: ["2026-02-30T00:00:00Z"] } }), {
        data: { stops: [true] },
      }),
    ).toThrow(/^stops, which the contract declares an instant/);
    expect(() => parseJsonWithDates(JSON.stringify("2026-02-30T00:00:00Z"), true)).toThrow(
      /^the answer, which the contract declares an instant/,
    );
  });

  it("leaves a declared value that is not a string as it arrived", () => {
    // A nullable instant arrives as null, and a producer's mistake as anything at all: the
    // mask says where an instant may be, and only a string can be one.
    expect(decodedAt(null)).toBeNull();
    expect(decodedAt(12)).toBe(12);
    expect(decodedAt(true)).toBe(true);
    expect(decodedAt({ id: "a" })).toEqual({ id: "a" });
  });

  it("decodes the shortest accepted form, which is the length floor the guard checks", () => {
    // Anything shorter than this string is rejected before the pattern runs. A floor one
    // character too high would be invisible here and would drop every whole-second UTC
    // timestamp on the contract, which is most of them.
    const shortest = "2026-08-25T12:34:56Z";

    expect(shortest).toHaveLength(20);
    expect(decodedAt(shortest)).toBeInstanceOf(Date);
  });

  it("rejects a long string whose eleventh character is not T without matching it", () => {
    // The guard's other half: an encoded geometry declared where an instant goes costs the
    // same two comparisons however long it is, and names no instant.
    const polyline = "_p~iF~ps|U_ulLnnqC_mqNvxq`@_p~iF~ps|U_ulLnnqC";

    expect(() => decodedAt(polyline)).toThrow(MountayaError);
  });
});

describe("parseJsonWithDates", () => {
  it("decodes only the fields its mask names, so a name that is a timestamp stays a string", () => {
    // A track named by its device's timestamp is a name. Decoded, it reaches a React render as a
    // `Date`, and the render throws.
    const parsed = parseJsonWithDates(
      JSON.stringify({
        data: { created_at: "2026-03-14T09:26:53.000Z", name: "2026-03-14T09:26:53.000Z" },
      }),
      { data: { created_at: true } },
    );

    expect(parsed).toEqual({
      data: { created_at: new Date("2026-03-14T09:26:53.000Z"), name: "2026-03-14T09:26:53.000Z" },
    });
  });

  it("decodes no Date where no mask is given", () => {
    const text = JSON.stringify({ data: { created_at: "2026-03-14T09:26:53.000Z" } });

    expect(parseJsonWithDates(text)).toEqual({
      data: { created_at: "2026-03-14T09:26:53.000Z" },
    });
  });

  it("follows its mask through objects and lists at every depth", () => {
    const mask: DateMask = {
      data: {
        segments: [{ created_at: true }],
        waypoints: [{ timing: { cutoff_at: true } }],
      },
    };
    const parsed = parseJsonWithDates(
      JSON.stringify({
        data: {
          segments: [{ created_at: "2026-08-24T09:00:00.500Z" }, { created_at: null }],
          waypoints: [{ timing: { cutoff_at: "2026-08-24T18:00:00+02:00" } }, { timing: null }],
        },
      }),
      mask,
    );

    expect(parsed).toEqual({
      data: {
        segments: [{ created_at: new Date("2026-08-24T09:00:00.500Z") }, { created_at: null }],
        waypoints: [{ timing: { cutoff_at: new Date("2026-08-24T16:00:00Z") } }, { timing: null }],
      },
    });
  });

  it("leaves what its mask does not reach as it arrived, a free-form object's timestamps included", () => {
    // A waypoint property's value is a string an author wrote, dates written as a full
    // timestamp among them, and a draft is whatever a peer is typing. Neither is declared an
    // instant, so both keep what the wire carried.
    const parsed = parseJsonWithDates(
      JSON.stringify({
        created_at: "2026-03-14T09:26:53Z",
        draft: { start_at: "2026-03-14T09:26:53Z" },
        properties: [{ value: "2026-03-14T09:26:53Z" }],
      }),
      { created_at: true },
    );

    expect(parsed).toEqual({
      created_at: new Date("2026-03-14T09:26:53Z"),
      draft: { start_at: "2026-03-14T09:26:53Z" },
      properties: [{ value: "2026-03-14T09:26:53Z" }],
    });
  });

  it("leaves a value whose shape differs from its mask as it arrived", () => {
    // A body that disagrees with its declaration is the server's to answer for, and decoding
    // is no place to fail a whole response over it.
    const mask: DateMask = { data: [{ created_at: true }], meta: { at: true } };
    const body = { data: { created_at: "2026-03-14T09:26:53Z" }, meta: ["2026-03-14T09:26:53Z"] };

    expect(parseJsonWithDates(JSON.stringify(body), mask)).toEqual(body);
    expect(parseJsonWithDates("null", mask)).toBeNull();
  });

  it("decodes a body that is itself an instant", () => {
    expect(parseJsonWithDates('"2026-03-14T09:26:53Z"', true)).toEqual(
      new Date("2026-03-14T09:26:53Z"),
    );
  });

  it("returns undefined for an empty body", () => {
    // Every delete of the Map Studio API answers 200 with a NoData envelope, and several
    // endpoints answer with no body at all. A parser that threw here would turn the success
    // path of a whole verb into an error.
    expect(parseJsonWithDates("")).toBeUndefined();
    expect(parseJsonWithDates("", { data: { created_at: true } })).toBeUndefined();
  });

  it("parses a bare JSON value, not only an object", () => {
    expect(parseJsonWithDates("null")).toBeNull();
    expect(parseJsonWithDates("[]")).toEqual([]);
  });

  it("throws on a malformed body rather than swallowing it", () => {
    // A truncated or HTML body is a real failure: a gateway error page reaching the JSON path.
    // Returning undefined for it would make it indistinguishable from the empty
    // 200-with-no-body case above, and the caller would report success.
    expect(() => parseJsonWithDates("<html>502</html>")).toThrow();
  });
});
