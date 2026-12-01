import { describe, expect, it } from "vite-plus/test";

import { countedFormOf, countedText, filledText } from "./wordForms.js";

describe("countedText", () => {
  const results = { one: "{count} result", other: "{count} results" } as const;

  it.each([
    ["one", 0, "0 result"],
    ["one", 1, "1 result"],
    ["other", 2, "2 results"],
  ] as const)("writes the %s form with the count %d in it", (category, count, text) => {
    expect(countedText(results, category, count, "en")).toBe(text);
  });

  it("writes the other form where the word states none for the category", () => {
    // CLDR's French names `many` for a million, a form no counted word of the table states.
    expect(countedText(results, "many", 1_000_000, "en")).toBe("1,000,000 results");
  });

  it("writes the count as its locale writes a number, never as digits assembled by hand", () => {
    // French groups thousands by a narrow no-break space, and Nepali writes Devanagari digits:
    // neither is in a string built from the count's own digits.
    expect(countedText(results, "other", 1234, "en")).toBe("1,234 results");
    expect(
      countedText({ one: "{count} résultat", other: "{count} résultats" }, "other", 1234, "fr"),
    ).toBe("1 234 résultats");
    expect(countedText(results, "other", 1531, "ne-NP")).toBe("१,५३१ results");
  });
});

describe("filledText", () => {
  it("writes the value in place of its placeholder", () => {
    expect(filledText("{elapsed} stop", "15 min")).toBe("15 min stop");
  });

  it("writes a value holding a replacement pattern as given", () => {
    expect(filledText("Open {hours}", "$& and $1")).toBe("Open $& and $1");
  });

  it("fills the first placeholder whatever it is named, and writes any after it as it stands", () => {
    // A host's own words name the placeholder as they please: the value is the element's, and
    // the first placeholder is where it goes.
    expect(filledText("Open {from} until {hours}", "8:00")).toBe("Open 8:00 until {hours}");
    expect(filledText("Cut-off {moment2}", "21:30")).toBe("Cut-off 21:30");
  });

  it("reads as a placeholder a name of ASCII letters and digits led by a letter alone", () => {
    expect(filledText("{2nd} or {} or {é} then {next}", "x")).toBe("{2nd} or {} or {é} then x");
  });
});

describe("countedFormOf", () => {
  it("names the one form for one in English, and for zero and one in French, by the count's sign", () => {
    expect([1, 0, 2, -1].map((count) => countedFormOf(count, "en"))).toEqual([
      "one",
      "other",
      "other",
      "other",
    ]);
    expect([1, 0, 2, -1].map((count) => countedFormOf(count, "fr"))).toEqual([
      "one",
      "one",
      "other",
      "other",
    ]);
  });

  it("reads a language the table does not hold by English's rule, so a few or a many form is never taken", () => {
    // Polish words state a `few` form CLDR names for two: a host's words reach none of it.
    const polish = {
      few: "{count} wyniki",
      many: "{count} wyników",
      one: "{count} wynik",
      other: "{count} wyniku",
    };

    expect(countedText(polish, countedFormOf(1, "pl"), 1, "pl")).toBe("1 wynik");
    expect(countedText(polish, countedFormOf(2, "pl"), 2, "pl")).toBe("2 wyniku");
    expect(countedText(polish, countedFormOf(5, "pl"), 5, "pl")).toBe("5 wyniku");
  });
});
