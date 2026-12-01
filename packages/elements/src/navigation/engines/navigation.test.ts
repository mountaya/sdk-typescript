import type { Position } from "geojson";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  MountayaElementsError,
  MountayaElementsRejectionError,
} from "../../errors/rules/errors.js";
import { METERS_PER_DEGREE_MEAN_SPHERE } from "../../geo/rules/geodesy.js";
import { OFF_ROUTE_METERS } from "../rules/offRoute.js";
import type { LngLat, NavigationRoute } from "../rules/types.js";
import { NavigationEngine } from "./navigation.js";

// Every line the navigation rules measure, in order. The measurement still runs, so every case
// reads real figures; what the record adds is how often a followed route's line is measured.
const measured = vi.hoisted(() => ({ lines: [] as (readonly Position[])[] }));

vi.mock("../../geo/rules/geodesy.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../geo/rules/geodesy.js")>();

  return {
    ...actual,
    cumulativeMeters: (line: readonly Position[]) => {
      measured.lines.push(line);

      return actual.cumulativeMeters(line);
    },
  };
});

/**
 * The measurements a followed route's line may cost: one, when the first position is read along
 * it.
 *
 * A measurement is a haversine per vertex of the whole route, and a position arrives on every
 * fix, so a route measured per position pays for its whole length again on the path every fix
 * takes.
 */
const ROUTE_MEASURE_BUDGET = 1;

/** Two legs east along the equator, the route every case follows unless it names another. */
const eastward: NavigationRoute = {
  duration: 1200,
  line: [
    [0, 0],
    [0.01, 0],
    [0.02, 0],
  ],
  steps: [],
};

/** A position this many meters north of the equator at `longitude`. */
const north = (longitude: number, meters: number): LngLat => [
  longitude,
  meters / METERS_PER_DEGREE_MEAN_SPHERE,
];

/** A route source whose every request stays open until the test answers it. */
const heldSource = () => {
  const held: {
    readonly reject: (reason: unknown) => void;
    readonly request: string;
    readonly resolve: (route: NavigationRoute) => void;
    readonly signal: AbortSignal;
  }[] = [];
  const route = vi.fn(
    (request: string, { signal }: { readonly signal: AbortSignal }) =>
      new Promise<NavigationRoute>((resolve, reject) => {
        held.push({ reject, request, resolve, signal });
      }),
  );

  return { held, route };
};

/** Lets every answer already settled reach the engine. */
const settle = async (): Promise<void> => {
  for (let turn = 0; turn < 4; turn += 1) {
    await Promise.resolve();
  }
};

let engine: NavigationEngine<string> | undefined;

afterEach(() => {
  engine?.dispose();
  engine = undefined;
});

/** An engine over a held source, started and answered with `route`. */
const navigating = async (route: NavigationRoute = eastward) => {
  const source = heldSource();
  const navigation = new NavigationEngine({ route: source.route });

  engine = navigation;
  navigation.start("summit");
  source.held[0]?.resolve(route);
  await settle();

  return { navigation, source };
};

describe("NavigationEngine", () => {
  it("is idle and asks for nothing until it is started", () => {
    const source = heldSource();
    engine = new NavigationEngine({ route: source.route });

    expect(engine.getSnapshot()).toEqual({
      error: null,
      progress: null,
      route: null,
      status: "idle",
    });
    expect(source.route).not.toHaveBeenCalled();
  });

  it("routes on a start and navigates the route that lands, followed by its steps", async () => {
    const source = heldSource();
    const navigation = new NavigationEngine({ route: source.route });
    engine = navigation;

    navigation.start("summit");
    expect(navigation.getSnapshot().status).toBe("routing");
    expect(source.route).toHaveBeenCalledWith("summit", { signal: expect.any(AbortSignal) });

    source.held[0]?.resolve(eastward);
    await settle();

    const { route, status } = navigation.getSnapshot();
    expect(status).toBe("navigating");
    expect(route?.line).toBe(eastward.line);
    expect(route?.steps.map(({ maneuver }) => maneuver)).toEqual(["depart", "goal"]);
  });

  it("reads a position against the route: the progress, off it, back on it, and the arrival", async () => {
    const { navigation } = await navigating();

    navigation.setPosition(north(0.005, 10));
    expect(navigation.getSnapshot().status).toBe("navigating");
    expect(navigation.getSnapshot().progress?.toArrival.duration).toBeCloseTo(900, 6);

    navigation.setPosition(north(0.012, OFF_ROUTE_METERS + 1));
    expect(navigation.getSnapshot().status).toBe("off-route");

    navigation.setPosition(north(0.015, 0));
    expect(navigation.getSnapshot().status).toBe("navigating");

    // Past the end, and within the threshold of it.
    navigation.setPosition([0.0204, 0]);
    expect(navigation.getSnapshot().status).toBe("arrived");
    expect(navigation.getSnapshot().progress?.toArrival).toEqual({ distance: 0, duration: 0 });
  });

  it("reads the last position against a route that lands after it", async () => {
    const source = heldSource();
    const navigation = new NavigationEngine({ route: source.route });
    engine = navigation;

    navigation.setPosition([0.005, 0]);
    navigation.start("summit");
    source.held[0]?.resolve(eastward);
    await settle();

    expect(navigation.getSnapshot().progress?.along).toBeGreaterThan(0);
  });

  it("asks for a new route only off the route, once per answer, and follows the one that lands", async () => {
    const { navigation, source } = await navigating();

    navigation.reroute("from here");
    expect(source.route).toHaveBeenCalledTimes(1);

    navigation.setPosition(north(0.01, 200));
    navigation.reroute("from here");
    navigation.reroute("from here, again");
    expect(navigation.getSnapshot().status).toBe("rerouting");
    expect(source.route).toHaveBeenCalledTimes(2);

    // While the new route is awaited, a position moves nothing.
    navigation.setPosition(north(0.01, 0));
    expect(navigation.getSnapshot().status).toBe("rerouting");

    const back: NavigationRoute = { duration: 600, line: [north(0.01, 200), [0.02, 0]], steps: [] };
    navigation.setPosition(north(0.01, 200));
    source.held[1]?.resolve(back);
    await settle();

    expect(navigation.getSnapshot().status).toBe("navigating");
    expect(navigation.getSnapshot().route?.line).toBe(back.line);
  });

  it("hot-path budget route-measure: sixty fixes along a route and the new route it is left for measure each line at most ROUTE_MEASURE_BUDGET times", async () => {
    const { navigation, source } = await navigating();
    measured.lines.length = 0;

    // Thirty fixes along the way out, 5 m north of it, the traveller's progress moving on each.
    const alongs: number[] = [];
    for (let fix = 1; fix <= 30; fix += 1) {
      navigation.setPosition(north((0.01 * fix) / 30, 5));
      alongs.push(navigation.getSnapshot().progress?.along ?? Number.NaN);
    }

    expect(navigation.getSnapshot().status).toBe("navigating");
    expect(alongs.every((along, fix) => along > (alongs[fix - 1] ?? 0))).toBe(true);

    // Off the route, a new one asked for and followed, then thirty fixes along it to its end.
    const leftAt = north(0.012, 200);
    const back: NavigationRoute = { duration: 600, line: [leftAt, north(0.02, 200)], steps: [] };
    navigation.setPosition(leftAt);
    navigation.reroute("from here");
    source.held[1]?.resolve(back);
    await settle();

    for (let fix = 1; fix <= 30; fix += 1) {
      navigation.setPosition(north(0.012 + (0.0084 * fix) / 30, 200));
    }

    expect(navigation.getSnapshot()).toMatchObject({
      progress: { toArrival: { distance: 0 } },
      status: "arrived",
    });
    expect(navigation.getSnapshot().route?.line).toBe(back.line);

    // Each line followed, measured once: the length is the budget and the proof that the line was
    // measured at all. Nothing else is measured, the line already left least of all.
    expect(measured.lines.filter((line) => line === eastward.line)).toHaveLength(
      ROUTE_MEASURE_BUDGET,
    );
    expect(measured.lines.filter((line) => line === back.line)).toHaveLength(ROUTE_MEASURE_BUDGET);
    expect(measured.lines).toHaveLength(2 * ROUTE_MEASURE_BUDGET);
  });

  it("keeps the route held, off it, where a new route fails, and reports why", async () => {
    const { navigation, source } = await navigating();
    const failure = new Error("no signal");

    navigation.setPosition(north(0.01, 200));
    navigation.reroute("from here");
    source.held[1]?.reject(failure);
    await settle();

    const { error, route, status } = navigation.getSnapshot();
    expect(status).toBe("off-route");
    expect(error).toBe(failure);
    expect(route?.line).toBe(eastward.line);
  });

  it("fails a first route that fails, and wraps a rejection that is no Error", async () => {
    const source = heldSource();
    const navigation = new NavigationEngine({ route: source.route });
    engine = navigation;

    navigation.start("summit");
    source.held[0]?.reject("offline");
    await settle();

    const { error, status } = navigation.getSnapshot();
    expect(status).toBe("failed");
    expect(error).toBeInstanceOf(MountayaElementsRejectionError);
    expect(error?.cause).toBe("offline");
  });

  it("reads a source that throws as one that rejected", async () => {
    const navigation = new NavigationEngine<string>({
      route: () => {
        throw new Error("misconfigured");
      },
    });
    engine = navigation;

    navigation.start("summit");
    await settle();

    expect(navigation.getSnapshot()).toMatchObject({ status: "failed" });
    expect(navigation.getSnapshot().error?.message).toBe("misconfigured");
  });

  it("fails a route whose line holds no vertex", async () => {
    const source = heldSource();
    const navigation = new NavigationEngine({ route: source.route });
    engine = navigation;

    navigation.start("summit");
    source.held[0]?.resolve({ duration: null, line: [], steps: [] });
    await settle();

    expect(navigation.getSnapshot().status).toBe("failed");
    expect(navigation.getSnapshot().error).toBeInstanceOf(MountayaElementsError);
  });

  it("fails an answer that is no route", async () => {
    const source = heldSource();
    const navigation = new NavigationEngine({ route: source.route });
    engine = navigation;

    navigation.start("summit");
    // An answer of no route's shape, as a source no type checked hands one over.
    source.held[0]?.resolve(JSON.parse("{}"));
    await settle();

    expect(navigation.getSnapshot().status).toBe("failed");
    expect(navigation.getSnapshot().error).toBeInstanceOf(TypeError);
  });

  it("sends a start made in flight once the answer lands, and follows only the newest", async () => {
    const source = heldSource();
    const navigation = new NavigationEngine({ route: source.route });
    engine = navigation;

    navigation.start("a");
    navigation.start("b");
    navigation.start("c");
    expect(source.route.mock.calls.map(([request]) => request)).toEqual(["a"]);

    source.held[0]?.resolve(eastward);
    await settle();
    expect(navigation.getSnapshot().status).toBe("routing");
    expect(source.route.mock.calls.map(([request]) => request)).toEqual(["a", "c"]);

    const newest: NavigationRoute = { duration: null, line: [[1, 1]], steps: [] };
    source.held[1]?.resolve(newest);
    await settle();
    expect(navigation.getSnapshot().route?.line).toBe(newest.line);
  });

  it("abandons what is in flight on a stop, and drops its late answer", async () => {
    const source = heldSource();
    const navigation = new NavigationEngine({ route: source.route });
    engine = navigation;

    navigation.start("a");
    navigation.stop();
    expect(source.held[0]?.signal.aborted).toBe(true);
    expect(navigation.getSnapshot().status).toBe("idle");

    navigation.start("b");
    expect(source.route).toHaveBeenCalledTimes(2);

    source.held[0]?.resolve(eastward);
    await settle();
    expect(navigation.getSnapshot().status).toBe("routing");
  });

  it("refuses a position that names no place, by its value", () => {
    engine = new NavigationEngine({ route: heldSource().route });

    expect(() => engine?.setPosition([Number.NaN, 45])).toThrow(/\[NaN,45\]/);
  });

  it("tells its listeners of a change and of nothing that changed nothing", async () => {
    const { navigation } = await navigating();
    const listener = vi.fn();
    const release = navigation.subscribe(listener);

    navigation.setPosition([0.005, 0]);
    navigation.setPosition([0.005, 0]);
    expect(listener).toHaveBeenCalledTimes(1);

    release();
    navigation.setPosition([0.006, 0]);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("does nothing once disposed, and drops an answer that lands after", async () => {
    const source = heldSource();
    const navigation = new NavigationEngine({ route: source.route });
    const listener = vi.fn();

    navigation.subscribe(listener);
    navigation.start("summit");
    listener.mockClear();
    navigation.dispose();
    expect(source.held[0]?.signal.aborted).toBe(true);

    source.held[0]?.resolve(eastward);
    await settle();
    navigation.start("again");
    navigation.subscribe(listener);

    expect(listener).not.toHaveBeenCalled();
    expect(source.route).toHaveBeenCalledTimes(1);
    expect(navigation.getSnapshot().status).toBe("routing");
  });
});
