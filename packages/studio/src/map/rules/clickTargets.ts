import type { TileSchema } from "@mountaya/client";
import {
  ITINERARY_LINE_SOURCE_LAYER,
  ITINERARY_POINT_SOURCE_LAYER,
} from "@mountaya/elements/layers";
import type { FeatureHit } from "@mountaya/elements/map-client";

import type { StudioToolInputs } from "../../bus/contracts/studioTools.js";
import type { UiState } from "../../chrome/stores/uiStore.js";
import { collabLockKey, collabResourceKey } from "../../collab/stores/collab.js";
import { hasUuidShape } from "../../data/rules/uuid.js";
import { showingDraftSurface } from "../../itinerary/rules/draftSurface.js";
import type { Zone } from "../../rules/types.js";
import { canEditOwnedResource } from "../../viewer/rules/ownership.js";

/**
 * ItineraryClickTarget is what a click on an itinerary's rendered geometry is aimed at, in each
 * of the ways a click is read.
 *
 * - `segment`: the segment under the click, which the click selects. `edit` is whether the click
 *   also opens that segment's geometry for editing.
 * - `waypoint`: the waypoint under the click, which the click selects. `details` is whether the
 *   click also opens the waypoint's details.
 * - `itinerary`: the itinerary the clicked feature belongs to, which the click opens for
 *   editing.
 */
export type ItineraryClickTarget =
  | { readonly edit: boolean; readonly kind: "segment"; readonly segmentId: string }
  | { readonly details: boolean; readonly kind: "waypoint"; readonly waypointId: string }
  | { readonly itineraryId: string; readonly kind: "itinerary" };

/**
 * ItineraryTileFeature is what one feature of an itinerary's tiles draws: a segment's line or a
 * waypoint's marker, with the id the tiles state for it.
 */
export interface ItineraryTileFeature {
  /** The id of the segment or the waypoint, as the tiles state it. */
  readonly id: string;
  readonly kind: "segment" | "waypoint";
}

/** attributeOf reads one string attribute off a tile feature, or null where it states none. */
const attributeOf = (hit: Pick<FeatureHit, "properties">, name: string): string | null => {
  const value = hit.properties[name];

  return typeof value === "string" && value !== "" ? value : null;
};

/**
 * itineraryTileFeature reads a tile feature as the segment or the waypoint it draws, or answers
 * null for a feature that draws neither, which is what a start or an end flag is.
 *
 * The id is the attribute the tiles carry, `waypoint_id` on a marker and `segment_id` on a line,
 * and an attribute that is empty or no string states none. The feature's own id is never read:
 * a vector tile's is a number, which no id of an itinerary is, and the tiles leave it unset. A
 * click ({@link itineraryClickTarget}) and a hover both read a feature through this function, so
 * the row a hover lights is the one a click selects.
 *
 * @example
 * ```ts
 * declare const hit: FeatureHit;
 * const feature = itineraryTileFeature(hit);
 * if (feature?.kind === "waypoint") {
 *   console.log(`The pointer is over waypoint ${feature.id}.`);
 * }
 * ```
 */
export const itineraryTileFeature = (
  hit: Pick<FeatureHit, "properties">,
): ItineraryTileFeature | null => {
  const waypointId = attributeOf(hit, "waypoint_id");
  if (waypointId !== null) {
    return { id: waypointId, kind: "waypoint" };
  }

  const segmentId = attributeOf(hit, "segment_id");

  return segmentId === null ? null : { id: segmentId, kind: "segment" };
};

/**
 * drawnByItinerary reads whether a tile feature is one an itinerary's layers draw: a line, a
 * marker, or a start or end flag.
 *
 * Each states the itinerary it belongs to (`itinerary_id`), and a line or a marker states its own
 * id beside it ({@link itineraryTileFeature}). A feature that states none of them is another
 * overlay's, a zone's among them, so a surface that reads a click on a zone through it leaves the
 * itinerary's own features to the itinerary's selection.
 */
export const drawnByItinerary = (hit: Pick<FeatureHit, "properties">): boolean =>
  attributeOf(hit, "itinerary_id") !== null || itineraryTileFeature(hit) !== null;

/**
 * itineraryLayerIdsOf answers the ids of the layers that draw an itinerary's lines and markers
 * among `sources`, found by their source layer (`ITINERARY_LINE_SOURCE_LAYER` and
 * `ITINERARY_POINT_SOURCE_LAYER` of `@mountaya/elements/layers`), the lines first.
 *
 * One list for both kinds. A map client hit-tests a subscription's layers together and reports
 * the topmost feature, so a marker standing on its leg is one answer, the marker.
 */
export const itineraryLayerIdsOf = (sources: readonly TileSchema.TileSource[]): string[] => {
  const lines: string[] = [];
  const points: string[] = [];
  for (const source of sources) {
    for (const layer of source.layers) {
      if (layer.source_layer === ITINERARY_LINE_SOURCE_LAYER) {
        lines.push(layer.id);
      } else if (layer.source_layer === ITINERARY_POINT_SOURCE_LAYER) {
        points.push(layer.id);
      }
    }
  }

  return [...lines, ...points];
};

/**
 * itineraryClickTarget reads a click on an itinerary's rendered geometry as one of the things
 * it can be aimed at, or answers null when the click is not aimed at that one.
 *
 * `kind` is the reading asked for. A map surface asks `segment` for a feature of the line
 * layers, `waypoint` for a feature of the point layers, and `itinerary` for a feature of
 * either, so a click on a line asks twice and each answer drives its own tools.
 *
 * `state` is the studio's UI state at the moment of the click, read then and never held:
 * collaborators' locks land continuously, and a gate read at subscription time would be stale
 * by the time a click arrives.
 *
 * `readOnly` marks a surface that shows one fixed itinerary to a visitor, an embed or a share
 * link. It keeps every answer that moves focus or reads (a selection, a waypoint's details) and
 * drops the ones that change what the surface shows (a geometry edit, opening another
 * itinerary).
 *
 * **As a segment.** The id is the feature's `segment_id` attribute, read through
 * {@link itineraryTileFeature}, and a feature that states none answers null: a marker and a
 * start or end flag are aimed at no segment, and neither is a feature whose only id is the
 * tile's own number. `edit` holds when all of these do: the
 * surface is not read-only, the segment belongs to the itinerary that is open, no import or
 * suggest surface shows over that itinerary, no agent run is driving, no split point is being
 * picked (that click is aimed at the segment because the split goes there), and no collaborator
 * holds the segment's lock. The surface and the lock checks are a courtesy that saves a refused
 * dispatch: `studio.itinerary.segment.editBegin` refuses the itinerary behind a showing surface,
 * acquires the lock, and is the authority.
 *
 * **As a waypoint.** The id is the feature's `waypoint_id` attribute, read through
 * {@link itineraryTileFeature}, and a feature that states none answers null. `details` holds
 * when an itinerary is open and the feature's `itinerary_id` is its id: the details are read
 * out of the open itinerary, so another itinerary's marker has none to show there, and with no
 * itinerary open no marker has.
 *
 * **As an itinerary.** The id is the feature's `itinerary_id` attribute. The answer is null on
 * a read-only surface, for a feature that carries no such id, and for the itinerary that is
 * already open, which a click would otherwise refetch and reframe.
 *
 * @example
 * ```ts
 * declare const client: MapClient;
 * declare const lineLayerIds: string[];
 *
 * client.onFeatureClick(lineLayerIds, (hit) => {
 *   const target = itineraryClickTarget("segment", hit, store.getState(), false);
 *   if (target?.kind === "segment") {
 *     void bus.dispatch(ctx, "studio.itinerary.segment.select", {
 *       segmentId: target.segmentId,
 *     });
 *   }
 * });
 * ```
 */
export const itineraryClickTarget = (
  kind: ItineraryClickTarget["kind"],
  hit: Pick<FeatureHit, "properties">,
  state: Pick<
    UiState,
    | "activeItinerary"
    | "agentDriving"
    | "collabByResource"
    | "importSession"
    | "openContent"
    | "segmentSplitPick"
    | "suggestSession"
  >,
  readOnly: boolean,
): ItineraryClickTarget | null => {
  const itinerary = state.activeItinerary;
  const feature = itineraryTileFeature(hit);

  if (kind === "segment") {
    if (feature?.kind !== "segment") {
      return null;
    }

    const segmentId = feature.id;

    const editable =
      !readOnly &&
      itinerary !== null &&
      itinerary.segments.some((segment) => segment.id === segmentId) &&
      showingDraftSurface(state) === null &&
      !state.agentDriving &&
      state.segmentSplitPick === null &&
      state.collabByResource[collabResourceKey({ id: itinerary.id, kind: "itineraries" })]?.locks[
        collabLockKey("segment", segmentId)
      ] === undefined;

    return { edit: editable, kind, segmentId };
  }

  if (kind === "waypoint") {
    return feature?.kind === "waypoint"
      ? {
          details: itinerary !== null && hit.properties.itinerary_id === itinerary.id,
          kind,
          waypointId: feature.id,
        }
      : null;
  }

  const itineraryId = hit.properties.itinerary_id;
  if (readOnly || typeof itineraryId !== "string" || itineraryId.length === 0) {
    return null;
  }

  return itinerary?.id === itineraryId ? null : { itineraryId, kind };
};

/**
 * ZoneClickTarget is what a click on a zone's rendered area does.
 *
 * - `edit` opens the zone for editing (`studio.zone.openForEdit`): its canonical geometry is
 *   fetched and framed, and its reshape is armed.
 * - `view` opens the zone read-only (`studio.zone.openForView`): bound and framed, with no
 *   engine armed, so a reader never starts an edit they could not save.
 * - `reshape` resumes the reshape of the zone that is already open, in place
 *   (`studio.zone.editBegin` with `input`): no fetch and no camera move.
 */
export type ZoneClickTarget =
  | { readonly kind: "edit"; readonly zoneId: string }
  | { readonly kind: "view"; readonly zoneId: string }
  | { readonly input: StudioToolInputs["studio.zone.editBegin"]; readonly kind: "reshape" };

/**
 * zoneClickTarget reads a click on a zone's rendered area as the verb it drives, or answers
 * null when it drives none.
 *
 * - `hit` is the clicked tile feature. The zone's id is its `id` attribute, with the feature id
 *   as the fallback, and the click answers null unless that value is shaped like a UUID.
 * - `activeZone` is the zone the panel is open for, or null.
 * - `userId` and `writableOrganizationIds` are the viewer's, read by `canEditOwnedResource`:
 *   an organization's zone is editable by a member who may write to that organization, whoever
 *   created it, and a personal zone, which belongs to no organization, by its creator alone.
 *
 * **The open zone.** A click on it resumes its reshape, which is how a reader who left
 * geometry editing with Escape gets back into it. It answers null when there is no reshape to
 * resume: the viewer may not edit the zone, its geometry is no polygon, or it is computed from
 * a stored query (`source`). A computed zone's shape follows its query, and reshaping it by
 * hand replaces that query for good, so that is an explicit action in the panel and never a
 * click.
 *
 * **Any other zone.** Editability is read off the tile feature, whose `created_by` and
 * `organization_id` attributes carry the owner, and decides between `edit` and `view`.
 *
 * A surface asks only while no edit engine is armed: an edit owns the map until it commits or
 * cancels.
 *
 * @example
 * ```ts
 * declare const hit: FeatureHit;
 * declare const userId: string;
 * declare const writableOrgIds: ReadonlySet<string>;
 *
 * const target = zoneClickTarget(hit, store.getState().activeZone, userId, writableOrgIds);
 * if (target?.kind === "reshape") {
 *   void bus.dispatch(ctx, "studio.zone.editBegin", target.input);
 * }
 * ```
 */
export const zoneClickTarget = (
  hit: Pick<FeatureHit, "id" | "properties">,
  activeZone: Zone | null,
  userId: string | null | undefined,
  writableOrganizationIds: ReadonlySet<string>,
): ZoneClickTarget | null => {
  // A vector tile cannot carry a UUID as its numeric feature id, and after a tile refresh the
  // renderer may hand back a bare integer in that position. That integer is never a zone id, and
  // opening it answers not found, so the click is refused on the id's shape before it opens
  // anything.
  const zoneId = hit.properties.id ?? hit.id;
  if (typeof zoneId !== "string" || !hasUuidShape(zoneId)) {
    return null;
  }

  if (activeZone?.id === zoneId) {
    const geometry = activeZone.geojson.geometry;
    const editable = canEditOwnedResource(
      { createdById: activeZone.created_by.id, organizationId: activeZone.organization_id },
      userId,
      writableOrganizationIds,
    );
    if (!editable || geometry.type !== "Polygon" || activeZone.source) {
      return null;
    }

    return {
      input: {
        intent: "edit",
        level: activeZone.level,
        mode: activeZone.mode,
        seedGeometry: geometry,
        zoneId,
      },
      kind: "reshape",
    };
  }

  const createdBy = hit.properties.created_by;
  const organizationId = hit.properties.organization_id;
  const editable = canEditOwnedResource(
    {
      createdById: typeof createdBy === "string" ? createdBy : null,
      organizationId: typeof organizationId === "string" ? organizationId : null,
    },
    userId,
    writableOrganizationIds,
  );

  return { kind: editable ? "edit" : "view", zoneId };
};
