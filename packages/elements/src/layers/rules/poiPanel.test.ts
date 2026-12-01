import { describe, expect, test } from "vite-plus/test";

import { poiPanelNoteZoom, poiPanelRows } from "./poiPanel.js";

/** Every key shown but the ones named. */
const shownBut =
  (...hidden: string[]) =>
  (key: string): boolean =>
    !hidden.includes(key);

const water = { id: "water", keys: ["spring", "drinking_water", "fountain"], label: "Water" };

describe("poiPanelRows", () => {
  test("offers a row per drawn key, labelled by the labels handed in, else by the key", () => {
    const { anyVisible, rows } = poiPanelRows({
      drawn: ["parking", "constructor"],
      isKeyVisible: shownBut("parking"),
      labels: { parking: "Parking" },
    });

    // A key named like a member every object inherits is labelled by itself, not by that member.
    expect(rows).toEqual([
      { glyph: undefined, id: "parking", keys: ["parking"], label: "Parking", visible: false },
      {
        glyph: undefined,
        id: "constructor",
        keys: ["constructor"],
        label: "constructor",
        visible: true,
      },
    ]);
    expect(anyVisible).toBe(true);
  });

  test("offers a curated key only where it is drawn, in the curated order", () => {
    const { rows } = poiPanelRows({
      drawn: ["poi_food", "parking"],
      isKeyVisible: shownBut(),
      keys: ["parking", "toilets", "poi_food"],
    });

    expect(rows.map(({ id }) => id)).toEqual(["parking", "poi_food"]);
  });

  test("offers a group with a key drawn, driving the drawn keys alone and on while any is shown", () => {
    const { rows } = poiPanelRows({
      drawn: ["spring", "fountain", "parking"],
      groups: [water, { glyph: "parking", id: "parking", keys: ["parking"], label: "Parking" }],
      isKeyVisible: shownBut("fountain"),
      keys: ["parking"],
    });

    expect(rows).toEqual([
      {
        glyph: undefined,
        id: "water",
        keys: ["spring", "fountain"],
        label: "Water",
        visible: true,
      },
      { glyph: "parking", id: "parking", keys: ["parking"], label: "Parking", visible: true },
    ]);
  });

  test("drops a group with nothing drawn, and reads a group's state from the application where it holds it", () => {
    const { anyVisible, rows } = poiPanelRows({
      activeGroups: [],
      drawn: ["spring"],
      groups: [water, { id: "parking", keys: ["parking"], label: "Parking" }],
      isKeyVisible: shownBut(),
    });

    expect(rows.map(({ id, visible }) => [id, visible])).toEqual([["water", false]]);
    expect(anyVisible).toBe(false);
  });

  test("offers no row, and no master row on, where nothing is drawn", () => {
    expect(poiPanelRows({ drawn: [], isKeyVisible: shownBut() })).toEqual({
      anyVisible: false,
      rows: [],
    });
  });
});

describe("poiPanelNoteZoom", () => {
  test("is the overlay's floor, and no zoom at all for a floor left out or that is no number", () => {
    expect(poiPanelNoteZoom(12)).toBe(12);
    expect(poiPanelNoteZoom(undefined)).toBe(Number.NEGATIVE_INFINITY);
    expect(poiPanelNoteZoom(Number.NaN)).toBe(Number.NEGATIVE_INFINITY);
  });
});
