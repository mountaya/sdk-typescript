import type { Geometry } from "geojson";
import { describe, expect, test } from "vite-plus/test";

import { MountayaElementsError } from "../../errors/rules/errors.js";
import { LayerRank } from "../../layers/rules/order.js";
import { defaultMapPaint } from "../../style/rules/paint.js";
import {
  emptyGeometrySlots,
  type GeometrySlotWrite,
  geometrySlotLayers,
  geometrySlotsAfter,
  readGeometrySlot,
} from "./geometrySlots.js";

const line: Geometry = {
  coordinates: [
    [6.86, 45.83],
    [6.92, 45.88],
  ],
  type: "LineString",
};
const point: Geometry = { coordinates: [6.86, 45.83], type: "Point" };

/** The slots after a run of writes, from a map's start. */
const after = (...writes: GeometrySlotWrite[]) =>
  writes.reduce(geometrySlotsAfter, emptyGeometrySlots);

test("a write touches its own slot alone", () => {
  const held = after(
    { change: "set", color: "#123456", geometry: line, slot: "highlight" },
    { change: "set", geometry: point, slot: "emphasis" },
  );

  expect(held.highlight).toEqual({ color: "#123456", geometry: line });
  expect(held.emphasis).toEqual({ color: "#e9501e", geometry: point });
  expect(held.preview).toEqual(emptyGeometrySlots.preview);
});

test("an edit keeps the geometry or the colour it does not state", () => {
  const set: GeometrySlotWrite = {
    change: "set",
    color: "#123456",
    geometry: line,
    slot: "highlight",
  };

  expect(after(set, { change: "edit", geometry: point, slot: "highlight" }).highlight).toEqual({
    color: "#123456",
    geometry: point,
  });
  expect(after(set, { change: "edit", color: "#654321", slot: "highlight" }).highlight).toEqual({
    color: "#654321",
    geometry: line,
  });
});

test("a clear draws nothing and gives the slot back its own colour", () => {
  const held = after(
    { change: "set", color: "#123456", geometry: line, slot: "preview" },
    { change: "clear", slot: "preview" },
    { change: "edit", geometry: point, slot: "preview" },
  );

  expect(held.preview).toEqual({ color: "#2b8a3e", geometry: point });
});

test("the highlight draws at the chrome band, the preview and the emphasis over the itinerary lines", () => {
  const highlight = geometrySlotLayers("highlight", "#f59f00", defaultMapPaint);
  const emphasis = geometrySlotLayers("emphasis", "#e9501e", defaultMapPaint);

  expect(highlight.rank).toBe(LayerRank.CHROME);
  expect(highlight.sourceId).toBe("mountaya-highlight");
  // The highlight alone draws a point, as a picked place is one.
  expect(highlight.layers.map((layer) => layer.id)).toEqual([
    "mountaya-highlight-casing",
    "mountaya-highlight-line",
    "mountaya-highlight-point",
  ]);
  expect(emphasis.rank).toBe(LayerRank.ITINERARY_FOCUS);
  expect(geometrySlotLayers("preview", "#2b8a3e", defaultMapPaint).rank).toBe(
    LayerRank.ITINERARY_FOCUS,
  );
  expect(emphasis.layers.map((layer) => layer.id)).toEqual([
    "mountaya-emphasis-casing",
    "mountaya-emphasis-line",
  ]);
});

describe("readGeometrySlot", () => {
  test.each(["preview", "highlight", "emphasis"] as const)("takes %s", (slot) => {
    expect(readGeometrySlot(slot, "getGeometry")).toBe(slot);
  });

  test.each([
    ["a slot of another name", "search", '"search"'],
    ["a slot spelled in another case", "Preview", '"Preview"'],
    ["no string", 1, "1"],
    ["undefined", undefined, "undefined"],
  ])("refuses %s, by the call and the value", (_what, slot, quoted) => {
    const read = () => readGeometrySlot(slot, "getGeometry");

    expect(read).toThrow(MountayaElementsError);
    expect(read).toThrow(
      `getGeometry: slot is ${quoted}; pass "preview", "highlight" or "emphasis".`,
    );
  });
});
