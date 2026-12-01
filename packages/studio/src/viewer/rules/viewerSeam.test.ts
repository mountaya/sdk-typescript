import { describe, expect, it, vi } from "vite-plus/test";

import type { ViewerPreferences } from "../../bus/rules/types.js";
import { createStaticViewer } from "./viewer.js";
import { inertViewer, sameViewerValues } from "./viewerSeam.js";

describe("sameViewerValues", () => {
  it.each<[string, ViewerPreferences, ViewerPreferences, boolean]>([
    [
      "two fresh literals holding the same values",
      { length: "metric" },
      { length: "metric" },
      true,
    ],
    ["two empty readings", {}, {}, true],
    ["a value that changed", { length: "metric" }, { length: "imperial" }, false],
    [
      "a field set on one side alone",
      { length: "metric", slope: "percentage" },
      { length: "metric" },
      false,
    ],
    [
      "a field set on the other side alone",
      { length: "metric" },
      { length: "metric", slope: "percentage" },
      false,
    ],
    [
      "the same fields written in another order",
      { length: "metric", slope: "percentage" },
      { slope: "percentage", length: "metric" },
      true,
    ],
  ])("%s", (_case, a, b, same) => {
    expect(sameViewerValues(a, b)).toBe(same);
  });

  it("compares a member no written list would name", () => {
    // The walk is over the objects' own keys, so a member added to the seam later is compared
    // the day it exists.
    expect(sameViewerValues({ later: 1, length: "metric" }, { later: 2, length: "metric" })).toBe(
      false,
    );
  });
});

describe("inertViewer", () => {
  it("answers the absence of a viewer", () => {
    expect(inertViewer.getUserId()).toBeNull();
    expect(inertViewer.getPreferences()).toBeNull();
    expect(inertViewer.getItineraryLimit()).toBeNull();
    expect(inertViewer.hasEntitlement("video-export")).toBe(false);
  });

  it("keeps nothing it is handed and never calls a listener back", () => {
    const listener = vi.fn();
    const release = inertViewer.subscribe(listener);

    inertViewer.setPreferences({ length: "imperial" });

    expect(inertViewer.getPreferences()).toBeNull();
    expect(listener).not.toHaveBeenCalled();
    expect(release).not.toThrow();
  });

  it("answers what a static viewer with no overrides answers", () => {
    const viewer = createStaticViewer();

    expect(Object.keys(inertViewer).sort()).toEqual(Object.keys(viewer).sort());
  });
});
