import { MountayaElementsError } from "@mountaya/elements/errors";
import { localizedName, type MapLanguage } from "@mountaya/elements/i18n";

import type { StudioToolInputs, StudioToolOutputs } from "../../bus/contracts/studioTools.js";
import type { ToolFailure, ToolResultOf } from "../../bus/rules/types.js";
import type { UiStore, UiStoreApi } from "../../chrome/stores/uiStore.js";
import { notifyListeners } from "../../rules/listeners.js";
import type { CategoryActivities, Zone, ZoneSource } from "../../rules/types.js";
import { MAX_TIMER_MS } from "../../seams/rules/clock.js";
import type { StudioIds } from "../../seams/rules/ids.js";
import { activityForId } from "../../segments/rules/engine.js";
import type { StudioStrings } from "../../strings/rules/en.js";
import { canEditOwnedResource } from "../../viewer/rules/ownership.js";
import type { ZoneRangeType } from "../contracts/zone.js";
import {
  DEFAULT_ZONE_CREATE_METHOD,
  DEFAULT_ZONE_LEVEL,
  DEFAULT_ZONE_MODE,
} from "../rules/zoneDefaults.js";
import {
  activityIdForSlug,
  firstRoutableActivityId,
  isZoneGeometryDirty,
  isZoneMetadataDirty,
  isZoneSourceDirty,
  isZoneWindowInvalid,
  parametersOf,
  type QueryParameters,
  typedOver,
  windowOpens,
  ZONE_DEFAULT_DISTANCE_RANGE_METERS,
  ZONE_DEFAULT_TIME_RANGE_SECONDS,
  ZONE_PREVIEW_DEBOUNCE_MS,
  type ZoneFormFields,
  type ZoneSaveRequest,
  zoneAutoName,
  zoneDescriptionSchema,
  zoneNameSchema,
  zoneSaveRequest,
  zoneSourceQuery,
} from "../rules/zoneForm.js";
import { zoneSourceRefused } from "../rules/zoneSourceRefusal.js";
import type {
  ZoneCreateMethod,
  ZoneEditLevel,
  ZoneEditMode,
  ZoneEditSession,
} from "../stores/zoneEdit.js";

/** The tools a zone form runs, by name. */
type ZoneFormTool =
  | "studio.alert.show"
  | "studio.zone.beginOriginPick"
  | "studio.zone.create"
  | "studio.zone.editBegin"
  | "studio.zone.editCommit"
  | "studio.zone.reachabilityPreview"
  | "studio.zone.setCreateMethod"
  | "studio.zone.setLevel"
  | "studio.zone.update";

/**
 * ZoneFormDispatch runs one of the tools a zone form runs, and resolves with the tool's result.
 *
 * The result holds that tool's own data, read from {@link StudioToolOutputs}: the form takes the
 * collections a create could not file the zone into straight off the answer of
 * `studio.zone.create`, with no parse of its own. So the dispatch a host hands over is one typed
 * by the studio's outputs: a bus built with `StudioToolInputs` and `StudioToolOutputs`, or a
 * binding's own dispatch that answers each verb's data.
 *
 * It never rejects, as a tool bus's dispatch never does: a refusal is a result whose `ok` is
 * false. A host holding such a bus and a context writes it as
 * `(name, input) => bus.dispatch(context, name, input)`.
 */
export type ZoneFormDispatch = <TName extends ZoneFormTool>(
  name: TName,
  input: StudioToolInputs[TName],
) => Promise<ToolResultOf<StudioToolOutputs, TName>>;

/**
 * ZoneFormConfig is what a zone form reads from its host, all of it replaceable mid-life through
 * {@link ZoneFormEngine.configure}.
 */
export interface ZoneFormConfig {
  /**
   * The activity catalog. A reachability zone's activity is chosen from it, seeded from its first
   * routable entry, and named from it. Empty while the host has not resolved one, in which case
   * no activity is seeded.
   *
   * Compared by identity: a replaced catalog resolves a bound computed zone's stored activity
   * again, and leaves an activity and a budget its reader moved.
   */
  readonly activities: readonly CategoryActivities[];
  /**
   * The organization a create is filed under when it inherits none from an open itinerary, or
   * null to leave it personal until the reader picks one.
   */
  readonly defaultOrganizationId: string | null;
  /** Runs the form's tools. Read when a tool is run, so the one configured last is the one used. */
  readonly dispatch: ZoneFormDispatch;
  /**
   * The collections the open itinerary belongs to, by id, which a create begun inside that
   * itinerary is filed into. Read only while such a create is open; empty otherwise, and while
   * the host is still reading them.
   */
  readonly inheritedCollectionIds: readonly string[];
  /** The reader's language, which a derived name's activity is named and lower-cased in. */
  readonly language: MapLanguage;
  /** The words a derived name and the collection warning are written in. */
  readonly strings: Pick<StudioStrings, "zoneForm">;
  /** The reader's user id, or null for a reader with none. A zone's creator may edit it. */
  readonly userId: string | null;
  /** The organizations the reader may write to. A member of a zone's organization may edit it. */
  readonly writableOrganizationIds: ReadonlySet<string>;
}

/**
 * ZoneFormEngineOptions is the {@link ZoneFormConfig} an engine starts with, plus the settings
 * that are fixed for its life.
 */
export interface ZoneFormEngineOptions extends ZoneFormConfig {
  /**
   * How long a reachability zone's parameters hold still before their preview is asked for, in
   * milliseconds. Zero asks at once. A whole or fractional number from 0 to 2,147,483,647, the
   * longest delay a timer honours.
   *
   * @default 600
   */
  readonly debounceMs?: number | undefined;
  /** Where the id of a zone about to be drawn comes from. */
  readonly ids: StudioIds;
  /**
   * The store the form's zone lives in: the bound zone, the draw session, and the create's method
   * and origin. Fixed for the engine's life, because the fields are seeded from it: another store
   * is another form, and takes another engine.
   */
  readonly ui: UiStoreApi;
}

/**
 * ZoneFormSnapshot is what a {@link ZoneFormEngine} answers: the form's fields, and what the form
 * has decided about them.
 *
 * It names the zone it answers for, so a reader holding one knows which zone the fields describe
 * and never takes one zone's fields for another's.
 *
 * It does not say who may edit. `canEditOwnedResource` answers that from the zone and the reader,
 * which a surface already holds, and a peer's lock or the co-pilot's turn are a surface's to read.
 */
export interface ZoneFormSnapshot {
  /** Whether a draw or a reshape is armed on the map. */
  readonly armed: boolean;
  /** Whether the description is one the tools accept. */
  readonly descriptionValid: boolean;
  /**
   * Why the latest {@link ZoneFormEngine.beginDraw} was refused, or null. A draw is refused when
   * another edit is armed, when a collaborator holds the zone, or when the reader may not edit.
   * It answers for the create the snapshot describes: it is cleared by the next `beginDraw`, once
   * a draw or a reshape is armed, whoever arms it, and on every change that clears `saveFailure`
   * for another form (another zone bound, the zone unbinding, another create, a create's other
   * method, a create inheriting from elsewhere). A refusal that lands after one of those is
   * dropped. Word it for a reader with `mapToolError`.
   */
  readonly drawFailure: ToolFailure | null;
  /** The form's fields. Stable by reference until one of them changes. */
  readonly fields: ZoneFormFields;
  /**
   * Whether the create takes its organization, activity and collections from the itinerary it was
   * begun inside. The three follow that itinerary while it does, and an `edit` of one does not
   * hold, so a surface names them and offers no picker for them.
   */
  readonly inherits: boolean;
  /**
   * How the zone is authored: a create reads the method it was opened with, and a saved zone is
   * a reachability zone when it carries a query.
   */
  readonly method: ZoneCreateMethod;
  /** Whether the name is one the tools accept. */
  readonly nameValid: boolean;
  /**
   * Why the latest {@link ZoneFormEngine.beginOriginPick} was refused, or null. A pick is refused
   * while an edit is armed, and when the reader may not edit. It answers for the form the snapshot
   * describes: it is cleared by the next `beginOriginPick`, once an origin is placed or moved,
   * whoever places it, and on every change that clears `saveFailure` for another form. A refusal
   * that lands after one of those, or after a later pick was asked, is dropped. Word it for a
   * reader with `mapToolError`.
   */
  readonly pickFailure: ToolFailure | null;
  /**
   * Why the latest reachability preview failed, or null. It answers for the zone the snapshot
   * names and the query the fields state: it stands until a later preview answers, and it is
   * dropped when the form's subject changes (another zone is bound or the zone unbinds, a create
   * switches method, a create starts or stops inheriting from an itinerary or inherits from
   * another one, or the create surface is entered again) and when the fields state no query at
   * all (a drawn zone, no origin, no activity). A failure that lands after a change of subject
   * is dropped too, whatever query the form then states. A reachability create is not ready to
   * save while it stands. Word it for a reader with its `detail`, or with `mapToolError`.
   */
  readonly previewFailure: ToolFailure | null;
  /**
   * Why the latest save was refused, or null. It answers for the zone the snapshot names: it is
   * cleared by the next save, by an edit of the name, the description or the window, and when
   * the form's subject changes: another zone is bound or the zone unbinds, a create switches
   * method, whoever switches it, a create starts or stops inheriting from an itinerary or
   * inherits from another one, or the create surface is entered again. A refusal that lands
   * after a change of subject is dropped. Word it for a reader with `mapToolError`.
   *
   * A refusal of the query a reachability form states is no failed save: it is `sourceFailure`.
   */
  readonly saveFailure: ToolFailure | null;
  /**
   * Whether there is anything to persist at all: a reachability create, an armed draw or reshape,
   * or a saved zone whose metadata or parameters moved. A surface shows no Save without it.
   */
  readonly saveOffered: boolean;
  /**
   * Whether {@link ZoneFormEngine.save} is worth calling now: no save is in flight, the name, the
   * description and the window are valid, and something is unsaved. A reachability create is
   * ready once its query resolves and its preview has not failed.
   */
  readonly saveReady: boolean;
  /**
   * Whether a save of the form the snapshot describes is in flight. A save sent for another zone,
   * or for a create the form has left, is not this form's: it reads false here and holds back no
   * save of this one.
   */
  readonly saving: boolean;
  /**
   * Why the latest save's reachability query was refused, or null: the API computed an area
   * from the query and cannot store it as a zone, or refuses the query itself. A surface shows
   * it where the query's fields are, since changing one of them is what answers it. Word it for
   * a reader with `mapToolError`, which reads the API's own sentence.
   *
   * It answers for the query that was sent: it is read only while the fields state that query,
   * so it leaves when the origin, the activity, the measure, the budget or the pace moves. The
   * next save clears it, and so does every change of subject that clears `saveFailure`. A form
   * that states no query, a drawn zone's, keeps such a refusal as its `saveFailure`.
   */
  readonly sourceFailure: ToolFailure | null;
  /** Whether the availability window is one the tools accept: no start after its end. */
  readonly windowValid: boolean;
  /** The saved zone the fields answer for, or null while the form creates one. */
  readonly zoneId: string | null;
}

/**
 * queryKeyOf writes a reachability query as the text two readings of it are compared by, or
 * null for no query. A refusal of a save's source is held under it, so it is read only while the
 * fields state the query that was refused.
 */
const queryKeyOf = (source: ZoneSource | null): string | null =>
  source === null ? null : JSON.stringify(source);

/** One {@link ZoneFormEngine.subscribe} call, held by identity so each one leaves once. */
interface Subscription {
  readonly listener: () => void;
}

/** Draft is the engine's own copy of every field, before the store's session is read over it. */
interface Draft {
  activityId: string | null;
  collectionIds: readonly string[];
  /** The severity the form holds. An armed session's severity is shown over it. */
  createLevel: ZoneEditLevel;
  /** The shape the form holds. An armed session's shape, and a saved zone's, are shown over it. */
  createMode: ZoneEditMode | null;
  description: string;
  endAt: Date | null;
  name: string;
  organizationId: string | null;
  range: number;
  rangeType: ZoneRangeType;
  speedKmh: number | null;
  startAt: Date | null;
  windowOpen: boolean;
}

/** StoreFacts is what the form reads from the UI store, at one moment. */
interface StoreFacts {
  /** The method a create was opened with, or null for one opened with none. */
  readonly createMethod: ZoneCreateMethod | null;
  /** Which create the store stands on: it moves with every entry into the create surface. */
  readonly createSerial: number;
  /** The itinerary a create inherits from, or null when it inherits nothing. */
  readonly inherited: {
    readonly activityId: string;
    readonly itineraryId: string;
    readonly organizationId: string | null;
  } | null;
  /** The point a reachability zone is measured from, or null. */
  readonly origin: readonly [number, number] | null;
  /** The open draw or reshape session, or null. */
  readonly session: ZoneEditSession | null;
  /** The saved zone the form is bound to, or null. */
  readonly zone: Zone | null;
}

/**
 * View is one reading of the form: the snapshot it publishes, the preview it is worth, and
 * whether it holds something unsaved.
 */
interface View {
  /** The preview's input, or null when there is no query to preview. */
  readonly preview: StudioToolInputs["studio.zone.reachabilityPreview"] | null;
  /** What identifies `preview`: two readings with one key ask one question. */
  readonly previewKey: string | null;
  readonly snapshot: ZoneFormSnapshot;
  /**
   * Whether leaving would lose something the reader did, the store's `zoneFormUnsaved`: what Save
   * would persist, except for a computed create the reader has not changed since it opened.
   */
  readonly changed: boolean;
}

/** The facts of a store nobody has read yet: a drawn create with nothing armed. */
const noFacts: StoreFacts = {
  createMethod: null,
  createSerial: 0,
  inherited: null,
  origin: null,
  session: null,
  zone: null,
};

/** factsOf reads what the form needs from one state of the UI store. */
const factsOf = (state: UiStore): StoreFacts => {
  const zone = state.activeZone;
  const itinerary = state.activeItinerary;

  return {
    createMethod: state.zoneCreateMethod,
    createSerial: state.zoneCreateSerial,
    // The flag and the itinerary are separate slots: a create inherits only while the itinerary
    // it was begun inside is still open, and only a create inherits at all.
    inherited:
      zone === null && state.zoneCreateInheritsItinerary && itinerary !== null
        ? {
            activityId: itinerary.activity_id,
            itineraryId: itinerary.id,
            organizationId: itinerary.organization_id ?? null,
          }
        : null,
    origin: state.zoneCreateOrigin,
    session: state.zoneEditSession,
    zone,
  };
};

/** sameIds reports whether two id lists hold the same ids in the same order. */
const sameIds = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((id, index) => id === b[index]);

/** sameMembers reports whether two objects of one shape hold identical members. */
const sameMembers = <T extends object>(a: T, b: T): boolean => {
  // Object.keys answers `string[]` for any object. The keys of `a` are the members T names: both
  // arguments are records this module builds, with no member beside them.
  const keys = Object.keys(a) as (keyof T)[];

  return keys.length === Object.keys(b).length && keys.every((key) => Object.is(a[key], b[key]));
};

/**
 * readsSame reports whether two states of the UI store hold the same slots a form reads, each by
 * identity. The store tells its subscribers of every write, a hover and a selection included,
 * and a write that moved none of these changes nothing a form shows.
 */
const readsSame = (a: UiStore, b: UiStore): boolean =>
  a.activeZone === b.activeZone &&
  a.activeItinerary === b.activeItinerary &&
  a.zoneCreateInheritsItinerary === b.zoneCreateInheritsItinerary &&
  a.zoneCreateMethod === b.zoneCreateMethod &&
  a.zoneCreateOrigin === b.zoneCreateOrigin &&
  a.zoneCreateSerial === b.zoneCreateSerial &&
  a.zoneEditSession === b.zoneEditSession;

/**
 * debounceFrom reads the debounce an engine is constructed with, refusing a value no timer can
 * keep.
 *
 * @throws {MountayaElementsError} When `debounceMs` is not a finite number from 0 to
 * {@link MAX_TIMER_MS}. A `NaN` or a negative delay fires at once and an `Infinity` or an
 * oversized one fires at once too, so each would be a debounce that debounces nothing while
 * reading as a setting.
 */
const debounceFrom = (debounceMs: number | undefined): number => {
  if (debounceMs === undefined) {
    return ZONE_PREVIEW_DEBOUNCE_MS;
  }

  if (!Number.isFinite(debounceMs) || debounceMs < 0 || debounceMs > MAX_TIMER_MS) {
    throw new MountayaElementsError(
      `ZoneFormEngine: debounceMs is ${String(debounceMs)}; pass a number of milliseconds ` +
        `from 0 to ${MAX_TIMER_MS}, or omit it for ${ZONE_PREVIEW_DEBOUNCE_MS}.`,
    );
  }

  return debounceMs;
};

/**
 * ZoneFormEngine is the machine behind a zone form: it holds the form's fields, seeds them from
 * the zone the UI store binds, keeps a create's name following its parameters until the reader
 * types one, asks for a reachability zone's preview once its parameters hold still, and saves
 * through the one tool the form's state calls for.
 *
 * What it does, in the order a form meets it:
 *
 * - **Seeding.** A saved zone seeds what it says: its name, description, severity and window,
 *   and, for a computed zone, the activity, measure, budget and pace of the query it is stored
 *   with. The same zone written again, by this form's save or a collaborator's, replaces only
 *   what the reader has not moved: a field typed and not saved stays as typed, the window as one
 *   answer and the query's parameters as one. A catalog that lands or is replaced under a
 *   computed zone resolves the stored activity again, whatever the reader did to the budget
 *   meanwhile, and leaves an activity the reader picked. A create is seeded per create: when the
 *   zone unbinds, and on every entry into the create surface, every field returns to a create's
 *   defaults, and when a create starts or stops inheriting, or the itinerary it inherits from is
 *   replaced by another, its organization, activity, collections, shape and reachability
 *   parameters do. A create begun inside an itinerary follows that itinerary's organization,
 *   activity and collections for as long as it is open, and one inside a personal itinerary
 *   stays personal. Any other create is filed under `defaultOrganizationId` and the first
 *   routable activity until its reader chooses, and a reader who chooses no organization has
 *   chosen: the create stays personal.
 * - **The name.** While a create's name is nobody's, it follows {@link zoneAutoName}: a
 *   proposal's name, or a phrase written from the reachability parameters. The first
 *   `edit({ name })` makes it the reader's and it follows nothing after. A saved zone's name is
 *   never derived.
 * - **The preview.** A reachability zone's query is previewed on the map through
 *   `studio.zone.reachabilityPreview`, `debounceMs` after its activity, origin, measure, budget,
 *   pace or severity last changed, so a typed budget costs one request. An answer for parameters
 *   that have since moved is ignored. A failure is the snapshot's `previewFailure` until the next
 *   answer, and never past the zone or the query it was about.
 * - **Unsaved changes.** The snapshot says whether Save is offered and whether it is ready, from
 *   {@link isZoneMetadataDirty}, the stored query, the drawn shape and the bounds the tools hold a
 *   name, a description and a window to. Whether anything is unsaved at all is written on the
 *   store's `zoneFormUnsaved` while the engine runs, and taken back as it parks, so
 *   `studio.zone.publish` refuses to freeze a zone whose form holds what its reader has not
 *   saved.
 * - **Saving.** {@link ZoneFormEngine.save} runs the request {@link zoneSaveRequest} routes, one
 *   at a time for each zone, and keeps a refusal as the snapshot's `saveFailure` for as long as
 *   the form answers for the zone the save was sent for. A refusal of the reachability query the
 *   fields state is kept apart, as the snapshot's `sourceFailure`, for as long as they state it.
 * - **Listeners.** Every listener is told of every change. One that throws stops neither the
 *   engine nor the listeners after it: its fault is raised apart, as an uncaught error, and
 *   never through the command that caused the change.
 *
 * Every mutation goes through `dispatch`, so a person filling the form and an agent calling the
 * same tools drive one surface. The slots that hold what its reader typed, which no tool takes,
 * are the exception, and the engine writes them itself: the severity they pick for a create
 * (`zoneCreatePickedLevel`), which a proposal's step records, the name of a draft a proposal
 * named, which a name they type clears so that theirs is shown, and whether the form holds
 * anything unsaved (`zoneFormUnsaved`).
 *
 * Time follows the engines' rule: the debounce keeps the rate a preview request is worth making
 * at, which is no duration the product chose, so it runs on the runtime's timer (`setTimeout`)
 * with its length as the `debounceMs` option, and the engine takes no `Clock`. A host that froze
 * its clock would otherwise freeze every preview with it.
 *
 * The lifecycle is the listeners. Constructing one reads no store, arms no timer and runs no
 * tool; the first subscriber starts watching the store and asks for the preview; the last
 * unsubscribe parks: it stops watching, drops the pending preview and ignores the answer of one
 * in flight. A parked engine keeps its fields and still answers for the store's current zone when
 * read, by seeding on that read, so the render before a subscription shows the bound zone.
 * React's StrictMode mounts, unmounts and mounts again, which parks and resumes within the
 * debounce and asks once. {@link ZoneFormEngine.dispose} is the latch, for an owner that is not a
 * component.
 *
 * A command (`edit`, `setMethod`, `beginOriginPick`, `beginDraw`, `save`) sent to an engine
 * nobody subscribes to does nothing: a save run with nobody watching would show its refusal to
 * no one, and an edit nobody sees is one nobody made.
 *
 * @example
 * ```ts
 * declare const activities: CategoryActivities[];
 * declare const render: (snapshot: ZoneFormSnapshot) => void;
 *
 * const form = new ZoneFormEngine({
 *   activities,
 *   defaultOrganizationId: "org-1",
 *   dispatch: (name, input) => bus.dispatch(ctx, name, input),
 *   ids: systemStudioIds,
 *   inheritedCollectionIds: [],
 *   language: "en",
 *   strings: studioStrings.en,
 *   ui: ctx.ui,
 *   userId: "user-1",
 *   writableOrganizationIds: new Set(["org-1"]),
 * });
 * const release = form.subscribe(() => render(form.getSnapshot()));
 *
 * form.edit({ name: "North couloir" });
 * await form.save();
 * release();
 * ```
 */
export class ZoneFormEngine {
  private config: ZoneFormConfig;
  private readonly debounceMs: number;
  private readonly ids: StudioIds;
  private readonly ui: UiStoreApi;

  private readonly draft: Draft = {
    activityId: null,
    collectionIds: [],
    createLevel: DEFAULT_ZONE_LEVEL,
    createMode: DEFAULT_ZONE_MODE,
    description: "",
    endAt: null,
    name: "",
    organizationId: null,
    range: ZONE_DEFAULT_DISTANCE_RANGE_METERS,
    rangeType: "distance",
    speedKmh: null,
    startAt: null,
    windowOpen: false,
  };
  /** Whether the name is the reader's own, which stops it following anything. */
  private nameTouched = false;
  /** Whether the organization is the reader's own choice, null included, which no default fills. */
  private organizationChosen = false;
  /** The subjects a save is in flight for. A subject saves once at a time, and each on its own. */
  private readonly saving = new Set<string>();
  /** Whether a draw has been asked for and not answered yet. */
  private drawing = false;
  private drawFailure: ToolFailure | null = null;
  private pickFailure: ToolFailure | null = null;
  /** Counts the origin picks asked for: the refusal of an earlier one is dropped. */
  private pickSerial = 0;
  /** The origin the last seed read, which a pick that lands moves; undefined until the first. */
  private origin: readonly [number, number] | null | undefined = undefined;
  private saveFailure: ToolFailure | null = null;
  /**
   * The latest save's refusal of its reachability query, with the query it was sent with, as
   * {@link queryKeyOf} writes it; null when the latest save met none.
   */
  private sourceRefusal: { readonly failure: ToolFailure; readonly query: string } | null = null;
  private previewFailure: ToolFailure | null = null;
  /** Whether the store's `zoneFormUnsaved` holds this engine's true, written by it. */
  private unsavedWritten = false;
  /**
   * Whether the reader changed anything since the subject opened: typed a field, switched the
   * method or picked an origin. A computed create opens saveable on what it was opened with, and
   * leaving it untouched loses nothing the reader did, so it is unsaved only once this holds.
   */
  private touched = false;

  /** The zone the metadata was seeded from; undefined until the first seed. */
  private bound: Zone | null | undefined = undefined;
  /**
   * What the failures and a save in flight answer for: the bound zone, or a create, by its
   * serial, the method it is authored by and the itinerary it inherits from. Null until the
   * first seed.
   */
  private subject: string | null = null;
  /**
   * Counts the subjects a save or a draw can answer for: a refusal sent under an earlier one is
   * dropped.
   */
  private subjectEpoch = 0;
  /**
   * The create the fields were last seeded for: its serial and the id of the itinerary it
   * inherits from, and undefined while a zone is bound and before the first seed.
   */
  private create: string | undefined = undefined;
  /** The serial of the create the fields were last seeded for, while the last seed was a create. */
  private createSerial: number | undefined = undefined;
  /** The zone and the catalog the reachability parameters were last seeded from. */
  private sourceSeed: {
    readonly activities: readonly CategoryActivities[];
    readonly zone: Zone | null;
  } | null = null;
  /** The store state and the configuration the snapshot was last settled against. */
  private settled: { readonly config: ZoneFormConfig; readonly state: UiStore } | null = null;
  /**
   * The name and the description last judged, with the verdicts, so a pass that moved neither
   * parses nothing.
   */
  private judged: {
    readonly description: string;
    readonly descriptionValid: boolean;
    readonly name: string;
    readonly nameValid: boolean;
  } | null = null;

  private snapshot: ZoneFormSnapshot;
  private readonly subscriptions = new Set<Subscription>();
  /** Ends the watch on the store, while running. */
  private unwatch: (() => void) | null = null;

  /** The key of the preview asked for or waited on; undefined when none has been considered. */
  private previewKey: string | null | undefined = undefined;
  /** The preview the pending debounce asks for. */
  private previewInput: StudioToolInputs["studio.zone.reachabilityPreview"] | null = null;
  /**
   * Counts the questions a preview can answer, and the subjects it can answer for: an answer
   * from an earlier one is ignored.
   */
  private previewEpoch = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;

  /** Whether a reconcile is running, so one started inside it runs after it. */
  private reconciling = false;
  /** Whether something changed during the running reconcile, which then runs again. */
  private stale = false;

  /**
   * Whether nobody is watching. A parked engine watches no store, asks for no preview and answers
   * no command.
   */
  private parked = true;
  private disposed = false;

  /**
   * Constructing one holds the options and does nothing else: no store is read, no timer armed
   * and no tool run. A React binding constructs during a render React is free to throw away, and
   * a constructor with a side effect would leave the discarded copy acting.
   *
   * @throws {MountayaElementsError} When `debounceMs` is not a finite number from 0 to
   * 2,147,483,647.
   */
  constructor(options: ZoneFormEngineOptions) {
    const { debounceMs, ids, ui, ...config } = options;
    this.debounceMs = debounceFrom(debounceMs);
    this.ids = ids;
    this.ui = ui;
    this.config = config;
    this.snapshot = this.view(noFacts).snapshot;
  }

  /**
   * getSnapshot returns the current answer, by reference and stable between changes.
   *
   * A parked engine settles it on the read: it reads the store and seeds the fields for the zone
   * bound now, without watching the store, arming a timer or running a tool. So a surface's first
   * render, and a server's only one, show the bound zone.
   */
  getSnapshot(): ZoneFormSnapshot {
    this.settle();

    return this.snapshot;
  }

  /**
   * subscribe registers a listener for every change of the snapshot, and returns its own
   * unsubscribe, which is idempotent.
   *
   * The first listener starts the engine and the last one leaving parks it, which is the whole
   * lifecycle a component can express correctly: React tears an effect down and sets it up again
   * with the same object under StrictMode, so a latch here would leave a live surface bound to a
   * dead engine. Each call is its own subscription, so two owners subscribing one shared function
   * each hold the engine until they release it.
   */
  subscribe(listener: () => void): () => void {
    if (this.disposed) {
      return () => {};
    }

    const subscription: Subscription = { listener };
    this.subscriptions.add(subscription);

    if (this.parked) {
      this.parked = false;
      this.unwatch = this.ui.subscribe((state) => this.watch(state));
      this.reconcile();
    }

    return () => {
      if (!this.subscriptions.delete(subscription) || this.subscriptions.size > 0) {
        return;
      }

      if (!this.parked) {
        this.park();
      }
    };
  }

  /**
   * configure replaces the configuration, and settles the form again only when a member changed.
   *
   * A binding calls it on every render, so it compares every member by identity and does nothing
   * when all are the ones it holds. A changed one seeds what waited on it: a catalog that
   * arrives seeds the activity, collections that arrive are followed, and a name still following
   * its parameters is written again in the new language. A parked engine keeps the configuration
   * for its next read.
   */
  configure(config: ZoneFormConfig): void {
    if (this.disposed || sameMembers(this.config, config)) {
      return;
    }

    this.config = config;
    if (!this.parked) {
      this.reconcile();
    }
  }

  /**
   * dispose parks the engine and drops every listener, for good.
   *
   * Idempotent, and every call after it is a no-op rather than an error: an owner torn down
   * mid-save should not have to guard the calls it already queued. A save in flight still reaches
   * the tool it was sent to; its answer changes nothing here.
   */
  dispose(): void {
    if (this.disposed) {
      return;
    }

    this.disposed = true;
    if (!this.parked) {
      this.park();
    }
    this.subscriptions.clear();
  }

  /**
   * edit writes the given fields, and applies the rule each one carries:
   *
   * - `name` makes the name the reader's own, so it stops following the parameters. On a create
   *   whose draft a proposal named it also clears that name from the draft, so the one typed is
   *   shown.
   * - `name`, `description`, `startAt` and `endAt` clear the previous save's failure.
   * - `windowOpen: false` clears both bounds, so a hidden window never persists a constraint its
   *   reader cannot see.
   * - `rangeType` resets `range` to that measure's default and never reinterprets the number,
   *   and a switch to `"distance"` drops the pace, which a distance does not depend on.
   * - `speedKmh` holds beside a time budget only: on a distance budget it is dropped, so a later
   *   switch to `"time"` starts from the activity's own pace.
   * - `organizationId` makes the organization the reader's own choice, `null` included: a create
   *   then stays personal beside a `defaultOrganizationId`. On a create whose draft a proposal
   *   filed, or whose draw was armed under another, it is also written on the draft, so the one
   *   picked is shown and saved.
   * - `level`, while a draw is armed, also runs `studio.zone.setLevel`, which recolours the draft.
   *   A refusal leaves the draft as it was, and the form goes back to the severity it held. On a
   *   create it is also written on the store (`zoneCreatePickedLevel`), which the step of a
   *   proposal that joins the create records, so an undo of the proposal shows it again.
   *
   * `rangeType` and `windowOpen` are applied before the fields they reset, so an edit naming both
   * keeps the value it names. `mode` is the shape a draw is armed with; once armed, and for a
   * saved zone, the snapshot shows the session's or the zone's own. While the snapshot's
   * `inherits` is true, `organizationId`, `activityId` and `collectionIds` follow the itinerary
   * and an edit of one does not hold.
   *
   * A call while parked, or after {@link ZoneFormEngine.dispose}, does nothing.
   */
  edit(fields: Partial<ZoneFormFields>): void {
    if (this.parked || this.disposed) {
      return;
    }

    this.touched = true;

    const { draft } = this;

    if (fields.rangeType !== undefined) {
      draft.rangeType = fields.rangeType;
      draft.range =
        fields.rangeType === "time"
          ? ZONE_DEFAULT_TIME_RANGE_SECONDS
          : ZONE_DEFAULT_DISTANCE_RANGE_METERS;
      if (fields.rangeType === "distance") {
        draft.speedKmh = null;
      }
    }

    if (fields.windowOpen !== undefined) {
      draft.windowOpen = fields.windowOpen;
      if (!fields.windowOpen) {
        draft.startAt = null;
        draft.endAt = null;
      }
    }

    if (fields.name !== undefined) {
      draft.name = fields.name;
      this.nameTouched = true;
      // A create's name is its reader's from here on, and a draft a proposal named is shown
      // under it: the proposal's name leaves the draft, which records no step.
      const session = this.ui.getState().zoneEditSession;
      if (this.bound === null && session?.intent === "create" && session.name !== null) {
        this.ui.getState().setZoneEditName(null);
      }
    }

    if (fields.description !== undefined) {
      draft.description = fields.description;
    }

    if (fields.startAt !== undefined) {
      draft.startAt = fields.startAt;
    }

    if (fields.endAt !== undefined) {
      draft.endAt = fields.endAt;
    }

    if (
      fields.name !== undefined ||
      fields.description !== undefined ||
      fields.startAt !== undefined ||
      fields.endAt !== undefined
    ) {
      this.saveFailure = null;
    }

    if (fields.activityId !== undefined) {
      draft.activityId = fields.activityId;
    }

    if (fields.collectionIds !== undefined && !sameIds(draft.collectionIds, fields.collectionIds)) {
      draft.collectionIds = [...fields.collectionIds];
    }

    if (fields.mode !== undefined) {
      draft.createMode = fields.mode;
    }

    if (fields.organizationId !== undefined) {
      draft.organizationId = fields.organizationId;
      this.organizationChosen = true;
      // A create's organization is its reader's from here on, over a proposal's or the one its
      // draw was armed under: the session is told, since the save and the co-pilot read it there.
      const session = this.ui.getState().zoneEditSession;
      if (
        this.bound === null &&
        session?.intent === "create" &&
        session.organizationId !== fields.organizationId
      ) {
        this.ui.getState().setZoneEditOrganization(fields.organizationId);
      }
    }

    if (fields.range !== undefined) {
      draft.range = fields.range;
    }

    if (fields.speedKmh !== undefined) {
      // A pace rides a time budget only. Held beside a distance it would ride the next switch to
      // time, a pace its reader set on a form that showed none.
      draft.speedKmh = draft.rangeType === "time" ? fields.speedKmh : null;
    }

    // The severity the form held before this edit, and the pick the store held, which a refused
    // recolour goes back to.
    const held = { level: draft.createLevel, pick: this.ui.getState().zoneCreatePickedLevel };
    if (fields.level !== undefined) {
      draft.createLevel = fields.level;
      // A create's severity is its reader's from here on. The store is told, since the step of a
      // proposal that joins the create records it.
      if (this.bound === null && held.pick !== fields.level) {
        this.ui.getState().setZoneCreatePickedLevel(fields.level);
      }
    }

    this.reconcile();

    if (fields.level !== undefined && this.snapshot.armed) {
      void this.recolour(fields.level, held);
    }
  }

  /**
   * ask runs one tool and answers its result, or null where the host's bus rejected the call.
   *
   * A tool bus's dispatch never rejects, and a host's own may. A call it rejects made no answer:
   * the rejection is held here, so none is left unhandled by a call the form does not await, and
   * the caller goes on as it does for a tool that did nothing. A save is awaited by its caller
   * and is not asked through here: its rejection is the caller's to read.
   */
  private async ask<TName extends ZoneFormTool>(
    name: TName,
    input: StudioToolInputs[TName],
  ): Promise<ToolResultOf<StudioToolOutputs, TName> | null> {
    try {
      return await this.config.dispatch(name, input);
    } catch {
      return null;
    }
  }

  /**
   * recolour sets the armed draft's severity, through `studio.zone.setLevel`. A refusal leaves
   * the draft painted as it was, and so does a call the bus rejects, so the form goes back to the
   * severity it held and a create's pick to the one the store held, unless its reader has chosen
   * another since or the form answers for another subject by then.
   */
  private async recolour(
    level: ZoneEditLevel,
    held: { readonly level: ZoneEditLevel; readonly pick: ZoneEditLevel | null },
  ): Promise<void> {
    const epoch = this.subjectEpoch;
    const result = await this.ask("studio.zone.setLevel", { level });
    if (
      result?.ok !== true &&
      !this.disposed &&
      epoch === this.subjectEpoch &&
      this.draft.createLevel === level
    ) {
      this.draft.createLevel = held.level;
      if (this.bound === null && this.ui.getState().zoneCreatePickedLevel === level) {
        this.ui.getState().setZoneCreatePickedLevel(held.pick);
      }

      this.reconcile();
    }
  }

  /**
   * setMethod switches how a create is authored, through `studio.zone.setCreateMethod`, and
   * clears the preview's and the save's failures, which described the method left behind. The
   * same two are cleared when another caller of that tool switches it. A switch the tool refuses
   * left no method behind: the two failures stand again, for as long as the form answers for the
   * same create. A call while parked, or after {@link ZoneFormEngine.dispose}, does nothing.
   */
  setMethod(method: ZoneCreateMethod): void {
    if (this.parked || this.disposed) {
      return;
    }

    this.touched = true;

    void this.switchMethod(method);
  }

  /** switchMethod asks for the switch, and puts back what it cleared when the tool refuses. */
  private async switchMethod(method: ZoneCreateMethod): Promise<void> {
    // Read before the tool runs: a tool that switches at once moves the subject as it does.
    const epoch = this.subjectEpoch;
    const held = {
      preview: this.previewFailure,
      save: this.saveFailure,
      source: this.sourceRefusal,
    };
    const answer = this.ask("studio.zone.setCreateMethod", { method });
    this.saveFailure = null;
    this.sourceRefusal = null;
    this.previewFailure = null;
    this.reconcile();

    // A switch the bus rejected left no method behind either.
    const result = await answer;
    if (result?.ok === true || this.disposed || epoch !== this.subjectEpoch) {
      return;
    }

    // The method stands, and so does what it failed with, unless a later answer said otherwise.
    this.saveFailure ??= held.save;
    this.sourceRefusal ??= held.source;
    this.previewFailure ??= held.preview;
    this.reconcile();
  }

  /**
   * beginOriginPick arms the map for the click that places a reachability zone's origin, through
   * `studio.zone.beginOriginPick`.
   *
   * A refusal is kept as the snapshot's `pickFailure`, for as long as the form answers for the
   * create or the zone the pick was asked for and no later pick was asked.
   *
   * A call while parked, or after {@link ZoneFormEngine.dispose}, does nothing.
   */
  beginOriginPick(): void {
    if (this.parked || this.disposed) {
      return;
    }

    this.touched = true;

    this.pickFailure = null;
    this.reconcile();
    void this.pick();
  }

  /** pick asks for the origin pick, and keeps a refusal while it is the latest and its form's. */
  private async pick(): Promise<void> {
    const epoch = this.subjectEpoch;
    this.pickSerial += 1;
    const asked = this.pickSerial;

    // A pick the bus rejected answered no refusal to keep.
    const result = await this.ask("studio.zone.beginOriginPick", {});
    if (
      result === null ||
      result.ok ||
      this.disposed ||
      epoch !== this.subjectEpoch ||
      asked !== this.pickSerial
    ) {
      return;
    }

    this.pickFailure = result;
    this.reconcile();
  }

  /**
   * beginDraw arms the map to draw a new zone, through `studio.zone.editBegin`, in the form's
   * shape and severity and under its organization. The zone's id is minted by the `ids` seam: a
   * zone cannot persist empty, so the draw session needs a handle before there is a zone to name.
   *
   * A refusal is kept as the snapshot's `drawFailure`, for as long as the form answers for the
   * create the draw was asked for.
   *
   * It does nothing while a zone is bound, while a draw or a reshape is armed, while an earlier
   * call is still unanswered, while no shape is chosen, while parked, or after
   * {@link ZoneFormEngine.dispose}.
   */
  beginDraw(): void {
    if (this.parked || this.disposed || this.drawing) {
      return;
    }

    const facts = factsOf(this.ui.getState());
    const { createLevel, createMode, organizationId } = this.draft;
    if (facts.zone !== null || facts.session !== null || createMode === null) {
      return;
    }

    this.drawing = true;
    this.drawFailure = null;
    this.reconcile();

    void this.draw({
      intent: "create",
      level: createLevel,
      mode: createMode,
      organizationId: organizationId ?? undefined,
      zoneId: this.ids.next(),
    });
  }

  /** draw asks for the draw session, and keeps a refusal while its create is the form's. */
  private async draw(input: StudioToolInputs["studio.zone.editBegin"]): Promise<void> {
    const epoch = this.subjectEpoch;

    // A draw the bus rejected answered no refusal to keep, and is no draw in flight.
    const result = await this.ask("studio.zone.editBegin", input);
    if (result !== null && !result.ok && !this.disposed && epoch === this.subjectEpoch) {
      this.drawFailure = result;
    }

    this.drawing = false;
    this.reconcile();
  }

  /**
   * save persists the form through the one tool call {@link zoneSaveRequest} routes it to, and
   * resolves once the tool has answered. It resolves at once, having sent nothing, when a save
   * of the same zone or the same create is already in flight, when the form has nothing to
   * send, while parked, and after {@link ZoneFormEngine.dispose}. A save in flight for another
   * zone holds back no save of this one.
   *
   * A refusal is kept as the snapshot's `saveFailure` and the fields stay as typed, so a retry is
   * one more call. A refusal that lands once the form answers for another zone, or once a create
   * has switched method or changed the itinerary it inherits from, is dropped: it describes a
   * form nobody is looking at. One that lands once the form has come back to the zone or the
   * create it was sent for is kept, since the snapshot read `saving` for it all along. A refusal
   * of the reachability query the fields stated as the save left is kept as the snapshot's
   * `sourceFailure` instead, for the surface to show at the query's fields. A create
   * that lost some of its collections raises a warning through `studio.alert.show`: the zone
   * exists, and the reader should know where it was not filed.
   *
   * It never rejects while `dispatch` does not.
   */
  async save(): Promise<void> {
    // A running engine has seeded, so it has a subject. The latch is the subject's own: a save
    // of one zone in flight says nothing of the zone bound after it.
    const { subject } = this;
    if (this.parked || this.disposed || subject === null || this.saving.has(subject)) {
      return;
    }

    this.saveFailure = null;
    this.sourceRefusal = null;
    const request = this.saveRequest();
    if (request === null) {
      this.reconcile();

      return;
    }

    // The query the fields state as the save leaves, which a refusal of its source answers for.
    const query = queryKeyOf(this.statedSource());
    this.saving.add(subject);
    this.reconcile();

    try {
      const result = await this.run(request);
      if (this.disposed) {
        return;
      }

      if (!result.ok) {
        // The refusal answers the subject it was sent under, read by name: a form that left its
        // zone and came back to it shows the save in flight the whole time, and is owed its
        // refusal. A save that binds its own zone changes the subject too, and succeeded, so
        // only a refusal is held to it.
        if (subject !== this.subject) {
          return;
        }

        // A refused source is about the query, and is kept where the query's fields are. A form
        // that stated none shows no such field, so the refusal is its failed save.
        if (query !== null && zoneSourceRefused(result)) {
          this.sourceRefusal = { failure: result, query };
        } else {
          this.saveFailure = result;
        }

        return;
      }

      // Read off the tool's own answer: a create names the collections it lost, and a save that
      // creates nothing names none.
      const failed =
        result.data !== undefined && "failedCollectionIds" in result.data
          ? result.data.failedCollectionIds
          : [];
      if (failed.length > 0) {
        // Not awaited: the zone is saved whatever becomes of its warning.
        void this.ask("studio.alert.show", {
          level: "warning",
          message: this.config.strings.zoneForm.collectionAttachWarning(failed.length),
        });
      }
    } finally {
      this.saving.delete(subject);
      this.reconcile();
    }
  }

  /** run dispatches a save request, each arm with its own tool's input. */
  private run(
    request: ZoneSaveRequest,
  ): Promise<ToolResultOf<StudioToolOutputs, ZoneSaveRequest["name"]>> {
    switch (request.name) {
      case "studio.zone.create":
        return this.config.dispatch(request.name, request.input);
      case "studio.zone.editCommit":
        return this.config.dispatch(request.name, request.input);
      case "studio.zone.update":
        return this.config.dispatch(request.name, request.input);
    }
  }

  /** saveRequest routes the form as it stands to the tool call that persists it, or to null. */
  private saveRequest(): ZoneSaveRequest | null {
    const facts = factsOf(this.ui.getState());
    const { fields, method } = this.snapshot;
    const { zone } = facts;

    return zoneSaveRequest({
      canEdit:
        zone === null ||
        canEditOwnedResource(
          { createdById: zone.created_by.id, organizationId: zone.organization_id },
          this.config.userId,
          this.config.writableOrganizationIds,
        ),
      fields,
      method,
      session: facts.session,
      source: this.sourceFor(facts, method),
      zone,
    });
  }

  /** statedSource is the reachability query the fields state as the store stands, or null. */
  private statedSource(): ZoneSource | null {
    return this.sourceFor(factsOf(this.ui.getState()), this.snapshot.method);
  }

  /**
   * publishUnsaved writes whether the form holds something unsaved on the store's
   * `zoneFormUnsaved`, where `studio.zone.publish` and the publication band read it, when that
   * answer moved. A parked engine writes nothing: its reads run inside a render, and a form
   * nobody watches holds nothing for anyone to lose.
   *
   * The store hears of the write at once, and so does this engine's own watch, which finds no slot
   * it reads moved and runs no pass.
   */
  private publishUnsaved(unsaved: boolean): void {
    if (this.parked || this.disposed || unsaved === this.unsavedWritten) {
      return;
    }

    this.unsavedWritten = unsaved;
    this.ui.getState().setZoneFormUnsaved(unsaved);
  }

  /**
   * park stops watching the store, drops the pending preview and forgets the one in flight. The
   * unsaved answer it wrote is taken back: a form that unmounts holds nothing any more.
   */
  private park(): void {
    if (this.unsavedWritten) {
      this.unsavedWritten = false;
      this.ui.getState().setZoneFormUnsaved(false);
    }

    this.parked = true;
    this.unwatch?.();
    this.unwatch = null;
    this.cancelPending();
    // The next subscriber asks again, and an answer on its way belongs to nobody.
    this.previewKey = undefined;
    this.previewInput = null;
    this.previewEpoch += 1;
  }

  /** settle brings a parked engine's snapshot in line with the store and the configuration. */
  private settle(): void {
    if (this.disposed || !this.parked) {
      return;
    }

    const { settled } = this;
    if (
      settled !== null &&
      settled.config === this.config &&
      readsSame(settled.state, this.ui.getState())
    ) {
      return;
    }

    this.reconcile();
  }

  /**
   * watch answers one notification of the store: it runs a pass when a slot the form reads
   * moved, and nothing otherwise, so a hover or a selection costs the form one comparison.
   */
  private watch(state: UiStore): void {
    const { settled } = this;
    if (settled !== null && settled.config === this.config && readsSame(settled.state, state)) {
      this.settled = { config: settled.config, state };

      return;
    }

    this.reconcile();
  }

  /**
   * reconcile seeds the fields from the store and the configuration, publishes the snapshot and
   * follows the preview it is worth. A change made while it runs, by a listener or by a tool a
   * preview runs at once, runs it again once it finishes rather than inside it.
   */
  private reconcile(): void {
    if (this.disposed) {
      return;
    }

    if (this.reconciling) {
      this.stale = true;

      return;
    }

    this.reconciling = true;
    try {
      do {
        this.stale = false;
        const state = this.ui.getState();
        this.settled = { config: this.config, state };

        const facts = factsOf(state);
        this.seed(facts);
        const view = this.view(facts);
        this.commit(view.snapshot);
        this.publishUnsaved(view.changed);
        this.followPreview(view);
      } while (this.stale && !this.disposed);
    } finally {
      this.reconciling = false;
    }
  }

  /** seed brings the fields in line with the bound zone, the create's context and the catalog. */
  private seed(facts: StoreFacts): void {
    const { draft } = this;
    const { activities, defaultOrganizationId, inheritedCollectionIds } = this.config;
    const { inherited, zone } = facts;
    const previous = this.bound;

    // What the zone says, keyed on the zone object. Another zone, and an unbind, seed every
    // field again. The same zone written again, by this form's save or a collaborator's, is
    // followed field by field, so what the reader typed and has not saved stays.
    if (zone !== previous) {
      this.bound = zone;
      if (zone !== null && previous != null && previous.id === zone.id) {
        this.follow(previous, zone, facts.session);
      } else {
        this.seedMetadata(zone);
      }
    } else if (zone === null && facts.createSerial !== this.createSerial) {
      // The create surface was entered again over a create: the fields typed into the last one
      // are not this one's.
      this.seedMetadata(null);
    }
    this.createSerial = zone === null ? facts.createSerial : undefined;

    // The create the form stands on: its serial and the itinerary it inherits from, and
    // undefined while a zone is bound.
    const create =
      zone === null ? `${facts.createSerial}:${inherited?.itineraryId ?? ""}` : undefined;

    // What a failure answers for, keyed on the zone's id where the fields above are keyed on
    // the object: a write that replaces the bound zone keeps its refusal on screen, and another
    // zone, an unbind, another create, a create's other method or a create that inherits from
    // elsewhere is another subject. No failure follows the form there, and an answer on its
    // way, a save's or a draw's refusal or a preview's failure, is dropped when it lands. The
    // preview's key stays as it is, so a subject that states the query already asked about asks
    // nothing again.
    const subject =
      zone === null
        ? `create:${facts.createMethod ?? DEFAULT_ZONE_CREATE_METHOD}:${create ?? ""}`
        : `zone:${zone.id}`;
    if (subject !== this.subject) {
      this.subject = subject;
      this.touched = false;
      this.drawFailure = null;
      this.pickFailure = null;
      this.saveFailure = null;
      this.sourceRefusal = null;
      this.previewFailure = null;
      this.subjectEpoch += 1;
      this.previewEpoch += 1;
    }

    // An origin that moved is a pick that landed, whoever placed it.
    if (facts.origin !== this.origin) {
      this.origin = facts.origin;
      this.pickFailure = null;
    }

    // A draw that is armed is no draw refused, whoever armed it.
    if (facts.session !== null) {
      this.drawFailure = null;
    }

    // A create is seeded per create. One opens when the zone unbinds, when the create surface
    // is entered again, and when what it inherits changes hands: the fields the last zone or
    // the last create left are not this one's.
    if (create !== this.create) {
      this.create = create;
      if (create !== undefined) {
        this.resetCreate();
      }
    }

    this.seedParameters(zone);

    if (zone !== null) {
      return;
    }

    if (inherited) {
      // Followed rather than seeded once: the itinerary is what the surface names, its
      // collections are a read of the host's own that may land after the form opened, and none
      // of the three is the reader's to change in this mode. A personal itinerary belongs to no
      // organization and its zone inherits exactly that, where falling back to the default one
      // would file it somewhere its reader never chose.
      draft.organizationId = inherited.organizationId;
      if (!sameIds(draft.collectionIds, inheritedCollectionIds)) {
        draft.collectionIds = [...inheritedCollectionIds];
      }
      if (activities.length > 0) {
        draft.activityId = inherited.activityId;
      }
    } else {
      // Seeded while empty: the default organization and the catalog are the host's to resolve
      // and may land after the form opened, and the reader's own choice is never replaced. No
      // organization is a choice too, once the reader made it: the create stays personal.
      if (draft.organizationId === null && !this.organizationChosen) {
        draft.organizationId = defaultOrganizationId;
      }
      if (draft.activityId === null && activities.length > 0) {
        draft.activityId = firstRoutableActivityId(activities);
      }
    }

    if (!this.nameTouched) {
      const name = zoneAutoName({
        activityName: this.activityName(),
        language: this.config.language,
        method: facts.createMethod ?? DEFAULT_ZONE_CREATE_METHOD,
        proposedName: facts.session?.name ?? null,
        range: draft.range,
        rangeType: draft.rangeType,
        strings: this.config.strings.zoneForm,
      });
      if (name !== null) {
        draft.name = name;
      }
    }
  }

  /**
   * seedParameters brings the reachability parameters in line with the query `zone` is stored
   * with and with the catalog, and drops an activity the catalog lists no more.
   */
  private seedParameters(zone: Zone | null): void {
    const { draft } = this;
    const { activities } = this.config;

    // The parameters a computed zone is stored with. The catalog is part of the key because the
    // stored query names its activity by slug, which only the catalog resolves to an id.
    const seeded = this.sourceSeed;
    if (seeded?.zone !== zone || seeded.activities !== activities) {
      this.sourceSeed = { activities, zone };
      const source = zone?.source;
      if (source) {
        const says = parametersOf(activities, source);
        // The query this zone was last seeded from, or undefined for another zone's.
        const earlier = seeded?.zone?.id === zone?.id ? seeded?.zone?.source : undefined;

        // A catalog replaced under the same zone resolves the stored activity again, and on its
        // own: an activity the form holds because the catalog before resolved it there, none
        // included while that catalog was empty, is no choice of the reader's, whatever they
        // did to the budget meanwhile.
        if (
          seeded &&
          earlier &&
          draft.activityId === activityIdForSlug(seeded.activities, earlier.activity)
        ) {
          draft.activityId = activityIdForSlug(activities, earlier.activity);
        }

        // The same zone written again: the parameters are one answer, and the reader's stand
        // whole once any of them left what the zone said.
        const said = earlier ? parametersOf(activities, earlier) : null;
        const held: QueryParameters = {
          activityId: draft.activityId,
          range: draft.range,
          rangeType: draft.rangeType,
          speedKmh: draft.speedKmh,
        };
        if (said === null || sameMembers(held, said) || sameMembers(held, says)) {
          draft.activityId = says.activityId;
          draft.rangeType = says.rangeType;
          draft.range = says.range;
          draft.speedKmh = says.speedKmh;
        }
      }
    }

    // An activity the catalog lists no more names nothing: no query can be stated from it, and a
    // form left on it withholds its save with nothing to say why. So the id is dropped. A
    // computed zone takes the activity it is stored with again, and a create is seeded again by
    // the caller. An empty catalog is one the host has not resolved yet, and drops nothing.
    if (
      draft.activityId !== null &&
      activities.length > 0 &&
      activityForId(activities, draft.activityId) === null
    ) {
      const stored = zone?.source?.activity;
      draft.activityId = stored === undefined ? null : activityIdForSlug(activities, stored);
    }
  }

  /**
   * seedMetadata seeds what a zone says from `zone`, and from a create's defaults for none: the
   * name, the description, the window and the severity.
   */
  private seedMetadata(zone: Zone | null): void {
    const { draft } = this;

    draft.name = zone?.name ?? "";
    draft.description = zone?.description ?? "";
    draft.startAt = zone?.start_at ?? null;
    draft.endAt = zone?.end_at ?? null;
    draft.windowOpen = draft.startAt !== null || draft.endAt !== null;
    draft.createLevel = zone?.level ?? DEFAULT_ZONE_LEVEL;
    // A saved zone's name is its own, whatever produced it; a create's follows again.
    this.nameTouched = zone !== null;
  }

  /**
   * follow brings the fields in line with the bound zone written again: `previous` is what it
   * said and `next` what it says now.
   *
   * A field the reader has not moved off what the zone said takes what it says now, and so does
   * one that already says it, which is how the reader's own save lands in its stored spelling.
   * Any other is what the reader typed and has not saved, and stays. The window is one answer,
   * its bounds and whether it is open, taken whole from the reader once they moved any of it,
   * so no bound a collaborator chose is ever paired with one the reader did.
   *
   * The severity of a reshape armed on the zone is shown over the form's own, so it follows by
   * the same rule: while `session` still paints the severity the zone said, it is set to the one
   * the zone says now, through `studio.zone.setLevel`. One the reader moved is theirs and stays.
   * Left as it was, the form would read unsaved after a collaborator's change of severity, and
   * its save would write the old one back.
   */
  private follow(previous: Zone, next: Zone, session: ZoneEditSession | null): void {
    const { draft } = this;

    if (
      session !== null &&
      session.zoneId === next.id &&
      session.level === previous.level &&
      next.level !== previous.level
    ) {
      // Not awaited: the fields below follow the zone whatever becomes of the recolour.
      void this.ask("studio.zone.setLevel", { level: next.level });
    }

    if (!typedOver("name", draft.name, previous, next)) {
      draft.name = next.name;
    }

    if (!typedOver("description", draft.description, previous, next)) {
      draft.description = next.description ?? "";
    }

    if (!typedOver("level", draft.createLevel, previous, next)) {
      draft.createLevel = next.level;
    }

    const windowTyped =
      typedOver("startAt", draft.startAt, previous, next) ||
      typedOver("endAt", draft.endAt, previous, next) ||
      (draft.windowOpen !== windowOpens(previous) && draft.windowOpen !== windowOpens(next));
    if (!windowTyped) {
      draft.startAt = next.start_at;
      draft.endAt = next.end_at;
      draft.windowOpen = windowOpens(next);
    }
  }

  /**
   * resetCreate returns the fields a create seeds for itself to a create's defaults: where it is
   * filed, the shape it is drawn in and the parameters it is computed from. What the zone says
   * is seeded from the zone, bound or not.
   */
  private resetCreate(): void {
    const { draft } = this;

    this.organizationChosen = false;
    draft.activityId = null;
    // Kept when already empty, so a reset that changes nothing leaves the snapshot's identity.
    if (draft.collectionIds.length > 0) {
      draft.collectionIds = [];
    }
    draft.createMode = DEFAULT_ZONE_MODE;
    draft.organizationId = null;
    draft.range = ZONE_DEFAULT_DISTANCE_RANGE_METERS;
    draft.rangeType = "distance";
    draft.speedKmh = null;
  }

  /** activityName is the chosen activity's name in the reader's language, or null. */
  private activityName(): string | null {
    const { activityId } = this.draft;
    const activity = activityId === null ? null : activityForId(this.config.activities, activityId);

    return activity ? localizedName(activity, this.config.language) : null;
  }

  /** sourceFor is the reachability query the fields state under `facts`, or null. */
  private sourceFor(facts: StoreFacts, method: ZoneCreateMethod): ZoneSource | null {
    const { activityId, range, rangeType, speedKmh } = this.draft;
    const activity = activityId === null ? null : activityForId(this.config.activities, activityId);

    return zoneSourceQuery({
      activitySlug: activity?.slug ?? null,
      method,
      origin: facts.origin,
      range,
      rangeType,
      speedKmh,
    });
  }

  /** view reads the form as it stands under `facts`. */
  private view(facts: StoreFacts): View {
    const { draft } = this;
    const { session, zone } = facts;
    const method: ZoneCreateMethod =
      zone === null
        ? (facts.createMethod ?? DEFAULT_ZONE_CREATE_METHOD)
        : zone.source
          ? "reachability"
          : "draw";
    const fields: ZoneFormFields = {
      activityId: draft.activityId,
      collectionIds: draft.collectionIds,
      description: draft.description,
      endAt: draft.endAt,
      // An armed session carries the severity the draft is painted in.
      level: session?.level ?? draft.createLevel,
      mode: zone === null ? (session?.mode ?? draft.createMode) : zone.mode,
      // A create's draft a proposal named is shown under that name, and under the form's own
      // where none did or its reader typed over it.
      name: zone === null ? (session?.name ?? draft.name) : draft.name,
      // A create's session carries the organization it is filed under, a proposal's included.
      organizationId:
        zone === null ? (session?.organizationId ?? draft.organizationId) : draft.organizationId,
      range: draft.range,
      rangeType: draft.rangeType,
      speedKmh: draft.speedKmh,
      startAt: draft.startAt,
      windowOpen: draft.windowOpen,
    };

    const source = this.sourceFor(facts, method);
    const armed = session !== null;
    const metadataDirty = zone !== null && isZoneMetadataDirty(fields, zone);
    const sourceDirty = zone !== null && isZoneSourceDirty(source, zone.source);
    const { descriptionValid, nameValid } = this.judge(fields.name, fields.description);
    const saving = this.subject !== null && this.saving.has(this.subject);
    const windowValid = !isZoneWindowInvalid(fields.startAt, fields.endAt);
    const reachabilityCreate = zone === null && method === "reachability";
    // A failure answers a query, so fields that state none carry none. A parked engine reads
    // it this way too, where nothing has dropped the one it holds.
    const previewFailure = source === null ? null : this.previewFailure;
    // A refused source answers for the query it was sent with, and for no other.
    const refused = this.sourceRefusal;
    const sourceFailure =
      refused !== null && refused.query === queryKeyOf(source) ? refused.failure : null;
    // A reachability create persists the query its preview proved computable; a drawn one
    // persists a shape, so it waits for one; an edit waits for something to have moved.
    const unsaved =
      zone === null
        ? reachabilityCreate
          ? source !== null && previewFailure === null
          : isZoneGeometryDirty(session)
        : isZoneGeometryDirty(session) || metadataDirty || sourceDirty;
    // What leaving would lose, which the store's `zoneFormUnsaved` says. A computed create can be
    // saved as it opened, and loses nothing the reader did until the reader changes it.
    const changed = reachabilityCreate ? unsaved && this.touched : unsaved;

    const preview =
      source === null
        ? null
        : {
            activity: source.activity,
            level: fields.level,
            location: source.location,
            ranges: [source.range],
            rangeType: source.range_type,
            speed: source.speed,
          };

    return {
      preview,
      previewKey: preview === null ? null : JSON.stringify(preview),
      snapshot: {
        armed,
        descriptionValid,
        drawFailure: this.drawFailure,
        fields,
        inherits: facts.inherited !== null,
        method,
        nameValid,
        pickFailure: this.pickFailure,
        previewFailure,
        saveFailure: this.saveFailure,
        saveOffered: reachabilityCreate || armed || metadataDirty || sourceDirty,
        saveReady: !saving && nameValid && descriptionValid && windowValid && unsaved,
        saving,
        sourceFailure,
        windowValid,
        zoneId: zone?.id ?? null,
      },
      changed,
    };
  }

  /**
   * judge holds a name and a description to the bounds the tools hold them to. It parses only a
   * text it has not just judged, so a pass that moved neither, a drag's every frame among them,
   * parses nothing.
   */
  private judge(
    name: string,
    description: string,
  ): { readonly descriptionValid: boolean; readonly nameValid: boolean } {
    const last = this.judged;
    if (last !== null && last.name === name && last.description === description) {
      return last;
    }

    const judged = {
      description,
      descriptionValid: zoneDescriptionSchema.safeParse(description).success,
      name,
      nameValid: zoneNameSchema.safeParse(name).success,
    };
    this.judged = judged;

    return judged;
  }

  /** commit publishes `next` when it differs from the snapshot, and tells every listener. */
  private commit(next: ZoneFormSnapshot): void {
    const fields = sameMembers(this.snapshot.fields, next.fields)
      ? this.snapshot.fields
      : next.fields;
    const snapshot: ZoneFormSnapshot = { ...next, fields };

    if (sameMembers(this.snapshot, snapshot)) {
      return;
    }

    this.snapshot = snapshot;
    notifyListeners(Array.from(this.subscriptions, (subscription) => subscription.listener));
  }

  /**
   * followPreview asks for the preview `view` is worth, after the debounce, unless that very
   * preview is already asked for or waited on. A parked engine asks for none.
   */
  private followPreview(view: View): void {
    if (this.parked || view.previewKey === this.previewKey) {
      return;
    }

    // Another question: the pending request and the answer on its way are for the previous one.
    this.cancelPending();
    this.previewKey = view.previewKey;
    this.previewInput = view.preview;
    this.previewEpoch += 1;

    if (view.preview === null) {
      // No query to ask about: the failure of the last one asked leaves with it, so a query
      // stated again later shows nothing until its own preview answers.
      this.previewFailure = null;

      return;
    }

    if (this.debounceMs === 0) {
      this.askPreview();

      return;
    }

    this.timer = setTimeout(() => {
      this.timer = null;
      this.askPreview();
    }, this.debounceMs);
  }

  /** askPreview runs the preview waited on, and keeps its answer while its question stands. */
  private askPreview(): void {
    const input = this.previewInput;
    if (input === null) {
      return;
    }

    const epoch = this.previewEpoch;
    void this.ask("studio.zone.reachabilityPreview", input).then((result) => {
      // A preview the bus rejected answered nothing to show, and nothing to clear.
      if (result === null || epoch !== this.previewEpoch || this.parked) {
        return;
      }

      // A failed preview is where the two ways a reachability zone goes wrong surface: no
      // routable way near the origin, and an activity no router routes. Both are fixed by
      // changing a field, so the reason is kept for the surface to show.
      this.previewFailure = result.ok ? null : result;
      this.reconcile();
    });
  }

  private cancelPending(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
}
