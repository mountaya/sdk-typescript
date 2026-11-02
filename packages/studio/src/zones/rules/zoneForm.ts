import { geometriesEqual } from "@mountaya/elements/geo";
import type { MapLanguage } from "@mountaya/elements/i18n";
import {
  METERS_PER_KILOMETER,
  MINUTES_PER_HOUR,
  SECONDS_PER_MINUTE,
} from "@mountaya/elements/units";

import type { StudioToolInputs } from "../../bus/contracts/studioTools.js";
import { fitDisplayName } from "../../edit/rules/draftMetadata.js";
import type { CategoryActivities, Zone, ZoneSource } from "../../rules/types.js";
import type { StudioStrings } from "../../strings/rules/en.js";
import type { ZoneRangeType } from "../contracts/zone.js";
import type {
  ZoneCreateMethod,
  ZoneEditLevel,
  ZoneEditMode,
  ZoneEditSession,
} from "../stores/zoneEdit.js";

/**
 * The rules a zone form decides with: the bounds its name and description are held to, the name a
 * create follows until the reader types one, what counts as an unsaved change, and which tool a
 * Save runs. `ZoneFormEngine` in `@mountaya/studio/engines` is the machine that applies them; a
 * host drawing its own form over its own state reads them here.
 */

// The bounds a zone's name and description are held to are what the tool contracts parse
// against, declared in a module of their own. A form decides with them too, so they are
// published on from here with the rest of what a form reads.
export { zoneDescriptionSchema, zoneNameSchema } from "./zoneMetadata.js";

/**
 * ZONE_PREVIEW_DEBOUNCE_MS is how long a reachability zone's parameters hold still before their
 * preview is asked for, in milliseconds.
 *
 * Every preview is an isochrones call, a request a routing engine answers upstream, and
 * the budget is typed into a number field that changes on each keystroke. The wait is long enough
 * that typing "90" is one request and not two.
 */
export const ZONE_PREVIEW_DEBOUNCE_MS = 600;

/**
 * ZONE_DEFAULT_DISTANCE_RANGE_METERS is the budget a reachability zone opens at, and the one a
 * switch to the distance measure resets to: five kilometers, in meters, the wire's unit.
 *
 * A zone opens on the distance measure because a distance is the same whatever the pace, so the
 * form asks one question fewer.
 */
export const ZONE_DEFAULT_DISTANCE_RANGE_METERS = 5000;

/**
 * ZONE_DEFAULT_TIME_RANGE_SECONDS is the budget a switch to the time measure resets to: half an
 * hour, in seconds, the wire's unit.
 *
 * A switch resets the budget and never reinterprets it, because 1,800 seconds and 1,800 meters
 * are not the same journey.
 */
export const ZONE_DEFAULT_TIME_RANGE_SECONDS = 1800;

/**
 * ZoneFormFields is what a zone form holds: what the zone says, when it applies, where it is
 * filed, and the parameters a reachability zone is computed from.
 *
 * Every member is the form's own copy. Nothing here is persisted until a Save runs the request
 * {@link zoneSaveRequest} builds from it.
 */
export interface ZoneFormFields {
  /**
   * The activity a reachability zone is computed for, by its catalog id, or null while none is
   * chosen. A drawn zone reads none.
   */
  readonly activityId: string | null;
  /** The collections a create files the zone into, by id. An edit reads none. */
  readonly collectionIds: readonly string[];
  /** The free text beside the name, as typed. Text that trims to nothing is no description. */
  readonly description: string;
  /** When the zone stops applying, or null for no end. */
  readonly endAt: Date | null;
  /** The zone's severity. */
  readonly level: ZoneEditLevel;
  /**
   * The shape a drawn zone takes, or null while none is chosen. Fixed once a draw is armed, and
   * for a saved zone.
   */
  readonly mode: ZoneEditMode | null;
  /** What the zone is called, as typed. */
  readonly name: string;
  /**
   * The organization a create files the zone under, or null for a personal zone, which no
   * organization owns. An edit reads none: a saved zone keeps the one it was created under.
   */
  readonly organizationId: string | null;
  /**
   * A reachability zone's budget in the wire's units: seconds when `rangeType` is `"time"`,
   * meters when it is `"distance"`.
   */
  readonly range: number;
  /** Whether `range` counts travel time or travel distance. */
  readonly rangeType: ZoneRangeType;
  /**
   * The pace a time budget is travelled at, in km/h, or null for the activity's own. Read beside
   * a time budget only: a switch to the distance measure clears it, and the query a preview and
   * a save send never carries it beside a distance, which no pace changes.
   */
  readonly speedKmh: number | null;
  /** When the zone starts applying, or null for no start. */
  readonly startAt: Date | null;
  /** Whether the form shows the availability window. Closing it clears both bounds. */
  readonly windowOpen: boolean;
}

/** ZoneAutoNameInput is what {@link zoneAutoName} derives a create's name from. */
export interface ZoneAutoNameInput {
  /**
   * The name of the activity a reachability zone is computed for, in the reader's language, or
   * null while the catalog has not resolved it.
   */
  readonly activityName: string | null;
  /** The reader's language, whose casing rules the activity's name is lower-cased by. */
  readonly language: MapLanguage;
  /** How the create is authored. Only a reachability zone derives a name from its parameters. */
  readonly method: ZoneCreateMethod;
  /** The name a proposal came with, or null for a create nobody named. */
  readonly proposedName: string | null;
  /** The budget, in seconds for a time measure and in meters for a distance one. */
  readonly range: number;
  /** Whether `range` counts travel time or travel distance. */
  readonly rangeType: ZoneRangeType;
  /** The words the budget and the phrase are written in. */
  readonly strings: Pick<
    StudioStrings["zoneForm"],
    "rangeHours" | "rangeKilometers" | "rangeMeters" | "rangeMinutes" | "reachabilityName"
  >;
}

/**
 * formatZoneRange writes a budget the way a zone's source badge does: in whole minutes or whole
 * meters, and in hours or kilometers when that whole number is an exact count of them.
 *
 * The budget is rounded first and the unit chosen from what it rounds to. Chosen from the budget
 * itself, 3,599 seconds would read "60 min" and 999.6 meters "1000 m", each a figure the larger
 * unit says in one digit.
 */
const formatZoneRange = ({ range, rangeType, strings }: ZoneAutoNameInput): string => {
  if (rangeType === "time") {
    const minutes = Math.round(range / SECONDS_PER_MINUTE);

    return minutes >= MINUTES_PER_HOUR && minutes % MINUTES_PER_HOUR === 0
      ? strings.rangeHours(minutes / MINUTES_PER_HOUR)
      : strings.rangeMinutes(minutes);
  }

  const meters = Math.round(range);

  return meters >= METERS_PER_KILOMETER && meters % METERS_PER_KILOMETER === 0
    ? strings.rangeKilometers(meters / METERS_PER_KILOMETER)
    : strings.rangeMeters(meters);
};

/**
 * zoneAutoName is the name a zone being created carries until its reader types one, or null when
 * there is nothing to derive one from yet, in which case the name stays as it is.
 *
 * In order: a proposal names the zone it proposes, so its name is taken as it is; a drawn zone
 * follows nothing and answers the empty string, which clears a phrase about a travel budget it has
 * none of; a reachability zone reads its parameters, as in "5 km by hiking", once its activity
 * has a name. The phrase is fitted to the name's ceiling with `fitDisplayName`, since an
 * activity's name in some languages carries it past thirty characters.
 *
 * It never decides WHETHER a name follows: a saved zone's name and a name its reader typed are
 * theirs, and the caller stops asking for both.
 *
 * @example
 * ```ts
 * zoneAutoName({
 *   activityName: "Hiking",
 *   language: "en",
 *   method: "reachability",
 *   proposedName: null,
 *   range: 5000,
 *   rangeType: "distance",
 *   strings: studioStrings.en.zoneForm,
 * }); // "5 km by hiking"
 * ```
 */
export const zoneAutoName = (input: ZoneAutoNameInput): string | null => {
  if (input.proposedName !== null) {
    return input.proposedName;
  }

  if (input.method !== "reachability") {
    return "";
  }

  if (input.activityName === null) {
    return null;
  }

  return fitDisplayName(
    input.strings.reachabilityName(
      formatZoneRange(input),
      input.activityName.toLocaleLowerCase(input.language),
    ),
  );
};

/**
 * instantsDiffer reports whether two bounds are different moments: two nulls match, a null and a
 * date differ, and two dates compare by their instant.
 */
const instantsDiffer = (a: Date | null, b: Date | null): boolean =>
  a === null || b === null ? a !== b : a.getTime() !== b.getTime();

/**
 * isZoneMetadataDirty reports whether a form's fields say something the saved zone does not: a
 * name, a description, a severity or a bound of the availability window.
 *
 * The name and the description compare once trimmed, as a Save sends them, and a description that
 * trims to nothing matches a zone that has none. A bound compares by its instant, so picking the
 * same moment again is not a change.
 */
export const isZoneMetadataDirty = (
  fields: Pick<ZoneFormFields, "description" | "endAt" | "level" | "name" | "startAt">,
  zone: Pick<Zone, "description" | "end_at" | "level" | "name" | "start_at">,
): boolean =>
  fields.name.trim() !== zone.name ||
  fields.description.trim() !== (zone.description ?? "") ||
  instantsDiffer(fields.startAt, zone.start_at) ||
  instantsDiffer(fields.endAt, zone.end_at) ||
  fields.level !== zone.level;

/**
 * isZoneWindowInvalid reports whether an availability window contradicts itself: both bounds are
 * set and the start is strictly after the end. An absent bound is no bound, so a window with one
 * bound or none is never invalid. It is the check the zone tools run on their input, so a form
 * blocks the window the bus refuses.
 */
export const isZoneWindowInvalid = (startAt: Date | null, endAt: Date | null): boolean =>
  startAt !== null && endAt !== null && startAt.getTime() > endAt.getTime();

/**
 * isZoneGeometryDirty reports whether an edit session's drawn shape is unsaved. False with no
 * session. A session with a saved shape is dirty while its draft differs from it, compared by
 * structure, so a vertex dragged out and back is clean again; a create with no saved shape yet is
 * dirty once anything is drawn.
 *
 * `selectZoneEditDirty` answers the same question from the whole UI state. This one takes the
 * session alone, so a module reads it without importing the store.
 */
export const isZoneGeometryDirty = (
  session: Pick<ZoneEditSession, "draft" | "savedGeometry"> | null,
): boolean => {
  if (session === null) {
    return false;
  }

  return session.savedGeometry === null
    ? session.draft !== null
    : !geometriesEqual(session.draft, session.savedGeometry);
};

/**
 * zoneSourceQuery is the isochrones query a form's reachability parameters state: the one a
 * preview paints and a Save persists, so the shape a reader approved is the shape stored.
 *
 * Null for a drawn zone, and until an origin and a routable activity are both set. The pace is
 * sent beside a time budget only: a distance is the same whatever the pace, and the wire refuses
 * the pairing.
 */
export const zoneSourceQuery = (input: {
  /** The slug of the chosen activity, or null while none is chosen or the catalog lacks it. */
  readonly activitySlug: ZoneSource["activity"] | null;
  readonly method: ZoneCreateMethod;
  /** The point the reachability is measured from, as `[longitude, latitude]`, or null. */
  readonly origin: readonly [number, number] | null;
  readonly range: number;
  readonly rangeType: ZoneRangeType;
  readonly speedKmh: number | null;
}): ZoneSource | null => {
  if (input.method !== "reachability" || input.origin === null || input.activitySlug === null) {
    return null;
  }

  return {
    activity: input.activitySlug,
    kind: "isochrones",
    location: [input.origin[0], input.origin[1]],
    range: input.range,
    range_type: input.rangeType,
    speed: input.rangeType === "time" ? (input.speedKmh ?? undefined) : undefined,
  };
};

/**
 * isZoneSourceDirty reports whether a form's reachability query differs from the one a computed
 * zone is stored with, which is when a Save sends the query for the API to recompute the shape
 * from. False for a drawn zone and while the query is not resolved.
 */
export const isZoneSourceDirty = (
  query: ZoneSource | null,
  saved: ZoneSource | null | undefined,
): boolean =>
  query !== null &&
  saved != null &&
  (query.activity !== saved.activity ||
    query.range !== saved.range ||
    query.range_type !== saved.range_type ||
    (query.speed ?? null) !== (saved.speed ?? null) ||
    query.location[0] !== saved.location[0] ||
    query.location[1] !== saved.location[1]);

/**
 * withStoredProvenance is the query a form states, carrying what the stored query holds and no
 * form field edits: `context`, the provenance the zone was created with, and `ranges`, the band
 * set it was created alongside.
 *
 * A Save sends the query whole, so a member left out is a member the API stores as absent. The
 * context is carried as it is. The band set is carried while the budget is still one of its
 * bands: the measure is the stored one and the budget is a member of the set. It is left behind
 * once either moves. The bands are counted in the stored measure, so the same number in the
 * other measure is no band of the set; the tools refuse a band that is not one of the set it
 * claims; and a set the zone is no longer a band of describes nothing.
 */
const withStoredProvenance = (query: ZoneSource, stored: ZoneSource): ZoneSource => ({
  ...query,
  context: stored.context,
  ranges:
    stored.range_type === query.range_type && stored.ranges?.includes(query.range)
      ? stored.ranges
      : undefined,
});

/** ZoneSaveInput is what {@link zoneSaveRequest} routes a Save from. */
export interface ZoneSaveInput {
  /**
   * Whether the reader may edit the bound zone: a member with write access to its organization,
   * or its creator when it is personal. Read only by an edit with no session armed;
   * `canEditOwnedResource` answers it.
   */
  readonly canEdit: boolean;
  /** The form's fields, as typed. The name and the description are trimmed on the way out. */
  readonly fields: Pick<
    ZoneFormFields,
    "collectionIds" | "description" | "endAt" | "level" | "name" | "organizationId" | "startAt"
  >;
  /** How the zone is authored: read off the saved zone for an edit, off the seed for a create. */
  readonly method: ZoneCreateMethod;
  /** The open draw or reshape session, or null while nothing is armed. */
  readonly session: Pick<ZoneEditSession, "intent" | "organizationId" | "zoneId"> | null;
  /** The reachability query the fields state (see {@link zoneSourceQuery}), or null. */
  readonly source: ZoneSource | null;
  /** The saved zone the form is bound to, or null while it creates one. */
  readonly zone: Pick<Zone, "id" | "source"> | null;
}

/**
 * ZoneSaveRequest is the one tool call a Save runs: the tool's name and the input it takes.
 *
 * A union on `name`, so narrowing on it gives each arm's `input` its tool's own input type, and a
 * caller hands both to a typed dispatch without a cast.
 */
export type ZoneSaveRequest =
  | {
      readonly input: StudioToolInputs["studio.zone.create"];
      readonly name: "studio.zone.create";
    }
  | {
      readonly input: StudioToolInputs["studio.zone.editCommit"];
      readonly name: "studio.zone.editCommit";
    }
  | {
      readonly input: StudioToolInputs["studio.zone.update"];
      readonly name: "studio.zone.update";
    };

/**
 * zoneSaveRequest routes a zone form's Save to the one tool call that persists it, or to null
 * when there is nothing to send.
 *
 * The routes, tried in this order:
 *
 * 1. **An armed create** runs `studio.zone.editCommit` with `intent: "create"` and the whole
 *    new-zone payload, whatever method the create opened with: a draft armed on a reachability
 *    create is a proposal that joined it, and the draft is what the map shows. The shape, and the
 *    query a proposal came from, are read off the session by the tool. The organization the
 *    session was armed under wins over the field: arming the draw fixed it.
 * 2. **A reachability create** runs `studio.zone.create` with the query as its `source`, never a
 *    polygon: the API computes the shape from the query on this write and on every later one.
 *    Null until the query is resolved.
 * 3. **An armed edit** runs `studio.zone.editCommit` with `intent: "edit"` and the metadata; the
 *    severity rides the session.
 * 4. **An edit with nothing armed** runs `studio.zone.update` with the metadata, and with the
 *    query when {@link isZoneSourceDirty} says a parameter moved, which is how a computed zone's
 *    shape is recomputed. The query keeps the stored one's `context`, and its `ranges` while the
 *    measure is the stored one and the budget is still one of them. Null when `canEdit` is false.
 *
 * A create leaves an empty description out, which creates the zone with none; an edit sends
 * `null` for it, which clears the one the zone had. Collections and the organization are left out
 * when there are none, so a personal zone is created under no organization at all.
 */
export const zoneSaveRequest = (input: ZoneSaveInput): ZoneSaveRequest | null => {
  const { fields, session, source, zone } = input;
  const name = fields.name.trim();
  const description = fields.description.trim();
  const createDescription = description === "" ? undefined : description;
  const editDescription = description === "" ? null : description;
  const collectionIds = fields.collectionIds.length > 0 ? [...fields.collectionIds] : undefined;

  if (session !== null && session.intent === "create") {
    return {
      input: {
        collectionIds,
        description: createDescription,
        endAt: fields.endAt,
        intent: "create",
        name,
        organizationId: session.organizationId ?? fields.organizationId ?? undefined,
        startAt: fields.startAt,
        zoneId: session.zoneId,
      },
      name: "studio.zone.editCommit",
    };
  }

  if (zone === null && input.method === "reachability") {
    if (source === null) {
      return null;
    }

    return {
      input: {
        collectionIds,
        description: createDescription,
        endAt: fields.endAt,
        level: fields.level,
        mode: "polygon",
        name,
        organizationId: fields.organizationId ?? undefined,
        source,
        startAt: fields.startAt,
      },
      name: "studio.zone.create",
    };
  }

  if (session !== null) {
    return {
      input: {
        description: editDescription,
        endAt: fields.endAt,
        intent: "edit",
        name,
        startAt: fields.startAt,
        zoneId: session.zoneId,
      },
      name: "studio.zone.editCommit",
    };
  }

  if (zone !== null && input.canEdit) {
    return {
      input: {
        description: editDescription,
        endAt: fields.endAt,
        level: fields.level,
        name,
        source:
          source !== null && zone.source && isZoneSourceDirty(source, zone.source)
            ? withStoredProvenance(source, zone.source)
            : undefined,
        startAt: fields.startAt,
        zoneId: zone.id,
      },
      name: "studio.zone.update",
    };
  }

  return null;
};

/**
 * activityIdForSlug resolves an activity's slug to its catalog id, or null while the catalog is
 * empty or does not list it. A stored query names its activity by slug and a picker by id.
 */
export const activityIdForSlug = (
  activities: readonly CategoryActivities[],
  slug: ZoneSource["activity"],
): string | null => {
  for (const category of activities) {
    const activity = category.children.find((child) => child.slug === slug);
    if (activity) {
      return activity.id;
    }
  }

  return null;
};

/**
 * firstRoutableActivityId is the first activity of the catalog a router can route, or null when
 * there is none. An activity that cannot be routed has no reachable area, and the API refuses it.
 */
export const firstRoutableActivityId = (
  activities: readonly CategoryActivities[],
): string | null => {
  for (const category of activities) {
    const activity = category.children.find((child) => child.capabilities.directions);
    if (activity) {
      return activity.id;
    }
  }

  return null;
};

/** ZoneMetadata is what a saved zone says, as the fields a form holds for it. */
type ZoneMetadata = Pick<ZoneFormFields, "description" | "endAt" | "level" | "name" | "startAt">;

/** metadataOf reads what a saved zone says into the fields a form holds for it. */
const metadataOf = (zone: Zone): ZoneMetadata => ({
  description: zone.description ?? "",
  endAt: zone.end_at,
  level: zone.level,
  name: zone.name,
  startAt: zone.start_at,
});

/**
 * typedOver reports whether one field holds something its reader typed and has not saved: a
 * value that is neither what the zone said nor what it says now, each compared as
 * {@link isZoneMetadataDirty} compares it.
 */
export const typedOver = <K extends keyof ZoneMetadata>(
  key: K,
  value: ZoneMetadata[K],
  previous: Zone,
  next: Zone,
): boolean =>
  isZoneMetadataDirty({ ...metadataOf(previous), [key]: value }, previous) &&
  isZoneMetadataDirty({ ...metadataOf(next), [key]: value }, next);

/** windowOpens reports whether a saved zone opens the availability window: it carries a bound. */
export const windowOpens = (zone: Zone): boolean => zone.start_at !== null || zone.end_at !== null;

/** QueryParameters is a stored reachability query, as the fields a form holds for it. */
export interface QueryParameters {
  readonly activityId: string | null;
  readonly range: number;
  readonly rangeType: ZoneRangeType;
  readonly speedKmh: number | null;
}

/** parametersOf reads a stored query into the fields a form holds for it, under one catalog. */
export const parametersOf = (
  activities: readonly CategoryActivities[],
  source: ZoneSource,
): QueryParameters => ({
  activityId: activityIdForSlug(activities, source.activity),
  range: source.range,
  rangeType: source.range_type === "distance" ? "distance" : "time",
  speedKmh: source.speed ?? null,
});
