// @vitest-environment happy-dom

import { describe, expect, test } from "vite-plus/test";

import { releaseImplicitCapture } from "./pointerCapture.js";

/** An element that reports a capture for one pointer, and records what it is asked to release. */
const capturing = (held: number) => {
  const released: number[] = [];
  const target = document.createElement("div");
  Object.assign(target, {
    hasPointerCapture: (pointerId: number) => pointerId === held,
    releasePointerCapture: (pointerId: number) => {
      released.push(pointerId);
    },
  });

  return { released, target };
};

describe("releaseImplicitCapture", () => {
  test("releases the capture the pointer holds on its target", () => {
    const { released, target } = capturing(7);

    releaseImplicitCapture({ pointerId: 7, target });

    expect(released).toEqual([7]);
  });

  test("releases nothing for a pointer that holds no capture", () => {
    const { released, target } = capturing(7);

    releaseImplicitCapture({ pointerId: 1, target });

    expect(released).toEqual([]);
  });

  test("does nothing for a target that is no element", () => {
    expect(() => releaseImplicitCapture({ pointerId: 7, target: null })).not.toThrow();
    expect(() => releaseImplicitCapture({ pointerId: 7, target: window })).not.toThrow();
  });
});
