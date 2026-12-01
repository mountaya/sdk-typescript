import { describe, expect, it } from "vite-plus/test";

import { isWebAddress } from "@mountaya/elements/profile";

import { waypointContactSchema, waypointPropertySchema } from "../contracts/itinerary.js";
import {
  isWaypointEmail,
  isWaypointPhone,
  isWaypointPropertyKey,
  isWaypointWebUrl,
  waypointDetailLimits,
  waypointPropertyKeyShape,
  waypointPropertyValueMatchesFormat,
} from "./details.js";

/** Repeats a character up to a length, for the ceiling cases. */
const filled = (size: number): string => "a".repeat(size);

/**
 * These predicates are the client-side half of a rule the API enforces. They are deliberately never
 * STRICTER than the API: a form refusing a value the API accepts is a field the author cannot fill,
 * and nothing in the product tells them why.
 */
describe("isWaypointWebUrl", () => {
  it("accepts an absolute http or https address", () => {
    expect(isWaypointWebUrl("https://refuge-example.fr")).toBe(true);
    expect(isWaypointWebUrl("http://refuge-example.fr/reserver?jour=12")).toBe(true);
  });

  it("refuses the schemes a renderer would execute", () => {
    // This is the case that matters: these values reach an anchor's href and an image's src on
    // the anonymous embed, where the reader has no relationship with whoever authored them.
    expect(isWaypointWebUrl("javascript:alert(1)")).toBe(false);
    expect(isWaypointWebUrl("data:text/html,<script>alert(1)</script>")).toBe(false);
    expect(isWaypointWebUrl("file:///etc/passwd")).toBe(false);
  });

  it("refuses an address with no host, and anything relative", () => {
    expect(isWaypointWebUrl("https://")).toBe(false);
    expect(isWaypointWebUrl("/reserver")).toBe(false);
    expect(isWaypointWebUrl("refuge-example.fr")).toBe(false);
    expect(isWaypointWebUrl("")).toBe(false);
  });

  it("refuses a scheme in capitals, which the contract's pattern refuses", () => {
    // The capital is what a phone keyboard writes at the start of a field.
    expect(isWaypointWebUrl("Https://www.example.com")).toBe(false);
    expect(isWaypointWebUrl("HTTP://example.com")).toBe(false);
  });

  it("refuses an address with one slash or none after the scheme", () => {
    // The runtime's URL parser reads both as naming a host. The API finds none.
    expect(isWaypointWebUrl("https:example.com")).toBe(false);
    expect(isWaypointWebUrl("https:/example.com")).toBe(false);
  });

  it("refuses an address whose host does not follow the two slashes", () => {
    // The parser skips extra slashes and reads a backslash as one, so each of these parses
    // with a host the API does not find.
    expect(isWaypointWebUrl("https:///example.com")).toBe(false);
    expect(isWaypointWebUrl("https://\\example.com")).toBe(false);
    expect(isWaypointWebUrl("https://?jour=12")).toBe(false);
    expect(isWaypointWebUrl("https://#haut")).toBe(false);
  });

  it("refuses white space before the address and in its host", () => {
    expect(isWaypointWebUrl(" https://example.com")).toBe(false);
    expect(isWaypointWebUrl("https://example.com ")).toBe(false);
    expect(isWaypointWebUrl("https://exa mple.com")).toBe(false);
  });

  it.each([
    "https://example.com/a\tb",
    "https://example.com/a\u0001b",
    "https://example.com/a\u007fb",
  ])("refuses a control character in %j, as the API's parser does", (address) => {
    expect(isWaypointWebUrl(address)).toBe(false);
  });

  it.each([
    "https://example.com/sale-50%-off",
    "https://example.com/100%",
    "https://example.com/%zz",
    "https://example.com/#%",
    "https://example.com/?jour=12#a%2",
    "https://mar%ie@example.com/",
  ])("refuses the percent sign of %j, which two hexadecimal digits do not follow", (address) => {
    expect(isWaypointWebUrl(address)).toBe(false);
  });

  it("refuses an escape in the host that spells an ASCII character", () => {
    expect(isWaypointWebUrl("https://exa%6dple.com/")).toBe(false);
  });

  it("accepts a percent sign in the query and a well-formed escape anywhere", () => {
    // The API reads the query as written, so a bare percent sign passes there and nowhere else.
    expect(isWaypointWebUrl("https://example.com/?remise=50%")).toBe(true);
    expect(isWaypointWebUrl("https://example.com?remise=50%&code=%zz")).toBe(true);
    expect(isWaypointWebUrl("https://example.com/caf%C3%A9")).toBe(true);
    expect(isWaypointWebUrl("https://example.com/a%20b#c%20d")).toBe(true);
    expect(isWaypointWebUrl("https://marie%40refuge@example.com/")).toBe(true);
  });

  it("accepts a port, credentials, an address literal and a path that holds a space", () => {
    expect(isWaypointWebUrl("http://example.com:8080/reserver")).toBe(true);
    expect(isWaypointWebUrl("https://marie:secret@example.com/")).toBe(true);
    expect(isWaypointWebUrl("https://[2001:db8::1]/")).toBe(true);
    expect(isWaypointWebUrl("https://example.com/carte du refuge.pdf")).toBe(true);
  });

  it("answers as the bus's contact schema answers, so a field with no error is one the save takes", () => {
    const busAccepts = (website: string): boolean =>
      waypointContactSchema.safeParse({
        address: null,
        booking_url: null,
        email: null,
        opening_hours: null,
        phone: null,
        website,
      }).success;

    for (const address of [
      "https://www.example.com",
      "Https://www.example.com",
      "HTTP://example.com",
      "https:example.com",
      "https:/example.com",
      "https:///example.com",
      "javascript:alert(1)",
    ]) {
      expect(isWaypointWebUrl(address), address).toBe(busAccepts(address));
    }
  });
});

describe("the home of the web address rule", () => {
  it("is the elements' profile entry: this module states no shape of its own for an address", async () => {
    // One rule in one module. A card links an address by `isWebAddress`, and a shape restated
    // here is a second rule the form and the bus would answer by.
    expect(Object.keys(await import("./details.js"))).not.toContain("waypointWebUrlShape");
  });

  it.each([
    "https://refuge-example.fr",
    "http://refuge-example.fr/reserver?jour=12",
    "Https://www.example.com",
    "https:example.com",
    "https:///example.com",
    "https://example.com ",
    "https://example.com/a\tb",
    "https://example.com/100%",
    "https://example.com/?remise=50%",
    "https://exa%6dple.com/",
    "javascript:alert(1)",
    "",
  ])("answers %j as isWebAddress answers it", (address) => {
    expect(isWaypointWebUrl(address)).toBe(isWebAddress(address));
  });
});

describe("isWaypointPhone", () => {
  it("accepts the grouping conventions numbers are actually written in", () => {
    expect(isWaypointPhone("+33 4 50 12 34 56")).toBe(true);
    expect(isWaypointPhone("04.50.12.34.56")).toBe(true);
    expect(isWaypointPhone("(0)450123456")).toBe(true);
    expect(isWaypointPhone("04-50-12-34-56")).toBe(true);
  });

  it("refuses free text, which is what an unchecked field collects", () => {
    expect(isWaypointPhone("call the refuge")).toBe(false);
    expect(isWaypointPhone("+33 4 50 12 34 56 (ask for Marie)")).toBe(false);
  });

  it("refuses punctuation that matches the shape and carries no number", () => {
    // A pattern cannot count, which is why there is a digit floor beside it.
    expect(isWaypointPhone("+")).toBe(false);
    expect(isWaypointPhone("+()-")).toBe(false);
    expect(isWaypointPhone("12")).toBe(false);
  });

  it("stops at the ceiling", () => {
    expect(isWaypointPhone(`+${"1".repeat(waypointDetailLimits.phone - 1)}`)).toBe(true);
    expect(isWaypointPhone(`+${"1".repeat(waypointDetailLimits.phone)}`)).toBe(false);
  });
});

describe("isWaypointEmail", () => {
  it("accepts an ordinary address", () => {
    expect(isWaypointEmail("contact@refuge-example.fr")).toBe(true);
    expect(isWaypointEmail("marie.dupont+resa@refuge.example.co.uk")).toBe(true);
  });

  it("refuses what the server's parser would refuse", () => {
    expect(isWaypointEmail("contact")).toBe(false);
    expect(isWaypointEmail("contact@")).toBe(false);
    expect(isWaypointEmail("contact@refuge")).toBe(false);
    expect(isWaypointEmail("contact refuge@example.fr")).toBe(false);
  });

  it("stops at the ceiling", () => {
    const domain = "@example.fr";
    const local = filled(waypointDetailLimits.email - domain.length);

    expect(isWaypointEmail(`${local}${domain}`)).toBe(true);
    expect(isWaypointEmail(`a${local}${domain}`)).toBe(false);
  });
});

describe("isWaypointPropertyKey", () => {
  it("accepts a lowercase slug, which is how a field lines up as a column", () => {
    expect(isWaypointPropertyKey("altitude")).toBe(true);
    expect(isWaypointPropertyKey("water-source")).toBe(true);
    expect(isWaypointPropertyKey("gr20-stage-3")).toBe(true);
  });

  it("refuses a spelling that cannot be read programmatically", () => {
    expect(isWaypointPropertyKey("Altitude")).toBe(false);
    expect(isWaypointPropertyKey("water source")).toBe(false);
    expect(isWaypointPropertyKey("water_source")).toBe(false);
    expect(isWaypointPropertyKey("-altitude")).toBe(false);
    expect(isWaypointPropertyKey("altitude-")).toBe(false);
    expect(isWaypointPropertyKey("")).toBe(false);
  });

  it("stops at the ceiling", () => {
    expect(isWaypointPropertyKey(filled(waypointDetailLimits.propertyKey))).toBe(true);
    expect(isWaypointPropertyKey(filled(waypointDetailLimits.propertyKey + 1))).toBe(false);
  });
});

describe("waypointPropertyKeyShape", () => {
  it("is the contract's pattern for a custom field's key, character for character", () => {
    expect(waypointPropertyKeyShape.source).toBe("^[a-z0-9]+(?:-[a-z0-9]+)*$");
  });

  it("is the shape the bus refuses a key by", () => {
    const busAccepts = (key: string): boolean =>
      waypointPropertySchema.safeParse({ format: null, key, label: "Altitude", value: "2764" })
        .success;

    for (const key of ["altitude", "gr20-stage-3", "Altitude", "water_source", "-altitude"]) {
      expect(waypointPropertyKeyShape.test(key), key).toBe(busAccepts(key));
    }
  });
});

/**
 * A format nothing checks is a hint: a field declared `distance` carrying "soon" reaches every
 * renderer, and each one quietly prints the text instead.
 */
describe("waypointPropertyValueMatchesFormat", () => {
  it("refuses a negative distance and a negative duration, and keeps a negative number", () => {
    // A place is no negative distance away and a stop lasts no negative time, so a value another
    // writer stored negative is refused where the form and the bus read it.
    expect(waypointPropertyValueMatchesFormat("-5", "distance")).toBe(false);
    expect(waypointPropertyValueMatchesFormat("-90", "duration")).toBe(false);
    expect(waypointPropertyValueMatchesFormat(" -0.5 ", "distance")).toBe(false);
    expect(waypointPropertyValueMatchesFormat("-1e3", "duration")).toBe(false);
    // Zero is no negative, whichever sign it is spelled with.
    expect(waypointPropertyValueMatchesFormat("0", "distance")).toBe(true);
    expect(waypointPropertyValueMatchesFormat("-0", "duration")).toBe(true);
    expect(waypointPropertyValueMatchesFormat("-273.15", "number")).toBe(true);
  });

  it("lets an empty value through whatever the format", () => {
    // Emptiness is how a field says it has no value yet; refusing it would make an author
    // choose the format last.
    expect(waypointPropertyValueMatchesFormat("", "number")).toBe(true);
    expect(waypointPropertyValueMatchesFormat("   ", "url")).toBe(true);
  });

  it("requires a finite number for the three numeric formats", () => {
    expect(waypointPropertyValueMatchesFormat("2764", "number")).toBe(true);
    expect(waypointPropertyValueMatchesFormat("12.5", "distance")).toBe(true);
    expect(waypointPropertyValueMatchesFormat("-3", "number")).toBe(true);

    expect(waypointPropertyValueMatchesFormat("soon", "duration")).toBe(false);
    expect(waypointPropertyValueMatchesFormat("2764 m", "number")).toBe(false);
    expect(waypointPropertyValueMatchesFormat("NaN", "number")).toBe(false);
    expect(waypointPropertyValueMatchesFormat("Infinity", "distance")).toBe(false);
  });

  it("refuses the other bases a number may be written in, which the API reads as no number", () => {
    expect(waypointPropertyValueMatchesFormat("0x1A", "distance")).toBe(false);
    expect(waypointPropertyValueMatchesFormat("0b11", "number")).toBe(false);
    expect(waypointPropertyValueMatchesFormat("0o17", "duration")).toBe(false);
  });

  it.each<[string, string, boolean]>([
    ["plain", "1200", true],
    ["signed", "-12.5", true],
    ["signed up", "+3", true],
    ["an exponent", "1e3", true],
    ["a hexadecimal float", "0x1p3", false],
    ["digit separators", "1_000", false],
    ["an infinity", "Infinity", false],
    ["a signed infinity", "-Infinity", false],
    ["not a number", "NaN", false],
    ["Arabic-Indic digits", "١٢", false],
    ["fullwidth digits", "１２", false],
    ["Devanagari digits", "१२", false],
  ])("reads %s (%j) by the base-ten grammar the API holds a number to", (_what, value, valid) => {
    // An optional sign, decimal digits, an optional fraction and an optional decimal exponent,
    // and nothing else: the spelling the API reads a number field by, whatever a runtime's own
    // number parser also takes. A digit is one of the ten ASCII digits.
    for (const format of ["number", "distance", "duration"] as const) {
      expect(waypointPropertyValueMatchesFormat(value, format), format).toBe(
        valid && !(format !== "number" && value.startsWith("-")),
      );
    }
  });

  it("accepts a sign, a bare decimal point on either side and an exponent", () => {
    for (const value of ["+2", "-3.5", ".5", "5.", "1e3", "2.5E-2"]) {
      expect(waypointPropertyValueMatchesFormat(value, "number"), value).toBe(true);
    }
    // Past what a double holds, which the API refuses as out of range.
    expect(waypointPropertyValueMatchesFormat("1e400", "number")).toBe(false);
  });

  it("requires a real instant for a date, in either spelling", () => {
    expect(waypointPropertyValueMatchesFormat("2026-06-15", "date")).toBe(true);
    expect(waypointPropertyValueMatchesFormat("2026-06-15T08:30:00Z", "date")).toBe(true);
    expect(waypointPropertyValueMatchesFormat("mi-juin", "date")).toBe(false);
  });

  it("refuses a calendar day that does not exist", () => {
    expect(waypointPropertyValueMatchesFormat("2026-99-99", "date")).toBe(false);
    expect(waypointPropertyValueMatchesFormat("2026-02-30", "date")).toBe(false);
    expect(waypointPropertyValueMatchesFormat("2026-00-10", "date")).toBe(false);
    expect(waypointPropertyValueMatchesFormat("2026-04-31", "date")).toBe(false);
    // The twenty-ninth of February exists in a leap year and in no other.
    expect(waypointPropertyValueMatchesFormat("2024-02-29", "date")).toBe(true);
    expect(waypointPropertyValueMatchesFormat("2026-02-29", "date")).toBe(false);
    expect(waypointPropertyValueMatchesFormat("2000-02-29", "date")).toBe(true);
    expect(waypointPropertyValueMatchesFormat("1900-02-29", "date")).toBe(false);
  });

  it("refuses what a JavaScript engine reads as a date and the contract does not", () => {
    // Each of these parses under `Date.parse` on one engine or another.
    for (const value of ["12", "Route 66", "March 7", "2026-06-15 08:30:00Z", "June 15, 2026"]) {
      expect(waypointPropertyValueMatchesFormat(value, "date"), value).toBe(false);
    }
  });

  it("holds an instant to RFC 3339: a T, the seconds, and an offset", () => {
    for (const value of [
      "2026-06-15T08:30:00+02:00",
      "2026-06-15T08:30:00.250Z",
      "2026-06-15T23:59:59-11:30",
    ]) {
      expect(waypointPropertyValueMatchesFormat(value, "date"), value).toBe(true);
    }

    for (const value of [
      "2026-06-15T08:30Z",
      "2026-06-15T08:30:00",
      "2026-06-15t08:30:00Z",
      "2026-06-15T24:00:00Z",
      "2026-06-15T08:60:00Z",
      "2026-06-15T08:30:60Z",
      "2026-06-31T08:30:00Z",
      "2026-06-15T08:30:00+24:00",
      "2026-06-15T08:30:00+02:60",
      "2026-06-15T08:30:00,5Z",
    ]) {
      expect(waypointPropertyValueMatchesFormat(value, "date"), value).toBe(false);
    }
  });

  it("requires an address a reader can safely tap for a url", () => {
    expect(waypointPropertyValueMatchesFormat("https://refuge-example.fr", "url")).toBe(true);
    expect(waypointPropertyValueMatchesFormat("javascript:alert(1)", "url")).toBe(false);
    expect(waypointPropertyValueMatchesFormat("refuge-example.fr", "url")).toBe(false);
  });

  it("accepts anything as text, which is the one open arm", () => {
    expect(waypointPropertyValueMatchesFormat("ouvert quand il fait beau", "text")).toBe(true);
  });
});

/**
 * The numbers themselves are the contract's, restated because a client holds them itself. This test
 * is the tripwire: changing one here without changing the contract's `maxLength` leaves a form that
 * accepts a save the API refuses.
 */
describe("waypointDetailLimits", () => {
  it("restates every ceiling the Go validators enforce", () => {
    expect(waypointDetailLimits).toStrictEqual({
      address: 200,
      amenities: 30,
      email: 200,
      linkLabel: 60,
      media: 10,
      openingHours: 300,
      phone: 40,
      photoCaption: 200,
      properties: 20,
      propertyKey: 40,
      propertyLabel: 60,
      propertyValue: 500,
      url: 500,
    });
  });
});
