import { describe, expect, test } from "vite-plus/test";

import { ITINERARY_ENDPOINT_ICONS } from "@mountaya/elements/layers";

import { itineraryEmphasisFor, itinerarySpriteIcons } from "./mapSync.js";

describe("itinerarySpriteIcons", () => {
  test("lists each waypoint's glyph in its colour, then both endpoint flags in each segment's colour", () => {
    const icons = itinerarySpriteIcons({
      segments: [{ color: "#ff0000" }, { color: "#00ff00" }],
      waypoints: [
        { color: "#123456", icon: "tent" },
        { color: "#654321", icon: "water" },
      ],
    });

    expect(icons).toEqual([
      { color: "#123456", icon: "tent" },
      { color: "#654321", icon: "water" },
      { color: "#ff0000", icon: "flag-start" },
      { color: "#ff0000", icon: "flag-end" },
      { color: "#00ff00", icon: "flag-start" },
      { color: "#00ff00", icon: "flag-end" },
    ]);
  });

  test("reads the endpoint glyphs off the tile contract", () => {
    const [start, end] = itinerarySpriteIcons({ segments: [{ color: "#ff0000" }], waypoints: [] });

    expect([start?.icon, end?.icon]).toEqual([...ITINERARY_ENDPOINT_ICONS]);
  });

  test("leaves out a waypoint with no glyph or no colour, and a segment with no colour", () => {
    const icons = itinerarySpriteIcons({
      segments: [{ color: null }, {}],
      waypoints: [
        { color: "#123456", icon: null },
        { color: null, icon: "tent" },
        { color: "", icon: "tent" },
        {},
      ],
    });

    expect(icons).toEqual([]);
  });

  test("answers an empty list for an itinerary whose lists are absent", () => {
    expect(itinerarySpriteIcons({})).toEqual([]);
    expect(itinerarySpriteIcons({ segments: null, waypoints: undefined })).toEqual([]);
  });
});

describe("itineraryEmphasisFor", () => {
  const itinerary = { id: "itin-1" };

  test("a selected segment is the emphasis, over the open itinerary", () => {
    expect(itineraryEmphasisFor({ id: "seg-a", kind: "segment" }, itinerary)).toEqual({
      id: "seg-a",
      mode: "segment",
    });
  });

  test("a selected waypoint is the emphasis, over the open itinerary", () => {
    expect(itineraryEmphasisFor({ id: "wp-a", kind: "waypoint" }, itinerary)).toEqual({
      id: "wp-a",
      mode: "waypoint",
    });
  });

  test("with no selection the open itinerary is the emphasis", () => {
    expect(itineraryEmphasisFor(null, itinerary)).toEqual({ id: "itin-1", mode: "itinerary" });
  });

  test("with no selection and no open itinerary nothing is emphasized", () => {
    expect(itineraryEmphasisFor(null, null)).toEqual({ mode: "none" });
  });

  test("a selection stands with no itinerary open", () => {
    expect(itineraryEmphasisFor({ id: "seg-a", kind: "segment" }, null)).toEqual({
      id: "seg-a",
      mode: "segment",
    });
  });
});
