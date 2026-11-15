import type { Polygon } from "geojson";
import * as z from "zod";
import type { StateCreator } from "zustand/vanilla";

import type { ZoneLevel } from "@mountaya/client";
import { ZONE_MODES } from "@mountaya/elements/data";

import { appendHistoryStep } from "../../edit/rules/history.js";
import type { ItinerarySliceState } from "../../itinerary/stores/itinerary.js";
import type { Zone, ZoneSource } from "../../rules/types.js";
import { polygonGeometrySchema } from "../rules/geometry.js";
import { zoneSourceSchema } from "../rules/zoneSource.js";

// The defaults a create opens on are declared in a module with no schema and no store
// behind it, so a reader of the constants alone, the zone form's engine among them, carries
// neither. They are published from here, beside the vocabularies they are members of.
export {
  DEFAULT_ZONE_CREATE_METHOD,
  DEFAULT_ZONE_LEVEL,
  DEFAULT_ZONE_MODE,
} from "../rules/zoneDefaults.js";

/**
 * zoneEditModeSchema is the closed set of zone authoring modes: the geometric primitive a zone
 * is drawn as. Every mode draws a filled Polygon area: `freehand` traces its area by a single
 * drag while the rest place it parametrically or vertex by vertex. `select` is NOT a member: it
 * is TerraDraw's edit mode the engine arms alongside the active draw mode, never a zone's own
 * mode. Zod-first because the value is shared with the zone editBegin tool input and validated
 * when an agent (or the UI) opens an edit. A session draws every shape a hand makes in the mode
 * it opened in. A step that states another mode moves the session to it
 * ({@link ZoneEditSliceActions.pushZoneDraft}), and an undo restores the mode with the shape.
 *
 * **Built OVER `ZONE_MODES` rather than beside it.** A list that spells the renderer's values
 * out again beside its tuple is two lists free to disagree, which is the exact failure
 * `zones.ts` is written to prevent and says so in its own docblock. `z.enum` over the tuple
 * makes the agreement a type error instead of a promise: the tuple is the vocabulary, this is
 * the one seam that validates it.
 */
export const zoneEditModeSchema = z.enum(ZONE_MODES);

/**
 * ZoneEditMode is one zone authoring mode, derived from zoneEditModeSchema. The
 * web zone engine maps it onto a single TerraDraw draw mode for the session.
 */
export type ZoneEditMode = z.infer<typeof zoneEditModeSchema>;

/**
 * zoneCreateMethodSchema is how the user is defining a new zone: `draw` places the shape by hand
 * with the draw engine, `reachability` computes it from an origin, an activity and a travel
 * budget. It is the create flow's single branch key: an EDIT derives the same distinction from
 * whether the saved zone carries a `source`, so the two never need a parallel notion of "what
 * kind of zone is this". Zod-first because it crosses the bus boundary on the zone create-begin
 * tool input.
 */
export const zoneCreateMethodSchema = z.enum(["draw", "reachability"]);

/**
 * ZoneCreateMethod is one zone authoring method, derived from
 * zoneCreateMethodSchema.
 */
export type ZoneCreateMethod = z.infer<typeof zoneCreateMethodSchema>;

/**
 * ZoneCreateSeed is the starting state of a zone create: the authoring method to
 * open on, the origin to seed a reachability create with (null for a draw, or for a
 * reachability create the user will place the origin for themselves), and whether
 * the create takes its context from the itinerary currently open. Every field is
 * required so a caller states the whole starting state rather than inheriting half
 * of a previous create's.
 *
 * `inheritItinerary` is the difference between the two ways a create starts. Begun
 * from the map INSIDE an open itinerary, the owning organization, the collections
 * and the activity are already settled: asking for them again offers three chances
 * to file the zone somewhere the itinerary is not. Begun from the sidenav, there is
 * no itinerary in play and all three are the user's to choose.
 */
export interface ZoneCreateSeed {
  inheritItinerary: boolean;
  method: ZoneCreateMethod;
  origin: [number, number] | null;
}

/**
 * zoneEditLevels is every severity the contract gives a zone, each keyed by itself, in the order
 * a severity picker lists them.
 *
 * The `satisfies` clause ties it to the generated `ZoneLevel` in both directions: a level the
 * contract adds leaves a missing key, and one it does not declare is an excess property. So a
 * level added to the contract and not here fails to compile, where a list written in place
 * would refuse it at the bus and read as the caller's mistake.
 */
const zoneEditLevels = {
  info: "info",
  resolved: "resolved",
  warning: "warning",
  danger: "danger",
} as const satisfies { [K in ZoneLevel]: K };

/**
 * zoneEditLevelSchema is the closed set of zone severity levels, and it drives the color the
 * live draft and the persisted tiles paint (see `zoneLevelColors`). The value is `resolved`
 * (NOT `success`). Zod-first because the level crosses the bus boundary from a severity
 * picker (or an agent call) into the create/update tool input.
 *
 * `Edit` is in the name because the client publishes a second zone-level vocabulary beside the
 * REST contract's `ZoneLevel`: the Data API's `DataSchema.ZoneLevel`, which screams its members
 * (`INFO`, `DANGER`). This one is the REST contract's, which does not. They are one vocabulary in
 * two wire spellings, mutually unassignable, and that is the correct outcome: a `"danger"` sent
 * where `"DANGER"` is expected is a bug and the compiler should say so. What is NOT correct is
 * two exports named so alike that a consumer picks by autocomplete.
 *
 * Its members are {@link zoneEditLevels}, which is tied to the contract's `ZoneLevel` where it is
 * declared.
 */
export const zoneEditLevelSchema = z.enum(zoneEditLevels);

/**
 * ZoneEditLevel is one zone severity level, derived from {@link zoneEditLevelSchema}.
 */
export type ZoneEditLevel = z.infer<typeof zoneEditLevelSchema>;

/**
 * zoneEditBeginSchema is the input that starts a zone geometry edit: the zone id
 * the session is keyed on (a freshly-generated client id while creating, the
 * existing zone id while editing), the authoring mode (the one the session
 * opens in), the severity level the draft renders its color from, whether the
 * session is a fresh create (no seeded shape until the first draw gesture) or an
 * edit of a saved zone, and the optional seed geometry an edit opens with (the
 * Polygon every zone mode draws; omitted for a create). Zod-first because it is
 * shared with the zone editBegin tool input and validated when an agent (or the
 * panel) opens an edit; the draft geometry and its history are not part of this
 * input: they accrue in the slice as the edit proceeds.
 *
 * The seed geometry and the source are read by the schemas the zone tools read them by: a seed is
 * a Polygon a zone can be drawn from ({@link polygonGeometrySchema}: the kind, at least one ring,
 * four positions of finite numbers or more in each), and a source is a reachability query the
 * tools take ({@link zoneSourceSchema}). So a host that parses a session's opening with this
 * schema refuses what `studio.zone.editBegin` and `studio.zone.editPropose` refuse. The types
 * stay GeoJSON's `Polygon` and the wire's `ZoneSource`.
 */
export const zoneEditBeginSchema = z.object({
  intent: z.enum(["create", "edit"]),
  level: zoneEditLevelSchema,
  mode: zoneEditModeSchema,
  // The name a CREATE session proposes, when the proposal came with one (an agent's
  // editPropose), carried onto the session so the create surface opens with it filled
  // in. Absent or null for a create begun by hand, and for an edit, whose saved zone
  // already carries its name.
  name: z.string().nullish(),
  // The owning organization a CREATE session is opened for (the panel's Step 1
  // choice, or an agent proposal's org), carried onto the session so the locked
  // create surface, the co-pilot entry, and the commit all read one source (the
  // zone analogue of the itinerary's org living on its persisted record). Absent
  // or null for an edit: a saved zone's org is fixed on the record.
  organizationId: z.string().nullish(),
  seedGeometry: polygonGeometrySchema.optional(),
  // The generative provenance a computed proposal opens with (an isochrones
  // reachability query), carried onto the session so the human save can persist
  // the zone WITH its source rather than as a hand-drawn shape. Absent (or null)
  // for a hand-drawn proposal/edit. Typed as the wire's ZoneSource, and held to the shape
  // the zone tools hold a query to.
  source: z
    .custom<ZoneSource>((value) => zoneSourceSchema.safeParse(value).success, {
      error: "a zone source is an isochrones reachability query, as the zone tools take one",
    })
    .nullish(),
  zoneId: z.string(),
});

/**
 * ZoneEditBegin is the zone + mode + level a zone edit starts with, derived from
 * zoneEditBeginSchema.
 */
export type ZoneEditBegin = z.infer<typeof zoneEditBeginSchema>;

/**
 * ZoneDraftSnapshot is one undo/redo history entry: a draft geometry with the mode it is drawn
 * in and the query it came from, and, for a step a proposal recorded, the fields it filled.
 *
 * A computed zone's shape is its query's output until a hand reshapes it, so a step that
 * restored the geometry alone would bring back the query's polygon as a hand-drawn shape, and a
 * save would stop the server recomputing it. The mode is held for the same reason: a history
 * can hold a circle under an isochrone's polygon, and an undo that brought the circle back under
 * the polygon's mode would save it as one.
 */
export interface ZoneDraftSnapshot {
  /**
   * fields are the severity, the name and the organization as they stand on this side of a step
   * `studio.zone.editPropose` recorded, which fills them with the shape: an undo or a redo across
   * that step restores them with the shape. Null on either side of a step a hand recorded, whose
   * undo and redo leave every field as the reader holds it, a severity picked or a name typed
   * since included.
   */
  fields: {
    /** The severity the draft is painted in. */
    level: ZoneEditLevel;
    /** The name a proposal gave the draft, or null where the form's own name stands. */
    name: string | null;
    /** The organization a create is filed under, or null where the form's own choice stands. */
    organizationId: string | null;
  } | null;
  geometry: Polygon | null;
  /** The authoring mode the shape is drawn in, which the session takes back with the shape. */
  mode: ZoneEditMode;
  source: ZoneSource | null;
}

/**
 * ZoneEditSession is the active zone geometry edit: the zone being authored, the authoring mode
 * (the mode the draft is drawn in), the severity level the draft and its swatches render their
 * color from, whether the session is a fresh `create` or an `edit` of a saved zone, the current
 * draft geometry (null when the edit starts empty: a from-scratch create before the first draw
 * gesture lands), and the undo/redo history as past/future stacks of {@link ZoneDraftSnapshot},
 * each pairing a draft geometry with the mode it is drawn in and the computed `source` it
 * carried. It is the zone-family analogue of {@link SegmentEditSession}: the map adapter
 * re-seeds the TerraDraw zone engine from `draft` whenever it changes (the seam the panel and
 * the agent both drive), and undo/redo expose the geometry to re-apply by writing it back to
 * `draft`.
 *
 * The history holds one step per gesture. The live frames of a drag move `draft` and record
 * nothing, the first of them keeping the snapshot the gesture started from in `gestureStart`;
 * the settled draft that closes the gesture moves that snapshot (or, for a discrete edit, the
 * current one) onto `past` and clears `future`, and `past` keeps the most recent steps up to the
 * edit history's limit. A create's empty start is never a step: the map has no way to drop a
 * drawn shape, so an undo stops at the first shape drawn and the store and the map hold the same
 * thing after it. Undo moves the current snapshot to `future` and restores the top of `past`,
 * its geometry, mode and source together, and the severity, name and organization with them
 * across a step a proposal recorded; redo does the reverse.
 *
 * The draft is a GeoJSON Polygon (the single source the persisted Feature is built from on
 * create) and is not Zod-validated here, the same trust boundary the segment session's draft
 * takes: GeoJSON is structurally large and trusted in-process. It is deliberately kept a
 * distinct type from segment/waypoint sessions: a zone session carries no routing state,
 * no live routed segment, and no POI snapshot (only the drawn shape, its mode and its level),
 * so forcing it into a shared shape would replace clear per-family fields with a union readers
 * must narrow. The behavior that IS shared lives one layer down on the map client's edit
 * engines and one layer up in the tool-bus teardown (`teardownActiveEditSession`).
 */
export interface ZoneEditSession {
  draft: Polygon | null;
  future: ZoneDraftSnapshot[];
  /**
   * gestureStart is the snapshot a gesture in progress started from: the draft and source as
   * they stood before its first live frame, which is the step its settled draft records. Null
   * while no gesture is in progress, which is every moment but the frames of a drag. An undo or
   * a redo moves the history under an open gesture, so either one clears it.
   */
  gestureStart: ZoneDraftSnapshot | null;
  intent: "create" | "edit";
  level: ZoneEditLevel;
  /**
   * mode is the authoring mode the draft is drawn in: the one the session opened in, for every
   * shape a hand makes. A step that states another mode moves it
   * ({@link ZoneEditSliceActions.pushZoneDraft}), and an undo or a redo restores the mode of the
   * shape it lands on. A create is saved under it, and a map binding arms its engine by it, so
   * a session whose mode moved is armed again from its draft.
   */
  mode: ZoneEditMode;
  /**
   * name is the name a proposal gave a CREATE session, which the create surface shows in place
   * of its own until the reader types another. Null where the form's own name stands: a create
   * begun by hand, a create whose reader typed over the proposal's name, and an edit of a saved
   * zone, whose name lives on the record. A proposal sets it as part of its step
   * ({@link ZoneEditSliceActions.pushZoneDraft}), so an undo of the proposal restores it.
   */
  name: string | null;
  /**
   * organizationId is the owning organization a CREATE session was opened for (the panel's Step 1
   * choice, or an agent proposal's org), carried here so the locked create surface, the co-pilot
   * entry (ZoneContent), and the co-pilot's resource resolution (CopilotPanel) read one source
   * while nothing is persisted yet: the zone analogue of the itinerary's org living on
   * activeItinerary. Null for an edit of a saved zone, whose org is fixed on the record. A
   * proposal's step fills it, and a zone form writes its reader's pick over it
   * ({@link ZoneEditSliceActions.setZoneEditOrganization}).
   */
  organizationId: string | null;
  past: ZoneDraftSnapshot[];
  /**
   * savedGeometry is the last PERSISTED shape the live draft is compared against
   * to decide whether the edit has unsaved changes (the dirty signal the Save
   * button reads through {@link selectZoneEditDirty}). An edit of a saved zone
   * opens with the baseline = its canonical geometry (so it opens clean: Save is
   * disabled until a reshape diverges); a create opens with null, its seed included (no shape
   * persisted yet, so a proposed or drawn shape is itself the dirty signal). A successful
   * save advances the baseline to the just-persisted geometry through
   * {@link ZoneEditSliceActions.setZoneSavedGeometry}, so the session stays armed
   * but the Save button disables again until the next change. It is the zone
   * analogue of the segment session's persisted-vs-draft comparison, kept on the
   * session so the selector reads one source of truth.
   */
  savedGeometry: Polygon | null;
  /**
   * source is the generative provenance the session carries while a COMPUTED
   * proposal is open (an isochrones reachability query the agent or the create
   * wizard produced): the human save persists the zone with this `source` so the
   * server recomputes its authoritative polygon, rather than persisting the draft
   * as a hand-drawn shape. It is null for a hand-drawn create/edit.
   *
   * Any INTERACTIVE geometry mutation of the draft (a live frame through setZoneEditLiveDraft,
   * a draw or a settled reshape through pushZoneDraft) clears it to null: once reshaped by hand,
   * the drawn shape is not the query's output (the same rule the server applies to a segment
   * whose routed geometry is reshaped by hand), so a subsequent save carries the drawn geojson,
   * not the stale query. The history pairs each shape with the source it had, so an undo back to
   * the query's polygon restores the query with it and a redo detaches it again. A programmatic
   * re-seed through setZoneEditDraft leaves it as it is: only a human edit detaches it.
   */
  source: ZoneSource | null;
  zoneId: string;
}

/**
 * ZonePreviewBand is one reachability band the create wizard previews on the map
 * before persisting: the isochrone polygon the data API computed for a single
 * range value plus that value (seconds for a time range, meters for a distance
 * range, kept for a legend/label). The wizard computes the whole set client-side
 * and the preview-sync hook paints their outlines; the persisted zones are created
 * one-per-band with a `source`, and the server computes each authoritative
 * polygon, so these preview shapes are never themselves persisted.
 */
export interface ZonePreviewBand {
  geometry: Polygon;
  value: number;
}

/**
 * zonePreviewQueryKey is the identity of the upstream call a preview came from: everything that
 * changes the SHAPE (the origin, the activity, the measure, the band values, the pace) and
 * nothing that only changes how it is PAINTED. The preview tool compares the incoming key with
 * the one on the slot and skips the request when they match, so recoloring a band by severity,
 * or re-picking the value it already holds, repaints without spending an upstream call, which
 * a routing engine computes. Built here rather than at the call site so the writer and the
 * comparer can never disagree about what counts as a different shape.
 */
export const zonePreviewQueryKey = (input: {
  activity: string;
  location: [number, number];
  ranges: number[];
  rangeType: string;
  speed?: number | undefined;
}): string =>
  JSON.stringify([
    input.activity,
    input.location,
    input.rangeType,
    input.ranges,
    input.speed ?? null,
  ]);

/**
 * ZonePreview is the transient reachability overlay the zone panel shows while a
 * computed zone is being configured: the computed bands, the `origin` they are
 * measured from, the `activity` they were computed for, the severity `level` they
 * paint in (the hook resolves the color through zoneLevelColors), and the
 * `queryKey` identifying the upstream call they came from. Null when no preview is up.
 *
 * `activity` is carried for the PAINT, not for the query: the query's own copy is
 * already folded into `queryKey`. The origin marker draws the activity's silhouette,
 * so a band set says what it was measured for without a legend: the same 30 minutes
 * on foot and on a road bike are different areas, and the marker is where that reads.
 *
 * Held distinct from the itinerary preview inputs so the two never share a sink: the
 * one preview-sync hook reads both and paints exactly one overlay, so there is no
 * last-writer-wins contention between a suggested itinerary and a zone band set.
 */
export interface ZonePreview {
  activity: string;
  bands: ZonePreviewBand[];
  level: ZoneEditLevel;
  origin: [number, number] | null;
  queryKey: string;
}

/**
 * ZoneEditSliceState is the active zone edit session and the zone the panel is
 * bound to.
 */
export interface ZoneEditSliceState {
  /**
   * zoneCreateMethod is how the zone being created is defined: by hand with the
   * draw engine, or computed from a reachability query. It is the create flow's
   * branch key, seeded when the create surface opens (the map context menu's
   * "Reachability from here…" seeds `reachability`, the sidenav entry `draw`) and
   * changed by the panel's own method picker. Null when no create is being set
   * up. An EDIT does not read it: a saved zone's method is derived from whether
   * it carries a `source`, so a stale value can never mislabel an existing zone.
   */
  zoneCreateMethod: ZoneCreateMethod | null;
  /**
   * zoneCreateInheritsItinerary is true while the create in progress takes its
   * organization, collections and activity from the itinerary open in the editor
   * rather than asking for them. Seeded by the entry point (the map's context menu
   * sets it, the sidenav's zone button does not) and false whenever no create is
   * being set up. The panel reads it to drop the organization, collections and
   * activity controls and state what was inherited instead. An EDIT never reads it:
   * a saved zone carries its own organization.
   */
  zoneCreateInheritsItinerary: boolean;
  /**
   * zoneCreatePickedLevel is the severity the reader of the create in progress picked themselves,
   * or null while they have picked none, which is how a create starts
   * ({@link ZoneEditSliceActions.resetZoneCreate}) and which a form shows as
   * {@link DEFAULT_ZONE_LEVEL}.
   *
   * A zone form writes it when its reader picks a severity for a create
   * ({@link ZoneEditSliceActions.setZoneCreatePickedLevel}). `studio.zone.editPropose` reads it
   * when a proposal joins a create that has no draft armed: the step the proposal records holds
   * this severity, so an undo of the proposal shows the reader's again. It is a slot of the
   * create and no member of the session, so a level written on the draft
   * ({@link ZoneEditSliceActions.setZoneEditLevel}) leaves it as it is.
   */
  zoneCreatePickedLevel: ZoneEditLevel | null;
  /**
   * zoneCreateOrigin is the [lng, lat] point a reachability create measures from,
   * or null before one is placed. Seeded from the right-clicked coordinate when
   * the create is opened from the map, and rewritten by each map pick. Set only
   * through the tool bus.
   */
  zoneCreateOrigin: [number, number] | null;
  /**
   * zoneCreateSerial counts the creates begun on this store: every
   * {@link ZoneEditSliceActions.resetZoneCreate} adds one, and nothing else moves it.
   *
   * It is what tells two creates apart. Two entries into the create surface with one seed write
   * the same method, origin and inheritance, so a form that reads those alone takes the second
   * create for the first and keeps what was typed into it. A form reads the serial beside them
   * and starts from a create's defaults when it moves.
   */
  zoneCreateSerial: number;
  /**
   * zoneFormUnsaved is true while a zone form holds something leaving would lose: a saved zone's
   * name, description, severity, window or reachability parameters moved off what the zone says,
   * or its shape reshaped, a drawn create with a shape, and a computed create the reader changed
   * since it opened. False while no form is mounted and once a form saves.
   *
   * It is the form's own answer, which only the form holds: the shape lives on
   * {@link ZoneEditSliceState.zoneEditSession}, and the fields a reader types live in the form
   * until they are saved. A zone form writes it ({@link ZoneEditSliceActions.setZoneFormUnsaved})
   * while it is mounted, and false as it unmounts. `studio.zone.publish` refuses while it holds,
   * and the zone's publication band stands its Publish down: a publish freezes what was saved,
   * so it would leave out what the reader means to publish.
   */
  zoneFormUnsaved: boolean;
  /**
   * zoneOriginPicking is true while the map is armed to capture the next click as
   * the reachability origin. It is the zone-family counterpart of the suggest
   * session's `picking` slot and the segment split's pick slot: the picking hook
   * arms off it, and the one-shot setter clears it, so the whole cursor + tooltip
   * + engine lifecycle tears down without an explicit stop call.
   */
  zoneOriginPicking: boolean;
  /**
   * zonePreview is the reachability overlay the zone panel paints while a
   * computed zone is being configured, or null when none is up. It is set only
   * through the tool bus (the reachability-preview tool computes the bands from
   * the data API and writes them here) and read by the preview-sync hook. Kept
   * separate from the itinerary preview state so the two preview sources never
   * contend for the single map overlay sink.
   */
  zonePreview: ZonePreview | null;
  /**
   * zonePreviewSerial counts what happens to the reachability preview: every question asked of
   * it ({@link ZoneEditSliceActions.beginZonePreviewRequest}) and every write of
   * {@link ZoneEditSliceState.zonePreview}, a clear included, adds one.
   *
   * It is how a late answer is told from the one awaited. The preview tool keeps the serial its
   * question was given and writes its bands only while the store still reads it. A later
   * question, a later write and a clear each move it, so the slot never takes bands that one of
   * them superseded, in whatever order the answers land.
   */
  zonePreviewSerial: number;
  /**
   * activeZone is the zone the zone panel is open for, or null when no zone is
   * being viewed or authored. It is the zone-family analogue of activeItinerary:
   * the panel reads it to render a saved zone's metadata for an edit, and a
   * create flow clears it (the in-flight shape lives on zoneEditSession until
   * the create persists). Set only through the tool bus. Server state otherwise
   * stays in the query cache; this slot holds the one zone the panel is bound
   * to, the same decoupling activeItinerary makes for the itinerary editor.
   */
  activeZone: Zone | null;
  /**
   * zoneEditSession is the active zone geometry edit (null while no zone is being authored).
   * Mutually exclusive with segmentEditSession AND waypointEditSession by tool-layer policy (the
   * editBegin handlers reject opening a second session while any is already armed): the
   * discriminated `selectActiveEditEngine` selector folds all three into the canonical "an
   * engine is armed" predicate so one authoring surface owns the cursor/engine at a time.
   * Kept a distinct type from the other two sessions on purpose: see the note on
   * ZoneEditSession for why it models a different concern.
   */
  zoneEditSession: ZoneEditSession | null;
}

/**
 * ZoneEditSliceActions are the zone authoring session lifecycle plus the draft history and
 * metadata setters. Two callers reach them: the tool bus's handlers, and a map binding's draft
 * subscription (studio-react's `useStudioZoneEditing`), which writes the draft setters on the
 * store directly (the live frame and the settled push).
 */
export interface ZoneEditSliceActions {
  /**
   * beginZonePreviewRequest records that a reachability preview is asked for, and returns the
   * serial of the question: {@link ZoneEditSliceState.zonePreviewSerial} once it has added one.
   *
   * The caller keeps the serial across its request and compares it with the store's when the
   * answer lands. Equal, the answer is the one awaited. Any other value means a later question,
   * a write or a clear came first, and the answer is dropped.
   */
  beginZonePreviewRequest: () => number;
  /**
   * beginZoneEdit opens a zone geometry edit session: the single record the map seam and the
   * zone editing hook both read to arm the TerraDraw zone engine and surface the in-flight
   * draft. The session seeds its draft from the optional seed geometry (an edit of a saved zone
   * opens with its shape; a create opens on a proposal's shape, or empty until the first draw
   * gesture lands) and starts with empty undo/redo stacks. The seed is the saved shape of an edit
   * alone: a create has nothing saved, so a seeded create is unsaved from its first frame. A
   * second open replaces the previous session. Mutual exclusion across the segment, waypoint and
   * zone families is enforced one level up at the tool layer, so the store action itself is
   * trustful. Clears any prior selection so the itinerary-focused emphasis paint does not linger
   * over a zone edit.
   */
  beginZoneEdit: (begin: ZoneEditBegin) => void;
  /**
   * cancelZoneEdit closes the active zone edit session without persisting (the
   * slot becomes null). The tool layer disposes the map engine and restores the
   * zone's tile copy; the store action's only job is to clear the session so a
   * re-open reads a clean state. A no-op when no zone session is active, so a
   * defensive call from a navigate-away guard is safe.
   */
  cancelZoneEdit: () => void;
  /**
   * commitZoneEdit closes the active zone edit session, for a caller that has persisted its
   * draft. A no-op when no zone session is active.
   *
   * The studio's own zone tools never call it. `studio.zone.editCommit` persists the draft and
   * leaves the session armed, so the saved zone stays editable on the map, and every teardown
   * runs {@link ZoneEditSliceActions.cancelZoneEdit}. It stands beside `commitSegmentEdit` and
   * `commitWaypointEdit` for a host that drives the store itself and closes a zone edit on save.
   */
  commitZoneEdit: () => void;
  /**
   * pushZoneDraft records one undo step, clears `future`, writes the new draft and detaches the
   * computed source. The settled interactive emissions (a completed draw, the draft closing a
   * drag, reported through onZoneDraftChange) funnel through this, so every gesture records a
   * single history entry: the snapshot the gesture started from when live frames opened one
   * (`gestureStart`), and the current snapshot otherwise. A create's empty start is the one
   * snapshot never recorded, so no undo steps back to a draft with no shape, and `past` keeps
   * the most recent steps up to the edit history's limit. A no-op when no zone session is
   * active. Mirrors pushSegmentDraft.
   *
   * `stated` is what the caller states beside the new draft, for a step that is no reshape by
   * hand: `studio.zone.editPropose` lands a proposal as one such step. Its `source` is the
   * computed query the draft came from, which the session then carries to the save: left out or
   * null, the step detaches the source, as every interactive emission does. Its `mode` is the
   * mode the draft is drawn in, which the session moves to: left out, the draft is drawn in the
   * session's own, as every shape a hand makes is. The API takes a source beside the `polygon`
   * mode alone, so a step that states one states that mode. Its `level`, `name` and
   * `organizationId` replace the session's own, a null name or organization included, and each
   * one left out stays as the session holds it. A step that states any of the three records
   * them with the shape ({@link ZoneDraftSnapshot.fields}), so its undo restores the draft, its
   * severity, its name and its organization as they stood; a step that states none records the
   * shape alone, as every reshape by hand does.
   */
  pushZoneDraft: (
    geometry: Polygon,
    stated?:
      | {
          readonly level?: ZoneEditLevel | undefined;
          readonly mode?: ZoneEditMode | undefined;
          readonly name?: string | null | undefined;
          readonly organizationId?: string | null | undefined;
          readonly source?: ZoneSource | null | undefined;
        }
      | undefined,
  ) => void;
  /**
   * redoZoneDraft moves the head of `future` back onto the current draft, its geometry, mode and
   * computed source together, and the severity, name and organization with them where a proposal
   * recorded the step, pushing the prior snapshot onto `past`. A no-op when no zone session is
   * active or nothing is ahead. Mirrors redoSegmentDraft.
   */
  redoZoneDraft: () => void;
  /**
   * rekeyZoneEditSession re-keys the active zone edit onto a real persisted id and flips its
   * intent to `edit`, WITHOUT touching the draft, the undo/redo history, the mode, or the level.
   * It is the create→edit promotion the first save of a new zone runs: the create persisted under
   * a client-minted id, so the session swaps to the server's id and becomes a reshape session,
   * while the drawn shape the user is still looking at stays exactly as-is (no engine churn, no
   * camera move: the map re-keys its live engine in place). A no-op when no zone session is
   * active. Pair it with {@link ZoneEditSliceActions.setZoneSavedGeometry} to advance the dirty
   * baseline to the just-persisted shape so Save disables until the next change.
   */
  rekeyZoneEditSession: (zoneId: string) => void;
  /**
   * setActiveZone sets (or, with null, clears) the zone the panel is bound to.
   * The whole-slot setter the open/close tools drive; an edit opens it with the
   * saved zone, a create clears it. Mirrors setActiveItinerary.
   */
  setActiveZone: (zone: Zone | null) => void;
  /**
   * setZonePreview sets (or, with null, clears) the reachability overlay the zone panel paints.
   * The reachability-preview tool computes the bands from the data API and writes them here; the
   * preview-sync hook reads the slot and paints the band outlines plus the origin pin. A
   * whole-slot setter: the panel recomputes the full preview on each field change rather than
   * patching one band.
   *
   * Every call adds one to {@link ZoneEditSliceState.zonePreviewSerial}, whether it writes bands
   * or clears them, so an answer still on its way for an earlier question is told from it.
   */
  setZonePreview: (preview: ZonePreview | null) => void;
  /**
   * resetZoneCreate starts a fresh zone create at the given seed, clearing any origin pick left
   * armed. It is the single action every entry into the create surface runs, so a create can
   * never inherit half of a previous one's state: the sidenav entry seeds `draw` with no origin,
   * the map context menu seeds `reachability` with the right-clicked coordinate.
   *
   * Each call adds one to {@link ZoneEditSliceState.zoneCreateSerial}, so a second entry with the
   * seed already standing is still another create, and clears
   * {@link ZoneEditSliceState.zoneCreatePickedLevel}: nobody has picked the severity of a create
   * that starts.
   */
  resetZoneCreate: (seed: ZoneCreateSeed) => void;
  /**
   * setZoneCreatePickedLevel records the severity the reader of the create in progress picked
   * themselves, or null for none ({@link ZoneEditSliceState.zoneCreatePickedLevel}). A zone form
   * calls it when its reader picks a severity for a create. It writes that slot alone: the armed
   * draft is recolored through {@link ZoneEditSliceActions.setZoneEditLevel}.
   */
  setZoneCreatePickedLevel: (level: ZoneEditLevel | null) => void;
  /**
   * setZoneCreateMethod switches the create surface between drawing the zone by
   * hand and computing it from a reachability query. The origin is deliberately
   * NOT cleared: switching to draw and back keeps the point the user already
   * placed.
   */
  setZoneCreateMethod: (method: ZoneCreateMethod) => void;
  /**
   * setZoneCreateOrigin writes the [lng, lat] a reachability create measures from
   * and clears the picking flag, so a map pick is one-shot: the click that places
   * the point also disarms the pick, and the whole cursor + tooltip + engine
   * lifecycle tears down off that flag.
   */
  setZoneCreateOrigin: (origin: [number, number] | null) => void;
  /**
   * setZoneOriginPicking arms (or disarms) the map to capture the next click as
   * the reachability origin.
   */
  setZoneOriginPicking: (picking: boolean) => void;
  /**
   * setZoneFormUnsaved records whether a zone form holds something unsaved
   * ({@link ZoneEditSliceState.zoneFormUnsaved}). A zone form calls it as its answer changes, and
   * with false as it unmounts. It writes that slot alone.
   */
  setZoneFormUnsaved: (unsaved: boolean) => void;
  /**
   * setZoneEditDraft writes the draft geometry on the active zone session WITHOUT recording
   * history: the direct seam an undo/redo replay or a programmatic re-seed uses (the
   * history-recording path is pushZoneDraft). A no-op when no zone session is active. Mirrors
   * setSegmentEditDraft.
   */
  setZoneEditDraft: (geometry: Polygon | null) => void;
  /**
   * setZoneEditLevel changes the severity level on the active zone session so
   * the draft re-colors live (the tool layer additionally drives
   * setZoneDraftStyle on the map). A reader's pick records no draft-history entry, so an undo
   * of a reshape by hand leaves it, and only the undo of a proposal's step, which filled a
   * severity of its own ({@link ZoneEditSliceActions.pushZoneDraft}), gives back the one that
   * stood before that step. A no-op when no zone session is active.
   */
  setZoneEditLevel: (level: ZoneEditLevel) => void;
  /**
   * setZoneEditLiveDraft writes one live frame of a gesture as the draft and detaches the
   * computed source, since a hand reshape is under way. The first frame of a gesture keeps the
   * snapshot it started from in `gestureStart`, source included, for the settled draft to
   * record; no frame touches `past` or `future`, so a drag of any length costs one undo step. A
   * no-op when no zone session is active. Mirrors setSegmentEditLiveDraft.
   */
  setZoneEditLiveDraft: (geometry: Polygon) => void;
  /**
   * setZoneEditName writes the name the active zone session is shown under
   * ({@link ZoneEditSession.name}), or null where the form's own name stands, and leaves the
   * draft, its history, the mode and the source as they are. A zone form writes null when its
   * reader types a name over a proposal's, which records no step. A no-op when no zone session is
   * active.
   */
  setZoneEditName: (name: string | null) => void;
  /**
   * setZoneEditOrganization writes the organization the active zone session is filed under
   * ({@link ZoneEditSession.organizationId}), `null` for none, and leaves the draft, its history,
   * the mode and the source as they are. A zone form writes its reader's pick on a create, which
   * records no step, so the form, the save and the co-pilot read one organization. A no-op when
   * no zone session is active.
   */
  setZoneEditOrganization: (organizationId: string | null) => void;
  /**
   * setZoneSavedGeometry advances the active zone session's dirty baseline to the given geometry
   * (the shape that was just persisted), so the live draft compares equal to it and
   * {@link selectZoneEditDirty} reads false (Save disabled) until the next reshape. The commit
   * tool calls it after a successful create or update so the session stays armed but the Save
   * button reflects "no unsaved changes". A no-op when no zone session is active.
   */
  setZoneSavedGeometry: (geometry: Polygon | null) => void;
  /**
   * undoZoneDraft moves the current zone draft to `future` and restores the top
   * of `past`, its geometry, its mode and its computed source together, and the severity, name
   * and organization with them where a proposal recorded the step. A no-op when no zone
   * session is active or nothing is behind, which includes a create with one shape drawn: its
   * empty start is no step. Mirrors undoSegmentDraft.
   */
  undoZoneDraft: () => void;
}

/**
 * zoneEditInitialState seeds no active zone, no zone edit session, and no
 * in-flight create.
 */
export const zoneEditInitialState: ZoneEditSliceState = {
  activeZone: null,
  zoneCreateInheritsItinerary: false,
  zoneCreateMethod: null,
  zoneCreateOrigin: null,
  zoneCreatePickedLevel: null,
  zoneCreateSerial: 0,
  zoneEditSession: null,
  zoneFormUnsaved: false,
  zoneOriginPicking: false,
  zonePreview: null,
  zonePreviewSerial: 0,
};

/** SessionChange answers the session one action leaves, or null when it changes nothing. */
type SessionChange = (session: ZoneEditSession) => ZoneEditSession | null;

/**
 * onSession turns one change of the open session into the update the store applies: the changed
 * session, and nothing when no session is open or the change answers null. Every draft action is
 * written through it, which is what makes each one a no-op with no session.
 */
const onSession =
  (change: SessionChange) =>
  (state: Pick<ZoneEditSliceState, "zoneEditSession">): Partial<ZoneEditSliceState> => {
    const session = state.zoneEditSession;
    const next = session === null ? null : change(session);

    return next === null ? {} : { zoneEditSession: next };
  };

/** ZoneDraftFields is what a proposal's step fills beside the shape. */
type ZoneDraftFields = NonNullable<ZoneDraftSnapshot["fields"]>;

/** fieldsOf is the severity, the name and the organization the session holds. */
const fieldsOf = (session: ZoneEditSession): ZoneDraftFields => ({
  level: session.level,
  name: session.name,
  organizationId: session.organizationId,
});

/**
 * filledBy is what a step's statement fills beside its shape, each field it leaves out as the
 * session holds it, or null for a statement that names none of the three, as a reshape by hand
 * states none.
 */
const filledBy = (
  session: ZoneEditSession,
  stated: Parameters<ZoneEditSliceActions["pushZoneDraft"]>[1],
): ZoneDraftFields | null => {
  if (
    stated === undefined ||
    (stated.level === undefined && stated.name === undefined && stated.organizationId === undefined)
  ) {
    return null;
  }

  return {
    level: stated.level ?? session.level,
    name: stated.name === undefined ? session.name : stated.name,
    organizationId:
      stated.organizationId === undefined ? session.organizationId : stated.organizationId,
  };
};

/**
 * snapshotOf is the session's current draft with its mode and source, as one history entry, and
 * its fields where `filled` says the step beside it is a proposal's.
 */
const snapshotOf = (session: ZoneEditSession, filled: boolean): ZoneDraftSnapshot => ({
  fields: filled ? fieldsOf(session) : null,
  geometry: session.draft,
  mode: session.mode,
  source: session.source,
});

/**
 * withSnapshot is the session showing `snapshot`: its draft, mode and source, and the fields the
 * snapshot carries, every other field as the session holds it.
 */
const withSnapshot = (session: ZoneEditSession, snapshot: ZoneDraftSnapshot): ZoneEditSession => ({
  ...session,
  ...snapshot.fields,
  draft: snapshot.geometry,
  mode: snapshot.mode,
  source: snapshot.source,
});

/**
 * withSettledDraft is the session once a settled draft has recorded its gesture as one step, and
 * shows `next`: the new draft, the query it came from or null for a draft shaped by hand, and the
 * fields a proposal's step fills beside them.
 */
const withSettledDraft = (session: ZoneEditSession, next: ZoneDraftSnapshot): ZoneEditSession => {
  // The step is the snapshot the gesture started from when live frames opened one, since those
  // frames already moved the draft, and the current snapshot otherwise. A proposal's step also
  // keeps the fields that stood before it, which its undo restores.
  const step: ZoneDraftSnapshot = {
    ...(session.gestureStart ?? snapshotOf(session, false)),
    fields: next.fields === null ? null : fieldsOf(session),
  };

  return {
    ...withSnapshot(session, next),
    future: [],
    gestureStart: null,
    // A create's empty start is no step. The map cannot drop a drawn shape, so an undo back to
    // it would empty this draft and leave the shape on the map.
    // A human reshape of a computed draft detaches its provenance (`next.source` is null): once
    // reshaped by hand, the drawn shape is not the isochrones query's output, so the next save
    // persists the geojson, not the source. Programmatic re-seeds (applyZoneDraft) go through
    // setZoneEditDraft, which leaves the source as it is. A proposal's step states its own source,
    // which is attached.
    past: step.geometry === null ? session.past : appendHistoryStep(session.past, step),
  };
};

/** withLiveFrame is the session once one live frame of a gesture has moved its draft. */
const withLiveFrame = (session: ZoneEditSession, geometry: Polygon): ZoneEditSession => ({
  ...session,
  draft: geometry,
  // No history: the frame only moves the draft. The first frame of a gesture keeps the snapshot
  // it started from, source included, so the settled draft records the gesture as one step and
  // an undo of it restores the query the shape came from.
  gestureStart: session.gestureStart ?? snapshotOf(session, false),
  source: null,
});

/** undone is the session one step back, or null when nothing is behind. */
const undone: SessionChange = (session) => {
  // The previous snapshot always holds a shape, since a create's empty start is never recorded.
  // Its source comes back with it, so an undo to a computed zone's own polygon attaches again
  // the query that polygon came from, and so does the mode it is drawn in. The fields come back
  // across a proposal's step alone, and the entry its redo reads keeps the proposal's.
  const previous = session.past.at(-1);
  if (previous === undefined) {
    return null;
  }

  return {
    ...withSnapshot(session, previous),
    future: [snapshotOf(session, previous.fields !== null), ...session.future],
    // A gesture still open started from a snapshot this undo just moved past.
    gestureStart: null,
    past: session.past.slice(0, -1),
  };
};

/** redone is the session one step forward, or null when nothing is ahead. */
const redone: SessionChange = (session) => {
  const [next, ...remaining] = session.future;
  if (next === undefined) {
    return null;
  }

  return {
    ...withSnapshot(session, next),
    future: remaining,
    gestureStart: null,
    past: appendHistoryStep(session.past, snapshotOf(session, next.fields !== null)),
  };
};

/**
 * createZoneEditSlice builds the zone authoring session lifecycle plus the draft
 * history and metadata setters. beginZoneEdit clears the itinerary selection so
 * the itinerary-focused emphasis paint does not linger over a zone edit; every
 * draft action no-ops when no zone session is active.
 */
export const createZoneEditSlice: StateCreator<
  ZoneEditSliceState & ZoneEditSliceActions & Pick<ItinerarySliceState, "selection">,
  [],
  [],
  ZoneEditSliceActions
> = (set, get) => ({
  beginZonePreviewRequest: () => {
    set((state) => ({ zonePreviewSerial: state.zonePreviewSerial + 1 }));

    return get().zonePreviewSerial;
  },

  beginZoneEdit: (begin) =>
    set(() => ({
      // Clear any prior selection so the itinerary-focused emphasis paint does
      // not linger over the zone edit, the same reason beginSegmentEdit clears
      // it. The draft seeds from the optional seed geometry: an edit of a saved
      // zone opens with its shape (so the first draft change records a real
      // baseline on `past`), a create opens null (no shape until the first draw).
      selection: null,
      zoneEditSession: {
        draft: begin.seedGeometry ?? null,
        future: [],
        gestureStart: null,
        intent: begin.intent,
        level: begin.level,
        mode: begin.mode,
        // The name a proposal came with (null otherwise); the create surface seeds its
        // name field from it.
        name: begin.name ?? null,
        // The create's owning org (null for an edit); the co-pilot entry and the
        // commit read it off the session so nothing needs to persist first.
        organizationId: begin.organizationId ?? null,
        past: [],
        // Seed the dirty baseline from the seed geometry of an edit, which opens on its saved
        // shape (so it opens clean: Save disabled until a reshape diverges). A create has
        // nothing saved, a proposal's seed included, so its shape is itself the change.
        savedGeometry: begin.intent === "edit" ? (begin.seedGeometry ?? null) : null,
        // Carry the computed provenance a reachability proposal opens with, so the
        // human save persists the zone WITH its source; null for a hand-drawn
        // create/edit. A later interactive reshape detaches it (see pushZoneDraft).
        source: begin.source ?? null,
        zoneId: begin.zoneId,
      },
    })),

  cancelZoneEdit: () => set({ zoneEditSession: null }),

  commitZoneEdit: () => set({ zoneEditSession: null }),

  pushZoneDraft: (geometry, stated) =>
    set(
      onSession((session) =>
        withSettledDraft(session, {
          fields: filledBy(session, stated),
          geometry,
          mode: stated?.mode ?? session.mode,
          source: stated?.source ?? null,
        }),
      ),
    ),

  redoZoneDraft: () => set(onSession(redone)),

  // Swap the id and flip to an edit (reshape) session, preserving the draft, the history, the
  // mode, and the level so the drawn shape the user is looking at is untouched: the promotion
  // from a create to an edit that the first save runs.
  rekeyZoneEditSession: (zoneId) =>
    set(onSession((session) => ({ ...session, intent: "edit", zoneId }))),

  resetZoneCreate: (seed) =>
    set((state) => ({
      zoneCreateInheritsItinerary: seed.inheritItinerary,
      zoneCreateMethod: seed.method,
      zoneCreateOrigin: seed.origin,
      zoneCreatePickedLevel: null,
      zoneCreateSerial: state.zoneCreateSerial + 1,
      zoneOriginPicking: false,
    })),

  setActiveZone: (activeZone) => set({ activeZone }),

  setZoneCreateMethod: (zoneCreateMethod) => set({ zoneCreateMethod }),

  setZoneCreatePickedLevel: (zoneCreatePickedLevel) => set({ zoneCreatePickedLevel }),

  // Placing the point also disarms the pick: the setter IS the one-shot, so the
  // picking hook's lifecycle tears down without an explicit stop call.
  setZoneCreateOrigin: (zoneCreateOrigin) => set({ zoneCreateOrigin, zoneOriginPicking: false }),

  setZoneEditDraft: (geometry) => set(onSession((session) => ({ ...session, draft: geometry }))),

  setZoneEditLevel: (level) => set(onSession((session) => ({ ...session, level }))),

  setZoneEditLiveDraft: (geometry) => set(onSession((session) => withLiveFrame(session, geometry))),

  setZoneEditName: (name) => set(onSession((session) => ({ ...session, name }))),

  setZoneEditOrganization: (organizationId) =>
    set(onSession((session) => ({ ...session, organizationId }))),

  setZoneFormUnsaved: (zoneFormUnsaved) => set({ zoneFormUnsaved }),

  setZoneOriginPicking: (zoneOriginPicking) => set({ zoneOriginPicking }),

  // Any write moves the serial, so the answer to an earlier question is told from it.
  setZonePreview: (zonePreview) =>
    set((state) => ({ zonePreview, zonePreviewSerial: state.zonePreviewSerial + 1 })),

  setZoneSavedGeometry: (geometry) =>
    set(onSession((session) => ({ ...session, savedGeometry: geometry }))),

  undoZoneDraft: () => set(onSession(undone)),
});
