import { describe, expect, it } from "vite-plus/test";

import type { Collection } from "../../rules/types.js";
import { projectEntityCollections } from "./entityCollections.js";

/**
 * The projection a membership picker renders both entity families through: the collections a
 * reader can see, each marked with whether it holds the target.
 *
 * Every case asserts the whole row, so a wire field leaking into the picker's shape fails too.
 */

const createdAt = new Date("2026-01-01T00:00:00.000Z");

const collection = (id: string, name: string, role: Collection["role"]): Collection => ({
  count: { itineraries: 0, zones: 0 },
  created_at: createdAt,
  created_by: { id: "user-1" },
  description: null,
  etag: '"d1"',
  id,
  is_private: false,
  name,
  organization_id: "org-1",
  role,
  sources: [],
  updated_at: createdAt,
});

const alps = collection("col-1", "Alps guiding", "contributor");
const hazards = collection("col-2", "Hazard areas", "viewer");

describe("projectEntityCollections", () => {
  it("marks the collections that hold the target, and keeps the id, the name and the role", () => {
    expect(projectEntityCollections([alps, hazards], [hazards])).toEqual([
      { has: false, id: "col-1", name: "Alps guiding", role: "contributor" },
      { has: true, id: "col-2", name: "Hazard areas", role: "viewer" },
    ]);
  });

  it("holds nothing where no collection holds the target", () => {
    expect(projectEntityCollections([alps, hazards], []).map(({ has }) => has)).toEqual([
      false,
      false,
    ]);
  });

  it("keeps a holding collection the wider listing has not read yet, so no membership hides", () => {
    // The wider listing is read a page at a time: a collection on a page not read yet still
    // holds the target, and a picker that dropped it could not offer to remove it.
    expect(projectEntityCollections([alps], [hazards])).toEqual([
      { has: false, id: "col-1", name: "Alps guiding", role: "contributor" },
      { has: true, id: "col-2", name: "Hazard areas", role: "viewer" },
    ]);
  });

  it("lists a collection once whichever listings name it", () => {
    expect(projectEntityCollections([alps, alps], [alps])).toEqual([
      { has: true, id: "col-1", name: "Alps guiding", role: "contributor" },
    ]);
  });
});
