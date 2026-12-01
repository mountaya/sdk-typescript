// @vitest-environment happy-dom

import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, test, vi } from "vite-plus/test";

import type { MirroredSearch, StudioToolContext, StudioUrlSeam } from "@mountaya/studio";

import { StudioProvider } from "../providers/studio.js";
import { useStudioUrl } from "./useStudioUrl.js";

const withContext = (context: StudioToolContext | null) => ({
  wrapper: ({ children }: { children: ReactNode }) => (
    <StudioProvider data={{ context: context }}>{children}</StudioProvider>
  ),
});

test("a host with no router gets a seam that reads nothing and writes nothing", () => {
  const { result } = renderHook(() => useStudioUrl(), withContext(null));

  // A defined absence: the studio works, a reload simply does not land back on what was open.
  expect(result.current.readOnce()).toEqual({});
  expect(() => result.current.write({ itinerary_id: "itin-1" })).not.toThrow();
});

test("the empty search is ONE object, because it is read into dependency arrays", () => {
  const { result } = renderHook(() => useStudioUrl(), withContext(null));

  // A fresh literal per call would change identity on every render and re-run every effect
  // keyed on it, in a surface whose whole point is that nothing changed.
  expect(result.current.readOnce()).toBe(result.current.readOnce());
});

test("a host's own seam is handed back untouched", () => {
  const search: MirroredSearch = { organization_id: "org-1" };
  const url: StudioUrlSeam = {
    read: () => search,
    readOnce: () => search,
    subscribe: () => () => {},
    write: vi.fn(),
  };

  const { result } = renderHook(
    () => useStudioUrl(),
    withContext({ url } as unknown as StudioToolContext),
  );

  // Handed back rather than wrapped: a reader binds `subscribe` and `read` of the one object
  // the host built, and compares two reads by identity.
  expect(result.current).toBe(url);
  expect(result.current.read().organization_id).toBe("org-1");
});
