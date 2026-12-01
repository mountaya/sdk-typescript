import type { Position } from "geojson";
import { expect, test, vi } from "vite-plus/test";

import { SEGMENT_ROUTE_REFUSED } from "@mountaya/elements/seams";

import { dataClientStub } from "../../../test/dataTestHelpers.js";
import { densifyLine } from "./densify.js";
import { buildAnalyzeFn, buildRouteFn } from "./routing.js";

/**
 * The figures `densifyLine` produces, pinned by value.
 *
 * `routingProfile.test.ts` holds the densification's rules (no sub-edge over the interval,
 * every drawn vertex kept, the cap). This suite holds its NUMBERS: how many samples an edge of a
 * known length splits into, which is the length in meters, and where an inserted sample lands,
 * which is the angle arithmetic of the great circle. Both go through the unit factors of
 * `@mountaya/elements/units`, so a factor that moved would move a figure here.
 */

/** One degree of the prime meridian, north from the equator: 111,194.93 m on the mean sphere. */
const MERIDIAN: Position[] = [
  [0, 0],
  [0, 1],
];

/** A diagonal edge of about 13.6 km in the Alps. */
const DIAGONAL: Position[] = [
  [6.8, 45.8],
  [6.9, 45.9],
];

/** An edge of about 23.7 km whose short way round crosses the antimeridian. */
const CROSSING: Position[] = [
  [179.9, -20],
  [-179.9, -20.1],
];

/** expectPosition compares a sample to twelve decimal places of a degree, well under a micron. */
const expectPosition = (actual: Position | undefined, expected: readonly [number, number]) => {
  expect(actual?.[0]).toBeCloseTo(expected[0], 12);
  expect(actual?.[1]).toBeCloseTo(expected[1], 12);
};

test("an edge splits into as many samples as its length in meters holds intervals", () => {
  // An interval just under the meridian's 111,194.93 m needs one inserted sample, and one just
  // over it needs none.
  expect(densifyLine(MERIDIAN, 111_194, 4_000)).toHaveLength(3);
  expect(densifyLine(MERIDIAN, 111_195, 4_000)).toHaveLength(2);

  // Twelve sub-steps of at most ten kilometers, so eleven samples between the two ends.
  expect(densifyLine(MERIDIAN, 10_000, 4_000)).toHaveLength(13);
});

test("an inserted sample sits on the great circle between the two ends", () => {
  const meridian = densifyLine(MERIDIAN, 10_000, 4_000);
  expectPosition(meridian[1], [0, 1 / 12]);
  expectPosition(meridian[6], [0, 0.5]);

  // Fourteen sub-steps at a one-kilometer interval.
  const diagonal = densifyLine(DIAGONAL, 1_000, 4_000);
  expect(diagonal).toHaveLength(15);
  expectPosition(diagonal[1], [6.80713094288527, 45.80714574698133]);
  expectPosition(diagonal[7], [6.8499550525286255, 45.85001090349915]);
  expectPosition(diagonal[13], [6.8928452074220115, 45.892860038553884]);
});

test("an edge across the antimeridian is sampled the short way round", () => {
  // Five sub-steps at a five-kilometer interval. A sample taken the long way round would land
  // thousands of kilometers from the edge instead.
  const crossing = densifyLine(CROSSING, 5_000, 4_000);

  expect(crossing).toHaveLength(6);
  expectPosition(crossing[3], [-179.98003057928645, -20.06002698703413]);
});

test("the sample budget bounds the points inserted between the vertices, never the vertices", () => {
  // Six thousand vertices ten meters apart along the equator: every edge is already shorter
  // than the interval, so nothing is inserted and every vertex stands, past a budget of 4,000.
  const dense: Position[] = Array.from({ length: 6_000 }, (_, index) => [index * 0.00009, 0]);

  expect(densifyLine(dense, 50, 4_000)).toHaveLength(6_000);

  // About three hundred kilometers over four vertices: the interval coarsens to the length
  // over the budget, each of the three edges rounds its sub-steps up, and the result stays
  // within the vertices plus the budget.
  const long: Position[] = [
    [0, 0],
    [0, 0.9],
    [0, 1.8],
    [0, 2.7],
  ];
  const densified = densifyLine(long, 50, 4_000);

  expect(densified.length).toBeGreaterThan(4_000);
  expect(densified.length).toBeLessThanOrEqual(long.length + 4_000);
  // Every original vertex is among the samples, in order.
  expect(densified[0]).toEqual([0, 0]);
  expect(densified.at(-1)).toEqual([0, 2.7]);
});

/**
 * A route along the two-point line as the router answers it, crossing one restricted way or
 * none. Only the geometry, the figures and the advisories matter to the hazard gate.
 */
const routeAnswer = (restricted: boolean) => ({
  routes: [
    {
      analysis: {
        advisories: {
          restrictedAccess: restricted,
          roadAccessInfo: restricted ? [{ fromIndex: 0, toIndex: 1, values: ["PRIVATE"] }] : [],
          tollway: false,
          tollwayInfo: [],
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
        coordinates: [
          [6, 45],
          [6.1, 45.1],
        ],
        type: "LineString",
      },
      steps: [],
      summary: "",
    },
  ],
});

/** The vias an edit opens with, and the same shape after the reader placed a via in it. */
const OPENING_VIAS: Position[] = [
  [6, 45],
  [6.1, 45.1],
];
const PLACED_VIAS: Position[] = [
  [6, 45],
  [6.05, 45.05],
  [6.1, 45.1],
];
const PLACED_AGAIN_VIAS: Position[] = [
  [6, 45],
  [6.07, 45.07],
  [6.1, 45.1],
];

/**
 * A router whose every answer the test settles by hand, in the order it chooses: `answer(n)`
 * resolves the n-th request with the route over the restricted way, `answerOpen(n)` with the
 * route that crosses none, and `fail(n)` rejects it.
 */
const deferredRouter = () => {
  const settlers: { reject: (fault: Error) => void; resolve: (value: unknown) => void }[] = [];
  const directions = vi.fn(
    (_input: { waypoints: number[][] }, _options?: { signal?: AbortSignal | undefined }) =>
      new Promise((resolve, reject) => {
        settlers.push({ reject, resolve });
      }),
  );

  return {
    answer: (request: number) => settlers[request]?.resolve(routeAnswer(true)),
    answerOpen: (request: number) => settlers[request]?.resolve(routeAnswer(false)),
    client: dataClientStub({ directions }),
    directions,
    fail: (request: number) => settlers[request]?.reject(new Error("the router is unreachable")),
  };
};

/** Lets every continuation queued so far run, so a call that is going to prompt has prompted. */
const settled = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

test("the opening shape's hazards are accepted when a later placement's route answers before its own", async () => {
  const router = deferredRouter();
  const confirmHazards = vi.fn(async () => true);
  const route = buildRouteFn(router.client, { confirmHazards, seedVias: OPENING_VIAS });

  // The opening route is slow, and the reader places a via at once.
  const opening = route("hiking-and-trail", OPENING_VIAS);
  const placement = route("hiking-and-trail", PLACED_VIAS);
  router.answer(1);
  await settled();

  // The placement crosses the way the reader arrived on. What that way is becomes known when
  // the opening route answers, so the placement waits for it and asks nothing.
  expect(confirmHazards).not.toHaveBeenCalled();
  router.answer(0);

  expect(await opening).toMatchObject({ distance: 1200 });
  expect(await placement).toMatchObject({ distance: 1200 });
  expect(confirmHazards).not.toHaveBeenCalled();
});

test("an opening route that fails leaves the opening shape to be accepted when it is routed again", async () => {
  const router = deferredRouter();
  const confirmHazards = vi.fn(async () => true);
  const route = buildRouteFn(router.client, { confirmHazards, seedVias: OPENING_VIAS });

  const failed = route("hiking-and-trail", OPENING_VIAS);
  router.fail(0);
  await expect(failed).rejects.toThrow("the router is unreachable");

  const again = route("hiking-and-trail", OPENING_VIAS);
  router.answer(1);

  expect(await again).toMatchObject({ distance: 1200 });
  expect(confirmHazards).not.toHaveBeenCalled();
});

test("a route is asked about whichever call brought it: the engine reads an earlier call's answer under a later request that shares it", async () => {
  const router = deferredRouter();
  const confirmHazards = vi.fn(async () => true);
  const route = buildRouteFn(router.client, { confirmHazards });

  // The reader drags out to another shape and back. The engine asks for the first shape once,
  // shares that call with the identical request made last, and keeps its route.
  const first = route("hiking-and-trail", PLACED_VIAS);
  const second = route("hiking-and-trail", PLACED_AGAIN_VIAS);
  router.answerOpen(1);

  expect(await second).toMatchObject({ distance: 1200 });
  expect(confirmHazards).not.toHaveBeenCalled();

  // The first call's route crosses a way the reader never accepted, and a later call was made
  // since. It is the route the engine keeps, so the reader is asked.
  router.answer(0);

  expect(await first).toMatchObject({ distance: 1200 });
  expect(confirmHazards).toHaveBeenCalledTimes(1);
  // The way is private, and the reader is asked about it as one.
  expect(confirmHazards).toHaveBeenCalledWith(["private"]);
});

test("two routes over one restricted way ask once: the second reads what the first answer accepted", async () => {
  const router = deferredRouter();
  const confirmHazards = vi.fn(async () => true);
  const route = buildRouteFn(router.client, { confirmHazards });

  const earlier = route("hiking-and-trail", PLACED_VIAS);
  const later = route("hiking-and-trail", PLACED_AGAIN_VIAS);
  router.answer(0);

  expect(await earlier).toMatchObject({ distance: 1200 });
  expect(confirmHazards).toHaveBeenCalledTimes(1);

  router.answer(1);

  expect(await later).toMatchObject({ distance: 1200 });
  expect(confirmHazards).toHaveBeenCalledTimes(1);
});

test("a refusal records nothing, so the next route over the same way asks for itself", async () => {
  const router = deferredRouter();
  const confirmHazards = vi.fn(async () => false);
  const route = buildRouteFn(router.client, { confirmHazards });

  const earlier = route("hiking-and-trail", PLACED_VIAS);
  const later = route("hiking-and-trail", PLACED_AGAIN_VIAS);
  router.answer(0);

  expect(await earlier).toBe(SEGMENT_ROUTE_REFUSED);
  expect(confirmHazards).toHaveBeenCalledTimes(1);

  router.answer(1);

  expect(await later).toBe(SEGMENT_ROUTE_REFUSED);
  expect(confirmHazards).toHaveBeenCalledTimes(2);
});

test("a route that answers while a prompt is open waits for it, and a yes to the same way is not asked twice", async () => {
  const router = deferredRouter();
  let decide: (approved: boolean) => void = () => undefined;
  const confirmHazards = vi.fn(
    () =>
      new Promise<boolean>((resolve) => {
        decide = resolve;
      }),
  );
  const route = buildRouteFn(router.client, { confirmHazards });

  const first = route("hiking-and-trail", PLACED_VIAS);
  router.answer(0);
  await settled();
  expect(confirmHazards).toHaveBeenCalledTimes(1);

  // A second request is made and answered while the reader is still being asked.
  const second = route("hiking-and-trail", PLACED_AGAIN_VIAS);
  router.answer(1);
  await settled();
  expect(confirmHazards).toHaveBeenCalledTimes(1);

  decide(true);

  expect(await first).toMatchObject({ distance: 1200 });
  expect(await second).toMatchObject({ distance: 1200 });
  expect(confirmHazards).toHaveBeenCalledTimes(1);
});

test("a route the engine dropped while it was out is put to nobody", async () => {
  const router = deferredRouter();
  const confirmHazards = vi.fn(async () => true);
  const route = buildRouteFn(router.client, { confirmHazards });
  const dropped = new AbortController();

  const placement = route("hiking-and-trail", PLACED_VIAS, { signal: dropped.signal });
  // A request for other vias replaced this one: the line it would draw is one the reader no
  // longer sees. The router's double answers all the same, as a router that ignores the signal.
  dropped.abort();
  router.answer(0);
  const outcome = await placement.then(
    () => "answered",
    (reason: unknown) => reason,
  );

  expect(confirmHazards).not.toHaveBeenCalled();
  // Rejected with the abort it was told of, which the engine reads as its own drop.
  expect(outcome).toBe(dropped.signal.reason);
});

test("a route dropped while it waits on an open prompt is asked nothing once that prompt is answered", async () => {
  const router = deferredRouter();
  let decide: (approved: boolean) => void = () => undefined;
  const confirmHazards = vi.fn(
    () =>
      new Promise<boolean>((resolve) => {
        decide = resolve;
      }),
  );
  const route = buildRouteFn(router.client, { confirmHazards });
  const dropped = new AbortController();

  const first = route("hiking-and-trail", PLACED_VIAS);
  router.answer(0);
  await settled();
  const second = route("hiking-and-trail", PLACED_AGAIN_VIAS, { signal: dropped.signal });
  router.answer(1);
  await settled();
  // The second route waits behind the prompt, and the engine drops it there.
  dropped.abort();
  decide(false);

  expect(await first).toBe(SEGMENT_ROUTE_REFUSED);
  await expect(second).rejects.toBe(dropped.signal.reason);
  // A no records nothing, so a second route that nothing drops asks for itself.
  expect(confirmHazards).toHaveBeenCalledTimes(1);
});

test("a placement's request is handed the engine's signal, and the opening shape's runs to its answer without it", async () => {
  const router = deferredRouter();
  const confirmHazards = vi.fn(async () => true);
  const route = buildRouteFn(router.client, { confirmHazards, seedVias: OPENING_VIAS });
  const openingDropped = new AbortController();
  const placed = new AbortController();

  const opening = route("hiking-and-trail", OPENING_VIAS, { signal: openingDropped.signal });
  const placement = route("hiking-and-trail", PLACED_VIAS, { signal: placed.signal });
  // The first placement replaces the opening request, as the engine drops it.
  openingDropped.abort();

  // What the reader arrived on is learned from the opening route alone: aborted, its hazards
  // would be put to them as a placement's.
  expect(router.directions.mock.calls[0]?.[1]?.signal).toBeUndefined();
  expect(router.directions.mock.calls[1]?.[1]?.signal).toBe(placed.signal);

  router.answer(0);
  router.answer(1);

  expect(await opening).toMatchObject({ distance: 1200 });
  expect(await placement).toMatchObject({ distance: 1200 });
  expect(confirmHazards).not.toHaveBeenCalled();
});

/** An edge of about a kilometer drawn on the world copy east of the antimeridian. */
const WORLD_COPY: Position[] = [
  [190, 10],
  [190.01, 10],
];

test("a line drawn on a world copy is densified within the range the wire writes a longitude in", () => {
  const densified = densifyLine(WORLD_COPY, 50, 400);

  // The vertices come back by whole turns, beside the samples between them, which the great
  // circle answers in range already: no two neighbours stand a turn apart.
  expectPosition(densified[0], [-170, 10]);
  expectPosition(densified.at(-1), [-169.99, 10]);
  for (const [longitude] of densified) {
    expect(Math.abs(longitude ?? Number.NaN)).toBeLessThanOrEqual(180);
  }
  // A single point is narrowed and brought back the same way.
  expect(densifyLine([[190, 10, 1200]], 50, 400)).toEqual([[-170, 10]]);
  // A longitude in range is kept to the digit, the antimeridian's own included.
  expect(
    densifyLine(
      [
        [180, 10],
        [-180, 10.0001],
      ],
      50,
      400,
    )[0],
  ).toEqual([180, 10]);
});

test("the router and the analysis are asked about a world copy's line within the wire's range", async () => {
  const directions = vi.fn(async (_input: { waypoints: number[][] }) => routeAnswer(false));
  const analyzeGeometry = vi.fn(async (_input: { coordinates: number[][] }) => {
    throw new Error("the analysis is not read here");
  });
  const client = dataClientStub({ analyzeGeometry, directions });

  await buildRouteFn(client)("hiking-and-trail", [
    [190, 10, 1200],
    [-190, 10.1],
  ]);
  const asked = directions.mock.calls[0]?.[0].waypoints;
  // By whole turns, with what follows the longitude left as it came.
  expect(asked?.[0]?.[0]).toBeCloseTo(-170, 9);
  expect(asked?.[0]?.slice(1)).toEqual([10, 1200]);
  expect(asked?.[1]?.[0]).toBeCloseTo(170, 9);

  await buildAnalyzeFn(client)("hiking-and-trail", WORLD_COPY);
  const analyzed = analyzeGeometry.mock.calls[0]?.[0].coordinates ?? [];
  expect(analyzed.length).toBeGreaterThan(2);
  for (const [longitude] of analyzed) {
    expect(longitude).toBeLessThan(-169.98);
    expect(longitude).toBeGreaterThanOrEqual(-170.000001);
  }
});

test("a seed stated on a world copy is the opening shape when the engine routes it in range", async () => {
  const router = deferredRouter();
  const confirmHazards = vi.fn(async () => true);
  const route = buildRouteFn(router.client, {
    confirmHazards,
    seedVias: OPENING_VIAS.map(([longitude = 0, latitude = 0]) => [longitude + 360, latitude]),
  });

  const opening = route("hiking-and-trail", OPENING_VIAS);
  router.answer(0);

  expect(await opening).toMatchObject({ distance: 1200 });
  expect(confirmHazards).not.toHaveBeenCalled();
});

/** A line of five positions about 800 m apart, each in a hazard cell of its own. */
const FIVE_POSITIONS: Position[] = [
  [6, 45],
  [6.01, 45],
  [6.02, 45],
  [6.03, 45],
  [6.04, 45],
];

/** One stretch of `FIVE_POSITIONS` and the access values the router reports on it. */
interface AccessStretch {
  readonly fromIndex: number;
  readonly toIndex: number;
  readonly values: readonly string[];
}

/**
 * A router that answers the line above with the restricted-access advisory each call is handed
 * in turn: its flag, and the stretches it places the flag with.
 */
const accessRouter = (
  ...answers: { readonly restrictedAccess: boolean; readonly stretches: AccessStretch[] }[]
) => {
  let call = 0;
  const directions = vi.fn(async () => {
    const answer = answers[call] ?? answers.at(-1);
    call += 1;

    return {
      routes: [
        {
          analysis: {
            advisories: {
              restrictedAccess: answer?.restrictedAccess ?? false,
              roadAccessInfo: (answer?.stretches ?? []).map((stretch) => ({
                ...stretch,
                values: [...stretch.values],
              })),
              tollway: false,
              tollwayInfo: [],
            },
            slopeInfo: [],
            speedInfo: [],
            surfaceInfo: [],
            trailDifficultyInfo: [],
            wayTypeInfo: [],
          },
          avoidance: "NOT_REQUESTED",
          distance: 3200,
          duration: 2400,
          elevation: null,
          geometry: { coordinates: FIVE_POSITIONS, type: "LineString" },
          steps: [],
          summary: "",
        },
      ],
    };
  });

  return dataClientStub({ directions });
};

test("each restricted stretch is asked about as the kind its values are grouped into, most severe first", async () => {
  const confirmHazards = vi.fn(async () => true);
  const route = buildRouteFn(
    accessRouter({
      restrictedAccess: true,
      stretches: [
        { fromIndex: 2, toIndex: 3, values: ["SERVICE"] },
        // A destination-only way that is private as well is told as private, the more severe.
        { fromIndex: 0, toIndex: 1, values: ["DESTINATION", "PRIVATE"] },
      ],
    }),
    { confirmHazards },
  );

  await route("hiking-and-trail", PLACED_VIAS);

  expect(confirmHazards).toHaveBeenCalledWith(["private", "service"]);
});

test("a stretch over an agricultural, forestry or permissive way is never asked about", async () => {
  const confirmHazards = vi.fn(async () => true);
  const route = buildRouteFn(
    accessRouter(
      { restrictedAccess: true, stretches: [{ fromIndex: 0, toIndex: 1, values: ["PRIVATE"] }] },
      // The same private way, accepted already, and farm and forest tracks the reader has not
      // seen: ordinary terrain on foot, and no question to put.
      {
        restrictedAccess: true,
        stretches: [
          { fromIndex: 0, toIndex: 1, values: ["PRIVATE"] },
          { fromIndex: 2, toIndex: 3, values: ["AGRICULTURAL"] },
          { fromIndex: 3, toIndex: 4, values: ["FORESTRY", "PERMISSIVE"] },
        ],
      },
    ),
    { confirmHazards },
  );

  await route("hiking-and-trail", PLACED_VIAS);
  expect(confirmHazards).toHaveBeenCalledTimes(1);

  await route("hiking-and-trail", PLACED_AGAIN_VIAS);
  expect(confirmHazards).toHaveBeenCalledTimes(1);
});

test("a flag no stretch places is asked about as a restricted way, once per edit", async () => {
  const confirmHazards = vi.fn(async () => true);
  const route = buildRouteFn(
    accessRouter(
      // The routing graph raised the warning and carries no per-stretch data.
      { restrictedAccess: true, stretches: [] },
      // Its only stretch names no kind: there is still a flag, and nothing says which way.
      { restrictedAccess: true, stretches: [{ fromIndex: 0, toIndex: 1, values: ["FORESTRY"] }] },
    ),
    { confirmHazards },
  );

  await route("hiking-and-trail", PLACED_VIAS);
  expect(confirmHazards).toHaveBeenCalledWith(["restricted"]);

  await route("hiking-and-trail", PLACED_AGAIN_VIAS);
  expect(confirmHazards).toHaveBeenCalledTimes(1);
});

test("a way accepted as one kind is asked about again when it reads as another", async () => {
  const confirmHazards = vi.fn(async () => true);
  const route = buildRouteFn(
    accessRouter(
      { restrictedAccess: true, stretches: [{ fromIndex: 0, toIndex: 1, values: ["PERMIT"] }] },
      { restrictedAccess: true, stretches: [{ fromIndex: 0, toIndex: 1, values: ["NO"] }] },
    ),
    { confirmHazards },
  );

  await route("hiking-and-trail", PLACED_VIAS);
  await route("hiking-and-trail", PLACED_AGAIN_VIAS);

  // The keys name the kind as well as the place, so a yes to a permit is no yes to a way closed
  // to everyone over the same ground.
  expect(confirmHazards.mock.calls).toEqual([[["permit"]], [["forbidden"]]]);
});

test("a freehand line's analysis carries its restricted stretches in the REST spelling", async () => {
  const analyzeGeometry = vi.fn(async (input: { coordinates: number[][] }) => ({
    analysis: {
      advisories: {
        restrictedAccess: true,
        roadAccessInfo: [{ fromIndex: 0, toIndex: 1, values: ["PRIVATE", "PERMISSIVE"] }],
        tollway: false,
        tollwayInfo: [],
      },
      elevation: {
        altitude: { max: 1200, min: 1100 },
        ascent: 100,
        descent: 0,
        gradient: { max: 5, min: 0 },
      },
      elevations: input.coordinates.map(() => 1100),
      slopeInfo: [],
      speedInfo: [],
      surfaceInfo: [],
      trailDifficultyInfo: [],
      wayTypeInfo: [],
    },
    duration: 600,
  }));

  const analyzed = await buildAnalyzeFn(dataClientStub({ analyzeGeometry }))(
    "hiking-and-trail",
    FIVE_POSITIONS,
  );

  expect(analyzed?.roadAccessInfo).toEqual([
    { from_index: 0, to_index: 1, values: ["private", "permissive"] },
  ]);
});
