/**
 * What a search surface shows: the result filters a reader chooses between, the sections each
 * filter shows, and the section-state rules a surface branches its layout on.
 *
 * Every rule here is a decision a result list makes, whatever draws it. Written beside the
 * renderer, each would be restated by the next surface (a studio's tabbed list, a command
 * palette, another language's SDK) and would drift from the first one's answer the day either
 * grew a branch.
 */

import {
  SECTION_ORDER,
  type SearchRow,
  type SearchSection,
  type SearchSnapshot,
  type SearchTargetName,
} from "./types.js";

/**
 * SEARCH_FILTERS lists the filters a reader puts on a result list, in the order a surface offers
 * them: everything first, then one filter per kind of thing a reader looks for.
 *
 * Fewer filters than branches: the branches are the API's decomposition (places, POIs and named
 * ways are separate services), and none of that is a distinction someone looking for a hut
 * makes.
 */
export const SEARCH_FILTERS = ["all", "itineraries", "places", "zones"] as const;

/** SearchFilter is one of {@link SEARCH_FILTERS}: which part of the results a reader asked for. */
export type SearchFilter = (typeof SEARCH_FILTERS)[number];

/**
 * searchFilterTargets names the search branches each filter shows.
 *
 * `all` shows every branch. Each narrowing filter shows the branches its reader means by it:
 * collections sit with itineraries, because a collection is a bag of them, and places, POIs and
 * named ways are one idea of a place. Every branch sits under exactly one narrowing filter, so
 * stepping through them shows each result once.
 */
export const searchFilterTargets: Readonly<Record<SearchFilter, readonly SearchTargetName[]>> = {
  all: SECTION_ORDER,
  itineraries: ["itineraries", "collections"],
  places: ["places", "pois", "ways"],
  zones: ["zones"],
};

/**
 * sectionsForFilter returns the sections a filter shows, in the order they are given.
 *
 * The order is the caller's, so a list that renders sections in {@link SECTION_ORDER} keeps it
 * under every filter, and a filter showing no branch the list holds answers an empty list.
 */
export const sectionsForFilter = (
  sections: readonly SearchSection[],
  filter: SearchFilter,
): SearchSection[] => {
  const shown = searchFilterTargets[filter];

  return sections.filter((section) => shown.includes(section.id));
};

/**
 * firstActiveSection returns the first section that has something to show (rows, a load in
 * flight, or a failure to report), in the snapshot's order, or null when every section settled
 * empty.
 *
 * A loading or failed section counts as active because its state is what a reader should see:
 * a tabbed list opens on it rather than on a later section's rows. Null is the signal to show
 * the whole search's empty state instead of a tab.
 */
export const firstActiveSection = (
  snapshot: Pick<SearchSnapshot, "sections">,
): SearchTargetName | null => {
  for (const section of snapshot.sections) {
    if (section.state.kind === "loading" || section.state.kind === "error") {
      return section.id;
    }

    if (section.state.kind === "settled" && section.results.length > 0) {
      return section.id;
    }
  }

  return null;
};

/**
 * everySectionEmpty is whether the search is at rest with nothing to show anywhere: no round in
 * flight, at least one round finished, and every section settled with no rows.
 *
 * The finished-round condition is the one that is not obvious. A viewport-restricted search
 * that finds nothing broadens and asks again, and between the first round settling empty and
 * the broader round reseeding its sections to loading there is a moment where every section is
 * settled and empty. `roundsSettled` rises only when a round finishes, so a surface branching on
 * this does not flash its empty state and take it back.
 */
export const everySectionEmpty = (
  snapshot: Pick<SearchSnapshot, "isSearching" | "roundsSettled" | "sections">,
): boolean =>
  !snapshot.isSearching &&
  snapshot.roundsSettled > 0 &&
  snapshot.sections.every(
    (section) => section.state.kind === "settled" && section.results.length === 0,
  );

/**
 * FailedSearchSection is a section whose branch failed, with what the failure said: the line a
 * result list gives it, beside a retry.
 */
export type FailedSearchSection = SearchSection & {
  readonly state: Extract<SearchSection["state"], { readonly kind: "error" }>;
};

/**
 * SearchListStatus is what a result list's status line announces, by the key of the words it reads
 * in the `search` section: that a branch failed, that nothing was found, or how many results it
 * shows.
 */
export type SearchListStatus =
  | { readonly key: "emptyTitle" | "error" }
  | { readonly count: number; readonly key: "resultCount" };

/**
 * SearchListState is what a result list shows of a snapshot under a filter, before any of it is
 * worded or drawn.
 */
export interface SearchListState {
  /** The sections under the filter whose branch failed, in the order they render, each a line. */
  readonly failed: readonly FailedSearchSection[];
  /** Whether the list notes that the round fell back from the visible area to everywhere. */
  readonly fallbackNote: boolean;
  /** Whether the list says nothing was found. */
  readonly nothingFound: boolean;
  /** The rows under the filter, in the order their sections render. */
  readonly rows: readonly SearchRow[];
  /** What the status line announces, or null where it announces nothing. */
  readonly status: SearchListStatus | null;
}

/** isFailed narrows a section to one whose branch failed. */
const isFailed = (section: SearchSection): section is FailedSearchSection =>
  section.state.kind === "error";

/**
 * searchListState is what a result list shows of a snapshot under a filter.
 *
 * Its rows are those of the sections the filter shows, in the order they render, and each of those
 * sections whose branch failed has a line of its own, which a list offers a retry beside. It says
 * nothing was found only once a round has settled with none in flight, no row under the filter and
 * no failed branch under it: a failure is not an empty answer, and a round broadening from the
 * visible area is still in flight. It notes a fall back from the visible area whenever the round
 * fell back. Its status line announces the failure, else the emptiness, else, once no round is in
 * flight, how many rows it shows, and nothing while a round runs with no failure to announce.
 *
 * @param snapshot The search as the list shows it.
 * @param filter The filter the reader put on the list.
 * @returns What the list shows.
 */
export const searchListState = (
  snapshot: SearchSnapshot,
  filter: SearchFilter,
): SearchListState => {
  const shown = sectionsForFilter(snapshot.sections, filter);
  const rows = shown.flatMap((section) => section.results);
  const failed = shown.filter(isFailed);
  const nothingFound =
    snapshot.roundsSettled > 0 && !snapshot.isSearching && rows.length === 0 && failed.length === 0;
  const counted = rows.length > 0 && !snapshot.isSearching;

  return {
    failed,
    fallbackNote: snapshot.fallbackActive,
    nothingFound,
    rows,
    status:
      failed.length > 0
        ? { key: "error" }
        : nothingFound
          ? { key: "emptyTitle" }
          : counted
            ? { count: rows.length, key: "resultCount" }
            : null,
  };
};

/**
 * sectionHasRows is whether a section settled with at least one row: false for a missing
 * section, one still loading and one that failed, whatever rows it held before.
 *
 * It is the gate for anything that acts on results rather than on a search, such as narrowing
 * the search to the visible area: a control offered before there are rows to narrow acts on
 * nothing.
 */
export const sectionHasRows = (section: SearchSection | null): boolean =>
  section?.state.kind === "settled" && section.results.length > 0;
