// @vitest-environment happy-dom

import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, test } from "vite-plus/test";

import type { UnitLength, UnitPace } from "@mountaya/elements/units";

import { useSpeedControlLabel } from "./useSpeedControlLabel.js";

/**
 * The label a rate field and the popover that frames it share.
 *
 * Both preferences decide it and only one of them looks like it should: the pace preference picks
 * the form, the length preference picks the unit inside it. So every pairing is spelled out, and
 * the English bundle answers without a provider, which is the words a studio ships with.
 */

afterEach(cleanup);

const labelFor = (length: UnitLength, pace: UnitPace): string =>
  renderHook(() => useSpeedControlLabel(length, pace)).result.current;

test("a rate per unit of time is a Speed, in either measurement system", () => {
  expect(labelFor("metric", "per-time")).toBe("Speed");
  expect(labelFor("imperial", "per-time")).toBe("Speed");
});

test("a rate per unit of distance is a Pace, in either measurement system", () => {
  expect(labelFor("metric", "per-distance")).toBe("Pace");
  expect(labelFor("imperial", "per-distance")).toBe("Pace");
});
