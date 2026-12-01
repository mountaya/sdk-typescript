import { describe, expect, it } from "vite-plus/test";

import { makeCollection } from "./collections.js";

/**
 * The collection builders a consumer's suite takes fixtures from: each answers the whole record
 * its type states, and what the caller passes is the last word on every member.
 */
describe("makeCollection", () => {
  it("answers the whole record around the id and the name it is handed", () => {
    expect(makeCollection({ id: "col-1", name: "Weekend rides" })).toEqual({
      count: { itineraries: 0, zones: 0 },
      created_at: new Date("2026-01-01T00:00:00.000Z"),
      created_by: { id: "00000000-0000-0000-0000-000000000001" },
      description: null,
      etag: '"d1"',
      id: "col-1",
      is_private: false,
      name: "Weekend rides",
      organization_id: "00000000-0000-0000-0000-0000000000aa",
      role: "owner",
      sources: [],
      updated_at: new Date("2026-01-01T00:00:00.000Z"),
    });
  });

  it("applies an override over the member it names, a null one included", () => {
    const collection = makeCollection({
      count: { itineraries: 3, zones: 1 },
      id: "col-1",
      is_private: true,
      name: "Weekend rides",
      organization_id: null,
      role: "viewer",
    });

    expect(collection).toMatchObject({
      count: { itineraries: 3, zones: 1 },
      is_private: true,
      organization_id: null,
      role: "viewer",
    });
    expect(collection.description).toBeNull();
  });

  it("builds a record of its own on each call", () => {
    const first = makeCollection({ id: "col-1", name: "A" });
    const second = makeCollection({ id: "col-1", name: "A" });

    expect(first).not.toBe(second);
    expect(first.count).not.toBe(second.count);
    expect(first.sources).not.toBe(second.sources);
  });
});
