import { expect, test } from "vite-plus/test";

import type { CategoryActivities } from "@mountaya/client";

import { makeApi, makeCtx } from "../../../test/suggestTestHelpers.js";
import type { ToolFailure, ToolResult } from "../../bus/rules/types.js";
import { resolveActivityId } from "./activityResolve.js";

/**
 * catalog is a two-category, three-activity catalog the resolver reads out of the
 * query cache, wide enough that the failure message has something to sort.
 */
const catalog = (): CategoryActivities[] =>
  [
    {
      children: [
        { id: "act-hike", slug: "hiking-and-trail" },
        { id: "act-trail", slug: "professional-trail" },
      ],
      id: "cat-foot",
      slug: "onfoot",
    },
    {
      children: [{ id: "act-gravel", slug: "gravel-bike" }],
      id: "cat-bike",
      slug: "onbike",
    },
  ] as unknown as CategoryActivities[];

/** warm builds a context whose activity catalog is already cached. */
const warm = () => makeCtx({ api: makeApi(catalog()).api });

/** cold builds a context whose activity catalog has not loaded. */
const cold = () => makeCtx({ api: makeApi(undefined).api });

test("a catalog id resolves to itself", () => {
  expect(resolveActivityId(warm(), "act-gravel")).toEqual({ id: "act-gravel" });
});

test("a REST slug resolves to the catalog id it names", () => {
  // What a UI surface and the REST API both speak.
  expect(resolveActivityId(warm(), "hiking-and-trail")).toEqual({ id: "act-hike" });
});

test("a Data API enum value resolves to the same catalog id as its REST slug", () => {
  // The third vocabulary, and the one a model actually reads: the suggestions
  // operation and the directions schema hand back SCREAMING enum values. Both
  // spellings of one activity have to land on one id, or the same route reads as
  // two different activities depending on which tool named it.
  expect(resolveActivityId(warm(), "PROFESSIONAL_TRAIL")).toEqual(
    resolveActivityId(warm(), "professional-trail"),
  );
  expect(resolveActivityId(warm(), "PROFESSIONAL_TRAIL")).toEqual({ id: "act-trail" });
});

test("an unknown value fails with the slugs the live catalog actually holds", () => {
  // There is no tool that enumerates activities, so a failure that only said
  // "unknown" would leave a model with nothing to try next.
  const result = resolveActivityId(warm(), "paragliding");

  expect(result).toEqual({
    failure: {
      code: "invalid-input",
      error:
        'activity: "paragliding" is not in the catalog. Use one of: gravel-bike, hiking-and-trail, professional-trail',
      ok: false,
    },
  });
});

test("an id-shaped value passes through while the catalog is still cold", () => {
  // The catalog cannot map anything yet, and refusing outright would break the
  // case that never needed it: a caller handing over a real catalog id it got from
  // somewhere else.
  expect(resolveActivityId(cold(), "3f1a2b4c-5d6e-4f70-8a91-b2c3d4e5f607")).toEqual({
    id: "3f1a2b4c-5d6e-4f70-8a91-b2c3d4e5f607",
  });
});

test("a slug fails with the reason while the catalog is still cold", () => {
  // A slug is the form that NEEDS the catalog. Storing it as if it resolved would
  // surface three tool calls later, in a different tool, as an activity nothing
  // recognises.
  const result = resolveActivityId(cold(), "hiking-and-trail");

  expect(result).toEqual({
    failure: {
      code: "conflict",
      error:
        'activity: "hiking-and-trail" is a slug and the activity catalog is not loaded yet, so it cannot be resolved to an id',
      ok: false,
    },
  });
});

test("an empty catalog reads as cold rather than as a catalog holding nothing", () => {
  // A resolved-but-empty cache would otherwise fail every slug with a "use one of:"
  // list that names nothing at all.
  const ctx = makeCtx({ api: makeApi([]).api });

  expect(resolveActivityId(ctx, "hiking-and-trail")).toEqual(
    resolveActivityId(cold(), "hiking-and-trail"),
  );
});

test("a context with no api seam behaves as a cold catalog", () => {
  // A render-free surface omits the api seam entirely; the resolver must reach the
  // same answer it gives for an unloaded cache rather than throwing.
  const ctx = makeCtx();

  expect(resolveActivityId(ctx, "act-hike")).toEqual({
    failure: {
      code: "conflict",
      error:
        'activity: "act-hike" is a slug and the activity catalog is not loaded yet, so it cannot be resolved to an id',
      ok: false,
    },
  });
});

test("the failure is a refusal, which a handler of any verb returns as it comes", () => {
  /** holds asserts a type-level fact: it compiles only when the probe resolves to `expected`. */
  const holds = <T extends boolean>(expected: T): T => expected;

  type Failure = Extract<ReturnType<typeof resolveActivityId>, { failure: unknown }>["failure"];

  // A refusal alone. Typed as a whole result, its `ok` arm would hold `data` as `unknown`, and a
  // handler whose verb states data could not return it.
  expect(holds<Failure extends ToolFailure ? true : false>(true)).toBe(true);
  expect(holds<Failure extends ToolResult<{ opened: boolean }> ? true : false>(true)).toBe(true);
});
