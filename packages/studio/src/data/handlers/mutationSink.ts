import type { MultiPoint, Position } from "geojson";

import type {
  ItinerarySegment,
  ItineraryWaypoint,
  Mountaya,
  SegmentMode,
  WaypointCreateParams,
  WaypointIcon,
} from "@mountaya/client";
import { buildGeometryCollection, buildSegmentGeometry } from "@mountaya/elements/geo";
import { durationForSpeed, resolveSpeedKmh } from "@mountaya/elements/profile";

import type { ToolFailure, ToolResult } from "../../bus/rules/types.js";
import { toDataActivity } from "../../itinerary/rules/activity.js";
import { densifyFreehandLine, lineLengthMeters } from "../../itinerary/rules/densify.js";
import {
  holdShowingDraft,
  showingDraft,
  showingDraftSession,
  showingDraftSurface,
} from "../../itinerary/rules/draftSurface.js";
import {
  draftToView,
  freehandCandidateOfRoute,
  type ImportCandidate,
  type ItineraryDraft,
  type ItineraryDraftSegment,
  type ItineraryDraftWaypoint,
} from "../../itinerary/rules/import.js";
import {
  graphqlAnalysisToEntries,
  graphqlElevationToSummary,
  graphqlRouteToLiveRoute,
} from "../../itinerary/rules/liveSegment.js";
import type { WaypointDetailsPatch } from "../../itinerary/stores/itinerary.js";
import { studioSeamAbsences } from "../../seams/rules/seams.js";
import { activityForId, defaultSpeedForActivity } from "../../segments/rules/engine.js";
import { renumberDefaultSegments } from "../../segments/rules/naming.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import { refuseUngrantedItinerary } from "../../viewer/rules/ownership.js";
import { invalidateLanded } from "../rules/cache.js";
import { writeThrough } from "./writeThrough.js";

/**
 * SegmentCommitPayload is the validated geometry-commit a `segment.editCommit`
 * hands the sink: the itinerary scope, the authoring mode, the new coordinate
 * window (the directions vias or the freehand line vertices, already range-
 * checked at the bus boundary), the segment id when editing an existing segment
 * (absent for a from-scratch create), the name a from-scratch create carries,
 * and the color a from-scratch create persists (so a new segment keeps the
 * lively hue it was drawn in). The discriminated `mode` is preserved so the sink
 * builds the mode-correct wire geometry (RestSink) or recomputes the mode-correct
 * candidate (DraftSink).
 */
interface SegmentCommitPayload {
  color?: string | undefined;
  coordinates: Position[];
  /**
   * insertBefore places a from-scratch segment INSIDE the chain rather than at its
   * tail: `segmentId` names the segment the new one lands ahead of, the chain's first
   * for a head insert. Absent for every other commit: an existing-segment reshape and
   * a tail append both leave the chain's shape alone. The tool resolves the "after
   * this row" anchor the gutter holds into this "before that row" wire spelling, so
   * the sink never has to read chain positions itself.
   */
  insertBefore?: { segmentId: string } | undefined;
  itineraryId: string;
  mode: SegmentMode;
  name?: string | undefined;
  segmentId?: string | undefined;
}

/** RenameSegmentPayload is the validated segment rename the sink persists. */
interface RenameSegmentPayload {
  itineraryId: string;
  name: string;
  segmentId: string;
}

/** RecolorSegmentPayload is the validated segment recolor the sink persists. */
interface RecolorSegmentPayload {
  color: string;
  itineraryId: string;
  segmentId: string;
}

/** RemoveSegmentPayload is the validated segment delete the sink persists. */
interface RemoveSegmentPayload {
  itineraryId: string;
  segmentId: string;
}

/**
 * SetSegmentSpeedPayload is the validated segment speed edit the sink persists:
 * the itinerary scope, the segment, and the new speed in km/h (null clears it back
 * to the activity default). The wire value is always km/h: the speed control
 * converts on the way in.
 */
interface SetSegmentSpeedPayload {
  itineraryId: string;
  segmentId: string;
  speed: number | null;
}

/**
 * WaypointCommitPayload is the validated waypoint-draft commit the sink writes:
 * the itinerary scope, the waypoint id the session is keyed on, the persist
 * intent (POST on create, PUT on update), the resolved Point geometry, the
 * persisted `mode` (a `poi-pick` engine becomes a `poi` waypoint, a point drop a
 * `point` waypoint), and the draft's display attributes. The tool resolves all
 * of this from the active waypoint session before handing it to the sink, so the
 * sink never reads the session itself.
 */
export interface WaypointCommitPayload {
  color: string;
  geojson: { coordinates: Position; type: "Point" };
  icon: WaypointIcon;
  intent: "create" | "update";
  itineraryId: string;
  mode: "point" | "poi";
  name: string;
  waypointId: string;
}

/**
 * RenameWaypointPayload is the validated waypoint rename the sink persists. A null `name` is the
 * clear, which puts a point back on its automatic name.
 */
interface RenameWaypointPayload {
  itineraryId: string;
  name: string | null;
  waypointId: string;
}

/** RecolorWaypointPayload is the validated waypoint recolor the sink persists. */
interface RecolorWaypointPayload {
  color: string;
  itineraryId: string;
  waypointId: string;
}

/**
 * SetWaypointDetailsPayload is the validated waypoint enrichment the sink persists.
 *
 * A PARTIAL patch: a key absent from `details` is left alone, a key present replaces its stored
 * value wholesale, and an explicit null clears it. The three states are the wire's own, so the
 * patch is forwarded rather than reshaped.
 */
interface SetWaypointDetailsPayload {
  details: WaypointDetailsPatch;
  itineraryId: string;
  waypointId: string;
}

/** SetWaypointIconPayload is the validated waypoint icon change the sink persists. */
interface SetWaypointIconPayload {
  icon: WaypointIcon;
  itineraryId: string;
  waypointId: string;
}

/** RemoveWaypointPayload is the validated waypoint delete the sink persists. */
interface RemoveWaypointPayload {
  itineraryId: string;
  waypointId: string;
}

/** RenameItineraryPayload is the validated itinerary rename the sink persists. */
interface RenameItineraryPayload {
  itineraryId: string;
  name: string;
}

/**
 * SinkResult is what every method of a sink answers: a summary and no data, or a refusal. It is
 * the answer of a verb that states no data, so a handler of one returns it as it comes, and a
 * handler of a verb that states data builds its own answer from it.
 */
type SinkResult = ToolResult<undefined>;

/**
 * createdSegments holds the segment a sink's commit created, as the API answered it or as the
 * staged draft holds it, by the answer that commit gave.
 */
const createdSegments = new WeakMap<SinkResult, ItinerarySegment>();

/**
 * createdWaypoints holds the waypoint a sink's commit created, as the API answered it or as the
 * staged draft holds it, by the answer that commit gave.
 */
const createdWaypoints = new WeakMap<SinkResult, ItineraryWaypoint>();

/**
 * sinkCreatedSegment reads the segment that a sink's commit created: as the API saved it, or,
 * for an append onto a staged draft, as the draft holds it. It answers null when the commit
 * created none: it saved a segment that existed, it was refused, it updated a segment of a
 * draft, or the answer does not hold what it created.
 *
 * A session that draws a segment from scratch is keyed on an id the client minted, which
 * neither the API nor the draft sink keeps: the created segment answers to another. This is
 * where a handler learns that one, to go on editing what it has just created.
 *
 * It is read beside the answer and is no member of it. A commit answers a summary and no data,
 * as every method of a sink does, so the handler of a verb that states no data returns the
 * answer as it comes.
 *
 * @param committed - The answer of `commitSegment`, as the sink returned it: the object is what
 *   the segment is held by, so a copy names nothing.
 */
export const sinkCreatedSegment = (committed: SinkResult): ItinerarySegment | null =>
  createdSegments.get(committed) ?? null;

/**
 * sinkCreatedWaypoint reads the waypoint that a sink's commit created: as the API saved it, or,
 * for a create onto a staged draft, as the draft holds it. It answers null when the commit created
 * none, as {@link sinkCreatedSegment} does for a segment.
 *
 * @param committed - The answer of `commitWaypoint`, as the sink returned it: the object is what
 *   the waypoint is held by, so a copy names nothing.
 */
export const sinkCreatedWaypoint = (committed: SinkResult): ItineraryWaypoint | null =>
  createdWaypoints.get(committed) ?? null;

/**
 * createdAs records `entity` in `created` as what the commit that answered `committed` created,
 * and hands the answer back. A refusal created nothing, and a null entity names nothing, so
 * neither is recorded.
 */
const createdAs = <Entity extends object>(
  created: WeakMap<SinkResult, Entity>,
  committed: SinkResult,
  entity: Entity | null,
): SinkResult => {
  if (committed.ok && entity !== null) {
    created.set(committed, entity);
  }

  return committed;
};

/**
 * MutationSink is the write surface the editor mutation tools route through: one
 * method per editor mutation, each taking the tool's already-validated payload
 * and returning the same normalized ToolResult the tool returns. Two
 * implementations satisfy it: RestSink (the persisted itinerary, written through
 * to the backend) and DraftSink (the staged draft of an import or a suggestion,
 * written in memory, its geometry recomputed through the Data API, persisted
 * nowhere), so the SAME tools serve a persisted edit and a draft edit. The tool
 * keeps the validation, capability gate, and any map/session teardown; only the
 * persistence side lives behind this interface.
 */
interface MutationSink {
  commitSegment: (ctx: StudioToolContext, payload: SegmentCommitPayload) => Promise<SinkResult>;
  commitWaypoint: (ctx: StudioToolContext, payload: WaypointCommitPayload) => Promise<SinkResult>;
  recolorSegment: (ctx: StudioToolContext, payload: RecolorSegmentPayload) => Promise<SinkResult>;
  recolorWaypoint: (ctx: StudioToolContext, payload: RecolorWaypointPayload) => Promise<SinkResult>;
  setWaypointDetails: (
    ctx: StudioToolContext,
    payload: SetWaypointDetailsPayload,
  ) => Promise<SinkResult>;
  removeSegment: (ctx: StudioToolContext, payload: RemoveSegmentPayload) => Promise<SinkResult>;
  removeWaypoint: (ctx: StudioToolContext, payload: RemoveWaypointPayload) => Promise<SinkResult>;
  renameItinerary: (ctx: StudioToolContext, payload: RenameItineraryPayload) => Promise<SinkResult>;
  renameSegment: (ctx: StudioToolContext, payload: RenameSegmentPayload) => Promise<SinkResult>;
  renameWaypoint: (ctx: StudioToolContext, payload: RenameWaypointPayload) => Promise<SinkResult>;
  setSegmentSpeed: (ctx: StudioToolContext, payload: SetSegmentSpeedPayload) => Promise<SinkResult>;
  setWaypointIcon: (ctx: StudioToolContext, payload: SetWaypointIconPayload) => Promise<SinkResult>;
}

/**
 * blankNameWrite answers what a name left blank writes on a saved waypoint's update, by the mode
 * the waypoint is saved under.
 *
 * A point may be unnamed, so the blank clears its name: `null`, the wire's own clear. A point of
 * interest is never unnamed, and the API refuses a clear of its name, so the name is left out of
 * the write (`undefined`) and the saved one stays. A waypoint whose mode is not known is treated
 * as the one that cannot be cleared.
 */
const blankNameWrite = (mode: ItineraryDraftWaypoint["mode"] | undefined): null | undefined =>
  mode === "point" ? null : undefined;

/**
 * nameClearRefused is the refusal a rename to null answers for a point of interest: the bus's
 * `invalid-input`, the code the API's own refusal of that clear is read as.
 *
 * An edit session's commit leaves a blank name of a point of interest out of its write
 * ({@link blankNameWrite}), since the other fields of that write still land. A rename writes the
 * name and nothing else, so one that wrote nothing would answer that it had cleared the name.
 */
const nameClearRefused = (): ToolFailure => ({
  code: "invalid-input",
  error:
    "rename waypoint: a point of interest is never unnamed, so its name cannot be cleared; " +
    "pass a name of 2 to 30 characters",
  ok: false,
});

/**
 * restSink is the persisted itinerary write surface: a write-through (optimistic store patch,
 * REST mutation, cache eviction) for a geometry commit, a REST call and a store patch for the
 * rename family, and a delete with its eviction for the remove family. With no staged draft
 * showing, resolveMutationSink answers this sink.
 *
 * Every write it sends on the open itinerary is refused with `forbidden` first for a reader who
 * holds no write grant on it (`refuseUngrantedItinerary`), the write-through's own and the
 * renames' alike.
 */
export const restSink: MutationSink = {
  /**
   * commitSegment persists the segment geometry draft: updateGeometry when a
   * segmentId is present (an existing segment), and create otherwise: ahead of the
   * anchored segment when the draft was opened from a gutter between two rows, and
   * appended at the tail for a from-scratch segment, which carries a name. All three run
   * the same write-through so the conflict/cascade handling is identical: the
   * backend re-routes the edited segment and its neighbours, knowable only on the
   * refetch, so no branch patches optimistically. The map/session teardown stays in
   * the tool. The segment an insert or a create made is read through
   * {@link sinkCreatedSegment}.
   */
  commitSegment: async (ctx, payload) => {
    const geojson = buildSegmentGeometry(payload.mode, payload.coordinates);
    const { insertBefore, name, segmentId } = payload;

    if (segmentId) {
      return writeThrough(ctx, {
        itineraryId: payload.itineraryId,
        optimistic: () => {},
        persist: (api) =>
          api.persistence.updateSegment(payload.itineraryId, segmentId, { geojson }),
        skipTileRefresh: true,
        summary: () => `Saved segment ${segmentId}.`,
      });
    }

    // A new segment is created under the name its commit carries, and the API takes none
    // without one, so a commit that names nothing is refused before a request is built.
    if (name === undefined) {
      return {
        code: "invalid-input",
        error: "commit segment edit: a new segment needs a name",
        ok: false,
      };
    }

    // The segment the write creates, which sinkCreatedSegment answers.
    let created: ItinerarySegment | null = null;

    // A draw opened from a gutter lands INSIDE the chain, so the create names the segment it
    // lands before: the chain renumbers and both adjoining boundaries are recomputed
    // server-side, which an append does not do.
    return createdAs(
      createdSegments,
      await writeThrough(ctx, {
        itineraryId: payload.itineraryId,
        optimistic: () => {},
        persist: async (api) => {
          const segment = await api.persistence.createSegment(payload.itineraryId, {
            ...(insertBefore ? { before_segment_id: insertBefore.segmentId } : {}),
            color: payload.color,
            geojson,
            mode: payload.mode,
            name,
          });
          created = segment;

          return segment;
        },
        skipTileRefresh: true,
        summary: (segment) =>
          insertBefore ? `Inserted segment “${segment.name}”.` : `Saved segment “${segment.name}”.`,
      }),
      created,
    );
  },

  /**
   * commitWaypoint persists the active waypoint draft (POST on create, PUT on
   * update). The wire shape is the WaypointCreateParams / WaypointUpdateParams
   * the backend expects: the draft's geojson Point, name, icon, and color, plus
   * the itinerary and waypoint ids the session is keyed on. The pre-session POI
   * view restore + engine teardown stay in the tool.
   *
   * A name left blank on an update follows {@link blankNameWrite}, the rule the draft sink
   * follows too: it clears the name of a saved point and is left out of the write for a point
   * of interest. The saved waypoint's mode is read from the open itinerary, and a waypoint not
   * found there keeps its name. A create sends a blank name as none, and the waypoint the API
   * answers it with is read through {@link sinkCreatedWaypoint}.
   */
  commitWaypoint: async (ctx, payload) => {
    const blank = payload.name.trim() === "";
    const saved = ctx.ui
      .getState()
      .activeItinerary?.waypoints.find((waypoint) => waypoint.id === payload.waypointId);

    // The waypoint a create makes, which sinkCreatedWaypoint answers.
    let created: ItineraryWaypoint | null = null;

    return createdAs(
      createdWaypoints,
      await writeThrough(ctx, {
        itineraryId: payload.itineraryId,
        optimistic: () => {},
        persist: async (api) => {
          if (payload.intent === "update") {
            return api.persistence.updateWaypoint(payload.itineraryId, payload.waypointId, {
              color: payload.color,
              geojson: payload.geojson,
              icon: payload.icon,
              name: blank ? blankNameWrite(saved?.mode) : payload.name,
            });
          }

          const params: WaypointCreateParams = {
            color: payload.color,
            geojson: payload.geojson,
            icon: payload.icon,
            mode: payload.mode,
            name: blank ? undefined : payload.name,
            position: 0,
          };
          const waypoint = await api.persistence.createWaypoint(payload.itineraryId, params);
          created = waypoint;

          return waypoint;
        },
        skipTileRefresh: true,
        summary: (waypoint) =>
          `Saved waypoint${waypoint.name ? ` “${waypoint.name}”` : ` ${waypoint.id}`}.`,
      }),
      created,
    );
  },

  /**
   * recolorSegment persists a new color, writing through to the backend. The
   * optimistic patch recolors the segment in the open itinerary so the change
   * shows on the tile render after the refetch. The mid-edit setSegmentDraftStyle
   * (the live editing render of the segment under edit) stays in the tool, since
   * it drives the map, not persistence.
   */
  recolorSegment: (ctx, payload) =>
    writeThrough(ctx, {
      itineraryId: payload.itineraryId,
      optimistic: () => ctx.ui.getState().recolorSegment(payload.segmentId, payload.color),
      persist: (api) =>
        api.persistence.updateSegment(payload.itineraryId, payload.segmentId, {
          color: payload.color,
        }),
      summary: () => `Recolored segment ${payload.segmentId}.`,
    }),

  /**
   * recolorWaypoint persists a new color for a saved waypoint, writing through to
   * the backend. The optimistic patch recolors it in the open itinerary so the
   * sidenav row + (on the next tile refetch) the on-map sprite pick up the change.
   */
  recolorWaypoint: (ctx, payload) =>
    writeThrough(ctx, {
      itineraryId: payload.itineraryId,
      optimistic: () => ctx.ui.getState().recolorWaypoint(payload.waypointId, payload.color),
      persist: (api) =>
        api.persistence.updateWaypoint(payload.itineraryId, payload.waypointId, {
          color: payload.color,
        }),
      summary: () => `Recolored waypoint ${payload.waypointId}.`,
    }),

  /**
   * removeSegment deletes a segment from its itinerary, writing through to the backend.
   * Deletion is server-enforced ends-only (the first or the last segment); the optimistic patch
   * drops the segment and renumbers every sibling still carrying the auto-assigned `Segment #N`
   * label so the position numbers stay continuous (customised names survive). The refetch
   * reconciles, restoring the segment if the server rejected the delete.
   */
  removeSegment: (ctx, payload) =>
    writeThrough(ctx, {
      conflictSummary:
        "The itinerary changed since this delete started. Reloaded the latest version; try again.",
      itineraryId: payload.itineraryId,
      optimistic: () => {
        const state = ctx.ui.getState();
        state.removeSegment(payload.segmentId);
        const itinerary = ctx.ui.getState().activeItinerary;
        if (!itinerary) {
          return;
        }

        const renumbered = renumberDefaultSegments(itinerary.segments);

        const changed = renumbered.some((segment, index) => segment !== itinerary.segments[index]);
        if (!changed) {
          return;
        }

        state.setActiveItinerary({ ...itinerary, segments: renumbered });
      },
      persist: (api) => api.persistence.deleteSegment(payload.itineraryId, payload.segmentId),
      summary: () => `Deleted segment ${payload.segmentId}.`,
    }),

  /**
   * removeWaypoint deletes a waypoint from its itinerary, writing through to the
   * backend. Waypoints are standalone POIs (not part of the append-only chain),
   * so any waypoint may be deleted; the optimistic patch drops it from the open
   * itinerary immediately and the refetch reconciles.
   */
  removeWaypoint: (ctx, payload) =>
    writeThrough(ctx, {
      itineraryId: payload.itineraryId,
      optimistic: () => ctx.ui.getState().removeWaypoint(payload.waypointId),
      persist: (api) => api.persistence.deleteWaypoint(payload.itineraryId, payload.waypointId),
      summary: () => `Deleted waypoint ${payload.waypointId}.`,
    }),

  /**
   * renameItinerary persists a new display name, then evicts every itinerary
   * listing so the sidenav re-reads the renamed entry. When the renamed itinerary is
   * the one open in the editor it also patches the active slot's name so the open
   * editor updates instantly. The api seam must be wired: without one it answers a
   * failure rather than silently dropping the write. The eviction follows a rename that has
   * landed, here and in the renames below, so a cache that fails it fails nothing
   * ({@link invalidateLanded}).
   */
  renameItinerary: async (ctx, payload) => {
    if (!ctx.api) {
      return { code: "no-api", error: "rename itinerary: no persistence seam", ok: false };
    }

    const ungranted = refuseUngrantedItinerary(ctx, payload.itineraryId);
    if (ungranted) {
      return ungranted;
    }

    await ctx.api.persistence.updateItinerary(payload.itineraryId, { name: payload.name });

    if (ctx.ui.getState().activeItinerary?.id === payload.itineraryId) {
      ctx.ui.getState().renameActiveItinerary(payload.name);
    }

    await invalidateLanded(ctx.api.cache, { kind: "itineraries" });

    return { ok: true, summary: `Renamed itinerary to “${payload.name}”.` };
  },

  /**
   * renameSegment persists a new display name, then evicts that itinerary's detail
   * cache so a reopen re-reads the renamed segment. When that itinerary is open in
   * the editor it also patches the matching segment's name in the active slot. The
   * groups cache is left untouched (the segment name shows only in the detail).
   */
  renameSegment: async (ctx, payload) => {
    if (!ctx.api) {
      return { code: "no-api", error: "rename segment: no persistence seam", ok: false };
    }

    const ungranted = refuseUngrantedItinerary(ctx, payload.itineraryId);
    if (ungranted) {
      return ungranted;
    }

    await ctx.api.persistence.updateSegment(payload.itineraryId, payload.segmentId, {
      name: payload.name,
    });

    if (ctx.ui.getState().activeItinerary?.id === payload.itineraryId) {
      ctx.ui.getState().renameSegment(payload.segmentId, payload.name);
    }

    await invalidateLanded(ctx.api.cache, { id: payload.itineraryId, kind: "itinerary" });

    return { ok: true, summary: `Renamed segment to “${payload.name}”.` };
  },

  /**
   * renameWaypoint persists a new display name, then evicts that itinerary's
   * detail cache so a reopen re-reads the renamed waypoint. When that itinerary is
   * open in the editor it also patches the matching waypoint's name in the active
   * slot. The groups cache is left untouched (the waypoint name shows only in the
   * detail and on the map sprite).
   *
   * A null name is sent as the wire's own clear, which puts a point back on its automatic name.
   * A point of interest the open itinerary holds is refused ahead of the request
   * ({@link nameClearRefused}). The store holds no mode for a waypoint of an itinerary that is
   * not the one open, so the clear of one is sent and the API judges it.
   */
  renameWaypoint: async (ctx, payload) => {
    if (!ctx.api) {
      return { code: "no-api", error: "rename waypoint: no persistence seam", ok: false };
    }

    const ungranted = refuseUngrantedItinerary(ctx, payload.itineraryId);
    if (ungranted) {
      return ungranted;
    }

    const open = ctx.ui.getState().activeItinerary;
    const saved =
      open?.id === payload.itineraryId
        ? open.waypoints.find((waypoint) => waypoint.id === payload.waypointId)
        : undefined;
    if (payload.name === null && saved?.mode === "poi") {
      return nameClearRefused();
    }

    await ctx.api.persistence.updateWaypoint(payload.itineraryId, payload.waypointId, {
      name: payload.name,
    });

    if (ctx.ui.getState().activeItinerary?.id === payload.itineraryId) {
      ctx.ui.getState().renameWaypoint(payload.waypointId, payload.name);
    }

    await invalidateLanded(ctx.api.cache, { id: payload.itineraryId, kind: "itinerary" });

    return {
      ok: true,
      summary:
        payload.name === null
          ? `Cleared the name of waypoint ${payload.waypointId}.`
          : `Renamed waypoint to “${payload.name}”.`,
    };
  },

  /**
   * setSegmentSpeed persists a new travel speed (km/h, null = the activity
   * default) for one segment, writing through to the backend. It patches the new
   * speed AND a rescaled duration optimistically: a speed change rescales the
   * duration for a fixed geometry (`duration ∝ 1/speed`), so the local estimate
   * (durationForSpeed off the resolved speeds) lets the elevation profile + the
   * duration stat update live. Because the client default speed equals the
   * backend's, the estimate matches the server recompute, and the write-through
   * refetch reconciles it regardless (rolling it back on a failed write).
   */
  setSegmentSpeed: (ctx, payload) =>
    writeThrough(ctx, {
      itineraryId: payload.itineraryId,
      // Patch the new speed and a rescaled duration so the profile/stat move
      // immediately; the refetch reconciles with the server's recompute (values
      // match), and a failed write rolls both fields back.
      optimistic: () => {
        const state = ctx.ui.getState();
        const itinerary = state.activeItinerary;
        const segment = itinerary?.segments.find((candidate) => candidate.id === payload.segmentId);
        if (!itinerary || !segment) {
          return;
        }

        const activityDefault = resolveActivityDefaultSpeed(ctx, itinerary.activity_id);
        const duration = durationForSpeed({
          baseDurationSeconds: segment.duration,
          baseSpeedKmh: resolveSpeedKmh(segment.speed, activityDefault),
          distanceMeters: segment.distance,
          targetSpeedKmh: resolveSpeedKmh(payload.speed, activityDefault),
        });

        state.setSegmentSpeed(payload.segmentId, payload.speed, duration);
      },
      persist: (api) =>
        api.persistence.updateSegment(payload.itineraryId, payload.segmentId, {
          speed: payload.speed,
        }),
      summary: () =>
        payload.speed === null
          ? `Cleared segment ${payload.segmentId} speed.`
          : `Set segment ${payload.segmentId} speed to ${payload.speed} km/h.`,
    }),

  /**
   * setWaypointDetails persists what a waypoint says about the place it marks, writing through
   * to the backend. The optimistic patch updates it in the open itinerary so the sidenav row
   * and the profile's badges pick up the change instantly.
   *
   * The patch is forwarded to the REST layer unreshaped: `updateWaypoint` takes the same
   * three-state fields the wire does, so translating them here would be one more place for
   * "absent" and "explicitly null" to be confused.
   */
  setWaypointDetails: (ctx, payload) =>
    writeThrough(ctx, {
      itineraryId: payload.itineraryId,
      optimistic: () => ctx.ui.getState().setWaypointDetails(payload.waypointId, payload.details),
      persist: (api) =>
        api.persistence.updateWaypoint(payload.itineraryId, payload.waypointId, payload.details),
      summary: () => `Updated the details of waypoint ${payload.waypointId}.`,
    }),

  /**
   * setWaypointIcon persists a new icon for a saved waypoint, writing through to
   * the backend. The optimistic patch updates it in the open itinerary so the
   * sidenav row + (on the next tile refetch) the on-map sprite pick up the change.
   */
  setWaypointIcon: (ctx, payload) =>
    writeThrough(ctx, {
      itineraryId: payload.itineraryId,
      optimistic: () => ctx.ui.getState().setWaypointIcon(payload.waypointId, payload.icon),
      persist: (api) =>
        api.persistence.updateWaypoint(payload.itineraryId, payload.waypointId, {
          icon: payload.icon,
        }),
      summary: () => `Set waypoint ${payload.waypointId} icon.`,
    }),
};

/**
 * requireDraft reads the draft that answers for the editor ({@link showingDraft}: the import's
 * or the suggestion's, while its surface shows) for a draft mutation to clone and replace. It
 * answers null when none does. A draft sink method is not reached then, since the resolver hands
 * the draft sink back only while a draft answers, so each method answers a structured failure on
 * the null branch as a floor.
 */
const requireDraft = (ctx: StudioToolContext): ItineraryDraft | null =>
  showingDraft(ctx.ui.getState());

/**
 * activeDraftId reads the identity of the working copy that answers for the editor, or null
 * when no draft does.
 *
 * A draft has no identity of its own: its ids are positions, and every edit replaces the object.
 * The session names its working copy instead (`draftId`, minted as a draft is staged and kept
 * across every edit of it), so two reads that answer the same identity are one working copy,
 * whichever writer edited it in between and however many of its entities were replaced. A draft
 * staged since (a second import, a preview read again, another suggestion) answers another, and
 * so does the other session's draft once its surface shows in place of this one's.
 */
const activeDraftId = (ctx: StudioToolContext): number | null =>
  showingDraftSession(ctx.ui.getState())?.draftId ?? null;

/**
 * writeDraft replaces the draft that answers for the editor with `next`, a draft after one edit,
 * through the setter of the session whose surface shows, which keeps the draft's identity.
 *
 * The session is named by the surface and never by which one holds a draft, so a write lands on
 * the draft the reader sees whatever the other session holds. With no draft answering it writes
 * nothing.
 */
const writeDraft = (ctx: StudioToolContext, next: ItineraryDraft): void => {
  const state = ctx.ui.getState();
  if (showingDraftSession(state) === null) {
    return;
  }

  if (showingDraftSurface(state) === "import") {
    state.setImportDraft(next);
  } else {
    state.setSuggestDraft(next);
  }
};

/**
 * mapDraftSegment returns a new draft with one segment replaced by the projection
 * of `update` over the matched segment (by client id), writing the result back
 * through {@link writeDraft}. The draft is plain data with no per-field store action,
 * so a draft edit is a clone-and-replace of the whole draft, the same stance the
 * store's draft setter contract takes (the editor mutates a working copy). It returns
 * whether a segment matched, so a caller can fail an edit that targets a segment not
 * in the draft.
 */
const mapDraftSegment = (
  ctx: StudioToolContext,
  draft: ItineraryDraft,
  segmentId: string,
  update: (segment: ItineraryDraftSegment) => ItineraryDraftSegment,
): boolean => {
  let matched = false;
  const segments = draft.segments.map((segment) => {
    if (segment.id !== segmentId) {
      return segment;
    }

    matched = true;

    return update(segment);
  });

  if (matched) {
    writeDraft(ctx, { ...draft, segments });
  }

  return matched;
};

/**
 * mapDraftWaypoint mirrors mapDraftSegment for a draft waypoint: it replaces the
 * waypoint matched by client id with `update`'s projection and writes the new
 * draft back through {@link writeDraft}, returning whether a waypoint matched.
 */
const mapDraftWaypoint = (
  ctx: StudioToolContext,
  draft: ItineraryDraft,
  waypointId: string,
  update: (waypoint: ItineraryDraft["waypoints"][number]) => ItineraryDraft["waypoints"][number],
): boolean => {
  let matched = false;
  const waypoints = draft.waypoints.map((waypoint) => {
    if (waypoint.id !== waypointId) {
      return waypoint;
    }

    matched = true;

    return update(waypoint);
  });

  if (matched) {
    writeDraft(ctx, { ...draft, waypoints });
  }

  return matched;
};

/**
 * notInDraft is the refusal a draft verb answers for an entity the draft does not hold: the
 * bus's `not-found`, with the verb and the id in the narration.
 */
const notInDraft = (verb: string, kind: "segment" | "waypoint", id: string): ToolFailure => ({
  code: "not-found",
  error: `${verb}: ${kind} ${id} not in the staged draft`,
  ok: false,
});

/**
 * resolveDraftActivitySlug resolves the REST activity slug a draft's geometry
 * recompute routes/analyzes for: the draft carries only the immutable activity
 * id, so it is mapped through the activity catalog the useActivities cache holds
 * (the same resolution segmentEditPropose does). Returns null when the catalog is
 * absent or the activity is unknown, in which case a geometry recompute cannot be
 * attempted and the commit fails with a structured error.
 */
const resolveDraftActivitySlug = (
  ctx: StudioToolContext,
  activityId: string | null,
): string | null => {
  if (!activityId) {
    return null;
  }

  const categories = ctx.api?.cache.get({ kind: "activities" });

  return categories ? (activityForId(categories, activityId)?.slug ?? null) : null;
};

/**
 * resolveActivityDefaultSpeed reads the activity's default travel speed (km/h)
 * from the catalog cache, mirroring resolveDraftActivitySlug. Null when the
 * catalog has not loaded or the activity is unknown.
 */
const resolveActivityDefaultSpeed = (
  ctx: StudioToolContext,
  activityId: string | null,
): number | null => {
  if (!activityId) {
    return null;
  }

  const categories = ctx.api?.cache.get({ kind: "activities" });
  const activity = categories ? activityForId(categories, activityId) : null;

  return defaultSpeedForActivity(activity?.capabilities ?? null);
};

/**
 * routedDraftCandidate reads the route a directions commit of a draft segment asks for, and
 * answers the candidate the draft stores for it, or the commit's refusal: `not-found` where the
 * router finds no route between the points, and `internal` where the route answered is no line.
 *
 * @param client - The client the Data API is read through.
 * @param slug - The REST slug of the draft's activity.
 * @param waypoints - The committed vias, as [lng, lat] pairs.
 */
const routedDraftCandidate = async (
  client: Mountaya,
  slug: string,
  waypoints: number[][],
): Promise<ImportCandidate | ToolFailure> => {
  const result = await client.data.directions({
    activity: toDataActivity(slug),
    waypoints,
  });
  const route = result.routes[0];
  // The router found nothing between these points, which is the request's answer.
  if (!route) {
    return {
      code: "not-found",
      error: "commit segment edit: the router found no route between these points",
      ok: false,
    };
  }

  // A route is a line. A geometry of another type is a fault of the answer, and no route
  // to store.
  const routed = route.geometry;
  if (routed.type !== "LineString") {
    return {
      code: "internal",
      error: `commit segment edit: the route answered is a ${routed.type}, where a LineString is stored`,
      ok: false,
    };
  }

  // Convert the routed result through the shared wire→live-route projector
  // (the same one the segment editor's routeFn uses) so the candidate keeps
  // its elevation summary + surface/way-type/slope analysis at rest. Without
  // this the saved draft segment's ascent and the elevation panel's profile
  // would vanish the moment the live edit closes; carrying them matches a
  // persisted edit, whose post-commit refetch reloads the same data. The
  // blocks stay null for a 2D-only route (graphqlRouteToLiveRoute leaves them
  // undefined).
  const live = graphqlRouteToLiveRoute({
    analysis: route.analysis,
    distance: route.distance,
    duration: route.duration,
    elevation: route.elevation,
    geometry: routed,
  });

  // The directions candidate's geojson is the single-level GeometryCollection
  // the wire contract uses, carrying BOTH the routed LineString AND a MultiPoint
  // of the committed vias, mirroring routedSegmentToDraft and the shape the
  // import confirm reads its vias from. Storing only the bare routed LineString here
  // drops the vias, so the confirm finds no waypoints and refuses the directions
  // segment, which needs two. The vias are the routed waypoints, already 2-D.
  const viasGeometry: MultiPoint = { coordinates: waypoints, type: "MultiPoint" };

  return {
    analysis: live.analysis ?? null,
    ascent: live.elevation?.ascent ?? null,
    descent: live.elevation?.descent ?? null,
    distance: route.distance,
    duration: route.duration,
    elevation: live.elevation ?? null,
    geojson: buildGeometryCollection([routed, viasGeometry]),
    mode: "directions",
  };
};

/**
 * analysedDraftCandidate analyses the line a freehand commit of a draft segment draws, and
 * answers the candidate the draft stores for it: the line densified along its own arc with each
 * vertex's altitude, its length, the time the travel model gives it, its elevation summary and
 * its bands. A persisted segment holds the same members, and the draft's rows, totals and profile
 * read them, which nothing computes for a staged draft later.
 *
 * The line is densified as `buildAnalyzeFn` of the routing rules densifies the live edit's
 * profile ({@link densifyFreehandLine}), so the draft and the profile drawn during the edit sample
 * the same points. That is the segment-save path's budget, so the candidate of a line drawn
 * within the positions a confirm takes for a segment holds no more than that either.
 *
 * Where `buildAnalyzeFn` answers null for a query that throws, this one lets the throw reach the
 * bus, so the status table and a host's recognizers classify it: a refusal of the agreement or a
 * timeout keeps its own code, and the draft keeps the segment as it was.
 *
 * @param client - The client the Data API is read through.
 * @param slug - The REST slug of the draft's activity.
 * @param line - The drawn line, as [lng, lat] positions.
 * @returns The `linestring` candidate the draft stores.
 * @throws What `analyzeGeometry` throws.
 */
const analysedDraftCandidate = async (
  client: Mountaya,
  slug: string,
  line: Position[],
): Promise<ImportCandidate> => {
  const densified = densifyFreehandLine(line);
  const { analysis, duration } = await client.data.analyzeGeometry({
    activity: toDataActivity(slug),
    coordinates: densified.map((position) => [...position]),
  });

  // One altitude answers each position sent, in order. A position the answer holds none for
  // stays 2-D rather than taking a zero altitude.
  const coordinates: Position[] = densified.map((position, index) => {
    const lng = position[0] ?? 0;
    const lat = position[1] ?? 0;
    const altitude = analysis.elevations[index];
    return altitude === undefined ? [lng, lat] : [lng, lat, altitude];
  });
  const elevation = graphqlElevationToSummary(analysis.elevation);

  // A collection of the one LineString, as the draft's other freehand candidates hold it. The
  // confirm accepts it in place of the bare line, and the API never answers one: a linestring
  // candidate the API proposes is the bare line, or the line beside the MultiPoint of its drawn
  // vertices. The readers flatten all three alike.
  return {
    analysis: graphqlAnalysisToEntries(analysis),
    ascent: elevation.ascent,
    descent: elevation.descent,
    distance: lineLengthMeters(densified),
    duration,
    elevation,
    geojson: buildGeometryCollection([{ coordinates, type: "LineString" }]),
    mode: "linestring",
  };
};

/**
 * appendedDraftSegment builds the draft segment a draw from scratch appends to a draft's chain,
 * from the candidate its commit computed.
 *
 * A draft segment always holds a freehand candidate. A routed draw holds its routed line as each
 * candidate, as the suggestion's own segment does: with its vias as the `directions` one, and
 * alone as the `linestring` one ({@link freehandCandidateOfRoute}, which fits a line past the
 * positions a freehand confirm takes), so a switch of engine still draws a geometry and still
 * confirms. A freehand draw holds its line and no routed candidate. The id is minted through the context's ids seam, the
 * colour is the commit's or none (`""`, which the confirm leaves out), and the segment states no
 * speed and no recommendation, since no preview measured it.
 */
const appendedDraftSegment = (
  ctx: StudioToolContext,
  candidate: ImportCandidate,
  name: string,
  color: string | undefined,
): ItineraryDraftSegment => ({
  color: color ?? "",
  directions: candidate.mode === "directions" ? candidate : null,
  id: (ctx.ids ?? studioSeamAbsences.ids).next(),
  linestring: candidate.mode === "directions" ? freehandCandidateOfRoute(candidate) : candidate,
  mode: candidate.mode,
  name,
  recommendationReason: null,
  snapLocked: false,
  speed: null,
});

/**
 * draftSink is the in-memory write surface of a staged draft, the non-persisted twin of
 * restSink. Every method writes the draft whose surface shows, the import's or the suggestion's,
 * immutably, and persists nothing: no REST call, no query-cache eviction. A geometry commit
 * recomputes the affected candidate through the Data API (the directions op in directions mode,
 * analyzeGeometry in linestring mode), so the draft segment carries the routed or analysed line
 * with its distance, duration, elevation and bands; every metadata edit (rename, recolor, icon,
 * reorder, remove) projects the new value over the matched draft entity. The commit of the
 * staged surface is what turns the finished draft into a persisted itinerary; until then the
 * draft is the only thing these writes touch.
 *
 * That commit sends the draft as it stands when it goes out, and closes the session as its create
 * lands. So while it is out every method answers `conflict` and writes nothing
 * ({@link holdShowingDraft}), and a geometry commit whose recompute lands meanwhile does too: a
 * write the commit did not send would answer `ok` and reach no itinerary.
 */
export const draftSink: MutationSink = {
  /**
   * commitSegment recomputes the edited segment's geometry against the Data API
   * and writes it into the matched draft segment's candidate. In directions mode
   * it routes the vias (the `directions` op) and stores the routed line + its
   * distance/duration into the `directions` candidate; in linestring mode it
   * analyzes the freehand line (the `analyzeGeometry` op, over the line densified along its
   * own arc) and stores the analysed line, with its altitudes, distance, duration, elevation
   * and bands, into the `linestring` candidate. A throw of the analysis reaches the bus, which
   * classifies it ({@link analysedDraftCandidate}), and nothing is written. Either way it sets
   * the segment's chosen `mode` to the committed mode so the view follows the edit.
   *
   * A commit that names no segment is a segment drawn from scratch, which is appended to the
   * draft's chain under the name the commit carries and an id the sink mints
   * ({@link appendedDraftSegment}). It is read beside the answer through
   * {@link sinkCreatedSegment}, as a created segment is. A draft's chain takes a new segment at
   * its tail alone, so one that names a gap (`insertBefore`) is refused with `draft-open`.
   *
   * The recompute is a request, and the draft goes on being edited while it is out. So the
   * candidate is written into the draft the store holds when the answer lands, over the
   * segment as it stands then: a rename, a recolor or a removal made meanwhile is kept. When
   * that draft is closed the commit answers `no-session`, and when another working copy stands
   * in its place ({@link activeDraftId}) it answers `conflict`. Either way nothing is written.
   *
   * An append is drawn from the end of the draft's last segment, so it lands only while that
   * segment is still the last one: a chain whose tail was removed, or took another segment,
   * while the recompute was out answers `not-found` and nothing is written, as an anchor the
   * chain no longer holds is refused at dispatch.
   */
  commitSegment: async (ctx, payload) => {
    const held = holdShowingDraft(ctx, "commit segment edit");
    if (held) {
      return held;
    }

    const draft = requireDraft(ctx);
    const draftId = activeDraftId(ctx);
    // The segment an append is drawn after, read before the request and again as it lands.
    const tailId = draft?.segments.at(-1)?.id ?? null;
    if (!draft) {
      return {
        code: "no-session",
        error: "commit segment edit: no staged draft shows",
        ok: false,
      };
    }

    const { name, segmentId } = payload;
    if (segmentId === undefined && payload.insertBefore) {
      return {
        code: "draft-open",
        error:
          "commit segment edit: a draft's chain takes a new segment at its tail alone, so draw it after the last segment",
        ok: false,
      };
    }

    // A new segment is appended under the name its commit carries, as the persisted path
    // creates one.
    if (segmentId === undefined && name === undefined) {
      return {
        code: "invalid-input",
        error: "commit segment edit: a new segment needs a name",
        ok: false,
      };
    }

    if (segmentId !== undefined && !draft.segments.some((segment) => segment.id === segmentId)) {
      return notInDraft("commit segment edit", "segment", segmentId);
    }

    if (!ctx.api?.client) {
      return { code: "no-api", error: "commit segment edit: no data-api seam", ok: false };
    }

    const slug = resolveDraftActivitySlug(ctx, draft.activityId);
    if (!slug) {
      return {
        code: "not-found",
        error: "commit segment edit: cannot resolve the draft activity",
        ok: false,
      };
    }

    const graphql = ctx.api.client;
    const waypoints = payload.coordinates.map((coordinate) => [...coordinate]);

    let nextCandidate: ImportCandidate;
    if (payload.mode === "directions") {
      const routed = await routedDraftCandidate(graphql, slug, waypoints);
      if ("ok" in routed) {
        return routed;
      }

      nextCandidate = routed;
    } else {
      nextCandidate = await analysedDraftCandidate(graphql, slug, payload.coordinates);
    }

    // A commit of the draft sent while the recompute was out has the draft as it stood then.
    const heldAtLanding = holdShowingDraft(ctx, "commit segment edit");
    if (heldAtLanding) {
      return heldAtLanding;
    }

    // The draft as the store holds it now, which is not the one read before the request.
    const landed = requireDraft(ctx);
    if (!landed) {
      return {
        code: "no-session",
        error: "commit segment edit: the staged draft closed before the recompute answered",
        ok: false,
      };
    }

    if (draftId === null || activeDraftId(ctx) !== draftId) {
      return {
        code: "conflict",
        error:
          "commit segment edit: another draft took the place of the one this edit was " +
          "computed for; nothing was written",
        ok: false,
      };
    }

    if (segmentId === undefined) {
      if ((landed.segments.at(-1)?.id ?? null) !== tailId) {
        return {
          code: "not-found",
          error:
            "commit segment edit: the draft's last segment changed while the recompute was " +
            "out, so the segment drawn after it has no place; nothing was written",
          ok: false,
        };
      }

      const appended = appendedDraftSegment(ctx, nextCandidate, name ?? "", payload.color);
      const next = { ...landed, segments: [...landed.segments, appended] };
      writeDraft(ctx, next);

      return createdAs(
        createdSegments,
        { ok: true, summary: `Added draft segment “${appended.name}”.` },
        draftToView(next).segments.at(-1) ?? null,
      );
    }

    const matched = mapDraftSegment(ctx, landed, segmentId, (segment) =>
      payload.mode === "directions"
        ? { ...segment, directions: nextCandidate, mode: "directions" }
        : { ...segment, linestring: nextCandidate, mode: "linestring" },
    );
    if (!matched) {
      return notInDraft("commit segment edit", "segment", segmentId);
    }

    return { ok: true, summary: `Saved draft segment ${segmentId}.` };
  },

  /**
   * commitWaypoint writes the committed waypoint draft attributes (position, icon, name) into
   * the matched draft waypoint. A draft waypoint has no color: its marker takes the activity's
   * tint until the confirm persists it, so the session's color is not written, as
   * `recolorWaypoint` refuses for the same reason.
   *
   * A `create` appends a draft waypoint to the draft's list, under the id the payload carries
   * (minted once, by the verb, through the context's ids seam), as a segment drawn from scratch
   * is appended to the chain. It is read
   * beside the answer through {@link sinkCreatedWaypoint}, as a created waypoint is, and the
   * confirm sends it with the rest.
   */
  commitWaypoint: async (ctx, payload) => {
    const held = holdShowingDraft(ctx, "commit waypoint edit");
    if (held) {
      return held;
    }

    const draft = requireDraft(ctx);
    if (!draft) {
      return {
        code: "no-session",
        error: "commit waypoint edit: no staged draft shows",
        ok: false,
      };
    }

    if (payload.intent === "create") {
      const added: ItineraryDraftWaypoint = {
        geojson: payload.geojson,
        icon: payload.icon,
        id: payload.waypointId,
        mode: payload.mode,
        name: payload.name,
      };
      const next = { ...draft, waypoints: [...draft.waypoints, added] };
      writeDraft(ctx, next);

      return createdAs(
        createdWaypoints,
        { ok: true, summary: `Added draft waypoint “${added.name}”.` },
        draftToView(next).waypoints.at(-1) ?? null,
      );
    }

    const matched = mapDraftWaypoint(ctx, draft, payload.waypointId, (waypoint) => ({
      ...waypoint,
      geojson: payload.geojson,
      icon: payload.icon,
      // A name left blank follows the rule the persisted path follows (blankNameWrite): a
      // point of interest is never unnamed and keeps its name, and a point takes the blank,
      // which the confirm sends as no name at all.
      name: payload.name.trim() === "" && waypoint.mode === "poi" ? waypoint.name : payload.name,
    }));
    if (!matched) {
      return notInDraft("commit waypoint edit", "waypoint", payload.waypointId);
    }

    return { ok: true, summary: `Saved draft waypoint ${payload.waypointId}.` };
  },

  /** recolorSegment recolors the matched draft segment. */
  recolorSegment: async (ctx, payload) => {
    const held = holdShowingDraft(ctx, "recolor segment");
    if (held) {
      return held;
    }

    const draft = requireDraft(ctx);
    if (!draft) {
      return { code: "no-session", error: "recolor segment: no staged draft shows", ok: false };
    }

    const matched = mapDraftSegment(ctx, draft, payload.segmentId, (segment) => ({
      ...segment,
      color: payload.color,
    }));
    if (!matched) {
      return notInDraft("recolor segment", "segment", payload.segmentId);
    }

    return { ok: true, summary: `Recolored draft segment ${payload.segmentId}.` };
  },

  /**
   * recolorWaypoint is unsupported on a draft: the draft waypoint shape carries
   * no color field (its marker uses the activity tint until the confirm persists
   * it), so there is nothing to write. It surfaces a structured failure rather
   * than a silent success so the import editor does not offer a recolor control
   * that does nothing. The payload is unread, hence omitted.
   */
  recolorWaypoint: async (ctx) => {
    const held = holdShowingDraft(ctx, "recolor waypoint");
    if (held) {
      return held;
    }

    if (!requireDraft(ctx)) {
      return { code: "no-session", error: "recolor waypoint: no staged draft shows", ok: false };
    }

    return {
      code: "draft-open",
      error: "recolor waypoint: draft waypoints have no color",
      ok: false,
    };
  },

  /**
   * removeSegment drops the matched segment from the draft. Deletion is ends-only,
   * mirroring the rule the API enforces on a persisted chain, which shrinks from its
   * ends only: the first or the last draft segment may be removed, so the draft stays
   * a continuous chain the confirm can snap end-to-end. Dropping the head simply
   * promotes its successor, which has nothing before it to meet. An interior target
   * is rejected rather than leaving a gap mid-chain.
   */
  removeSegment: async (ctx, payload) => {
    const held = holdShowingDraft(ctx, "remove segment");
    if (held) {
      return held;
    }

    const draft = requireDraft(ctx);
    if (!draft) {
      return { code: "no-session", error: "remove segment: no staged draft shows", ok: false };
    }

    const index = draft.segments.findIndex((segment) => segment.id === payload.segmentId);
    if (index === -1) {
      return notInDraft("remove segment", "segment", payload.segmentId);
    }

    // The chain-shape refusal, under the code the persisted delete answers it with: the chain's
    // state forbids it, a conflict.
    if (index !== 0 && index !== draft.segments.length - 1) {
      return {
        code: "conflict",
        error: "remove segment: only the first or the last draft segment may be deleted",
        ok: false,
      };
    }

    const segments = draft.segments.filter((segment) => segment.id !== payload.segmentId);
    writeDraft(ctx, { ...draft, segments });

    return { ok: true, summary: `Deleted draft segment ${payload.segmentId}.` };
  },

  /** removeWaypoint drops the matched waypoint from the draft. */
  removeWaypoint: async (ctx, payload) => {
    const held = holdShowingDraft(ctx, "remove waypoint");
    if (held) {
      return held;
    }

    const draft = requireDraft(ctx);
    if (!draft) {
      return { code: "no-session", error: "remove waypoint: no staged draft shows", ok: false };
    }

    const waypoints = draft.waypoints.filter((waypoint) => waypoint.id !== payload.waypointId);
    if (waypoints.length === draft.waypoints.length) {
      return notInDraft("remove waypoint", "waypoint", payload.waypointId);
    }

    writeDraft(ctx, { ...draft, waypoints });

    return { ok: true, summary: `Deleted draft waypoint ${payload.waypointId}.` };
  },

  /**
   * renameItinerary renames the draft itinerary by writing the new name onto the
   * open draft session (the draft's name lives on the session, not inside the
   * draft's segment/waypoint lists), so the shell's name field reflects the edit.
   * The name lives per-session, so it writes through the import OR the suggest name
   * setter, by the surface that shows.
   */
  renameItinerary: async (ctx, payload) => {
    const held = holdShowingDraft(ctx, "rename itinerary");
    if (held) {
      return held;
    }

    const state = ctx.ui.getState();
    if (!showingDraftSession(state)) {
      return { code: "no-session", error: "rename itinerary: no active draft", ok: false };
    }

    if (showingDraftSurface(state) === "import") {
      state.setImportName(payload.name);
    } else {
      state.setSuggestName(payload.name);
    }

    return { ok: true, summary: `Renamed draft itinerary to “${payload.name}”.` };
  },

  /** renameSegment renames the matched draft segment. */
  renameSegment: async (ctx, payload) => {
    const held = holdShowingDraft(ctx, "rename segment");
    if (held) {
      return held;
    }

    const draft = requireDraft(ctx);
    if (!draft) {
      return { code: "no-session", error: "rename segment: no staged draft shows", ok: false };
    }

    const matched = mapDraftSegment(ctx, draft, payload.segmentId, (segment) => ({
      ...segment,
      name: payload.name,
    }));
    if (!matched) {
      return notInDraft("rename segment", "segment", payload.segmentId);
    }

    return { ok: true, summary: `Renamed draft segment to “${payload.name}”.` };
  },

  /**
   * renameWaypoint renames the matched draft waypoint.
   *
   * A null name clears a draft point's, which the draft holds as the empty string and the
   * confirm sends as no name at all. A draft point of interest is never unnamed, so a clear of
   * one is refused ({@link nameClearRefused}), as the persisted path refuses it.
   */
  renameWaypoint: async (ctx, payload) => {
    const held = holdShowingDraft(ctx, "rename waypoint");
    if (held) {
      return held;
    }

    const draft = requireDraft(ctx);
    if (!draft) {
      return { code: "no-session", error: "rename waypoint: no staged draft shows", ok: false };
    }

    const { name } = payload;
    const renamed = draft.waypoints.find((waypoint) => waypoint.id === payload.waypointId);
    if (name === null && renamed?.mode === "poi") {
      return nameClearRefused();
    }

    const matched = mapDraftWaypoint(ctx, draft, payload.waypointId, (waypoint) => ({
      ...waypoint,
      name: name ?? "",
    }));
    if (!matched) {
      return notInDraft("rename waypoint", "waypoint", payload.waypointId);
    }

    return {
      ok: true,
      summary:
        name === null
          ? `Cleared the name of draft waypoint ${payload.waypointId}.`
          : `Renamed draft waypoint to “${name}”.`,
    };
  },

  /**
   * setSegmentSpeed writes the suggested speed (km/h, null = the activity default)
   * onto the matched draft segment. It persists nothing: the confirm threads the
   * draft speed into the wire params, where the server computes the segment
   * duration from it. A pure store write keyed on the segment's client id.
   */
  setSegmentSpeed: async (ctx, payload) => {
    const held = holdShowingDraft(ctx, "set segment speed");
    if (held) {
      return held;
    }

    const draft = requireDraft(ctx);
    if (!draft) {
      return { code: "no-session", error: "set segment speed: no staged draft shows", ok: false };
    }

    const matched = mapDraftSegment(ctx, draft, payload.segmentId, (segment) => ({
      ...segment,
      speed: payload.speed,
    }));
    if (!matched) {
      return notInDraft("set segment speed", "segment", payload.segmentId);
    }

    return {
      ok: true,
      summary:
        payload.speed === null
          ? `Cleared draft segment ${payload.segmentId} speed.`
          : `Set draft segment ${payload.segmentId} speed to ${payload.speed} km/h.`,
    };
  },

  /**
   * setWaypointDetails REFUSES against a draft, and that is the scope rather than a gap.
   *
   * A draft waypoint comes from a GPX or KML import, and neither format carries services, a
   * cut-off or a contact: `ProposedWaypoint` has nowhere to put them, so there is nothing for
   * an import to propose and nothing for this to project. The place details are set once the
   * itinerary is persisted and the row is a real waypoint.
   *
   * A structured refusal rather than a silent success: a tool that reported `ok` while writing
   * nothing would tell the agent the edit landed.
   */
  setWaypointDetails: async () => ({
    code: "draft-open",
    error: "set waypoint details: a staged draft carries no place details to set",
    ok: false,
  }),

  /** setWaypointIcon sets the icon on the matched draft waypoint. */
  setWaypointIcon: async (ctx, payload) => {
    const held = holdShowingDraft(ctx, "set waypoint icon");
    if (held) {
      return held;
    }

    const draft = requireDraft(ctx);
    if (!draft) {
      return { code: "no-session", error: "set waypoint icon: no staged draft shows", ok: false };
    }

    const matched = mapDraftWaypoint(ctx, draft, payload.waypointId, (waypoint) => ({
      ...waypoint,
      icon: payload.icon,
    }));
    if (!matched) {
      return notInDraft("set waypoint icon", "waypoint", payload.waypointId);
    }

    return { ok: true, summary: `Set draft waypoint ${payload.waypointId} icon.` };
  },
};

/**
 * resolveMutationSink is the single selection point for the editor mutation tools: it answers
 * the draft sink while a draft answers for the editor ({@link showingDraft}: the import's or the
 * suggestion's, while its surface shows) and the rest sink otherwise.
 *
 * Every editor mutation tool routes its write through the sink this resolves, so one branch
 * decides which target a write reaches.
 */
export const resolveMutationSink = (ctx: StudioToolContext): MutationSink =>
  showingDraft(ctx.ui.getState()) ? draftSink : restSink;

/**
 * draftOpenError is the structured refusal a persisted-itinerary-only verb returns
 * while a draft owns the editor. It is shaped exactly like the other shared refusals
 * (a tagged code plus a `${verb}: reason` message) so a surface branches on the code
 * and the log line still names which verb was asked for.
 */
const draftOpenError = (verb: string): ToolFailure => ({
  code: "draft-open",
  error: `${verb}: an import or suggestion draft is open in the editor`,
  ok: false,
});

/**
 * guardNoActiveDraft refuses a verb that has no meaning against a draft, returning
 * the structured {@link draftOpenError} when one is open and null otherwise.
 *
 * It is the counterpart of {@link resolveMutationSink}: that resolver exists because
 * a verb has a draft target AND a persisted target, and this guard marks the verbs
 * that have only the second. Grouping, splitting, merging, inserting into the chain,
 * changing an engine, publishing, and duplicating are all server operations on stored
 * rows (a proposal has no rows, no group entity, no publication, and no id to copy),
 * so without the guard they would write straight through to the persisted itinerary
 * the user is not looking at, or bottom out in a `not-found` naming an itinerary that
 * is simply not what is on screen.
 *
 * A draft owns the editor only while its surface shows ({@link showingDraft}).
 *
 * `verb` is the same human phrase the module's other refusals lead with, so one tool
 * reports one name whichever way it is refused. ctx is the first positional parameter.
 */
export const guardNoActiveDraft = (ctx: StudioToolContext, verb: string): ToolFailure | null =>
  showingDraft(ctx.ui.getState()) ? draftOpenError(verb) : null;
