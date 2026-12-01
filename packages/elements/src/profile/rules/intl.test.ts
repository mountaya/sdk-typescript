import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  clearIntlCache,
  dateTimeFormat,
  displayNames,
  numberFormat,
  relativeTimeFormat,
} from "./intl.js";

/**
 * The formatter cache every package of this family formats through.
 *
 * Two different rules live here and they fail in opposite directions. **Identity** is the one
 * the cache exists for: a formatter constructed per readout is constructed once per pointer move
 * and once per row of a dragging list, which is a performance defect nothing reports. **Key
 * separation** is the one a cache introduces: two callers that should get different formatters
 * and get the same one produce a WRONG string, silently, in a locale nobody on the team reads.
 * A memo keyed loosely enough does exactly that.
 *
 * `geo.format.locale-services` proves the OUTPUT against the contract's golden file. What is
 * here is the reasoning a fixture cannot carry: that the same request is the same object, that
 * a different one is not, and that the bound holds.
 */

// The cache is module state, so a suite that left it full would hand the next test a hit where
// it expected a construction. Cleared after each, never before: a test that needs an empty
// cache says so by being the one that cleared it.
afterEach(clearIntlCache);

describe("the formatter cache", () => {
  it("hands the same request the same object", () => {
    clearIntlCache();

    // The whole point. Constructing an `Intl.*Format` resolves a locale, loads its data and
    // builds a pattern, and these run on a scrub: once per readout, per pointer move, per row
    // of a list re-rendering on every frame of a drag.
    expect(numberFormat("en-US")).toBe(numberFormat("en-US"));
    expect(dateTimeFormat("en-US", { month: "long" })).toBe(
      dateTimeFormat("en-US", { month: "long" }),
    );
  });

  it("treats an omitted options object and an empty one as the same request", () => {
    clearIntlCache();

    // The default is `{}` and it is keyed as `{}`, so a caller that passes nothing and one that
    // passes an empty object share an entry rather than holding two identical formatters.
    expect(numberFormat("fr-FR")).toBe(numberFormat("fr-FR", {}));
  });

  it("tells two locales apart", () => {
    clearIntlCache();

    expect(numberFormat("en-US")).not.toBe(numberFormat("fr-FR"));
    expect(numberFormat("en-US").format(1234.5)).not.toBe(numberFormat("fr-FR").format(1234.5));
  });

  it("tells two option shapes apart", () => {
    clearIntlCache();

    // The failure a loose key produces: one formatter answering for two option shapes, so a
    // caller asking for one fraction digit gets the other caller's three.
    const one = numberFormat("en-US", { maximumFractionDigits: 1 });
    const three = numberFormat("en-US", { maximumFractionDigits: 3 });

    expect(one).not.toBe(three);
    expect(one.format(1.2345)).toBe("1.2");
    expect(three.format(1.2345)).toBe("1.235");
  });

  it("keeps a time zone in the key, which is the option a studio varies per itinerary", () => {
    clearIntlCache();

    const utc = dateTimeFormat("en-US", { hour: "2-digit", timeZone: "UTC" });
    const paris = dateTimeFormat("en-US", { hour: "2-digit", timeZone: "Europe/Paris" });

    expect(utc).not.toBe(paris);
    expect(utc?.format(new Date("2026-03-14T12:00:00Z"))).not.toBe(
      paris?.format(new Date("2026-03-14T12:00:00Z")),
    );
  });

  it("never lets two KINDS collide on one entry", () => {
    clearIntlCache();

    // One map holds four unrelated formatter types, and the cast on the way out is safe only
    // because each caller prefixes its own kind. Without the prefix, `numberFormat("en")` and
    // `dateTimeFormat("en")` would key identically and the second caller would receive the
    // first's object, and then call `.format(date)` on a number formatter.
    const number = numberFormat("en-US");
    const dateTime = dateTimeFormat("en-US");
    const relative = relativeTimeFormat("en-US");
    const names = displayNames("en-US", { type: "region" });

    const distinct = new Set([number, dateTime, relative, names]);

    expect(distinct.size).toBe(4);
    expect(number).toBeInstanceOf(Intl.NumberFormat);
    expect(dateTime).toBeInstanceOf(Intl.DateTimeFormat);
    expect(relative).toBeInstanceOf(Intl.RelativeTimeFormat);
    expect(names).toBeInstanceOf(Intl.DisplayNames);
  });

  it("is BOUNDED, so a caller varying options per render cannot leak without limit", () => {
    clearIntlCache();

    // A cache keyed on a locale and an options object is keyed on something a caller can vary
    // without limit (a per-itinerary time zone, a per-row fraction digit count), so an
    // unbounded map in a long-lived studio session is a leak with no ceiling.
    //
    // The bound is asserted by its OBSERVABLE consequence rather than by reading the cap: past
    // some number of distinct requests an early entry stops being held, which is exactly the
    // eviction. A test naming the cap would be a second copy of it.
    const first = numberFormat("en-US", { maximumFractionDigits: 0, minimumIntegerDigits: 1 });

    // Distinct on BOTH axes so the requests are distinct keys rather than distinct spellings of
    // one: a cache keyed on the serialized options would otherwise see twenty requests repeated.
    for (let integers = 1; integers <= 10; integers += 1) {
      for (let fraction = 0; fraction <= 20; fraction += 1) {
        numberFormat("en-US", {
          maximumFractionDigits: fraction,
          minimumIntegerDigits: integers,
        });
      }
    }

    expect(numberFormat("en-US", { maximumFractionDigits: 0, minimumIntegerDigits: 1 })).not.toBe(
      first,
    );
  });

  it("still answers correctly after an eviction", () => {
    clearIntlCache();

    // The eviction is the crudest one that works (full at the cap, clear, refill), so the
    // property that matters is that a miss RECONSTRUCTS rather than returning nothing. A cache
    // that cleared and then answered `undefined` would throw at the call site, one frame into a
    // long session, with a stack pointing at the formatter rather than at the cache.
    const before = numberFormat("de-DE").format(1234.5);

    clearIntlCache();

    expect(numberFormat("de-DE").format(1234.5)).toBe(before);
  });
});

describe("a date", () => {
  const instant = new Date("2026-03-14T00:00:00Z");

  it("is written in the Gregorian calendar whatever calendar the locale keeps", () => {
    // Thai keeps the Buddhist calendar, whose year is 2569: a date every SDK writes alike carries
    // the Christian era's year, which is the one calendar each platform's locale services write.
    expect(dateTimeFormat("th-TH", { dateStyle: "long", timeZone: "UTC" })?.format(instant)).toBe(
      "14 มีนาคม ค.ศ. 2026",
    );
  });

  it("reads no calendar the tag or the options name", () => {
    const gregorian = "14 มีนาคม ค.ศ. 2026";

    expect(
      dateTimeFormat("th-TH-u-ca-buddhist", { dateStyle: "long", timeZone: "UTC" })?.format(
        instant,
      ),
    ).toBe(gregorian);
    expect(
      dateTimeFormat("th-TH", { calendar: "buddhist", dateStyle: "long", timeZone: "UTC" })?.format(
        instant,
      ),
    ).toBe(gregorian);
  });

  it("is the locale's own at the length asked for", () => {
    expect(dateTimeFormat("en-US", { dateStyle: "short", timeZone: "UTC" })?.format(instant)).toBe(
      "3/14/26",
    );
    expect(dateTimeFormat("fr-FR", { dateStyle: "long", timeZone: "UTC" })?.format(instant)).toBe(
      "14 mars 2026",
    );
  });

  it("is not written in a zone the runtime's zone data lacks", () => {
    // `Intl` throws a RangeError out of whichever render formats first; a zone no data holds
    // writes no date instead, and a caller states the absence.
    expect(
      dateTimeFormat("en-US", { dateStyle: "long", timeZone: "Mars/Olympus_Mons" }),
    ).toBeNull();
    expect(dateTimeFormat("en-US", { dateStyle: "long", timeZone: "" })).toBeNull();
    expect(dateTimeFormat("en-US", { dateStyle: "long", timeZone: "Europe/Paris" })).not.toBeNull();
  });

  it("still refuses options Intl refuses, which are the caller's own mistake", () => {
    // A date style and a field of its own are two answers to one question.
    expect(() =>
      dateTimeFormat("en", { dateStyle: "long", timeZone: "UTC", year: "numeric" }),
    ).toThrow(TypeError);
  });
});

describe("a language tag Intl refuses", () => {
  it("is read as the tag it spells where it is the POSIX form of one", () => {
    // What an environment variable and some stored preferences hold: an underscore where
    // BCP 47 writes a hyphen. Handed over as it is, the constructor throws a RangeError out
    // of whichever render formats first.
    expect(numberFormat("fr_CA").resolvedOptions().locale).toBe("fr-CA");
    expect(numberFormat("fr_CA").format(1234.5)).toBe(numberFormat("fr-CA").format(1234.5));
    expect(dateTimeFormat("de_DE", { month: "long", timeZone: "UTC" })?.format(0)).toBe("Januar");
    expect(relativeTimeFormat("fr_FR").format(-1, "day")).toBe(
      relativeTimeFormat("fr-FR").format(-1, "day"),
    );
    expect(displayNames("fr_FR", { type: "region" }).of("CH")).toBe("Suisse");
  });

  it("is read as English where it spells no tag at all", () => {
    for (const refused of ["", "not a tag", "en-", "--", "x"]) {
      expect(numberFormat(refused).format(1234.5)).toBe("1,234.5");
      expect(dateTimeFormat(refused, { month: "long", timeZone: "UTC" })?.format(0)).toBe(
        "January",
      );
      expect(displayNames(refused, { type: "region" }).of("CH")).toBe("Switzerland");
    }
  });

  it("still refuses an option Intl refuses, which is the caller's own mistake", () => {
    expect(() => numberFormat("en", { style: "unit", unit: "furlong" })).toThrow(RangeError);
  });

  it("keeps a refused tag on its own cache entry, so the request stays one object", () => {
    clearIntlCache();

    expect(numberFormat("fr_CA")).toBe(numberFormat("fr_CA"));
  });
});

describe("clearIntlCache", () => {
  it("empties the cache rather than resetting one kind of it", () => {
    clearIntlCache();

    const kinds = [
      numberFormat("en-US"),
      dateTimeFormat("en-US"),
      relativeTimeFormat("en-US"),
      displayNames("en-US", { type: "region" }),
    ];

    clearIntlCache();

    // Published for one reader, a suite asserting that a formatter is constructed once, which
    // cannot observe that without a way to start from empty. It is that reader's only tool, so
    // a clear that missed a kind would make every identity assertion in this file depend on
    // which test ran first.
    expect(numberFormat("en-US")).not.toBe(kinds[0]);
    expect(dateTimeFormat("en-US")).not.toBe(kinds[1]);
    expect(relativeTimeFormat("en-US")).not.toBe(kinds[2]);
    expect(displayNames("en-US", { type: "region" })).not.toBe(kinds[3]);
  });
});
