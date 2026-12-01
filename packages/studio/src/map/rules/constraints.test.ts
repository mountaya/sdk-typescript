import { describe, expect, test } from "vite-plus/test";

import { effectiveZoomBounds } from "@mountaya/elements/geo";

import { holds, type Same } from "../../../test/typeProbes.js";
import type { StudioCameraConstraints, StudioConstraintResolver } from "./constraints.js";

/**
 * The module declares types and computes nothing, so what is held is what each type takes
 * and refuses: a probe compiles only while the type answers as stated, and fails `tsc` by name
 * the day a member is renamed, widened or dropped.
 */

describe("StudioCameraConstraints", () => {
  test("takes null for the box, which is unrestricted panning and no box the size of the world", () => {
    type Box = StudioCameraConstraints["maxBounds"];

    expect(holds<null extends Box ? true : false>(true)).toBe(true);
    expect(holds<[number, number, number, number] extends Box ? true : false>(true)).toBe(true);
    // An absent member is not the same answer as null, and the type takes null alone.
    expect(holds<undefined extends Box ? true : false>(false)).toBe(false);
  });

  test("states both zooms as numbers, and neither as optional", () => {
    type Zooms = Pick<StudioCameraConstraints, "maxZoom" | "minZoom">;

    expect(holds<Same<Zooms, { maxZoom: number; minZoom: number }>>(true)).toBe(true);
    expect(holds<{ maxBounds: null } extends StudioCameraConstraints ? true : false>(false)).toBe(
      false,
    );
  });

  test("is what the effective zoom bounds answer, with a box beside them", () => {
    // The zoom pair a host hands over is the effective one, so the rule's answer fits as it is.
    const constraints: StudioCameraConstraints = {
      maxBounds: null,
      ...effectiveZoomBounds({ zoomMax: 16, zoomMin: 6 }),
    };

    expect(constraints.minZoom).toBeLessThan(constraints.maxZoom);
    expect(constraints.maxBounds).toBeNull();
  });
});

describe("StudioConstraintResolver", () => {
  test("is asked with the camera's centre, and answers constraints or null", () => {
    expect(
      holds<Same<Parameters<StudioConstraintResolver>, [center: [number, number]]>>(true),
    ).toBe(true);
    expect(
      holds<Same<ReturnType<StudioConstraintResolver>, StudioCameraConstraints | null>>(true),
    ).toBe(true);
  });

  test("refuses a resolver that answers nothing at all, or a promise", () => {
    // Unconstrained is null, stated. A host whose rules are in flight answers null and is asked
    // again: the studio never waits on a resolver.
    expect(holds<(() => undefined) extends StudioConstraintResolver ? true : false>(false)).toBe(
      false,
    );
    expect(
      holds<
        (() => Promise<StudioCameraConstraints>) extends StudioConstraintResolver ? true : false
      >(false),
    ).toBe(false);
  });
});
