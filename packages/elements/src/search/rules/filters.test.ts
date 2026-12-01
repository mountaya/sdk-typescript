import { describe, expect, expectTypeOf, it } from "vite-plus/test";

import {
  everySectionEmpty,
  firstActiveSection,
  SEARCH_FILTERS,
  type SearchFilter,
  searchFilterTargets,
  searchListState,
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
    expect(ids("places")).toEqual(["places", "ways", "pois"]);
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

describe("searchListState", () => {
  const failed = (id: SearchTargetName): SearchSection => ({
    id,
    results: [],
    state: { kind: "error", message: `${id} failed` },
  });
  const loading = (id: SearchTargetName): SearchSection => ({
    id,
    results: [],
    state: { kind: "loading" },
  });
  const titles = (rows: readonly SearchRow[]) => rows.map(({ title }) => title);

  it("shows the rows of the sections the filter shows, and counts them once settled", () => {
    const shown = searchListState(
      snapshot([settled("itineraries", 2), settled("places", 1), settled("collections", 1)]),
      "itineraries",
    );

    expect(titles(shown.rows)).toEqual(["itineraries-0", "itineraries-1", "collections-0"]);
    expect(shown.status).toEqual({ count: 3, key: "resultCount" });
    expect(shown.nothingFound).toBe(false);
  });

  it("announces a failure under the filter before anything else, a line per failed branch", () => {
    const shown = searchListState(
      snapshot([failed("itineraries"), settled("places", 1), failed("zones")]),
      "all",
    );

    expect(shown.failed.map(({ id }) => id)).toEqual(["itineraries", "zones"]);
    expect(shown.status).toEqual({ key: "error" });
    expect(shown.nothingFound).toBe(false);
  });

  it("says nothing was found only once a round settled with no row and no failure under it", () => {
    const round = snapshot([settled("places", 0), failed("zones")]);

    expect(searchListState(round, "all").nothingFound).toBe(false);
    expect(searchListState(round, "places")).toMatchObject({
      failed: [],
      nothingFound: true,
      status: { key: "emptyTitle" },
    });
    // No round counted yet, or one in flight: a broadening round's first half lands here.
    expect(
      searchListState(snapshot([settled("places", 0)], { roundsSettled: 0 }), "all").nothingFound,
    ).toBe(false);
    expect(
      searchListState(snapshot([loading("places")], { isSearching: true }), "all").nothingFound,
    ).toBe(false);
  });

  it("announces nothing while a round is in flight with no failure, rows it keeps included", () => {
    const shown = searchListState(
      snapshot([settled("itineraries", 1), loading("zones")], { isSearching: true }),
      "all",
    );

    expect(titles(shown.rows)).toEqual(["itineraries-0"]);
    expect(shown.status).toBeNull();
  });

  it("notes a fall back from the visible area whatever else it says", () => {
    expect(
      searchListState(snapshot([settled("zones", 0)], { fallbackActive: true }), "all"),
    ).toMatchObject({ fallbackNote: true, nothingFound: true, status: { key: "emptyTitle" } });
    expect(searchListState(snapshot([settled("zones", 1)]), "all").fallbackNote).toBe(false);
  });
});
