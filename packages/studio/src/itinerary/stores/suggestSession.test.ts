import { describe, expect, test } from "vite-plus/test";
import { createStore } from "zustand/vanilla";

import { SUGGESTION_MAX_KEPT, type SuggestionCandidate } from "../rules/suggest.js";
import {
  createSuggestSessionSlice,
  type SuggestSessionSliceActions,
  type SuggestSessionSliceState,
  suggestSessionInitialState,
} from "./suggestSession.js";

/**
 * The suggest session slice composed alone: what an open seeds, what a batch of candidates does
 * to the selection, the cap on kept candidates, and that nothing is written while no session is
 * open. `sessionIdentity.test.ts` holds the identities a session and its draft are told apart by.
 */

const suggestStore = () =>
  createStore<SuggestSessionSliceActions & SuggestSessionSliceState>()((...args) => ({
    ...suggestSessionInitialState,
    ...createSuggestSessionSlice(...args),
  }));

/** batchCandidate builds one candidate of a batch, told apart by its seed. */
const batchCandidate = (seed: number, kept = false): SuggestionCandidate => ({
  analysis: {
    slopeInfo: [],
    speedInfo: [],
    surfaceInfo: [],
    trailDifficultyInfo: [],
    wayTypeInfo: [],
  },
  ascentMeters: 0,
  color: "#fa5252",
  descentMeters: 0,
  distanceMeters: 10_000 + seed,
  durationSeconds: 0,
  elevation: {
    altitudeMax: 0,
    altitudeMin: 0,
    ascent: 0,
    descent: 0,
    gradientMax: 0,
    gradientMin: 0,
  },
  geometry: {
    coordinates: [
      [6, 45],
      [6.1, 45.1],
    ],
    type: "LineString",
  },
  kept,
  seed,
  summary: `Candidate ${seed}`,
});

/** A store with an open session holding a batch of the seeds given, none kept. */
const storeWithBatch = (...seeds: number[]) => {
  const store = suggestStore();
  store.getState().openSuggest();
  store.getState().setSuggestionCandidates(
    seeds.map((seed) => batchCandidate(seed)),
    seeds,
  );

  return store;
};

/** The seeds of the candidates the session keeps, in batch order. */
const keptSeeds = (store: ReturnType<typeof suggestStore>): number[] =>
  (store.getState().suggestSession?.candidates ?? [])
    .filter((candidate) => candidate.kept)
    .map((candidate) => candidate.seed);

describe("openSuggest", () => {
  test("seeds a loop of ten kilometers, private, with nothing generated and the start being picked", () => {
    const store = suggestStore();

    store.getState().openSuggest();

    expect(store.getState().suggestSession).toEqual({
      activityId: null,
      agentSelected: false,
      ascentMeters: null,
      candidates: [],
      collectionIds: [],
      distanceMeters: 10_000,
      draft: null,
      draftId: null,
      end: null,
      exhausted: false,
      isPrivate: true,
      name: "",
      organizationId: null,
      picking: "start",
      routeType: "loop",
      seenSeeds: [],
      selectedSeed: null,
      sessionId: expect.any(Number),
      speedKmh: null,
      start: null,
      status: { kind: "idle" },
      targetSegmentId: null,
    });
  });

  test("arms the start pick when no option, or an undefined one, says otherwise", () => {
    const store = suggestStore();

    store.getState().openSuggest({});
    expect(store.getState().suggestSession?.picking).toBe("start");

    store.getState().openSuggest({ picking: undefined });
    expect(store.getState().suggestSession?.picking).toBe("start");
  });

  test("an explicit null opens with no pick armed, and an explicit end arms the end", () => {
    const store = suggestStore();

    store.getState().openSuggest({ picking: null });
    expect(store.getState().suggestSession?.picking).toBeNull();

    store.getState().openSuggest({ picking: "end" });
    expect(store.getState().suggestSession?.picking).toBe("end");
  });

  test("over an open session, starts again from the seed under another identity", () => {
    const store = storeWithBatch(1, 2);
    store.getState().setSuggestName("Morning loop");
    store.getState().setSuggestStart([6, 45]);
    const first = store.getState().suggestSession;

    store.getState().openSuggest();

    const second = store.getState().suggestSession;
    expect(second?.candidates).toEqual([]);
    expect(second?.name).toBe("");
    expect(second?.start).toBeNull();
    expect(second?.sessionId).not.toBe(first?.sessionId);
  });
});

describe("closeSuggest", () => {
  test("drops the whole session, its batch and its draft", () => {
    const store = storeWithBatch(1, 2);

    store.getState().closeSuggest();

    expect(store.getState().suggestSession).toBeNull();
  });
});

describe("a setter of the open session", () => {
  test("writes its own member and keeps every other one", () => {
    const store = suggestStore();
    store.getState().openSuggest();
    const opened = store.getState().suggestSession;

    store.getState().setSuggestActivity("activity-9");
    store.getState().setSuggestAgentSelected(true);
    store.getState().setSuggestAscent(800);
    store.getState().setSuggestCollections(["col-1"]);
    store.getState().setSuggestDistance(25_000);
    store.getState().setSuggestEnd([6.2, 45.2]);
    store.getState().setSuggestName("Morning loop");
    store.getState().setSuggestOrganization("org-1");
    store.getState().setSuggestPicking("end");
    store.getState().setSuggestPrivate(false);
    store.getState().setSuggestRouteType("point_to_point");
    store.getState().setSuggestSpeed(4.5);
    store.getState().setSuggestStart([6, 45]);
    store.getState().setSuggestTargetSegment("seg-a");
    store.getState().setSuggestionStatus({ kind: "generating" });

    expect(store.getState().suggestSession).toEqual({
      ...opened,
      activityId: "activity-9",
      agentSelected: true,
      ascentMeters: 800,
      collectionIds: ["col-1"],
      distanceMeters: 25_000,
      end: [6.2, 45.2],
      isPrivate: false,
      name: "Morning loop",
      organizationId: "org-1",
      picking: "end",
      routeType: "point_to_point",
      speedKmh: 4.5,
      start: [6, 45],
      status: { kind: "generating" },
      targetSegmentId: "seg-a",
    });
  });
});

describe("with no session open", () => {
  test("every setter writes nothing, and no session appears", () => {
    const store = suggestStore();
    const actions = store.getState();

    actions.selectSuggestionCandidate(1);
    actions.setSuggestActivity("activity-9");
    actions.setSuggestAgentSelected(true);
    actions.setSuggestAscent(800);
    actions.setSuggestCollections(["col-1"]);
    actions.setSuggestDistance(25_000);
    actions.setSuggestDraft(null);
    actions.setSuggestEnd([6.2, 45.2]);
    actions.setSuggestName("Morning loop");
    actions.setSuggestOrganization("org-1");
    actions.setSuggestPicking("end");
    actions.setSuggestPrivate(false);
    actions.setSuggestRouteType("point_to_point");
    actions.setSuggestSpeed(4.5);
    actions.setSuggestStart([6, 45]);
    actions.setSuggestTargetSegment("seg-a");
    actions.setSuggestionCandidates([batchCandidate(1)], [1], true);
    actions.setSuggestionStatus({ kind: "generating" });
    actions.toggleSuggestionKeep(1);

    expect(store.getState().suggestSession).toBeNull();
  });
});

describe("setSuggestionCandidates", () => {
  test("stores the batch and the seeds seen, and reads an unstated exhaustion as false", () => {
    const store = suggestStore();
    store.getState().openSuggest();
    const batch = [batchCandidate(1), batchCandidate(2)];

    store.getState().setSuggestionCandidates(batch, [1, 2, 3]);

    expect(store.getState().suggestSession?.candidates).toBe(batch);
    expect(store.getState().suggestSession?.seenSeeds).toEqual([1, 2, 3]);
    expect(store.getState().suggestSession?.exhausted).toBe(false);
  });

  test("a batch that says the seeds ran out is exhausted, and the next one that does not is not", () => {
    const store = suggestStore();
    store.getState().openSuggest();

    store.getState().setSuggestionCandidates([batchCandidate(1)], [1], true);
    expect(store.getState().suggestSession?.exhausted).toBe(true);

    store.getState().setSuggestionCandidates([batchCandidate(2)], [1, 2]);
    expect(store.getState().suggestSession?.exhausted).toBe(false);
  });

  test("keeps the selection while the new batch still holds its candidate", () => {
    const store = storeWithBatch(1, 2);
    store.getState().selectSuggestionCandidate(2);

    store.getState().setSuggestionCandidates([batchCandidate(2), batchCandidate(3)], [1, 2, 3]);

    expect(store.getState().suggestSession?.selectedSeed).toBe(2);
  });

  test("drops a selection the new batch no longer holds, and an empty batch drops any", () => {
    const store = storeWithBatch(1, 2);
    store.getState().selectSuggestionCandidate(1);

    store.getState().setSuggestionCandidates([batchCandidate(2), batchCandidate(3)], [1, 2, 3]);

    expect(store.getState().suggestSession?.selectedSeed).toBeNull();

    store.getState().selectSuggestionCandidate(2);
    store.getState().setSuggestionCandidates([], [1, 2, 3]);

    expect(store.getState().suggestSession?.selectedSeed).toBeNull();
  });

  test("a selection of seed zero is a selection: it is kept while its candidate stays", () => {
    const store = storeWithBatch(0, 1);
    store.getState().selectSuggestionCandidate(0);

    store.getState().setSuggestionCandidates([batchCandidate(0)], [0, 1]);

    expect(store.getState().suggestSession?.selectedSeed).toBe(0);
  });
});

describe("selectSuggestionCandidate", () => {
  test("stores the seed it is given, a seed no candidate carries included, and a null clears it", () => {
    const store = storeWithBatch(1, 2);

    store.getState().selectSuggestionCandidate(2);
    expect(store.getState().suggestSession?.selectedSeed).toBe(2);

    // The slot is the reader's click, held as given: what it selects is read against the batch.
    store.getState().selectSuggestionCandidate(9);
    expect(store.getState().suggestSession?.selectedSeed).toBe(9);

    store.getState().selectSuggestionCandidate(null);
    expect(store.getState().suggestSession?.selectedSeed).toBeNull();
  });
});

describe("toggleSuggestionKeep", () => {
  test("keeps a candidate, and a second toggle lets it go", () => {
    const store = storeWithBatch(1, 2);

    store.getState().toggleSuggestionKeep(2);
    expect(keptSeeds(store)).toEqual([2]);

    store.getState().toggleSuggestionKeep(2);
    expect(keptSeeds(store)).toEqual([]);
  });

  test("a seed no candidate carries keeps nothing and leaves the session it held", () => {
    const store = storeWithBatch(1, 2);
    const before = store.getState().suggestSession;

    store.getState().toggleSuggestionKeep(9);

    expect(store.getState().suggestSession).toBe(before);
  });

  test("at the cap, one more candidate is not kept", () => {
    const store = storeWithBatch(1, 2, 3, 4);
    for (const seed of [1, 2, 3]) {
      store.getState().toggleSuggestionKeep(seed);
    }
    const atCap = store.getState().suggestSession;

    store.getState().toggleSuggestionKeep(4);

    expect(SUGGESTION_MAX_KEPT).toBe(3);
    expect(keptSeeds(store)).toEqual([1, 2, 3]);
    expect(store.getState().suggestSession).toBe(atCap);
  });

  test("at the cap, a kept candidate is still let go, which frees a place", () => {
    const store = storeWithBatch(1, 2, 3, 4);
    for (const seed of [1, 2, 3]) {
      store.getState().toggleSuggestionKeep(seed);
    }

    store.getState().toggleSuggestionKeep(2);
    expect(keptSeeds(store)).toEqual([1, 3]);

    store.getState().toggleSuggestionKeep(4);
    expect(keptSeeds(store)).toEqual([1, 3, 4]);
  });

  test("leaves every other candidate the object it was", () => {
    const store = storeWithBatch(1, 2);
    const [first] = store.getState().suggestSession?.candidates ?? [];

    store.getState().toggleSuggestionKeep(2);

    expect(store.getState().suggestSession?.candidates[0]).toBe(first);
  });
});

test("the suggest session slice composed alone tells no listener of a setter while its shell is closed", () => {
  const ui = suggestStore();
  let told = 0;
  const release = ui.subscribe(() => {
    told += 1;
  });

  ui.getState().setSuggestDistance(20000);
  ui.getState().setSuggestName("Wild Trail");
  ui.getState().setSuggestPicking(null);
  release();

  expect(told).toBe(0);
});
