import { describe, expect, test } from "vite-plus/test";

import { importProviderIdSchema } from "../rules/import.js";
import { SUGGESTION_MAX_KEPT, SUGGESTION_TARGET_COUNT } from "../rules/suggest.js";
import {
  DUPLICATE_SEGMENT_IDS_MAX,
  DUPLICATE_WAYPOINT_IDS_MAX,
  itineraryToolContracts,
  SUGGEST_DISTANCE_MAX_METERS,
} from "./itinerary.js";

/**
 * The identifier lists the duplicate verb carries, held to the contract's bounds.
 *
 * A duplicate names at most 1,000 segments and 5,000 waypoints, the ceilings the import confirm
 * puts on one request, and names neither to copy the whole source. A schema with a floor and no
 * ceiling passes a list the server refuses with a 400, which then fails as a round trip instead of
 * at the bus. `scripts/check/contract/contract-checkout.test.mjs` reads the numbers off the bundle;
 * this holds the schemas to them from inside the repository.
 */
const SEGMENT_IDS_MAX = 1_000;
const WAYPOINT_IDS_MAX = 5_000;

/** `count` distinct segment ids. */
const ids = (count: number): string[] =>
  Array.from({ length: count }, (_, index) => `seg-${index}`);

describe("the duplicate verb's identifier lists", () => {
  const input = itineraryToolContracts["studio.itinerary.duplicate"].input;
  const duplicate = (overrides: Record<string, unknown>) =>
    input.safeParse({
      itineraryId: "itin-1",
      name: "Tour copy",
      segmentIds: ["seg-0"],
      ...overrides,
    });

  test("pins the ceilings it exports to the contract's", () => {
    expect(DUPLICATE_SEGMENT_IDS_MAX).toBe(SEGMENT_IDS_MAX);
    expect(DUPLICATE_WAYPOINT_IDS_MAX).toBe(WAYPOINT_IDS_MAX);
  });

  test("keeps up to the contract's ceiling of segments, and refuses one more", () => {
    expect(duplicate({ segmentIds: ids(SEGMENT_IDS_MAX) }).success).toBe(true);
    expect(duplicate({ segmentIds: ids(SEGMENT_IDS_MAX + 1) }).success).toBe(false);
  });

  test("keeps up to the contract's ceiling of waypoints, and refuses one more", () => {
    expect(duplicate({ waypointIds: ids(WAYPOINT_IDS_MAX) }).success).toBe(true);
    expect(duplicate({ waypointIds: ids(WAYPOINT_IDS_MAX + 1) }).success).toBe(false);
  });

  test("still requires one segment of a list it names", () => {
    expect(duplicate({ segmentIds: [] }).success).toBe(false);
  });

  test("takes neither list, which copies the whole source", () => {
    const parsed = input.safeParse({ itineraryId: "itin-1", name: "Tour copy" });

    expect(parsed.success).toBe(true);
    expect(parsed.data?.segmentIds).toBeUndefined();
    expect(parsed.data?.waypointIds).toBeUndefined();
  });

  test("takes an empty waypoint list, which copies none", () => {
    expect(duplicate({ waypointIds: [] }).success).toBe(true);
  });
});

describe("what a tool's description tells the agent", () => {
  const contracts = Object.entries(itineraryToolContracts);

  test("holds no em dash, in any tool", () => {
    // A description is what the agent's manifest carries, so its punctuation is the product's.
    expect(contracts.length).toBeGreaterThan(50);
    expect(
      contracts
        .filter(([, contract]) => contract.description.includes("\u2014"))
        .map(([name]) => name),
    ).toEqual([]);
  });

  test("states what `studio.itinerary.activate` does to the selection, and to an id not loaded", () => {
    const { description } = itineraryToolContracts["studio.itinerary.activate"];

    // The handler keeps a selection that still names a part of the activated itinerary, and
    // clears the active slot for an id the cache does not hold. The agent reads both here.
    expect(description).not.toContain("clears any prior selection");
    expect(description).toMatch(/selection that still names .* is kept/);
    expect(description).toMatch(/not loaded/);
  });

  test("states what a second open does: the import that shows is kept, and only the last open for edit lands", () => {
    const importOpen = itineraryToolContracts["studio.itinerary.import.open"].description;
    const openForEdit = itineraryToolContracts["studio.itinerary.openForEdit"].description;

    expect(importOpen).toContain("Over the import surface that shows it keeps the session");
    expect(openForEdit).toMatch(/asked last lands/);
    expect(openForEdit).toContain("`data.opened`");
  });

  test.each(["studio.itinerary.import.confirm", "studio.itinerary.suggest.commit"] as const)(
    "states that %s holds the editor and its session while its create is out",
    (name) => {
      const { description } = itineraryToolContracts[name];

      // An edit begin and a split pick are refused while the create is out, and so is every verb
      // that would end the session or stage another draft. The agent reads both here.
      expect(description).toContain(
        "a segment, waypoint or zone edit begin and a split pick answer `edit-in-progress: create`",
      );
      expect(description).toMatch(/a back, a discard, .* answer `conflict`/);
    },
  );

  test.each(["studio.itinerary.import.discard", "studio.itinerary.suggest.discard"] as const)(
    "states that %s asks before it drops a staged draft",
    (name) => {
      const { description } = itineraryToolContracts[name];

      // The discard asks over a staged draft and a decline keeps it, as the pick that closes the
      // suggest session does. The agent reads the refusal here before it meets it.
      expect(description).toMatch(/stages a draft it asks the user first/);
      expect(description).toContain("answers `confirmation-denied` when they keep the draft");
    },
  );

  test("names every provider `studio.itinerary.import.open` takes", () => {
    const { description } = itineraryToolContracts["studio.itinerary.import.open"];

    expect(importProviderIdSchema.options.length).toBeGreaterThan(4);
    expect(
      importProviderIdSchema.options.filter((provider) => !description.includes(provider)),
    ).toEqual([]);
  });
});

describe("the suggestion's target distance", () => {
  const { input } = itineraryToolContracts["studio.itinerary.suggest.setDistance"];

  test("is a length above zero, up to the 200 km the Data API suggests a route for", () => {
    expect(input.safeParse({ distanceMeters: 1 }).success).toBe(true);
    expect(input.safeParse({ distanceMeters: 200_000 }).success).toBe(true);
    expect(input.safeParse({ distanceMeters: 200_001 }).success).toBe(false);
    expect(input.safeParse({ distanceMeters: 0 }).success).toBe(false);
    expect(input.safeParse({ distanceMeters: Number.POSITIVE_INFINITY }).success).toBe(false);
  });

  test("is refused past SUGGEST_DISTANCE_MAX_METERS", () => {
    expect(SUGGEST_DISTANCE_MAX_METERS).toBe(200_000);
    expect(input.safeParse({ distanceMeters: SUGGEST_DISTANCE_MAX_METERS }).success).toBe(true);
    expect(input.safeParse({ distanceMeters: SUGGEST_DISTANCE_MAX_METERS + 1 }).success).toBe(
      false,
    );
  });
});

test("the suggest descriptions state the constants they read", () => {
  const description = (name: keyof typeof itineraryToolContracts): string =>
    itineraryToolContracts[name].description;

  expect(description("studio.itinerary.suggest.generate")).toContain(
    `asks the data API for ${SUGGESTION_TARGET_COUNT} candidates`,
  );
  expect(description("studio.itinerary.suggest.setDistance")).toContain(
    `at most ${SUGGEST_DISTANCE_MAX_METERS} (${SUGGEST_DISTANCE_MAX_METERS / 1000} km)`,
  );
  expect(description("studio.itinerary.suggest.toggleKeep")).toContain(
    `At most ${SUGGESTION_MAX_KEPT} candidates may be kept`,
  );
});

test("the export description says it downloads the publication", () => {
  const { description } = itineraryToolContracts["studio.itinerary.export"];

  expect(description).toMatch(/^Download the published version of an itinerary/);
  expect(description).toContain("an itinerary that was never published has nothing to download");
  expect(description).toContain("a personal itinerary is refused");
});
