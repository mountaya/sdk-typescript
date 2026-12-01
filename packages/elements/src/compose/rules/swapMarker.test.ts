import type { StyleSpecification } from "maplibre-gl";
import { describe, expect, test, vi } from "vite-plus/test";

import { SWAP_MARKER_SOURCE, withoutSwapMarker } from "./swapMarker.js";

/** A style holding the sources named, and no layer. */
const styleWith = (...ids: string[]): StyleSpecification => ({
  layers: [],
  sources: Object.fromEntries(
    ids.map((id) => [id, { data: { features: [], type: "FeatureCollection" }, type: "geojson" }]),
  ) as StyleSpecification["sources"],
  version: 8,
});

describe("withoutSwapMarker", () => {
  test("hands the caller's hook the style before less the marker, and every other source of it", () => {
    const seen: (StyleSpecification | undefined)[] = [];
    const hook = withoutSwapMarker(
      (previous, next) => {
        seen.push(previous);

        return next;
      },
      () => {},
    );
    const next = styleWith("terrain");

    expect(hook(styleWith(SWAP_MARKER_SOURCE, "own"), next)).toBe(next);
    expect(Object.keys(seen[0]?.sources ?? {})).toEqual(["own"]);
  });

  test("hands the style before over as it is when it holds no marker, and none where there is none", () => {
    const seen: (StyleSpecification | undefined)[] = [];
    const hook = withoutSwapMarker(
      (previous, next) => {
        seen.push(previous);

        return next;
      },
      () => {},
    );
    const before = styleWith("own");

    hook(before, styleWith());
    hook(undefined, styleWith());

    expect(seen).toEqual([before, undefined]);
  });

  test("catches a throw of the hook, tells it, and hands MapLibre the style before back", () => {
    const thrown = new Error("the hook failed");
    const onThrow = vi.fn();
    const hook = withoutSwapMarker(() => {
      throw thrown;
    }, onThrow);

    const answer = hook(styleWith(SWAP_MARKER_SOURCE, "own"), styleWith("terrain"));

    expect(Object.keys(answer.sources)).toEqual(["own"]);
    expect(onThrow).toHaveBeenCalledWith(thrown, true);
  });

  test("hands the document asked for over where there is no style before to give back", () => {
    const onThrow = vi.fn();
    const next = styleWith("terrain");
    const hook = withoutSwapMarker(() => {
      throw new Error("the hook failed");
    }, onThrow);

    expect(hook(undefined, next)).toBe(next);
    expect(onThrow).toHaveBeenCalledWith(expect.any(Error), false);
  });
});
