// @vitest-environment happy-dom

import { act, cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  createUiStore,
  editorItineraryView,
  type ItineraryDraft,
  type ItineraryViewSource,
  type SuggestionCandidate,
  type UiStoreApi,
} from "@mountaya/studio";

import { routedDraft, suggestionCandidate } from "../../../test/drafts.js";
import { StudioProvider } from "../../headless/providers/studio.js";
import { makeItineraryFixture } from "../../testing/itinerary.js";
import { ItineraryViewProvider, useItineraryView } from "./ItineraryViewProvider.js";

/**
 * The itinerary an editor surface renders from: what the store answers where no variant is
 * mounted, in the order the fallback reads it, and a mounted variant ahead of all of it.
 *
 * The store is a real one and every state is reached through its own actions, so a session and
 * a surface are what the studio's rules make of them.
 */

afterEach(cleanup);

/** A candidate of the suggest session along one short line, `distance` long. */
const candidateOf = (seed: number, distance: number): SuggestionCandidate =>
  suggestionCandidate(
    seed,
    [
      [6.72, 45.85],
      [6.74, 45.86],
    ],
    distance,
  );

/** A staged draft of one routed segment, under an activity no fixture itinerary carries. */
const stagedDraft = (): ItineraryDraft =>
  routedDraft({
    activityId: "act-staged",
    analysis: null,
    color: "#1971c2",
    distanceMeters: 4200,
    durationSeconds: 3600,
    elevation: null,
    name: "Staged leg",
    routedGeometry: {
      coordinates: [
        [6.72, 45.85],
        [6.74, 45.86],
      ],
      type: "LineString",
    },
    vias: [],
  });

/** Opens a suggest session holding one selected candidate. No surface is shown by it. */
const selectCandidate = (store: UiStoreApi, candidate: SuggestionCandidate): void => {
  store.getState().openSuggest();
  store.getState().setSuggestStart([6.72, 45.85]);
  store.getState().setSuggestionCandidates([candidate], [candidate.seed]);
  store.getState().selectSuggestionCandidate(candidate.seed);
};

/** A wrapper that mounts one variant of the provider under the studio's own. */
type ViewVariant = (children: ReactNode) => ReactNode;

const mountView = (store: UiStoreApi, variant: ViewVariant = (children) => children) =>
  renderHook(() => useItineraryView(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <StudioProvider data={{ store }}>{variant(children)}</StudioProvider>
    ),
  });

describe("with no variant mounted, the view falls back", () => {
  it("to one empty persisted view where the store holds nothing", () => {
    const first = mountView(createUiStore());
    const second = mountView(createUiStore());

    expect(first.result.current).toEqual({
      mode: "persisted",
      source: { activity_id: null, id: null, segments: [], waypoints: [] },
    });
    // One object for every reader, so an editor with no itinerary renders nothing twice.
    expect(second.result.current).toBe(first.result.current);
  });

  it("to the empty view of the studio's own rule, which no reader can write to", () => {
    // The precedence is `editorItineraryView`'s, so the view of a studio with nothing open is
    // the one object that rule answers, frozen: an id written to it would show in every studio
    // of the page.
    const { result } = mountView(createUiStore());

    expect(result.current).toBe(
      editorItineraryView({
        draft: null,
        itinerary: null,
        selectedCandidate: null,
        suggestSurfaceShows: false,
      }),
    );
    expect(Object.isFrozen(result.current)).toBe(true);
    expect(Object.isFrozen(result.current.source)).toBe(true);
  });

  it("to the active itinerary, as a persisted view over its own lists", () => {
    const store = createUiStore();
    const itinerary = makeItineraryFixture();
    const { result } = mountView(store);

    act(() => store.getState().setActiveItinerary(itinerary));

    expect(result.current.mode).toBe("persisted");
    expect(result.current.source.id).toBe(itinerary.id);
    expect(result.current.source.segments).toBe(itinerary.segments);
    expect(result.current.source.waypoints).toBe(itinerary.waypoints);
  });

  it("to a selected candidate while the suggest surface shows, and to the itinerary otherwise", () => {
    // The co-pilot's session is headless: its candidates are cards in the conversation and the
    // reader's own itinerary is still the one open in the editor. A preview that outranked it
    // there would give that itinerary the candidate's length.
    const store = createUiStore();
    const itinerary = makeItineraryFixture();
    store.getState().setActiveItinerary(itinerary);
    selectCandidate(store, candidateOf(7, 9100));
    const { result } = mountView(store);

    expect(result.current.mode).toBe("persisted");
    expect(result.current.source.id).toBe(itinerary.id);

    act(() => store.getState().setOpenContent("suggest"));

    expect(result.current.mode).toBe("preview");
    expect(result.current.source.id).toBeNull();
    expect(result.current.source.segments.map((segment) => segment.distance)).toEqual([9100]);

    act(() => store.getState().setOpenContent(null));

    expect(result.current.mode).toBe("persisted");
    expect(result.current.source.id).toBe(itinerary.id);
  });

  it("to the draft started from a candidate, once there is one", () => {
    const store = createUiStore();
    store.getState().setActiveItinerary(makeItineraryFixture());
    selectCandidate(store, candidateOf(7, 9100));
    store.getState().setOpenContent("suggest");
    const { result } = mountView(store);

    act(() => store.getState().setSuggestDraft(stagedDraft()));

    expect(result.current.mode).toBe("preview");
    expect(result.current.source.activity_id).toBe("act-staged");
    expect(result.current.source.segments.map((segment) => segment.name)).toEqual(["Staged leg"]);
  });

  it("to an import's draft once its surface shows", () => {
    // A staged draft answers for the editor only while its surface is on screen, so the
    // itinerary reads as itself until the import surface shows.
    const store = createUiStore();
    const itinerary = makeItineraryFixture();
    store.getState().setActiveItinerary(itinerary);
    store.getState().openImport("gpx");
    store.getState().setImportDraft(stagedDraft());
    const { result } = mountView(store);

    expect(result.current.mode).toBe("persisted");
    expect(result.current.source.id).toBe(itinerary.id);

    act(() => store.getState().setOpenContent("import"));

    expect(result.current.mode).toBe("preview");
    expect(result.current.source.id).toBeNull();
    expect(result.current.source.activity_id).toBe("act-staged");
  });
});

describe("the view's identity", () => {
  it("holds across a render that changes nothing and a store write that leaves it alone", () => {
    const store = createUiStore();
    store.getState().setActiveItinerary(makeItineraryFixture());
    const { rerender, result } = mountView(store);
    const view = result.current;

    rerender();
    act(() => store.getState().setOpenContent("zone"));
    rerender();

    expect(result.current).toBe(view);
  });

  it("holds for a selected candidate while the itinerary behind the suggest surface is written", () => {
    // A collaborator's write lands on the itinerary behind the surface. The preview reads no
    // itinerary, so every reader keyed on its source is handed the same one.
    const store = createUiStore();
    store.getState().setActiveItinerary(makeItineraryFixture());
    selectCandidate(store, candidateOf(7, 9100));
    store.getState().setOpenContent("suggest");
    const { result } = mountView(store);
    const view = result.current;
    expect(view.mode).toBe("preview");

    act(() => store.getState().setActiveItinerary(makeItineraryFixture()));

    expect(result.current).toBe(view);
    expect(result.current.source).toBe(view.source);
  });

  it("holds for a staged draft while the itinerary behind its surface is written", () => {
    const store = createUiStore();
    store.getState().setActiveItinerary(makeItineraryFixture());
    store.getState().openImport("gpx");
    store.getState().setImportDraft(stagedDraft());
    store.getState().setOpenContent("import");
    const { result } = mountView(store);
    const view = result.current;
    expect(view.mode).toBe("preview");

    act(() => store.getState().setActiveItinerary(makeItineraryFixture()));

    expect(result.current).toBe(view);
  });

  it("follows the itinerary once the preview has gone", () => {
    // The control: with no preview the open itinerary is the source, and its write is a view.
    const store = createUiStore();
    store.getState().setActiveItinerary(makeItineraryFixture());
    const { result } = mountView(store);
    const view = result.current;
    expect(view.mode).toBe("persisted");

    act(() => store.getState().setActiveItinerary(makeItineraryFixture()));

    expect(result.current).not.toBe(view);
  });

  it("holds for a selected candidate while its seed stands, whatever object carries it", () => {
    // The suggestion query hands the store a fresh candidate per answer. One seed is one route,
    // so the panel's preview is one object for as long as the seed is the selected one.
    const store = createUiStore();
    selectCandidate(store, candidateOf(7, 9100));
    store.getState().setOpenContent("suggest");
    const { result } = mountView(store);
    const view = result.current;
    expect(view.mode).toBe("preview");

    act(() => store.getState().setSuggestionCandidates([candidateOf(7, 9100)], [7]));

    expect(store.getState().suggestSession?.selectedSeed).toBe(7);
    expect(result.current).toBe(view);

    // The control: another seed is another route, and another view.
    act(() => {
      store.getState().setSuggestionCandidates([candidateOf(8, 4300)], [7, 8]);
      store.getState().selectSuggestionCandidate(8);
    });

    expect(result.current).not.toBe(view);
    expect(result.current.source.segments.map((segment) => segment.distance)).toEqual([4300]);
  });
});

describe("a mounted variant", () => {
  it("Persisted publishes the active itinerary where the fallback would answer a draft", () => {
    const store = createUiStore();
    const itinerary = makeItineraryFixture();
    store.getState().setActiveItinerary(itinerary);
    store.getState().openImport("gpx");
    store.getState().setOpenContent("import");
    store.getState().setImportDraft(stagedDraft());

    // The control: the same store, read with no variant, answers the draft.
    expect(mountView(store).result.current.mode).toBe("preview");

    const { result } = mountView(store, (children) => (
      <ItineraryViewProvider.Persisted>{children}</ItineraryViewProvider.Persisted>
    ));

    expect(result.current.mode).toBe("persisted");
    expect(result.current.source.id).toBe(itinerary.id);
  });

  it("Persisted publishes the fallback's own empty view where no itinerary is active", () => {
    const fallback = mountView(createUiStore()).result.current;
    const { result } = mountView(createUiStore(), (children) => (
      <ItineraryViewProvider.Persisted>{children}</ItineraryViewProvider.Persisted>
    ));

    expect(result.current).toBe(fallback);
  });

  it("Preview publishes the source it is handed, as a preview, ahead of the active itinerary", () => {
    const store = createUiStore();
    store.getState().setActiveItinerary(makeItineraryFixture());
    const source: ItineraryViewSource = {
      activity_id: "act-handed",
      id: null,
      segments: [],
      waypoints: [],
    };
    const { rerender, result } = mountView(store, (children) => (
      <ItineraryViewProvider.Preview source={source}>{children}</ItineraryViewProvider.Preview>
    ));
    const view = result.current;

    expect(view.mode).toBe("preview");
    expect(view.source).toBe(source);

    // One view per source: a render that hands the same source publishes the same view.
    rerender();
    expect(result.current).toBe(view);
  });
});
