import { describe, expect, test } from "vitest";

import { statedMembers } from "./patch.js";

describe("statedMembers", () => {
  test("keeps each member that states a value, the falsy ones included", () => {
    const patch = { color: "", count: 0, label: null, visible: false };

    expect(statedMembers(patch)).toEqual({ color: "", count: 0, label: null, visible: false });
  });

  test("leaves out a member stated as undefined, so a spread of the answer overwrites nothing with it", () => {
    const held = { color: "#123456", lngLat: [6.86, 45.83] };
    const patch: { color?: string | undefined; lngLat?: number[] | undefined } = {
      color: "#654321",
      lngLat: undefined,
    };

    const stated = statedMembers(patch);

    expect(Object.keys(stated)).toEqual(["color"]);
    expect({ ...held, ...stated }).toEqual({ color: "#654321", lngLat: [6.86, 45.83] });
  });

  test("answers no member for a patch that states none", () => {
    expect(statedMembers({})).toEqual({});
    expect(statedMembers({ range: undefined })).toEqual({});
  });

  test("reads the patch's own members alone, and hands back another object", () => {
    const inherited = Object.create({ color: "#000000" }) as { color?: string; label?: string };
    inherited.label = "Camp";

    const stated = statedMembers(inherited);

    expect(stated).toEqual({ label: "Camp" });
    expect(Object.hasOwn(stated, "color")).toBe(false);
    expect(stated).not.toBe(inherited);
  });
});
