import { describe, expect, it, vi } from "vite-plus/test";

import { resolveWrite } from "./storeWrite.js";

describe("resolveWrite", () => {
  it("calls a function with the state that stands and answers what it returns", () => {
    const state = { count: 1 };
    const compute = vi.fn((standing: { count: number }) => ({ count: standing.count + 1 }));

    expect(resolveWrite(compute, state)).toEqual({ count: 2 });
    expect(compute).toHaveBeenCalledWith(state);
  });

  it("answers a value handed as it is", () => {
    const patch = { count: 3 };

    expect(resolveWrite(patch, { count: 1 })).toBe(patch);
  });
});
