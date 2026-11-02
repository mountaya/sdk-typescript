import { describe, expect, expectTypeOf, it } from "vitest";

import {
  everySectionEmpty,
  firstActiveSection,
  SEARCH_FILTERS,
  type SearchFilter,
  searchFilterTargets,
  sectionHasRows,
  sectionsForFilter,
} from "./filters.js";
import {
  SECTION_ORDER,
  type SearchRow,
  type SearchSection,
  type SearchSnapshot,
  type SearchTargetName,
} from "./types.js";

const row = (id: string): SearchRow => ({
  id,
  payload: { kind: "zone", zoneId: id },
  title: id,
});

const settled = (id: SearchTargetName, rows: number): SearchSection => ({
  id,
  results: Array.from({ length: rows }, (_, index) => row(`${id}-${index}`)),
  state: { kind: "settled" },
});

/** One section per branch, each settled with one row, in the order sections render. */
const everyBranch = SECTION_ORDER.map((id) => settled(id, 1));

const snapshot = (
  sections: SearchSection[],
  overrides: Partial<Omit<SearchSnapshot, "sections">> = {},
): SearchSnapshot => ({
  fallbackActive: false,
  isSearching: false,
  query: "col",
  roundsSettled: 1,
  sections,
  ...overrides,
});

describe("the result filters", () => {
  it("offers every filter once, with all first", () => {
    expect(SEARCH_FILTERS).toEqual(["all", "itineraries", "places", "zones"]);
    expectTypeOf<SearchFilter>().toEqualTypeOf<"all" | "itineraries" | "places" | "zones">();
  });

  it("names the branches each filter shows", () => {
    // Collections sit with itineraries because a collection is a bag of them; places, POIs and
    // named ways are separate services behind one idea of a place.
    expect(searchFilterTargets.itineraries).toEqual(["itineraries", "collections"]);
    expect(searchFilterTargets.places).toEqual(["places", "pois", "ways"]);
    expect(searchFilterTargets.zones).toEqual(["zones"]);
    expect([...searchFilterTargets.all].sort()).toEqual([...SECTION_ORDER].sort());
  });

  it("puts every branch under exactly one narrowing filter", () => {
    // A branch no narrowing filter names is a result a reader can only find under "all", and a
    // branch two filters name shows up twice as the reader steps through them.
    const narrowing = SEARCH_FILTERS.filter((filter) => filter !== "all").flatMap(
      (filter) => searchFilterTargets[filter],
    );

    expect([...narrowing].sort()).toEqual([...SECTION_ORDER].sort());
    expect(new Set(narrowing).size).toBe(narrowing.length);
  });
});

describe("sectionsForFilter", () => {
  it("shows every section under all, in the order given", () => {
    expect(sectionsForFilter(everyBranch, "all")).toEqual(everyBranch);
  });

  it("shows only the branches a narrowing filter names, in the order given", () => {
    const ids = (filter: SearchFilter) =>
      sectionsForFilter(everyBranch, filter).map((section) => section.id);

    expect(ids("itineraries")).toEqual(["itineraries", "collections"]);
    expect(ids("places")).toEqual(["ways", "places", "pois"]);
    expect(ids("zones")).toEqual(["zones"]);
  });

  it("shows nothing when the snapshot holds none of the filter's branches", () => {
    expect(sectionsForFilter([settled("zones", 2)], "places")).toEqual([]);
  });
});

describe("firstActiveSection", () => {
  it("picks the first section with rows, in section order", () => {
    const sections = [settled("itineraries", 0), settled("ways", 2), settled("places", 1)];

    expect(firstActiveSection(snapshot(sections))).toBe("ways");
  });

  it("counts a loading or failed section as active, so its state is shown", () => {
    const loading: SearchSection = { id: "places", results: [], state: { kind: "loading" } };
    const failed: SearchSection = {
      id: "pois",
      results: [],
      state: { kind: "error", message: "refused" },
    };

    expect(firstActiveSection(snapshot([settled("itineraries", 0), loading]))).toBe("places");
    expect(firstActiveSection(snapshot([settled("itineraries", 0), failed]))).toBe("pois");
  });

  it("has no active section when every one settled empty", () => {
    expect(firstActiveSection(snapshot([settled("itineraries", 0), settled("zones", 0)]))).toBe(
      null,
    );
  });
});

describe("everySectionEmpty", () => {
  const empty = [settled("itineraries", 0), settled("zones", 0)];

  it("is true once a finished round left every section settled with no rows", () => {
    expect(everySectionEmpty(snapshot(empty))).toBe(true);
  });

  it("waits for a round to finish, so a broadening search does not flash empty", () => {
    // Between a viewport round settling empty and the broader round reseeding to loading,
    // every section is settled and empty; the round count is what tells that frame apart.
    expect(everySectionEmpty(snapshot(empty, { roundsSettled: 0 }))).toBe(false);
    expect(everySectionEmpty(snapshot(empty, { isSearching: true }))).toBe(false);
  });

  it("is false while any section has rows, is loading or failed", () => {
    expect(everySectionEmpty(snapshot([...empty, settled("ways", 1)]))).toBe(false);
    expect(
      everySectionEmpty(
        snapshot([...empty, { id: "places", results: [], state: { kind: "loading" } }]),
      ),
    ).toBe(false);
    expect(
      everySectionEmpty(
        snapshot([...empty, { id: "pois", results: [], state: { kind: "error", message: "x" } }]),
      ),
    ).toBe(false);
  });
});

describe("sectionHasRows", () => {
  it("is true only for a section settled with at least one row", () => {
    expect(sectionHasRows(settled("ways", 1))).toBe(true);
    expect(sectionHasRows(settled("ways", 0))).toBe(false);
    expect(sectionHasRows({ id: "ways", results: [row("w")], state: { kind: "loading" } })).toBe(
      false,
    );
    expect(sectionHasRows(null)).toBe(false);
  });
});
