import { useCallback, useEffect, useMemo } from "react";

import type { TileSource } from "@mountaya/elements";
import type { FeatureHit, FeatureSubscriptionOptions, MapClient } from "@mountaya/elements/editor";
import { useMountayaLayersManifest } from "@mountaya/elements-react";
import {
  type ItineraryTileFeature,
  itineraryClickTarget,
  itineraryLayerIdsOf,
  itineraryTileFeature,
  mapInteractionScope,
  type ToolResult,
} from "@mountaya/studio";

import { useBeginSegmentEdit } from "../../headless/hooks/useBeginSegmentEdit.js";
import { useStudioFailureAlert } from "../../headless/hooks/useStudioFailureAlert.js";
import { useUiStore } from "../../headless/hooks/useUiStore.js";
import { useCapability } from "../../headless/providers/studio.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { useItineraryEditable } from "../../itinerary/hooks/useItineraryEditable.js";
import { type StudioMapSeams, useStudioMapEditSeams } from "./useStudioMapEditSeams.js";

/** The sections these words come from: this module's own. */
const SECTIONS = ["segmentEditor"] as const;

/**
 * ItineraryFeature is what one feature of the itinerary's layers draws: a segment's line or a
 * waypoint's marker, with the id the tiles state for it.
 */
interface ItineraryFeature {
  readonly id: string;
  readonly kind: "segment" | "waypoint";
}

/** attributeOf reads one string attribute off a tile feature, or null where it states none. */
const attributeOf = (hit: FeatureHit, name: string): string | null => {
  const value = hit.properties[name];

  return typeof value === "string" && value !== "" ? value : null;
};

/**
 * itineraryFeatureOf reads a tile feature as the segment or the waypoint it draws, or null for a
 * feature that draws neither, which is what the start and end flags are.
 *
 * The id is the attribute the tiles carry, `waypoint_id` on a marker and `segment_id` on a line.
 * A vector tile's own feature id is a number, which no id of an itinerary is, and the tiles leave
 * it unset, so it is never read. A click and a hover both read a feature through this function,
 * so the row a hover lights is the one a click selects.
 */
const itineraryFeatureOf = (hit: FeatureHit): ItineraryFeature | null => {
  const waypointId = attributeOf(hit, "waypoint_id");
  if (waypointId !== null) {
    return { id: waypointId, kind: "waypoint" };
  }

  const segmentId = attributeOf(hit, "segment_id");

  return segmentId === null ? null : { id: segmentId, kind: "segment" };
};

/**
 * drawnByItinerary reads whether a tile feature is one the itinerary's layers draw: a line, a
 * marker, or a start or end flag.
 *
 * Each states the itinerary it belongs to (`itinerary_id`), and a line or a marker states its
 * own id beside it. A feature that states none of them is another overlay's, a zone's among
 * them. The zone's selection reads a click through it, to leave the itinerary's own features
 * to this module's hook.
 */
export const drawnByItinerary = (hit: FeatureHit): boolean =>
  attributeOf(hit, "itinerary_id") !== null || itineraryFeatureOf(hit) !== null;

/**
 * itineraryLayerIdsOf answers the ids of the layers that draw an itinerary's lines and markers
 * among `sources`, found by their stable source layer.
 *
 * One list for both kinds. The map client hit-tests a subscription's layers together and reports
 * the topmost feature, so a marker standing on its leg is one answer, the marker.
 */
export const itineraryLayerIdsOf = (sources: readonly TileSource[]): string[] => {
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
 * ItineraryClickSeams is what a click on the itinerary's geometry is dispatched through: the bus
 * and its context, the begin-edit assembler the sidenav row shares, the reporter of a begin that
 * was refused, whether the surface is read-only, and whether the reader may edit the open
 * itinerary.
 */
interface ItineraryClickSeams extends Pick<StudioMapSeams, "bus" | "context"> {
  readonly beginSegmentEdit: ReturnType<typeof useBeginSegmentEdit>;
  /** Whether the reader may edit the open itinerary, as its segment list answers it. */
  readonly editable: boolean;
  readonly readOnly: boolean;
  readonly reportBeginRefusal: (result: ToolResult | null) => void;
}

/**
 * dispatchItineraryClick reads one clicked feature and dispatches what the click means: the
 * segment's or the waypoint's selection, the edit or the details that follow it, and the open of
 * the itinerary the feature belongs to.
 *
 * Every gate is read off the store when the click lands and none is subscribed, so a lock frame
 * from a peer re-binds no listener.
 */
const dispatchItineraryClick = (
  hit: FeatureHit,
  { beginSegmentEdit, bus, context, editable, readOnly, reportBeginRefusal }: ItineraryClickSeams,
): void => {
  const state = context.ui.getState();
  const feature = itineraryTileFeature(hit);

  if (feature?.kind === "segment") {
    // A segment line of the OPEN itinerary selects its segment and also opens it for editing,
    // so the route on the map is as direct a way in as the sidenav row: the same assembler the
    // row uses builds the payload, so both arm the engine with byte-identical arguments. The
    // rule reads `segment_id` off the hit itself, and answers nothing for a closed itinerary's
    // line, whose click opens that itinerary below and selects nothing.
    const target = itineraryClickTarget("segment", hit, state, readOnly);
    if (target?.kind === "segment") {
      void bus.dispatch(context, "studio.itinerary.segment.select", {
        segmentId: target.segmentId,
      });

      // MapLibre fires `click` twice for a double-click, and there is no rename gesture on
      // the map to debounce against. The second dispatch is harmless: the begin gate allows
      // an idempotent re-arm of the same segment in the same mode, and the store absorbs an
      // unchanged seed as a true no-op, so the open draft and its undo history survive.
      //
      // The rule answers no edit behind a showing import or suggest surface, where a begin is
      // refused: the click selects and stops there. A reader who may not edit the itinerary is
      // offered no edit by its segment list, and the line on the map offers none either.
      if (target.edit && editable) {
        void beginSegmentEdit(target.segmentId).then(reportBeginRefusal);
      }
    }
  }

  if (feature?.kind === "waypoint") {
    // A click on a waypoint's marker selects it AND opens the place's details, which is the
    // whole reason a marker is worth clicking: an author reaches its services and its
    // cut-off in one gesture, and a visitor on an embed or a share link gets the same facts
    // as a read-only card. The dialog decides which of the two it is from the capability
    // set, so this is the same dispatch on every surface.
    const target = itineraryClickTarget("waypoint", hit, state, readOnly);
    if (target?.kind === "waypoint") {
      void bus.dispatch(context, "studio.itinerary.waypoint.select", {
        waypointId: target.waypointId,
      });

      if (target.details) {
        void bus.dispatch(context, "studio.itinerary.waypoint.detailsOpen", {
          waypointId: target.waypointId,
        });
      }
    }
  }

  // A click on a closed itinerary opens it, and does nothing more: no segment and no waypoint
  // is selected first, so the itinerary opens exactly as picking it in the side panel opens it,
  // with every marker and both flags at full strength. That holds for a start or end flag too,
  // which is neither a segment nor a waypoint.
  const opened = itineraryClickTarget("itinerary", hit, state, readOnly);
  if (opened?.kind === "itinerary") {
    void bus.dispatch(context, "studio.itinerary.openForEdit", {
      itineraryId: opened.itineraryId,
    });
  }
};

/**
 * followItineraryHover subscribes to the pointer over the itinerary's layers and writes the
 * hovered feature into the store's hover slot, through the bus. It answers its release, which
 * clears the slot and detaches.
 *
 * Hovering any itinerary geometry shows the pointer cursor so the line and the waypoints read
 * as clickable rather than as something to pan (the map client's onFeatureHover owns that write:
 * pointer on enter, cleared on leave), and lights the matching row in the editor list. Hovering
 * the map and hovering the list are the same gesture aimed at the same thing from opposite
 * sides, so each lights the other and the two surfaces read as one.
 *
 * The hover slot is NOT the emphasis channel, deliberately. Emphasis is written by the sidenav
 * on every row enter and leave; a map-side write of the same slot would have every map
 * mouseleave clobber the dim the list had just asked for. Here the map writes and the list
 * reads, which is the exact mirror, so neither direction can overwrite the other.
 *
 * Only the OPEN itinerary's features are reported: a studio can show many itineraries, and
 * there is no row to light for one that is not open. The feature is read as a click reads it,
 * through `itineraryTileFeature`. `options` is the subscription's own narrowing, the one the
 * click takes too, so the pointer cursor shows exactly where a click would do something.
 *
 * The seam re-reports on every hit-test, at most once per animation frame, so sliding from one
 * segment onto the next is followed, which means the dispatch has to be de-duplicated here:
 * `hovered` holds what was last sent, so the bus sees one call per feature crossed rather than
 * one per frame. One subscription covers the lines and the markers, so a pointer on a marker
 * that stands on its leg is told the marker alone: two subscriptions sharing the slot would each
 * report their own feature on every hit-test.
 */
const followItineraryHover = (
  client: MapClient,
  layerIds: string[],
  { bus, context }: Pick<StudioMapSeams, "bus" | "context">,
  options: FeatureSubscriptionOptions,
): (() => void) => {
  let hovered: string | null = null;
  const setHovered = (next: ItineraryTileFeature | null) => {
    const key = next ? `${next.kind}:${next.id}` : null;
    if (key === hovered) {
      return;
    }

    hovered = key;
    void bus.dispatch(context, "studio.itinerary.hover.set", { hovered: next });
  };

  const detach = client.onFeatureHover(
    layerIds,
    {
      onEnter: (hit: FeatureHit) => {
        const feature = itineraryTileFeature(hit);
        const open = context.ui.getState().activeItinerary;
        if (feature === null || open === null || hit.properties.itinerary_id !== open.id) {
          // Clear rather than return: a flag of the open itinerary is no segment and no
          // waypoint, and sliding onto it fires no leave for the feature just left, so an
          // early return would strand the previous row lit while the pointer is demonstrably
          // somewhere else. With no itinerary open there is no row at all, so a feature that
          // names no itinerary is not the open one's for lack of both.
          setHovered(null);

          return;
        }

        setHovered(feature);
      },
      onLeave: () => {
        setHovered(null);
      },
    },
    options,
  );

  return () => {
    // The pointer can leave with the subscription rather than through a mouseleave (an edit
    // arming mid-hover detaches these listeners), so the slot is cleared on teardown or a row
    // would stay lit with nothing under the cursor.
    setHovered(null);
    detach();
  };
};

/**
 * UseStudioItinerarySelectionOptions is what a surface states to
 * {@link useStudioItinerarySelection}.
 */
export interface UseStudioItinerarySelectionOptions {
  /**
   * activitySlug is the routing profile a geometry session opens with, and it is the caller's to
   * resolve: an activity catalog is a host's data, fetched on the host's terms. Left undefined
   * the session opens on the engine's own default, which is what a surface with no catalog
   * wants.
   */
  readonly activitySlug?: string | undefined;
  /**
   * readOnly drops the two verbs that CHANGE what the surface is showing (beginning a geometry
   * edit on the clicked segment, and opening the clicked feature's parent itinerary) and keeps
   * the four that only move focus or READ: segment select, waypoint select, the waypoint details
   * dialog, and the hover slot.
   *
   * The dialog is deliberately on the keeping side. It is the most direct question a visitor can
   * ask about a pin, it changes nothing, and it renders its read-only card on a surface with no
   * editor grant, so withholding it here would leave an embed's markers inert.
   *
   * It is what lets the read-only viewer mount this hook at all. The embed and share surfaces
   * render the same geometry beside the same docked profile, and a click on the route is the
   * most direct way to scope that profile to one leg. Neither dropped verb is meaningful there:
   * the viewer's itinerary is fixed by the embed config, and an anonymous visitor holds no
   * editor grant, so both would be refused on the capability gate one layer down.
   *
   * @default false
   */
  readonly readOnly?: boolean | undefined;
  /**
   * sources are the tile sources the itinerary geometry is DRAWN from, when they are not the
   * `/v1/tile-layers` manifest's `itineraries` overlay.
   *
   * A surface that mounts a scoped specification instead (the read-only viewer, which draws
   * one itinerary's or one collection's own source) passes that specification's sources
   * here, because layer ids carry their source's id and the two sets therefore never
   * intersect. An EMPTY array says "nothing is drawn yet", which is the window before the
   * specification lands, and it subscribes nothing rather than falling back to ids this
   * surface does not draw.
   *
   * Omitted, the manifest answers: the in-app studio's case, where the aggregate overlay IS
   * what `useTileLayers` mounted.
   */
  readonly sources?: readonly TileSource[] | undefined;
}

/**
 * useStudioItinerarySelection wires clicks on the rendered itinerary tile geometry to the bus.
 * A click on a closed itinerary's line, marker or flag opens that itinerary for editing and
 * selects nothing, as picking it in the side panel does. On the itinerary that is open, clicking
 * a segment line selects that segment AND, when the reader may edit it, begins editing its
 * geometry (a member whose role reads only selects and goes no further, as the segment list
 * offers them no edit); clicking a waypoint marker selects that waypoint AND opens its details
 * dialog. It is the human counterpart to the agent's select tools, and both drive the one
 * mutation surface, so it dispatches the existing studio.itinerary.segment.select /
 * segment.editBegin / waypoint.select / openForEdit tools rather than touching the store or
 * the map directly.
 *
 * One click is one feature, the topmost under the point: a click on a marker that stands on its
 * leg selects the waypoint and leaves the segment alone. A segment and a waypoint are each read
 * by the attribute the tiles state (`segment_id`, `waypoint_id`), by a click and a hover alike,
 * and a feature that states neither (a start or end flag) selects nothing. While the
 * import or the suggest surface shows, a click on a line of the itinerary behind it selects the
 * segment and begins no edit.
 *
 * A begin the bus refuses is told on the map alert, in the sentence the sidenav row says it in
 * (`segmentEditor.editGeometryFailed`), so the line on the map and the row answer alike. One
 * refusal stays silent, `capability-denied`: a surface that grants no editor offers no edit,
 * and the click selected, which is all it was there for.
 *
 * It also gives the geometry a clickable affordance and ties the map back to the
 * editor list: a hover subscription over the same line + point layers sets the
 * pointer cursor while the pointer is over any itinerary feature (and clears it on
 * leave), so the map's default grab cursor never reads as "pan here" over something
 * that is actually clickable, and records WHICH feature is under the pointer so the
 * matching editor row lights and scrolls into view. Hovering the list already
 * emphasizes the geometry; this is the same relationship read from the other side,
 * and it rides its own store slot so the two directions cannot overwrite each other
 * (see the note in the effect below).
 *
 * What answers the pointer follows `mapInteractionScope`. With nothing open, every itinerary's
 * geometry shows the pointer cursor and a click opens its itinerary. With one open, its own lines
 * and markers answer and no other itinerary's does: the subscription narrows to the open
 * itinerary's features (`FeatureSubscriptionOptions.accepts`), so another itinerary's line under
 * the pointer shows no cursor and swallows no click, and reaching it is the side panel's job.
 * With a zone open, or any geometry edit armed, NOTHING is subscribed: the zone or the edit owns
 * the map until it closes. Dropping or narrowing the subscription, rather than refusing inside
 * the handler, removes the click and the hover affordance in one move. The scope changes only
 * when something opens, closes, arms or disarms, so a draft push never re-binds a listener.
 *
 * A read-only surface shows the itineraries it was built for and opens none, so it narrows
 * nothing: every itinerary it draws answers, and only an armed edit takes the map from it.
 *
 * The itinerary layer ids are NOT statically known: every tile source prefixes its layer
 * ids with its OWN source id at runtime. The hook resolves them out of the sources the
 * geometry is drawn from by the stable source-layer contract (the segment line layer,
 * ITINERARY_LINE_SOURCE_LAYER, and the waypoint point layer, ITINERARY_POINT_SOURCE_LAYER),
 * so it scopes the feature listeners to exactly those layers without hard-coding ids.
 *
 * WHICH sources those are is the surface's answer, not this hook's, and that is what
 * `sources` is for. The in-app studio draws the aggregate `/v1/tile-layers` manifest and says
 * nothing, so the manifest is the default. The read-only viewer draws a SCOPED
 * specification instead (one itinerary's, or one collection's), whose source id is that
 * resource's own uuid, so its layers are `itineraries/<resourceId>/…` where the manifest's
 * are `itineraries/<aggregateSourceId>/…`. Defaulting to the manifest there would subscribe
 * every listener to layer ids that are never on the map: no pointer cursor over the route, no
 * click on a waypoint, and so no read-only details card, silently, because a MapLibre
 * listener scoped to an absent layer is legal and never fires.
 *
 * @param client The map to read clicks and hovers on, or null while none is mounted.
 * @param options What the surface states: the routing profile, whether it is read-only, and
 *   the sources the itinerary is drawn from.
 */
export const useStudioItinerarySelection = (
  client: MapClient | null,
  options?: UseStudioItinerarySelectionOptions,
): void => {
  const activitySlug = options?.activitySlug;
  const readOnly = options?.readOnly ?? false;
  const drawnSources = options?.sources;
  const { bus, context } = useStudioMapEditSeams();

  // Whether the reader may edit the open itinerary: the surface grants `editor` and the reader's
  // grant answers as the segment list's does, so the line on the map opens an edit exactly where
  // the row offers one. A staged draft needs no answer here: the click target already answers no
  // edit behind its surface. Read as primitives so a draft push re-renders nothing, and as a
  // boolean so the listener below re-binds when it flips (a role change, another itinerary) and on
  // nothing else.
  const grantsEditor = useCapability("editor");
  const opened = useUiStore((state) => state.activeItinerary !== null);
  const createdById = useUiStore((state) => state.activeItinerary?.created_by.id);
  const organizationId = useUiStore((state) => state.activeItinerary?.organization_id);
  const granted = useItineraryEditable(opened ? { createdById, organizationId } : null);
  const editable = grantsEditor && granted;
  const { manifest: layers } = useMountayaLayersManifest();

  // Narrow selector, a string: the subscription mounts and tears down when something opens,
  // closes, arms or disarms, never on a draft push inside a session.
  const scope = useUiStore(mapInteractionScope);
  // What is open, so a subscription narrowed to it is made again when another takes its place
  // under the same scope: the client then tests what a resting pointer is over, and a cursor
  // promising a click the new subject no longer answers is cleared without waiting for a move.
  const openId = useUiStore((state) => state.activeItinerary?.id ?? null);

  // The shared begin-edit assembler, so a click on a segment's line arms the engine with the
  // exact arguments the sidenav row's "Edit" does. It reads the chain at dispatch time and
  // subscribes to nothing; the only input it takes is the routing profile, which the caller
  // resolved from its own catalog.
  //
  // A primitive, so the listener effect below re-binds only when the profile changes: once per
  // itinerary switch, which re-binds anyway.
  const beginSegmentEdit = useBeginSegmentEdit(activitySlug);

  // The sentence is a string, so the callback, and the listener effect that lists it, change
  // with the language and with nothing else.
  const reportFailure = useStudioFailureAlert();
  const beginFailed = useStudioScopedStrings(SECTIONS).segmentEditor.editGeometryFailed;
  const reportBeginRefusal = useCallback(
    (result: ToolResult | null): void => {
      // Null is a begin that dispatched nothing, and the reporter raises nothing for an answer
      // that landed.
      if (result === null || (!result.ok && result.code === "capability-denied")) {
        return;
      }

      reportFailure(result, beginFailed);
    },
    [beginFailed, reportFailure],
  );

  // Resolve the line + point layer ids from the sources the geometry is DRAWN from by
  // their stable source-layer, memoized so the subscription effect re-runs only
  // when those sources change rather than on every render (the arrays would
  // otherwise be fresh identities each time). `??` rather than `||`, so a caller
  // saying "nothing drawn yet" with an empty array is honored instead of silently
  // falling back to the aggregate manifest it does not mount.
  const itineraryLayerIds = useMemo(
    () => itineraryLayerIdsOf(drawnSources ?? layers?.itineraries?.sources ?? []),
    [drawnSources, layers],
  );

  useEffect(() => {
    // Read so a new open subject makes the subscription again, as its selector says.
    void openId;

    // An armed authoring engine owns the map, and so does an open zone on an editing surface:
    // subscribe nothing, so no itinerary shows the pointer cursor or answers a click until the
    // edit ends or the zone closes.
    if (!client || scope === "locked" || (!readOnly && scope === "zone")) {
      return;
    }

    // With an itinerary open on an editing surface, only its own features answer. The open id
    // is read at hit time, so opening another itinerary from the side panel needs no re-bind.
    const options: FeatureSubscriptionOptions =
      !readOnly && scope === "itinerary"
        ? {
            accepts: (hit) =>
              hit.properties.itinerary_id === context.ui.getState().activeItinerary?.id,
          }
        : {};

    // One click is one feature, the topmost under the point, and `itineraryClickTarget` is what
    // reads it: as the segment or the waypoint it draws, and as the itinerary it belongs to. A
    // subscription per kind would each hit-test its own layers, and a marker standing on its leg
    // would select the waypoint and the segment both. Every gate is read at DISPATCH time off the
    // store rather than subscribed: a `useShallow` lock subscription here would detach and
    // re-attach this MapLibre listener on every peer lock frame, which is both wasted work and a
    // window in which a click lands on nothing.
    const detachClick = client.onFeatureClick(
      itineraryLayerIds,
      (hit) => {
        dispatchItineraryClick(hit, {
          beginSegmentEdit,
          bus,
          context,
          editable,
          readOnly,
          reportBeginRefusal,
        });
      },
      options,
    );

    const releaseHover = followItineraryHover(client, itineraryLayerIds, { bus, context }, options);

    return () => {
      releaseHover();
      detachClick();
    };
  }, [
    beginSegmentEdit,
    client,
    bus,
    context,
    editable,
    itineraryLayerIds,
    readOnly,
    reportBeginRefusal,
    openId,
    scope,
  ]);
};
