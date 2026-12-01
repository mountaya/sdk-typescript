import type { Position } from "geojson";
import { describe, expect, expectTypeOf, test } from "vite-plus/test";

import {
  SEGMENT_ROUTE_REFUSED,
  type SegmentAnalyzeFn,
  type SegmentRouteFn,
  type SegmentRouteOptions,
  type SegmentRouteResult,
} from "./segmentRoute.js";

describe("SegmentRouteFn", () => {
  test("is handed the signal of the request beside the activity and the vias", () => {
    expectTypeOf<Parameters<SegmentRouteFn>>().toEqualTypeOf<
      [activitySlug: string, vias: Position[], options?: SegmentRouteOptions]
    >();
    expectTypeOf<SegmentRouteOptions["signal"]>().toEqualTypeOf<AbortSignal | undefined>();
  });

  test("still takes a router written for the activity and the vias alone", () => {
    // Additive: a host's router that reads no third argument is a SegmentRouteFn as it stands.
    const twoArguments = (_activitySlug: string, _vias: Position[]): Promise<SegmentRouteResult> =>
      Promise.resolve(null);

    expectTypeOf(twoArguments).toExtend<SegmentRouteFn>();
  });

  test("a router reads the signal to raise no prompt for a route nobody waits on", async () => {
    const prompted: string[] = [];
    const routeFn: SegmentRouteFn = async (activitySlug, _vias, options) => {
      // The route answered. The engine has dropped the request meanwhile: no question is asked.
      await Promise.resolve();
      if (options?.signal?.aborted === true) {
        return null;
      }

      prompted.push(activitySlug);

      return SEGMENT_ROUTE_REFUSED;
    };
    const dropped = new AbortController();
    const awaited = new AbortController();

    const superseded = routeFn("hiking", [], { signal: dropped.signal });
    dropped.abort();

    await expect(superseded).resolves.toBeNull();
    await expect(routeFn("cycling", [], { signal: awaited.signal })).resolves.toBe(
      SEGMENT_ROUTE_REFUSED,
    );
    expect(prompted).toEqual(["cycling"]);
  });
});

test("an analyzer is handed the request's options last, as a router is", () => {
  expectTypeOf<Parameters<SegmentAnalyzeFn>[2]>().toEqualTypeOf<SegmentRouteOptions | undefined>();

  // An analyzer written for the activity and the line alone is one as it stands.
  const analyze: SegmentAnalyzeFn = async (_activity, _line) => null;
  expect(analyze).toBeTypeOf("function");
});
