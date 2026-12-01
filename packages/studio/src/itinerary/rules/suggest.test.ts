import type { LineString } from "geojson";
import { describe, expect, it } from "vite-plus/test";

import { LIVELY_PALETTE } from "@mountaya/elements/style";

import type { GeometryAnalysis, SuggestionRoute } from "../../data/rules/dataTypes.js";
import {
  buildSuggestionsInput,
  candidateFromRoute,
  mergeCandidates,
  SUGGESTION_TARGET_COUNT,
  type SuggestionCandidate,
  type SuggestionSession,
  selectedCandidate,
  suggestionCandidateToView,
} from "./suggest.js";

/** TEST_COLOR is a fixed palette color a direct candidateFromRoute call assigns. */
const TEST_COLOR = LIVELY_PALETTE[0];

/**
 * routeAnalysis is the analysis a test itinerary carries: the Data-API UPPER_CASE
 * surface/way-type values (COMPACTED_GRAVEL, STATE_ROAD) and a slope angle, with
 * fromIndex/toIndex windows, so a test can prove candidateFromRoute renames the
 * indices and normalizes the values to the persisted REST vocabulary.
 */
const routeAnalysis: GeometryAnalysis = {
  advisories: {
    restrictedAccess: false,
    roadAccessInfo: [],
    tollway: false,
    tollwayInfo: [],
  },
  elevation: {
    altitude: { max: 2000, min: 1000 },
    ascent: 0,
    descent: 0,
    gradient: { max: 0, min: 0 },
  },
  elevations: [],
  slopeInfo: [{ fromIndex: 0, toIndex: 1, value: 9 }],
  speedInfo: [{ fromIndex: 0, toIndex: 2, value: 3.8 }],
  surfaceInfo: [{ fromIndex: 0, toIndex: 2, value: "COMPACTED_GRAVEL" }],
  trailDifficultyInfo: [{ fromIndex: 0, toIndex: 2, value: "MOUNTAIN_HIKING" }],
  wayTypeInfo: [{ fromIndex: 0, toIndex: 2, value: "STATE_ROAD" }],
};

/**
 * routeLine is the canonical candidate geometry: a plain 2-D LineString, the
 * shape the suggestions resolver returns (no via MultiPoint wrapper).
 */
const routeLine: LineString = {
  coordinates: [
    [6.86, 45.83],
    [6.9, 45.86],
    [6.86, 45.83],
  ],
  type: "LineString",
};

/**
 * itinerary builds a wire SuggestionRoute for the given seed with deterministic
 * metrics keyed off the seed, so a test can assert which seed a candidate came
 * from by reading its distance.
 */
const itinerary = (seed: number): SuggestionRoute => ({
  analysis: routeAnalysis,
  distance: 10000 + seed,
  duration: 3600 + seed,
  elevation: {
    altitude: { max: 2000, min: 1000 },
    ascent: 800 + seed,
    descent: 800 + seed,
    gradient: { max: 12, min: -12 },
  },
  geometry: routeLine,
  seed,
  steps: [],
  summary: `itinerary ${seed}`,
});

/** session builds a suggest session with the given overrides folded in. */
const session = (overrides: Partial<SuggestionSession> = {}): SuggestionSession => ({
  activityId: "activity-uuid",
  agentSelected: false,
  ascentMeters: null,
  candidates: [],
  collectionIds: [],
  distanceMeters: 10000,
  draft: null,
  draftId: null,
  end: null,
  exhausted: false,
  isPrivate: true,
  name: "",
  organizationId: null,
  picking: null,
  routeType: "loop",
  seenSeeds: [],
  selectedSeed: null,
  sessionId: 1,
  speedKmh: null,
  start: [6.8652, 45.8326],
  status: { kind: "idle" },
  targetSegmentId: null,
  ...overrides,
});

describe("candidateFromRoute", () => {
  it("maps the wire itinerary fields, carries the full elevation + analysis, and opens unkept", () => {
    const candidate = candidateFromRoute(itinerary(7), TEST_COLOR);

    expect(candidate).toEqual({
      analysis: {
        slopeInfo: [{ from_index: 0, to_index: 1, value: 9 }],
        speedInfo: [{ from_index: 0, to_index: 2, value: 3.8 }],
        // The Data-API UPPER_CASE values are normalized to the persisted REST
        // vocabulary (lower-case, hyphenated) and the indices renamed to
        // snake_case, so the candidate reads exactly as the panel renders.
        surfaceInfo: [{ from_index: 0, to_index: 2, value: "compacted-gravel" }],
        trailDifficultyInfo: [{ from_index: 0, to_index: 2, value: "mountain-hiking" }],
        wayTypeInfo: [{ from_index: 0, to_index: 2, value: "state-road" }],
      },
      ascentMeters: 807,
      // The caller-supplied color rides onto the candidate verbatim (the wire
      // carries none).
      color: TEST_COLOR,
      descentMeters: 807,
      distanceMeters: 10007,
      durationSeconds: 3607,
      elevation: {
        altitudeMax: 2000,
        altitudeMin: 1000,
        ascent: 807,
        descent: 807,
        gradientMax: 12,
        gradientMin: -12,
      },
      geometry: routeLine,
      kept: false,
      seed: 7,
      summary: "itinerary 7",
    });
  });
});

describe("buildSuggestionsInput", () => {
  it("asks for the target count and omits seeds, end, ascent, and speed on the initial generation", () => {
    // A null user override AND a null activity default omit the speed entirely.
    const input = buildSuggestionsInput(session(), "HIKING_AND_TRAIL", null);

    expect(input.candidates).toBe(SUGGESTION_TARGET_COUNT);
    expect(input.activity).toBe("HIKING_AND_TRAIL");
    expect(input.distance).toBe(10000);
    expect(input.start).toEqual([6.8652, 45.8326]);
    expect(input.end).toBeUndefined();
    expect(input.ascent).toBeUndefined();
    expect(input.speed).toBeUndefined();
    expect(input.seeds).toBeUndefined();
  });

  it("carries the end only for a point-to-point itinerary with a set end", () => {
    const loopWithEnd = buildSuggestionsInput(
      session({ end: [6.91, 45.92], routeType: "loop" }),
      "RUNNING",
      null,
    );
    expect(loopWithEnd.end).toBeUndefined();

    const pointToPoint = buildSuggestionsInput(
      session({ end: [6.91, 45.92], routeType: "point_to_point" }),
      "RUNNING",
      null,
    );
    expect(pointToPoint.end).toEqual([6.91, 45.92]);

    const pointToPointNoEnd = buildSuggestionsInput(
      session({ end: null, routeType: "point_to_point" }),
      "RUNNING",
      null,
    );
    expect(pointToPointNoEnd.end).toBeUndefined();
  });

  it("forwards ascent and speed when set, omits ascent when null", () => {
    const withOverrides = buildSuggestionsInput(
      session({ ascentMeters: 800, speedKmh: 4.5 }),
      "HIKING_AND_TRAIL",
      null,
    );
    expect(withOverrides.ascent).toBe(800);
    expect(withOverrides.speed).toBe(4.5);
  });

  it("falls back to the activity default speed when the user override is null", () => {
    // No user speed: the resolved activity default backs the duration estimate so
    // the server does not return a near-zero duration for every candidate.
    const fallback = buildSuggestionsInput(session({ speedKmh: null }), "HIKING_AND_TRAIL", 4.2);
    expect(fallback.speed).toBe(4.2);

    // The user's explicit override still wins over the activity default.
    const overrideWins = buildSuggestionsInput(session({ speedKmh: 6 }), "HIKING_AND_TRAIL", 4.2);
    expect(overrideWins.speed).toBe(6);
  });

  it("computes seeds with zero kept: include empty, exclude = every seen seed", () => {
    const input = buildSuggestionsInput(
      session({
        candidates: [
          { ...candidateFromRoute(itinerary(1), TEST_COLOR), kept: false },
          { ...candidateFromRoute(itinerary(2), TEST_COLOR), kept: false },
        ],
        seenSeeds: [1, 2],
      }),
      "RUNNING",
      null,
    );

    expect(input.seeds).toEqual({ exclude: [1, 2], include: [] });
  });

  it("computes seeds with two kept: include the kept, exclude the rest of the seen set", () => {
    const input = buildSuggestionsInput(
      session({
        candidates: [
          { ...candidateFromRoute(itinerary(1), TEST_COLOR), kept: true },
          { ...candidateFromRoute(itinerary(2), TEST_COLOR), kept: true },
          { ...candidateFromRoute(itinerary(3), TEST_COLOR), kept: false },
        ],
        seenSeeds: [1, 2, 3, 4],
      }),
      "RUNNING",
      null,
    );

    // 1 and 2 are pinned; 3 and 4 (seen but not kept) are excluded from the pool.
    expect(input.seeds).toEqual({ exclude: [3, 4], include: [1, 2] });
  });

  it("computes seeds with three kept (the max), all pinned", () => {
    const input = buildSuggestionsInput(
      session({
        candidates: [
          { ...candidateFromRoute(itinerary(1), TEST_COLOR), kept: true },
          { ...candidateFromRoute(itinerary(2), TEST_COLOR), kept: true },
          { ...candidateFromRoute(itinerary(3), TEST_COLOR), kept: true },
        ],
        seenSeeds: [1, 2, 3],
      }),
      "RUNNING",
      null,
    );

    expect(input.seeds).toEqual({ exclude: [], include: [1, 2, 3] });
  });

  it("throws when the start point is null (the caller gates generation)", () => {
    expect(() => buildSuggestionsInput(session({ start: null }), "RUNNING", null)).toThrow();
  });
});

describe("mergeCandidates", () => {
  it("preserves the kept flag for a reproduced seed and accumulates seen seeds", () => {
    const prev: SuggestionCandidate[] = [
      { ...candidateFromRoute(itinerary(1), TEST_COLOR), kept: true },
      { ...candidateFromRoute(itinerary(2), TEST_COLOR), kept: false },
    ];

    // A regenerate reproduces seed 1 (kept) and returns two fresh seeds 5, 6.
    const merged = mergeCandidates(prev, [1, 2], [itinerary(1), itinerary(5), itinerary(6)]);

    expect(merged.candidates.map((candidate) => candidate.seed)).toEqual([1, 5, 6]);
    // Seed 1 was kept before, so its reproduced candidate stays kept; fresh ones are not.
    expect(merged.candidates.map((candidate) => candidate.kept)).toEqual([true, false, false]);
    // seenSeeds is the union of the prior set with the returned seeds, deduped.
    expect(merged.seenSeeds).toEqual([1, 2, 5, 6]);
  });

  it("preserves the wire order the server returns", () => {
    const merged = mergeCandidates([], [], [itinerary(9), itinerary(3), itinerary(7)]);

    expect(merged.candidates.map((candidate) => candidate.seed)).toEqual([9, 3, 7]);
  });

  it("does not duplicate a seed already in the seen set", () => {
    const merged = mergeCandidates([], [3], [itinerary(3), itinerary(4)]);

    expect(merged.seenSeeds).toEqual([3, 4]);
  });

  it("assigns every candidate a distinct color drawn from the palette", () => {
    const merged = mergeCandidates([], [], [itinerary(1), itinerary(2), itinerary(3)]);

    const colors = merged.candidates.map((candidate) => candidate.color);
    // Each candidate reads as its own: the colors are distinct and all from the
    // lively palette.
    expect(new Set(colors).size).toBe(3);
    for (const color of colors) {
      expect(LIVELY_PALETTE).toContain(color);
    }
  });

  it("retains a kept candidate's color by seed across a regenerate", () => {
    // A first batch colors three candidates; the user pins seed 2.
    const first = mergeCandidates([], [], [itinerary(1), itinerary(2), itinerary(3)]);
    const keptColor = first.candidates.find((candidate) => candidate.seed === 2)?.color;
    const prev = first.candidates.map((candidate) =>
      candidate.seed === 2 ? { ...candidate, kept: true } : candidate,
    );

    // A regenerate reproduces seed 2 (kept) and returns fresh seeds 5, 6.
    const merged = mergeCandidates(prev, first.seenSeeds, [
      itinerary(2),
      itinerary(5),
      itinerary(6),
    ]);

    // The reproduced kept candidate keeps the exact color it was shown in (matched
    // by seed), so a pinned row never recolors under the user.
    const reproduced = merged.candidates.find((candidate) => candidate.seed === 2);
    expect(reproduced?.color).toBe(keptColor);
    expect(reproduced?.kept).toBe(true);
  });

  it("gives fresh candidates colors distinct from each other and from the kept one", () => {
    const first = mergeCandidates([], [], [itinerary(1), itinerary(2), itinerary(3)]);
    const keptColor = first.candidates.find((candidate) => candidate.seed === 2)?.color;
    const prev = first.candidates.map((candidate) =>
      candidate.seed === 2 ? { ...candidate, kept: true } : candidate,
    );

    const merged = mergeCandidates(prev, first.seenSeeds, [
      itinerary(2),
      itinerary(5),
      itinerary(6),
    ]);

    const fresh = merged.candidates
      .filter((candidate) => candidate.seed !== 2)
      .map((candidate) => candidate.color);
    // The two fresh candidates differ from each other and neither reuses the kept
    // candidate's hue.
    expect(new Set(fresh).size).toBe(fresh.length);
    for (const color of fresh) {
      expect(color).not.toBe(keptColor);
    }
  });
});

describe("selectedCandidate", () => {
  it("returns the candidate the selected seed names", () => {
    const candidates = [
      candidateFromRoute(itinerary(1), TEST_COLOR),
      candidateFromRoute(itinerary(2), TEST_COLOR),
    ];

    const selected = selectedCandidate(session({ candidates, selectedSeed: 2 }));

    expect(selected?.seed).toBe(2);
  });

  it("returns null when nothing is selected or the seed is no longer present", () => {
    const candidates = [candidateFromRoute(itinerary(1), TEST_COLOR)];

    expect(selectedCandidate(session({ candidates, selectedSeed: null }))).toBeNull();
    expect(selectedCandidate(session({ candidates, selectedSeed: 99 }))).toBeNull();
  });
});

describe("suggestionCandidateToView", () => {
  /**
   * line3d is a 3-vertex 3D itinerary line, so the synthetic segment's geometry
   * carries elevation the profile reads, and the analysis index ranges (0–2) map
   * onto it.
   */
  const line3d: LineString = {
    coordinates: [
      [6.86, 45.83, 1000],
      [6.9, 45.86, 1500],
      [6.86, 45.83, 2000],
    ],
    type: "LineString",
  };

  /** candidate3d is a selected candidate carrying the 3D line + the itinerary analysis. */
  const candidate3d = (): SuggestionCandidate => ({
    ...candidateFromRoute({ ...itinerary(3), geometry: line3d }, TEST_COLOR),
  });

  it("yields one synthetic segment carrying the candidate geometry, elevation, and analysis bands", () => {
    const view = suggestionCandidateToView(candidate3d());

    // The view is a preview projection: no server id, no activity, no waypoints.
    expect(view.id).toBeNull();
    expect(view.activity_id).toBeNull();
    expect(view.waypoints).toEqual([]);
    expect(view.segments).toHaveLength(1);

    const segment = view.segments[0];
    // The candidate geometry rides through as the segment geojson (kept as-is so
    // the profile's extractLineStrings reads its 3D coordinates).
    expect(segment?.geojson).toEqual(line3d);
    // The itinerary's distance/duration ride onto the segment.
    expect(segment?.distance).toBe(10003);
    expect(segment?.duration).toBe(3603);
    // The elevation summary sets the altitude/ascent/descent/gradient fields.
    expect(segment?.altitude_max).toBe(2000);
    expect(segment?.altitude_min).toBe(1000);
    expect(segment?.ascent).toBe(803);
    expect(segment?.descent).toBe(803);
    expect(segment?.gradient_max).toBe(12);
    expect(segment?.gradient_min).toBe(-12);
    // The analysis bands ride onto the segment in the persisted snake_case + REST
    // shape the panel renders.
    expect(segment?.surface_info).toEqual([
      { from_index: 0, to_index: 2, value: "compacted-gravel" },
    ]);
    expect(segment?.way_type_info).toEqual([{ from_index: 0, to_index: 2, value: "state-road" }]);
    expect(segment?.slope_info).toEqual([{ from_index: 0, to_index: 1, value: 9 }]);
  });
});
