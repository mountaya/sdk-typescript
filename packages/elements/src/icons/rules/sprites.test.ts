import { describe, expect, it } from "vite-plus/test";

import { WAYPOINT_ICON_PREFIX, waypointIconImageId } from "./sprites.js";

describe("waypointIconImageId", () => {
  it("writes the prefix, the icon and the colour's hex digits", () => {
    expect(waypointIconImageId("hut", "#1c7ed6")).toBe("section-icon-hut-1c7ed6");
  });

  it("names one sprite for a colour however its hex is cased, with or without its hash", () => {
    const written = ["#7A5AF8", "#7a5af8", "7A5AF8", "7a5af8"];

    expect(new Set(written.map((color) => waypointIconImageId("summit", color)))).toEqual(
      new Set(["section-icon-summit-7a5af8"]),
    );
  });

  it("keeps an icon whose name holds a hyphen whole, ahead of the colour", () => {
    expect(waypointIconImageId("flag-start", "#e03131")).toBe("section-icon-flag-start-e03131");
  });

  it("writes a colour of three digits, or with an alpha pair, as it is given: no digit is added or dropped", () => {
    expect(waypointIconImageId("hut", "#FFF")).toBe("section-icon-hut-fff");
    expect(waypointIconImageId("hut", "#1C7ED680")).toBe("section-icon-hut-1c7ed680");
  });

  it("opens every id with the prefix a missing-image handler matches on", () => {
    expect(WAYPOINT_ICON_PREFIX).toBe("section-icon-");
    expect(waypointIconImageId("hut", "#1c7ed6").startsWith(WAYPOINT_ICON_PREFIX)).toBe(true);
  });
});

describe("waypointIconImageId reading a colour written otherwise", () => {
  it("drops one leading hash alone, and keeps a hash inside the colour", () => {
    expect(waypointIconImageId("hut", "3b#82f6")).toBe("section-icon-hut-3b#82f6");
    expect(waypointIconImageId("hut", "##3b82f6")).toBe("section-icon-hut-#3b82f6");
  });

  it("folds the ASCII capitals alone, so a capital outside ASCII is kept as written", () => {
    expect(waypointIconImageId("hut", "#\u00C4BC123")).toBe("section-icon-hut-\u00C4bc123");
    expect(waypointIconImageId("hut", "#\u03013B82F6")).toBe("section-icon-hut-\u03013b82f6");
  });
});
