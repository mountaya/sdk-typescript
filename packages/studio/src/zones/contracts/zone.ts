/**
 * Zones: the areas an organization draws, and the verbs that build, reshape and file them.
 *
 * One namespace per module, assembled in {@link studioToolContracts}. The split is not filing: a
 * namespace is the unit a consumer adopts and the unit a reviewer reads, and a single table of
 * every verb in the studio is neither.
 *
 * One distinction runs through nearly every verb here, and a caller who misses it sends a payload
 * the boundary refuses. A HAND-DRAWN zone carries a `geojson` Feature: the polygon somebody
 * placed. A COMPUTED zone carries a `source`: an isochrones reachability query the server
 * regenerates the polygon from on every write. Exactly one, never both, never neither: `create`
 * and `update` enforce that at the boundary, and `recompute` has nothing to re-run on a zone that
 * was drawn by hand.
 *
 * The consequence worth knowing before driving any of this: reshaping a computed zone by hand
 * DETACHES its query, one way. That is why `openForEdit` binds a computed zone without arming the
 * draw engine while a hand-drawn one opens ready to reshape: on a computed zone a stray drag is
 * enough to destroy the provenance the zone exists for.
 */

import * as z from "zod";

import {
  boundingBoxSchema,
  emptyInput,
  lngLatSchema,
  toolNoDataSchema,
} from "../../bus/contracts/shared.js";
import { openedOutputSchema } from "../../itinerary/contracts/itinerary.js";
import { restActivitySlugSchema } from "../../itinerary/rules/activity.js";
import {
  polygonGeometrySchema,
  zoneCircleParamsSchema,
  zoneSectorParamsSchema,
  zoneSensorParamsSchema,
} from "../rules/geometry.js";
import { zoneDescriptionSchema, zoneNameSchema } from "../rules/zoneMetadata.js";
import { ZONE_RANGES_MAX, zoneRangeTypeSchema, zoneSourceSchema } from "../rules/zoneSource.js";
import {
  zoneCreateMethodSchema,
  zoneEditLevelSchema,
  zoneEditModeSchema,
} from "../stores/zoneEdit.js";

/**
 * WINDOW_BOUND_FORM is the form a bound of a zone's window takes, as a manifest states it beside
 * the bound: the text a caller writes, with one written out.
 */
const WINDOW_BOUND_FORM = "an RFC 3339 date and time such as 2026-03-07T08:00:00Z";

/**
 * WINDOW_BOUND_REFUSAL is what a refused bound of a zone's window answers: the forms a bound
 * takes, so the caller's next call can carry one.
 */
const WINDOW_BOUND_REFUSAL = `a window bound is a Date or ${WINDOW_BOUND_FORM}`;

/**
 * windowBoundTextSchema is the text a bound of a zone's window is written as: an RFC 3339 date
 * and time, with a `Z`, an offset or neither.
 */
const windowBoundTextSchema = z.iso.datetime({ local: true, offset: true });

/**
 * isoDateSchema is one bound of a zone's temporal window: a `Date`, or a timestamp written as
 * text. Either lands as a `Date`.
 *
 * The text is an RFC 3339 date and time: with a `Z` or an offset, as the wire carries it, or with
 * neither, as a form's date-and-time field states it, which is read in the runtime's own time
 * zone. Everything else is refused at the boundary and never reaches the request: a number, which
 * could count seconds or milliseconds, a boolean, a date with no time, and any other text.
 * `new Date` would make an instant of each of them, and none is the moment its caller meant. A
 * `Date` that holds no instant is refused too.
 *
 * A refusal reads {@link WINDOW_BOUND_REFUSAL}, and the schema a manifest renders carries
 * {@link WINDOW_BOUND_FORM} as the bound's description: a `Date` has no JSON Schema form, so the
 * rendered type alone tells a model nothing of what to write.
 *
 * The text arm is a string held to {@link windowBoundTextSchema} by a refinement, and is not
 * that schema itself. A manifest renders a refinement as nothing, so a bound is stated as a
 * string and its description, where Zod's date-and-time schema renders its whole pattern beside
 * a description that already states the form, once a bound, on every request a model is sent.
 */
const isoDateSchema = z
  .union(
    [
      z.date(),
      z
        .string()
        .refine((text) => windowBoundTextSchema.safeParse(text).success)
        .transform((text) => new Date(text)),
    ],
    { error: WINDOW_BOUND_REFUSAL },
  )
  .meta({ description: WINDOW_BOUND_FORM });

/**
 * refineDateWindow is the start <= end check the create, the update and the commit share.
 *
 * It runs on the FINAL input (after any `.partial()`), so it fires only when BOTH bounds are
 * present. An absent or null bound is an explicit "no bound" and never fails the window, which is
 * what keeps a one-field update of a single bound from being rejected against a sibling nothing
 * here can see. The issue lands on `endAt`, the field a form flags. The parameter is typed
 * structurally so one refine serves the create's nullable bounds and the update's optional ones.
 */
const refineDateWindow = (
  input: { endAt?: Date | null | undefined; startAt?: Date | null | undefined },
  issueCtx: z.RefinementCtx,
): void => {
  if (
    input.startAt instanceof Date &&
    input.endAt instanceof Date &&
    input.startAt.getTime() > input.endAt.getTime()
  ) {
    issueCtx.addIssue({
      code: "custom",
      message: "the end must be on or after the start",
      path: ["endAt"],
    });
  }
};

/**
 * zoneFeatureSchema is the RFC 7946 Feature a hand-drawn zone is drawn as.
 *
 * A plain Feature wrapping a Polygon, simpler than the itinerary's single-level
 * GeometryCollection, so a caller forwards what it drew with no flatten or build step.
 * Only the geometry is read: the API keeps none of a zone feature's properties and mints the
 * feature's id itself, so whatever properties a caller's Feature carries (a null included) are
 * accepted here and never sent.
 */
const zoneFeatureSchema = z.object({
  geometry: polygonGeometrySchema,
  properties: z.record(z.string(), z.unknown()).nullish(),
  type: z.literal("Feature"),
});

/**
 * ZoneRangeType is how a reachability zone's budget is measured: `"time"`, in seconds of travel,
 * or `"distance"`, in meters of it.
 *
 * It is the contract's own vocabulary, the wire's `ZoneSource.range_type`, under the name the
 * zone tools, the zone form and a host's own measure picker share, so they agree by name and a
 * measure the contract adds reaches each of them.
 */
export type ZoneRangeType = z.infer<typeof zoneRangeTypeSchema>;

/**
 * zoneAnchorInput is what the two zone-open verbs are keyed on: the zone, plus the anchors a
 * caller may already hold.
 *
 * Both verbs frame the zone from its canonical geometry, which they only have once the read
 * resolves. `bounds` and `point` are what a row that already knows roughly where to look can
 * offer in the meantime, so the camera does not wait on the round trip.
 */
const zoneAnchorInput = z.object({
  bounds: boundingBoxSchema.optional(),
  point: lngLatSchema.optional(),
  zoneId: z.string(),
});

/**
 * createdZoneOutputSchema is the `output` of a verb that makes a zone: the new zone's id, and
 * the collections it could not be attached to.
 *
 * `failedCollectionIds` is always there, and empty when every chosen collection took the zone or
 * none was chosen. An attach runs after the zone exists, so one that fails never fails the verb:
 * the answer is `ok` and names the collections left out.
 *
 * `zoneId` is the empty string for a zone that was saved and that nothing names: a create the
 * API made and could not answer again, with no `Location` to read the zone at. The answer is `ok`
 * all the same, every chosen collection is named as left out, and the zone listings are read
 * again so the zone shows there; the create is never sent a second time.
 *
 * `studio.zone.editCommit` states it as optional: a session's commit answers it when it creates
 * the zone and no data when it reshapes a saved one. `studio.zone.create` states it with one
 * member more ({@link openedZoneOutputSchema}).
 *
 * Strict, because the answer is these members and nothing beside them.
 */
const createdZoneOutputSchema = z.strictObject({
  failedCollectionIds: z.array(z.string()),
  zoneId: z.string(),
});

/**
 * openedZoneOutputSchema is the `output` of `studio.zone.create`: what a verb that makes a zone
 * answers ({@link createdZoneOutputSchema}), and whether the zone was opened.
 *
 * `opened` is true when the create bound the zone to the panel and opened the zone surface on
 * it. It is false for a reader who moved on while the request was out, to another surface,
 * another zone or another create: the zone exists, `zoneId` names it, and what they opened
 * stays. So a caller branches on the member and reads no summary to learn which.
 */
const openedZoneOutputSchema = createdZoneOutputSchema.extend({ opened: z.boolean() });

/**
 * overtakenZoneOutputSchema is the `output` of `studio.zone.update` and `studio.zone.recompute`:
 * whether a newer write of the zone overtook theirs.
 *
 * `overtaken` is false when the zone the write answered is the one the studio holds. It is true
 * when a newer write of the same zone answered first: the server made both, the zone that is
 * cached and bound is the newer write's, and it holds what this write stored unless the newer
 * one replaced it. The answer is `ok` either way, since the write was made.
 *
 * Strict, because the answer is this member and nothing beside it.
 */
const overtakenZoneOutputSchema = z.strictObject({ overtaken: z.boolean() });

/**
 * proposedZoneOutputSchema is the `output` of `studio.zone.editPropose`: how the proposal landed.
 *
 * `stepped` is true when the proposal landed as one step of the open edit's history: over a
 * draft armed on its zone, and over a create surface open with no draft. One undo then takes the
 * step back whole, its shape, its severity, its name and its organization. It is false when the
 * proposal opened a draft of its own, which the reader cancels rather than undoes.
 *
 * Strict, because the answer is this member and nothing beside it.
 */
const proposedZoneOutputSchema = z.strictObject({ stepped: z.boolean() });

/** Every `studio.zone` verb a consumer can drive, keyed by the name the bus dispatches. */
export const zoneToolContracts = {
  "studio.zone.beginOriginPick": {
    capability: "editor",
    description: "Arm the map so the next click sets the reachability origin.",
    input: emptyInput,
    output: toolNoDataSchema,
  },
  "studio.zone.cancelOriginPick": {
    capability: "editor",
    description: "Disarm the reachability origin pick without placing a point.",
    input: emptyInput,
    output: toolNoDataSchema,
  },
  "studio.zone.create": {
    capability: "editor",
    description:
      "Create a zone from its name (2 to 30 characters, unique within the organization: a taken name fails with `conflict`), mode and level, an optional description (at most 100 characters), plus EITHER a drawn GeoJSON Feature (a hand-drawn zone) OR a reachability `source`: an isochrones query { kind: 'isochrones', activity, location: [lng, lat], range_type: 'time' | 'distance', range, speed? } the backend computes the polygon from (a computed zone). `speed` is a pace in km/h overriding the activity default and applies to a time range only. Provide exactly one of geojson/source, never both. Optionally a start/end window (`startAt`, `endAt`: RFC 3339 timestamps such as 2026-03-07T08:00:00Z), owning organization and visibility (`isPrivate`, true when omitted). The zone is created as a draft: the public sees nothing of it until it is published. Persists immediately, sets the zone active, and opens its panel, unless the user moved to another surface or another zone while it was created, or a staged import or suggestion shows, which stays on screen: `opened` in the answer says which. A zone saved whose answer the API could not give again, and that nothing names, answers ok with `zoneId` empty: it shows in the zone listings once they are read again, and is never to be created a second time. Returns `edit-in-progress`, and sends nothing, when an edit is already armed. An omitted organization is the personal space. A zone is written in an organization whose agreement includes Map Studio: the personal space holds none and answers `forbidden`, and an organization whose agreement does not include Map Studio answers `upgrade-required`.",
    // `collectionIds` files the zone as soon as it exists; the attach runs after the create
    // lands, so a collection that refuses it never costs the zone.
    input: z
      .object({
        collectionIds: z.array(z.string()).optional(),
        description: zoneDescriptionSchema.optional(),
        endAt: isoDateSchema.nullable().optional(),
        geojson: zoneFeatureSchema.optional(),
        // Private by default, as an itinerary is, so a create that omits it lands private. The
        // wire field is required, so the default is also what guarantees the request always
        // carries a concrete visibility rather than none.
        isPrivate: z.boolean().default(true),
        level: zoneEditLevelSchema,
        mode: zoneEditModeSchema,
        name: zoneNameSchema,
        organizationId: z.string().optional(),
        source: zoneSourceSchema.optional(),
        startAt: isoDateSchema.nullable().optional(),
      })
      .superRefine((input, issueCtx) => {
        // XOR: a zone is EITHER hand-drawn (geojson) OR computed (source), never both and never
        // neither. The server enforces the same rule, so asserting it here turns a failed round
        // trip into a bounded input error.
        const hasGeojson = input.geojson !== undefined;
        const hasSource = input.source !== undefined;
        if (hasGeojson === hasSource) {
          issueCtx.addIssue({
            code: "custom",
            message: "provide exactly one of geojson or source",
            path: [hasSource ? "source" : "geojson"],
          });
        }
      })
      .superRefine(refineDateWindow),
    output: openedZoneOutputSchema,
  },
  "studio.zone.createBegin": {
    capability: "editor",
    description:
      "Open the zone surface on a create, seeded with the authoring method ('draw' or 'reachability') and, for a reachability zone, the [lng, lat] origin to measure from. Over an armed edit, a person is asked to discard the work they have not saved first, the edit is closed once they agree (or at once when nothing changed), and `confirmation-denied` is returned when they keep it; a co-pilot's call returns `edit-in-progress`. Over a staged import or suggestion it asks to discard that draft first, and returns `confirmation-denied` when the reader keeps it and `conflict` while the draft is being saved. A zone is written in an organization whose agreement includes Map Studio: the personal space holds none and answers `forbidden`, and an organization whose agreement does not include Map Studio answers `upgrade-required`. A zone whose scope takes no edit is opened with studio.zone.openForView.",
    input: z.object({
      method: zoneCreateMethodSchema,
      origin: lngLatSchema.nullish(),
    }),
    output: toolNoDataSchema,
  },
  "studio.zone.delete": {
    capability: "editor",
    description:
      "Permanently delete a zone by id. Persists immediately and cannot be undone; the user is asked to confirm before it runs. Returns `collab-locked` when a collaborator is editing the zone.",
    input: z.object({ zoneId: z.string() }),
    output: toolNoDataSchema,
  },
  "studio.zone.editBegin": {
    capability: "editor",
    description:
      "Begin editing a zone's geometry: opens the edit session in the zone's mode and level color. The editor's map hook arms the TerraDraw engine from the session and locks the base map for the edit. Returns `edit-in-progress` when another authoring session is already armed, and `collab-locked` when a collaborator is editing the zone. A zone is written in an organization whose agreement includes Map Studio: a create naming the personal space, or a saved zone kept there, answers `forbidden`, since the personal space holds no zone; a create naming, or a saved zone in, an organization whose agreement does not include Map Studio answers `upgrade-required`. A create that names no organization yet, and a saved zone the session holds no record of, are not refused here: the save answers for them.",
    // The zone id keys the session: a freshly-minted client id while creating, the saved zone's
    // id while editing. `seedGeometry` is what an edit opens with and a create omits, so nothing
    // shows until the first stroke.
    input: z.object({
      intent: z.enum(["create", "edit"]),
      level: zoneEditLevelSchema,
      mode: zoneEditModeSchema,
      // The organization a CREATE session authors under, carried onto the session so the surface
      // can lock it and the commit can read it. Omitted for an edit, whose zone already has one.
      organizationId: z.string().optional(),
      seedGeometry: polygonGeometrySchema.optional(),
      zoneId: z.string(),
    }),
    output: toolNoDataSchema,
  },
  "studio.zone.editCancel": {
    capability: "editor",
    description:
      "Cancel the active zone edit: discard the draft, restore the zone's saved geometry on the map, and unlock the base map.",
    input: emptyInput,
    output: toolNoDataSchema,
  },
  "studio.zone.editCommit": {
    capability: "editor",
    description:
      "Commit the active zone edit: persist the drawn draft and its metadata (create a new zone, or update a saved zone's geometry, name, description, severity, and time window). A proposal that kept its reachability source persists that source so the backend recomputes the polygon; a hand-reshaped draft persists the drawn geometry. The zone stays displayed and the edit stays armed. A create that names no organization is the personal space. A zone is written in an organization whose agreement includes Map Studio: the personal space holds none and answers `forbidden`, and an organization whose agreement does not include Map Studio answers `upgrade-required`.",
    // Discriminated on `intent` because the two branches persist different metadata. A CREATE
    // carries the whole new-zone payload and the collections to file it into, and its name is
    // required because a zone cannot exist without one. An EDIT carries only what changed: a new
    // name, a description (`null` clears it) and the window; membership goes through the
    // dedicated picker. NEITHER carries geometry: the shape is read off the live draft, so what
    // persists is exactly what the engine drew.
    input: z
      .discriminatedUnion("intent", [
        z.object({
          collectionIds: z.array(z.string()).optional(),
          description: zoneDescriptionSchema.optional(),
          endAt: isoDateSchema.nullable().optional(),
          intent: z.literal("create"),
          // Private by default, as `studio.zone.create` is.
          isPrivate: z.boolean().default(true),
          name: zoneNameSchema,
          organizationId: z.string().optional(),
          startAt: isoDateSchema.nullable().optional(),
          zoneId: z.string(),
        }),
        z.object({
          description: zoneDescriptionSchema.nullable().optional(),
          endAt: isoDateSchema.nullable().optional(),
          intent: z.literal("edit"),
          name: zoneNameSchema.optional(),
          startAt: isoDateSchema.nullable().optional(),
          zoneId: z.string(),
        }),
      ])
      .superRefine(refineDateWindow),
    // A commit that creates answers what a create answers. One that reshapes a saved zone makes
    // none, and answers a summary alone.
    output: createdZoneOutputSchema.optional(),
  },
  "studio.zone.editPropose": {
    capability: "editor",
    description:
      "Propose a zone for the user to confirm: either pass a ready GeoJSON Feature ({kind:'feature'}: an isochrone Polygon from the data API, a drawn polygon area, or a DEM-thresholded band) OR a parametric spec ({kind:'circle'|'sector'|'sensor'} with a [lng, lat] center, radius in METERS, and bearings in compass DEGREES) which the tool builds into a Polygon. A circle, sector or sensor that reaches a pole (the pole within its sweep and its radius) is refused with `invalid-input`: shorten the radius or move the center. Every geometry is a Polygon; a Feature authors the generic 'polygon' mode. For a reachability isochrone, also pass a `source` ({ kind: 'isochrones', activity, location: [lng, lat], range_type: 'time' | 'distance', range, speed? }) alongside the polygon feature so the saved zone keeps its provenance and can be refreshed (a `source` beside a circle, a sector or a sensor is refused with `invalid-input`, since a zone saved with a source is a polygon); `speed` is a pace in km/h for a time range only, and a hand reshape of the draft drops the whole source. Pass the `name` the zone should be saved under (2 to 30 characters, unique within the organization); the user can change it before saving. Opens a live, editable draft and does NOT persist: the user saves. Proposed while the user has a zone draft or a zone create open, the proposal fills its shape, its severity, its name and its organization as one step of the edit's history: `stepped` is then true, and you tell the user that Undo takes the whole proposal back. Calling it again for the same zone is one more step, so you can iterate. To propose a reshape of a saved zone, open it with studio.zone.openForEdit first, then pass the `zoneId` of the zone that is open: the user's save then updates that zone, and its name stays its own. Any other `zoneId`, a saved zone that is not open included, proposes a new zone. Returns `edit-in-progress` when another edit is already armed, and `collab-locked` when a collaborator is editing the zone. A zone is written in an organization whose agreement includes Map Studio: the personal space holds none and answers `forbidden`, and an organization whose agreement does not include Map Studio answers `upgrade-required`.",
    // The geometry is discriminated so a caller never hand-writes coordinates for a shape that
    // has a closed form: one branch carries a ready Feature, each of the others a parametric spec
    // the tool builds. The mode is no field: it is derived from the branch, so a shape is drawn in
    // the mode of the branch that built it, a step taken over a reshape included.
    input: z
      .object({
        geometry: z.discriminatedUnion("kind", [
          z.object({ feature: zoneFeatureSchema, kind: z.literal("feature") }),
          z.object({ circle: zoneCircleParamsSchema, kind: z.literal("circle") }),
          z.object({ kind: z.literal("sector"), sector: zoneSectorParamsSchema }),
          z.object({ kind: z.literal("sensor"), sensor: zoneSensorParamsSchema }),
        ]),
        level: zoneEditLevelSchema,
        // The name the proposal is saved under, carried onto the session so the surface opens
        // with it filled in. Omit it and a re-proposal keeps the one already there.
        name: zoneNameSchema.optional(),
        // The organization the proposed create belongs to, carried onto the session. Omit it and
        // a re-proposal preserves the one already there rather than wiping it.
        organizationId: z.string().optional(),
        source: zoneSourceSchema.optional(),
        zoneId: z.string(),
      })
      // A zone saved beside a source is a polygon, and the API answers any other mode beside
      // one with a 400. A parametric branch is drawn and saved in its own mode, so a source
      // beside one is refused where it is proposed, and never when the user saves.
      .superRefine((input, issueCtx) => {
        if (input.source !== undefined && input.geometry.kind !== "feature") {
          issueCtx.addIssue({
            code: "custom",
            message: `a source describes a polygon feature: pass it beside { kind: 'feature' }, or leave it out for a ${input.geometry.kind}`,
            path: ["source"],
          });
        }
      }),
    output: proposedZoneOutputSchema,
  },
  "studio.zone.editRedo": {
    capability: "editor",
    description:
      "Redo the last undone change to the active zone edit: its shape, and the name, severity and organization a proposal set with it.",
    input: emptyInput,
    output: toolNoDataSchema,
  },
  "studio.zone.editUndo": {
    capability: "editor",
    description:
      "Undo the last change to the active zone edit: its shape, and the name, severity and organization a proposal set with it.",
    input: emptyInput,
    output: toolNoDataSchema,
  },
  "studio.zone.open": {
    capability: "authenticated",
    description:
      "Open the zone surface in the sidenav, on a fresh hand-drawn create. Returns `edit-in-progress` when an edit is already armed. Over a staged import or suggestion it asks to discard that draft first, and returns `confirmation-denied` when the reader keeps it and `conflict` while the draft is being saved.",
    input: emptyInput,
    output: toolNoDataSchema,
  },
  "studio.zone.openForEdit": {
    capability: "editor",
    description:
      "Load a saved zone into the editor: fetch its canonical geometry, open the zone panel and frame its bounds. A hand-drawn zone also arms its reshape session; a computed zone binds without arming, because reshaping it by hand would replace the reachability query it is generated from. Returns `edit-in-progress` when another edit is already armed, and `collab-locked` when a collaborator is editing a hand-drawn zone. Over a staged import or suggestion it asks to discard that draft first, and returns `confirmation-denied` when the reader keeps it and `conflict` while the draft is being saved. A zone whose scope takes no edit is refused before anything is bound or armed: one kept in the personal space answers `forbidden`, and one in an organization whose agreement does not include Map Studio answers `upgrade-required`; open either with studio.zone.openForView, which stays open, as studio.zone.delete does.",
    input: zoneAnchorInput,
    output: openedOutputSchema,
  },
  "studio.zone.openForView": {
    capability: "authenticated",
    description:
      "Open a saved zone in read-only view: fetch its canonical geometry, bind the zone panel to it, and frame its bounds, without arming an edit session. Returns `edit-in-progress` when another edit is already armed. Over a staged import or suggestion it asks to discard that draft first, and returns `confirmation-denied` when the reader keeps it and `conflict` while the draft is being saved.",
    input: zoneAnchorInput,
    output: openedOutputSchema,
  },
  "studio.zone.publish": {
    capability: "editor",
    description:
      "Publish the zone, freezing its current shape and details into the version the public surfaces serve: the collection embeds and share links that hold it. The studio keeps editing the draft. Refused while the zone is being edited, or locked in the collaboration session. Returns `forbidden` for a personal zone, `upgrade-required` where the organization's agreement does not include Map Publishing, and `limit-reached` when the organization already publishes as many zones as its agreement allows.",
    input: z.object({ zoneId: z.string() }),
    output: toolNoDataSchema,
  },
  "studio.zone.reachabilityPreview": {
    capability: "authenticated",
    description:
      "Preview reachability bands for a computed zone on the map: compute the isochrones for an origin, activity, travel budget and optional speed, and paint them without persisting. An empty band set clears the preview.",
    // An EMPTY `ranges` is the clear signal, which is why the floor is zero and the ceiling is
    // ZONE_RANGES_MAX: a caller tearing the preview down sends nothing, and the cap is what stops
    // one call from fanning out into an unbounded number of upstream isochrone queries.
    input: z.object({
      activity: restActivitySlugSchema,
      level: zoneEditLevelSchema,
      location: lngLatSchema,
      ranges: z.array(z.number().positive()).max(ZONE_RANGES_MAX),
      rangeType: zoneRangeTypeSchema,
      speed: z.number().positive().optional(),
    }),
    // The bands on the map once the preview is painted. A clear paints none, and an answer a
    // later preview overtook is dropped: each answers a summary alone.
    output: z.strictObject({ count: z.number().int().min(0) }).optional(),
  },
  "studio.zone.recompute": {
    capability: "editor",
    description:
      "Refresh a computed zone's geometry by re-running the reachability query it stores, unchanged: for when the world it measures may have moved, not to change the query itself. To change the origin, activity, budget or speed, send a new `source` through studio.zone.update. A zone drawn by hand has no query to recompute and returns an error. Targets the given zoneId, or the open zone when none is passed. `overtaken` in the answer is true when a newer write of the zone answered first: the zone then holds what that write left. Returns `collab-locked` when a collaborator is editing the zone. A zone is written in an organization whose agreement includes Map Studio: the personal space holds none and answers `forbidden`, and an organization whose agreement does not include Map Studio answers `upgrade-required`.",
    input: z.object({ zoneId: z.string().optional() }),
    output: overtakenZoneOutputSchema,
  },
  "studio.zone.setCreateMethod": {
    capability: "editor",
    description: "Switch the zone create between drawing by hand and computing reachability.",
    input: z.object({ method: zoneCreateMethodSchema }),
    output: toolNoDataSchema,
  },
  "studio.zone.setLevel": {
    capability: "editor",
    description:
      "Set the severity level on the active zone edit, recoloring the live draft. The committed level is persisted when the edit is saved.",
    input: z.object({ level: zoneEditLevelSchema }),
    output: toolNoDataSchema,
  },
  "studio.zone.setOrigin": {
    capability: "editor",
    description: "Set the [lng, lat] origin a reachability zone is measured from.",
    input: z.object({ lngLat: lngLatSchema }),
    output: toolNoDataSchema,
  },
  "studio.zone.unpublish": {
    capability: "editor",
    description:
      "Withdraw the zone's publication, so the public surfaces stop serving it. The draft is untouched: only the frozen public copy goes. The user is asked to confirm before it runs.",
    input: z.object({ zoneId: z.string() }),
    output: toolNoDataSchema,
  },
  "studio.zone.update": {
    capability: "editor",
    description:
      "Update a zone's METADATA: its name (2 to 30 characters, unique within the organization: a taken name fails with `conflict`), description (at most 100 characters; `null` clears it), severity level, start/end time window (`startAt`, `endAt`: RFC 3339 timestamps such as 2026-03-07T08:00:00Z; `null` clears a bound) and visibility (`isPrivate`), which takes effect at once, published or not. Only the provided fields change and the mode cannot change; persists immediately. Sending a reachability `source` instead recomputes the geometry from that isochrones query, which is how a computed zone's origin, activity, budget or `speed` is changed, and re-sending the stored source unchanged is a refresh. `source` and a hand-drawn `geojson` reshape are mutually exclusive. For a hand-drawn GEOMETRY change use studio.zone.editPropose (which opens a live draft the user saves); do not reshape a zone through this tool. `overtaken` in the answer is true when a newer write of the zone answered first: the zone then holds what that write left. Returns `collab-locked` when a collaborator is editing the zone. A zone is written in an organization whose agreement includes Map Studio: the personal space holds none and answers `forbidden`, and an organization whose agreement does not include Map Studio answers `upgrade-required`.",
    // A partial over a base that carries no `.default()`, which is what makes it a true patch: an
    // omitted field stays undefined and is dropped from the body rather than re-sent at a
    // default, so a one-field update never resets its siblings. `mode` is absent because it is
    // immutable once a zone exists.
    input: z
      .object({
        description: zoneDescriptionSchema.nullable(),
        endAt: isoDateSchema.nullable(),
        isPrivate: z.boolean(),
        level: zoneEditLevelSchema,
        name: zoneNameSchema,
        startAt: isoDateSchema.nullable(),
      })
      .partial()
      .extend({
        geojson: zoneFeatureSchema.optional(),
        source: zoneSourceSchema.nullable().optional(),
        zoneId: z.string(),
      })
      .superRefine((input, issueCtx) => {
        // Send `source` to recompute the geometry, or `geojson` to reshape by hand (which
        // detaches any existing source), never both. An explicit `source: null` is "no source"
        // and does not count as present, so it may accompany a reshape. Mirrors the server's rule.
        if (input.geojson !== undefined && input.source != null) {
          issueCtx.addIssue({
            code: "custom",
            message: "send either geojson or source, not both",
            path: ["source"],
          });
        }
      })
      .superRefine(refineDateWindow),
    output: overtakenZoneOutputSchema,
  },
} as const;
