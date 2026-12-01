import { expectTypeOf, test } from "vite-plus/test";

import type { VideoSeam } from "../../editor/index.js";
import type { VideoRunEngine } from "../engines/videoRun.js";

/**
 * The two halves of the recording seam, pinned to each other.
 *
 * `MapLibreClient` is published from `./editor` and takes a `VideoSeam`; `VideoRunEngine` is
 * the implementation of one and ships from `./video`, a separate entry point because it carries
 * a video encoder that a consumer drawing a route must not install. Two ENTRY POINTS hold the
 * two halves of one contract, and nothing else checks they still fit.
 *
 * `./editor`'s own suite asserts the client's side: that it forwards to whatever seam it is
 * given, and degrades honestly when given none. `./video`'s asserts what this engine draws.
 * This asserts the join: that the thing wired in on one side is still shaped like the thing
 * declared on the other.
 *
 * A type-level assertion is the whole test on purpose. The failure it exists for is a
 * *published* signature changing (a parameter added to `recordPoses`, an option widened), which
 * a runtime test could not see and which would otherwise surface as a red suite in
 * `MapView.tsx`, at the construction site, naming neither side.
 */

test("VideoRunEngine is assignable to the published VideoSeam", () => {
  expectTypeOf<VideoRunEngine>().toExtend<VideoSeam>();
});

test("the seam names exactly the four methods the controller implements", () => {
  // The structural half. `toExtend` above is satisfied by an engine that has grown
  // methods the seam does not name (which is fine) but not by one that has LOST one, and this
  // says which four are load-bearing so a reader does not have to infer it from the interface.
  // The seam's own members are compared as a set, so a fifth one fails here by name.
  expectTypeOf<keyof VideoSeam>().toEqualTypeOf<
    "dispose" | "previewPoses" | "recordPoses" | "setVideoFocusMarker"
  >();

  const methods = ["dispose", "previewPoses", "recordPoses", "setVideoFocusMarker"] as const;

  for (const method of methods) {
    expectTypeOf<VideoRunEngine>().toHaveProperty(method);
  }
});
