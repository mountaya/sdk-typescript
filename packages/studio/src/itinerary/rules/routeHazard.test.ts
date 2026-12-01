import type { Position } from "geojson";
import { beforeEach, expect, test, vi } from "vite-plus/test";

import { SEGMENT_ROUTE_REFUSED } from "@mountaya/elements/seams";

import { dataSpies, dataStub } from "../../../test/editorTestHelpers.js";
import { buildRouteFn } from "./routing.js";

/**
 * RouteStretches are the optional per-stretch advisory lists a route carries, plus the geometry
 * their indices point into.
 *
 * Optional because BOTH graphs have to be covered here and they behave differently. A routing
 * graph carrying the encoded access/toll values answers with stretches, and the gate can then
 * tell one restricted way from another; one that does not answers with the flag alone, and the
 * gate falls back to asking once per kind. Omitting them is the second graph.
 */
interface RouteStretches {
  coordinates?: Position[];
  roadAccessInfo?: { fromIndex: number; toIndex: number; values: string[] }[];
  tollwayInfo?: { fromIndex: number; toIndex: number; value: string }[];
}

/** The default two-point line a route is echoed on when a test states no geometry of its own. */
const DEFAULT_COORDINATES: Position[] = [
  [6, 45],
  [6.1, 45.1],
];

/**
 * routeWith echoes a minimal routed result carrying the given advisories. Only the geometry +
 * metrics + advisories matter here; graphqlRouteToLiveRoute tolerates the absent
 * elevation/analysis blocks.
 */
const routeWith = (
  restrictedAccess: boolean,
  tollway: boolean,
  stretches: RouteStretches = {},
) => ({
  routes: [
    {
      // The advisories live on the analysis, shared by directions,
      // suggestions and analyzeGeometry alike. The stretch lists are always
      // present because graphqlRouteToLiveRoute walks every one of them.
      analysis: {
        advisories: {
          restrictedAccess,
          roadAccessInfo: stretches.roadAccessInfo ?? [],
          tollway,
          tollwayInfo: stretches.tollwayInfo ?? [],
        },
        slopeInfo: [],
        speedInfo: [],
        surfaceInfo: [],
        trailDifficultyInfo: [],
        wayTypeInfo: [],
      },
      avoidance: "NOT_REQUESTED",
      distance: 1200,
      duration: 900,
      elevation: null,
      geometry: {
        coordinates: stretches.coordinates ?? DEFAULT_COORDINATES,
        type: "LineString",
      },
      steps: [],
      summary: "",
    },
  ],
});

/**
 * The line the two-restricted-ways tests are routed along, long enough to hold two stretches
 * that share no cell: the grid the memo rounds onto is ~110m, and these are tens of km apart.
 */
const LONG_LINE: Position[] = [
  [6, 45],
  [6.1, 45.1],
  [6.2, 45.2],
  [6.3, 45.3],
];

/** The first restricted way along {@link LONG_LINE}: a private road near its start. */
const wayOne = { fromIndex: 0, toIndex: 1, values: ["PRIVATE"] };

/** A SECOND restricted way further along it, sharing no coordinate with the first. */
const wayTwo = { fromIndex: 2, toIndex: 3, values: ["DESTINATION"] };

const viasA: Position[] = [
  [6, 45],
  [6.1, 45.1],
];
const viasB: Position[] = [
  [6, 45],
  [6.1, 45.1],
  [6.2, 45.2],
];

beforeEach(() => {
  vi.clearAllMocks();
});

test("a route with no advisories is adopted without prompting", async () => {
  dataSpies.directions.mockResolvedValue(routeWith(false, false));
  const confirmHazards = vi.fn(async () => true);
  const route = buildRouteFn(dataStub, { confirmHazards });

  const result = await route("hiking-and-trail", viasA);

  expect(confirmHazards).not.toHaveBeenCalled();
  expect(result).not.toBe(SEGMENT_ROUTE_REFUSED);
  expect(result).not.toBeNull();
});

test("a hazardous route the user accepts is adopted, naming every hazard it carries", async () => {
  dataSpies.directions.mockResolvedValue(routeWith(true, true));
  const confirmHazards = vi.fn(async () => true);
  const route = buildRouteFn(dataStub, { confirmHazards });

  const result = await route("hiking-and-trail", viasA);

  // Both hazards are reported in one prompt, in a stable order, so the copy does
  // not reshuffle between two routes carrying the same pair. A restricted-access flag no stretch
  // places is told as a restricted way, which promises nothing about who it is for.
  expect(confirmHazards).toHaveBeenCalledWith(["restricted", "tollway"]);
  expect(result).not.toBe(SEGMENT_ROUTE_REFUSED);
});

test("a hazardous route the user declines resolves to the refusal sentinel, not null", async () => {
  dataSpies.directions.mockResolvedValue(routeWith(true, false));
  const confirmHazards = vi.fn(async () => false);
  const route = buildRouteFn(dataStub, { confirmHazards });

  const result = await route("hiking-and-trail", viasA);

  // The distinction is load-bearing: null means "no route exists" and clears the
  // painted line, while the sentinel means "this route exists but was declined"
  // and reverts the placement, keeping the route the user already had.
  expect(result).toBe(SEGMENT_ROUTE_REFUSED);
});

test("an accepted via set is not put to the user twice", async () => {
  dataSpies.directions.mockResolvedValue(routeWith(true, false));
  const confirmHazards = vi.fn(async () => true);
  const route = buildRouteFn(dataStub, { confirmHazards });

  await route("hiking-and-trail", viasA);
  await route("hiking-and-trail", viasA);

  // Re-routing the same set happens constantly (a drag that returns a via to
  // where it started, a StrictMode double-mount, the re-route a refusal's revert
  // fires), and none of them is a new decision to make.
  expect(confirmHazards).toHaveBeenCalledTimes(1);
});

test("a declined via set is asked again if the user places it again", async () => {
  dataSpies.directions.mockResolvedValue(routeWith(true, false));
  const confirmHazards = vi.fn(async () => false);
  const route = buildRouteFn(dataStub, { confirmHazards });

  await route("hiking-and-trail", viasA);
  await route("hiking-and-trail", viasA);

  // A refusal must not be remembered as consent: placing the same via again is a
  // fresh decision, so the prompt returns rather than the route being adopted
  // silently the second time.
  expect(confirmHazards).toHaveBeenCalledTimes(2);
});

test("on a graph carrying no stretch data, an accepted kind covers every later route", async () => {
  dataSpies.directions.mockResolvedValue(routeWith(true, false));
  const confirmHazards = vi.fn(async () => true);
  const route = buildRouteFn(dataStub, { confirmHazards });

  // A further point in the same restricted stretch, then another.
  await route("hiking-and-trail", viasA);
  await route("hiking-and-trail", viasB);
  await route("hiking-and-trail", [...viasB, [6.3, 45.3]]);

  // THE defect this file is about. A memo keyed on the via set turns any mutation into an unseen
  // key and re-asks, including a point DELETION, a pinned-boundary correction and an undo, none
  // of which is a placement. The modal comes back on every single interaction with the segment.
  //
  // These routes carry the flag and NO stretches, which is the graph that cannot say where the
  // restricted way is. With nothing to tell two of them apart, one prompt per kind per edit is
  // the floor: asking again with the same sentence and no new information is the malfunction.
  expect(confirmHazards).toHaveBeenCalledTimes(1);
});

test("a SECOND restricted way is put to the user after the first was accepted", async () => {
  dataSpies.directions.mockResolvedValue(
    routeWith(true, false, { coordinates: LONG_LINE, roadAccessInfo: [wayOne] }),
  );
  const confirmHazards = vi.fn(async () => true);
  const route = buildRouteFn(dataStub, { confirmHazards });

  await route("hiking-and-trail", viasA);
  expect(confirmHazards).toHaveBeenCalledTimes(1);

  // The user places a further point and the segment now ALSO crosses a different private road.
  // `advisories.restrictedAccess` was already true and stays true, so a memo keyed by KIND
  // would see nothing new and adopt it silently, routing the user through a second restricted
  // way they were never shown. It is a way they have not agreed to, so it is a question.
  dataSpies.directions.mockResolvedValue(
    routeWith(true, false, { coordinates: LONG_LINE, roadAccessInfo: [wayOne, wayTwo] }),
  );
  await route("hiking-and-trail", viasB);

  expect(confirmHazards).toHaveBeenCalledTimes(2);
  // The prompt names the kind of the way it asks about, and only that one: the second way is
  // open to destination traffic alone, which is told as local access.
  expect(confirmHazards).toHaveBeenLastCalledWith(["local-access"]);
});

test("the SAME restricted way is not put to the user again as the route grows past it", async () => {
  dataSpies.directions.mockResolvedValue(
    routeWith(true, false, { coordinates: LONG_LINE, roadAccessInfo: [wayOne] }),
  );
  const confirmHazards = vi.fn(async () => true);
  const route = buildRouteFn(dataStub, { confirmHazards });

  await route("hiking-and-trail", viasA);

  // The same private road, reported over a WIDER index range because the route now enters it
  // earlier: a re-route returns the same OSM coordinates, so the stretches still share cells.
  // Identity is where the way IS, not which indices happened to name it this time.
  dataSpies.directions.mockResolvedValue(
    routeWith(true, false, {
      coordinates: LONG_LINE,
      roadAccessInfo: [{ fromIndex: 1, toIndex: 2, values: ["PRIVATE"] }],
    }),
  );
  await route("hiking-and-trail", viasB);

  expect(confirmHazards).toHaveBeenCalledTimes(1);
});

test("a permissive stretch is not a hazard occurrence of its own", async () => {
  // PERMISSIVE grants passage rather than restricting it, so it never raises the flag, but it
  // DOES appear in roadAccessInfo, which is informational. Counting it would split one
  // restricted way into two questions on any route that also crosses a tolerated path.
  dataSpies.directions.mockResolvedValue(
    routeWith(true, false, {
      coordinates: LONG_LINE,
      roadAccessInfo: [wayOne, { fromIndex: 2, toIndex: 3, values: ["PERMISSIVE"] }],
    }),
  );
  const confirmHazards = vi.fn(async () => true);
  const route = buildRouteFn(dataStub, { confirmHazards });

  await route("hiking-and-trail", viasA);
  await route("hiking-and-trail", viasB);

  expect(confirmHazards).toHaveBeenCalledTimes(1);
});

test("declining a second way leaves the first accepted and asks again on the next placement", async () => {
  dataSpies.directions.mockResolvedValue(
    routeWith(true, false, { coordinates: LONG_LINE, roadAccessInfo: [wayOne] }),
  );
  const confirmHazards = vi.fn(async () => true);
  const route = buildRouteFn(dataStub, { confirmHazards });

  await route("hiking-and-trail", viasA);

  // The second way is refused, so the placement reverts and NOTHING about it is recorded.
  confirmHazards.mockResolvedValue(false);
  dataSpies.directions.mockResolvedValue(
    routeWith(true, false, { coordinates: LONG_LINE, roadAccessInfo: [wayOne, wayTwo] }),
  );
  expect(await route("hiking-and-trail", viasB)).toBe(SEGMENT_ROUTE_REFUSED);

  // Reaching for it again is a fresh decision (a refusal must not be reinterpreted as consent)
  // while the way they already accepted stays silent.
  confirmHazards.mockResolvedValue(true);
  await route("hiking-and-trail", viasB);
  expect(confirmHazards).toHaveBeenCalledTimes(3);

  // Back to the first way alone: already accepted, so no prompt.
  dataSpies.directions.mockResolvedValue(
    routeWith(true, false, { coordinates: LONG_LINE, roadAccessInfo: [wayOne] }),
  );
  await route("hiking-and-trail", viasA);
  expect(confirmHazards).toHaveBeenCalledTimes(3);
});

test("a tollway and a restricted way in the same cell stay two decisions", async () => {
  // The keys carry the kind, so two hazards of different kinds crossing at the same place are
  // not one another's acceptance.
  dataSpies.directions.mockResolvedValue(
    routeWith(true, false, { coordinates: LONG_LINE, roadAccessInfo: [wayOne] }),
  );
  const confirmHazards = vi.fn(async () => true);
  const route = buildRouteFn(dataStub, { confirmHazards });

  await route("hiking-and-trail", viasA);

  dataSpies.directions.mockResolvedValue(
    routeWith(true, true, {
      coordinates: LONG_LINE,
      roadAccessInfo: [wayOne],
      tollwayInfo: [{ fromIndex: 0, toIndex: 1, value: "TOLLWAY" }],
    }),
  );
  await route("hiking-and-trail", viasB);

  expect(confirmHazards).toHaveBeenCalledTimes(2);
  expect(confirmHazards).toHaveBeenLastCalledWith(["tollway"]);
});

test("a NEW hazard kind is put to the user even after another was accepted", async () => {
  dataSpies.directions.mockResolvedValue(routeWith(true, false));
  const confirmHazards = vi.fn(async () => true);
  const route = buildRouteFn(dataStub, { confirmHazards });

  await route("hiking-and-trail", viasA);

  // The route now ALSO crosses a tollway. That is a question the user has not been asked, so
  // it is put to them, and only it, not the restricted access they already accepted.
  dataSpies.directions.mockResolvedValue(routeWith(true, true));
  await route("hiking-and-trail", viasB);

  expect(confirmHazards).toHaveBeenCalledTimes(2);
  expect(confirmHazards).toHaveBeenLastCalledWith(["tollway"]);
});

test("acceptance survives the engine rebuild that discards the routing function", async () => {
  dataSpies.directions.mockResolvedValue(routeWith(true, false));
  const confirmHazards = vi.fn(async () => true);

  // The session's memo, held where the session is rather than inside the routing closure.
  const accepted = new Set<string>();
  const hazardMemo = {
    accept: (hazards: readonly string[]) => {
      for (const hazard of hazards) {
        accepted.add(hazard);
      }
    },
    accepted: () => [...accepted],
  };

  await buildRouteFn(dataStub, { confirmHazards, hazardMemo })("hiking-and-trail", viasA);
  // The editor was armed again and built a SECOND routing function, which SegmentDraftEngine
  // does whenever an arming input changes. A memo living inside the closure would go with the
  // old one, so everything the user had agreed to would be silently discarded and the next
  // placement would ask again.
  await buildRouteFn(dataStub, { confirmHazards, hazardMemo })("hiking-and-trail", viasB);

  expect(confirmHazards).toHaveBeenCalledTimes(1);
});

test("a programmatic reroute of an accepted segment does not re-prompt", async () => {
  dataSpies.directions.mockResolvedValue(routeWith(true, false));
  const confirmHazards = vi.fn(async () => true);
  const route = buildRouteFn(dataStub, { confirmHazards });

  await route("hiking-and-trail", viasA);

  // None of these is a placement the user is making, and each raises its own modal under a
  // via-set key because each produces an unseen one: deleting a point, the pinned-boundary
  // auto-correction that moves the tail back onto its neighbour, and an undo restoring an
  // earlier shape. All three route over the same restricted way that was already accepted.
  await route("hiking-and-trail", viasA.slice(0, 2)); // a point deleted
  await route("hiking-and-trail", [
    [6, 45],
    [6.1, 45.1],
    [6.2001, 45.2001],
  ]); // a pinned boundary nudged back
  await route("hiking-and-trail", viasB); // undo/redo restoring a prior set

  expect(confirmHazards).toHaveBeenCalledTimes(1);
});

test("the seeded vias of an existing segment are pre-accepted", async () => {
  dataSpies.directions.mockResolvedValue(routeWith(true, true));
  const confirmHazards = vi.fn(async () => true);
  const route = buildRouteFn(dataStub, { confirmHazards, seedVias: viasA });

  const result = await route("hiking-and-trail", viasA);

  // Opening a saved segment that already crosses a restricted way is the state
  // the user arrived in, not a placement they are making now. Prompting there
  // would fire on load for every such segment.
  expect(confirmHazards).not.toHaveBeenCalled();
  expect(result).not.toBe(SEGMENT_ROUTE_REFUSED);
});

test("the seed pre-acceptance covers only the kinds the opening shape carried", async () => {
  dataSpies.directions.mockResolvedValue(routeWith(true, false));
  const confirmHazards = vi.fn(async () => true);
  const route = buildRouteFn(dataStub, { confirmHazards, seedVias: viasA });

  // The opening shape already crossed a restricted way, so that kind is adopted silently.
  await route("hiking-and-trail", viasA);
  expect(confirmHazards).not.toHaveBeenCalled();

  // Routing the segment onto a TOLLWAY is a placement the user is making, and a kind the
  // seed never carried, so it is put to them. The seed pre-accepts what it crossed, not
  // everything the segment might later cross.
  dataSpies.directions.mockResolvedValue(routeWith(true, true));
  await route("hiking-and-trail", viasB);

  expect(confirmHazards).toHaveBeenCalledTimes(1);
  expect(confirmHazards).toHaveBeenCalledWith(["tollway"]);
});

test("the seed pre-acceptance covers only the WAYS the opening shape crossed", async () => {
  dataSpies.directions.mockResolvedValue(
    routeWith(true, false, { coordinates: LONG_LINE, roadAccessInfo: [wayOne] }),
  );
  const confirmHazards = vi.fn(async () => true);
  const route = buildRouteFn(dataStub, { confirmHazards, seedVias: viasA });

  // The saved segment already crossed one private road, which is the state the user arrived in.
  await route("hiking-and-trail", viasA);
  expect(confirmHazards).not.toHaveBeenCalled();

  // Extending it onto a DIFFERENT restricted way is a placement they are making. Keyed by kind,
  // the seed would silently pre-accept every restricted way the segment would ever reach, so a
  // segment that opened on one private road could be dragged across any number of others with
  // no prompt at all.
  dataSpies.directions.mockResolvedValue(
    routeWith(true, false, { coordinates: LONG_LINE, roadAccessInfo: [wayOne, wayTwo] }),
  );
  await route("hiking-and-trail", viasB);

  expect(confirmHazards).toHaveBeenCalledTimes(1);
  expect(confirmHazards).toHaveBeenCalledWith(["local-access"]);
});

test("float noise on a round-tripped via does not re-prompt", async () => {
  dataSpies.directions.mockResolvedValue(routeWith(true, false));
  const confirmHazards = vi.fn(async () => true);
  const route = buildRouteFn(dataStub, { confirmHazards });

  await route("hiking-and-trail", viasA);
  // The same vias after a round-trip through the SDK and the wire, differing far
  // below the ~11cm the memo key rounds to. An exact-equality key would miss and
  // ask the user to re-approve a route they never changed.
  await route("hiking-and-trail", [
    [6.0000000001, 45],
    [6.1, 45.1000000001],
  ]);

  expect(confirmHazards).toHaveBeenCalledTimes(1);
});

test("without a confirm surface a hazardous route is adopted rather than blocked", async () => {
  dataSpies.directions.mockResolvedValue(routeWith(true, true));
  const route = buildRouteFn(dataStub);

  const result = await route("hiking-and-trail", viasA);

  // The map leaf cannot prompt on its own, so a caller that injects no surface
  // (a headless route, a test) must still get a usable route rather than an
  // edit that silently refuses every placement.
  expect(result).not.toBe(SEGMENT_ROUTE_REFUSED);
  expect(result).not.toBeNull();
});

test("a stretch named at indices the geometry does not hold is placed nowhere, so its kind is asked once", async () => {
  // The indices come off the wire. A stretch that names no coordinate of the line yields no
  // place to remember, and the flag is still raised: the kind takes the one key a graph with
  // no stretch data takes, and a second route that says the same asks nothing more.
  const outside = { fromIndex: 40, toIndex: 45, values: ["PRIVATE"] };
  dataSpies.directions.mockResolvedValue(
    routeWith(true, false, { coordinates: LONG_LINE, roadAccessInfo: [outside] }),
  );
  const confirmHazards = vi.fn(async () => true);
  const route = buildRouteFn(dataStub, { confirmHazards });

  await route("hiking-and-trail", viasA);
  await route("hiking-and-trail", viasB);

  expect(confirmHazards).toHaveBeenCalledTimes(1);
  // Its values still say which kind of way it is.
  expect(confirmHazards).toHaveBeenCalledWith(["private"]);
});

test("a stretch that runs past the end of the geometry is placed by the coordinates it does hold", async () => {
  // Clamped, not dropped: the stretch names the last coordinate and four the line lacks.
  const overrun = { fromIndex: 3, toIndex: 7, values: ["PRIVATE"] };
  dataSpies.directions.mockResolvedValue(
    routeWith(true, false, { coordinates: LONG_LINE, roadAccessInfo: [overrun] }),
  );
  const confirmHazards = vi.fn(async () => true);
  const route = buildRouteFn(dataStub, { confirmHazards });

  await route("hiking-and-trail", viasA);
  expect(confirmHazards).toHaveBeenCalledTimes(1);

  // The same way named by its own indices is the place already accepted, and another way is
  // still a question: the first was placed, and did not stand for its whole kind.
  dataSpies.directions.mockResolvedValue(
    routeWith(true, false, {
      coordinates: LONG_LINE,
      roadAccessInfo: [{ fromIndex: 2, toIndex: 3, values: ["PRIVATE"] }],
    }),
  );
  await route("hiking-and-trail", viasB);
  expect(confirmHazards).toHaveBeenCalledTimes(1);

  dataSpies.directions.mockResolvedValue(
    routeWith(true, false, { coordinates: LONG_LINE, roadAccessInfo: [wayOne] }),
  );
  await route("hiking-and-trail", [...viasB, [6.3, 45.3]]);
  expect(confirmHazards).toHaveBeenCalledTimes(2);
});

test("a stretch written with its indices reversed is the same place", async () => {
  dataSpies.directions.mockResolvedValue(
    routeWith(true, false, { coordinates: LONG_LINE, roadAccessInfo: [wayOne] }),
  );
  const confirmHazards = vi.fn(async () => true);
  const route = buildRouteFn(dataStub, { confirmHazards });

  await route("hiking-and-trail", viasA);

  dataSpies.directions.mockResolvedValue(
    routeWith(true, false, {
      coordinates: LONG_LINE,
      roadAccessInfo: [{ fromIndex: 1, toIndex: 0, values: ["PRIVATE"] }],
    }),
  );
  await route("hiking-and-trail", viasB);

  expect(confirmHazards).toHaveBeenCalledTimes(1);
});

test("a stretch written with its indices reversed covers each coordinate between them", async () => {
  dataSpies.directions.mockResolvedValue(
    routeWith(true, false, {
      coordinates: LONG_LINE,
      roadAccessInfo: [{ fromIndex: 2, toIndex: 0, values: ["PRIVATE"] }],
    }),
  );
  const confirmHazards = vi.fn(async () => true);
  const route = buildRouteFn(dataStub, { confirmHazards });

  await route("hiking-and-trail", viasA);
  expect(confirmHazards).toHaveBeenCalledTimes(1);

  // Each end of the reversed stretch, named alone, is a place already accepted.
  for (const index of [0, 2]) {
    dataSpies.directions.mockResolvedValue(
      routeWith(true, false, {
        coordinates: LONG_LINE,
        roadAccessInfo: [{ fromIndex: index, toIndex: index, values: ["PRIVATE"] }],
      }),
    );
    await route("hiking-and-trail", [...viasB, [6.3 + index / 100, 45.3]]);
  }

  expect(confirmHazards).toHaveBeenCalledTimes(1);
});
