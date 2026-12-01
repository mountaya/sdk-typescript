import { expect, test } from "vite-plus/test";

import { type SearchOwed, shownSearchSnapshot, unansweredSearchSnapshot } from "./shown.js";
import type { SearchSnapshot } from "./types.js";

/** The engine's snapshot of a settled round of `query`, with one row in its first section. */
const answered = (query: string): SearchSnapshot => ({
  fallbackActive: false,
  isSearching: false,
  query,
  roundsSettled: 1,
  sections: [
    {
      id: "itineraries",
      results: [
        {
          id: "itinerary:1",
          payload: { itineraryId: "1", kind: "itinerary" },
          title: "Aiguillette des Posettes",
        },
      ],
      state: { kind: "settled" },
    },
    { id: "zones", results: [], state: { kind: "settled" } },
  ],
});

test("a query a live search owes a round reads as the skeleton of that round", () => {
  expect(
    unansweredSearchSnapshot("  zermatt ", { live: true, targets: ["itineraries", "zones"] }),
  ).toEqual({
    fallbackActive: false,
    isSearching: true,
    query: "zermatt",
    roundsSettled: 0,
    sections: [
      { id: "itineraries", results: [], state: { kind: "loading" } },
      { id: "zones", results: [], state: { kind: "loading" } },
    ],
  });
});

test("a branch listed twice reads as one section, in the place it is first listed", () => {
  // The round the query is owed asks the branch once, so the skeleton shown until it is asked
  // holds the sections that round renders.
  const owed: SearchOwed = { live: true, targets: ["zones", "itineraries", "zones"] };

  expect(unansweredSearchSnapshot("mont", owed).sections.map((section) => section.id)).toEqual([
    "zones",
    "itineraries",
  ]);
});

test("a blank query, or one with no transport to ask it through, owes no round", () => {
  const settledEmpty = {
    fallbackActive: false,
    isSearching: false,
    roundsSettled: 0,
    sections: [{ id: "zones", results: [], state: { kind: "settled" } }],
  };

  expect(unansweredSearchSnapshot("   ", { live: true, targets: ["zones"] })).toEqual({
    ...settledEmpty,
    query: "",
  });
  expect(unansweredSearchSnapshot("zermatt", { live: false, targets: ["zones"] })).toEqual({
    ...settledEmpty,
    query: "zermatt",
  });
});

test("the engine's snapshot is shown where it names the query in the box, trimmed", () => {
  const engine = answered("chamonix");
  const unanswered = unansweredSearchSnapshot("chamonix ", {
    live: true,
    targets: ["itineraries", "zones"],
  });

  expect(shownSearchSnapshot(engine, "chamonix ", unanswered)).toBe(engine);
});

test("rows answering another query are never shown under the one in the box", () => {
  // The query the typing pause last settled, or a round of an earlier one that landed inside the
  // pause: either way its rows answer a question nobody is asking now.
  const unanswered = unansweredSearchSnapshot("zermatt", {
    live: true,
    targets: ["itineraries", "zones"],
  });

  expect(shownSearchSnapshot(answered("chamonix"), "zermatt", unanswered)).toBe(unanswered);
});
