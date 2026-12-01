import { describe, expect, test } from "vite-plus/test";

import { functionsAlike, sameMembers } from "./sameMembers.js";

describe("sameMembers", () => {
  test("reads an object written again with the same members as the same", () => {
    const stops = [{ at: 0, color: "#000" }];

    expect(
      sameMembers(
        { mode: "slope", stops },
        { mode: "slope", stops: [{ at: 0, color: "#000" }] },
        3,
      ),
    ).toBe(true);
    expect(sameMembers({ mode: "slope" }, { mode: "grade" }, 3)).toBe(false);
    expect(sameMembers({ mode: "slope" }, { mode: "slope", extra: 1 }, 3)).toBe(false);
  });

  test("compares below its depth by identity alone", () => {
    expect(sameMembers({ geometry: [1, 2] }, { geometry: [1, 2] }, 1)).toBe(false);
    expect(sameMembers({ geometry: [1, 2] }, { geometry: [1, 2] }, 2)).toBe(true);
  });

  test("never walks an instance of a class", () => {
    class Client {
      readonly origin = "https://api.mountaya.com";
    }

    expect(sameMembers(new Client(), new Client(), 3)).toBe(false);
  });

  test("tells an array from an object that states the same keys", () => {
    expect(sameMembers([1], { 0: 1 }, 3)).toBe(false);
    expect(sameMembers({ 0: 1 }, [1], 3)).toBe(false);
  });

  test("reads two functions as the same where the leaves are compared by kind", () => {
    const seam = () => ({ locate: () => undefined, permission: () => undefined });

    expect(sameMembers(seam(), seam(), 3)).toBe(false);
    expect(sameMembers(seam(), seam(), 3, functionsAlike)).toBe(true);
    expect(sameMembers({ zoom: 1 }, { zoom: 2 }, 3, functionsAlike)).toBe(false);
  });
});
