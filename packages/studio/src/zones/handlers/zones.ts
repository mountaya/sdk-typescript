import type { Polygon } from "geojson";
import type { z } from "zod";

import type { DataSchema, Zone, ZoneMode } from "@mountaya/client";
import { POINT_ZOOM } from "@mountaya/elements/camera";
import { boundsOf } from "@mountaya/elements/geo";

import type { studioToolContracts } from "../../bus/contracts/studioTools.js";
import { failureFromThrown } from "../../bus/rules/handlerErrors.js";
import type { ToolFailure, ToolResult } from "../../bus/rules/types.js";
import { selectActiveEditEngine } from "../../chrome/rules/agentSelectors.js";
import type { UiState } from "../../chrome/stores/uiStore.js";
import { attachZoneToCollections } from "../../collections/handlers/collectionAttach.js";
import { refreshHeldCollection } from "../../collections/handlers/heldCollection.js";
import { requireData } from "../../data/handlers/graphql.js";
import { evictResources, invalidateLanded, type StudioCache } from "../../data/rules/cache.js";
import {
  acquireCollabLock,
  editInProgressError,
  guardCollabLock,
  guardEditBegin,
  guardEditBeginUnderLock,
  maybeResetCopilotOnSwitch,
  releaseCollabEntity,
  returnFromZoneSurface,
  teardownActiveEditSession,
} from "../../edit/handlers/editLock.js";
import { selectUnsavedWork } from "../../edit/rules/unsavedWork.js";
import type { openedOutputSchema } from "../../itinerary/contracts/itinerary.js";
import { askToDiscard, leaveStagedSurface } from "../../itinerary/handlers/surfaceOpen.js";
import { toDataActivity } from "../../itinerary/rules/activity.js";
import { showingDraftSurface } from "../../itinerary/rules/draftSurface.js";
import type { StudioToolContext, StudioToolDefinition } from "../../viewer/rules/context.js";
import { requireWritableScope } from "../../viewer/rules/scope.js";
import {
  isPolygonGeometry,
  wrapZoneGeometryPastRange,
  zoneCircleGeometry,
  zoneSectorGeometry,
  zoneSensorGeometry,
} from "../rules/geometry.js";
import { DEFAULT_ZONE_CREATE_METHOD, DEFAULT_ZONE_LEVEL } from "../rules/zoneDefaults.js";
import {
  type ZoneCreateSeed,
  type ZonePreviewBand,
  zonePreviewQueryKey,
} from "../stores/zoneEdit.js";
import {
  addZoneToCollection,
  createZone as createZoneRequest,
  deleteZone as deleteZoneRequest,
  fetchZone,
  removeZoneFromCollection,
  updateZone as updateZoneRequest,
  zoneFeature,
} from "./restZones.js";

/**
 * revealZoneCreate is the shared "show a fresh zone create" write every entry into the create
 * surface runs: unbind whatever zone the panel last held, seed the create state, and mount the
 * zone panel.
 *
 * It deliberately does NOT navigate. The sidenav cascade resolves the open content slot BEFORE
 * the url's itinerary detail, so the zone panel already renders over an open itinerary, and
 * leaving the detail keys in place is what lets closing the zone panel fall back to the
 * itinerary the user was editing instead of dropping them on the collections list. Clearing
 * those keys, which is what a zone-open path does when it does not know about that cascade
 * order, only destroys the route the user came from.
 */
const revealZoneCreate = (ctx: StudioToolContext, seed: ZoneCreateSeed): void => {
  ctx.ui.getState().setActiveZone(null);
  ctx.ui.getState().resetZoneCreate(seed);
  ctx.ui.getState().setOpenContent("zone");
};

/**
 * refuseCreateOverEdit answers `edit-in-progress` while any authoring engine is armed, and null
 * otherwise. The sidenav's entry into the create surface asks it first, and so do a create and a
 * co-pilot's seeded begin; a person's seeded begin asks them to let the edit go instead
 * ({@link leaveEditForCreate}).
 *
 * A create unbinds the panel's zone and seeds its own state, and it ends no session. Over an
 * armed zone edit that leaves a form with no zone bound and a session still open on the saved
 * one, whose Save would then write the create's fields onto that zone. Over a segment or a
 * waypoint edit it hides the surface of an edit that stays armed. So the create is refused, as
 * `studio.zone.openForView` refuses to bind another zone, and the edit is the reader's to save
 * or cancel first.
 */
const refuseCreateOverEdit = (ctx: StudioToolContext): ToolFailure | null => {
  const active = selectActiveEditEngine(ctx.ui.getState());

  return active === null ? null : editInProgressError(active.kind);
};

/**
 * leaveEditForCreate makes room for a create begun over an edit, and answers null when the
 * create may begin.
 *
 * A person is asked before work they have not saved is dropped, with the shared unsaved-changes
 * prompt ({@link askToDiscard}) closing the editor asks: a yes ends the armed session and the
 * create begins, and a no, or a confirm gate that throws, answers `confirmation-denied` with
 * nothing changed. An edit with nothing changed is closed unasked, as the editor's close closes
 * it. A co-pilot is asked nothing, since a run answers no dialog: its call keeps the refusal of
 * {@link refuseCreateOverEdit}, `edit-in-progress`, while any edit is armed.
 *
 * @param input The create's own input, handed to the confirmation request.
 */
const leaveEditForCreate = async (
  ctx: StudioToolContext,
  input: object,
): Promise<ToolFailure | null> => {
  if (ctx.origin === "agent") {
    return refuseCreateOverEdit(ctx);
  }

  if (selectUnsavedWork(ctx.ui.getState())) {
    const kept = await askToDiscard(
      ctx,
      "studio.zone.createBegin",
      input,
      "zone create declined: kept the open edit and the surface it belongs to",
    );
    if (kept) {
      return kept;
    }
  }

  teardownActiveEditSession(ctx);

  return null;
};

/**
 * open opens the studio's zone surface, the entry point for defining a zone on
 * the map (to explore, to avoid, or to highlight). It clears any zone the panel
 * was last bound to and starts a fresh hand-drawn create, so the surface always
 * opens clean rather than showing a previously viewed zone's data or a previous
 * create's half-configured reachability query. Seeding a create with a specific
 * method and origin is {@link createBegin}, which is an edit verb.
 *
 * Over a staged import or suggestion it leaves that surface first ({@link leaveStagedSurface}):
 * a staged draft is asked about through the shared discard prompt and its session ends on a yes,
 * a decline answers `confirmation-denied`, and a draft whose save is out answers `conflict`. Then,
 * while any edit is armed, it answers `edit-in-progress` and changes nothing: see
 * {@link refuseCreateOverEdit}.
 */
export const open: StudioToolDefinition<"studio.zone.open"> = {
  handler: async (ctx, input) => {
    const left = await leaveStagedSurface(ctx, "studio.zone.open", input, "zone");
    if (left) {
      return left;
    }

    const refused = refuseCreateOverEdit(ctx);
    if (refused) {
      return refused;
    }

    // The sidenav entry inherits nothing: it is reachable with no itinerary open at
    // all, so the organization, the collections and the activity are real questions
    // here even when one happens to be loaded.
    revealZoneCreate(ctx, {
      inheritItinerary: false,
      method: DEFAULT_ZONE_CREATE_METHOD,
      origin: null,
    });

    return { ok: true, summary: "Opened the zone surface." };
  },
};

/**
 * createBegin opens the zone surface on a specific authoring method, seeded with an origin when
 * one is known: the map context menu's "Reachability from here" passes the right-clicked
 * coordinate, and a waypoint's menu the waypoint's, so the create opens already measuring from
 * the point the user pointed at.
 *
 * It is separate from {@link open} rather than an optional payload on it because the two sit on
 * opposite sides of a capability boundary: opening the surface is a view, seeding a create is
 * an edit. agentHidden: it is a human create affordance; a co-pilot proposes a computed zone
 * through editPropose, which opens a live draft rather than a form for someone else to fill in.
 *
 * A create begun from here INHERITS the open itinerary's context when there is one. This is the
 * from-the-map entry: the user right-clicked inside the itinerary they are editing, so its
 * organization, its collections and its activity are the answers, and asking for all three
 * again is three chances to file the zone away from the route it was drawn for. The sidenav's
 * own zone button goes through {@link open} instead, where no itinerary is in play and every
 * one of them is a real question.
 *
 * Over a staged import or suggestion it leaves that surface first, as {@link open} does. Then,
 * over an armed edit, it asks a person about the work they have not saved and closes the edit
 * once they let it go, as closing the editor does, and answers a co-pilot `edit-in-progress`
 * with nothing seeded: see {@link leaveEditForCreate}.
 */
export const createBegin: StudioToolDefinition<"studio.zone.createBegin"> = {
  agentHidden: true,
  handler: async (ctx, input) => {
    const left = await leaveStagedSurface(ctx, "studio.zone.createBegin", input, "zone");
    if (left) {
      return left;
    }

    const refused = await leaveEditForCreate(ctx, input);
    if (refused) {
      return refused;
    }

    revealZoneCreate(ctx, {
      inheritItinerary: ctx.ui.getState().activeItinerary !== null,
      method: input.method,
      origin: input.origin ?? null,
    });

    return { ok: true, summary: `Started a ${input.method} zone create.` };
  },
};

/**
 * setCreateMethod switches the create surface between drawing the zone by hand and computing it
 * from a reachability query. Switching AWAY from reachability drops any band preview: those
 * bands describe a query the surface no longer offers, so leaving them painted would show the
 * user a shape nothing on screen can still produce. The origin is deliberately kept: switching
 * to draw and back should not cost the point already placed. agentHidden, like the rest of the
 * create-surface plumbing.
 */
export const setCreateMethod: StudioToolDefinition<"studio.zone.setCreateMethod"> = {
  agentHidden: true,
  handler: (ctx, input) => {
    ctx.ui.getState().setZoneCreateMethod(input.method);
    if (input.method !== "reachability") {
      ctx.ui.getState().setZonePreview(null);
    }

    return { ok: true, summary: `Switched the zone create to ${input.method}.` };
  },
};

/**
 * beginOriginPick arms the map to capture the next click as the reachability
 * origin. It refuses while any authoring engine is armed, exactly as the segment
 * split pick does: the cursor lock, the base-map block and the pointer tooltip
 * are NOT reference-counted, so a pick layered over a live reshape would paint a
 * second tooltip and drop the reshape's cursor lock when it tore down.
 *
 * agentHidden: it opens a surface that waits for a human click, which an agent
 * run has no way to satisfy; a co-pilot sets an origin by passing coordinates to
 * editPropose instead.
 */
export const beginOriginPick: StudioToolDefinition<"studio.zone.beginOriginPick"> = {
  agentHidden: true,
  handler: (ctx) => {
    if (selectActiveEditEngine(ctx.ui.getState()) !== null) {
      return {
        code: "edit-in-progress",
        error: "another edit is already armed: finish or cancel it before picking a point",
        ok: false,
      };
    }

    ctx.ui.getState().setZoneOriginPicking(true);

    return { ok: true, summary: "Waiting for a click to set the reachability origin." };
  },
};

/**
 * cancelOriginPick disarms the origin pick without placing a point, leaving any
 * previously placed origin as it was. Escape drives it from the picking hook.
 * agentHidden for the same reason as its arming twin.
 */
export const cancelOriginPick: StudioToolDefinition<"studio.zone.cancelOriginPick"> = {
  agentHidden: true,
  handler: (ctx) => {
    ctx.ui.getState().setZoneOriginPicking(false);

    return { ok: true, summary: "Cancelled the reachability origin pick." };
  },
};

/**
 * setOrigin writes the point a reachability create measures from. The store setter also clears
 * the picking flag, which makes the pick one-shot: the click that places the point is the same
 * event that disarms the cursor, the tooltip and the pick engine, so no explicit stop call is
 * needed. agentHidden: it is the picking hook's own resolve seam.
 */
export const setOrigin: StudioToolDefinition<"studio.zone.setOrigin"> = {
  agentHidden: true,
  handler: (ctx, input) => {
    ctx.ui.getState().setZoneCreateOrigin(input.lngLat);

    return { ok: true, summary: "Set the reachability origin." };
  },
};

/**
 * rangeTypeToData maps the zone source's `time`/`distance` measure onto the
 * Data-API isochrones enum (`TIME`/`DISTANCE`, SCREAMING per the SDL). The wire
 * ZoneSource stores the lowercase form; the isochrones query wants the enum, so
 * the reachability preview converts it here at the one call site.
 */
const rangeTypeToData = (
  rangeType: z.infer<
    (typeof studioToolContracts)["studio.zone.reachabilityPreview"]["input"]
  >["rangeType"],
): DataSchema.RangeType => (rangeType === "time" ? "TIME" : "DISTANCE");

/**
 * invalidateZoneMembership evicts the caches a zone-collection membership change reshapes:
 * every collection listing, since each serves the collection's counts and the picker of where
 * the zone is filed among them, the collection's record and its zones, and the collection's
 * tile SPECIFICATION.
 *
 * The specification is not a listing: it is the collection's render-layer set, so a
 * zone entering or leaving the folder changes exactly what the embed and share
 * surfaces draw. Left warm, a zone filed into a shared collection stays invisible on
 * every map rendered from it.
 *
 * It never rejects. The membership has landed by the time the cache is told, and a cache that
 * fails to evict says nothing about that write: reported as the verb's failure, it would have
 * the picker offer the same change again over a membership the server already holds.
 */
const invalidateZoneMembership = async (
  ctx: StudioToolContext,
  collectionId: string,
): Promise<void> => {
  if (!ctx.api) {
    return;
  }

  try {
    await ctx.api.cache.invalidate(
      { kind: "collections" },
      { id: collectionId, kind: "collection" },
      { id: collectionId, kind: "collectionZones" },
      { id: collectionId, kind: "collectionSpecification" },
    );
  } catch {
    // The membership is written. Every entry is read again by whatever reads it next.
  }

  // The membership moved the collection's version, which a later update of it is made
  // conditional on: a record the studio holds is read again.
  await refreshHeldCollection(ctx.api.client, ctx.api.cache, collectionId);
};

/**
 * savedZoneOrganization finds the organization a saved zone belongs to from what the session
 * already holds: the zone bound to the panel when it is this one, then the zone's cached record.
 * It never fetches. `undefined` is UNKNOWN, and `null` a personal zone, as the API spells one.
 */
export const savedZoneOrganization = (
  ctx: StudioToolContext,
  zoneId: string,
): string | null | undefined => {
  const active = ctx.ui.getState().activeZone;
  if (active?.id === zoneId) {
    return active.organization_id;
  }

  return ctx.api?.cache.get({ id: zoneId, kind: "zone" })?.organization_id;
};

/**
 * refuseZoneScope refuses a write of a zone into the scope `organizationId` names, before
 * anything is written ({@link requireWritableScope}): the personal space holds no zone, and an
 * organization whose agreement does not include Map Studio takes none. An UNKNOWN organization
 * (`undefined`) is no refusal: it is a saved zone the session holds no record of, or a create
 * whose form has not named one yet, and the write that follows answers for it.
 */
const refuseZoneScope = (
  ctx: StudioToolContext,
  organizationId: string | null | undefined,
): ToolFailure | null =>
  organizationId === undefined ? null : requireWritableScope(ctx, "zone", organizationId);

/**
 * createZone persists a new zone, writing through to the server. The whole geometry is sent as
 * the drawn Feature (no flatten or build step: zone geometry is a plain RFC-7946 Feature). The
 * name is required and the description optional: an empty one is omitted, which creates the
 * zone without one. A name another zone of the organization already carries fails with the
 * API's 409, which the bus reports as `conflict`. On success it sets the created zone active so
 * the panel rebinds to the saved entity, and returns the new id in data so a caller can route
 * or chain a collection add. It is the persist a caller sends with a geometry or a source
 * already in hand: a reachability form's Save, a host, or an agent that needs no confirmation
 * of the shape (`studio.zone.editPropose` is the agent's path to a draft a person confirms).
 * Persisting, so it needs the api seam.
 *
 * While any edit is armed it answers `edit-in-progress` and sends nothing: see
 * {@link refuseCreateOverEdit}. A scope that takes no zone is refused before anything is sent
 * ({@link requireWritableScope}): a create naming no organization is the reader's own space,
 * which holds none.
 *
 * The panel is bound and opened only for a reader who stayed where they were: the surface, the
 * bound zone, the create and the armed session are read as the request leaves and again once it
 * has answered ({@link zoneSurfaceStandsAt}). A reader who closed the zone surface meanwhile, or
 * opened another zone or another create, keeps what they opened: the zone exists, the answer
 * names it and states `opened` false, and it is drawn from its tiles. A zone created while a
 * staged import or suggestion shows is answered the same way: the surface and its draft stay, as
 * only an open asks to leave them.
 *
 * A create the API made and could not answer again is saved, and reconciled as one
 * ({@link savedUnnamed} where nothing names the zone it made): it is never answered as a taken
 * name nor sent again.
 */
export const createZone: StudioToolDefinition<"studio.zone.create"> = {
  handler: async (ctx, input) => {
    if (!ctx.api) {
      return { code: "no-api", error: "create zone: no persistence seam", ok: false };
    }

    const scoped = requireWritableScope(ctx, "zone", input.organizationId);
    if (scoped) {
      return scoped;
    }

    const refused = refuseCreateOverEdit(ctx);
    if (refused) {
      return refused;
    }

    // What the reader is looking at as the request leaves.
    const asked = ctx.ui.getState();

    const created = await createZoneRequest(ctx.api.client, {
      // The schema trimmed it; an empty description is "none", which a create says by
      // leaving the field out.
      description: input.description ? input.description : undefined,
      end_at: input.endAt ?? undefined,
      // Exactly one of geojson/source rides the create (the XOR is enforced above).
      // A hand-drawn zone sends its polygon wrapped in the Feature the wire takes; a
      // computed zone sends its source and NO geojson, so the server computes the
      // authoritative polygon and persists the source for later refresh.
      geojson: input.geojson ? zoneFeature(input.geojson.geometry) : undefined,
      is_private: input.isPrivate,
      level: input.level,
      mode: input.mode,
      name: input.name,
      organization_id: input.organizationId,
      source: input.source,
      start_at: input.startAt ?? undefined,
    });
    if (created === null) {
      // The create surface the zone was saved from closes for a reader who stayed on it: left
      // open, its Save would make the zone a second time. One who moved on keeps what they opened.
      if (showingDraftSurface(ctx.ui.getState()) === null && zoneSurfaceStandsAt(ctx, asked)) {
        returnFromZoneSurface(ctx);
      }

      await settleSavedUnnamed(ctx);

      return {
        data: { failedCollectionIds: [...(input.collectionIds ?? [])], opened: false, zoneId: "" },
        ok: true,
        summary: SAVED_UNNAMED,
      };
    }

    // Decided from the store as it stands now, after the write: a reader who moved on while the
    // request was out is not brought back to the zone surface, and what they opened stays.
    const behindDraft = showingDraftSurface(ctx.ui.getState()) !== null;
    const stayed = !behindDraft && zoneSurfaceStandsAt(ctx, asked);
    if (stayed) {
      const previousZoneId = ctx.ui.getState().activeZone?.id ?? null;
      ctx.ui.getState().setActiveZone(created);
      // Bind the panel to the zone that was just created. Setting the active zone
      // alone leaves it bound to a panel that is not mounted, so the next click on
      // that zone takes the "already bound, re-arm in place" path and arms the draw
      // engine with no panel behind it: an edit cursor the user cannot see the
      // reason for.
      ctx.ui.getState().setOpenContent("zone");
      // Drop any preview the create was configured against: the zone is persisted
      // now and paints from the tiles, so leaving the transient overlay up would
      // double-draw the same shape.
      ctx.ui.getState().setZonePreview(null);
      // A freshly-created zone becomes the edited resource; reset the co-pilot so a prior
      // itinerary's or zone's conversation does not leak in (see maybeResetCopilotOnSwitch).
      maybeResetCopilotOnSwitch(ctx, previousZoneId, created.id);
    }

    // A new zone joins every zone listing. The create has landed, so a cache that fails to mark
    // them fails nothing of it.
    await invalidateLanded(ctx.api.cache, { kind: "zones" });

    // Refetch the zone tiles so the new zone paints at the current camera
    // without a pan/zoom, exactly as the itinerary create/import flow busts the
    // itinerary tiles. The map is idle here (no draw engine armed: this is the
    // direct-persist path, not the editCommit teardown path), so the setTiles
    // bust repaints reliably. A render-free context (no map) is a no-op.
    ctx.map?.refreshZoneTiles();

    // Attach the chosen collections best-effort AFTER the create succeeds: the
    // zone already exists, so a failed attach must not fail or roll back the
    // create. It returns the failed ids, which ride in the result data as a
    // non-fatal signal while the result stays ok:true (mirroring the itinerary
    // create's collection attach).
    const failedCollectionIds = await attachZoneToCollections(
      ctx,
      created.id,
      input.collectionIds ?? [],
    );

    return {
      data: { failedCollectionIds, opened: stayed, zoneId: created.id },
      ok: true,
      summary: stayed
        ? `Created zone “${created.name}”.`
        : behindDraft
          ? `Created zone “${created.name}”. A staged draft shows, so it was not opened.`
          : `Created zone “${created.name}”. The user moved on while it was created, so it was not opened.`,
    };
  },
};

/**
 * SAVED_UNNAMED is the summary of a create the API made and could not answer again, whose zone
 * nothing names ({@link settleSavedUnnamed}).
 */
const SAVED_UNNAMED =
  "Saved the zone. Its answer could not be given again, so the zone listings are read again and it shows once they answer. It is not opened, and it was added to no collection.";

/**
 * settleSavedUnnamed reconciles a create the API made and could not answer again, whose zone
 * nothing names: the write's first answer carried no `Location`, or the zone it named could not
 * be read.
 *
 * The zone is saved, so the verb answers `ok` and the create is never sent again: every zone
 * listing is marked stale and the zone tiles are asked for again, so the zone shows as soon as
 * those answer. With no id, nothing is bound or opened, the answer's `zoneId` is the empty
 * string, and the collections chosen for it are named as not attached. The caller closes the
 * surface it was saved from, so no Save there can make it a second time.
 */
const settleSavedUnnamed = async (ctx: StudioToolContext): Promise<void> => {
  if (ctx.api) {
    await invalidateLanded(ctx.api.cache, { kind: "zones" });
  }

  ctx.map?.refreshZoneTiles();
};

/**
 * zoneSurfaceStandsAt reports whether the reader is still where `asked` found them: the same
 * content open, the same zone bound, the same create, and a zone session armed on the same zone
 * or none.
 *
 * It is what a zone write asks once its request has answered, before it binds or opens anything:
 * `asked` is the store as the request left. The bound zone and the session are each compared by
 * the zone they name: a write of the bound zone replaces the object in its slot, an update's
 * answer or a collaborator's change alike, and every frame of a draw replaces the session's.
 */
const zoneSurfaceStandsAt = (ctx: StudioToolContext, asked: UiState): boolean => {
  const now = ctx.ui.getState();

  return (
    now.openContent === asked.openContent &&
    (now.activeZone?.id ?? null) === (asked.activeZone?.id ?? null) &&
    now.zoneCreateSerial === asked.zoneCreateSerial &&
    (now.zoneEditSession?.zoneId ?? null) === (asked.zoneEditSession?.zoneId ?? null)
  );
};

/**
 * armedDraftOf is the draft of the session armed on `zoneId` as a write leaves, or undefined
 * when no session is armed on that zone. {@link reseedArmedZoneAfterPersist} reads it back.
 */
const armedDraftOf = (ctx: StudioToolContext, zoneId: string): Polygon | null | undefined => {
  const session = ctx.ui.getState().zoneEditSession;

  return session?.zoneId === zoneId ? session.draft : undefined;
};

/**
 * deletedZones names, per UI store, the zones a delete removed: this studio's own
 * `studio.zone.delete`, and a collaborator's as `studio.collab.change.apply` reports it.
 *
 * A write of a zone can be out while the zone is deleted, and its answer lands afterwards with
 * a zone the server no longer holds. Written where the studio holds that zone, it would put the
 * deleted record back in the cache, and a cache that states no `evict` has nothing to compare
 * it with. So a delete writes the id here once the server has confirmed it
 * ({@link recordZoneDeleted}), and {@link storeWrittenZone} writes no answer for one. Keyed
 * weakly by the store, so a studio that is gone keeps nothing alive.
 */
const deletedZones = new WeakMap<object, Set<string>>();

/**
 * recordZoneDeleted writes a zone the server has deleted into the record
 * {@link storeWrittenZone} reads, so the answer of a write that was out when the zone went is
 * written nowhere.
 */
export const recordZoneDeleted = (ctx: Pick<StudioToolContext, "ui">, zoneId: string): void => {
  const deleted = deletedZones.get(ctx.ui) ?? new Set<string>();
  deleted.add(zoneId);
  deletedZones.set(ctx.ui, deleted);
};

/**
 * storeWrittenZone writes a zone a write just answered where the studio holds that zone: its own
 * cache entry, and the panel's slot while the panel still shows it. It answers the zone that
 * stands: the answer, or the newer copy the studio holds, and then it writes neither. It answers
 * null for a zone deleted while the write was out ({@link deletedZones}): nothing of it stands,
 * and nothing is written.
 *
 * Two writes of one zone can be out at once, and a zone's `revision` grows with each. An answer
 * that lands after a newer one is stale: bound, it would show what the newer write replaced, and
 * cached, the next open of the zone would read it. So the answer is compared with both copies
 * before either is written, and one older than the bound zone or than the cached one is dropped.
 * The same revision is no older: a write that changed nothing still answers the zone as it is.
 *
 * The server made a write whose answer is stale all the same, and the newer zone holds what it
 * stored. So a caller draws what its own write changed from the zone answered here, whichever
 * answer landed first: the newer write may have changed nothing the map paints, and then asked
 * for no tiles and reseeded no draft.
 *
 * Every zone listing serves the zone's record, so each is marked stale once a write of the zone
 * lands, whichever answer stands. The write has landed, so a cache that fails to mark them
 * fails nothing ({@link invalidateLanded}), and nothing waits on it.
 */
export const storeWrittenZone = (
  ctx: StudioToolContext,
  cache: StudioCache,
  zone: Zone,
): Zone | null => {
  if (deletedZones.get(ctx.ui)?.has(zone.id)) {
    return null;
  }

  void invalidateLanded(cache, { kind: "zones" });

  const entry = { id: zone.id, kind: "zone" } as const;
  const active = ctx.ui.getState().activeZone;
  const bound = active?.id === zone.id ? active : null;
  const cached = cache.get(entry) ?? null;

  let newer: Zone | null = null;
  for (const held of [bound, cached]) {
    if (held !== null && held.revision > (newer ?? zone).revision) {
      newer = held;
    }
  }

  if (newer !== null) {
    return newer;
  }

  cache.set(entry, zone);
  if (bound !== null) {
    ctx.ui.getState().setActiveZone(zone);
  }

  return zone;
};

/**
 * deletedSinceAnswer is what a write of a zone answers when the zone was deleted while it was
 * out: `ok`, since the server made the write, with `overtaken` true, since the delete came after
 * it and nothing of what it stored is held, shown or drawn.
 */
const deletedSinceAnswer = (written: string): ToolResult<{ overtaken: boolean }> => ({
  data: { overtaken: true },
  ok: true,
  summary: `${written} The zone was deleted since, so nothing of it is shown.`,
});

/**
 * updateZone persists a zone metadata change and, when a reshaped Feature is supplied, a new
 * geometry revision, writing through to the server. Only the fields present in the partial are
 * sent, so a one-field update (a rename, a level change, a new end date) leaves the siblings as
 * the server holds them; a `null` description clears it, and a name another zone of the
 * organization carries fails with `conflict`. On success it evicts the zone's detail cache so a
 * re-open reads the new revision, and refreshes its active slot when the updated zone is the one
 * the panel is bound to. This is the metadata-direct and reshape-persist path; the agent's
 * metadata-only edits (level/description/time) call this directly, while a reshape goes
 * through editPropose, the user's Save, then editCommit. Persisting, so it needs the api seam.
 *
 * This is the metadata-direct PUT: it takes its geojson reshape from the caller's input. The
 * reshape-from-live-draft path is {@link zoneEditCommit}, which reads the geometry off the map's
 * draw engine before persisting. The two stay separate on purpose (one is fed a Feature, the
 * other harvests the draft): do not "unify" them into one persist.
 *
 * A zone a collaborator holds is refused with `collab-locked` and nothing is sent, as the chain
 * verbs refuse a segment a collaborator holds ({@link guardCollabLock}): a write beside a
 * collaborator's armed reshape would be overwritten by their save, or overwrite it. The reader's
 * own lock is no refusal, so a form saves beside its own reshape.
 *
 * The answer's `overtaken` says whether a newer write of the zone answered first
 * ({@link storeWrittenZone}).
 *
 * A zone whose scope takes no zone, a personal one or one of an organization whose agreement does
 * not include Map Studio, is refused before anything is sent ({@link refuseZoneScope}), as the
 * session knows its organization: it stays readable and deletable.
 */
export const updateZone: StudioToolDefinition<"studio.zone.update"> = {
  handler: async (ctx, input) => {
    const locked = guardCollabLock(ctx, "zone", input.zoneId);
    if (locked) {
      return locked;
    }

    const scoped = refuseZoneScope(ctx, savedZoneOrganization(ctx, input.zoneId));
    if (scoped) {
      return scoped;
    }

    if (!ctx.api) {
      return { code: "no-api", error: "update zone: no persistence seam", ok: false };
    }

    const { description, endAt, geojson, isPrivate, level, name, source, startAt, zoneId } = input;
    // The armed draft as the write leaves, which tells a reshape recorded meanwhile from it.
    const sentDraft = armedDraftOf(ctx, zoneId);
    // Each member of the metadata partial (name, description, level, start/end bounds) reaches
    // its wire name as given, preserving the null-vs-undefined distinction: a present null
    // CLEARS a description or a bound (JSON.stringify serializes it as `null`), an omitted
    // field stays undefined and is dropped (carried forward). A `?? undefined` on those would
    // collapse a user's clear into an omission, so the server would keep the old value.
    const updated = await updateZoneRequest(ctx.api.client, zoneId, {
      description,
      end_at: endAt,
      geojson: geojson ? zoneFeature(geojson.geometry) : undefined,
      is_private: isPrivate,
      level,
      name,
      // A present source recomputes the geometry; undefined AND null both carry
      // the source forward (the server treats null as absent): only a geojson reshape
      // detaches it. Mutually exclusive with geojson (enforced above).
      source,
      start_at: startAt,
    });

    // A newer write of this zone may have answered first. Its zone is then the one cached and
    // bound, and it holds what this write stored, so what follows draws from the zone that stands.
    const stands = storeWrittenZone(ctx, ctx.api.cache, updated);

    // The published read takes the zone's privacy from the draft at once, so a privacy change
    // moves what the public is served even though nothing was published. Only that entry is
    // named: the draft's key is a prefix of it, and naming the draft would also drop the answer
    // just written there. The write has landed, whichever answer stands, so a cache that fails
    // to mark it fails nothing.
    if (isPrivate !== undefined) {
      void invalidateLanded(ctx.api.cache, { id: zoneId, kind: "zone", surface: "published" });
    }

    if (stands === null) {
      return deletedSinceAnswer(`Updated zone ${zoneId}.`);
    }

    const overtaken = stands !== updated;

    // A geometry change (a source recompute or a geojson reshape) or a severity
    // (level) change both alter what the persisted zone tile paints (its shape or
    // its color), so bust the zone tile source, exactly as studio.zone.recompute
    // does, for the unarmed / after-teardown case. An explicit `source: null` is a
    // carry-forward ("no change", the wire treats null as absent), NOT a recompute,
    // so it does not count as a geometry change. A metadata-only update that touches
    // neither (a description, a date-window edit, or a carry-forward source) renders
    // identically and skips the bust to avoid needless churn.
    const geometryChanged = source != null || geojson !== undefined;
    if (geometryChanged || level !== undefined) {
      ctx.map?.refreshZoneTiles();
    }

    // A zone opens straight into edit mode, so the busted tile stays hidden behind
    // the edit exclusion until teardown: mirror the change onto the LIVE armed
    // draft so it shows at once. A geometry change re-seeds the drawn shape; a
    // level change recolors through the session level, the SAME seam
    // studio.zone.setLevel drives (the zone editing hook reacts and restyles the
    // draft), NEVER a geometry reseed, which would clobber an in-progress reshape.
    // reseedArmedZoneAfterPersist self-guards on this zone; the recolor guards here.
    if (geometryChanged) {
      reseedArmedZoneAfterPersist(ctx, stands, sentDraft);
    }

    if (level !== undefined && ctx.ui.getState().zoneEditSession?.zoneId === zoneId) {
      // An overtaken write's severity may have been replaced by the newer one's.
      ctx.ui.getState().setZoneEditLevel(overtaken ? stands.level : level);
    }

    return {
      data: { overtaken },
      ok: true,
      summary: overtaken
        ? `Updated zone ${zoneId}. A newer write of it answered first.`
        : `Updated zone ${zoneId}.`,
    };
  },
};

/**
 * recomputeZone refreshes a COMPUTED zone's geometry from its stored reachability query. It
 * resolves the target (the explicit zoneId, else the active zone the panel is bound to), reads
 * its `source`, and:
 * - a HAND-DRAWN zone (source null) has no query to recompute, so it returns a
 *   structured `invalid-input` failure with a plain-language reason;
 * - a COMPUTED zone re-sends the stored source through the update PUT, so the server
 *   regenerates the authoritative polygon (no dedicated recompute endpoint exists: a refresh
 *   IS a PUT of the stored source), then it evicts the zone's detail cache, rebinds the active
 *   slot when the recomputed zone is the open one, busts the zone tiles, and re-seeds the armed
 *   TerraDraw draft so the new shape paints live (a zone opens into edit mode, so the busted
 *   tile alone stays hidden behind the edit exclusion until a close and reopen).
 *
 * It regenerates parameters the user already approved (the reachability query is unchanged:
 * only the world it measures may have changed), so it does NOT set requiresConfirmation.
 * Agent-VISIBLE: a co-pilot can refresh a stale reachability zone. Persisting, so it needs the
 * api seam.
 *
 * A zone a collaborator holds is refused with `collab-locked` before anything is read or sent,
 * as {@link updateZone} refuses it, and a zone whose scope takes no zone once its record is read
 * ({@link refuseZoneScope}). The answer's `overtaken` says whether a newer write of the zone
 * answered first, as an update's does.
 */
export const recomputeZone: StudioToolDefinition<"studio.zone.recompute"> = {
  handler: async (ctx, input) => {
    if (!ctx.api) {
      return { code: "no-api", error: "recompute zone: no persistence seam", ok: false };
    }

    // Resolve the target: an explicit id, else the zone the panel is bound to.
    const zoneId = input.zoneId ?? ctx.ui.getState().activeZone?.id ?? null;
    if (!zoneId) {
      return {
        code: "invalid-input",
        error: "recompute zone: no zone is named and none is open, so pass a zoneId",
        ok: false,
      };
    }

    const locked = guardCollabLock(ctx, "zone", zoneId);
    if (locked) {
      return locked;
    }

    // Read the source off the canonical zone: the open slot when it is the target
    // (already the full Zone), else a fetch (an explicit id need not be the open one).
    const activeZone = ctx.ui.getState().activeZone;
    const zone = activeZone?.id === zoneId ? activeZone : await fetchZone(ctx.api.client, zoneId);

    const scoped = refuseZoneScope(ctx, zone.organization_id);
    if (scoped) {
      return scoped;
    }

    const source = zone.source;
    if (!source) {
      return {
        code: "invalid-input",
        error: "this zone was drawn by hand: it has no reachability query to recompute",
        ok: false,
      };
    }

    // The armed draft as the write leaves, which tells a reshape recorded meanwhile from it.
    const sentDraft = armedDraftOf(ctx, zoneId);

    // Re-send the stored source: the server recomputes the polygon and returns the
    // refreshed zone. No recompute endpoint exists: a refresh is a PUT of the source.
    const updated = await updateZoneRequest(ctx.api.client, zoneId, { source });
    // A newer write of this zone may have answered first. What it stored is then what the studio
    // holds, the recomputed shape included, so what follows draws from the zone that stands.
    const stands = storeWrittenZone(ctx, ctx.api.cache, updated);
    if (stands === null) {
      return deletedSinceAnswer(`Recomputed zone ${zoneId} from its reachability query.`);
    }

    const overtaken = stands !== updated;

    // The recompute changes the geometry, so bust the zone tiles (unlike a
    // metadata-only update): the new shape paints at the current camera without a
    // pan/zoom, the same post-mutation refresh the create/delete paths run. A
    // render-free context (no map) is a no-op.
    ctx.map?.refreshZoneTiles();

    // A zone opens into edit mode, so the recomputed shape must also re-seed the
    // armed TerraDraw draft, or the busted tile stays hidden behind the edit
    // exclusion and the user sees the change only after a close/reopen. A no-op
    // when this zone is not the open one.
    reseedArmedZoneAfterPersist(ctx, stands, sentDraft);

    return {
      data: { overtaken },
      ok: true,
      summary: overtaken
        ? `Recomputed zone ${zoneId} from its reachability query. A newer write of it answered first.`
        : `Recomputed zone ${zoneId} from its reachability query.`,
    };
  },
};

/**
 * reachabilityPreview computes the reachability bands the zone panel paints on
 * the map while the user configures a computed zone, WITHOUT persisting anything.
 * It maps the activity to the Data-API enum, computes the isochrones in one call
 * (the query returns one polygon per range value), and writes the band polygons,
 * the origin and the level onto the zonePreview slot the preview-sync hook reads.
 * An empty `ranges` clears the slot (the panel's close/teardown path), so no
 * request fires.
 *
 * It SHORT-CIRCUITS when the shape inputs are unchanged. Every isochrones call is an upstream
 * computation, and the panel is a live form: recoloring a band by severity, or re-picking the
 * value it already holds, must not spend an upstream call to repaint something the client
 * already has. The identity is {@link zonePreviewQueryKey}, which covers only what changes the SHAPE,
 * so a level or origin-only redraw updates the slot in place and returns without a request.
 *
 * It is a Data API READ that paints a transient overlay: nothing persists. agentHidden: it is
 * the panel's own preview seam, not an agent action (a co-pilot proposes a computed zone
 * through editPropose, which paints its own live draft).
 *
 * An answer writes the slot only while it is the one awaited. The request takes a serial from
 * the store as it leaves (`beginZonePreviewRequest`) and the bands are written only if the store
 * still reads that serial when they land. A later preview, a repaint and a clear each move it,
 * so a slow answer never replaces a newer preview and never repaints bands a clear took away.
 * Such an answer is dropped with `ok: true`: its request did what it was asked.
 */
export const reachabilityPreview: StudioToolDefinition<"studio.zone.reachabilityPreview"> = {
  agentHidden: true,
  handler: async (ctx, input) => {
    // An empty band set is the clear signal: drop the overlay and skip the request.
    if (input.ranges.length === 0) {
      ctx.ui.getState().setZonePreview(null);

      return { ok: true, summary: "Cleared the reachability preview." };
    }

    const queryKey = zonePreviewQueryKey(input);
    const current = ctx.ui.getState().zonePreview;

    // Same shape, different paint: reuse the bands already on the slot. This is
    // what keeps a severity recolor off the network: the bands are identical, so
    // re-requesting them would spend an upstream call to receive what we hold.
    if (current !== null && current.queryKey === queryKey) {
      ctx.ui.getState().setZonePreview({
        ...current,
        // The activity rides along with the paint, not the bands: it is folded into
        // the query key, so a matching key means the same activity. Carrying it
        // explicitly is what keeps the slot self-describing for the origin marker.
        activity: input.activity,
        level: input.level,
        origin: input.location,
      });

      return {
        data: { count: current.bands.length },
        ok: true,
        summary: "Repainted the reachability preview from the current bands.",
      };
    }

    const resolved = requireData(ctx);
    if ("ok" in resolved) {
      return resolved;
    }

    // The question is numbered as it leaves, and its answer is written only while the store
    // still reads the number: a later question, a write and a clear each move it.
    const asked = ctx.ui.getState().beginZonePreviewRequest();

    try {
      // Nothing names the studio here: the session token the client carries is what the API
      // records the preview under.
      const result = await resolved.client.data.isochrones({
        activity: toDataActivity(input.activity),
        // A single origin; spread the tuple to a fresh mutable pair the query takes.
        locations: [[...input.location]],
        range: input.ranges,
        rangeType: rangeTypeToData(input.rangeType),
        speed: input.speed,
      });

      // Each isochrone is one preview band: its polygon and its range value. The Data API
      // types the geometry as any GeoJSON geometry, so its shape is read before it is drawn.
      const bands: ZonePreviewBand[] = [];
      for (const iso of result.isochrones) {
        if (!isPolygonGeometry(iso.geometry)) {
          return {
            code: "internal",
            error: `reachability preview: the band at ${iso.value} is no polygon`,
            ok: false,
          };
        }

        bands.push({ geometry: iso.geometry, value: iso.value });
      }

      if (ctx.ui.getState().zonePreviewSerial !== asked) {
        return {
          ok: true,
          summary: "Dropped a reachability preview that a later one, or a clear, superseded.",
        };
      }

      ctx.ui.getState().setZonePreview({
        activity: input.activity,
        bands,
        level: input.level,
        origin: input.location,
        queryKey,
      });

      return {
        data: { count: bands.length },
        ok: true,
        summary: `Previewed ${bands.length} reachability band${bands.length === 1 ? "" : "s"}.`,
      };
    } catch (error) {
      const failure = failureFromThrown(error);

      // The upstream sentence rides as `detail`, the slot for a message the server already
      // wrote in the reader's language, and the thrown sentence stands in where the throw
      // carried none. It matters here more than elsewhere: no routable way near the origin, and
      // an activity that cannot be routed, are each fixed by changing one field, and the copy
      // of a code can only say that some details are invalid.
      return { ...failure, detail: failure.detail ?? failure.error };
    }
  },
};

/**
 * deleteZone permanently deletes a zone. It is destructive, so it sets `requiresConfirmation`:
 * the bus prompts through `ctx.confirm` before the handler runs, as it does for the itinerary,
 * segment and waypoint deletes.
 *
 * Everything it decides from the store it decides before its request. When the deleted zone is
 * the one the zone surface shows, the surface is closed as its own back closes it
 * ({@link returnFromZoneSurface}), and the band preview is dropped, both at once. The surface
 * shows the zone its slot names, or the one the armed zone session names when the slot names
 * none, which is a proposal's reshape: that session ends with its engine and its lock. The
 * reader lands on what the surface was opened over: the itinerary they were editing, whose slot
 * and URL key are left as they are, or the list where there is none. A session armed on the
 * zone under another surface is torn down where it is, and a slot that outlived its surface is
 * cleared, with nothing else closed. Nothing is read before the request
 * and acted on after it, so whatever the reader opens while the request is out stays open. A
 * request that fails leaves the surface closed, with the zone still there to open again. Once
 * the zone is deleted its id is recorded ({@link recordZoneDeleted}), its own cache entry is
 * removed where the cache states an `evict` ({@link evictResources}), the zone tiles are asked
 * for again, so it disappears at the current zoom, and its entry, every zone listing, every
 * collection listing and every collection's zones are marked stale ({@link invalidateLanded}),
 * which is all a cache with no `evict` is told. A
 * cache that throws as it evicts or as it marks an entry stale fails none of it: the delete is
 * made, and it is answered `ok`. Persisting, so it needs the api seam.
 *
 * A zone a collaborator holds is refused with `collab-locked`, as {@link updateZone} refuses it.
 * The refusal is the tool's `precondition`, so the reader is not asked to confirm a delete that
 * cannot run, and the handler reads the lock again, since one may land while they are asked.
 */
export const deleteZone: StudioToolDefinition<"studio.zone.delete"> = {
  // Deleting a whole zone is high-stakes, so it gates behind an "I understand…"
  // acknowledge and carries its own title/body/confirm copy for the shared confirm
  // dialog ("Delete zone" rather than the generic prompt).
  confirmation: {
    acknowledgeLabel: "confirm.deleteZoneAcknowledge",
    confirmLabel: "confirm.delete",
    descriptionLabel: "confirm.deleteZone.body",
    titleLabel: "confirm.deleteZone.title",
  },
  handler: async (ctx, input) => {
    // Read again: a collaborator may have taken the zone while the reader was asked.
    const locked = guardCollabLock(ctx, "zone", input.zoneId);
    if (locked) {
      return locked;
    }

    if (!ctx.api) {
      return { code: "no-api", error: "delete zone: no persistence seam", ok: false };
    }

    // Deleting the open zone closes its surface, since its panel has nothing left to edit, which
    // also ends an armed reshape. The itinerary the surface was opened over is left open, so the
    // reader lands back on it, and on the list where there is none. Deleting another zone leaves
    // the view as it is. Read and acted on here, before the first await: nothing is read now and
    // acted on later, so nothing the reader opens while the request is out is closed by it.
    const ui = ctx.ui.getState();
    const isBound = ui.activeZone?.id === input.zoneId;
    const isArmed = ui.zoneEditSession?.zoneId === input.zoneId;
    // The zone the surface shows: the one its slot names, or the armed session's when the slot
    // names none, which is a proposal's reshape.
    const isShown =
      ui.openContent === "zone" &&
      (ui.activeZone?.id ?? ui.zoneEditSession?.zoneId) === input.zoneId;

    if (isShown) {
      returnFromZoneSurface(ctx);
    } else {
      if (isArmed) {
        // One authoring session is armed at a time, so the one torn down is the zone's.
        teardownActiveEditSession(ctx);
      }

      if (isBound) {
        ctx.ui.getState().setActiveZone(null);
      }
    }

    // The band preview goes with the zone whether or not it was the open one. The tiles hold a
    // zone's fill and its points and no line, so the contour rings and the origin marker of a
    // reachability zone are the preview overlay alone, which the tiles' refresh cannot reach.
    // Dropped before the request for the same reason as the leave: a preview the reader asks
    // for while the request is out is theirs.
    ctx.ui.getState().setZonePreview(null);

    await deleteZoneRequest(ctx.api.client, input.zoneId);

    // The server has confirmed the delete: from here the answer of a write of this zone that
    // was out is written nowhere, whatever the cache still holds for it.
    recordZoneDeleted(ctx, input.zoneId);

    // No read will replace the zone's own entry: a cache that can remove it does, so no later
    // read answers a zone that is gone. A cache that fails to remove it changes nothing here,
    // since the eviction holds its own fault.
    evictResources(ctx.api.cache, { id: input.zoneId, kind: "zone" });

    // The zone is gone from the tiles the server answers now, so asking for them again clears
    // it at the current zoom. A context with no map has nothing to refresh.
    ctx.map?.refreshZoneTiles();

    // The zone's own entry, every zone listing, every collection listing and every collection's
    // zones are marked stale, as a collaborator's delete of it marks them: the collections that
    // held it count one fewer, and every collection listing serves those counts, as an
    // itinerary's delete marks them. A cache that states no `evict` is told through this alone.
    // The delete has landed, so a cache that fails here fails nothing.
    await invalidateLanded(
      ctx.api.cache,
      { id: input.zoneId, kind: "zone" },
      { kind: "zones" },
      { kind: "collections" },
      { kind: "collectionZones" },
    );

    return { ok: true, summary: `Deleted zone ${input.zoneId}.` };
  },
  precondition: (ctx, input) => guardCollabLock(ctx, "zone", input.zoneId),
  requiresConfirmation: true,
};

/**
 * zoneEditBegin opens the store's zone edit session: the single record the map seam and the
 * zone editing hook both read to arm the TerraDraw zone engine and surface the in-flight draft.
 * It enforces mutual exclusion across families: a dispatch while another session (segment,
 * waypoint, OR zone) is armed returns `edit-in-progress` and the store stays untouched. On
 * accept it is a pure store write: the zone editing hook drives beginZoneEdit on the map from
 * the resulting session, so the engine-arming layer stays inside the map abstraction and the
 * tool never races a not-yet-mounted map. This is the panel-driven entry point (an empty draft
 * on create, a seeded shape on edit); the agent's geometry proposal uses editPropose.
 *
 * Editing. It also mounts the zone panel. Arming a draw engine without the surface that
 * explains it leaves the user with a changed cursor and no way to read why, which is what a
 * click on a zone bound by a create produces without this. A caller that already opened the
 * surface is unaffected: the slot is idempotent.
 *
 * A scope that takes no zone is refused before anything is armed or locked
 * ({@link refuseZoneScope}): the organization a create names, and a saved zone's own.
 */
export const zoneEditBegin: StudioToolDefinition<"studio.zone.editBegin"> = {
  handler: async (ctx, input) => {
    const scoped = refuseZoneScope(
      ctx,
      input.intent === "create" ? input.organizationId : savedZoneOrganization(ctx, input.zoneId),
    );
    if (scoped) {
      return scoped;
    }

    // The gate, then the collaboration lock, then the gate again. A zone edit stays armed
    // across a commit, so the lock is held for the session's life and released on cancel or on
    // the teardown of a leave, never on commit. A context with no collaboration seam takes
    // none.
    const refused = await lockZoneForEdit(ctx, input.zoneId);
    if (refused) {
      return refused;
    }

    ctx.ui.getState().beginZoneEdit({
      intent: input.intent,
      level: input.level,
      mode: input.mode,
      organizationId: input.organizationId ?? null,
      seedGeometry: input.seedGeometry,
      zoneId: input.zoneId,
    });
    ctx.ui.getState().setOpenContent("zone");

    return { ok: true, summary: `Started editing zone ${input.zoneId}.` };
  },
};

/**
 * zoneSetLevel changes the severity level on the active zone edit session. It is a pure store
 * write: the zone editing hook reacts to the session level change and recolors the live draft
 * through setZoneDraftStyle, so the engine recolor stays inside the map abstraction. A no-op
 * against no open session (the store setter guards it). It is the panel's severity-picker seam,
 * the parallel of the segment recolor; on a SAVED zone the committed level is persisted through
 * the editCommit (a reshape) or studio.zone.update (metadata-only).
 */
export const zoneSetLevel: StudioToolDefinition<"studio.zone.setLevel"> = {
  handler: (ctx, input) => {
    ctx.ui.getState().setZoneEditLevel(input.level);

    return { ok: true, summary: `Set the zone severity to ${input.level}.` };
  },
};

/**
 * lockZoneForEdit runs what every entry into a zone's edit session runs before it arms: the
 * one-edit-at-a-time gate, then the zone's collaboration lock, then the gate again. It answers
 * the refusal, or null when the session is the caller's to arm.
 *
 * The lock is awaited, so the gate's first answer is stale by the time it is granted: an edit
 * begun meanwhile would be replaced by the session about to open. Asked again, the gate refuses
 * it, and the lock just taken is given back, since no session will hold it. The second read is
 * {@link guardEditBeginUnderLock}, the one the segment and the waypoint begins make.
 */
const lockZoneForEdit = async (
  ctx: StudioToolContext,
  zoneId: string,
): Promise<ToolFailure | null> => {
  const blocked = guardEditBegin(ctx.ui.getState(), { kind: "zone", zoneId });
  if (blocked) {
    return blocked;
  }

  const locked = await acquireCollabLock(ctx, "zone", zoneId);
  if (locked) {
    return locked;
  }

  return guardEditBeginUnderLock(ctx, { kind: "zone", zoneId });
};

/** polygonOf is a saved zone's shape when it is a Polygon, and null for a point or no zone. */
const polygonOf = (zone: Zone | null): Polygon | null => {
  const geometry = zone?.geojson.geometry;

  return geometry?.type === "Polygon" ? geometry : null;
};

/**
 * ProposeGeometry is one resolved proposal geometry: the Polygon to seed the draft
 * and the zone mode it authors under. A Feature branch always carries a Polygon, so
 * it authors the generic "polygon" mode (a parametric circle/sector/sensor goes
 * through its own branch and fixes its own mode).
 */
interface ProposeGeometry {
  geometry: Polygon;
  mode: ZoneMode;
}

/**
 * resolveProposeGeometry turns a discriminated proposal-geometry input into the seed geometry
 * and the zone mode it implies. The parametric branches build a Polygon through the shared
 * geometry rules (the same shapes the TerraDraw circle, sector and sensor modes draw), so the
 * agent passes a spec rather than coordinates; the feature branch passes its geometry through
 * and derives the mode from its kind. Pure (no I/O and no store writes), so the handler can
 * resolve it before guarding the edit lock.
 */
const resolveProposeGeometry = (
  input: z.infer<(typeof studioToolContracts)["studio.zone.editPropose"]["input"]>["geometry"],
): ProposeGeometry => {
  switch (input.kind) {
    case "circle":
      return { geometry: zoneCircleGeometry(input.circle), mode: "circle" };
    case "sector":
      return { geometry: zoneSectorGeometry(input.sector), mode: "sector" };
    case "sensor":
      return { geometry: zoneSensorGeometry(input.sensor), mode: "sensor" };
    default:
      return { geometry: input.feature.geometry, mode: "polygon" };
  }
};

/**
 * zoneEditPropose is the agent's hand-off of a zone: it persists nothing, and fills a live,
 * editable draft with the proposed shape, name, severity and organization for the user to adjust
 * and to save or cancel themselves. A geometry an agent changes is always confirmed by a person.
 *
 * The id decides what the proposal is:
 *
 * - **A reshape**, when it names the zone the panel is bound to, or the saved zone a reshape is
 *   already armed on. The zone stays bound, its name and organization stay its own, and the
 *   session is an `edit` whose baseline is the shape the zone is saved with, so the proposal reads
 *   unsaved and the user's Save updates that zone.
 * - **A new zone**, under any other id. The panel's zone is unbound and the draft is a `create`.
 *   The id of a saved zone that is not open is one of these, since nothing here reads whether an
 *   id is saved: the tool's description sends its caller to `studio.zone.openForEdit` first.
 *
 * **The proposal fills every field as one step, and the reader undoes it.** Over a draft armed on
 * its zone, a create or a reshape, an earlier proposal's or the reader's own, the proposal is one
 * more step of that edit's history (`pushZoneDraft`, with its shape, mode, source, severity, name
 * and organization) and is written onto the map's editing feature: one undo returns the shape and
 * every field beside it to what stood before. A proposal of a new zone over a create with nothing
 * drawn, the create surface open with no draft armed or a draw armed with no shape in it, opens
 * the draft on the reader's own fields, the severity they picked (`zoneCreatePickedLevel`, or the
 * armed draw's) and the name and organization their form shows, and lands on it as one step: the
 * map cannot drop a shape, so its undo keeps the shape and gives back what the reader had set.
 * The step is drawn in the mode its proposal came as, which the session takes with it, so a
 * create is saved under the mode of the shape that is saved and an undo restores the mode of the
 * shape it lands on. A proposal of a new zone over a reachability create switches it to a drawn
 * one and clears the band preview, since the draft now holds the shape and the query it came
 * from rides the session.
 *
 * With no create open the proposal starts one of its own (`resetZoneCreate`), which inherits
 * nothing from the last, and opens its draft. So does a reshape of a bound zone no draft is armed
 * on, a computed zone or one saved as a point, and of an edit armed with no shape, which keeps
 * the saved shape that edit compares against. None of them has a step to undo: the reader
 * cancels it.
 *
 * The answer's `stepped` says whether the proposal landed as a step.
 *
 * It resolves the discriminated geometry first (a circle, a sector or a sensor built by the
 * shared geometry rules, or the caller's Feature as it is), which states the mode the shape is
 * drawn in. It refuses, through {@link guardEditBegin}, while another engine is armed, and it
 * takes the zone's collaboration lock before arming, as `studio.zone.editBegin` does: a zone a
 * peer holds answers `collab-locked`, and the lock is held for the session's life. The gate is
 * asked again once the lock is granted, since an edit may have begun while it was awaited.
 */
export const zoneEditPropose: StudioToolDefinition<"studio.zone.editPropose"> = {
  handler: async (ctx, input) => {
    const resolved = resolveProposeGeometry(input.geometry);

    // The scope is read before the lock is asked for, as the reshape it proposes stands: a saved
    // zone's own, or the organization a new zone's proposal or its armed draw names.
    const before = ctx.ui.getState();
    const armedBefore =
      before.zoneEditSession?.zoneId === input.zoneId ? before.zoneEditSession : null;
    const reshaping = before.activeZone?.id === input.zoneId || armedBefore?.intent === "edit";
    const scoped = refuseZoneScope(
      ctx,
      reshaping
        ? savedZoneOrganization(ctx, input.zoneId)
        : (input.organizationId ?? armedBefore?.organizationId ?? undefined),
    );
    if (scoped) {
      return scoped;
    }

    const refused = await lockZoneForEdit(ctx, input.zoneId);
    if (refused) {
      return refused;
    }

    const state = ctx.ui.getState();
    // The session armed on this zone, which the gate admits a proposal onto: the co-pilot
    // iterating on its own proposal, a draw the reader began, or a reshape the reader opened.
    const armed = state.zoneEditSession?.zoneId === input.zoneId ? state.zoneEditSession : null;
    const boundZone = state.activeZone?.id === input.zoneId ? state.activeZone : null;
    const reshapes = boundZone !== null || armed?.intent === "edit";
    // The create surface a proposal of a new zone joins when no draft is armed on its zone: the
    // surface showing with no zone bound. Read before the surface is opened below.
    const joins =
      !reshapes && armed === null && state.openContent === "zone" && state.activeZone === null;
    // What the proposal fills beside the shape. A saved zone's name and organization are its own;
    // a create keeps the ones already on its draft where the proposal states none.
    const filled = {
      level: input.level,
      mode: resolved.mode,
      name: reshapes ? null : (input.name ?? armed?.name ?? null),
      organizationId: reshapes ? null : (input.organizationId ?? armed?.organizationId ?? null),
      source: input.source ?? null,
    };

    state.setOpenContent("zone");
    // No navigation: the zone surface renders over an open itinerary, and the detail keys left
    // in the url are what a close of the surface falls back to.
    if (!reshapes) {
      state.setActiveZone(null);
      // A create the proposal fills is drawn: the draft holds the shape, and the query it came
      // from rides the session. A reachability create switches over, and its bands leave the map.
      if (state.zoneCreateMethod === "reachability") {
        state.setZoneCreateMethod("draw");
        state.setZonePreview(null);
      }
    }

    // Whether the proposal landed as a step of a draft its reader had, which an undo takes back.
    let stepped = true;
    if (armed !== null && armed.draft !== null) {
      // The draft stays the one its reader has, with its history and its baseline, and the
      // proposal is one more step of it. The armed engine is handed the shape at once, as a
      // programmatic write that records no history of its own; where the step moved the
      // session's mode, a map binding then arms the engine again under that mode, from the draft.
      state.pushZoneDraft(resolved.geometry, filled);
      ctx.map?.applyZoneDraft(resolved.geometry);
    } else if (reshapes) {
      // A bound zone no draft is armed on, or an edit armed with no shape. The baseline is the
      // one the armed edit already compares against, and otherwise the shape the zone is saved
      // with, which a zone saved as a point has none of. Nothing stood before the shape, so there
      // is no step to undo.
      stepped = false;
      const baseline = armed === null ? polygonOf(boundZone) : armed.savedGeometry;
      state.beginZoneEdit({
        intent: "edit",
        level: filled.level,
        mode: filled.mode,
        seedGeometry: resolved.geometry,
        source: input.source,
        zoneId: input.zoneId,
      });
      ctx.ui.getState().setZoneSavedGeometry(baseline);
    } else if (armed !== null || joins) {
      // A create with nothing drawn: a draw its reader armed, or the create surface with none.
      // The draft opens on the reader's own fields, the severity they picked and the name and
      // organization the draw or the form holds, a null leaving them to the form, and the
      // proposal lands on them as one step. The map cannot drop a shape, so the step's undo keeps
      // the shape and gives back the rest.
      state.beginZoneEdit({
        intent: "create",
        level: armed?.level ?? state.zoneCreatePickedLevel ?? DEFAULT_ZONE_LEVEL,
        mode: filled.mode,
        name: armed?.name ?? null,
        organizationId: armed?.organizationId ?? null,
        seedGeometry: resolved.geometry,
        source: input.source,
        zoneId: input.zoneId,
      });
      ctx.ui.getState().pushZoneDraft(resolved.geometry, filled);
      // A draw armed under the proposal's mode stays armed, keyed on the zone and the mode, and
      // is handed the shape; under another mode a map binding arms it again from the draft.
      if (armed !== null) {
        ctx.map?.applyZoneDraft(resolved.geometry);
      }
    } else {
      // No create is open, so the proposal starts one. It inherits nothing: the proposal states
      // its own organization, and whatever an earlier create's reader picked is not this one's.
      stepped = false;
      state.resetZoneCreate({
        inheritItinerary: false,
        method: DEFAULT_ZONE_CREATE_METHOD,
        origin: null,
      });
      state.beginZoneEdit({
        intent: "create",
        level: filled.level,
        mode: filled.mode,
        name: filled.name,
        organizationId: filled.organizationId,
        seedGeometry: resolved.geometry,
        source: input.source,
        zoneId: input.zoneId,
      });
    }

    return {
      data: { stepped },
      ok: true,
      summary: proposalSentence(resolved.mode, input.zoneId, { reshapes, stepped }),
    };
  },
};

/**
 * proposalSentence is the summary of a proposal: how it landed. A step says what an undo returns
 * to; any other proposal opened the draft, as a reshape of a saved zone or as a new zone.
 */
const proposalSentence = (
  mode: ZoneMode,
  zoneId: string,
  landed: { reshapes: boolean; stepped: boolean },
): string => {
  if (landed.stepped) {
    return landed.reshapes
      ? `Took the proposed ${mode} shape and severity as one step of the reshape of zone ${zoneId}. Undo returns to what stood before it.`
      : `Filled the zone draft with the proposed ${mode} shape, severity, name and organization as one step. Undo returns to what stood before it.`;
  }

  return landed.reshapes
    ? `Opened a live ${mode} reshape of zone ${zoneId} for the user to adjust and save.`
    : `Opened a live ${mode} zone draft for the user to adjust and save.`;
};

/**
 * zoneEditCommit persists the current zone draft and LEAVES THE EDIT ARMED so the saved zone
 * stays on the map in select/edit mode (the editable shape never vanishes on save). It reads
 * the drawn geometry off the map (getZoneDraft) and routes the persist by intent: createZone
 * when authoring a new zone, updateZone when editing a saved zone. Both branches carry the
 * metadata the panel's single Save collected: a create sends the full new-zone payload, an edit
 * sends the name, description and time window alongside the reshaped geometry (the level rides
 * the session), so one commit reconciles every field the edit surface changed.
 *
 * On a successful persist it does NOT dispose the engine, does NOT close the session, and does
 * NOT refetch the zone tiles: the live draft already shows the saved shape and its tile copy
 * stays suppressed, so a teardown + refetch would only flicker the zone away and back. Instead
 * it advances the dirty baseline to the just-persisted geometry (so Save disables until the
 * next reshape) and, on a create, re-keys the session onto the server's id and flips it to an
 * `edit` (reshape) session: the map re-keys its live engine in place (same shape, no camera
 * move) when the editing hook re-arms on the id change. Subsequent saves are reshape updates of
 * that saved zone. On a FAILED persist it leaves the edit open, untouched, so the user can
 * retry. It needs the api seam.
 *
 * What it writes once the persist lands is decided from the store as it stands then, since the
 * session stays live while the write is out. A reshape recorded meanwhile keeps its draft and
 * reads unsaved against the persisted baseline ({@link settleZoneCommit}). A session that ended
 * meanwhile, or gave way to another zone's, is left alone: the panel is not rebound, nothing is
 * written into the other session, and the zone tiles are asked for again, since no draft covers
 * the zone any more. On a create, the collaboration lock follows the session onto the id the
 * server gave the zone, and every zone listing is marked stale, as {@link createZone} marks them,
 * whether or not the session is still armed.
 *
 * A reshape's answer is held to the zone's `revision`, as an update's is
 * ({@link storeWrittenZone}): one a newer write of the zone overtook replaces neither the cached
 * zone nor the bound one, and the baseline it settles on is the shape that zone holds.
 */
export const zoneEditCommit: StudioToolDefinition<"studio.zone.editCommit"> = {
  // Hidden from the model's manifest: the agent never commits an open zone session.
  // It hands the live draft to the user, who saves it.
  agentHidden: true,
  handler: async (ctx, input) => {
    if (!ctx.api) {
      return { code: "no-api", error: "commit zone edit: no persistence seam", ok: false };
    }

    const session = ctx.ui.getState().zoneEditSession;
    if (!session || session.zoneId !== input.zoneId) {
      return {
        code: "no-session",
        error: "commit zone edit: no active session for this zone",
        ok: false,
      };
    }

    if (!ctx.map) {
      return {
        code: "no-map",
        error: "commit zone edit: no map is mounted to read the draft from",
        ok: false,
      };
    }

    const draft = ctx.map.getZoneDraft();
    if (!draft) {
      return {
        code: "invalid-input",
        error: "commit zone edit: nothing is drawn yet, so there is no shape to save",
        ok: false,
      };
    }

    // The shape that is saved: the map's own reading, and inside -180 and 180 where the reader
    // dragged the zone whole past the antimeridian, as the draft seam records it.
    const drawn = wrapZoneGeometryPastRange(draft.geometry);

    // The store's draft as the write leaves. A reshape recorded while the write is out replaces
    // it, which is how the settle below tells what the reader drew since from what was sent.
    const sentDraft = session.draft;

    // A create names its scope, and an absent one is the reader's own space, which holds no zone;
    // a reshape is in the saved zone's.
    const scoped =
      input.intent === "create"
        ? requireWritableScope(ctx, "zone", input.organizationId)
        : refuseZoneScope(ctx, savedZoneOrganization(ctx, input.zoneId));
    if (scoped) {
      return scoped;
    }

    if (input.intent === "create") {
      // The drawn geometry rides as the plain RFC-7946 Feature the wire takes (no
      // flatten/build: a zone is a single Feature, not a GeometryCollection). No id
      // is sent: the server mints the zone's, and the session is re-keyed onto it
      // below.
      const created = await createZoneRequest(ctx.api.client, {
        // An empty description is "none", which a create says by leaving it out.
        description: input.description ? input.description : undefined,
        end_at: input.endAt ?? undefined,
        // Honor provenance on save: a session that still carries its computed source
        // (the user confirmed the proposal without reshaping it) persists that source
        // and NO geojson, so the server computes the authoritative polygon; a
        // detached session (a hand reshape cleared the source through pushZoneDraft)
        // persists the drawn geojson. The two are mutually exclusive on the wire.
        geojson: session.source ? undefined : zoneFeature(drawn),
        is_private: input.isPrivate,
        level: session.level,
        mode: session.mode,
        name: input.name,
        organization_id: input.organizationId,
        source: session.source ?? undefined,
        start_at: input.startAt ?? undefined,
      });

      if (created === null) {
        // Saved, and nothing names the zone it made. The create session it was drawn in ends with
        // its surface, as a deleted zone's does: left armed on the id the client minted, a second
        // Save would create the zone again.
        const now = ctx.ui.getState();
        if (now.zoneEditSession?.zoneId === input.zoneId) {
          if (now.openContent === "zone") {
            returnFromZoneSurface(ctx);
          } else {
            teardownActiveEditSession(ctx);
          }
        }

        releaseCollabEntity(ctx, "zone", input.zoneId);
        await settleSavedUnnamed(ctx);

        return {
          data: { failedCollectionIds: [...(input.collectionIds ?? [])], zoneId: "" },
          ok: true,
          summary: SAVED_UNNAMED,
        };
      }

      // Everything below is decided from the store as it stands now, after the write. The
      // session the commit was sent for may have ended meanwhile, or another may be armed.
      if (ctx.ui.getState().zoneEditSession?.zoneId === input.zoneId) {
        // Bind the panel to the saved zone and promote the still-armed session from a create
        // onto the server's id, as a reshape session. The map binding re-arms on the id and
        // keeps its engine, mode and geometry, so the drawn shape stays put with no camera
        // move, and the tile copy of the new zone stays hidden under the live draft.
        ctx.ui.getState().setActiveZone(created);
        ctx.ui.getState().rekeyZoneEditSession(created.id);
        settleZoneCommit(ctx, created.id, sentDraft, drawn);

        // The lock follows the session onto the id a peer can now meet. The one taken on the
        // id the client minted is given back, and the saved zone's is taken without waiting:
        // nobody else can hold a zone that did not exist a moment ago.
        releaseCollabEntity(ctx, "zone", input.zoneId);
        void acquireCollabLock(ctx, "zone", created.id);
      } else {
        // No draft covers the zone the write made, so it is drawn from its tiles. The map is read
        // again, since a host may have unmounted it while the write was out.
        ctx.map?.refreshZoneTiles();
      }

      // A new zone joins every zone listing, as one made by studio.zone.create does. The create
      // has landed, so a cache that fails to mark them fails nothing of it.
      await invalidateLanded(ctx.api.cache, { kind: "zones" });

      // Attach the chosen collections best-effort AFTER the create persists: the
      // zone exists and stays armed for further reshape, so a failed attach must
      // not fail the commit. It returns the failed ids, which ride in the result
      // data as a non-fatal signal (mirroring the itinerary create attach).
      const failedCollectionIds = await attachZoneToCollections(
        ctx,
        created.id,
        input.collectionIds ?? [],
      );

      return {
        data: { failedCollectionIds, zoneId: created.id },
        ok: true,
        summary: `Saved zone “${created.name}”.`,
      };
    }

    // The area is sent only where the shape on the map is not the one the zone was last saved
    // with: a save of its name, its description, its window or its severity sends none, and the
    // API carries the stored outline forward unjudged. Sent again, an outline saved before the
    // API held outlines to its rule would refuse the rename. It is decided from the map, the
    // shape the save stores and the baseline it settles on, and not from the store's draft,
    // which a reshape made while the co-pilot drives leaves behind ({@link drawnAsSaved}).
    const area = !drawnAsSaved(drawn, session.savedGeometry)
      ? {
          // Honor provenance on save: a still-computed session recomputes from its source
          // (the server regenerates the polygon), a detached session persists the drawn
          // geojson. Mutually exclusive on the wire: the source path sends no geojson.
          geojson: session.source ? undefined : zoneFeature(drawn),
          // The mode rides with the shape it describes, so a zone reshaped into a shape of
          // another kind (a circle proposed onto a polygon) reopens in the editor of the kind it
          // was saved as. The API refuses a mode sent without an area.
          mode: session.mode,
          source: session.source ?? undefined,
        }
      : {};
    const updated = await updateZoneRequest(ctx.api.client, input.zoneId, {
      ...area,
      // The single Save persists the metadata the panel edited alongside the reshaped
      // geometry: the name, the description and the time window ride here (the level
      // rides the session below), so one commit reconciles every field the edit surface
      // changed. An omitted name keeps the saved one; a null description clears it.
      description: input.description,
      // The window bounds pass through preserving the null-vs-undefined distinction:
      // a present null CLEARS the bound (JSON.stringify serializes it as `null`), an
      // absent field is omitted (carried forward). A `?? undefined` here would collapse
      // a user's clear into an omission, so the server would keep the old value.
      end_at: input.endAt,
      level: session.level,
      name: input.name,
      start_at: input.startAt,
    });
    // Decided from the store as it stands now, after the write. The answer is written to the
    // cache, and to the panel while it still shows this zone, unless a newer write of the zone
    // answered first: its zone is then the one held, and it stays.
    const stands = storeWrittenZone(ctx, ctx.api.cache, updated);

    if (stands !== null && ctx.ui.getState().zoneEditSession?.zoneId === input.zoneId) {
      // The session stays armed: the engine is untouched and the tile copy stays hidden, so
      // the zone stays editable on the map with no teardown and no tile refetch. The baseline
      // is the shape this commit stored, or the one the zone holds where a newer write
      // answered first and carried its own.
      settleZoneCommit(
        ctx,
        input.zoneId,
        sentDraft,
        stands === updated ? drawn : (polygonOf(stands) ?? drawn),
      );
    } else {
      // The session ended while the write was out, and its teardown asked for the tiles
      // before the write landed. Asked again, they hold the shape that was saved, on the map
      // mounted now, if any.
      ctx.map?.refreshZoneTiles();
    }

    return { ok: true, summary: `Saved zone ${input.zoneId}.` };
  },
};

/**
 * DRAWN_PRECISION_DEGREES is how far a position the map answers may stand from the one it was
 * handed: an editor draws a zone's positions at nine decimals of a degree.
 */
const DRAWN_PRECISION_DEGREES = 1e-9;

/**
 * drawnAsSaved reports whether the shape the map holds is the one the zone was last saved with,
 * as the map draws it: the same rings of the same positions, each longitude and latitude within
 * the precision the map draws at, and any ordinate past them aside.
 *
 * The map is what the person sees and what a save stores, so it is what says whether there is a
 * shape to store. The store's draft can stand apart from it: a reshape made while the co-pilot
 * drives is drawn and never recorded. A zone saved at more decimals, or with altitudes, is drawn
 * rounded and flat, and is still the shape it was saved with. An edit with no saved shape has
 * one to store.
 */
const drawnAsSaved = (drawn: Polygon, saved: Polygon | null): boolean =>
  saved !== null &&
  drawn.coordinates.length === saved.coordinates.length &&
  drawn.coordinates.every((ring, index) => {
    const savedRing = saved.coordinates[index] ?? [];

    return (
      ring.length === savedRing.length &&
      ring.every((position, at) => {
        const [lng = Number.NaN, lat = Number.NaN] = position;
        const [savedLng = Number.NaN, savedLat = Number.NaN] = savedRing[at] ?? [];

        return (
          Math.abs(lng - savedLng) <= DRAWN_PRECISION_DEGREES &&
          Math.abs(lat - savedLat) <= DRAWN_PRECISION_DEGREES
        );
      })
    );
  });

/**
 * settleZoneCommit reconciles the session armed on `zoneId` with a write that just landed:
 * `persisted` is the shape the write stored and `sent` the store's draft as the write left.
 *
 * The baseline advances to the persisted shape. The draft follows it only when nothing was
 * recorded while the write was out, which writes the map's own reading of the shape into the
 * store so the two compare equal and Save is withdrawn until the next reshape. A draft recorded
 * meanwhile is what the reader drew since: it stays, the session reads unsaved against the new
 * baseline, and Save is offered again.
 */
const settleZoneCommit = (
  ctx: StudioToolContext,
  zoneId: string,
  sent: Polygon | null,
  persisted: Polygon,
): void => {
  const session = ctx.ui.getState().zoneEditSession;
  if (session?.zoneId !== zoneId) {
    return;
  }

  if (session.draft === sent) {
    ctx.ui.getState().setZoneEditDraft(persisted);
  }

  ctx.ui.getState().setZoneSavedGeometry(persisted);
};

/**
 * zoneEditCancel discards the active zone edit without persisting: it ends the
 * map edit (restoring the zone's tile copy), closes the store session, and
 * unlocks the base map. It is the Esc path. A no-op against a null map (the store
 * session still closes so the UI reflects it).
 */
export const zoneEditCancel: StudioToolDefinition<"studio.zone.editCancel"> = {
  // Hidden from the model's manifest: the agent never cancels an open zone session.
  // It hands the live draft to the user, who saves or discards it.
  agentHidden: true,
  handler: (ctx) => {
    // Capture the locked zone id before cancelZoneEdit clears the session.
    const lockedZoneId = ctx.ui.getState().zoneEditSession?.zoneId ?? null;

    // endZoneEdit disposes the engine, restores the zone's hidden tile copy (drops
    // the exclusion filter), and lowers the terrain block. Then refresh the zone
    // tiles so a zone whose geometry was saved during this still-armed edit (a
    // reshape commit keeps the session armed and refetches nothing) repaints its
    // CURRENT geometry rather than the stale tile the cache still holds. The bust
    // runs AFTER endZoneEdit on purpose: the engine is disposed and the map idle,
    // so setTiles reliably refetches the current-viewport tile (the same
    // setTiles-mid-edit constraint the itinerary commit path observes). A cancel
    // without a prior save is a harmless no-op refetch. The teardown, not
    // editCommit, owns this refresh (editCommit stays armed; the live draft
    // covers the in-edit view).
    ctx.map?.endZoneEdit();
    ctx.map?.refreshZoneTiles();
    ctx.ui.getState().cancelZoneEdit();

    // Release the collaboration hold the armed session held (a zone lock spans the
    // whole session, never released on commit): clear the draft ghost and release
    // the soft-lock. Best-effort; inert on a personal zone.
    if (lockedZoneId) {
      releaseCollabEntity(ctx, "zone", lockedZoneId);
    }

    return { ok: true, summary: "Cancelled the zone edit." };
  },
};

/**
 * zoneEditUndo steps the active edit's draft history back one entry and replays the restored
 * draft on the map.
 *
 * The store is the source of truth: it moves the current draft onto the redo stack and restores
 * the previous one, and `applyZoneDraft` then writes that shape onto the map's editing feature,
 * a programmatic write the draft seam flags so it records no history. With nothing behind, the
 * store does not move and the map is told nothing. That includes a create with one shape drawn:
 * its empty start is no step, so an undo never leaves a shape on the map that the store has
 * dropped.
 */
export const zoneEditUndo: StudioToolDefinition<"studio.zone.editUndo"> = {
  handler: (ctx) => {
    const stepped = stepZoneDraft(ctx, () => ctx.ui.getState().undoZoneDraft());

    return {
      ok: true,
      summary: stepped ? "Undid the last zone edit change." : "Nothing to undo in the zone edit.",
    };
  },
};

/**
 * zoneEditRedo steps the active edit's draft history forward one entry and replays the restored
 * draft on the map, as {@link zoneEditUndo} does backward. With nothing ahead, the store does
 * not move and the map is told nothing.
 */
export const zoneEditRedo: StudioToolDefinition<"studio.zone.editRedo"> = {
  handler: (ctx) => {
    const stepped = stepZoneDraft(ctx, () => ctx.ui.getState().redoZoneDraft());

    return {
      ok: true,
      summary: stepped ? "Redid the last zone edit change." : "Nothing to redo in the zone edit.",
    };
  },
};

/**
 * stepZoneDraft runs one step of the store's draft history and, when the session moved, replays
 * its draft on the map. It answers whether the session moved.
 *
 * A step that finds nothing replaces no session, which is how a no-op is told from a step. The
 * draft a step restores always holds a shape, since no history entry is empty. A context with no
 * map still steps the store.
 */
const stepZoneDraft = (ctx: StudioToolContext, step: () => void): boolean => {
  const before = ctx.ui.getState().zoneEditSession;
  step();
  const session = ctx.ui.getState().zoneEditSession;

  if (session === before || session === null) {
    return false;
  }

  if (session.draft !== null) {
    ctx.map?.applyZoneDraft(session.draft);
  }

  return true;
};

/**
 * reseedArmedZoneAfterPersist re-seeds the armed zone edit engine after a persist changed the
 * zone's geometry (a recompute, or a source/geojson update), so the live TerraDraw draft
 * shows the new shape immediately instead of the geometry the session was armed with: the zone
 * twin of a directions segment reshaping live on the map. A zone opens straight into edit mode,
 * so without this the busted tile stays hidden behind the edit exclusion and the user sees the
 * change only after a close and reopen. It no-ops unless a session is armed on THIS zone (a
 * persist of a zone that is not the open one has no stale draft) and unless the persisted
 * geometry is an editable Polygon (a Point zone has no draw shape).
 *
 * It drives the SOURCE-PRESERVING seams: applyZoneDraft pushes the shape onto the engine (the
 * programmatic replace undo/redo also drives), setZoneEditDraft advances the store draft
 * without clearing source or looping history, and setZoneSavedGeometry marks it saved so the
 * Save button stays disabled, since the geometry is already persisted. A render-free context
 * (no map) still advances the store. ctx is first.
 *
 * `sent` is the armed draft as the write left ({@link armedDraftOf}). A draft that is another one
 * now is what the reader drew while the write was out: it stays on the map and in the session,
 * and reads unsaved against the persisted shape, which becomes the baseline alone. A session
 * armed since the write left is reseeded only while nothing was drawn in it.
 */
const reseedArmedZoneAfterPersist = (
  ctx: StudioToolContext,
  zone: Zone,
  sent: Polygon | null | undefined,
): void => {
  const session = ctx.ui.getState().zoneEditSession;
  if (session?.zoneId !== zone.id) {
    return;
  }

  const geometry = zone.geojson.geometry;
  if (geometry.type !== "Polygon") {
    return;
  }

  const drawnSince =
    sent === undefined
      ? session.past.length > 0 || session.gestureStart !== null
      : session.draft !== sent;
  if (drawnSince) {
    ctx.ui.getState().setZoneSavedGeometry(geometry);

    return;
  }

  ctx.map?.applyZoneDraft(geometry);
  ctx.ui.getState().setZoneEditDraft(geometry);
  ctx.ui.getState().setZoneSavedGeometry(geometry);
};

/**
 * latestZoneOpens names, per UI store, the open of a saved zone asked last: a
 * `studio.zone.openForEdit` or a `studio.zone.openForView`.
 *
 * An open is a read, and two can be out at once. The mark is what lets the one that answers
 * late see that another was asked after it. Keyed weakly by the store, so a studio that is gone
 * keeps nothing alive.
 */
const latestZoneOpens = new WeakMap<object, symbol>();

/**
 * overtakenZoneOpen is what an open of a saved zone answers when another was asked after it:
 * `ok`, since nothing failed, with `data.opened` false, since it bound, framed and armed nothing.
 */
const overtakenZoneOpen = (zoneId: string): ToolResult<z.infer<typeof openedOutputSchema>> => ({
  data: { opened: false },
  ok: true,
  summary: `Left the zone surface to a newer open: zone ${zoneId} was not opened.`,
});

/**
 * openForEdit loads a saved zone into the editor: it fetches the CANONICAL zone
 * (GET /v1/zones/{id}: the full, unclipped geometry, NOT the simplified tile feature) so the
 * engine seeds from the authoritative shape, opens the zone panel bound to it, frames its
 * bounds, and, for a HAND-DRAWN zone, opens the edit session in the zone's own mode and level.
 * A COMPUTED zone binds without arming: its geometry follows a stored query, so the panel edits
 * that query and an explicit action arms the draw engine. It is the activation chain a
 * search-result zone row or an agent "edit this zone" dispatch drives. It enforces mutual
 * exclusion through guardEditBegin (a second session while another engine is armed is
 * refused), and refuses a zone whose canonical geometry is not a Polygon (a bare Point zone is
 * not editable by the draw engine). ctx is the first positional parameter.
 *
 * A hand-drawn zone is armed, so its collaboration lock is taken first, as
 * `studio.zone.editBegin` takes it: a zone a peer holds answers `collab-locked` and nothing is
 * bound, and the lock is held for the session's life. A computed zone arms nothing and takes no
 * lock. The gate is asked again once the read and the lock have answered, since an edit may
 * have begun meanwhile: it is then refused here, and the lock is given back.
 *
 * Only the open asked last lands, whichever read answers first, and `studio.zone.openForView`
 * counts as an open here. One that another was asked after binds nothing, frames nothing, takes
 * no lock and arms nothing, and says so: it answers `ok` with `data.opened` false, where an open
 * that landed answers `data.opened` true.
 *
 * Over a staged import or suggestion it leaves that surface before anything else, as
 * {@link open} does: ending the session ends an edit armed on its draft, which the gate would
 * otherwise refuse the open for.
 */
export const openForEdit: StudioToolDefinition<"studio.zone.openForEdit"> = {
  handler: async (ctx, input) => {
    // A zone whose scope the session already knows takes no edit is refused before anything is
    // left, bound or armed, and once its record is read below, for one it did not know.
    const known = refuseZoneScope(ctx, savedZoneOrganization(ctx, input.zoneId));
    if (known) {
      return known;
    }

    const left = await leaveStagedSurface(ctx, "studio.zone.openForEdit", input, "zone");
    if (left) {
      return left;
    }

    // The one-edit-at-a-time check is a pure state read, so it runs before the
    // persistence seam check: a blocked open must report `edit-in-progress`
    // (which routes the human click through the switch modal) regardless of
    // whether the api seam is present.
    const blocked = guardEditBegin(ctx.ui.getState(), { kind: "zone", zoneId: input.zoneId });
    if (blocked) {
      return blocked;
    }

    if (!ctx.api) {
      return { code: "no-api", error: "open zone for edit: no persistence seam", ok: false };
    }

    const open = Symbol("open");
    latestZoneOpens.set(ctx.ui, open);

    const zone = await fetchZone(ctx.api.client, input.zoneId);

    // Another open was asked while this one loaded. The reader is on their way to that zone, so
    // this one writes nothing: not the slot, not the camera, not a session.
    if (latestZoneOpens.get(ctx.ui) !== open) {
      return overtakenZoneOpen(input.zoneId);
    }

    const scoped = refuseZoneScope(ctx, zone.organization_id);
    if (scoped) {
      return scoped;
    }

    // The canonical geometry seeds the engine. A zone draw engine edits the Polygon
    // every zone mode draws; a bare Point zone has no editable draw shape, so it is
    // refused rather than opening a session the engine cannot arm.
    const geometry = zone.geojson.geometry;
    if (geometry.type !== "Polygon") {
      return {
        code: "invalid-input",
        error: `open zone for edit: zone ${input.zoneId} is saved as a point, which no draw can reshape`,
        ok: false,
      };
    }

    const seedGeometry: Polygon = geometry;

    // A hand-drawn zone opens armed, so it is locked as every armed zone is. The read above was
    // awaited, and the lock is too, so the gate is asked again before anything is written.
    const refused = zone.source
      ? guardEditBegin(ctx.ui.getState(), { kind: "zone", zoneId: zone.id })
      : await lockZoneForEdit(ctx, zone.id);
    if (refused) {
      return refused;
    }

    // Bind the panel to the saved zone and open the zone surface. Capture the prior active
    // zone first so the co-pilot resets when this opens a DIFFERENT zone and its
    // conversation cannot leak in (see maybeResetCopilotOnSwitch).
    const previousZoneId = ctx.ui.getState().activeZone?.id ?? null;
    ctx.ui.getState().setActiveZone(zone);
    maybeResetCopilotOnSwitch(ctx, previousZoneId, zone.id);
    ctx.ui.getState().setOpenContent("zone");
    // Deliberately no navigate. The sidenav cascade resolves the open content slot
    // BEFORE the url's itinerary detail, so the zone panel already renders over an
    // open itinerary, and keeping the detail keys is what lets closing the zone
    // panel fall back to the itinerary the user was editing rather than dropping
    // them on the collections list.

    // Frame the zone: prefer the canonical geometry's own bounds; fall back to a
    // caller-supplied anchor (a search row knows where to look pre-fetch).
    const bounds = boundsOf([seedGeometry]) ?? input.bounds ?? null;
    if (bounds) {
      ctx.map?.fitBounds(bounds);
    } else if (input.point) {
      ctx.map?.setViewport({ center: input.point, zoom: POINT_ZOOM });
    }

    // A COMPUTED zone opens unarmed. Its shape is derived from a stored query, and
    // any hand reshape detaches that query one-way, so arming a draw engine on
    // open makes a stray drag enough to silently destroy the provenance the zone
    // exists for. The panel offers its reachability parameters instead, and an
    // explicit "reshape by hand" action arms the engine behind a warning. A
    // hand-drawn zone has nothing to lose and keeps opening ready to reshape.
    if (zone.source) {
      // Seed the authoring origin from the stored query so the panel opens showing
      // the point the zone is actually measured from, and so moving it is an edit
      // of this zone rather than of an unrelated leftover from a previous create.
      ctx.ui.getState().resetZoneCreate({
        // Opening a SAVED zone inherits nothing: its organization, collections and
        // activity are on the record.
        inheritItinerary: false,
        method: "reachability",
        origin: [zone.source.location[0] ?? 0, zone.source.location[1] ?? 0],
      });

      return {
        data: { opened: true },
        ok: true,
        summary: `Opened computed zone ${input.zoneId}. Its shape follows its reachability query: reshaping by hand replaces it.`,
      };
    }

    // Arm the edit session in the zone's own mode + level, seeded with the
    // canonical shape. The zone editing hook drives beginZoneEdit on the map.
    ctx.ui.getState().beginZoneEdit({
      intent: "edit",
      level: zone.level,
      mode: zone.mode,
      seedGeometry,
      zoneId: zone.id,
    });

    return {
      data: { opened: true },
      ok: true,
      summary: `Opened zone ${input.zoneId} for editing.`,
    };
  },
};

/**
 * openForView opens a saved zone in READ-ONLY view: the read-only counterpart of openForEdit
 * for a viewer who may see a zone but not edit it. It fetches the CANONICAL zone
 * (GET /v1/zones/{id}), binds the panel to it, and frames its bounds, but deliberately does
 * NOT open an edit session: no engine is armed, no draw cursor is locked, and the panel's
 * permission gate renders the details disabled. The editable-vs-view decision is made by the
 * caller (the zone selection hook reads the tile feature's creator/org against the
 * user's writable organizations); this is the branch it dispatches when the zone is not
 * editable.
 *
 * It still honors the one-edit-at-a-time invariant: opening a read-only view while another
 * authoring engine (a segment, waypoint, OR zone edit) is armed would silently abandon that
 * edit, so it returns the structured `edit-in-progress` failure instead. That routes the human
 * selection hook's click through the cross-entity switch modal: discard the current edit, then
 * the modal replays this open, which then proceeds with nothing armed. It does NOT pass through
 * guardEditBegin (that gate has an idempotent "same target" branch for re-arming an edit; a
 * view never arms, so any armed engine blocks): it reads selectActiveEditEngine directly and
 * blocks on any non-null engine. It reads it twice, before its read of the zone and once that
 * read has answered, since an edit may have begun meanwhile. ctx is the first positional
 * parameter.
 *
 * Only the open asked last lands, as {@link openForEdit} sets out: an open for view that
 * another open was asked after binds nothing, frames nothing and answers `ok` with
 * `data.opened` false.
 *
 * Over a staged import or suggestion it leaves that surface before anything else, as
 * {@link open} does.
 */
export const openForView: StudioToolDefinition<"studio.zone.openForView"> = {
  handler: async (ctx, input) => {
    const left = await leaveStagedSurface(ctx, "studio.zone.openForView", input, "zone");
    if (left) {
      return left;
    }

    // Binding the panel to a different zone while an edit is armed would abandon
    // that edit silently; block on any armed engine so a human click routes
    // through the switch modal instead. (A view never arms an engine, so there
    // is no idempotent same-target case to allow: any non-null engine blocks.)
    // This pure state check runs before the persistence seam check so the block
    // is reported regardless of whether the api seam is present.
    const active = selectActiveEditEngine(ctx.ui.getState());
    if (active !== null) {
      return editInProgressError(active.kind);
    }

    if (!ctx.api) {
      return { code: "no-api", error: "open zone for view: no persistence seam", ok: false };
    }

    const open = Symbol("open");
    latestZoneOpens.set(ctx.ui, open);

    const zone = await fetchZone(ctx.api.client, input.zoneId);

    if (latestZoneOpens.get(ctx.ui) !== open) {
      return overtakenZoneOpen(input.zoneId);
    }

    // Asked again, now that the read is done: an edit armed while the zone loaded would be
    // abandoned by the bind below.
    const activeSince = selectActiveEditEngine(ctx.ui.getState());
    if (activeSince !== null) {
      return editInProgressError(activeSince.kind);
    }

    // Bind the panel to the saved zone and open the zone surface. No edit session
    // opens, so the panel shows the bound zone's details under its read-only gate. Reset
    // the co-pilot when this opens a DIFFERENT zone (see maybeResetCopilotOnSwitch).
    const previousZoneId = ctx.ui.getState().activeZone?.id ?? null;
    ctx.ui.getState().setActiveZone(zone);
    maybeResetCopilotOnSwitch(ctx, previousZoneId, zone.id);
    ctx.ui.getState().setOpenContent("zone");
    // Deliberately no navigate. The sidenav cascade resolves the open content slot
    // BEFORE the url's itinerary detail, so the zone panel already renders over an
    // open itinerary, and keeping the detail keys is what lets closing the zone
    // panel fall back to the itinerary the user was editing rather than dropping
    // them on the collections list.

    // Frame the zone: prefer the canonical geometry's own bounds; fall back to a
    // caller-supplied anchor (a row knows where to look pre-fetch).
    const bounds = boundsOf([zone.geojson.geometry]) ?? input.bounds ?? null;
    if (bounds) {
      ctx.map?.fitBounds(bounds);
    } else if (input.point) {
      ctx.map?.setViewport({ center: input.point, zoom: POINT_ZOOM });
    }

    // Seed the authoring origin from a computed zone's stored query, so its
    // parameters read back the point it is measured from: the same seeding the
    // editable open does, since a viewer sees the same fields, disabled.
    if (zone.source) {
      ctx.ui.getState().resetZoneCreate({
        // Opening a SAVED zone inherits nothing: its organization, collections and
        // activity are on the record.
        inheritItinerary: false,
        method: "reachability",
        origin: [zone.source.location[0] ?? 0, zone.source.location[1] ?? 0],
      });
    }

    return {
      data: { opened: true },
      ok: true,
      summary: `Opened zone ${input.zoneId} for viewing.`,
    };
  },
};

/**
 * addZone adds one zone to a collection, then invalidates the zone's membership picker and the
 * collection's tile specification so both the checkbox and the maps rendered from that
 * collection reflect the new membership. Persisting, so it needs the api seam: absent, it
 * returns a failure. Mirrors the itinerary collection-add tool.
 */
export const addZone: StudioToolDefinition<"studio.collection.addZone"> = {
  handler: async (ctx, input) => {
    if (!ctx.api) {
      return { code: "no-api", error: "add zone to collection: no persistence seam", ok: false };
    }

    await addZoneToCollection(ctx.api.client, input.collectionId, [input.zoneId]);
    await invalidateZoneMembership(ctx, input.collectionId);

    return {
      ok: true,
      summary: `Added zone ${input.zoneId} to collection ${input.collectionId}.`,
    };
  },
};

/**
 * removeZone removes one zone from a collection, then invalidates the same two caches as the
 * add so the membership picker and the collection's rendered layers both update. Persisting, so
 * it needs the api seam: absent, it returns a failure. Mirrors the itinerary collection-remove
 * tool.
 */
export const removeZone: StudioToolDefinition<"studio.collection.removeZone"> = {
  handler: async (ctx, input) => {
    if (!ctx.api) {
      return {
        code: "no-api",
        error: "remove zone from collection: no persistence seam",
        ok: false,
      };
    }

    await removeZoneFromCollection(ctx.api.client, input.collectionId, input.zoneId);
    await invalidateZoneMembership(ctx, input.collectionId);

    return {
      ok: true,
      summary: `Removed zone ${input.zoneId} from collection ${input.collectionId}.`,
    };
  },
};
