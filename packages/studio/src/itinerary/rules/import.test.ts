import type { Geometry, LineString, MultiPoint } from "geojson";
import { describe, expect, it } from "vite-plus/test";
import type { z } from "zod";

import { extractLineStrings, extractLines, extractVias } from "@mountaya/elements/geo";
import { LIVELY_PALETTE } from "@mountaya/elements/style";

import { cornerRoute } from "../../../test/freehandTestHelpers.js";
import type {
  ImportRecommendationReason,
  ImportWarning,
  ItineraryImportPreview,
  ProposedCandidate,
} from "../../rules/types.js";
import { frStudioStrings } from "../../strings/fr/rules/fr.js";
import { enStrings } from "../../strings/rules/en.js";
import { MAX_SEGMENT_POSITIONS } from "./densify.js";
import {
  draftToConfirmParams,
  draftToView,
  freehandCandidateOfRoute,
  type ItineraryDraft,
  importCandidateSchema,
  importFileSchema,
  importGranularitySchema,
  importProviderIdSchema,
  importReasonSentence,
  importRecommendationReasonSchema,
  importSubmissionStatusSchema,
  importWarningSchema,
  importWarningSentence,
  itineraryDraftSchema,
  itineraryDraftWaypointSchema,
  misnamedDraftWaypoints,
  previewToDraft,
  routedSegmentToDraft,
  SEGMENT_SPEED_MIN_KMH,
} from "./import.js";
import { geometrySchema } from "./suggest.js";

/**
 * routedLine is the routed LineString of the canonical directions candidate, and `vias` below
 * its MultiPoint of vias: routedGeometry wraps the two in the single-level GeometryCollection
 * the wire uses. A test asserts draftToView surfaces THAT geometry when a segment is in
 * directions mode.
 */
const routedLine: LineString = {
  coordinates: [
    [0, 0],
    [1, 1],
  ],
  type: "LineString",
};
const vias: MultiPoint = {
  coordinates: [
    [0, 0],
    [1, 1],
  ],
  type: "MultiPoint",
};

/**
 * freehandLine is the linestring candidate geometry: a distinct LineString a
 * test can tell apart from the routed one by its coordinates, so projecting the
 * wrong candidate is observable.
 */
const freehandLine: LineString = {
  coordinates: [
    [10, 10],
    [11, 11],
  ],
  type: "LineString",
};

/**
 * extractFirstLongitude pulls the longitude of the first coordinate of the first
 * LineString in a wire geometry. Segment geometry is the single-level
 * GeometryCollection the wire uses, so it unwraps the collection rather than
 * assuming a bare LineString; the order tests encode each segment's source index
 * in this longitude, so reading it back proves no reshuffle.
 */
const extractFirstLongitude = (geometry: Geometry): number | undefined => {
  const line =
    geometry.type === "GeometryCollection"
      ? geometry.geometries.find((entry): entry is LineString => entry.type === "LineString")
      : geometry.type === "LineString"
        ? geometry
        : undefined;

  return line?.coordinates[0]?.[0];
};

/**
 * previewFixture builds an import preview with two segments (one the server recommends
 * `directions`, both candidates present, and one it recommends `linestring`, with no directions
 * candidate because the activity could not route it) plus a single waypoint. It is the shared
 * input the adapter tests project from.
 */
const previewFixture = (): ItineraryImportPreview => ({
  activity_id: "act-1",
  name: "Imported loop",
  segments: [
    {
      color: "#1c7ed6",
      directions: {
        distance: 1200,
        duration: 900,
        geojson: { geometries: [routedLine, vias], type: "GeometryCollection" },
        mode: "directions",
      },
      linestring: {
        distance: 1300,
        duration: null,
        geojson: { geometries: [freehandLine], type: "GeometryCollection" },
        mode: "linestring",
      },
      name: "Approach",
      recommendation: "directions",
      recommendation_reason: null,
    },
    {
      color: "",
      linestring: {
        distance: null,
        duration: null,
        geojson: { geometries: [freehandLine], type: "GeometryCollection" },
        mode: "linestring",
      },
      name: "Off-trail",
      recommendation: "linestring",
      recommendation_reason: "route-failed",
    },
  ],
  warnings: [],
  waypoints: [
    {
      geojson: { coordinates: [5, 5], type: "Point" },
      icon: "camping",
      mode: "poi",
      name: "Hut",
    },
  ],
});

/**
 * measuredCandidateFields is everything the server reports about a candidate it
 * actually measured: the elevation summary and one stretch of each analysis kind.
 * Spread onto a fixture candidate so a test can tell a measured candidate from the
 * bare one previewFixture builds.
 */
const measuredCandidateFields = (): Partial<ProposedCandidate> => ({
  altitude_max: 1800,
  altitude_min: 1200,
  ascent: 640,
  descent: 210,
  gradient_max: 18,
  gradient_min: -12,
  slope_info: [{ from_index: 0, to_index: 1, value: 4.5 }],
  surface_info: [{ from_index: 0, to_index: 1, value: "gravel" }],
  trail_difficulty_info: [{ from_index: 0, to_index: 1, value: "mountain-hiking" }],
  way_type_info: [{ from_index: 0, to_index: 1, value: "track" }],
});

describe("previewToDraft", () => {
  it("seeds each segment's chosen mode from the server recommendation", () => {
    const draft = previewToDraft(previewFixture());

    expect(draft.segments.map((segment) => segment.mode)).toEqual(["directions", "linestring"]);
  });

  it("carries each segment's recommendation reason code, null where routing was recommended", () => {
    const draft = previewToDraft(previewFixture());

    expect(draft.segments.map((segment) => segment.recommendationReason)).toEqual([
      null,
      "route-failed",
    ]);
  });

  it("carries both candidate geometries, leaving directions null when the server omitted it", () => {
    const draft = previewToDraft(previewFixture());

    expect(draft.segments[0]?.directions).not.toBeNull();
    expect(draft.segments[0]?.linestring.mode).toBe("linestring");
    // The activity could not route this segment, so the server sent no directions
    // candidate: the draft slot stays null and the mode toggle offers only
    // linestring.
    expect(draft.segments[1]?.directions).toBeNull();
  });

  it("assigns stable client ids by index and carries the activity through", () => {
    const draft = previewToDraft(previewFixture());

    expect(draft.activityId).toBe("act-1");
    expect(draft.segments.map((segment) => segment.id)).toEqual(["0", "1"]);
    expect(draft.waypoints[0]?.id).toBe("0");
    expect(draft.waypoints[0]?.icon).toBe("camping");
  });

  it("names and colors each segment positionally, overriding the preview's own values", () => {
    const draft = previewToDraft(previewFixture());

    // The preview carried "Approach"/"#1c7ed6" and "Off-trail"/"", and previewToDraft
    // replaces both with the editor's positional convention: "Segment #N" (1-based)
    // and the palette swatch at the segment's index.
    expect(draft.segments.map((segment) => segment.name)).toEqual(["Segment #1", "Segment #2"]);
    expect(draft.segments.map((segment) => segment.color)).toEqual([
      LIVELY_PALETTE[0],
      LIVELY_PALETTE[1],
    ]);
  });

  it("produces a draft that satisfies itineraryDraftSchema", () => {
    const draft = previewToDraft(previewFixture());

    expect(() => itineraryDraftSchema.parse(draft)).not.toThrow();
  });

  it("seeds the per-segment speed from the preview (null when the source carried no timing)", () => {
    // A timed source surfaces a moving speed on the proposed segment; an
    // untimed one leaves it null so the segment falls back to the activity
    // default. The fixture's segments carry no speed, so both seed null; a
    // segment with an explicit speed carries it through.
    const preview = previewFixture();
    const [first] = preview.segments;
    if (!first) {
      throw new Error("the fixture must carry at least one segment");
    }
    first.speed = 6.4;

    const draft = previewToDraft(preview);

    expect(draft.segments[0]?.speed).toBe(6.4);
    expect(draft.segments[1]?.speed).toBeNull();
  });

  it("reads a preview speed that is not positive as no speed, so its draft satisfies itineraryDraftSchema", () => {
    // The parse where the preview arrives admits any number for a segment's speed, and the
    // draft holds a positive one or none. A figure the draft cannot hold is no figure: the
    // segment falls back to the activity default, as a source with no timing does.
    const preview = previewFixture();
    const [first, second] = preview.segments;
    if (!first || !second) {
      throw new Error("the fixture must carry two segments");
    }
    first.speed = 0;
    second.speed = -2.5;
    // A measured candidate, so the draft carries every block its schema names.
    Object.assign(first.linestring, measuredCandidateFields());

    const draft = previewToDraft(preview);

    expect(draft.segments.map((segment) => segment.speed)).toEqual([null, null]);
    expect(draft.segments[0]?.linestring.elevation).not.toBeNull();
    expect(itineraryDraftSchema.safeParse(draft).success).toBe(true);
    // Nothing the confirm would refuse is sent for either segment.
    const params = draftToConfirmParams(draft, {
      activityId: "act-1",
      isPrivate: false,
      name: "Imported loop",
    });
    expect(params.segments[0]).not.toHaveProperty("speed");
    expect(params.segments[1]).not.toHaveProperty("speed");
  });

  it("reads a preview speed under the contract's minimum as no speed, and carries the minimum itself", () => {
    // A segment's speed is at least 0.01 km/h wherever the contract states one. A confirm
    // refuses a figure under it, so a draft that carried one would be refused for a speed the
    // reader never touched.
    expect(SEGMENT_SPEED_MIN_KMH).toBe(0.01);

    const preview = previewFixture();
    const [first, second] = preview.segments;
    if (!first || !second) {
      throw new Error("the fixture must carry two segments");
    }
    first.speed = 0.004;
    second.speed = SEGMENT_SPEED_MIN_KMH;

    const draft = previewToDraft(preview);

    expect(draft.segments.map((segment) => segment.speed)).toEqual([null, SEGMENT_SPEED_MIN_KMH]);
    const params = draftToConfirmParams(draft, {
      activityId: "act-1",
      isPrivate: false,
      name: "Imported loop",
    });
    expect(params.segments[0]).not.toHaveProperty("speed");
    expect(params.segments[1]).toHaveProperty("speed", SEGMENT_SPEED_MIN_KMH);
  });

  it("holds a draft segment's speed to the contract's minimum", () => {
    const draft = previewToDraft(previewFixture());
    const [first] = draft.segments;
    if (!first) {
      throw new Error("the fixture must carry a segment");
    }

    const speedOf = (speed: number | null) =>
      itineraryDraftSchema.safeParse({ ...draft, segments: [{ ...first, speed }] }).success;

    expect(speedOf(null)).toBe(true);
    expect(speedOf(SEGMENT_SPEED_MIN_KMH)).toBe(true);
    expect(speedOf(0.004)).toBe(false);
    expect(speedOf(0)).toBe(false);
  });

  it("carries the server's analysis and elevation onto both candidates", () => {
    // Nothing recomputes these for a staged draft (the live recompute belongs to an
    // armed geometry edit), so dropping them here would leave the profile with a bare curve,
    // no characteristic bands, and an empty altitude/ascent/descent strip.
    const preview = previewFixture();
    const [first] = preview.segments;
    if (!first?.directions) {
      throw new Error("the fixture's first segment must carry both candidates");
    }

    Object.assign(first.directions, measuredCandidateFields());
    Object.assign(first.linestring, measuredCandidateFields());

    const draft = previewToDraft(preview);

    for (const candidate of [draft.segments[0]?.directions, draft.segments[0]?.linestring]) {
      expect(candidate?.analysis).toEqual({
        slopeInfo: [{ from_index: 0, to_index: 1, value: 4.5 }],
        surfaceInfo: [{ from_index: 0, to_index: 1, value: "gravel" }],
        trailDifficultyInfo: [{ from_index: 0, to_index: 1, value: "mountain-hiking" }],
        speedInfo: [],
        wayTypeInfo: [{ from_index: 0, to_index: 1, value: "track" }],
      });
      expect(candidate?.elevation).toEqual({
        altitudeMax: 1800,
        altitudeMin: 1200,
        ascent: 640,
        descent: 210,
        gradientMax: 18,
        gradientMin: -12,
      });
    }
  });

  it("projects an import candidate the same way the suggest path projects a routed one", () => {
    // The two flows feed one panel. Pinning them to the same shape is what stops the
    // import path drifting back to a partial projection the profile silently ignores.
    const preview = previewFixture();
    const [first] = preview.segments;
    if (!first?.directions) {
      throw new Error("the fixture's first segment must carry both candidates");
    }

    Object.assign(first.directions, measuredCandidateFields());

    const imported = previewToDraft(preview).segments[0]?.directions;
    const suggested = routedSegmentToDraft({
      activityId: "act-1",
      analysis: imported?.analysis ?? null,
      color: LIVELY_PALETTE[0] ?? "",
      distanceMeters: 1200,
      durationSeconds: 900,
      elevation: imported?.elevation ?? null,
      name: "Suggested",
      routedGeometry: routedLine,
      vias: vias.coordinates,
    }).segments[0]?.directions;

    expect(imported?.analysis).toEqual(suggested?.analysis);
    expect(imported?.elevation).toEqual(suggested?.elevation);
  });

  it("leaves both blocks null for a candidate the server measured nothing for", () => {
    // Four empty arrays would read as "measured, found nothing", which the overlay
    // treats as authoritative and paints as a set of empty bands. Absence is the
    // honest answer, and the panel drops those rows.
    const draft = previewToDraft(previewFixture());

    expect(draft.segments[1]?.linestring.analysis).toBeNull();
    expect(draft.segments[1]?.linestring.elevation).toBeNull();
  });

  it("reads an analysis array the server sends as null as one it left out", () => {
    // The contract types the four arrays as nullable, so "measured nothing" arrives as an
    // explicit null as well as by omission. Both read as absent: no block at all when every
    // array is null, and an empty run for the null ones beside a measured one.
    const preview = previewFixture();
    const [first] = preview.segments;
    if (!first?.directions) {
      throw new Error("the fixture's first segment must carry both candidates");
    }

    Object.assign(first.linestring, {
      slope_info: null,
      surface_info: null,
      trail_difficulty_info: null,
      way_type_info: null,
    });
    Object.assign(first.directions, {
      slope_info: [{ from_index: 0, to_index: 1, value: 4.5 }],
      surface_info: null,
      trail_difficulty_info: null,
      way_type_info: null,
    });

    const draft = previewToDraft(preview);

    expect(draft.segments[0]?.linestring.analysis).toBeNull();
    expect(draft.segments[0]?.directions?.analysis).toEqual({
      slopeInfo: [{ from_index: 0, to_index: 1, value: 4.5 }],
      speedInfo: [],
      surfaceInfo: [],
      trailDifficultyInfo: [],
      wayTypeInfo: [],
    });
  });

  it("drops a partial elevation block rather than mixing readings", () => {
    // The block is one measurement of one line. Half of it would let the stat strip
    // state an altitude range beside an ascent that came from a different reading.
    const preview = previewFixture();
    const [first] = preview.segments;
    if (!first?.directions) {
      throw new Error("the fixture's first segment must carry both candidates");
    }

    Object.assign(first.directions, measuredCandidateFields());
    first.directions.gradient_min = null;

    const candidate = previewToDraft(preview).segments[0]?.directions;

    expect(candidate?.elevation).toBeNull();
    // The scalars are carried separately for exactly this case: the row can still
    // state what the candidate climbs even when the full block is unavailable.
    expect(candidate?.ascent).toBe(640);
    expect(candidate?.descent).toBe(210);
    // A missing elevation block says nothing about the analysis arrays.
    expect(candidate?.analysis).not.toBeNull();
  });
});

/**
 * orderedPreview builds a preview whose segments and waypoints arrive in a fixed
 * source order, each tagged with a position-revealing geometry coordinate and a
 * waypoint name, so a reordering anywhere in the projection chain is observable.
 * The segment source names are deliberately scrambled ("C", "A", "B") to prove
 * the positional renaming follows ARRAY order, not the source label.
 */
const orderedPreview = (): ItineraryImportPreview => ({
  activity_id: "act-1",
  name: "Ordered",
  segments: ["C", "A", "B"].map((label, index) => ({
    color: "",
    linestring: {
      distance: null,
      duration: null,
      // The first coordinate's longitude encodes the source index so the line a
      // projection emits is traceable back to its source position.
      geojson: {
        geometries: [
          {
            coordinates: [
              [index, 0],
              [index + 1, 1],
            ],
            type: "LineString",
          },
        ],
        type: "GeometryCollection",
      },
      mode: "linestring",
    },
    name: label,
    recommendation: "linestring",
    recommendation_reason: "route-deviates",
  })),
  warnings: [],
  waypoints: ["wp-first", "wp-second", "wp-third"].map((name, index) => ({
    geojson: { coordinates: [index, index], type: "Point" },
    icon: "camping",
    mode: "point",
    name,
  })),
});

/**
 * The import projection must preserve the source's segment + waypoint order end to
 * end: a file's tracks render and confirm in the order they were read. Because the
 * positional naming keys off array index, any reordering would surface as a
 * mislabeled segment, so these tests pin order through every projection step.
 */
describe("import projection order", () => {
  it("keeps segment source order through previewToDraft, with positional names by index", () => {
    const draft = previewToDraft(orderedPreview());

    // Ids are the source index; names are "Segment #(index+1)" regardless of the
    // scrambled source labels, so order and the index-based naming agree.
    expect(draft.segments.map((segment) => segment.id)).toEqual(["0", "1", "2"]);
    expect(draft.segments.map((segment) => segment.name)).toEqual([
      "Segment #1",
      "Segment #2",
      "Segment #3",
    ]);
    // The source-index longitude on each line confirms no segment was reshuffled.
    expect(
      draft.segments.map((segment) => extractFirstLongitude(segment.linestring.geojson)),
    ).toEqual([0, 1, 2]);
  });

  it("keeps waypoint source order through previewToDraft", () => {
    const draft = previewToDraft(orderedPreview());

    expect(draft.waypoints.map((waypoint) => waypoint.name)).toEqual([
      "wp-first",
      "wp-second",
      "wp-third",
    ]);
    expect(draft.waypoints.map((waypoint) => waypoint.id)).toEqual(["0", "1", "2"]);
  });

  it("preserves segment + waypoint order through draftToView", () => {
    const view = draftToView(previewToDraft(orderedPreview()));

    expect(view.segments.map((segment) => segment.name)).toEqual([
      "Segment #1",
      "Segment #2",
      "Segment #3",
    ]);
    // The waypoint position field tracks the array index, so it must ascend 0,1,2.
    expect(view.waypoints.map((waypoint) => waypoint.position)).toEqual([0, 1, 2]);
    expect(view.waypoints.map((waypoint) => waypoint.name)).toEqual([
      "wp-first",
      "wp-second",
      "wp-third",
    ]);
  });

  it("preserves segment + waypoint order through draftToConfirmParams", () => {
    const params = draftToConfirmParams(previewToDraft(orderedPreview()), {
      activityId: "act-1",
      isPrivate: false,
      name: "Ordered",
    });

    expect(params.segments.map((segment) => segment.name)).toEqual([
      "Segment #1",
      "Segment #2",
      "Segment #3",
    ]);
    expect(params.segments.map((segment) => extractFirstLongitude(segment.geojson))).toEqual([
      0, 1, 2,
    ]);
    expect(params.waypoints.map((waypoint) => waypoint.name)).toEqual([
      "wp-first",
      "wp-second",
      "wp-third",
    ]);
  });
});

describe("draftToView", () => {
  it("projects the chosen candidate's geometry per segment", () => {
    const draft = previewToDraft(previewFixture());
    const view = draftToView(draft);

    // Segment 0 is in directions mode → the view carries the routed
    // GeometryCollection (LineString + MultiPoint of vias), not the freehand line.
    expect(view.segments[0]?.geojson).toEqual({
      geometries: [routedLine, vias],
      type: "GeometryCollection",
    });
    // Segment 1 is in linestring mode → the view carries the freehand line.
    expect(view.segments[1]?.geojson).toEqual({
      geometries: [freehandLine],
      type: "GeometryCollection",
    });
  });

  it("leaves the elevation fields null and the analysis bars empty for an import candidate", () => {
    // An import draft carries no elevation/analysis on its candidates (it recomputes
    // them live), so the projected segment keeps the neutral seed: null for the scalar
    // metrics and an empty array for each analysis run, the same absent-analysis form the
    // API boundary normalizes a read to. That proves the import flow is unchanged by the
    // suggest flow sharing the candidate shape.
    const view = draftToView(previewToDraft(previewFixture()));
    const segment = view.segments[0];

    expect(segment?.altitude_max).toBeNull();
    expect(segment?.altitude_min).toBeNull();
    expect(segment?.ascent).toBeNull();
    expect(segment?.descent).toBeNull();
    expect(segment?.gradient_max).toBeNull();
    expect(segment?.gradient_min).toBeNull();
    // Every analysis run stays at the neutral seed, so the panel paints no bands.
    expect(segment?.surface_info).toEqual([]);
    expect(segment?.way_type_info).toEqual([]);
    expect(segment?.slope_info).toEqual([]);
  });

  it("reprojects to the directions geometry once the chosen mode flips", () => {
    const draft = previewToDraft(previewFixture());
    // Flip segment 0 to linestring: the projection must follow the chosen mode.
    const flipped: ItineraryDraft = {
      ...draft,
      segments: draft.segments.map((segment, index) =>
        index === 0 ? { ...segment, mode: "linestring" } : segment,
      ),
    };
    const view = draftToView(flipped);

    expect(view.segments[0]?.geojson).toEqual({
      geometries: [freehandLine],
      type: "GeometryCollection",
    });
  });

  it("falls back to linestring when a segment is in directions mode but has no directions candidate", () => {
    const draft = previewToDraft(previewFixture());
    // Force segment 1 (no directions candidate) into directions mode: the
    // projection stays total by rendering the always-present freehand line.
    const forced: ItineraryDraft = {
      ...draft,
      segments: draft.segments.map((segment, index) =>
        index === 1 ? { ...segment, mode: "directions" } : segment,
      ),
    };
    const view = draftToView(forced);

    expect(view.segments[1]?.geojson).toEqual({
      geometries: [freehandLine],
      type: "GeometryCollection",
    });
  });

  it("carries segment id, the positional name + color, mode and waypoint position through to the view", () => {
    const view = draftToView(previewToDraft(previewFixture()));

    expect(view.id).toBeNull();
    expect(view.activity_id).toBe("act-1");
    // The name + color are assigned positionally by previewToDraft (the editor's
    // add-segment convention), so the view carries "Segment #1" and the first
    // palette swatch rather than the preview's own "Approach" / "#1c7ed6".
    expect(view.segments[0]?.name).toBe("Segment #1");
    expect(view.segments[0]?.color).toBe(LIVELY_PALETTE[0]);
    expect(view.segments[0]?.mode).toBe("directions");
    expect(view.waypoints[0]?.position).toBe(0);
    expect(view.waypoints[0]?.icon).toBe("camping");
  });

  it("surfaces the import candidate's characteristics on the projected segment", () => {
    // This is the seam the elevation panel reads. It renders its surface / way-type /
    // trail-difficulty bands and its altitude-ascent-descent strip off these keys, so a
    // view that omits them leaves a staged import showing a bare curve.
    const preview = previewFixture();
    const [first] = preview.segments;
    if (!first?.directions) {
      throw new Error("the fixture's first segment must carry both candidates");
    }

    Object.assign(first.directions, measuredCandidateFields());

    const projected = draftToView(previewToDraft(preview)).segments[0];

    expect(projected?.surface_info).toEqual([{ from_index: 0, to_index: 1, value: "gravel" }]);
    expect(projected?.way_type_info).toEqual([{ from_index: 0, to_index: 1, value: "track" }]);
    expect(projected?.trail_difficulty_info).toEqual([
      { from_index: 0, to_index: 1, value: "mountain-hiking" },
    ]);
    expect(projected?.slope_info).toEqual([{ from_index: 0, to_index: 1, value: 4.5 }]);
    expect(projected?.altitude_min).toBe(1200);
    expect(projected?.altitude_max).toBe(1800);
    expect(projected?.ascent).toBe(640);
    expect(projected?.descent).toBe(210);
    expect(projected?.gradient_min).toBe(-12);
    expect(projected?.gradient_max).toBe(18);
  });

  it("re-reads the characteristics from whichever candidate the mode names", () => {
    // The panel describes what is about to be created, so a snap/exact toggle has to
    // move it. Only the directions candidate is measured here, so switching to the
    // freehand one must drop the bands rather than leave the routed reading on screen
    // describing a line it did not measure.
    const preview = previewFixture();
    const [first] = preview.segments;
    if (!first?.directions) {
      throw new Error("the fixture's first segment must carry both candidates");
    }

    Object.assign(first.directions, measuredCandidateFields());

    const draft = previewToDraft(preview);
    const snapped = draftToView(draft).segments[0];
    const exact = draftToView({
      ...draft,
      segments: draft.segments.map((segment, index) =>
        index === 0 ? { ...segment, mode: "linestring" as const } : segment,
      ),
    }).segments[0];

    expect(snapped?.surface_info).toHaveLength(1);
    expect(exact?.surface_info).toEqual([]);
    expect(exact?.ascent).toBeNull();
  });

  it("carries the draft segment's speed into the view model (not a hardcoded null)", () => {
    const draft = previewToDraft(previewFixture());
    const withSpeed: ItineraryDraft = {
      ...draft,
      segments: draft.segments.map((segment, index) =>
        index === 0 ? { ...segment, speed: 8.1 } : segment,
      ),
    };
    const view = draftToView(withSpeed);

    expect(view.segments[0]?.speed).toBe(8.1);
    expect(view.segments[1]?.speed).toBeNull();
  });
});

describe("draftToConfirmParams", () => {
  const context = { activityId: "act-1", isPrivate: false, name: "Imported loop" };

  it("folds the confirm-only context (name, privacy, activity) into the params", () => {
    const params = draftToConfirmParams(previewToDraft(previewFixture()), context);

    expect(params.name).toBe("Imported loop");
    expect(params.is_private).toBe(false);
    expect(params.activity_id).toBe("act-1");
    expect(params.segments).toHaveLength(2);
    expect(params.waypoints).toHaveLength(1);
  });

  it("sets organization_id when the context names an owning organization", () => {
    const params = draftToConfirmParams(previewToDraft(previewFixture()), {
      ...context,
      organizationId: "org-7",
    });

    expect(params.organization_id).toBe("org-7");
  });

  it("omits organization_id when the context has no owner (null or absent)", () => {
    // A null owner (an org-less user) and an omitted owner both leave the field
    // off so the server defaults to the authenticated user's org.
    const fromNull = draftToConfirmParams(previewToDraft(previewFixture()), {
      ...context,
      organizationId: null,
    });
    const fromAbsent = draftToConfirmParams(previewToDraft(previewFixture()), context);

    expect(fromNull.organization_id).toBeUndefined();
    expect(fromAbsent.organization_id).toBeUndefined();
  });

  it("projects each segment's CHOSEN candidate geometry and mode", () => {
    const params = draftToConfirmParams(previewToDraft(previewFixture()), context);

    // Segment 0 opens in directions mode → its routed GeometryCollection rides
    // through, tagged with the directions mode.
    expect(params.segments[0]?.mode).toBe("directions");
    expect(params.segments[0]?.geojson).toEqual({
      geometries: [routedLine, vias],
      type: "GeometryCollection",
    });
    // Segment 1 has no directions candidate → it stays linestring with the
    // freehand line.
    expect(params.segments[1]?.mode).toBe("linestring");
    expect(params.segments[1]?.geojson).toEqual({
      geometries: [freehandLine],
      type: "GeometryCollection",
    });
  });

  it("follows the mode toggle: a flipped segment confirms its other candidate", () => {
    const draft = previewToDraft(previewFixture());
    const flipped: ItineraryDraft = {
      ...draft,
      segments: draft.segments.map((segment, index) =>
        index === 0 ? { ...segment, mode: "linestring" } : segment,
      ),
    };
    const params = draftToConfirmParams(flipped, context);

    expect(params.segments[0]?.mode).toBe("linestring");
    expect(params.segments[0]?.geojson).toEqual({
      geometries: [freehandLine],
      type: "GeometryCollection",
    });
  });

  it("confirms each segment's positional palette color", () => {
    const params = draftToConfirmParams(previewToDraft(previewFixture()), context);

    // previewToDraft assigns palette colors by position, so the confirm carries
    // them through unchanged (neither is empty, so neither nulls out).
    expect(params.segments[0]?.color).toBe(LIVELY_PALETTE[0]);
    expect(params.segments[1]?.color).toBe(LIVELY_PALETTE[1]);
  });

  it("leaves an emptied segment color out so the server uses the activity default", () => {
    // A user can clear a segment's color in the draft. The confirm creates, and a create
    // never carries null, so the color is left out and the server falls back to the
    // activity tint.
    const draft = previewToDraft(previewFixture());
    const cleared: ItineraryDraft = {
      ...draft,
      segments: draft.segments.map((segment, index) =>
        index === 0 ? { ...segment, color: "" } : segment,
      ),
    };
    const params = draftToConfirmParams(cleared, context);

    expect(params.segments[0]).not.toHaveProperty("color");
    expect(params.segments[1]?.color).toBeTruthy();
  });

  it("threads each segment's speed so the server computes the duration from it", () => {
    // The confirm carries the draft's per-segment speed in km/h: it is the one metric the
    // server consumes; every other is recomputed from the geometry. A segment with no speed
    // of its own leaves the field out, which is how a create asks for the activity default.
    const draft = previewToDraft(previewFixture());
    const withSpeed: ItineraryDraft = {
      ...draft,
      segments: draft.segments.map((segment, index) =>
        index === 0 ? { ...segment, speed: 7.2 } : { ...segment, speed: null },
      ),
    };
    const params = draftToConfirmParams(withSpeed, context);

    expect(params.segments[0]?.speed).toBe(7.2);
    expect(params.segments[1]).not.toHaveProperty("speed");
  });

  it("carries waypoint mode, geometry, name and icon through, and no description", () => {
    const params = draftToConfirmParams(previewToDraft(previewFixture()), context);
    const waypoint = params.waypoints[0];

    expect(waypoint?.mode).toBe("poi");
    expect(waypoint?.icon).toBe("camping");
    expect(waypoint?.name).toBe("Hut");
    expect(waypoint?.geojson).toEqual({ coordinates: [5, 5], type: "Point" });
    // The editable draft carries no free-text description, and a create says "none" by
    // leaving the field out.
    expect(waypoint).not.toHaveProperty("description");
  });

  it("leaves an unnamed point unnamed and trims a name it sends", () => {
    const draft = previewToDraft(previewFixture());
    const [hut] = draft.waypoints;
    if (!hut) {
      throw new Error("expected a fixture waypoint");
    }
    const params = draftToConfirmParams(
      {
        ...draft,
        waypoints: [
          { ...hut, name: "  Refuge  " },
          { ...hut, id: "marker", mode: "point", name: "   " },
        ],
      },
      context,
    );

    expect(params.waypoints[0]?.name).toBe("Refuge");
    // A standalone point may be unnamed: the name that trims to nothing is left out.
    expect(params.waypoints[1]).not.toHaveProperty("name");
  });

  it("leaves out the icon of a point that has none, since a create never carries null", () => {
    const draft = previewToDraft(previewFixture());
    const [hut] = draft.waypoints;
    if (!hut) {
      throw new Error("expected a fixture waypoint");
    }
    const params = draftToConfirmParams(
      { ...draft, waypoints: [{ ...hut, icon: null, id: "marker", mode: "point", name: "" }] },
      context,
    );

    expect(params.waypoints[0]).not.toHaveProperty("icon");
    expect(params.waypoints[0]?.mode).toBe("point");
  });
});

describe("misnamedDraftWaypoints", () => {
  it("flags a point of interest with no name, and passes an unnamed point", () => {
    // A poi always carries a name, which the API enforces with a 400; a point may be a
    // bare marker.
    const draft = previewToDraft(previewFixture());
    const [hut] = draft.waypoints;
    if (!hut) {
      throw new Error("expected a fixture waypoint");
    }
    const unnamedPoi = { ...hut, id: "poi", name: "  " };
    const unnamedPoint = { ...hut, id: "point", mode: "point" as const, name: "" };

    expect(
      misnamedDraftWaypoints({ ...draft, waypoints: [hut, unnamedPoi, unnamedPoint] }),
    ).toEqual([unnamedPoi]);
  });

  it("flags a name outside 2 to 30 characters whatever the mode", () => {
    const draft = previewToDraft(previewFixture());
    const [hut] = draft.waypoints;
    if (!hut) {
      throw new Error("expected a fixture waypoint");
    }
    const short = { ...hut, id: "short", mode: "point" as const, name: "A" };
    const long = { ...hut, id: "long", name: "a".repeat(31) };

    expect(misnamedDraftWaypoints({ ...draft, waypoints: [short, long] })).toEqual([short, long]);
  });
});

/** Equals is mutual assignability, which is what a vocabulary twin has to satisfy. */
type Equals<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

const expectTrue = <T extends true>(): T => true as T;

describe("import codes", () => {
  it("parses exactly the wire's recommendation reasons and warnings", () => {
    // `satisfies` only proves the schemas are no wider than the wire enums; the type-level
    // check proves they are no narrower, so a code the contract adds fails here rather than
    // failing every preview that carries it.
    expectTrue<
      Equals<ImportRecommendationReason, z.infer<typeof importRecommendationReasonSchema>>
    >();
    expectTrue<Equals<ImportWarning, z.infer<typeof importWarningSchema>>>();

    expect(importRecommendationReasonSchema.safeParse("off-trail").success).toBe(true);
    expect(importRecommendationReasonSchema.safeParse("itineraries.import.off_trail").success).toBe(
      false,
    );
    expect(importWarningSchema.safeParse("track-empty").success).toBe(true);
    expect(importWarningSchema.safeParse("waypoints-truncated").success).toBe(true);
  });

  it("gives every code a sentence of its own in each language", () => {
    // The server sends neutral codes, so the copy is where they become words: every code
    // must land on a sentence, and no two codes may read the same.
    for (const words of [enStrings, frStudioStrings]) {
      const reasons = importRecommendationReasonSchema.options.map((reason) =>
        importReasonSentence(words, reason),
      );

      expect(reasons.every((sentence) => sentence.length > 0)).toBe(true);
      expect(new Set(reasons).size).toBe(reasons.length);

      const warnings = importWarningSchema.options.map((warning) =>
        importWarningSentence(words, warning),
      );
      expect(warnings.every((sentence) => sentence.length > 0)).toBe(true);
      expect(new Set(warnings).size).toBe(warnings.length);
    }

    expect(importReasonSentence(enStrings, "off-trail")).toBe("Routing left your track here.");
    expect(importWarningSentence(enStrings, "track-empty")).toBe(
      "One track in this file held nothing usable and was skipped.",
    );
    expect(importWarningSentence(enStrings, "waypoints-truncated")).toBe(
      "This file held more than 5,000 waypoints. Only the first 5,000 were kept.",
    );
    expect(importWarningSentence(frStudioStrings, "waypoints-truncated")).toBe(
      "Ce fichier contenait plus de 5 000 emplacements. Seuls les 5 000 premiers ont été conservés.",
    );
  });
});

describe("import schemas", () => {
  it("accepts the known provider ids and granularity values", () => {
    // The file formats a user uploads: an itinerary is imported from a file, never fetched
    // from another service. Pinned so the schema stays in step with the wire enum it
    // satisfies: a format the server accepts but the schema omits is unreachable.
    expect(importProviderIdSchema.options).toEqual(["gpx", "geojson", "kml", "kmz", "fit", "tcx"]);
    expect(importProviderIdSchema.safeParse("outdooractive").success).toBe(false);
    expect(() => importGranularitySchema.parse("auto")).not.toThrow();
    expect(() => importGranularitySchema.parse("single")).not.toThrow();
    expect(importGranularitySchema.safeParse("chunks").success).toBe(false);
  });

  it("validates the submission status discriminated union", () => {
    expect(importSubmissionStatusSchema.safeParse({ kind: "idle" }).success).toBe(true);
    // A change of option waiting for the others before its preview is sent.
    expect(importSubmissionStatusSchema.safeParse({ kind: "settling" }).success).toBe(true);
    expect(importSubmissionStatusSchema.safeParse({ kind: "ready" }).success).toBe(true);
    expect(
      importSubmissionStatusSchema.safeParse({ kind: "error", message: "bad file" }).success,
    ).toBe(true);
    // An error status must carry a non-empty message.
    expect(importSubmissionStatusSchema.safeParse({ kind: "error" }).success).toBe(false);
    expect(importSubmissionStatusSchema.safeParse({ kind: "error", message: "" }).success).toBe(
      false,
    );
  });

  it("validates the transient file handle as a File or null, rejecting other values", () => {
    const file = new File(["<gpx/>"], "track.gpx", { type: "application/gpx+xml" });

    expect(importFileSchema.safeParse(file).success).toBe(true);
    expect(importFileSchema.safeParse(null).success).toBe(true);
    expect(importFileSchema.safeParse("track.gpx").success).toBe(false);
    expect(importFileSchema.safeParse({ name: "track.gpx" }).success).toBe(false);
  });

  it("rejects a draft whose segment geometry is not a GeoJSON geometry", () => {
    const draft = previewToDraft(previewFixture());
    const broken = {
      ...draft,
      segments: draft.segments.map((segment, index) =>
        index === 0
          ? { ...segment, linestring: { ...segment.linestring, geojson: "not-geometry" } }
          : segment,
      ),
    };

    expect(itineraryDraftSchema.safeParse(broken).success).toBe(false);
  });
});

describe("routedSegmentToDraft", () => {
  const routed: LineString = {
    coordinates: [
      [6, 45],
      [6.1, 45.1],
      [6.2, 45.2],
    ],
    type: "LineString",
  };
  const segmentVias: [number, number][] = [
    [6, 45],
    [6.2, 45.2],
  ];

  /**
   * routedAnalysis + routedElevation are the already-converted route blocks a
   * suggest start-from threads in, so a test can prove the draft candidate carries
   * them through to the projected segment's bars and characteristics.
   */
  const routedAnalysis = {
    slopeInfo: [{ from_index: 0, to_index: 1, value: 7 }],
    surfaceInfo: [{ from_index: 0, to_index: 2, value: "gravel" as const }],
    trailDifficultyInfo: [{ from_index: 0, to_index: 2, value: "mountain-hiking" as const }],
    speedInfo: [],
    wayTypeInfo: [{ from_index: 0, to_index: 2, value: "path" as const }],
  };
  const routedElevation = {
    altitudeMax: 1800,
    altitudeMin: 900,
    ascent: 700,
    descent: 200,
    gradientMax: 14,
    gradientMin: -6,
  };

  it("builds a single snap-locked directions segment shaped like a directions previewToDraft segment", () => {
    const draft = routedSegmentToDraft({
      activityId: "act-1",
      analysis: routedAnalysis,
      color: "#1c7ed6",
      distanceMeters: 4321,
      durationSeconds: 900,
      elevation: routedElevation,
      name: "First Leg",
      routedGeometry: routed,
      vias: segmentVias,
    });

    // The whole draft round-trips through the same schema previewToDraft is
    // validated against, so the suggest draft and an import draft share one shape.
    expect(itineraryDraftSchema.safeParse(draft).success).toBe(true);

    expect(draft.activityId).toBe("act-1");
    expect(draft.waypoints).toEqual([]);
    expect(draft.segments).toHaveLength(1);

    const segment = draft.segments[0];
    // The chosen mode + the positional first-segment id + the passed name/color
    // match what previewToDraft seeds for a directions segment at index 0.
    expect(segment?.id).toBe("0");
    expect(segment?.mode).toBe("directions");
    expect(segment?.name).toBe("First Leg");
    expect(segment?.color).toBe("#1c7ed6");
    expect(segment?.speed).toBeNull();
    expect(segment?.recommendationReason).toBeNull();
    // A suggestion is always trail-snapped, so the segment is snap-locked (its row
    // hides the snap/exact toggle).
    expect(segment?.snapLocked).toBe(true);

    // The directions candidate carries the routed metrics, mode, AND the routed
    // elevation + analysis (an import directions candidate carries null for both).
    expect(segment?.directions?.mode).toBe("directions");
    expect(segment?.directions?.distance).toBe(4321);
    expect(segment?.directions?.duration).toBe(900);
    expect(segment?.directions?.analysis).toEqual(routedAnalysis);
    expect(segment?.directions?.elevation).toEqual(routedElevation);
    // The linestring candidate is always present so a toggle still renders, and it
    // wraps the same routed line so it carries the same elevation + analysis.
    expect(segment?.linestring.mode).toBe("linestring");
    expect(segment?.linestring.analysis).toEqual(routedAnalysis);
    expect(segment?.linestring.elevation).toEqual(routedElevation);
  });

  it("populates the projected segment's elevation fields and analysis bars from the candidate", () => {
    // draftToView projects the draft through draftSegmentToItinerary; a started-from
    // segment must surface the routed elevation + analysis on the persisted shape so
    // the docked profile shows its full characteristics + bars immediately.
    const segment = draftToView(
      routedSegmentToDraft({
        activityId: "act-1",
        analysis: routedAnalysis,
        color: "#1c7ed6",
        distanceMeters: 4321,
        durationSeconds: 900,
        elevation: routedElevation,
        name: "First Leg",
        routedGeometry: routed,
        vias: segmentVias,
      }),
    ).segments[0];

    expect(segment?.altitude_max).toBe(1800);
    expect(segment?.altitude_min).toBe(900);
    expect(segment?.ascent).toBe(700);
    expect(segment?.descent).toBe(200);
    expect(segment?.gradient_max).toBe(14);
    expect(segment?.gradient_min).toBe(-6);
    expect(segment?.surface_info).toEqual([{ from_index: 0, to_index: 2, value: "gravel" }]);
    expect(segment?.way_type_info).toEqual([{ from_index: 0, to_index: 2, value: "path" }]);
    expect(segment?.slope_info).toEqual([{ from_index: 0, to_index: 1, value: 7 }]);
  });

  it("carries the routed line for rendering and the vias for re-edit in the directions geometry", () => {
    const draft = routedSegmentToDraft({
      activityId: "act-1",
      analysis: null,
      color: "#1c7ed6",
      distanceMeters: null,
      durationSeconds: null,
      elevation: null,
      name: "First Leg",
      routedGeometry: routed,
      vias: segmentVias,
    });
    const geojson = draft.segments[0]?.directions?.geojson;

    // extractLineStrings reads the routed line (the elevation panel + rendering
    // path), and extractVias reads the MultiPoint seed points the segment-edit
    // engine re-opens on: exactly the two reads an import directions candidate
    // serves, so the suggest draft edits + commits through the same code paths.
    expect(extractLineStrings(geojson)).toEqual([routed]);
    expect(extractVias(geojson)).toEqual(segmentVias);
  });

  it("matches the directions-candidate geometry shape previewToDraft surfaces in directions mode", () => {
    // previewToDraft surfaces its directions segment's view geometry through
    // draftToView; routedSegmentToDraft must produce the same kind of geometry so
    // the studio renders a suggest draft identically. Both are a GeometryCollection
    // carrying a LineString (the itinerary) and a MultiPoint (the vias).
    const fromPreview = draftToView(previewToDraft(previewFixture())).segments[0]?.geojson;
    const fromRouted = draftToView(
      routedSegmentToDraft({
        activityId: "act-1",
        analysis: null,
        color: "#1c7ed6",
        distanceMeters: 4321,
        durationSeconds: 900,
        elevation: null,
        name: "First Leg",
        routedGeometry: routed,
        vias: segmentVias,
      }),
    ).segments[0]?.geojson;

    expect(fromPreview?.type).toBe("GeometryCollection");
    expect(fromRouted?.type).toBe("GeometryCollection");
    // Both flatten to exactly one LineString plus a readable via set.
    expect(extractLineStrings(fromRouted)).toHaveLength(1);
    expect(extractVias(fromRouted)).toEqual(segmentVias);
  });
});

describe("a routed line held as the freehand candidate", () => {
  /**
   * longRoute is a routed line of 12,000 positions, two straight legs of 6,000 meeting at a
   * corner at index 5,999: more than a freehand confirm takes, and reduced to its ends and that
   * corner when fitted.
   */
  const longRoute: LineString = { coordinates: cornerRoute(6000), type: "LineString" };

  /**
   * longRouteAnalysis bands the route by index: one band per leg, a band within the first leg
   * that holds no kept vertex of its own, and a stale band past the route's last vertex.
   */
  const longRouteAnalysis = {
    slopeInfo: [{ from_index: 100, to_index: 200, value: 4 }],
    speedInfo: [{ from_index: 11_999, to_index: 20_000, value: 3.5 }],
    surfaceInfo: [
      { from_index: 0, to_index: 5999, value: "gravel" as const },
      { from_index: 5999, to_index: 11_999, value: "asphalt" as const },
    ],
    trailDifficultyInfo: [],
    wayTypeInfo: [{ from_index: 0, to_index: 11_999, value: "path" as const }],
  };

  const draftOf = (routedGeometry: LineString): ItineraryDraft =>
    routedSegmentToDraft({
      activityId: "act-1",
      analysis: longRouteAnalysis,
      color: "#1c7ed6",
      distanceMeters: 11_400,
      durationSeconds: 9000,
      elevation: null,
      name: "Long Leg",
      routedGeometry,
      vias: [
        [6, 45],
        [6.05999, 45.06],
      ],
    });

  it("fits a routed line past the ceiling to its ends and corners, and leaves the routed candidate whole", () => {
    expect(longRoute.coordinates.length).toBeGreaterThan(MAX_SEGMENT_POSITIONS);
    const segment = draftOf(longRoute).segments[0];

    // The routed candidate still holds the whole route: a routed confirm reads only its vias.
    expect(extractLineStrings(segment?.directions?.geojson)).toEqual([longRoute]);
    // The freehand one holds the route's own positions at its ends and its corner, altitudes
    // included.
    expect(extractLines(segment?.linestring.geojson)).toEqual([
      {
        coordinates: [
          longRoute.coordinates[0],
          longRoute.coordinates[5999],
          longRoute.coordinates[11_999],
        ],
        type: "LineString",
      },
    ]);
    // The route's totals stand: the fit keeps its corners, and the confirm measures again.
    expect(segment?.linestring).toMatchObject({
      distance: 11_400,
      duration: 9000,
      mode: "linestring",
    });
  });

  it("moves the analysis bands onto the vertices the fit kept", () => {
    const fitted = draftOf(longRoute).segments[0]?.linestring.analysis;

    expect(fitted).toEqual({
      // A band within a leg closes onto the vertex at or before it, and draws no strip.
      slopeInfo: [{ from_index: 0, to_index: 0, value: 4 }],
      // A stale index past the route reads as its last vertex.
      speedInfo: [{ from_index: 2, to_index: 2, value: 3.5 }],
      // The legs still meet where they met: at the corner.
      surfaceInfo: [
        { from_index: 0, to_index: 1, value: "gravel" },
        { from_index: 1, to_index: 2, value: "asphalt" },
      ],
      trailDifficultyInfo: [],
      wayTypeInfo: [{ from_index: 0, to_index: 2, value: "path" }],
    });
    // The routed candidate keeps the bands it was read with.
    expect(draftOf(longRoute).segments[0]?.directions?.analysis).toBe(longRouteAnalysis);
  });

  it("confirms a routed line past the ceiling switched to freehand within the positions a confirm takes", () => {
    const draft = draftOf(longRoute);
    const switched: ItineraryDraft = {
      ...draft,
      segments: draft.segments.map((segment) => ({ ...segment, mode: "linestring" as const })),
    };

    const [sent] = draftToConfirmParams(switched, {
      activityId: "act-1",
      isPrivate: false,
      name: "Long Leg",
    }).segments;
    const positions = extractLines(sent?.geojson).flatMap((line) => line.coordinates);

    expect(sent?.mode).toBe("linestring");
    expect(positions.length).toBeLessThanOrEqual(MAX_SEGMENT_POSITIONS);
    expect(positions[0]).toEqual(longRoute.coordinates[0]);
    expect(positions.at(-1)).toEqual(longRoute.coordinates.at(-1));
    // Kept routed, the same draft sends the vias beside the whole route.
    const [routed] = draftToConfirmParams(draft, {
      activityId: "act-1",
      isPrivate: false,
      name: "Long Leg",
    }).segments;
    expect(routed?.mode).toBe("directions");
    expect(extractLineStrings(routed?.geojson)).toEqual([longRoute]);
  });

  it("holds a routed line within the ceiling as it is, with the bands it was read with", () => {
    // 10,000 positions: exactly what a freehand confirm takes.
    const atTheCeiling: LineString = { coordinates: cornerRoute(5000), type: "LineString" };
    expect(atTheCeiling.coordinates).toHaveLength(MAX_SEGMENT_POSITIONS);

    const linestring = draftOf(atTheCeiling).segments[0]?.linestring;

    expect(extractLines(linestring?.geojson)[0]).toBe(atTheCeiling);
    expect(linestring?.analysis).toBe(longRouteAnalysis);
  });

  it("answers a routed candidate with no analysis with no analysis, fitted or not", () => {
    const routed = draftOf(longRoute).segments[0]?.directions;
    if (!routed) {
      throw new Error("the draft holds no routed candidate");
    }

    expect(freehandCandidateOfRoute({ ...routed, analysis: null }).analysis).toBeNull();
  });
});

it("the import draft and the suggestion candidate take one geometry guard, by identity", () => {
  // One declaration, read by both: a guard written twice is one `typeof` from taking another view.
  expect(importCandidateSchema.shape.geojson).toBe(geometrySchema);
  expect(itineraryDraftWaypointSchema.shape.geojson).toBe(geometrySchema);
});
