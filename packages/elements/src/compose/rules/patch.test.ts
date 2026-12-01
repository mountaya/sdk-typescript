import { describe, expect, test } from "vite-plus/test";

import { MountayaElementsError } from "../../errors/rules/errors.js";
import {
  type LayerPatch,
  layerPatchesMerged,
  patchedProperties,
  statedLayerPatch,
  statedMembers,
} from "./patch.js";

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

describe("statedLayerPatch", () => {
  test("reads the paint and the layout member by member, the falsy values and null included", () => {
    const patch: LayerPatch = {
      layout: { "line-cap": "round", "line-join": undefined },
      paint: { "line-color": null, "line-opacity": 0, "line-width": undefined },
    };

    expect(statedLayerPatch(patch, "editLayer")).toEqual({
      layout: { "line-cap": "round" },
      paint: { "line-color": null, "line-opacity": 0 },
    });
  });

  test("reads an edit that states neither half as one that states nothing", () => {
    expect(statedLayerPatch({}, "editLayer")).toEqual({ layout: {}, paint: {} });
    expect(statedLayerPatch({ layout: undefined, paint: undefined }, "editLayer")).toEqual({
      layout: {},
      paint: {},
    });
  });

  test("refuses a visibility in the layout, by the call and the value, and passes one left unstated", () => {
    // A caller in JavaScript writes what the type leaves out, which no typed patch can.
    const hidden = { layout: { visibility: "none" } } as never;
    const read = () => statedLayerPatch(hidden, "editLayer");

    expect(read).toThrow(MountayaElementsError);
    expect(read).toThrow(
      'editLayer: layout.visibility is "none"; show or hide a layer with setLayerVisibility, ' +
        "which the map keeps across a base-map switch.",
    );
    expect(statedLayerPatch({ layout: { visibility: undefined } } as never, "editLayer")).toEqual({
      layout: {},
      paint: {},
    });
  });
});

describe("layerPatchesMerged", () => {
  test("each member the later edit states replaces the earlier one, and every other stands", () => {
    expect(
      layerPatchesMerged(
        { layout: { "line-cap": "round" }, paint: { "line-color": "#123456", "line-width": 2 } },
        { layout: {}, paint: { "line-color": null } },
      ),
    ).toEqual({
      layout: { "line-cap": "round" },
      paint: { "line-color": null, "line-width": 2 },
    });
  });
});

describe("patchedProperties", () => {
  test("lists the properties an edit's paint states, in the order it states them", () => {
    expect(patchedProperties({ "line-color": "#123456", "line-opacity": 0 })).toEqual([
      "line-color",
      "line-opacity",
    ]);
  });
});
