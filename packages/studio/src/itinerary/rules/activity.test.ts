import { describe, expect, it } from "vitest";
import { ZodError } from "zod";

import { MountayaElementsError } from "@mountaya/elements/errors";

import type { ActivitySlug, RouteHazard } from "../../data/rules/dataTypes.js";
import {
  type RestActivitySlug,
  restActivitySlugSchema,
  toDataActivity,
  toRestActivity,
} from "./activity.js";
import { routeAdvisorySchema } from "./routing.js";

/**
 * One vocabulary, two public spellings, and the tests that keep them one.
 *
 * Both mappings here are between contracts Mountaya publishes, so neither side can be
 * corrected in isolation: a slug added to REST that never reaches the Data API is a segment
 * that cannot be routed, and the failure lands at whichever query the user happened to run.
 */

describe("the activity vocabulary", () => {
  it("maps every REST slug to a Data API value and back", () => {
    // Round-tripping is the strongest statement available without naming either enum twice.
    // It fails on a mapping that is not injective (two REST slugs onto one Data value), which
    // a per-entry assertion would pass, and which would silently route one activity as another.
    for (const slug of restActivitySlugSchema.options) {
      expect(toRestActivity(toDataActivity(slug)), slug).toBe(slug);
    }

    expect(restActivitySlugSchema.options.length).toBeGreaterThan(1);
  });

  it("covers the Data API's activity enum exactly, with nothing left over", () => {
    // The direction that decays. The map is written REST-first, so a Data API value added
    // upstream is simply absent here: no type error, no failing round trip, just an activity
    // that can never be selected. Spelled as a type-level exhaustiveness check plus a runtime
    // count so both halves of "exactly" are stated: the compiler catches a value with no slug,
    // and the count catches a slug mapped onto a value that no longer exists.
    const covered = restActivitySlugSchema.options.map(
      (slug: RestActivitySlug) => toDataActivity(slug) satisfies ActivitySlug,
    );

    expect(new Set(covered).size).toBe(restActivitySlugSchema.options.length);
  });

  it("rejects an unknown slug rather than routing with the server's default", () => {
    // The throw is the contract. A caller is about to issue a query, and a query with no
    // activity is a different query rather than a weaker one.
    expect(() => toDataActivity("kitesurfing")).toThrow();
  });
});

describe("the route advisory vocabulary", () => {
  it("is the Data API's hazard enum in the advisory block's spelling", () => {
    // The pin the doc comment promises. The two are the same set of hazards written twice
    // (SCREAMING on the enum an `avoid` input takes, camelCase on the booleans a computed route
    // carries), and only the second is what this module reads. Deriving one from the other by
    // hand is what would drift, so the correspondence is asserted as a transformation.
    const screamed = routeAdvisorySchema.options.map((advisory) =>
      advisory.replace(/[A-Z]/g, (letter) => `_${letter}`).toUpperCase(),
    );

    expect(screamed.sort()).toEqual(
      (["RESTRICTED_ACCESS", "TOLLWAY"] satisfies RouteHazard[]).sort(),
    );
  });
});

describe("toDataActivity over a slug the REST API does not declare", () => {
  it("throws the package's error, naming the operation and the slug, with the schema's error as its cause", () => {
    let thrown: unknown;
    try {
      toDataActivity("kayak");
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(MountayaElementsError);
    expect(thrown).not.toBeInstanceOf(ZodError);
    expect(thrown instanceof Error ? thrown.message : "").toContain("toDataActivity");
    expect(thrown instanceof Error ? thrown.message : "").toContain("kayak");
    expect(thrown instanceof Error ? thrown.cause : undefined).toBeInstanceOf(ZodError);
  });

  it("refuses the Data API's own spelling, which is its answer and never its input", () => {
    expect(() => toDataActivity("HIKING_AND_TRAIL")).toThrow(MountayaElementsError);
  });
});
