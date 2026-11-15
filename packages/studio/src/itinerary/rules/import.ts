import type { LineString, MultiPoint, Position } from "geojson";
import * as z from "zod";

import type { RestSchema } from "@mountaya/client";
import {
  type ItinerarySegment,
  type ItineraryWaypoint,
  SEGMENT_EDIT_MODES,
} from "@mountaya/elements/data";
import { buildGeometryCollection, extractLines } from "@mountaya/elements/geo";
import { segmentColorAt } from "@mountaya/elements/style";

import { displayNameSchema } from "../../edit/rules/draftMetadata.js";
import type {
  ImportGranularity,
  ImportRecommendationReason,
  ImportWarning,
  ItineraryImportConfirmParams,
  ItineraryImportConfirmSegment,
  ItineraryImportConfirmWaypoint,
  ItineraryImportPreview,
} from "../../rules/types.js";
import { defaultSegmentName } from "../../segments/rules/naming.js";
import type { StudioStrings } from "../../strings/index.js";
import { waypointIconSchema } from "../../waypoints/rules/icons.js";
import { fitFreehandLines } from "./densify.js";
import {
  type LiveSegmentRouteAnalysis,
  type LiveSegmentRouteElevation,
  liveSegmentRouteAnalysisSchema,
  liveSegmentRouteElevationSchema,
  overlayRouteAnalysis,
} from "./liveSegment.js";
import { geometrySchema } from "./suggest.js";
import type { ItineraryViewSource } from "./view.js";

/**
 * importProviderIds is every import source the contract declares, each keyed by itself.
 *
 * The `satisfies` clause ties it to the generated `RestSchema.ImportProvider` in both directions: a
 * member the contract adds leaves a missing key, and a key the contract does not declare is an
 * excess property of the literal, so `tsc` fails either way.
 */
const importProviderIds = {
  gpx: "gpx",
  geojson: "geojson",
  kml: "kml",
  kmz: "kmz",
  fit: "fit",
  tcx: "tcx",
} as const satisfies { [K in RestSchema.ImportProvider]: K };

/**
 * importProviderIdSchema names the import sources the studio can ingest from: the
 * file formats a user uploads, since an itinerary is imported from a file and never
 * fetched from another service. It matches the wire ImportProvider. Zod-first because
 * the value selects which provider surface the import shell opens and is shared with
 * the open-import action, and the registry of provider surfaces keys off this id;
 * pinned to the wire type via `satisfies` so the two cannot drift.
 */
export const importProviderIdSchema = z.enum(importProviderIds);

/**
 * ImportProviderId names an import source, derived from importProviderIdSchema.
 */
export type ImportProviderId = z.infer<typeof importProviderIdSchema>;

/**
 * importGranularities is every way of slicing a source into segments the contract declares,
 * each keyed by itself.
 *
 * The `satisfies` clause ties it to the generated `RestSchema.ImportGranularity` in both
 * directions: a member the contract adds leaves a missing key, and a key the contract does not
 * declare is an excess property of the literal, so `tsc` fails either way.
 */
const importGranularities = {
  auto: "auto",
  single: "single",
} as const satisfies { [K in RestSchema.ImportGranularity]: K };

/**
 * importGranularitySchema is how the server should slice the source into
 * segments: `auto` lets the segmenter split on the source's own structure
 * (tracks, segments, large gaps), `single` collapses the whole source into one
 * segment. It matches the wire ImportGranularity. Zod-first because the value is
 * shared with the preview request and the import shell's granularity control;
 * pinned to the wire type via `satisfies` so the two cannot drift.
 */
export const importGranularitySchema = z.enum(importGranularities);

/**
 * importSegmentModeSchema is how a proposed segment's geometry is authored: `directions` (a
 * routed candidate) or `linestring` (a freehand line), the chosen-mode vocabulary the import
 * draft carries per segment. It is built from `SEGMENT_EDIT_MODES` of `@mountaya/elements/data`,
 * the one statement of the wire `SegmentMode`, so the import model stays a leaf that reads no
 * store.
 */
export const importSegmentModeSchema = z.enum(SEGMENT_EDIT_MODES);

/**
 * importWaypointModes is every waypoint mode the contract declares, each keyed by itself.
 *
 * The `satisfies` clause ties it to the generated `RestSchema.WaypointMode` in both directions: a
 * member the contract adds leaves a missing key, and a key the contract does not declare is an
 * excess property of the literal, so `tsc` fails either way.
 */
const importWaypointModes = {
  poi: "poi",
  point: "point",
} as const satisfies { [K in RestSchema.WaypointMode]: K };

/**
 * importWaypointModeSchema is a proposed waypoint's mode: `poi` (the source carried a mappable
 * icon) or `point` (a plain marker). It matches the wire WaypointMode and rides through the
 * draft unchanged. Pinned to the wire WaypointMode via `satisfies` so the two cannot drift.
 */
export const importWaypointModeSchema = z.enum(importWaypointModes);

/**
 * importRecommendationReasons is every reason for recommending the recorded line the contract
 * declares, each keyed by itself.
 *
 * The `satisfies` clause ties it to the generated `RestSchema.ImportRecommendationReason` in
 * both directions: a member the contract adds leaves a missing key, and a key the contract does
 * not declare is an excess property of the literal, so `tsc` fails either way.
 */
const importRecommendationReasons = {
  "route-failed": "route-failed",
  "directions-unsupported": "directions-unsupported",
  "route-deviates": "route-deviates",
  "off-trail": "off-trail",
} as const satisfies { [K in RestSchema.ImportRecommendationReason]: K };

/**
 * importRecommendationReasonSchema is why the server recommended the recorded line over
 * routing for a proposed segment: `route-failed` (routing produced no route),
 * `directions-unsupported` (the activity cannot be routed), `route-deviates` (the route strays
 * from the recording) or `off-trail` (the recording leaves the trail network here). A closed
 * set the contract names; a segment the server recommends routing for carries none, which the
 * draft holds as null. Pinned to the wire ImportRecommendationReason via `satisfies`, and to its
 * every member by the parity test beside this module.
 */
export const importRecommendationReasonSchema = z.enum(importRecommendationReasons);

/**
 * importWarnings is every import warning the contract declares, each keyed by itself, tied to the
 * generated `RestSchema.ImportWarning` in both directions as the recommendation reasons are.
 */
const importWarnings = {
  "track-empty": "track-empty",
  "waypoints-truncated": "waypoints-truncated",
} as const satisfies { [K in RestSchema.ImportWarning]: K };

/**
 * importWarningSchema is a non-fatal note about the source file as a whole: `track-empty` (a track
 * held nothing usable and was skipped) or `waypoints-truncated` (the file held more waypoints than
 * one import persists, so the preview proposes the first ones and leaves the rest out). A closed
 * set the contract names, pinned to the wire ImportWarning the same two ways as the
 * recommendation reason.
 */
export const importWarningSchema = z.enum(importWarnings) satisfies z.ZodType<ImportWarning>;

/**
 * importReasonCopy names the sentence each recommendation reason reads as, in the copy bundle's
 * `import.reason` section. A record over the wire enum, so a reason the contract adds refuses to
 * compile until it has words.
 */
const importReasonCopy = {
  "directions-unsupported": "directionsUnsupported",
  "off-trail": "offTrail",
  "route-deviates": "routeDeviates",
  "route-failed": "routeFailed",
} as const satisfies Record<ImportRecommendationReason, keyof StudioStrings["import"]["reason"]>;

/**
 * importWarningCopy names the sentence each import warning reads as, in the copy bundle's
 * `import.warning` section, exhaustive over the wire enum for the same reason.
 */
const importWarningCopy = {
  "track-empty": "trackEmpty",
  "waypoints-truncated": "waypointsTruncated",
} as const satisfies Record<ImportWarning, keyof StudioStrings["import"]["warning"]>;

/**
 * importReasonSentence is the sentence a proposed segment's recommendation reason reads as, in the
 * reader's language. The server sends a neutral code rather than copy, so this is where each code
 * meets its words; a renderer passes the bundle it already holds.
 */
export const importReasonSentence = (
  words: Pick<StudioStrings, "import">,
  reason: ImportRecommendationReason,
): string => words.import.reason[importReasonCopy[reason]];

/**
 * importWarningSentence is the sentence an import warning reads as, in the reader's language, on
 * the same terms as {@link importReasonSentence}.
 */
export const importWarningSentence = (
  words: Pick<StudioStrings, "import">,
  warning: ImportWarning,
): string => words.import.warning[importWarningCopy[warning]];

/**
 * importCandidateSchema is one authored geometry the draft can render for a
 * segment: its authoring mode and the GeoJSON geometry, the server's optional
 * distance + duration + ascent/descent metrics carried through for the row's
 * summary and for comparing one whole authoring mode against the other, and the
 * optional `elevation` summary + surface/way-type/slope `analysis` the profile
 * panel renders as its stat strip and its characteristic bands.
 *
 * Both draft flows seed those two blocks from the server's measurement of THIS
 * candidate (previewToDraft for an import, routedSegmentToDraft for a suggest), so
 * a staged draft shows its full profile before anything is created. Nothing
 * recomputes them while a draft is merely staged; the live recompute belongs to an
 * armed geometry edit, which overlays its own reading on top.
 *
 * `ascent`/`descent` are duplicated out of `elevation` deliberately: the editor's
 * live profile only ever measures the candidate currently chosen, so the cost of
 * switching modes cannot be stated without the other candidate's own figure, and
 * they survive on a candidate whose elevation block is incomplete.
 */
export const importCandidateSchema = z.object({
  analysis: liveSegmentRouteAnalysisSchema.nullable().default(null),
  ascent: z.number().nullable().default(null),
  descent: z.number().nullable().default(null),
  distance: z.number().nullable().default(null),
  duration: z.number().nullable().default(null),
  elevation: liveSegmentRouteElevationSchema.nullable().default(null),
  geojson: geometrySchema,
  mode: importSegmentModeSchema,
});

/**
 * ImportCandidate is one authored geometry option for a draft segment, derived
 * from importCandidateSchema.
 */
export type ImportCandidate = z.infer<typeof importCandidateSchema>;

/**
 * SEGMENT_SPEED_MIN_KMH is the lowest speed a segment states, in kilometers per hour.
 *
 * It is the contract's bound, the same wherever a segment's speed is written: a preview
 * proposes a speed of at least this or none, and a confirm refuses one under it. The draft
 * between the two reads it here, so a figure under the bound never reaches a draft
 * ({@link previewToDraft}) and a draft that holds one is not a draft
 * ({@link itineraryDraftSegmentSchema}).
 */
export const SEGMENT_SPEED_MIN_KMH = 0.01;

/**
 * itineraryDraftSegmentSchema is the editable shape of one proposed segment: a
 * stable client `id` the editor keys rows + the chosen-mode toggle on, the
 * currently-chosen `mode`, BOTH candidate geometries (`linestring` always
 * present, `directions` absent when the activity cannot be routed), the display
 * `name` + `color`, and the suggested `speed` in km/h (null = use the activity
 * default). Carrying both candidates lets the mode toggle flip between routed and
 * freehand geometry with no refetch; `draftToView` projects whichever the chosen
 * mode names. The speed is seeded from the preview's per-segment moving speed
 * (null when the source carried no timestamps) and the import speed control edits
 * it; the confirm threads it so the server computes the segment duration from it.
 * Zod-first as the declaration the draft's type is inferred from, and what a host validates a
 * draft of its own with. The studio builds its drafts typed (`previewToDraft`,
 * `routedSegmentToDraft`) and does not parse them again.
 */
const itineraryDraftSegmentSchema = z.object({
  color: z.string(),
  directions: importCandidateSchema.nullable().default(null),
  id: z.string(),
  linestring: importCandidateSchema,
  mode: importSegmentModeSchema,
  name: z.string(),
  /**
   * recommendationReason is why the server recommended the recorded line over routing, or null
   * when it recommended routing (and for a suggestion, which is routed by construction).
   */
  recommendationReason: importRecommendationReasonSchema.nullable(),
  /**
   * snapLocked hides the snap/exact mode toggle for this segment: a suggestion is
   * always trail-snapped, so routedSegmentToDraft sets it true and the segment row
   * shows no mode control. An import draft leaves it at the default false, keeping
   * the snap/exact toggle for a segment that carries both candidates.
   */
  snapLocked: z.boolean().default(false),
  speed: z.number().min(SEGMENT_SPEED_MIN_KMH).nullable().default(null),
});

/**
 * ItineraryDraftSegment is the editable shape of one proposed segment, derived from
 * itineraryDraftSegmentSchema.
 */
export type ItineraryDraftSegment = z.infer<typeof itineraryDraftSegmentSchema>;

/**
 * itineraryDraftWaypointSchema is the editable shape of one proposed waypoint: a
 * stable client `id`, the wire `mode`, the point `geojson`, the display `name`,
 * and the optional `icon` (the renderer / sprite vocabulary, reusing the shared
 * waypointIconSchema; null when the source symbol could not be mapped). Carried
 * through the draft so the user can edit or drop a waypoint before confirming.
 */
export const itineraryDraftWaypointSchema = z.object({
  geojson: geometrySchema,
  icon: waypointIconSchema.nullable().default(null),
  id: z.string(),
  mode: importWaypointModeSchema,
  name: z.string(),
});

/**
 * ItineraryDraftWaypoint is the editable shape of one proposed waypoint, derived
 * from itineraryDraftWaypointSchema.
 */
export type ItineraryDraftWaypoint = z.infer<typeof itineraryDraftWaypointSchema>;

/**
 * itineraryDraftSchema is the whole editable import draft: the activity scope the
 * preview resolved and the two editable entity lists. It is the working copy the
 * import editor mutates (mode toggles, renames, drops) before the confirm turns
 * it into a persisted itinerary. It is the declaration `ItineraryDraft` is inferred from, and
 * what a host validates a draft of its own with. The studio does not parse with it, because
 * nothing it builds can fail it: the preview is validated where it arrives, against the
 * vocabularies this schema names, and `previewToDraft` reads the one member that parse leaves
 * unbounded, a segment's speed, as none when it is under {@link SEGMENT_SPEED_MIN_KMH}.
 */
export const itineraryDraftSchema = z.object({
  activityId: z.string().nullable().default(null),
  segments: z.array(itineraryDraftSegmentSchema),
  waypoints: z.array(itineraryDraftWaypointSchema),
});

/**
 * ItineraryDraft is the whole editable import draft, derived from itineraryDraftSchema.
 */
export type ItineraryDraft = z.infer<typeof itineraryDraftSchema>;

/**
 * importSubmissionStatusSchema is the import flow's progress, a discriminated
 * union on `kind`: `idle` (the shell is open, nothing submitted), `settling` (an
 * option a preview depends on changed, and its preview waits for the options to
 * stop changing before it is sent), `previewing` (the preview request is in
 * flight), `ready` (a preview resolved into a draft the user is editing),
 * `confirming` (the confirm request is in flight), and an error carrying a
 * human-readable `message`. Zod-first because the value drives the shell's
 * button + banner state and is shared with the status-set action.
 *
 * While the status is `settling` or `previewing` over a staged draft, that draft
 * is the one the pending preview replaces: the options on the session are already
 * the changed ones, and a confirm is refused until the preview lands or fails.
 *
 * An error may also name a `reason`, for the failure classes the panel answers
 * with advice rather than with the server's own sentence. `timeout` is the one
 * that exists: the request outlived its budget, so the message that came back is
 * opaque by construction and the useful reply is what would make the work smaller.
 * It stays a small enum owned here rather than the tool bus's ToolErrorCode, so this
 * rule depends on nothing of the bus.
 */
export const importSubmissionStatusSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("idle") }),
  z.object({ kind: z.literal("settling") }),
  z.object({ kind: z.literal("previewing") }),
  z.object({ kind: z.literal("ready") }),
  z.object({ kind: z.literal("confirming") }),
  z.object({
    kind: z.literal("error"),
    message: z.string().min(1),
    reason: z.enum(["timeout"]).optional(),
  }),
]);

/**
 * ImportSubmissionStatus is the import flow's progress state, derived from
 * importSubmissionStatusSchema.
 */
export type ImportSubmissionStatus = z.infer<typeof importSubmissionStatusSchema>;

/**
 * ImportSession is the open import shell state: the chosen provider, the activity
 * the preview resolved (null until a preview lands), the editable itinerary
 * `name`, the owning `organizationId`, the segmentation `granularity`, whether the
 * imported itinerary is `isPrivate`, the transient `file` the import reads, the
 * submission `status`, the raw `preview` the server returned, and the editable
 * `draft` projected from it.
 *
 * The `file` is a live File handle: it is validated only as an `instanceof File`
 * and is deliberately kept OUT of any serializable schema (it never round-trips
 * through JSON, a snapshot, or an agent call); every other field is plain data.
 * Mirrors the videoExport slot's "the slice holds the serializable view, the
 * non-serializable handle lives beside it" split.
 */
export interface ImportSession {
  activityId: string | null;
  /**
   * collectionIds is the set of collections the imported itinerary will be added
   * to once it lands. Seeded empty; the shell's collection picker writes the chosen
   * ids and the confirm attaches them best-effort after the create. Like the name +
   * privacy + owner, it does not change what the preview resolves, so writing it
   * never re-previews.
   */
  collectionIds: string[];
  draft: ItineraryDraft | null;
  /**
   * draftGranularity is the granularity the staged `draft` was previewed under, or null while no
   * draft is staged or where one was staged without naming it. With the activity the draft
   * carries, it says which options the draft on screen answers for, so a change of option that
   * brings the session back to them previews nothing.
   */
  draftGranularity: ImportGranularity | null;
  /**
   * draftId names the working copy `draft` is, or is null while no draft is staged. It is
   * minted when a draft is staged and kept while that draft is edited, so two readings of the
   * session that carry the same `draftId` hold one working copy, and a preview read again
   * stages another under the same positional ids. Only equality means anything.
   */
  draftId: number | null;
  file: File | null;
  granularity: ImportGranularity;
  /**
   * isPrivate is whether the confirm persists the imported itinerary as private.
   * Seeded to match the itinerary CREATE flow's default (private) so an import a
   * user never touches the privacy toggle on lands with the same visibility a
   * fresh create would; the shell's privacy Switch flips it and the confirm reads
   * it.
   */
  isPrivate: boolean;
  name: string;
  /**
   * organizationId is the organization that will own the imported itinerary, or
   * null to let the server default to the authenticated user's organization. The
   * shell's OrganizationSelect seeds it to the user's default writable org and
   * writes the chosen id; the preview + confirm thread it so a cross-org import
   * targets the right owner. Null when the user has no writable organization (the
   * selector renders nothing), in which case neither request sends organization_id.
   */
  organizationId: string | null;
  preview: ItineraryImportPreview | null;
  provider: ImportProviderId;
  /**
   * sessionId names this open of the import shell. It is minted when the session opens and
   * kept by every setter, so two readings that carry the same `sessionId` are one session and
   * a second open is another. Only equality means anything.
   */
  sessionId: number;
  status: ImportSubmissionStatus;
}

/**
 * importFileSchema validates the transient upload handle: a real File instance,
 * or null when no file is held (before a pick). It is the
 * ONLY validator the File goes through: the File is never embedded in
 * itineraryDraftSchema or any other serializable schema, so a snapshot or an agent
 * payload cannot smuggle a non-File through. Kept as a standalone schema so the
 * set-file action can assert at its boundary without dragging the File into the
 * draft's shape.
 */
export const importFileSchema = z.instanceof(File).nullable();

/**
 * WireCandidate is one server-measured candidate as the preview carries it. The
 * linestring slot is always present and the directions slot is not, so the
 * projection below is written against the present shape and the caller handles
 * absence.
 */
type WireCandidate = NonNullable<ItineraryImportPreview["segments"][number]["directions"]>;

/**
 * analysisFromPreview projects a candidate's surface/way-type/slope/trail-difficulty
 * stretches into the camelCase block the profile reads. The element shape is already
 * identical on both sides (an inclusive index window and a classified value), so only
 * the outer keys are renamed.
 *
 * The server omits an array it measured nothing for, and a candidate that measured
 * nothing at all gets no block: the empty arrays a partial projection would produce read
 * as "measured, found nothing", which is a different claim from "not measured" and the
 * one the overlay treats as authoritative.
 *
 * The presence check names the four families the PREVIEW wire carries. The live analysis
 * has a fifth, the resolved speed, which ProposedCandidate does not publish, so it
 * cannot make a candidate count as measured and is projected empty below.
 */
const analysisFromPreview = (candidate: WireCandidate): LiveSegmentRouteAnalysis | null => {
  if (
    !candidate.slope_info &&
    !candidate.surface_info &&
    !candidate.trail_difficulty_info &&
    !candidate.way_type_info
  ) {
    return null;
  }

  return {
    slopeInfo: candidate.slope_info ?? [],
    // The preview wire carries no resolved-speed band: ProposedCandidate publishes the
    // other four families and not this one, so there is nothing to read rather than
    // something omitted. Empty is the only honest projection: the commit's refetch is
    // where an imported segment's speed bands arrive from.
    speedInfo: [],
    surfaceInfo: candidate.surface_info ?? [],
    trailDifficultyInfo: candidate.trail_difficulty_info ?? [],
    wayTypeInfo: candidate.way_type_info ?? [],
  };
};

/**
 * elevationFromPreview projects a candidate's elevation summary into the camelCase
 * block the profile's stat strip reads.
 *
 * All six numbers or none. The block is a single measurement of one line, and half of
 * one would let the strip state an altitude range beside an ascent that came from a
 * different reading, so a candidate missing any part of it keeps the neutral nulls
 * and the strip simply omits those cells.
 */
const elevationFromPreview = (candidate: WireCandidate): LiveSegmentRouteElevation | null => {
  const { altitude_max, altitude_min, ascent, descent, gradient_max, gradient_min } = candidate;

  if (
    altitude_max == null ||
    altitude_min == null ||
    ascent == null ||
    descent == null ||
    gradient_max == null ||
    gradient_min == null
  ) {
    return null;
  }

  return {
    altitudeMax: altitude_max,
    altitudeMin: altitude_min,
    ascent,
    descent,
    gradientMax: gradient_max,
    gradientMin: gradient_min,
  };
};

/**
 * candidateFromWire projects one present wire ProposedCandidate into the draft's
 * ImportCandidate: the mode, the geometry, the summary metrics, and the elevation +
 * analysis blocks the profile renders.
 *
 * Those two blocks are carried, not dropped. Nothing recomputes them for a staged
 * draft (the live recompute runs only inside an armed geometry edit), so leaving
 * them null would not defer to a later measurement but discard the only one there
 * is, and the panel would show a bare curve with no surface, way-type or difficulty
 * bands and an empty altitude/ascent/descent strip. They ride on BOTH candidates so
 * the profile follows a snap/exact toggle, which is the same reason the scalar
 * ascent/descent are carried on both.
 */
const candidateFromWire = (candidate: WireCandidate): ImportCandidate => ({
  analysis: analysisFromPreview(candidate),
  ascent: candidate.ascent ?? null,
  descent: candidate.descent ?? null,
  distance: candidate.distance ?? null,
  duration: candidate.duration ?? null,
  elevation: elevationFromPreview(candidate),
  geojson: candidate.geojson,
  mode: candidate.mode,
});

/**
 * candidateFromPreview is candidateFromWire for a slot that may be empty. It returns
 * null when the source candidate is absent (a directions candidate the server omitted
 * because the activity cannot be routed), so the draft segment's `directions` slot stays
 * null and the mode toggle offers only linestring.
 */
const candidateFromPreview = (
  candidate: ItineraryImportPreview["segments"][number]["directions"],
): ImportCandidate | null => (candidate ? candidateFromWire(candidate) : null);

/**
 * draftSpeedFromPreview reads a proposed segment's moving speed into the draft's: the figure
 * when it is at least {@link SEGMENT_SPEED_MIN_KMH}, and null otherwise.
 *
 * The preview's speed is best-effort, and the parse where the preview arrives holds it to a
 * number and no more. The draft holds a speed of at least the contract's minimum or none, and
 * null is how a segment asks for the activity default. So a speed the draft cannot hold (one
 * under the minimum, zero and negatives included, or no finite number) reads as an absent one
 * does, where carrying it would stage a draft its own schema refuses and send the confirm a
 * speed the server refuses.
 */
const draftSpeedFromPreview = (speed: number | null | undefined): number | null =>
  speed != null && Number.isFinite(speed) && speed >= SEGMENT_SPEED_MIN_KMH ? speed : null;

/**
 * previewToDraft projects a wire ItineraryImportPreview into the editable ItineraryDraft the
 * import editor mutates.
 *
 * Each segment seeds its chosen `mode` from the server `recommendation`, carries BOTH candidate
 * geometries (so the mode toggle needs no refetch), and gets a stable client id (its index) the
 * editor keys rows on, since the preview has no server ids yet. Its display `name` and `color`
 * are assigned positionally (`Segment #N`, 1-based, and the palette swatch at the segment's
 * index), exactly as the persisted editor's add-segment control names and colors a fresh
 * segment, OVERRIDING whatever name/color the preview carried so an imported draft and a
 * hand-built itinerary read the same. Names and colors are seeded positionally once here; any
 * rename or recolor the user makes afterward is preserved, so deleting a mid-list segment can
 * leave the seeded defaults non-contiguous.
 *
 * Each waypoint carries through unchanged with its own client id. The activity is read off the
 * preview's first segment-free top level; a preview always resolves an activity, so it is
 * carried straight through.
 *
 * A segment's speed is carried when it is at least {@link SEGMENT_SPEED_MIN_KMH} and read as
 * none otherwise, so the draft built from any preview the arrival parse admits satisfies
 * {@link itineraryDraftSchema}.
 */
export const previewToDraft = (preview: ItineraryImportPreview): ItineraryDraft => ({
  activityId: preview.activity_id ?? null,
  segments: preview.segments.map((segment, index) => ({
    // The display name + color are positional, matching the persisted editor's
    // add-segment flow: defaultSegmentName / segmentColorAt by array index. They
    // override the preview's own name/color so the source order reads as
    // "Segment #1", "Segment #2", … against an even spread of palette hues.
    color: segmentColorAt(index),
    directions: candidateFromPreview(segment.directions),
    id: String(index),
    // linestring is always present on the wire; project it through the same
    // projection as the directions slot so a directions-less segment still has a
    // geometry to render, and so the two candidates can never come to describe
    // themselves differently.
    linestring: candidateFromWire(segment.linestring),
    // Seed the chosen mode from the server recommendation: the user can override
    // it in the editor, but the draft opens on what the server suggests.
    mode: segment.recommendation,
    name: defaultSegmentName(index),
    recommendationReason: segment.recommendation_reason,
    // An import segment is never snap-locked, so the row keeps its snap/exact
    // toggle (a suggestion sets this true to hide the toggle).
    snapLocked: false,
    // Seed the suggested moving speed (km/h) the server derived from the source's
    // per-point timing; null when the source carried no timestamps, in which case
    // the segment falls back to the activity default until the user sets one.
    speed: draftSpeedFromPreview(segment.speed),
  })),
  waypoints: preview.waypoints.map((waypoint, index) => ({
    geojson: waypoint.geojson,
    icon: waypoint.icon ?? null,
    id: String(index),
    mode: waypoint.mode,
    name: waypoint.name ?? "",
  })),
});

/**
 * RoutedSegmentDraftParams is the input to {@link routedSegmentToDraft}: a chosen
 * route already resolved into the vias the router was asked to route through, the
 * routed `routedGeometry` LineString the server echoed, its `distanceMeters` and
 * `durationSeconds` metrics, and the display `name` + `color` the segment carries.
 * The `activityId` scopes the draft so a later geometry edit can resolve the
 * activity to re-route under (the draft sink reads it). The caller routes first,
 * then hands the result here: the builder is pure and does no I/O.
 */
interface RoutedSegmentDraftParams {
  activityId: string | null;
  /**
   * analysis is the routed surface/way-type/slope analysis the started-from
   * segment carries, already converted to the persisted snake_case + REST shape.
   * Null when the route carried none, in which case the draft segment's profile
   * shows no analysis bands until a re-edit routes one.
   */
  analysis: LiveSegmentRouteAnalysis | null;
  color: string;
  distanceMeters: number | null;
  durationSeconds: number | null;
  /**
   * elevation is the routed elevation summary the started-from segment carries,
   * so the draft's profile shows the altitude/gradient characteristics
   * immediately. Null when the itinerary carried no elevation (a 2D-only response).
   */
  elevation: LiveSegmentRouteElevation | null;
  name: string;
  routedGeometry: LineString;
  vias: Position[];
}

/**
 * analysisOnKept moves a route's analysis onto the vertices a fit kept of its lines
 * ({@link fitFreehandLines}): `kept` names them per line, as indices into `lines`.
 *
 * A band addresses the lines laid end to end, so each of its indices moves to the kept vertex at
 * or before it. The bands stay in order and keep meeting where they met; one that held no kept
 * vertex of its own closes onto a single one, which the profile draws no strip for. An index past
 * the lines reads as their last vertex, as the profile reads it.
 */
const analysisOnKept = (
  analysis: LiveSegmentRouteAnalysis,
  lines: readonly LineString[],
  kept: readonly (readonly number[])[],
): LiveSegmentRouteAnalysis => {
  // The index each vertex of the lines laid end to end takes on the fitted lines.
  const moved: number[] = [];
  let fitted = -1;
  lines.forEach((line, at) => {
    const keptHere = kept[at] ?? [];
    let next = 0;
    for (let index = 0; index < line.coordinates.length; index += 1) {
      if (keptHere[next] === index) {
        fitted += 1;
        next += 1;
      }
      moved.push(Math.max(fitted, 0));
    }
  });

  const at = (index: number): number => moved[Math.min(Math.max(index, 0), moved.length - 1)] ?? 0;
  const move = <Entry extends { from_index: number; to_index: number }>(
    entries: readonly Entry[],
  ): Entry[] =>
    entries.map((entry) => ({
      ...entry,
      from_index: at(entry.from_index),
      to_index: at(entry.to_index),
    }));

  return {
    slopeInfo: move(analysis.slopeInfo),
    speedInfo: move(analysis.speedInfo),
    surfaceInfo: move(analysis.surfaceInfo),
    trailDifficultyInfo: move(analysis.trailDifficultyInfo),
    wayTypeInfo: move(analysis.wayTypeInfo),
  };
};

/**
 * freehandCandidateOfRoute builds the `linestring` candidate a draft segment holds beside its
 * routed one: the routed line alone, as a collection of its lines, so a switch of engine to
 * freehand still draws a geometry and still confirms.
 *
 * A routed confirm counts only the vias, so a routed line is held at any length, while a freehand
 * confirm counts every position it sends against `MAX_SEGMENT_POSITIONS`. A routed line past
 * that ceiling is therefore fitted to it ({@link fitFreehandLines}), as the API fits a routed
 * line it converts to freehand, and its analysis bands, which address its vertices by index, move
 * onto the vertices kept ({@link analysisOnKept}). A line within the ceiling is held as it is. The
 * distance, the duration and the elevation summary stay the route's either way: the fit keeps the
 * line's corners, and the confirm measures again what it stores.
 *
 * It reads the routed candidate and never changes it.
 *
 * @param routed - The `directions` candidate: the routed line beside the MultiPoint of its vias.
 * @returns The `linestring` candidate.
 */
export const freehandCandidateOfRoute = (routed: ImportCandidate): ImportCandidate => {
  const lines = extractLines(routed.geojson);
  const kept = fitFreehandLines(lines.map((line) => line.coordinates));
  if (kept === null) {
    return { ...routed, geojson: buildGeometryCollection(lines), mode: "linestring" };
  }

  const fitted = lines.map(
    (line, at): LineString => ({
      coordinates: (kept[at] ?? [])
        .map((index) => line.coordinates[index])
        .filter((position): position is Position => position !== undefined),
      type: "LineString",
    }),
  );

  return {
    ...routed,
    analysis: routed.analysis === null ? null : analysisOnKept(routed.analysis, lines, kept),
    geojson: buildGeometryCollection(fitted),
    mode: "linestring",
  };
};

/**
 * routedSegmentToDraft builds an ItineraryDraft carrying a single DIRECTIONS segment from an
 * already-routed segment, shaped EXACTLY like the directions segment previewToDraft produces, so
 * the suggest draft edits + commits through the identical code paths an imported directions
 * draft does.
 *
 * The directions candidate geometry is the single-level GeometryCollection the wire contract
 * uses ({@link buildGeometryCollection}), carrying BOTH the routed LineString (which
 * extractLineStrings reads for rendering + the elevation profile) AND a MultiPoint of the vias
 * (which extractVias reads to seed the segment-edit engine on re-edit), matching the directions
 * candidate previewToDraft carries off the wire. The always-present linestring candidate wraps
 * the same routed line so a toggle to freehand still renders a geometry: a collection of that one
 * line, which the confirm accepts in place of the bare line and the API never answers, since a
 * linestring candidate it proposes is the bare line or the line beside its drawn vertices. The
 * readers flatten each shape alike. A routed line past the positions a freehand confirm takes is
 * fitted to them there ({@link freehandCandidateOfRoute}). The chosen `mode` is directions, the
 * id is the first-segment id ("0") the editor keys rows on, and the recommendation reason is null
 * (a routed segment carries none).
 *
 * Pure: it reads no store and calls no API, so the caller routes first and then builds the draft
 * deterministically.
 */
export const routedSegmentToDraft = (params: RoutedSegmentDraftParams): ItineraryDraft => {
  // The vias MultiPoint rides in the directions candidate's collection so a
  // re-edit's extractVias reads the same seed points the itinerary was built from;
  // the routed LineString rides alongside it for rendering + the elevation panel,
  // matching the [routedLine, vias] shape a preview's directions candidate carries.
  const viasGeometry: MultiPoint = { coordinates: params.vias, type: "MultiPoint" };
  const directions: ImportCandidate = {
    // The routed elevation + analysis ride on the directions candidate so
    // the started-from draft's profile shows its full characteristics
    // (chart + the surface/way-type/slope bars) before any re-edit. The
    // scalar ascent/descent come off that same block rather than being
    // measured twice.
    analysis: params.analysis,
    ascent: params.elevation?.ascent ?? null,
    descent: params.elevation?.descent ?? null,
    distance: params.distanceMeters,
    duration: params.durationSeconds,
    elevation: params.elevation,
    geojson: buildGeometryCollection([params.routedGeometry, viasGeometry]),
    mode: "directions",
  };

  return {
    activityId: params.activityId,
    segments: [
      {
        color: params.color,
        directions,
        id: "0",
        // The linestring candidate wraps the SAME routed line, so it carries
        // the same elevation + analysis for a toggle-to-freehand to keep the
        // profile.
        linestring: freehandCandidateOfRoute(directions),
        mode: "directions",
        name: params.name,
        recommendationReason: null,
        snapLocked: true,
        speed: null,
      },
    ],
    waypoints: [],
  };
};

/**
 * chosenCandidate returns the candidate geometry a draft segment's chosen mode
 * names: the directions candidate when the segment is in directions mode AND that
 * candidate exists, otherwise the always-present linestring. The fallback keeps
 * the projection total: a segment left (or seeded) in directions mode with no
 * directions candidate still renders its freehand line rather than vanishing.
 *
 * The one statement of the choice: the draft's list, its confirm and its map preview
 * (`chosenAndOther`) all read it.
 */
export const chosenCandidate = (segment: ItineraryDraftSegment): ImportCandidate =>
  segment.mode === "directions" && segment.directions ? segment.directions : segment.linestring;

/**
 * draftSegmentToItinerary projects one draft segment into the persisted ItinerarySegment shape
 * the editor's segment list + elevation panel read.
 *
 * The geometry is the chosen candidate's; the id, name, color, and mode carry through. The
 * altitude/gradient fields + the surface/way-type/slope analysis are overlaid from the CHOSEN
 * candidate's elevation + analysis, which is what makes the profile follow a snap/exact toggle
 * rather than describing whichever candidate happened to be seeded. A candidate the server
 * measured nothing for keeps the neutral nulls and the empty analysis arrays the API boundary
 * normalizes an absent analysis to (the same stance synthesizeDraftSegment takes for a
 * from-scratch edit), and the panel's bands and stat cells drop out rather than showing zeroes.
 * The itinerary scope is empty (a preview has no itinerary id), which the `preview`-mode view
 * tolerates, and the group is null: groups are display metadata over a persisted chain, so a
 * draft segment belongs to none.
 */
const draftSegmentToItinerary = (segment: ItineraryDraftSegment): ItinerarySegment => {
  const candidate = chosenCandidate(segment);
  const base: ItinerarySegment = {
    altitude_max: null,
    altitude_min: null,
    ascent: null,
    color: segment.color,
    created_at: new Date(0),
    created_by: { id: "" },
    descent: null,
    description: null,
    distance: candidate.distance,
    duration: candidate.duration,
    geojson: candidate.geojson,
    gradient_max: null,
    gradient_min: null,
    group_id: null,
    id: segment.id,
    itinerary_id: "",
    mode: segment.mode,
    name: segment.name,
    position: 0,
    revision: 0,
    road_access_info: null,
    slope_info: [],
    speed: segment.speed,
    speed_info: [],
    start_at: null,
    steps: [],
    surface_info: [],
    trail_difficulty_info: [],
    way_type_info: [],
  };

  // Overlay the server's elevation + analysis for this candidate; a null block
  // leaves the neutral seed untouched, so a candidate nothing was measured for
  // renders as a bare curve rather than as a flat one.
  return overlayRouteAnalysis(base, {
    analysis: candidate.analysis ?? undefined,
    elevation: candidate.elevation ?? undefined,
  });
};

/**
 * draftWaypointToItinerary projects one draft waypoint into the persisted
 * ItineraryWaypoint shape. The geometry, mode, name, and icon carry through; the
 * position is the array index (waypoints are ordered by their draft order); the
 * remaining required fields are the neutral seed until a confirm persists the
 * real entity. Color defaults to null so the marker falls back to the activity
 * tint, matching the persisted contract.
 */
const draftWaypointToItinerary = (
  waypoint: ItineraryDraftWaypoint,
  position: number,
): ItineraryWaypoint => ({
  color: null,
  // The five enrichment fields take their absent states. A draft states nothing
  // about the place it marks; the commit's refetch replaces this row with the
  // server's, which is where any real enrichment arrives from.
  amenities: [],
  contact: null,
  media: null,
  properties: null,
  timing: null,
  created_at: new Date(0),
  created_by: { id: "" },
  description: null,
  geojson: waypoint.geojson,
  icon: waypoint.icon,
  id: waypoint.id,
  itinerary_id: "",
  mode: waypoint.mode,
  name: waypoint.name,
  position,
  revision: 0,
});

/**
 * draftToView projects an ItineraryDraft into the ItineraryViewSource render-model
 * the studio editor consumes: the same shape a persisted itinerary narrows to,
 * so the segment list, waypoint list, and elevation panel render an import
 * preview through one path. Each segment surfaces with its CHOSEN candidate's
 * geometry (the mode toggle's effect is visible immediately), each waypoint with
 * its current attributes. The view's id is null (a preview has no server id) and
 * the activity carries through from the draft.
 */
export const draftToView = (draft: ItineraryDraft): ItineraryViewSource => ({
  activity_id: draft.activityId,
  id: null,
  segments: draft.segments.map(draftSegmentToItinerary),
  waypoints: draft.waypoints.map(draftWaypointToItinerary),
});

/**
 * ConfirmContext is the small bag of confirm-only fields draftToConfirmParams
 * folds into the draft: the user-typed `name`, the `isPrivate` flag, the resolved
 * `activityId`, and the optional owning `organizationId`. These live in the import
 * session beside the draft (the draft itself models only the editable entities),
 * so the adapter takes them as an explicit argument rather than reading them back
 * off the draft. `organizationId` is null/absent when the user has no writable
 * organization, in which case the confirm omits `organization_id` and the server
 * defaults to the caller's organization.
 */
interface ConfirmContext {
  activityId: string;
  isPrivate: boolean;
  name: string;
  organizationId?: string | null | undefined;
}

/**
 * draftSegmentToConfirm projects one draft segment into the wire confirm shape:
 * the CHOSEN candidate's mode + defining geometry, the segment name, its color
 * (omitted when the draft has none, so the server falls back to the activity
 * tint), and the suggested `speed` in km/h (omitted when the draft has none, so the
 * server uses the activity default). A confirm creates, and a create never carries
 * `null`: a field it has no value for is left out. Every OTHER metric is recomputed
 * server-side from the geometry at confirm time, so none is sent; the speed is the
 * one input the server consumes to compute the segment's duration.
 */
const draftSegmentToConfirm = (segment: ItineraryDraftSegment): ItineraryImportConfirmSegment => {
  const candidate = chosenCandidate(segment);

  return {
    ...(segment.color === "" ? {} : { color: segment.color }),
    geojson: candidate.geojson,
    mode: candidate.mode,
    name: segment.name,
    ...(segment.speed === null ? {} : { speed: segment.speed }),
  };
};

/**
 * misnamedDraftWaypoints lists the draft waypoints the API would refuse for their name: a `poi`
 * with no name of 2 to 30 characters, and a `point` whose name is there but outside that range. A
 * `point` with no name at all is fine; that is what a standalone marker may be.
 *
 * The server proposes a name for every point of interest, so a draft reaches here with one; this
 * is what catches the edit that took it away, before the confirm sends a draft the API answers
 * with a 400.
 */
export const misnamedDraftWaypoints = (draft: ItineraryDraft): ItineraryDraftWaypoint[] =>
  draft.waypoints.filter((waypoint) => {
    const name = waypoint.name.trim();

    return name === "" ? waypoint.mode === "poi" : !displayNameSchema.safeParse(name).success;
  });

/**
 * draftWaypointToConfirm projects one draft waypoint into the wire confirm shape:
 * its mode, point geometry, name, and icon. The draft carries no free-text
 * description (the preview surfaces none into the editable shape), so none is sent.
 * A name that trims to nothing is omitted, which leaves a `point` unnamed; a `poi`
 * always carries one, because the confirm refuses a draft that
 * {@link misnamedDraftWaypoints} flags. A draft with no icon omits it too, since a
 * create never carries `null`.
 */
const draftWaypointToConfirm = (
  waypoint: ItineraryDraftWaypoint,
): ItineraryImportConfirmWaypoint => {
  const name = waypoint.name.trim();

  return {
    geojson: waypoint.geojson,
    ...(waypoint.icon === null ? {} : { icon: waypoint.icon }),
    mode: waypoint.mode,
    ...(name === "" ? {} : { name }),
  };
};

/**
 * draftToConfirmParams projects an ItineraryDraft plus the confirm-only context
 * (name, privacy, activity, owning organization) into the wire
 * ItineraryImportConfirmParams the confirm endpoint persists. Each segment
 * surfaces with its CHOSEN candidate's mode + geometry (the mode toggle's effect
 * is what gets written), each waypoint with its current attributes; metrics are
 * recomputed server-side, so only the defining geometry rides through. The
 * `organization_id` is set only when the context carries one: a null/absent owner
 * leaves the field off so the server defaults to the caller's organization. Pure: it reads no
 * store, so the confirm tool can build the request body deterministically from the
 * draft it holds.
 */
export const draftToConfirmParams = (
  draft: ItineraryDraft,
  context: ConfirmContext,
): ItineraryImportConfirmParams => ({
  activity_id: context.activityId,
  is_private: context.isPrivate,
  name: context.name,
  // Omit organization_id when the context has none so the server defaults to the
  // authenticated user's org; set it to the chosen id otherwise.
  ...(context.organizationId ? { organization_id: context.organizationId } : {}),
  segments: draft.segments.map(draftSegmentToConfirm),
  waypoints: draft.waypoints.map(draftWaypointToConfirm),
});
