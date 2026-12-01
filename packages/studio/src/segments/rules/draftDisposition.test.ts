import { expect, test } from "vite-plus/test";

import { type DraftChangeDisposition, draftChangeDisposition } from "./draftDisposition.js";

/**
 * The one answer every draft family gives a change its map reports: drop it, preview it, or record
 * it. The table is the whole rule, so each row is its own case.
 */

test.each<[agentDriving: boolean, programmatic: boolean, DraftChangeDisposition]>([
  // A person's change with nobody else driving is the edit itself.
  [false, false, "record"],
  // The echo of a write the store already holds (an undo, a redo, an applied draft).
  [false, true, "preview"],
  // A person's change while the co-pilot drives would move the agent's in-flight edit.
  [true, false, "drop"],
  // The co-pilot's own write: shown and shared, recorded by the verb that made it.
  [true, true, "preview"],
])("agentDriving %s, programmatic %s is %s", (agentDriving, programmatic, disposition) => {
  expect(draftChangeDisposition({ agentDriving, programmatic })).toBe(disposition);
});
