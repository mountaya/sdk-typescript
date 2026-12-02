/**
 * Itineraries: the verbs that open, rename, duplicate, publish, import, suggest and export one,
 * and the ones that select, rename or remove one of its parts.
 *
 * One namespace per module, assembled in {@link studioToolContracts}. The split is not filing: a
 * namespace is the unit a consumer adopts and the unit a reviewer reads, and a single table of
 * every verb in the studio is neither.
 *
 * A `studio.itinerary` verb another topic implements is stated in that topic's own contracts,
 * in a module of this name.
 */

import * as z from "zod";

import { METERS_PER_KILOMETER } from "@mountaya/elements/units";

import {
  emptyInput,
  itineraryDialogInput,
  itineraryEmphasisSchema,
  itineraryRefInput,
  lngLatSchema,
  segmentRefInput,
  toolNoDataSchema,
  waypointRefInput,
} from "../../bus/contracts/shared.js";
import { createdItineraryOutputSchema } from "../../edit/contracts/itinerary.js";
import {
  displayNameSchema,
  draftActivityInput,
  draftCollectionsInput,
  draftNameInput,
  draftOrganizationInput,
  draftPrivateInput,
} from "../../edit/rules/draftMetadata.js";
import { EXPORT_FORMATS, EXPORT_VARIANTS, exportFormatVariants } from "../rules/export.js";
import {
  importGranularitySchema,
  importProviderIdSchema,
  importSegmentModeSchema,
} from "../rules/import.js";
import {
  pickTargetSchema,
  SUGGESTION_MAX_KEPT,
  SUGGESTION_TARGET_COUNT,
  suggestionCandidateSchema,
  suggestRouteTypeSchema,
} from "../rules/suggest.js";
import { itinerarySelectionSchema } from "../stores/itinerary.js";

/**
 * candidateSeedSchema identifies one generated route suggestion within its batch.
 *
 * A seed rather than an index, because it is what the generator reproduces from: pinning a
 * candidate and regenerating asks for the same seed back, and an index would name a different
 * route the moment the list reorders.
 */
const candidateSeedSchema = z.number().int();

/**
 * IDENTIFIER_LIST_MAX is the ceiling the contract puts on an identifier array a request on the
 * Map Studio API carries where no larger one applies: a group's members.
 *
 * Restated rather than left to the server because this is the copy that refuses an input before a
 * request is built from it: a 257-id list is a bounded input error here and a failed round trip
 * there. `scripts/check/contract/contract-checkout.test.mjs` holds it to the bundle's `maxItems`.
 */
export const IDENTIFIER_LIST_MAX = 256;

/**
 * DUPLICATE_SEGMENT_IDS_MAX is the most segments a duplicate names when it names them: 1,000,
 * the ceiling the import confirm puts on the segments of one request. A list names work bought
 * with one request, so it is bounded, while a duplicate that names none copies the chain whole
 * whatever its length. Held to the bundle's `maxItems` as {@link IDENTIFIER_LIST_MAX} is.
 */
export const DUPLICATE_SEGMENT_IDS_MAX = 1_000;

/**
 * DUPLICATE_WAYPOINT_IDS_MAX is the most waypoints a duplicate names when it names them: 5,000,
 * the ceiling the import confirm puts on the waypoints of one request, on the terms of
 * {@link DUPLICATE_SEGMENT_IDS_MAX}.
 */
export const DUPLICATE_WAYPOINT_IDS_MAX = 5_000;

/**
 * SUGGEST_DISTANCE_MAX_METERS is the longest route a suggestion is asked for, in meters: 200 km,
 * the ceiling the Data API's `SuggestionsInput.distance` states.
 *
 * `studio.itinerary.suggest.setDistance` refuses a target past it as `invalid-input`, before a
 * generate the API would refuse with `VALIDATION_FAILED`. A surface caps its distance field at
 * this constant, converted into the unit it displays, so the field takes no value the bus
 * refuses.
 */
export const SUGGEST_DISTANCE_MAX_METERS = 200_000;

/**
 * namesEachIdOnce reports whether an identifier list names no id twice, which is the contract's
 * `uniqueItems` on a group's members and on the segments a duplicate keeps.
 *
 * A repeat is refused and never collapsed, as the API refuses it: collapsed, the run would read
 * as shorter than the list that was sent.
 */
export const namesEachIdOnce = (ids: readonly string[]): boolean =>
  new Set(ids).size === ids.length;

/** REPEATED_ID_MESSAGE is what a list that names an id twice is refused with. */
export const REPEATED_ID_MESSAGE = "an id is named twice; list each segment once";

/**
 * openedOutputSchema is the `output` of a verb that opens a surface a newer open can overtake:
 * `opened` is true when the open landed, and false when it bound, framed and armed nothing.
 *
 * An overtaken open answers `ok`, since nothing failed, so `ok` alone does not say the surface
 * is showing what was asked for. `studio.itinerary.openForEdit` states this schema and the zone
 * opens state the same one, so a caller that opens either reads one member.
 *
 * Strict, because the answer is this member and nothing beside it.
 */
export const openedOutputSchema = z.strictObject({ opened: z.boolean() });

/**
 * activatedOutputSchema is the `output` of `studio.itinerary.activate`: `activated` is true when
 * the editor holds the itinerary that was asked for, and false when the activation cleared the
 * slot (a null id, an id whose itinerary is not loaded, an itinerary this studio deleted).
 *
 * Both outcomes answer `ok`, and the summary that tells them apart is narration no caller
 * parses. Strict, because the answer is this member and nothing beside it.
 */
const activatedOutputSchema = z.strictObject({ activated: z.boolean() });

/**
 * selectedOutputSchema is the `output` of `studio.itinerary.segment.select` and of
 * `studio.itinerary.waypoint.select`: `held` is true when what the editor shows holds the entity
 * the selection names.
 *
 * It is false for a selection written ahead of the itinerary that holds it (a reader's click on
 * another itinerary's line selects first and opens second), which stands for the itinerary
 * opened next, and false for a cleared selection, which names no entity.
 *
 * Strict, because the answer is this member and nothing beside it.
 */
const selectedOutputSchema = z.strictObject({ held: z.boolean() });

/**
 * surfaceOpenOutputSchema is the `output` of `studio.itinerary.import.open` and of
 * `studio.itinerary.suggestOpen`, which answer `ok` with one of these outcomes:
 *
 * - `seeded` true: the open seeded a fresh session.
 * - `seeded` false and `shown` true: a human open of the suggest surface over the session a run
 *   seeded, which takes no surface, put the surface on screen over it.
 * - both false: the surface was showing already, or the co-pilot's open found its session
 *   standing, and nothing changed.
 *
 * `shown` is true whenever this call put the surface on screen, a fresh open included. The
 * answer holds both members because one boolean cannot tell these outcomes apart.
 *
 * Strict, because the answer is these members and nothing beside them.
 */
const surfaceOpenOutputSchema = z.strictObject({ seeded: z.boolean(), shown: z.boolean() });

/**
 * stagedOutputSchema is the `output` of `studio.itinerary.suggest.startFrom`: `staged` is true
 * when the call shaped the selected candidate into the session's draft, and false when a run
 * asked over a draft that was staged already and nothing was done.
 *
 * Strict, because the answer is this member and nothing beside it.
 */
const stagedOutputSchema = z.strictObject({ staged: z.boolean() });

/**
 * keptOutputSchema is the `output` of `studio.itinerary.suggest.toggleKeep`: `kept` is whether
 * the candidate is kept once the call has run, and `capped` is true when a keep was refused
 * because the cap on kept candidates was reached.
 *
 * `kept` false alone would not say whether the call stopped keeping the candidate or could not
 * start, so the second member says which.
 *
 * Strict, because the answer is these members and nothing beside them.
 */
const keptOutputSchema = z.strictObject({ capped: z.boolean(), kept: z.boolean() });

/**
 * importPreviewOutputSchema is the `output` of an import preview that landed: how many segments
 * the source was cut into, and how many of them the server recommends as a freehand line because
 * the source could not be routed there.
 *
 * `studio.itinerary.import.submitPreview` states it. The verbs that preview again from the
 * retained source state it as optional, since each also has a path that records its change and
 * previews nothing.
 */
const importPreviewOutputSchema = z.strictObject({
  fallbackCount: z.number().int().nonnegative(),
  segmentCount: z.number().int().nonnegative(),
});

/**
 * generatedSuggestionsOutputSchema is the `output` of `studio.itinerary.suggest.generate`: the
 * figures of each candidate the batch landed, their count, and the step the model takes next.
 *
 * A candidate's entry is picked from {@link suggestionCandidateSchema} and holds no geometry:
 * the seed a pick names, the color its row and its line share, and the figures a delegated pick
 * compares, which are the distance and the ascent rounded to the meter and the duration rounded
 * to the second. `count` is zero for a batch that generated nothing, and `next` then says what
 * to widen. `next` is addressed to the model and is never rendered.
 *
 * Strict, as each entry is: the answer is these members and nothing beside them.
 */
const generatedSuggestionsOutputSchema = z.strictObject({
  candidates: z.array(
    z.strictObject(
      suggestionCandidateSchema.pick({
        ascentMeters: true,
        color: true,
        distanceMeters: true,
        durationSeconds: true,
        seed: true,
      }).shape,
    ),
  ),
  count: z.number().int().nonnegative(),
  next: z.string(),
});

/** Every `itinerary` verb the itinerary topic implements, keyed by the name the bus dispatches. */
export const itineraryToolContracts = {
  "studio.itinerary.activate": {
    capability: "embedding",
    description:
      "Activate an itinerary as the editor's focus: mirrors the loaded itinerary from the query cache into the UI store. A selection that still names a segment or a waypoint of that itinerary is kept, and any other is cleared. An id whose itinerary is not loaded clears the active itinerary, and the result says so. Pass a null id to clear the active itinerary.",
    // The id alone, never the loaded itinerary: the value rides through the host's own cache,
    // which the handler reads at dispatch time. A small primitive input is also what keeps the
    // published JSON Schema readable to a model.
    input: z.object({ itineraryId: z.string().nullable() }),
    output: activatedOutputSchema,
  },
  "studio.itinerary.createOpen": {
    capability: "authenticated",
    description:
      "Open the create-itinerary surface in the sidenav. Over an import or a suggestion it ends that session, asking the user first when a draft is staged (`confirmation-denied` when they keep it); `conflict` while that draft is being saved.",
    input: emptyInput,
    output: toolNoDataSchema,
  },
  "studio.itinerary.delete": {
    capability: "editor",
    description: "Permanently delete an itinerary and all of its segments and waypoints.",
    input: itineraryRefInput,
    output: toolNoDataSchema,
  },
  "studio.itinerary.duplicate": {
    capability: "editor",
    description:
      "Copy an itinerary into a new one, optionally into another organization. Omit segmentIds to copy every segment, however many; named, they must be consecutive in the source's chain (trimming from either end is fine, skipping a middle segment is not), at least one and at most 1,000. Omit waypointIds to copy every waypoint; an empty list copies none, and a list names at most 5,000. Geometry and metrics are copied exactly, and nothing is re-routed. The copy is private and unpublished, and does not inherit the source's share link. Returns `upgrade-required` for an organization whose agreement does not include Map Studio, which takes no itinerary.",
    // Contiguity is NOT expressible here (it depends on the source's chain, which a schema
    // cannot see), so it is a handler check against the open itinerary, mirroring the rule the
    // server enforces on the same payload. An omitted list is the whole source, which is
    // contiguous by definition.
    input: z.object({
      itineraryId: z.string(),
      name: displayNameSchema,
      organizationId: z.string().optional(),
      segmentIds: z
        .array(z.string())
        .min(1)
        .max(DUPLICATE_SEGMENT_IDS_MAX)
        .refine(namesEachIdOnce, { message: REPEATED_ID_MESSAGE })
        .optional(),
      waypointIds: z.array(z.string()).max(DUPLICATE_WAYPOINT_IDS_MAX).optional(),
    }),
    // The copy's id, which is what a caller opens next. The empty string for a copy that was
    // saved and that nothing names: the API made it and could not answer again, with no
    // `Location` to read it at. The form is closed and the listings are read again all the same.
    output: z.strictObject({ itineraryId: z.string() }),
  },
  "studio.itinerary.duplicate.close": {
    capability: "editor",
    description: "Close the duplicate-itinerary form without copying anything.",
    input: emptyInput,
    output: toolNoDataSchema,
  },
  "studio.itinerary.duplicate.open": {
    capability: "editor",
    description: "Open the duplicate-itinerary form for an itinerary.",
    input: itineraryRefInput,
    output: toolNoDataSchema,
  },
  "studio.itinerary.emphasis.set": {
    capability: "embedding",
    description:
      "Emphasize itineraries on the map by dimming the unfocused ones: 'none' restores full opacity, 'dimAll' dims every itinerary, 'itinerary' (with id), 'segment' (with id), 'segments' (with ids), or 'waypoint' (with id) keeps those at full opacity and dims the rest.",
    input: itineraryEmphasisSchema,
    output: toolNoDataSchema,
  },
  "studio.itinerary.exclusions.set": {
    capability: "authenticated",
    description:
      "Suppress itinerary segments and waypoints from the map's tile render by id, so a feature being edited elsewhere is not drawn twice. Empty lists draw the full itinerary.",
    input: z.object({ segmentIds: z.array(z.string()), waypointIds: z.array(z.string()) }),
    output: toolNoDataSchema,
  },
  "studio.itinerary.export": {
    capability: "embedding",
    description:
      "Download the published version of an itinerary (or of one of its segments) as a GPX, FIT, TCX, GeoJSON, KML, KMZ or CSV file. FIT and TCX also take a variant selecting the course or activity flavour. The download is always the publication: an itinerary that was never published has nothing to download, and a personal itinerary is refused.",
    input: z
      .object({
        format: z.enum(EXPORT_FORMATS),
        itineraryId: z.string(),
        // Absent and null both mean the whole itinerary, and both are accepted because the
        // two arrive from different places: a menu item that never had a segment omits the
        // key, a row that cleared its selection sends null.
        segmentId: z.string().nullable().optional(),
        variant: z.enum(EXPORT_VARIANTS).optional(),
      })
      // A variant is refused for a format that has only one form, so asking for a "course"
      // CSV is answered at the boundary rather than by a server 400 after the click.
      .refine(
        (input) => input.variant === undefined || exportFormatVariants[input.format] != null,
        { message: "variant applies to the fit and tcx formats only", path: ["variant"] },
      ),
    output: toolNoDataSchema,
  },
  "studio.itinerary.export.close": {
    capability: "embedding",
    description: "Close the export dialog.",
    input: emptyInput,
    output: toolNoDataSchema,
  },
  "studio.itinerary.export.open": {
    capability: "embedding",
    description:
      "Open the export dialog for an itinerary (optionally limited to a single segment) so a file can be downloaded in any offered format. Returns `forbidden` for a personal itinerary, which produces no file: only an organization's itineraries can be exported.",
    input: itineraryDialogInput,
    output: toolNoDataSchema,
  },
  "studio.itinerary.hover.set": {
    capability: "embedding",
    description:
      "Record which itinerary segment or waypoint the pointer is over on the map so the editor list highlights the matching row (null clears it).",
    input: z.object({ hovered: itinerarySelectionSchema.nullable() }),
    output: toolNoDataSchema,
  },
  "studio.itinerary.import.clearDraft": {
    capability: "authenticated",
    description:
      "Return the import surface from its staging step back to the file step, keeping the open session, provider, activity, and uploaded file so the user can re-preview. Over a staged draft it asks the user first and answers `confirmation-denied` when they keep the draft, and `conflict` while that draft is being saved.",
    input: emptyInput,
    output: toolNoDataSchema,
  },
  "studio.itinerary.import.confirm": {
    capability: "editor",
    description:
      "Confirm the reviewed import, persisting it as a new itinerary and opening it in the editor. While the create is out the editor and the import are held: a segment, waypoint or zone edit begin and a split pick answer `edit-in-progress: create`, and a back, a discard, another preview or an open of another surface answer `conflict`. Returns `upgrade-required` for an organization whose agreement does not include Map Studio, which takes no itinerary.",
    // No arguments: the confirm persists the whole session it reads, so naming any part of it
    // here would let a caller describe an import other than the one on screen.
    input: emptyInput,
    output: createdItineraryOutputSchema,
  },
  "studio.itinerary.import.discard": {
    capability: "authenticated",
    description:
      "Discard the open itinerary import, closing the surface without persisting. While the import surface stages a draft it asks the user first and answers `confirmation-denied` when they keep the draft, and `conflict` while that draft is being saved.",
    input: emptyInput,
    output: toolNoDataSchema,
  },
  "studio.itinerary.import.open": {
    capability: "authenticated",
    description:
      "Open the itinerary import surface in the studio, optionally on a specific file format (gpx, geojson, kml, kmz, fit or tcx). Defaults to gpx. Over the import surface that shows it keeps the session, its file and its draft. Over a suggestion it ends that session, asking the user first when a draft is staged (`confirmation-denied` when they keep it); `conflict` while that draft is being saved.",
    // The provider is optional so a bare `{}` still opens the shell. Which one to land on when
    // the caller does not say is a HANDLER's judgement: it is the host's most common source.
    input: z.object({ provider: importProviderIdSchema.optional() }),
    output: surfaceOpenOutputSchema,
  },
  "studio.itinerary.import.setActivity": {
    capability: "authenticated",
    description:
      "Set the activity override for the import (null resolves the source's best-effort activity) and re-run the preview from the retained source so every segment re-routes under the new activity, keeping the uploaded file and form state.",
    input: draftActivityInput,
    // Optional: a cleared activity, or one set before any source is submitted, is recorded and
    // previews nothing.
    output: importPreviewOutputSchema.optional(),
  },
  "studio.itinerary.import.setCollections": {
    capability: "authenticated",
    description:
      "Set the collections the imported itinerary will be added to on the open import session.",
    input: draftCollectionsInput,
    output: toolNoDataSchema,
  },
  "studio.itinerary.import.setGranularity": {
    capability: "authenticated",
    description:
      "Set the import segmentation granularity (auto splits on the source structure, single collapses to one segment) and re-run the preview from the retained source, keeping the uploaded file and form state.",
    input: z.object({ granularity: importGranularitySchema }),
    // Optional: with no source submitted yet, the verb records the granularity and previews
    // nothing.
    output: importPreviewOutputSchema.optional(),
  },
  "studio.itinerary.import.setName": {
    capability: "authenticated",
    description: "Set the editable itinerary name on the open import session.",
    input: draftNameInput,
    output: toolNoDataSchema,
  },
  "studio.itinerary.import.setOrganization": {
    capability: "authenticated",
    description:
      "Set the organization that will own the imported itinerary on the open import session (null defaults to the authenticated user's organization). Returns `upgrade-required` for an organization whose agreement does not include Map Studio, which takes no itinerary.",
    input: draftOrganizationInput,
    output: toolNoDataSchema,
  },
  "studio.itinerary.import.setPrivate": {
    capability: "authenticated",
    description:
      "Set whether the imported itinerary is persisted as private on the open import session.",
    input: draftPrivateInput,
    output: toolNoDataSchema,
  },
  "studio.itinerary.import.setProvider": {
    capability: "authenticated",
    description:
      "Switch the import provider, clearing any preview from the previous source. Over a staged draft it asks the user first and answers `confirmation-denied` when they keep the draft, and `conflict` while that draft is being saved.",
    input: z.object({ provider: importProviderIdSchema }),
    output: toolNoDataSchema,
  },
  "studio.itinerary.import.setSegmentModes": {
    capability: "authenticated",
    description:
      "Set the chosen candidate (routed or freehand) on specific proposed import segments in one step. Fails without changing anything if a segment is unknown or has no routed candidate. Edits the in-memory draft.",
    // Explicit assignments rather than flips, because a caller arranging several segments at
    // once knows the state it wants, and a flip cannot express "leave this one where it is".
    input: z.object({
      modes: z
        .array(z.object({ mode: importSegmentModeSchema, segmentId: z.string().min(1) }))
        .min(1),
    }),
    output: toolNoDataSchema,
  },
  "studio.itinerary.import.submitPreview": {
    capability: "editor",
    description:
      "Preview an itinerary import from a picked file, producing a reviewable draft of proposed segments and waypoints. Only a person can pick the file. Does not persist anything. Answers `conflict` while the staged draft is being saved.",
    // An itinerary is imported from a file the caller uploads, never fetched from another
    // service, so the input carries a live File, which only a human file picker can produce.
    input: z.object({
      activityId: z.string().nullable().optional(),
      file: z.instanceof(File),
      granularity: importGranularitySchema.optional(),
      provider: importProviderIdSchema,
    }),
    output: importPreviewOutputSchema,
  },
  "studio.itinerary.import.toggleMode": {
    capability: "authenticated",
    description:
      "Toggle a proposed segment between its routed (directions) and freehand (linestring) candidate. Only segments that carry both candidates can be toggled.",
    input: z.object({ segmentId: z.string() }),
    output: toolNoDataSchema,
  },
  "studio.itinerary.openForEdit": {
    capability: "authenticated",
    description:
      "Load an itinerary into the editor and frame it on the map. Refused with `edit-in-progress` while a segment, a waypoint or a zone is being edited, unless the itinerary asked for is the one open. Only the open asked last lands: an earlier one that answers after it writes nothing and returns ok with `data.opened` false, and the one that lands returns `data.opened` true.",
    input: itineraryRefInput,
    output: openedOutputSchema,
  },
  "studio.itinerary.publish": {
    capability: "editor",
    description:
      "Publish the itinerary, freezing its current segments, waypoints, and groups into the version the share link and the embed serve. The studio keeps editing the draft. Refused when the itinerary has no segments, when an edit is still open, or when any of its entities is locked in the collaboration session. Returns `forbidden` for a personal itinerary, and `upgrade-required` where the organization's agreement does not include Map Publishing.",
    input: itineraryRefInput,
    output: toolNoDataSchema,
  },
  "studio.itinerary.rename": {
    capability: "editor",
    description: "Rename an itinerary, persisting its new display name.",
    input: z.object({ itineraryId: z.string(), name: displayNameSchema }),
    output: toolNoDataSchema,
  },
  "studio.itinerary.segment.remove": {
    capability: "editor",
    description:
      "Delete a segment from an itinerary. Only the first or the last segment may be deleted (the segment chain shrinks from either end, never from its middle).",
    input: segmentRefInput,
    output: toolNoDataSchema,
  },
  "studio.itinerary.segment.rename": {
    capability: "editor",
    description: "Rename a segment within an itinerary, persisting its new display name.",
    input: z.object({
      itineraryId: z.string(),
      name: displayNameSchema,
      segmentId: z.string(),
    }),
    output: toolNoDataSchema,
  },
  "studio.itinerary.segment.select": {
    capability: "embedding",
    description:
      "Select an itinerary segment to focus the elevation profile and map highlight on (null clears the selection). Refused with `edit-in-progress` while a different segment or a waypoint is being edited.",
    input: z.object({ segmentId: z.string().nullable() }),
    output: selectedOutputSchema,
  },
  "studio.itinerary.suggest.applyCandidate": {
    capability: "editor",
    description:
      "Apply a generated route candidate to the open itinerary: it reshapes the segment the batch targeted (opening a live edit the user saves), or appends it as a new routed segment when the batch targeted none. Never creates an itinerary. A pick that lands closes the suggest session, so over a session that stages a draft it asks the user first and answers `confirmation-denied` when they keep the draft, and `conflict` while that draft is being saved.",
    input: z.object({
      seed: candidateSeedSchema,
      // The name a newly added segment lands with, supplied by the caller because naming is
      // a surface's job: it has the locale and the word bank. Unused when the batch targets
      // an existing segment, which keeps its own name.
      segmentName: displayNameSchema,
    }),
    output: toolNoDataSchema,
  },
  "studio.itinerary.suggest.beginPick": {
    capability: "authenticated",
    description:
      "Arm a map click to set the suggested route's start or end point. The next click on the map sets that point.",
    input: z.object({ target: pickTargetSchema }),
    output: toolNoDataSchema,
  },
  "studio.itinerary.suggest.cancelPick": {
    capability: "authenticated",
    description: "Cancel an armed map pick for the suggested route's start or end point.",
    input: emptyInput,
    output: toolNoDataSchema,
  },
  "studio.itinerary.suggest.clearDraft": {
    capability: "authenticated",
    description:
      "Return the suggest surface from its draft editor back to the candidate list, keeping the generated candidates and inputs so the user can pick another route. It asks the user first and answers `confirmation-denied` when they keep the draft, and `conflict` while that draft is being saved.",
    input: emptyInput,
    output: toolNoDataSchema,
  },
  "studio.itinerary.suggest.commit": {
    capability: "editor",
    description:
      "Commit the suggest session's draft as a new itinerary and open it in the editor, ready to keep shaping. While the create is out the editor and the session are held: a segment, waypoint or zone edit begin and a split pick answer `edit-in-progress: create`, and a back, a discard, a start-from, a pick or an open of another surface answer `conflict`. Returns `upgrade-required` for an organization whose agreement does not include Map Studio, which takes no itinerary.",
    input: emptyInput,
    output: createdItineraryOutputSchema,
  },
  "studio.itinerary.suggest.discard": {
    capability: "authenticated",
    description:
      "Discard the open suggest surface, closing it without creating an itinerary. While the suggest surface stages a draft it asks the user first and answers `confirmation-denied` when they keep the draft, and `conflict` while that draft is being saved.",
    input: emptyInput,
    output: toolNoDataSchema,
  },
  "studio.itinerary.suggest.generate": {
    capability: "authenticated",
    description: `Generate route suggestions for the open suggest session (initial or regenerate): asks the data API for ${SUGGESTION_TARGET_COUNT} candidates matching the activity, distance, ascent, and start/end, reproducing kept ones and avoiding already-seen seeds. Pass targetSegmentId when the user asked to CHANGE an existing segment, so that picking a candidate reshapes that segment; omit it when they asked for a new one, and a pick appends it. Call it as your LAST action and end the turn: the candidates render as an interactive card in the conversation, where hovering previews a route on the map and picking one applies it.`,
    // The target rides on GENERATE rather than on a setter because that is the moment the
    // purpose is known and the only moment it can be stated honestly: the batch carries its
    // own meaning, instead of the picking surface guessing one from whatever is selected.
    input: z.object({ targetSegmentId: z.string().optional() }),
    output: generatedSuggestionsOutputSchema,
  },
  "studio.itinerary.suggest.select": {
    capability: "authenticated",
    description:
      "Select a generated candidate by its seed to preview its route on the map. Only the selected candidate is drawn.",
    input: z.object({ seed: candidateSeedSchema }),
    output: toolNoDataSchema,
  },
  "studio.itinerary.suggest.setActivity": {
    capability: "authenticated",
    description:
      "Set the activity the suggested routes are generated for, by catalog id or activity slug (null clears it). Clears any generated candidates, since they would not reproduce under a different activity.",
    input: draftActivityInput,
    output: toolNoDataSchema,
  },
  "studio.itinerary.suggest.setAscent": {
    capability: "authenticated",
    description:
      "Set the target elevation gain in meters for the suggested routes (null uses the activity default). Clears any generated candidates.",
    input: z.object({ ascentMeters: z.number().nonnegative().nullable() }),
    output: toolNoDataSchema,
  },
  "studio.itinerary.suggest.setCollections": {
    capability: "authenticated",
    description:
      "Set the collections the committed itinerary will be added to on the open suggest session.",
    input: draftCollectionsInput,
    output: toolNoDataSchema,
  },
  "studio.itinerary.suggest.setDistance": {
    capability: "authenticated",
    description: `Set the target distance for the suggested routes, in meters: above 0 and at most ${SUGGEST_DISTANCE_MAX_METERS} (${SUGGEST_DISTANCE_MAX_METERS / METERS_PER_KILOMETER} km). Clears any generated candidates.`,
    input: z.object({ distanceMeters: z.number().positive().max(SUGGEST_DISTANCE_MAX_METERS) }),
    output: toolNoDataSchema,
  },
  "studio.itinerary.suggest.setEnd": {
    capability: "authenticated",
    description:
      "Set the end point for a point-to-point suggested route from a [lng, lat] coordinate (null clears it). Clears any generated candidates and ends the pick.",
    input: z.object({ lngLat: lngLatSchema.nullable() }),
    output: toolNoDataSchema,
  },
  "studio.itinerary.suggest.setName": {
    capability: "authenticated",
    description: "Set the editable itinerary name on the open suggest session.",
    input: draftNameInput,
    output: toolNoDataSchema,
  },
  "studio.itinerary.suggest.setOrganization": {
    capability: "authenticated",
    description:
      "Set the organization that will own the committed itinerary on the open suggest session (null defaults to the authenticated user's organization). Returns `upgrade-required` for an organization whose agreement does not include Map Studio, which takes no itinerary.",
    input: draftOrganizationInput,
    output: toolNoDataSchema,
  },
  "studio.itinerary.suggest.setPrivate": {
    capability: "authenticated",
    description:
      "Set whether the committed itinerary is persisted as private on the open suggest session.",
    input: draftPrivateInput,
    output: toolNoDataSchema,
  },
  "studio.itinerary.suggest.setRouteType": {
    capability: "authenticated",
    description:
      "Set the suggested route shape: a loop that returns to the start, or a point-to-point line between a start and an end. Clears any generated candidates.",
    input: z.object({ routeType: suggestRouteTypeSchema }),
    output: toolNoDataSchema,
  },
  "studio.itinerary.suggest.setSpeed": {
    capability: "authenticated",
    description:
      "Set the travel speed in km/h for the suggested routes (null uses the activity default). Clears any generated candidates.",
    input: z.object({ speedKmh: z.number().positive().nullable() }),
    output: toolNoDataSchema,
  },
  "studio.itinerary.suggest.setStart": {
    capability: "authenticated",
    description:
      "Set the start point for the suggested routes from a [lng, lat] coordinate. Clears any generated candidates and ends the pick.",
    input: z.object({ lngLat: lngLatSchema }),
    output: toolNoDataSchema,
  },
  "studio.itinerary.suggest.startFrom": {
    capability: "editor",
    description:
      "Start from the selected suggested route: shape it into the suggest session's editable draft so the user can name it, set visibility/owner/collections, and tweak it before creating. The activity is fixed from the suggest session. Answers `conflict` while the staged draft is being saved.",
    // The two names a surface supplies, because naming needs a locale and a word bank the
    // contract has neither of. The candidate is the session's selected one, so it is not an
    // argument; visibility, owner and collections belong to the draft editor this reveals.
    input: z.object({ itineraryName: displayNameSchema, segmentName: displayNameSchema }),
    output: stagedOutputSchema,
  },
  "studio.itinerary.suggest.toggleKeep": {
    capability: "authenticated",
    description: `Pin or unpin a generated candidate by its seed so a regenerate reproduces it. At most ${SUGGESTION_MAX_KEPT} candidates may be kept; a pin past the cap is ignored.`,
    input: z.object({ seed: candidateSeedSchema }),
    output: keptOutputSchema,
  },
  "studio.itinerary.suggestOpen": {
    capability: "authenticated",
    description:
      "Open the suggest-itineraries surface. Call it BEFORE setting any suggestion parameter: the setters need an open surface. Re-opening while it is already open keeps the parameters already set. For you no panel opens: the session is headless, and the candidates you generate render as an interactive card in the conversation.",
    input: emptyInput,
    output: surfaceOpenOutputSchema,
  },
  "studio.itinerary.unpublish": {
    capability: "editor",
    description:
      "Withdraw the itinerary's publication, so the share link and the embed stop serving it. The draft is untouched and keeps every segment, waypoint, and group: only the frozen public copy goes. Refused when the itinerary is not currently published.",
    input: itineraryRefInput,
    output: toolNoDataSchema,
  },
  "studio.itinerary.update": {
    capability: "editor",
    description:
      "Change an itinerary's visibility (private or public), persisting the change. The itinerary need not be loaded, and its name is left as it stands.",
    input: z.object({ isPrivate: z.boolean(), itineraryId: z.string() }),
    output: toolNoDataSchema,
  },
  "studio.itinerary.waypoint.remove": {
    capability: "editor",
    description: "Delete a waypoint from an itinerary.",
    input: waypointRefInput,
    output: toolNoDataSchema,
  },
  "studio.itinerary.waypoint.rename": {
    capability: "editor",
    description:
      "Rename a waypoint within an itinerary, persisting its new display name. A null name clears it, which puts a point back on its automatic name; a point of interest is never unnamed, so a null name for one is refused.",
    // A name of text keeps the two characters every display name takes: null is the one clear,
    // so an empty string and a single character stay refused.
    input: z.object({
      itineraryId: z.string(),
      name: displayNameSchema.nullable(),
      waypointId: z.string(),
    }),
    output: toolNoDataSchema,
  },
  "studio.itinerary.waypoint.select": {
    capability: "embedding",
    description:
      "Select an itinerary waypoint to focus the map highlight on (null clears the selection). Refused with `edit-in-progress` while a different waypoint or a segment is being edited.",
    input: z.object({ waypointId: z.string().nullable() }),
    output: selectedOutputSchema,
  },
} as const;
