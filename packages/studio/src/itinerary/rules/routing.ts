import type { Position } from "geojson";
import * as z from "zod";

import type { Mountaya } from "@mountaya/client";
import { type RoadAccessKind, roadAccessKindOf } from "@mountaya/elements/data";
import { wrapLongitudePastRange } from "@mountaya/elements/geo";
import {
  SEGMENT_ROUTE_REFUSED,
  type SegmentAnalyzeFn,
  type SegmentRoute,
  type SegmentRouteAnalysis,
  type SegmentRouteElevation,
  type SegmentRouteFn,
} from "@mountaya/elements/seams";

import type { GeometryAnalysis, RouteAdvisories } from "../../data/rules/dataTypes.js";
import { toDataActivity } from "./activity.js";
import { densifyFreehandLine, lineLengthMeters } from "./densify.js";
import {
  graphqlAnalysisToEntries,
  graphqlElevationToSummary,
  graphqlRoadAccessToInfo,
  graphqlRouteToLiveRoute,
  routeLineOf,
} from "./liveSegment.js";

/**
 * Routing a segment being edited, over the Data API.
 *
 * {@link SegmentRouteFn} and {@link SegmentAnalyzeFn} are sockets an engine is handed at
 * `beginSegmentEdit`, so an engine routes without knowing what routes. These are the default
 * implementations: they take a `Mountaya` and answer in the shape the engine and the elevation
 * panel both read.
 *
 * They are the default rather than the implementation. A host with its own router supplies its
 * own function against the same contract and never imports this file, which is the entire
 * reason the socket is a parameter rather than a dependency.
 *
 * What does NOT live here is the prompt. `confirmHazards` is injected because a dialog belongs
 * to whoever renders one, and a package that opened one would be deciding a host's interaction
 * design. The memo behind it DOES live here, because it is correctness rather than
 * presentation: without it a route the user already accepted is put to them again on the next
 * drag of a later via.
 */

/**
 * routeAdvisorySchema is the closed vocabulary of route advisories worth stopping a user for
 * before a placement is adopted, most severe first. Zod-first because the value crosses the
 * routing socket: this module raises it, and whoever prompts resolves it to copy.
 *
 * It names each of the Data API's two hazards the way a reader is told about it. A restricted
 * way is told by the kind of restriction it carries, so the prompt can say who the way is for:
 * the kinds of `ROAD_ACCESS_KINDS` from `@mountaya/elements/data`, the table the tiles stripe
 * the same stretches by. A tollway is one kind of its own. A test pins the two hazards of the
 * wire, and that table, to these members, so a hazard added to the wire or a kind added to the
 * table fails there rather than going unraised.
 *
 * - "forbidden", "private", "permit", "service", "local-access", "restricted": the route
 *   crosses a way whose access is restricted, in the kind its access values are grouped into.
 *   A permissive, agricultural or forestry way is none of these: the owner tolerates passage on
 *   the first, the other two are ordinary terrain on foot, and counting them would prompt on a
 *   large share of ordinary hikes.
 * - "tollway": the route crosses a way that charges a toll for this activity's mode of travel.
 */
export const routeAdvisorySchema = z.enum([
  // ROAD_ACCESS_KINDS, in its order, spelled out so the contract's walk reads the members.
  "forbidden",
  "private",
  "permit",
  "service",
  "local-access",
  "restricted",
  "tollway",
]);

/**
 * RouteAdvisory is a single advisory a computed route carries, derived from
 * {@link routeAdvisorySchema}.
 */
export type RouteAdvisory = z.infer<typeof routeAdvisorySchema>;

/**
 * RouteHazardMemo is where an edit session remembers which hazard OCCURRENCES the user has
 * already accepted. It is a seam rather than a closure variable, so the answers outlive the
 * routing function.
 *
 * A `Set<string>` of via-set keys living inside {@link buildRouteFn} would be wrong twice over:
 * at the wrong GRANULARITY, since a via-set key changes on any mutation at all, so a point
 * deletion, a pinned-boundary correction and an undo would each ask again; and at the wrong
 * LIFETIME, since `buildRouteFn` is rebuilt every time the segment editor is armed
 * (`SegmentDraftEngine` arms it through `buildSegmentEditOptions`), so a memo inside it would
 * lose every answer at each re-arm.
 *
 * Keying by hazard KIND would overshoot. `advisories.restrictedAccess` is one boolean for the
 * whole route, so the first restricted way the user accepted would silence the question for
 * every later one, and a segment routed through a second unrelated private road would be
 * adopted with no prompt at all. A decision is made about one restricted WAY, so what is
 * remembered is WHERE each hazard is: opaque keys built by `routeHazardOccurrences` from the
 * per-stretch advisory lists, which a holder stores and compares and does not otherwise read.
 *
 * Supplied by whoever owns the session. Absent, the fallback is a memo local to the built
 * function, right for a test or a headless route, which have no session to hang one on.
 */
export interface RouteHazardMemo {
  /** Records hazard occurrence keys as accepted for the rest of the session. */
  accept: (keys: readonly string[]) => void;
  /** The occurrence keys already accepted, so a repeat is not put to the user again. */
  accepted: () => readonly string[];
}

/**
 * RouteHazardOccurrence is ONE hazard the user can be asked about: its kind, and the keys
 * naming where on the ground it is.
 *
 * `keys` is a list rather than one key because a stretch spans many coordinates and a re-route
 * over the same way may enter and leave it at different points: sharing ANY key with an
 * accepted occurrence is what identifies it as the same way.
 *
 * Module-local on purpose: the seam above is keyed by opaque string, so nothing outside this
 * file needs the shape.
 */
interface RouteHazardOccurrence {
  readonly keys: readonly string[];
  readonly kind: RouteAdvisory;
}

/**
 * RouteFnOptions tunes the SegmentRouteFn {@link buildRouteFn} builds. Every field is optional
 * so a caller with no prompt surface (a test, a headless route) gets a route adopted with no
 * question asked.
 */
interface RouteFnOptions {
  /**
   * confirmHazards is asked to approve a computed route carrying at least one
   * hazard NOT YET ACCEPTED in this session, resolving true to adopt it and false to undo the
   * placement that produced it. Absent, a hazardous route is adopted silently: a
   * package cannot prompt on its own, so the gate exists only where a host supplies one.
   *
   * It is handed only the NEW kinds, not every kind the route carries, so the sentence a host
   * builds names what is actually being asked about.
   *
   * One prompt is open at a time. A route that answers while the reader is still being asked
   * waits for that answer and reads what it accepted, so two routes over one restricted way ask
   * once. A route is asked about whichever call brought it: an engine may keep the route of a
   * call it made before its newest request, so no call is taken for one nobody waits on, but
   * the one whose signal has aborted, which is asked nothing.
   */
  confirmHazards?: ((hazards: RouteAdvisory[]) => Promise<boolean>) | undefined;

  /**
   * hazardMemo is the session's record of accepted hazard occurrences: see
   * {@link RouteHazardMemo}. Absent, the built function keeps its own, which lasts exactly as
   * long as it does.
   */
  hazardMemo?: RouteHazardMemo | undefined;

  /**
   * seedVias are the vias the edit session opened with. Whatever hazards the OPENING shape
   * turns out to carry are pre-accepted when it is first routed: a saved segment that already
   * crosses a restricted way is the state the user arrived in, not a placement they are
   * making, so opening it must not prompt.
   *
   * The hazards cannot be listed up front (they are only known once the shape has been routed),
   * so this stays a via set, compared against the first route's own vias.
   *
   * The opening shape's request is never aborted: the first placement drops it, and its answer
   * is the one place the opening hazards are read.
   */
  seedVias?: Position[] | undefined;
}

/**
 * localHazardMemo is the fallback {@link RouteHazardMemo}: one that lives and dies with the
 * routing function it was built for. It is the right answer for a caller with no session (a
 * test, a headless route) and the wrong one for an editor, which is why the editor supplies
 * its own.
 */
const localHazardMemo = (): RouteHazardMemo => {
  const accepted = new Set<string>();

  return {
    accept: (keys) => {
      for (const key of keys) {
        accepted.add(key);
      }
    },
    accepted: () => [...accepted],
  };
};

/**
 * RoutedAnswer is one route as the router answered it: the live route an engine renders, and the
 * hazards it crosses.
 */
interface RoutedAnswer {
  readonly occurrences: readonly RouteHazardOccurrence[];
  readonly route: SegmentRoute;
}

/**
 * routedAnswer reads the route the router answers for `vias`, with the hazards it crosses, or
 * null when the router finds none. An unknown slug throws inside the query, as a fault of the
 * transport does.
 *
 * The vias are asked about within the range the wire writes a longitude in
 * ({@link positionWithinRange}): a via placed on a world copy names the same ground.
 *
 * @param signal - Aborts the request, which then rejects with the abort's reason. Left out, the
 *   request runs to its answer.
 */
const routedAnswer = async (
  graphql: Mountaya,
  activitySlug: string,
  vias: Position[],
  signal?: AbortSignal,
): Promise<RoutedAnswer | null> => {
  const result = await graphql.data.directions(
    {
      activity: toDataActivity(activitySlug),
      waypoints: vias.map(positionWithinRange),
    },
    { signal },
  );

  const found = result.routes[0];
  if (!found) {
    return null;
  }

  // The geometry scalar is a GeoJSON geometry and a routed result is a line, read as one by
  // routeLineOf; graphqlRouteToLiveRoute then projects the metrics and the optional elevation and
  // analysis blocks onto the platform-neutral live-route shape the engine renders.
  const line = routeLineOf(found.geometry);

  return {
    occurrences: routeHazardOccurrences(found.analysis.advisories, line.coordinates),
    route: graphqlRouteToLiveRoute({
      analysis: found.analysis,
      distance: found.distance,
      duration: found.duration,
      elevation: found.elevation,
      geometry: line,
    }),
  };
};

/**
 * HazardGate answers whether a routed placement is adopted, given the hazards it crosses: true
 * when it crosses nothing new or the reader says yes, false when the reader declines.
 */
type HazardGate = (
  occurrences: readonly RouteHazardOccurrence[],
  signal: AbortSignal | undefined,
) => Promise<boolean>;

/**
 * hazardGate builds the gate one routing function puts its placements through.
 *
 * One prompt is open at a time. A route that answers while the reader is still being asked waits
 * for that answer and reads what it accepted, so two routes over one restricted way ask once.
 *
 * A route is asked about whichever call brought it. An engine shares a call still in flight with
 * an identical request it makes later and keeps that call's route, so a call another one followed
 * is not a call nobody waits on, and a gate that skipped it would adopt a restricted way the
 * reader was never shown.
 *
 * A call nobody waits on is the one whose signal has aborted: the engine dropped it for a request
 * of other vias, or the edit ended. Its route is a line the reader no longer sees, so the gate
 * asks nothing about it and rejects with the abort's reason, which the engine reads as its own
 * drop. The signal is read as the gate is entered and again once it has waited on an open prompt.
 *
 * With no `confirmHazards` every route is adopted and nothing is recorded.
 */
const hazardGate = (
  memo: RouteHazardMemo,
  confirmHazards: RouteFnOptions["confirmHazards"],
): HazardGate => {
  // The prompt that is open, settled whichever way it ends.
  let openPrompt: Promise<void> | null = null;

  return async (occurrences, signal) => {
    signal?.throwIfAborted();
    while (openPrompt !== null) {
      await openPrompt;
    }

    // Dropped while it waited: nothing is asked about a line the reader no longer sees.
    signal?.throwIfAborted();

    // Only what is NEWLY crossed. A route that crosses the same restricted way the user
    // already said yes to is not a new question, and asking it again on every later point,
    // and on every deletion, pinned-boundary correction and undo, none of which is even a
    // placement, would make the prompt read as a malfunction. A route that reaches a
    // DIFFERENT restricted way is a new question, and not asking it would let a segment
    // cross a private road the user was never shown.
    const accepted = new Set(memo.accepted());
    const unaccepted = occurrences.filter(
      (occurrence) => !occurrence.keys.some((key) => accepted.has(key)),
    );
    if (unaccepted.length === 0 || !confirmHazards) {
      return true;
    }

    // The prompt names KINDS, not occurrences: the sentence a host builds says "this route
    // goes through a restricted way", and two restricted ways in one round-trip are one
    // sentence. Deduplicated and ordered by routeAdvisorySchema so the wording does not
    // reshuffle between two routes carrying the same pair.
    const kinds = routeAdvisorySchema.options.filter((kind) =>
      unaccepted.some((occurrence) => occurrence.kind === kind),
    );

    // The answer is recorded before the prompt is released, so a route that waited on it reads
    // what it accepted.
    let answered: () => void = () => undefined;
    openPrompt = new Promise<void>((resolve) => {
      answered = resolve;
    });

    try {
      const approved = await confirmHazards(kinds);

      // A refusal records nothing: the user declined, so placing a via across the same way
      // again asks again rather than having their refusal reinterpreted as consent.
      if (approved) {
        memo.accept(unaccepted.flatMap((occurrence) => occurrence.keys));
      }

      return approved;
    } finally {
      openPrompt = null;
      answered();
    }
  };
};

/**
 * buildRouteFn builds the SegmentRouteFn the directions edit engine routes through, injected at
 * `beginSegmentEdit` so an engine computes a route without holding a client of its own: it sees
 * this closure and nothing else. It maps the REST activity slug to the Data-API enum and runs the
 * directions query, returning the routed line and metrics, the elevation summary, and the
 * surface, way-type and slope analysis when the router computed them, or null when the router
 * finds no route. The engine is responsible for the via-count floor; an unknown slug throws inside
 * the query (toDataActivity validates it), which the engine absorbs into a cleared route. The
 * geometry scalar is a GeoJSON geometry read as the one line a route is ({@link routeLineOf}),
 * then the shared graphqlRouteToLiveRoute normalizes the analysis to the snake_case indices and
 * REST enum strings the persisted segment carries. `SegmentRoute` IS that live-route shape under
 * the editor's name, so the suggest start-from and the segment editor route through one converter
 * and one type.
 *
 * The function built takes the request's signal as its third argument
 * (`SegmentRouteOptions`). It hands the signal to its request, the opening shape's excepted
 * (see `seedVias`), and reads it once the route has answered, before it asks about a hazard: a
 * request the engine dropped rejects with the abort's reason and raises no prompt. Called with
 * no signal, it is never told that a request was dropped, and asks about every route.
 */
export const buildRouteFn = (graphql: Mountaya, options: RouteFnOptions = {}): SegmentRouteFn =>
  (() => {
    // The session's record of which hazard OCCURRENCES have already been accepted, so one
    // restricted way is put to the user once per edit rather than once per placement, and a
    // SECOND restricted way is still put to them. See RouteHazardMemo for why this is a seam
    // and why it is keyed by occurrence rather than by kind.
    const memo = options.hazardMemo ?? localHazardMemo();
    const adopts = hazardGate(memo, options.confirmHazards);

    // The opening shape's own hazards are pre-accepted, but they are not known until it has
    // been routed, so the seed is matched by via set on the first route that comes back and
    // whatever IT carries is recorded. Consumed after that first match, so a later placement
    // that happens to land back on the seeded shape is treated as a placement.
    let seedKey =
      options.seedVias && options.seedVias.length > 0 ? viaSetKey(options.seedVias) : null;

    // The opening shape's route while it is out, settled whichever way it ends. A placement
    // routed meanwhile may answer first, and what the reader arrived on is not known until
    // this has: such a placement waits for it before it reads what is accepted.
    let openingRoute: Promise<void> | null = null;

    return async (activitySlug, vias, request) => {
      const opening = seedKey !== null && openingRoute === null && seedKey === viaSetKey(vias);
      let openingAnswered: () => void = () => undefined;
      if (opening) {
        openingRoute = new Promise<void>((resolve) => {
          openingAnswered = resolve;
        });
      }

      let answer: RoutedAnswer | null;
      try {
        // The opening shape's request runs to its answer whatever becomes of its signal: the
        // first placement drops it, and what the reader arrived on is learned from it alone.
        answer = await routedAnswer(
          graphql,
          activitySlug,
          vias,
          opening ? undefined : request?.signal,
        );

        // Opening a saved segment that already crosses a restricted way is the state the user
        // arrived in, not a placement they are making, so its hazards are adopted silently. A
        // request that failed or found no route leaves the seed to be matched again.
        if (answer && opening) {
          seedKey = null;
          memo.accept(answer.occurrences.flatMap((occurrence) => occurrence.keys));
        }
      } finally {
        if (opening) {
          openingRoute = null;
          openingAnswered();
        }
      }

      if (!answer) {
        return null;
      }

      if (opening) {
        return answer.route;
      }

      if (openingRoute !== null) {
        await openingRoute;
      }

      return (await adopts(answer.occurrences, request?.signal))
        ? answer.route
        : SEGMENT_ROUTE_REFUSED;
    };
  })();

/**
 * viaSetKey serializes a via array into a stable memo key. Rounding to 6 decimal
 * places (~11 cm) absorbs the float noise a round-trip through the SDK and the
 * wire introduces, so the set restored by a revert keys identically to the set
 * that was accepted, where an exact-equality key would miss and re-prompt. Each via is keyed
 * within the wire's range of longitudes, so a shape stated on a world copy keys as the ground it
 * names.
 */
const viaSetKey = (vias: Position[]): string =>
  vias
    .map(positionWithinRange)
    .map((via) => `${via[0]?.toFixed(6)},${via[1]?.toFixed(6)}`)
    .join(";");

/**
 * positionWithinRange answers a position with its longitude within [-180, 180], the range the
 * wire writes one in, and everything after the longitude as it came.
 *
 * A line drawn on a copy of the world a map repeats east or west carries longitudes a whole
 * number of turns away from the ground they name. The Data API reads a longitude as written, so
 * a via and a drawn vertex are brought back by whole turns before they are sent
 * (`wrapLongitudePastRange`, which keeps a longitude already in range to the digit).
 */
const positionWithinRange = (position: Position): Position => {
  const [longitude, ...rest] = position;

  return longitude === undefined ? [] : [wrapLongitudePastRange(longitude), ...rest];
};

/**
 * HAZARD_CELL_DECIMALS is the grid a hazard stretch's coordinates are rounded onto to identify
 * WHICH way it is: three decimal places, a cell of roughly 110m north-south and 70-80m
 * east-west at Alpine latitudes.
 *
 * The number is the whole of the identity, so it is chosen against both ways of being wrong.
 * Too fine and the same way re-entered from a different via reads as a new one, which is the
 * re-prompting malfunction this memo exists to stop. Too coarse and a genuinely different
 * restricted way a few hundred meters away reads as the one already accepted, which is the
 * missed prompt.
 *
 * Three decimals is comfortably on the safe side of both: a re-route over the same way returns
 * the SAME OSM node coordinates (the router is deterministic and the way geometry is fixed), so
 * matching there does not depend on the tolerance at all. It only has to survive the router
 * entering the stretch at a different point, which sharing any one cell of a multi-coordinate
 * stretch does. And two distinct ways closer together than one cell are, for the purpose of
 * "did I already agree to walk through here", the same place.
 */
const HAZARD_CELL_DECIMALS = 3;

/**
 * hazardCellKeys turns one advisory stretch into the keys naming where it is: one per
 * coordinate in the stretch, rounded onto the {@link HAZARD_CELL_DECIMALS} grid and prefixed
 * with the hazard kind, so a tollway and a restricted way sharing a cell stay two decisions.
 *
 * The indices are inclusive on both ends and come off the wire, so they are clamped rather than
 * trusted: a stretch naming a coordinate the geometry does not have would otherwise put
 * `undefined` in a key and make two unrelated stretches match.
 */
const hazardCellKeys = (
  kind: RouteAdvisory,
  coordinates: Position[],
  fromIndex: number,
  toIndex: number,
): string[] => {
  const first = Math.max(0, Math.min(fromIndex, toIndex));
  const last = Math.min(coordinates.length - 1, Math.max(fromIndex, toIndex));

  const keys: string[] = [];
  for (let index = first; index <= last; index += 1) {
    const [lng, lat] = coordinates[index] ?? [];
    if (lng === undefined || lat === undefined) {
      continue;
    }

    keys.push(`${kind}@${lng.toFixed(HAZARD_CELL_DECIMALS)},${lat.toFixed(HAZARD_CELL_DECIMALS)}`);
  }

  return keys;
};

/**
 * anywhereKey is the key a hazard gets when the route carries the FLAG but no stretches to
 * place it with, which the wire documents as a real case: "a flag can be true while its info
 * list is empty on a routing graph that raises the warning without carrying the per-stretch
 * data".
 *
 * It restores the kind-wide behaviour for exactly that graph: one prompt per kind per edit,
 * because there is nothing to tell two occurrences apart with. That is a deliberate floor
 * rather than a fix: a graph that cannot say WHERE a hazard is cannot support asking about a
 * second one, and asking again with the same sentence and no new information would read as the
 * malfunction this memo exists to stop.
 */
const anywhereKey = (kind: RouteAdvisory): string => `${kind}@*`;

/**
 * UNPLACED_ACCESS_KIND is the kind a restricted-access flag is told as when no stretch says which
 * restriction it is: the least specific one, which promises nothing about who the way is for.
 */
const UNPLACED_ACCESS_KIND: RoadAccessKind = "restricted";

/**
 * routeHazardOccurrences names every hazard on a computed route that is worth stopping a user
 * for, as a separately-answerable occurrence carrying the keys that identify WHERE it is.
 *
 * The BOOLEAN decides whether a kind is present at all, not the stretch list: the router raises
 * the flags from data it computes on every request, while the stretches only exist on a graph
 * carrying the backing encoded values. So a raised flag always yields at least one occurrence,
 * and the stretches, when there are any, are what split it into the separate decisions.
 *
 * A restricted stretch is told as the kind `roadAccessKindOf` groups its values into, the kind
 * the tiles stripe it as, and a stretch whose values name no kind is dropped on the way through.
 * PERMISSIVE, AGRICULTURAL and FORESTRY name none: they appear in `roadAccessInfo` because the
 * list is informational, but the owner TOLERATES passage on the first and the other two are
 * ordinary terrain on foot, and none raises the flag. Counting them would raise an occurrence
 * for a stretch the flag never named, and on a route whose only access info is one of them, it
 * would invent a hazard out of a route that has none. Each kind is placed by its own stretches,
 * as one kind of hazard is, and a raised flag whose stretches name no kind at all is told as
 * `restricted`, anywhere on the route.
 */
const routeHazardOccurrences = (
  advisories: RouteAdvisories,
  coordinates: Position[],
): RouteHazardOccurrence[] => {
  const occurrences: RouteHazardOccurrence[] = [];

  if (advisories.restrictedAccess) {
    const stretchesByKind = new Map<RoadAccessKind, (readonly [number, number])[]>();
    for (const info of advisories.roadAccessInfo) {
      const kind = roadAccessKindOf(info.values);
      if (kind !== null) {
        const stretches = stretchesByKind.get(kind) ?? [];
        stretches.push([info.fromIndex, info.toIndex]);
        stretchesByKind.set(kind, stretches);
      }
    }

    // The flag stands whatever the stretches say, so a flag no stretch names a kind for is told
    // as the least specific kind, with nothing to place it by.
    if (stretchesByKind.size === 0) {
      stretchesByKind.set(UNPLACED_ACCESS_KIND, []);
    }

    for (const [kind, stretches] of stretchesByKind) {
      occurrences.push(...placedOccurrences(kind, coordinates, stretches));
    }
  }

  if (advisories.tollway) {
    const stretches = advisories.tollwayInfo.filter((info) => info.value === "TOLLWAY");

    occurrences.push(
      ...placedOccurrences(
        "tollway",
        coordinates,
        stretches.map((info) => [info.fromIndex, info.toIndex] as const),
      ),
    );
  }

  return occurrences;
};

/**
 * placedOccurrences projects one kind's qualifying stretches into occurrences, falling back to
 * a single {@link anywhereKey} one when there is nothing to place it with.
 *
 * A stretch whose indices fall outside the geometry yields no keys and is dropped; a kind whose
 * every stretch drops out is unplaceable and takes the fallback, so a hazard the flag raised is
 * never silently lost on the way to the prompt.
 */
const placedOccurrences = (
  kind: RouteAdvisory,
  coordinates: Position[],
  stretches: readonly (readonly [number, number])[],
): RouteHazardOccurrence[] => {
  const placed = stretches
    .map((stretch) => hazardCellKeys(kind, coordinates, stretch[0], stretch[1]))
    .filter((keys) => keys.length > 0)
    .map((keys) => ({ keys, kind }));

  return placed.length > 0 ? placed : [{ keys: [anywhereKey(kind)], kind }];
};

/**
 * buildAnalyzeFn builds the SegmentAnalyzeFn the freehand-linestring edit engine resolves its
 * live elevation profile through, injected at `beginSegmentEdit` so an engine computes the
 * profile without holding a client of its own. It is the linestring twin of buildRouteFn: where
 * the directions fn snaps vias to a routed line, this analyzes the DRAWN line.
 *
 * It first densifies the drawn line to a fixed ground spacing so the profile follows the terrain
 * between the sparse drawn vias rather than interpolating flat across a long edge. It is the
 * densification the segment-save path applies, budget included ({@link densifyFreehandLine}):
 * the sample budget of the line's length, shortened where the line and the vertices kept beside
 * it would pass the position ceiling a segment write takes, so a long line drawn with a few
 * thousand vertices is sampled as coarsely live as once saved, and the live and persisted
 * profiles match. The densified line is within the wire's range of longitudes, a line drawn on a
 * world copy included, and it is what the query and the answer's geometry carry.
 *
 * It maps the REST activity slug to the Data-API enum, runs the analyzeGeometry query for the
 * DENSIFIED coordinates, and builds a SegmentRoute whose geometry is that densified line zipped
 * with the per-coordinate `elevations` (each [lng, lat] gains its altitude → a 3D LineString),
 * whose distance is the densified line's great-circle length (equal to the drawn line's by
 * construction, since densifying rides the same arc), whose duration is the one the query
 * integrated over the ground it just read (freehand is UNROUTED, not untimed: the same
 * travel-time model a directions segment's duration comes from, so a drawn line and the segment
 * it becomes agree), and whose elevation + surface/way-type/slope analysis and restricted
 * stretches are normalized exactly as buildRouteFn does, so the live preview projects onto the
 * panel's ItinerarySegment-shaped model without a second translation. A freehand line is never
 * put to the hazard prompt: it follows no way the router chose, so its stretches are shown and
 * never asked about.
 *
 * It resolves to null below the two-point floor (a single point cannot describe a line) and
 * absorbs a thrown query (an unknown slug, a transport error, a partial response) into null,
 * the same NoRoute-style absorption buildRouteFn does, so the engine renders a cleared profile
 * rather than surfacing the error.
 */
export const buildAnalyzeFn =
  (graphql: Mountaya): SegmentAnalyzeFn =>
  async (activitySlug, line) => {
    if (line.length < 2) {
      return null;
    }

    // Densify the drawn line to a fixed ground spacing BEFORE analyzing so the
    // profile samples the terrain every ~50m rather than interpolating flat across
    // a long hand-drawn edge. The saved line is densified the same way and within the
    // same budget, so the live preview and the persisted profile sample matching points.
    const densified = densifyFreehandLine(line);

    // The operation answers with a RESULT that carries the analysis AND the duration the
    // travel-time model integrated over it, not with the analysis alone. Both are unwrapped
    // here rather than threaded through, because everything below reads one or the other and
    // a wrapper at each site would say nothing about the operation's shape.
    let result: GeometryAnalysis;
    let duration: number;
    try {
      const answer = await graphql.data.analyzeGeometry({
        activity: toDataActivity(activitySlug),
        coordinates: densified.map((coordinate) => [...coordinate]),
      });
      result = answer.analysis;
      duration = answer.duration;
    } catch {
      return null;
    }

    // Zip each densified coordinate with its matching altitude; the server returns
    // one elevation per input coordinate in order, so a present entry lifts the
    // [lng, lat] to a 3D [lng, lat, ele]. A missing entry (a length mismatch on a
    // partial response) leaves the pair 2D rather than forcing a zero altitude.
    const coordinates3d: Position[] = densified.map((coordinate, index) => {
      const altitude = result.elevations[index];
      return altitude === undefined
        ? [coordinate[0] ?? 0, coordinate[1] ?? 0]
        : [coordinate[0] ?? 0, coordinate[1] ?? 0, altitude];
    });

    // The analyzed line is the densified drawn geometry (not a routed line), so the
    // shared converters project only the elevation summary + analysis blocks onto
    // the segment shape: the geometry is the 3D-zipped densified line and the
    // distance is that line's own great-circle length, equal to the drawn line's since
    // densifying inserts points along the same arc. Freehand carries no ROUTED distance,
    // and the distance above is why it needs none; the duration is the query's own, over
    // the ground it just analyzed rather than over a snapped line.
    const elevation: SegmentRouteElevation = graphqlElevationToSummary(result.elevation);
    const analysis: SegmentRouteAnalysis = graphqlAnalysisToEntries(result);

    const segmentRoute: SegmentRoute = {
      analysis,
      distance: lineLengthMeters(densified),
      duration,
      elevation,
      geometry: { coordinates: coordinates3d, type: "LineString" },
      // The stretches index the densified line the query read, which is the geometry above.
      roadAccessInfo: graphqlRoadAccessToInfo(result.advisories),
    };

    return segmentRoute;
  };
