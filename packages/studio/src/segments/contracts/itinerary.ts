/**
 * The `studio.itinerary` verbs the segments topic implements: a segment's geometry and the edit
 * session that reshapes it, the chain's structure, the groups a run of segments reads as, and
 * the directions dialog.
 *
 * A verb's contract sits in the topic whose default handler implements it, in the module its
 * namespace names. The itinerary namespace is implemented by several topics, so each states the
 * verbs of its own handlers and `bus/contracts/studioTools.ts` assembles them into the one table.
 */

import * as z from "zod";

import { SEGMENT_GROUP_MIN_MEMBERS } from "@mountaya/elements/data";
import { DIRECTIONS_VIA_MAX, SEGMENT_MIN_VIAS } from "@mountaya/elements/geo";

import {
  emptyInput,
  itineraryDialogInput,
  lngLatSchema,
  segmentLineSchema,
  segmentRefInput,
  toolNoDataSchema,
  viasSchema,
} from "../../bus/contracts/shared.js";
import { displayNameSchema } from "../../edit/rules/draftMetadata.js";
import {
  IDENTIFIER_LIST_MAX,
  namesEachIdOnce,
  REPEATED_ID_MESSAGE,
} from "../../itinerary/contracts/itinerary.js";
import { SEGMENT_SPEED_MIN_KMH } from "../../itinerary/rules/import.js";
import { hexColorSchema } from "../rules/colors.js";
import { roadAccessDialogTargetSchema } from "../stores/roadAccessDialog.js";
import { segmentEditModeSchema, segmentInsertAnchorSchema } from "../stores/segmentEdit.js";
import { segmentGroupEditTargetSchema } from "../stores/segmentGroupEdit.js";
import { segmentSplitPickSchema } from "../stores/segmentSplit.js";

/**
 * segmentGroupMembersSchema is a group's membership at the boundary: at least two segment ids, no
 * more than the contract's identifier-list ceiling, and none named twice.
 *
 * Contiguity is NOT expressible here: it depends on the chain, which a schema cannot see. The
 * handler checks it against the open itinerary, as the API does on the same payload.
 */
const segmentGroupMembersSchema = z
  .array(z.string())
  .min(SEGMENT_GROUP_MIN_MEMBERS)
  .max(IDENTIFIER_LIST_MAX)
  .refine(namesEachIdOnce, { message: REPEATED_ID_MESSAGE });

/**
 * segmentViaActionInput names the handle a caller resolved the via prompt for.
 *
 * The index is sent rather than read off the open prompt slot, so the action is replayable and
 * self-describing. The handler validates it against the LIVE draft and refuses an index the draft
 * no longer carries, since it is the only place that knows.
 */
const segmentViaActionInput = z.object({ index: z.number().int().min(0) });

/** VIA_RANGE is the router's via range as a description states it. */
const VIA_RANGE = `${SEGMENT_MIN_VIAS} to ${DIRECTIONS_VIA_MAX}`;

/**
 * editCommitOutputSchema is the `output` of a verb that saves an edit session's draft and closes
 * the session: `closed` says whether the session the commit was sent for is closed once the write
 * has landed.
 *
 * It is true when the commit closed the session, and when the session had already been closed or
 * replaced while the write was out. It is false when the session stays open: its draft changed
 * while the write was out, so it holds a change the write does not, and a commit sent again
 * saves it. An edit that creates its entity stays open as an edit of the entity its create
 * saved, under the id the API gave it, so the commit sent again names that id and updates it. It
 * closes all the same where the write's answer does not hold the entity it created.
 *
 * A caller reads the member and never the summary, which is narration: a surface that goes on to
 * another step once the edit is closed (creating the itinerary a staged draft describes, say)
 * stops at `closed: false`.
 *
 * The segment's and the waypoint's `editCommit` state it.
 */
export const editCommitOutputSchema = z.strictObject({ closed: z.boolean() });

/**
 * Every `itinerary` verb the segments topic implements, keyed by the name the bus dispatches.
 */
export const itinerarySegmentsToolContracts = {
  "studio.itinerary.directions.close": {
    capability: "embedding",
    description: "Close the turn-by-turn directions dialog.",
    input: emptyInput,
    output: toolNoDataSchema,
  },
  "studio.itinerary.directions.open": {
    capability: "embedding",
    description:
      "Open the turn-by-turn directions dialog for an itinerary (optionally limited to a single segment) so a PDF of the indications can be downloaded. Returns `forbidden` for a personal itinerary: only an organization's itineraries can be printed.",
    input: itineraryDialogInput,
    output: toolNoDataSchema,
  },
  "studio.itinerary.group.create": {
    capability: "editor",
    description:
      "Group two or more neighbouring segments under one name, colour, and optional speed, so they read as a single leg on the elevation profile and in the segment chooser. The segments are unchanged: the group only overrides the name, colour, and speed shown for that run, and each member stays individually selectable and editable. The segments must be consecutive in the chain and none may already belong to another group.",
    input: z.object({
      // Required, unlike on an update. A group with no colour is indistinguishable from no
      // group at all, because the profile's whole signal that a run is one leg is that it
      // paints as one band.
      color: hexColorSchema,
      itineraryId: z.string(),
      name: displayNameSchema,
      segmentIds: segmentGroupMembersSchema,
      speed: z.number().min(SEGMENT_SPEED_MIN_KMH).nullable().optional(),
    }),
    output: toolNoDataSchema,
  },
  "studio.itinerary.group.delete": {
    capability: "editor",
    description:
      "Dissolve a segment group. Its members are un-grouped and otherwise untouched (each keeps its own name, colour, speed, geometry, and position), and the elevation profile goes back to showing them as separate bands. No segment is deleted.",
    input: z.object({ groupId: z.string(), itineraryId: z.string() }),
    output: toolNoDataSchema,
  },
  "studio.itinerary.group.modal.close": {
    capability: "editor",
    description: "Close the segment-group form without saving.",
    input: emptyInput,
    output: toolNoDataSchema,
  },
  "studio.itinerary.group.modal.open": {
    capability: "editor",
    description: "Open the segment-group form, on an existing group or seeded with a run to group.",
    input: segmentGroupEditTargetSchema,
    output: toolNoDataSchema,
  },
  "studio.itinerary.group.setRange": {
    capability: "editor",
    description:
      "Replace which segments a group covers. The list is the group's new membership in full: a segment left out is un-grouped, one added joins. The segments must stay consecutive in the chain and at least two are required. To dissolve a group entirely, delete it instead.",
    input: z.object({
      groupId: z.string(),
      itineraryId: z.string(),
      segmentIds: segmentGroupMembersSchema,
    }),
    output: toolNoDataSchema,
  },
  "studio.itinerary.group.update": {
    capability: "editor",
    description:
      "Change a segment group's name, colour, or speed: at least one of the three is given. Sending a null speed clears the override so each member segment goes back to its own speed. Membership is changed separately with studio.itinerary.group.setRange.",
    // Membership is deliberately absent: it moves through studio.itinerary.group.setRange,
    // which is the verb that owns the contiguity rule.
    input: z
      .object({
        color: hexColorSchema.optional(),
        groupId: z.string(),
        itineraryId: z.string(),
        name: displayNameSchema.optional(),
        // Left out, the speed is untouched; an explicit null clears the override. One
        // optional-nullable field keeps the two apart without a second verb.
        speed: z.number().min(SEGMENT_SPEED_MIN_KMH).nullable().optional(),
      })
      // A write that changes nothing reads to the agent as a successful edit.
      .refine(
        (input) =>
          input.color !== undefined || input.name !== undefined || input.speed !== undefined,
        "At least one of color, name or speed must be given.",
      ),
    output: toolNoDataSchema,
  },
  "studio.itinerary.segment.create": {
    capability: "editor",
    description: `Append a segment to an itinerary: 'directions' routes through ${VIA_RANGE} [lng, lat] vias (the backend computes the route), 'linestring' stores a freehand drawn line. Takes an optional hex color; one distinct from the previous segment is assigned when it is omitted. The new segment is added at the end of the chain. Only 'directions' is available to the agent: freehand ('linestring') segments are drawn by the user.`,
    // A discriminated union on `mode` keeps the geometry shape mode-correct at the boundary,
    // so an out-of-range via count is refused before any request fires.
    input: z.discriminatedUnion("mode", [
      z.object({
        color: hexColorSchema.optional(),
        itineraryId: z.string(),
        mode: z.literal("directions"),
        name: displayNameSchema,
        vias: viasSchema,
      }),
      z.object({
        color: hexColorSchema.optional(),
        itineraryId: z.string(),
        line: segmentLineSchema,
        mode: z.literal("linestring"),
        name: displayNameSchema,
      }),
    ]),
    output: toolNoDataSchema,
  },
  "studio.itinerary.segment.editBegin": {
    capability: "editor",
    description:
      "Begin editing a segment's geometry: opens the edit session in the segment color. The host arms the per-mode engine from the session and locks the base map for the duration of the edit. Returns `edit-in-progress` when another segment or waypoint authoring session is already armed, `invalid-input` for a directions edit that names no activity, `no-api` for a directions edit with no API client to route through, and `not-found` when the draft or the itinerary it was asked on is not the one open, or does not hold the saved segment, once the collaboration lock answers. Returns `draft-open` while the import or the suggest surface shows and it names the itinerary behind it: with no draft staged, or for a segment the staged draft does not hold. The open itinerary of an organization whose agreement does not include Map Studio is read-only: a begin on it returns `upgrade-required` before anything is armed.",
    input: z.object({
      activitySlug: z.string().optional(),
      color: hexColorSchema,
      insertAnchor: segmentInsertAnchorSchema.optional(),
      mode: segmentEditModeSchema,
      name: displayNameSchema.optional(),
      pinnedEnd: lngLatSchema.optional(),
      pinnedStart: lngLatSchema.optional(),
      seedVias: z.array(lngLatSchema).optional(),
      segmentId: z.string(),
    }),
    output: toolNoDataSchema,
  },
  "studio.itinerary.segment.editCancel": {
    capability: "editor",
    description:
      "Cancel the segment edit open when the cancel runs: discard its draft, restore the segment's saved geometry on the map, and unlock the base map. The cancel names no segment, so it closes whichever segment edit is open at that moment. With none open it closes no session and gives no lock back: it ends whatever edit the map still holds and asks for the itinerary's tiles again.",
    // No segment id, by design: a reader's Escape and a model's call both mean the edit on
    // screen. A caller that holds one session and must end that one alone closes it by its mark,
    // as `SegmentDraftEngine` does for a session whose begin the map refused.
    input: emptyInput,
    output: toolNoDataSchema,
  },
  "studio.itinerary.segment.editCommit": {
    capability: "editor",
    description:
      "Commit the active segment edit: persist the current draft (update the segment, or create it when editing a new one), then close the edit and unlock the base map. `itineraryId` may be left out or null: the commit saves to the itinerary open in the editor, or to the staged draft that shows, and naming another itinerary than the one open while no draft shows returns `not-found`. A commit that names no segment while the open edit stands for a saved segment saves that segment, and one that names another segment than the open edit's returns `invalid-input`. A commit asked again while the same write is out is answered by that write, and a new segment committed again with another draft while its create is out returns `conflict`. Answers `closed`: false when the draft changed while its save was out, in which case the save lands and the edit stays open on the change, to be committed again: for a new segment the edit then stands for the saved segment, under the id the API gave it.",
    input: z.discriminatedUnion("mode", [
      z.object({
        color: hexColorSchema.optional(),
        itineraryId: z.string().nullable().optional(),
        mode: z.literal("directions"),
        name: displayNameSchema.optional(),
        segmentId: z.string().optional(),
        vias: viasSchema,
      }),
      z.object({
        color: hexColorSchema.optional(),
        itineraryId: z.string().nullable().optional(),
        line: z.array(lngLatSchema).min(SEGMENT_MIN_VIAS),
        mode: z.literal("linestring"),
        name: displayNameSchema.optional(),
        segmentId: z.string().optional(),
      }),
    ]),
    output: editCommitOutputSchema,
  },
  "studio.itinerary.segment.editPropose": {
    capability: "editor",
    // A consumer that composes its own model-facing prose reads this one; a host that ships a
    // playbook overrides it there. It is the description of the verb, not of a turn.
    description: `Propose a reshaped geometry for an existing directions-mode segment by its new [lng, lat] vias (${VIA_RANGE}; use the fewest that pin the intended route), then hand a live, draggable edit session to the user to adjust and save. Does NOT persist: the user saves. Calling it again for the SAME segment re-seeds the open draft to the new vias, so you can iterate without the user saving in between. Resolves the segment color, activity, and pinned start from the active itinerary. Returns an error for a non-directions or unknown segment, or \`edit-in-progress\` when a different segment or waypoint edit is already armed. Returns \`draft-open\` while the import or the suggest surface shows and it names the itinerary behind it: with no draft staged, or for a segment the staged draft does not hold.`,
    // The id and the new vias, and nothing else. Everything else an edit session needs (the
    // segment's colour, the itinerary's activity, the pinned start that locks it to the previous
    // segment's end) is resolved by the HANDLER, because a caller reliably knows only these two.
    input: z.object({ segmentId: z.string(), vias: viasSchema }),
    output: toolNoDataSchema,
  },
  "studio.itinerary.segment.editRedo": {
    capability: "editor",
    description: "Redo the last undone change to the active segment edit's geometry.",
    input: emptyInput,
    output: toolNoDataSchema,
  },
  "studio.itinerary.segment.editUndo": {
    capability: "editor",
    description: "Undo the last change to the active segment edit's geometry.",
    input: emptyInput,
    output: toolNoDataSchema,
  },
  "studio.itinerary.segment.insert": {
    capability: "editor",
    description: `Insert a segment into the middle of an itinerary's chain, after the named segment (or at the head when it is null), and renumber the chain. 'directions' routes through ${VIA_RANGE} [lng, lat] vias; 'linestring' stores a freehand drawn line and is available to the user only. Appending to the end is done with the create verb instead, but for an itinerary that holds no segment, where a null anchor creates its first. Returns \`edit-in-progress\` while a segment's geometry edit is armed, and \`collab-locked\` while a collaborator holds the segment before or after the gap: both neighbours are re-seated onto the new segment.`,
    input: z.discriminatedUnion("mode", [
      z.object({
        afterSegmentId: z.string().nullable(),
        itineraryId: z.string(),
        mode: z.literal("directions"),
        name: displayNameSchema,
        vias: viasSchema,
      }),
      z.object({
        afterSegmentId: z.string().nullable(),
        itineraryId: z.string(),
        mode: z.literal("linestring"),
        name: displayNameSchema,
        vias: segmentLineSchema,
      }),
    ]),
    output: toolNoDataSchema,
  },
  "studio.itinerary.segment.insertBegin": {
    capability: "editor",
    description:
      "Begin drawing a segment that will be inserted after the named segment (or at the head when it is null). The drawn geometry is inserted into the chain when the edit is saved. Anchored on the last segment, or on null over an itinerary that holds no segment, the draw is an append: it is saved as the new last segment. While a staged draft shows, the one draw it takes is that append, onto the draft's own chain: `itineraryId` is not read there and may be null, and any other anchor returns `draft-open`.",
    // `itineraryId` is null for a draft with no itinerary behind it: the draft is what the
    // append is asked on, and it has no id a caller could name.
    input: z.object({
      activitySlug: z.string().optional(),
      afterSegmentId: z.string().nullable(),
      itineraryId: z.string().nullable(),
      mode: segmentEditModeSchema,
    }),
    output: toolNoDataSchema,
  },
  "studio.itinerary.segment.merge": {
    capability: "editor",
    description: `Merge a segment with the one that follows it in the chain, leaving a single segment that keeps the first one's identity and name. In routed mode the union of both segments' vias is re-routed end to end. Refused when the two segments use different engines, belong to different groups, or carry more than ${DIRECTIONS_VIA_MAX} combined vias. Returns \`not-found\` for an itinerary that is not the one open, and for a segment the open itinerary does not hold. Returns \`edit-in-progress\` while a segment's geometry edit is armed, on this segment or another: commit or cancel that edit first.`,
    input: segmentRefInput,
    output: toolNoDataSchema,
  },
  "studio.itinerary.segment.recolor": {
    capability: "editor",
    description: "Change a segment's display color, persisting the new hex color.",
    input: z.object({ color: hexColorSchema, itineraryId: z.string(), segmentId: z.string() }),
    output: toolNoDataSchema,
  },
  "studio.itinerary.segment.roadAccessClose": {
    capability: "embedding",
    description: "Close the dialog telling about a restricted stretch of a segment's route.",
    input: emptyInput,
    output: toolNoDataSchema,
  },
  "studio.itinerary.segment.roadAccessOpen": {
    // `embedding` rather than `editor`, on the waypoint details dialog's reasoning: the dialog
    // only reads, and an embed or share visitor who meets a warning on the route is the reader
    // it is for.
    capability: "embedding",
    description:
      "Open the dialog telling about a restricted stretch of a segment's route: who the way it goes through is open to, by the kind of restriction the map draws it with.",
    input: roadAccessDialogTargetSchema,
    output: toolNoDataSchema,
  },
  "studio.itinerary.segment.setMode": {
    capability: "editor",
    description:
      "Change which engine defines a segment's geometry: 'directions' re-routes it along trails and paths, 'linestring' keeps the current line as a freehand track. Returns `invalid-input` for the engine the segment already uses, before anyone is asked. A routing failure leaves the segment untouched. Returns `not-found` for an itinerary that is not the one open, and for a segment the open itinerary does not hold. Returns `edit-in-progress` while a segment's geometry edit is armed, on this segment or another: commit or cancel that edit first.",
    input: z.object({
      itineraryId: z.string(),
      mode: segmentEditModeSchema,
      segmentId: z.string(),
    }),
    output: toolNoDataSchema,
  },
  "studio.itinerary.segment.setSpeed": {
    capability: "editor",
    description:
      "Set a segment's travel speed (km/h, or null to use the activity default). The duration is recomputed from the new speed.",
    input: z.object({
      itineraryId: z.string(),
      segmentId: z.string(),
      speed: z.number().min(SEGMENT_SPEED_MIN_KMH).nullable(),
    }),
    output: toolNoDataSchema,
  },
  "studio.itinerary.segment.split": {
    capability: "editor",
    description:
      "Split a segment into two at a fraction of its length (strictly between 0 and 1: 0.5 cuts it in half). The first half keeps the original identity, and the two halves are named “<name> - Part 1” and “<name> - Part 2” so they are told apart; both inherit the colour, speed, and group of the original. Refused when the cut lands too close to either end. Returns `not-found` for an itinerary that is not the one open, and for a segment the open itinerary does not hold. Returns `edit-in-progress` while a segment's geometry edit is armed, on this segment or another: commit or cancel that edit first.",
    input: z.object({
      // A fraction rather than a coordinate is what makes the cut engine-independent and
      // exactly expressible, and it removes the whole "the point is not on the line" failure
      // class. The interval is OPEN because 0 and 1 name the endpoints, which cut nothing.
      fraction: z.number().gt(0).lt(1),
      itineraryId: z.string(),
      segmentId: z.string(),
    }),
    output: toolNoDataSchema,
  },
  "studio.itinerary.segment.splitPickBegin": {
    capability: "editor",
    description: `Arm the map to pick the point a segment is split at. The next map click is projected onto the segment's line and converted to a fraction. Returns \`edit-in-progress\` when a segment, waypoint, or zone edit is already armed or a create's request holds the editor, and \`not-found\` for an itinerary that is not the one open or a segment it does not hold. The open itinerary of an organization whose agreement does not include Map Studio is read-only: a pick on it returns \`upgrade-required\` before anything is armed.`,
    input: segmentSplitPickSchema,
    output: toolNoDataSchema,
  },
  "studio.itinerary.segment.splitPickCancel": {
    capability: "editor",
    description: "Cancel the armed split-point pick without splitting anything.",
    input: emptyInput,
    output: toolNoDataSchema,
  },
  "studio.itinerary.segment.splitPickSet": {
    capability: "editor",
    description:
      "Resolve a picked map coordinate into a segment split: projects the point onto the armed segment's line and splits it at the resulting fraction.",
    input: z.object({ lngLat: lngLatSchema }),
    output: toolNoDataSchema,
  },
  "studio.itinerary.segment.updateGeometry": {
    capability: "editor",
    description: `Replace a segment's geometry: 'directions' re-routes through ${VIA_RANGE} vias, 'linestring' stores a new freehand line. The backend re-routes the edited segment and its neighbours. Returns \`not-found\` for an itinerary that is not the one open or a segment it does not hold, \`edit-in-progress\` while another segment's geometry edit is armed, and \`collab-locked\` while a collaborator holds the segment or a neighbour.`,
    input: z.discriminatedUnion("mode", [
      z.object({
        itineraryId: z.string(),
        mode: z.literal("directions"),
        segmentId: z.string(),
        vias: viasSchema,
      }),
      z.object({
        itineraryId: z.string(),
        line: segmentLineSchema,
        mode: z.literal("linestring"),
        segmentId: z.string(),
      }),
    ]),
    output: toolNoDataSchema,
  },
  "studio.itinerary.segment.via.promptClose": {
    capability: "editor",
    description: "Dismiss the segment handle prompt, leaving the geometry unchanged.",
    input: emptyInput,
    output: toolNoDataSchema,
  },
  "studio.itinerary.segment.via.promptOpen": {
    capability: "editor",
    description:
      "Open the prompt asking whether a clicked handle of the segment being edited should be removed or routed through again.",
    // The handle a click landed on: its index in the active draft and its coordinate. The container
    // pixel the popup anchors at is NOT an argument: it is projected from the map at dispatch time,
    // so a caller only forwards what it observed.
    input: z.object({ index: z.number().int().min(0), lngLat: lngLatSchema }),
    output: toolNoDataSchema,
  },
  "studio.itinerary.segment.via.remove": {
    capability: "editor",
    description: "Remove the prompted point from the segment being edited.",
    input: segmentViaActionInput,
    output: toolNoDataSchema,
  },
  "studio.itinerary.segment.via.repeat": {
    capability: "editor",
    description:
      "Extend the segment being edited so it passes through the prompted point again (the loop-closing path).",
    input: segmentViaActionInput,
    output: toolNoDataSchema,
  },
} as const;
