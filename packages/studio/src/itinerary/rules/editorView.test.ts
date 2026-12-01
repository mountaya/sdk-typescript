import { expect, test } from "vite-plus/test";

import { makeItinerary } from "../../../test/itineraryTestHelpers.js";
import { editorItineraryView } from "./editorView.js";
import { draftToView, type ItineraryDraft } from "./import.js";
import { type SuggestionCandidate, suggestionCandidateToView } from "./suggest.js";

/** A staged draft with no entity, which is enough to tell it from every other source. */
const stagedDraft = (): ItineraryDraft => ({ activityId: "act-hike", segments: [], waypoints: [] });

/** One generated candidate, a two-point line of a kilometer. */
const pickedCandidate = (): SuggestionCandidate => ({
  analysis: {
    slopeInfo: [],
    speedInfo: [],
    surfaceInfo: [],
    trailDifficultyInfo: [],
    wayTypeInfo: [],
  },
  ascentMeters: 40,
  color: "#1c7ed6",
  descentMeters: 40,
  distanceMeters: 1000,
  durationSeconds: 900,
  elevation: {
    altitudeMax: 1040,
    altitudeMin: 1000,
    ascent: 40,
    descent: 40,
    gradientMax: 4,
    gradientMin: -4,
  },
  geometry: {
    coordinates: [
      [6, 45],
      [6.01, 45],
    ],
    type: "LineString",
  },
  kept: false,
  seed: 3,
  summary: "A loop",
});

test("a staged draft that answers for the editor is what its surfaces render, whatever else is open", () => {
  const draft = stagedDraft();

  expect(
    editorItineraryView({
      draft,
      itinerary: makeItinerary(),
      selectedCandidate: pickedCandidate(),
      suggestSurfaceShows: true,
    }),
  ).toEqual({ mode: "preview", source: draftToView(draft) });
});

test("a selected candidate stands in for the itinerary only while the suggest surface shows", () => {
  const candidate = pickedCandidate();
  const itinerary = makeItinerary();

  expect(
    editorItineraryView({
      draft: null,
      itinerary,
      selectedCandidate: candidate,
      suggestSurfaceShows: true,
    }),
  ).toEqual({ mode: "preview", source: suggestionCandidateToView(candidate) });

  // The co-pilot's session takes no surface: its candidates live in the conversation, and the
  // itinerary the reader has open keeps its own figures and profile.
  const behind = editorItineraryView({
    draft: null,
    itinerary,
    selectedCandidate: candidate,
    suggestSurfaceShows: false,
  });
  expect(behind.mode).toBe("persisted");
  expect(behind.source.id).toBe(itinerary.id);
  expect(behind.source.segments).toBe(itinerary.segments);
});

test("the open itinerary is rendered as persisted when nothing stands in for it", () => {
  const itinerary = makeItinerary();

  expect(
    editorItineraryView({
      draft: null,
      itinerary,
      selectedCandidate: null,
      suggestSurfaceShows: true,
    }),
  ).toEqual({
    mode: "persisted",
    source: {
      activity_id: itinerary.activity_id,
      id: itinerary.id,
      segments: itinerary.segments,
      waypoints: itinerary.waypoints,
    },
  });
});

test("with nothing open the view is one empty persisted view, the same object at every call", () => {
  const nothing = {
    draft: null,
    itinerary: null,
    selectedCandidate: null,
    suggestSurfaceShows: false,
  } as const;
  const empty = editorItineraryView(nothing);

  expect(empty).toEqual({
    mode: "persisted",
    source: { activity_id: null, id: null, segments: [], waypoints: [] },
  });
  // A surface that reads it at every render is handed one reference, and cannot write to it.
  expect(editorItineraryView(nothing)).toBe(empty);
  expect(Object.isFrozen(empty)).toBe(true);
  expect(Object.isFrozen(empty.source)).toBe(true);
});
