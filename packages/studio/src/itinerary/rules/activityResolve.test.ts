import { expect, expectTypeOf, test } from "vite-plus/test";

import type { ActivitySlug, DataSchema } from "@mountaya/client";

import {
  type RestActivitySlug,
  resolveActivity,
  restActivitySlugSchema,
  toDataActivity,
  toRestActivity,
} from "./activity.js";

/**
 * The two activity vocabularies, named apart.
 *
 * Both surfaces publish an `ActivitySlug` and they are different things: the REST one is the
 * kebab-case slug an itinerary segment carries, the Data API's is the SCREAMING enum a routing
 * query accepts. `@mountaya/client` keeps them apart the same way (the REST surface
 * flat at the package root, the Data surface behind `DataSchema`), because the two collide.
 *
 * Naming them apart here is not decoration. This file exists to pin the bijection between
 * them, and an assertion that accidentally compared one vocabulary to itself would pass while
 * proving nothing at all.
 */
type WireRestActivitySlug = ActivitySlug;
type DataActivitySlug = DataSchema.ActivitySlug;

/**
 * RestSpelling is the contract's transform at the type level: a Data API member lowercased,
 * each underscore a hyphen.
 */
type RestSpelling<Value extends string> = Value extends `${infer Head}_${infer Tail}`
  ? `${Lowercase<Head>}-${RestSpelling<Tail>}`
  : Lowercase<Value>;

test("the REST vocabulary is the Data API's under the contract's one transform", () => {
  // The pin the module leans on for its two assertions. Every Data API member, lowercased with
  // its underscores turned into hyphens, is a REST slug, and every REST slug is one of those:
  // an activity spelled any other way on either surface fails to compile here.
  expectTypeOf<RestSpelling<DataActivitySlug>>().toEqualTypeOf<RestActivitySlug>();
});

test("restActivitySlugSchema stays in parity with the wire REST ActivitySlug enum", () => {
  // Both-way type equality locks the REST activity vocabulary to the generated wire enum, so a
  // REST ActivitySlug change the contract makes that is not mirrored here fails the type check (a
  // satisfies bound alone would miss a member the schema drops). The Data-API bijection below is a
  // separate guarantee: that the REST and SCREAMING vocabularies map one-to-one.
  expectTypeOf<RestActivitySlug>().toEqualTypeOf<WireRestActivitySlug>();
});

test("toDataActivity maps the hiking REST slug to the Data-API enum value", () => {
  expect(toDataActivity("hiking-and-trail")).toBe("HIKING_AND_TRAIL");
});

test("toDataActivity resolves every REST activity slug to a Data-API enum value", () => {
  for (const slug of restActivitySlugSchema.options) {
    expect(() => toDataActivity(slug)).not.toThrow();
  }
});

test("toDataActivity covers every Data-API ActivitySlug exactly once", () => {
  // The complete Data-API ActivitySlug union, kept in sync with the schema so a
  // new routing activity must be mapped here rather than silently unreachable.
  const allDataSlugs: DataActivitySlug[] = [
    "BACKCOUNTRY_SKIING",
    "CROSS_COUNTRY_SKIING",
    "GRAVEL_BIKE",
    "HIKING_AND_TRAIL",
    "MOUNTAIN_BIKE",
    "PROFESSIONAL_TRAIL",
    "ROAD_CYCLING",
    "RUNNING",
    "SKI_TOURING",
    "SNOWSHOE_WALKING",
  ];
  const mapped = restActivitySlugSchema.options.map((slug) => toDataActivity(slug));

  expect(new Set(mapped)).toEqual(new Set(allDataSlugs));
  expect(mapped.length).toBe(allDataSlugs.length);
});

test("toDataActivity throws on a slug outside the REST activity vocabulary", () => {
  expect(() => toDataActivity("kayaking")).toThrow();
});

test("toRestActivity maps the hiking Data-API enum value back to the REST slug", () => {
  expect(toRestActivity("HIKING_AND_TRAIL")).toBe("hiking-and-trail");
});

test("toRestActivity is the exact inverse of toDataActivity for every REST slug", () => {
  for (const slug of restActivitySlugSchema.options) {
    expect(toRestActivity(toDataActivity(slug))).toBe(slug);
  }
});

test("resolveActivity passes a REST slug straight through", () => {
  // REST responses carry the lowercase vocabulary, and the same helper keys glyphs for
  // them, so a value that already parses as a REST slug needs no mapping.
  expect(resolveActivity("hiking-and-trail")).toBe("hiking-and-trail");
});

test("resolveActivity still maps a genuine UPPER_SNAKE Data-API enum value", () => {
  expect(resolveActivity("HIKING_AND_TRAIL")).toBe("hiking-and-trail");
});

test("resolveActivity yields undefined for an unrecognised slug", () => {
  expect(resolveActivity("nordic_walking")).toBeUndefined();
  expect(resolveActivity("")).toBeUndefined();
});

test("resolveActivity takes neither vocabulary in the other's case or separator", () => {
  // Only the two spellings the contracts publish resolve. A screamed slug with hyphens, or a
  // mixed-case one, is neither, and a glyph keyed on it would be keyed on a typo.
  expect(resolveActivity("HIKING-AND-TRAIL")).toBeUndefined();
  expect(resolveActivity("Hiking_And_Trail")).toBeUndefined();
  expect(resolveActivity("hiking_and_trail")).toBeUndefined();
});
