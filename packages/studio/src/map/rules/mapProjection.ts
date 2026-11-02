/**
 * What a studio's state puts on its map.
 *
 * A studio keeps its state in a store and draws it on a map client, and between the two sits a
 * set of decisions: which source owns the one preview overlay, which collaborators' drafts are
 * ghosts, which enrichments a viewer may draw, which points-of-interest layers show, which
 * tiles are fetched again for an instant, what "now" is to a zone's time window, and which
 * lines a dropped waypoint snaps to. Each is a function here, of the store's values and the
 * layers manifest, answering what the map should hold. None of them touches a map.
 *
 * A binding is what is left: read the store, call the rule, hand its answer to the client, and
 * write only what changed. `@mountaya/studio-react/map` does that in one effect per rule, and a
 * binding in another framework calls the same functions and writes its own effects. Deriving
 * one of these in a binding is how two studios come to disagree about the same state.
 *
 * The map client's shapes are named from `@mountaya/elements/map-client`, which declares them
 * with no renderer behind them, so nothing here resolves one at runtime or at type-check.
 */

import type { LineString, Polygon, Position } from "geojson";

import type { ItineraryWithDetails, RestSchema } from "@mountaya/client";
import { type PeerNameResolver, peerDraftInitials } from "@mountaya/elements/collab";
import { extractLines } from "@mountaya/elements/geo";
import { findOverlay } from "@mountaya/elements/layers";
import type {
  ItineraryExclusions,
  ItineraryPreviewRender,
  PeerDraftEntity,
} from "@mountaya/elements/map-client";
import { convertDuration } from "@mountaya/elements/units";

import { type CollabPeerDraft, collabPeerColor } from "../../collab/stores/collab.js";
import type { ItineraryDraft } from "../../itinerary/rules/import.js";
import {
  draftToPreviewRender,
  itineraryExclusions,
  itineraryToPreviewRender,
  type PreviewGlyphs,
  zoneBandsToPreviewRender,
} from "../../itinerary/rules/previewRender.js";
import {
  type SuggestionPreviewInputs,
  suggestionPreviewRender,
} from "../../itinerary/rules/suggestionPreview.js";
import { POIS_OVERLAY_SLUG } from "../../layers/rules/layers.js";
import { POI_GROUPS } from "../../search/rules/poiGroups.js";
import type { ZonePreview } from "../../zones/stores/zoneEdit.js";

type Layers = RestSchema.Layers;
type Overlay = RestSchema.Overlay;

/**
 * PreviewProjectionInput is the studio state {@link previewProjection} decides the preview
 * overlay from: every source that can own it, and the entities an edit engine is drawing.
 */
export interface PreviewProjectionInput {
  /** The itinerary the editor has open, read only when `tiled` is false. */
  readonly activeItinerary: ItineraryWithDetails | null;
  /** The active draft, an import's or a suggestion's, or null with none. */
  readonly draft: ItineraryDraft | null;
  /** The segment under a live geometry edit, which the edit engine draws, or null. */
  readonly editSegmentId: string | null;
  /** The waypoint under a live edit, which the edit engine draws, or null. */
  readonly editWaypointId: string | null;
  /** The open suggest session's candidates and endpoints, or null with no session open. */
  readonly suggestion: SuggestionPreviewInputs | null;
  /**
   * Whether this studio's writes reach the tile server, the persistence seam's own `tiled`
   * answer. A studio that persists nothing has no local write to paint, and passes true.
   */
  readonly tiled: boolean;
  /** The zone panel's reachability preview, or null with none computed. */
  readonly zonePreview: ZonePreview | null;
}

/**
 * PreviewProjection is what the map's one preview overlay holds for a studio state, as
 * {@link previewProjection} answers it.
 */
export interface PreviewProjection {
  /**
   * The draft the overlay paints, or null when it paints none. A caller frames each draft
   * once, on the first projection that names it, and forgets the last one framed on a null.
   */
  readonly draft: ItineraryDraft | null;
  /**
   * The tile copies to suppress while the overlay stands in for them, or null when the tiles
   * draw the itinerary. A caller that set them clears them when the projection moves on.
   */
  readonly exclusions: ItineraryExclusions | null;
  /** What the overlay paints, or null to clear it. */
  readonly render: ItineraryPreviewRender | null;
}

/**
 * previewProjection answers what the map's one preview overlay holds, from every source that
 * can own it.
 *
 * A persisted itinerary is drawn by its tiles. Anything else has none, so a studio paints it as
 * a read-only overlay, and the client has one such overlay. The first source below that has
 * something to show owns it, so two of them never contend for it:
 *
 * 1. the zone panel's reachability bands, while at least one band is computed;
 * 2. the active draft, an import's or a suggestion's, while it holds a segment or a waypoint.
 *    The entity under a live edit is left to the edit engine, and a draft whose only entity is
 *    under one still owns the overlay, so no later source paints beneath the edit;
 * 3. the open suggest session's selected candidate and endpoint pins, while it paints at least
 *    one of them. A session with no endpoint placed and no candidate picked holds nothing;
 * 4. the open itinerary, when `tiled` is false. A write that never reaches the tile server is
 *    never in a tile, so the store's copy is painted and the tile copy, which still shows the
 *    server's version, is suppressed whole through `exclusions`.
 *
 * With none of them the overlay is cleared. A source that is open and holds nothing never owns
 * the overlay: an open suggest panel beside an untiled itinerary would otherwise take that
 * itinerary off the map until the reader placed a start.
 *
 * Only a draft is framed (`draft` is null for every other source). Bands and candidates are
 * computed around a point the reader just placed and are in view already, so framing them would
 * move the camera under a reader who is still choosing.
 *
 * The answer is recomputed whole from its inputs, so applying it again is safe, and one source's
 * change never clears another's paint.
 */
export const previewProjection = (
  glyphs: PreviewGlyphs,
  input: PreviewProjectionInput,
): PreviewProjection => {
  const { activeItinerary, draft, suggestion, tiled, zonePreview } = input;
  const editing = { segmentId: input.editSegmentId, waypointId: input.editWaypointId };

  if (zonePreview && zonePreview.bands.length > 0) {
    return {
      draft: null,
      exclusions: null,
      render: zoneBandsToPreviewRender(glyphs, zonePreview),
    };
  }

  if (draft && (draft.segments.length > 0 || draft.waypoints.length > 0)) {
    return { draft, exclusions: null, render: draftToPreviewRender(glyphs, draft, editing) };
  }

  if (suggestion) {
    const render = suggestionPreviewRender(suggestion);
    if (render.lines.length > 0 || render.waypoints.length > 0) {
      return { draft: null, exclusions: null, render };
    }
  }

  if (!tiled && activeItinerary) {
    return {
      draft: null,
      exclusions: itineraryExclusions(activeItinerary),
      render: itineraryToPreviewRender(glyphs, activeItinerary, editing),
    };
  }

  return { draft: null, exclusions: null, render: null };
};

/** PeerDraftGhostsInput is the collaboration state {@link peerDraftGhosts} reads. */
export interface PeerDraftGhostsInput {
  /**
   * Every open resource's peer drafts, keyed `segment/{id}` or `zone/{id}`. Entity ids are
   * unique across resources, so the maps of two open resources merge without a collision.
   */
  readonly drafts: Readonly<Record<string, CollabPeerDraft>>;
  /** The segment the local user is editing, or null. */
  readonly localSegmentEditId: string | null;
  /** The zone the local user is reshaping, or null. */
  readonly localZoneEditId: string | null;
  /** The user ids present in the open resources' rosters. */
  readonly presentPeerIds: readonly string[];
  /**
   * Resolves a peer's display name. Absent, or answering null for a peer, the ghost is labeled
   * with the peer's initials.
   */
  readonly resolveName?: PeerNameResolver | undefined;
}

/** PeerDraftGhost is one collaborator's in-flight edit, as the local map paints it. */
export interface PeerDraftGhost {
  /**
   * The paint value of the peer's color, `collabPeerColor`'s answer for the author: a
   * `#rrggbb` string any renderer reads, with no theme to resolve it against.
   */
  readonly color: string;
  /** The entity the ghost is keyed on, which is what a client paints and clears it by. */
  readonly entity: PeerDraftEntity;
  /** A segment's routed line, or a zone's drawn polygon. */
  readonly geometry: LineString | Polygon;
  /** The draft's key, stable while the draft lives, for telling one reconcile from the next. */
  readonly key: string;
  /** The author's display name, or their initials while none resolves. */
  readonly label: string;
}

/**
 * peerDraftGhosts answers the ghosts the local map paints for its collaborators' in-flight
 * edits, in the order the drafts are held.
 *
 * A segment draft is a ghost of the first line it can draw: the first line of its geometry
 * that holds two points or more (`extractLines`, so each track of a segment drawn as a
 * `MultiLineString` counts, and a track of one point is passed over for the one after it). A
 * zone draft is a ghost of its polygon. A client's ghost is one line or one polygon, which is
 * why a segment's other lines are not in it. These drafts have no ghost:
 *
 * - one whose author is not in `presentPeerIds`, since a draft frame can arrive before its
 *   author's presence does;
 * - one for the entity the local user is editing, where the local edit owns the map and a
 *   ghost under it would fight the handles;
 * - a segment draft with no line of two points or more, which is what an edit carries before
 *   its first route lands.
 *
 * A ghost's color and label follow from its author's id, never from the peer's cursor or
 * selection, so a caller that keys on the drafts and the present ids repaints nothing while a
 * peer only moves a cursor. A caller clears the ghost of every key a previous answer held and
 * this one does not.
 */
export const peerDraftGhosts = (input: PeerDraftGhostsInput): PeerDraftGhost[] => {
  const present = new Set(input.presentPeerIds);
  const ghosts: PeerDraftGhost[] = [];

  for (const [key, draft] of Object.entries(input.drafts)) {
    if (!present.has(draft.userId)) {
      continue;
    }

    const color = collabPeerColor(draft.userId);
    const label = input.resolveName?.(draft.userId) ?? peerDraftInitials(draft.userId);

    if (draft.kind === "segment") {
      if (draft.segment.id === input.localSegmentEditId) {
        continue;
      }

      const line = extractLines(draft.segment.geojson).find(
        (candidate) => candidate.coordinates.length >= 2,
      );
      if (!line) {
        continue;
      }

      ghosts.push({
        color,
        entity: { id: draft.segment.id, kind: "segment" },
        geometry: line,
        key,
        label,
      });

      continue;
    }

    // A zone draft carries its polygon and no id: the id is the part of the key after `zone/`.
    const zoneId = key.slice(key.indexOf("/") + 1);
    if (zoneId === input.localZoneEditId) {
      continue;
    }

    ghosts.push({
      color,
      entity: { id: zoneId, kind: "zone" },
      geometry: draft.zone,
      key,
      label,
    });
  }

  return ghosts;
};

/**
 * permittedEnrichmentOverlays answers the enrichment overlays a map draws: each active slug
 * the manifest holds, once, in the order the slugs are active, the points of interest only for a
 * viewer who holds the `map-pois` entitlement and every other one only for a viewer who holds
 * `map-overlays`.
 *
 * Each entitlement is the scope in view's answer, which follows the organization's agreement
 * and, under a publishable key, its safety rules (the overlay allowlist), and this is the gate a
 * map draws by: the same answer a layers picker offers by
 * (`filterOverlayCategories`, `filterEnrichmentOverlays`) and the sample tools refuse by. It is
 * applied before anything is mounted: a slug can arrive from a link or a tool call without
 * passing a picker, and an overlay the viewer may not see then costs no tile request the API
 * would refuse.
 *
 * A slug the manifest does not hold is dropped. A slug active twice is answered once, where it
 * first stands: a map mounts an overlay's sources under their ids, and a second mount of one id
 * is refused by a renderer. The slug is looked up across every category of the manifest, the one
 * named for enrichments or another.
 *
 * @param overlaysEntitled Whether the viewer holds `map-overlays`.
 * @param poisEntitled Whether the viewer holds `map-pois`.
 */
export const permittedEnrichmentOverlays = (
  layers: Layers,
  activeEnrichments: readonly string[],
  overlaysEntitled: boolean,
  poisEntitled: boolean,
): Overlay[] =>
  [...new Set(activeEnrichments)].flatMap((slug) => {
    if (!(slug === POIS_OVERLAY_SLUG ? poisEntitled : overlaysEntitled)) {
      return [];
    }

    const overlay = findOverlay({ overlays: layers.overlays ?? [] }, slug);

    return overlay === null ? [] : [overlay];
  });

/**
 * permittedClassicOverlay answers the classic overlay a map draws: the overlay the active slug
 * names in the manifest, or null with no active slug, with a slug the manifest does not hold, and
 * for a viewer who does not hold the `map-overlays` entitlement.
 *
 * It is {@link permittedEnrichmentOverlays}' twin for the one overlay that replaces the others,
 * under the same gate: a slug the store holds for a viewer the scope in view does not answer
 * `map-overlays` for is drawn for nobody, whether the organization's agreement or, under a
 * publishable key, its safety rules withhold it.
 *
 * @param activeOverlay The slug the studio's state holds active, or null.
 * @param overlaysEntitled Whether the viewer holds `map-overlays`.
 */
export const permittedClassicOverlay = (
  layers: Layers,
  activeOverlay: string | null,
  overlaysEntitled: boolean,
): Overlay | null =>
  overlaysEntitled && activeOverlay !== null
    ? findOverlay({ overlays: layers.overlays ?? [] }, activeOverlay)
    : null;

/** The group that owns each points-of-interest layer key. */
const poiGroupByLayerKey: ReadonlyMap<string, string> = new Map(
  POI_GROUPS.flatMap((group) => group.layerKeys.map((key) => [key, group.id] as const)),
);

/** PoiLayerVisibility is one points-of-interest render layer, and whether it shows. */
export interface PoiLayerVisibility {
  /** The render layer's id in the manifest, which is the id a map client toggles it by. */
  readonly layerId: string;
  /** Whether the layer shows. */
  readonly visible: boolean;
}

/**
 * poiLayerVisibility answers whether each render layer of the points-of-interest overlay
 * shows, for the active groups, in manifest order.
 *
 * A layer shows when the group that owns its key is among `activePoiGroups` (`POI_GROUPS`
 * says which keys a group gathers: lodging is refuges, hotels, campsites and caravan sites
 * under one switch). A layer whose key no group owns shows always, so a layer the manifest
 * gains before its menu entry exists is never hidden with no switch to bring it back.
 *
 * Empty when the manifest holds no such overlay. Whether the overlay itself is on the map is
 * not answered here: it is an enrichment, and {@link permittedEnrichmentOverlays} decides that.
 */
export const poiLayerVisibility = (
  layers: Layers,
  activePoiGroups: readonly string[],
): PoiLayerVisibility[] => {
  const overlay = findOverlay({ overlays: layers.overlays ?? [] }, POIS_OVERLAY_SLUG);
  if (!overlay) {
    return [];
  }

  const active = new Set(activePoiGroups);

  return overlay.sources.flatMap((source) =>
    source.layers.map((layer) => {
      const group = poiGroupByLayerKey.get(layer.key);

      return { layerId: layer.id, visible: group === undefined || active.has(group) };
    }),
  );
};

/** TimestampedSource is one tile source, and the tile urls that fetch it for an instant. */
export interface TimestampedSource {
  /** The tile source's id in the manifest. */
  readonly sourceId: string;
  /** The source's tile url templates, each carrying the instant as `timestamp`. */
  readonly tiles: string[];
}

/** The query parameter a time-aware tile source reads its instant from. */
const TIMESTAMP_PARAMETER = "timestamp";

/**
 * isTimestampPair reports whether one `name=value` pair of a query string sets the
 * `timestamp` parameter, however its name is spelled on the wire (`+` for a space, a
 * percent-encoded letter). A name that does not decode names another parameter.
 */
const isTimestampPair = (pair: string): boolean => {
  const equalsAt = pair.indexOf("=");
  const name = (equalsAt === -1 ? pair : pair.slice(0, equalsAt)).replaceAll("+", " ");

  try {
    return decodeURIComponent(name) === TIMESTAMP_PARAMETER;
  } catch {
    return false;
  }
};

/**
 * withTimestamp answers a tile url template with its `timestamp` parameter set to `iso`.
 *
 * An existing `timestamp` is replaced where it stands and with none the parameter is appended.
 * Two things are dropped: a repeated `timestamp`, and an empty pair, the stray `&` a server
 * reads as nothing. The path, the fragment and every other parameter are kept as written: the
 * braces of `{z}/{x}/{y}`, which a renderer substitutes by their literal spelling, and each
 * other parameter byte for byte, so a signature computed over a parameter still verifies and
 * an encoded percent or brace stays encoded. That is why the query is edited as text:
 * serializing a parsed URL spells every parameter again. The instant's own colons are encoded,
 * and a server decodes them on read.
 *
 * A template that does not parse as a URL is answered as it is.
 */
const withTimestamp = (tile: string, iso: string): string => {
  // The constructor in a `try`, and not `URL.canParse`, which the oldest runtimes a studio
  // loads in do not have.
  try {
    new URL(tile);
  } catch {
    return tile;
  }

  const fragmentAt = tile.indexOf("#");
  const fragment = fragmentAt === -1 ? "" : tile.slice(fragmentAt);
  const address = fragmentAt === -1 ? tile : tile.slice(0, fragmentAt);
  const queryAt = address.indexOf("?");
  const path = queryAt === -1 ? address : address.slice(0, queryAt);
  const pairs = queryAt === -1 ? [] : address.slice(queryAt + 1).split("&");

  const stamped = `${TIMESTAMP_PARAMETER}=${encodeURIComponent(iso)}`;
  const kept: string[] = [];
  let placed = false;
  for (const pair of pairs) {
    if (!isTimestampPair(pair)) {
      // An empty pair is a stray `&`, which a server reads as nothing.
      if (pair !== "") {
        kept.push(pair);
      }
    } else if (!placed) {
      kept.push(stamped);
      placed = true;
    }
  }

  if (!placed) {
    kept.push(stamped);
  }

  return `${path}?${kept.join("&")}${fragment}`;
};

/**
 * timestampedSources answers the tile sources to fetch again for `instant`, each with the tile
 * urls that ask for it: the sources of the active overlay, when the manifest marks that overlay
 * timestamped by the server (`capabilities.server.timestamp`).
 *
 * Empty with no active overlay, with a slug the manifest does not hold, for a viewer who does not
 * hold `map-overlays` (whose map draws no overlay, as {@link permittedClassicOverlay} answers),
 * and for an overlay the server does not timestamp. Empty too for an `instant` that is no date
 * (`new Date("tomorrow")`), which has no spelling to stamp a url with: the sources keep the
 * tiles they have. A caller swaps each source's tiles in place, so the layer refetches with no
 * remove and add.
 *
 * The always-on zones and itineraries slots are never answered. The zones endpoint does take a
 * timestamp, and sending one would have the server return only the zones active at that
 * instant, hiding the ended and upcoming zones a studio draws with their own treatment. A zone
 * is styled by time on the client instead, against {@link zoneTimeReferenceSeconds}.
 *
 * @param overlaysEntitled Whether the viewer holds `map-overlays`.
 */
export const timestampedSources = (
  layers: Layers,
  activeOverlay: string | null,
  instant: Date,
  overlaysEntitled: boolean,
): TimestampedSource[] => {
  const overlay = permittedClassicOverlay(layers, activeOverlay, overlaysEntitled);
  if (!overlay?.capabilities.server.timestamp || Number.isNaN(instant.getTime())) {
    return [];
  }

  const iso = instant.toISOString();

  return overlay.sources.map((source) => ({
    sourceId: source.id,
    tiles: source.tiles.map((tile) => withTimestamp(tile, iso)),
  }));
};

/**
 * ZONE_TIME_REFERENCE_INTERVAL_MS is how often the zone layers' live time reference moves, in
 * milliseconds: one minute.
 *
 * It is the one statement of that minute. {@link zoneTimeReferenceSeconds} floors the clock to
 * it, and a binding that re-reads the reference on a timer arms that timer for the next
 * multiple of it, so the timer fires when the reference moves and at no other time. A second
 * statement of the interval in a binding is how the two drift apart.
 */
export const ZONE_TIME_REFERENCE_INTERVAL_MS = /*#__PURE__*/ convertDuration(
  1,
  "minute",
  "millisecond",
);

/**
 * zoneTimeReferenceSeconds answers the instant, in whole epoch seconds, that the zone layers
 * evaluate each zone's time window against.
 *
 * A pinned `overlayTimestamp` (an ISO 8601 instant, the layers panel's slider) is its own
 * second, floored, and does not move with the clock. With none pinned the reference is the
 * start of the {@link ZONE_TIME_REFERENCE_INTERVAL_MS} interval `nowMs` falls in, the minute,
 * so it moves when the minute does and at no other time.
 *
 * None is pinned for null, for an empty string, and for a string that names no instant
 * ("tomorrow"). The verb that writes the pin refuses such a string, and a pin restored from a
 * link or a past session can still hold one: it is read as no pin and never as `NaN`, which a
 * client would write into the zone layers' filters.
 *
 * The minute is the rule and not a rounding convenience. A map client writes the reference
 * into the zone layers' filters, and each write restyles the zones, so a reference that moved
 * every second would rewrite them once a second for as long as a camera moved. On the minute, a
 * zone reads as active, and as ended, within a minute of its window opening and closing.
 *
 * A caller asks again whenever the clock or the camera moves and writes the answer only when
 * it differs from the last one written.
 *
 * @param overlayTimestamp The pinned instant, or null with none pinned.
 * @param nowMs The current instant in epoch milliseconds, read off the clock seam.
 */
export const zoneTimeReferenceSeconds = (
  overlayTimestamp: string | null,
  nowMs: number,
): number => {
  const pinnedMs = overlayTimestamp ? new Date(overlayTimestamp).getTime() : Number.NaN;
  if (!Number.isNaN(pinnedMs)) {
    return Math.floor(convertDuration(pinnedMs, "millisecond", "second"));
  }

  const intervalStartMs =
    Math.floor(nowMs / ZONE_TIME_REFERENCE_INTERVAL_MS) * ZONE_TIME_REFERENCE_INTERVAL_MS;

  return convertDuration(intervalStartMs, "millisecond", "second");
};

/**
 * activeSegmentLines answers the lines a waypoint being placed snaps onto: every line of the
 * open itinerary's segments, in chain order and then in the order a segment writes them, each
 * as its coordinates.
 *
 * A segment's geometry is read through `extractLines`: each `LineString` and each line of a
 * `MultiLineString`, the shape a segment drawn as tracks has. Only its lines are read: a routed
 * segment also carries its via points, which are not on the course. Empty with no itinerary
 * open, and for a segment that carries no geometry yet, which leaves a client nothing to snap
 * to.
 */
export const activeSegmentLines = (
  itinerary: Pick<ItineraryWithDetails, "segments"> | null,
): Position[][] =>
  (itinerary?.segments ?? []).flatMap((segment) =>
    extractLines(segment.geojson).map((line) => line.coordinates),
  );

/**
 * resolveDemUrl answers which elevation raster a map bakes its relief from, or undefined for
 * none.
 *
 * The sources, in this order. A host that names one has the final say: it pays for that
 * account, and it may serve heights Mountaya does not publish. Otherwise the layers manifest's
 * own `elevation`, which every credential can read, so a consumer that wires nothing still gets
 * a map in relief. An empty host address names none, as a host forwarding an unset environment
 * value passes one, and the manifest's elevation answers for it.
 *
 * Undefined when neither answers, which leaves the map flat. An address assembled from nothing
 * is still a well-formed one, and a renderer handed it requests it per tile, per pan, for as
 * long as the map lives.
 */
export const resolveDemUrl = (
  layers: Layers | null | undefined,
  demUrl: string | undefined,
): string | undefined => demUrl || layers?.elevation?.url || undefined;
