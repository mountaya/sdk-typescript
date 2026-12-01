import { expect, test, vi } from "vite-plus/test";

import { makeWaypointId } from "./defaults.js";
import { mintRowId } from "./detailsDraft.js";

// The seam assembly is replaced by one whose absent `ids` counts, so a default that reads the
// assembly's statement is told apart from one that names an implementation of its own: the
// runtime's generator answers a UUID whichever module reaches it.
vi.mock("../../seams/rules/seams.js", async () => {
  const { sequentialStudioIds } = await vi.importActual<typeof import("../../seams/rules/ids.js")>(
    "../../seams/rules/ids.js",
  );

  return { studioSeamAbsences: { ids: sequentialStudioIds("absent") } };
});

// The counter is one for the file, so each test reads the prefix and not the count: a test run
// alone, or after its neighbour, mints an id of the same shape.
const mintedByTheAssembly = /^absent-\d+$/;

test("makeWaypointId mints from the ids the seam assembly states for a context that names none", () => {
  expect(makeWaypointId()).toMatch(mintedByTheAssembly);
});

test("mintRowId mints from the ids the seam assembly states for a caller that names none", () => {
  expect(mintRowId()).toMatch(mintedByTheAssembly);
});
