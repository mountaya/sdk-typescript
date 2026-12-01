import { expect, test, vi } from "vite-plus/test";

import { makeItinerary } from "../../../test/itineraryTestHelpers.js";
import { memoryStudioPersistence } from "./persistence.js";

/**
 * What a local session mints with and stamps with when its options name no seam.
 *
 * Which implementation stands for an absent seam is stated once, by `studioSeamAbsences` in
 * `seams/rules/seams.ts`. This suite puts a marked absence in its place, so a session that chose
 * an implementation for itself is seen: its id would be a UUID and its stamp the machine's now.
 */
const ABSENT_NOW = Date.parse("2031-05-04T03:02:01Z");

vi.mock("../../seams/rules/seams.js", async () => {
  const { manualClock } = await vi.importActual<typeof import("../../seams/rules/clock.js")>(
    "../../seams/rules/clock.js",
  );
  const { sequentialStudioIds } = await vi.importActual<typeof import("../../seams/rules/ids.js")>(
    "../../seams/rules/ids.js",
  );

  return {
    studioSeamAbsences: {
      clock: manualClock(Date.parse("2031-05-04T03:02:01Z")),
      ids: sequentialStudioIds("absent"),
    },
  };
});

test("a session given no clock and no ids reads both from the absences the seams module states", async () => {
  const persistence = memoryStudioPersistence({ seed: [makeItinerary()] });

  const created = await persistence.createSegment("itin-1", {
    geojson: {
      coordinates: [
        [6, 45.9],
        [6.01, 45.91],
      ],
      type: "LineString",
    },
    mode: "linestring",
    name: "Minted",
  });

  expect(created.id).toBe("local-absent-1");
  expect(created.created_at).toEqual(new Date(ABSENT_NOW));
  expect((await persistence.fetchItineraryRecord("itin-1")).updated_at).toEqual(
    new Date(ABSENT_NOW),
  );
});
