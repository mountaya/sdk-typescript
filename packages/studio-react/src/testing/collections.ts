import type { Collection } from "@mountaya/studio";

/**
 * The collection records a consumer's suite builds a surface's data out of.
 *
 * Published from `@mountaya/studio-react/testing`. Builders rather than literals, because a
 * suite varies one or two fields (a role, a privacy flag, whether the folder already holds the
 * entity), and a shared literal mutated per test is how two suites come to disagree about the
 * same record.
 *
 * Each returns the generated wire record in FULL, so a field added to `Collection` fails to
 * compile here as it does in a suite's own literal, and a fixture cannot go on describing a
 * record the contract no longer sends. Which collections hold an itinerary or a zone is a
 * listing of collections, filtered by `itinerary_id` or `zone_id`, built from these records.
 */
const createdBy = { id: "00000000-0000-0000-0000-000000000001" };
const ORG_ID = "00000000-0000-0000-0000-0000000000aa";
const fixtureInstant = new Date("2026-01-01T00:00:00.000Z");

/**
 * makeCollection builds one collection record.
 *
 * The default role is `owner`, which is what a personal folder reports and what leaves every
 * action live; a test narrowing the role is exercising the gate rather than the default.
 */
export const makeCollection = (
  overrides: Partial<Collection> & Pick<Collection, "id" | "name">,
): Collection => ({
  count: { itineraries: 0, zones: 0 },
  created_at: fixtureInstant,
  created_by: createdBy,
  description: null,
  etag: '"d1"',
  is_private: false,
  organization_id: ORG_ID,
  role: "owner",
  sources: [],
  updated_at: fixtureInstant,
  ...overrides,
});
