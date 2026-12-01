// @vitest-environment happy-dom
import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, test } from "vite-plus/test";

import { activityCatalog } from "@mountaya/elements/testing";
import type { CategoryActivities } from "@mountaya/studio";

import { StudioProvider, useStudioActivities } from "../providers/studio.js";

const CATALOG: CategoryActivities[] = activityCatalog(
  [{ id: "act-hike", slug: "hiking-and-trail" }],
  "cat-foot",
);
const wrap =
  (activities?: readonly CategoryActivities[] | null) =>
  ({ children }: { children: ReactNode }) => (
    <StudioProvider data={{ activities: activities }}>{children}</StudioProvider>
  );

test("a surface reads the catalog the host resolved", () => {
  const { result } = renderHook(() => useStudioActivities(), { wrapper: wrap(CATALOG) });

  expect(result.current).toEqual(CATALOG);
});

test("no catalog is an empty one, not undefined", () => {
  // The defined absence, and the reason no call site writes `?? []`: a surface outside a
  // provider, or under a host whose query has not landed, renders an activity picker with no
  // options rather than crashing on a read of undefined.
  const outside = renderHook(() => useStudioActivities());
  expect(outside.result.current).toEqual([]);

  const inside = renderHook(() => useStudioActivities(), { wrapper: wrap(undefined) });
  expect(inside.result.current).toEqual([]);
});

test("an absent catalog keeps ONE identity across renders", () => {
  // The whole reason the provider substitutes a shared constant rather than defaulting the prop
  // to `[]`. The value sits in a memoized context, so a fresh array per render would change the
  // context identity and render every surface beneath it again while nothing had arrived,
  // which is invisible in a screenshot and expensive in a studio that mounts forty of them.
  const { rerender, result } = renderHook(() => useStudioActivities(), {
    wrapper: wrap(null),
  });
  const first = result.current;

  rerender();

  expect(result.current).toBe(first);
});
