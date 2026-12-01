// @vitest-environment happy-dom

import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { createStaticViewer, type StudioViewer } from "@mountaya/studio";

import { useStudioViewerItineraryLimit } from "./useStudioViewerItineraryLimit.js";

// globals:false in the vitest config: register cleanup explicitly.
afterEach(cleanup);

/**
 * A viewer whose ceilings a case states after the surface mounted, as an answer read after the
 * studio mounts lands, telling its subscribers each time.
 */
const landingViewer = () => {
  const limits = new Map<string | null, number | null>();
  const listeners = new Set<() => void>();
  const viewer: StudioViewer = createStaticViewer({
    getItineraryLimit: (organizationId) => limits.get(organizationId ?? null) ?? null,
    subscribe: (onChange) => {
      listeners.add(onChange);

      return () => {
        listeners.delete(onChange);
      };
    },
  });

  return {
    land: (organizationId: string | null, limit: number | null) => {
      limits.set(organizationId, limit);
      for (const listener of listeners) {
        listener();
      }
    },
    listeners,
    viewer,
  };
};

test("a ceiling that lands after the surface mounted renders it again with the number", () => {
  const { land, viewer } = landingViewer();
  const { result } = renderHook(() => useStudioViewerItineraryLimit(viewer, null));

  expect(result.current).toBeNull();

  act(() => land(null, 3));

  expect(result.current).toBe(3);
});

test("it reads the ceiling of the scope it names, and an omitted id as the reader's own space", () => {
  const { land, viewer } = landingViewer();
  const personal = renderHook(() => useStudioViewerItineraryLimit(viewer));
  const organization = renderHook(() => useStudioViewerItineraryLimit(viewer, "org-1"));

  act(() => {
    land(null, 3);
    land("org-1", 40);
  });

  expect(personal.result.current).toBe(3);
  expect(organization.result.current).toBe(40);
});

test("it asks again for the scope a render names, without a change of the viewer", () => {
  const { land, viewer } = landingViewer();
  land(null, 3);
  land("org-1", null);
  const initialProps: { organizationId: string | null } = { organizationId: null };
  const { rerender, result } = renderHook(
    ({ organizationId }) => useStudioViewerItineraryLimit(viewer, organizationId),
    { initialProps },
  );

  expect(result.current).toBe(3);

  rerender({ organizationId: "org-1" });

  expect(result.current).toBeNull();
});

test("it releases its subscription when the surface unmounts", () => {
  const { listeners, viewer } = landingViewer();
  const read = vi.spyOn(viewer, "getItineraryLimit");
  const { unmount } = renderHook(() => useStudioViewerItineraryLimit(viewer, null));

  expect(listeners.size).toBe(1);
  expect(read).toHaveBeenCalledWith(null);

  unmount();

  expect(listeners.size).toBe(0);
});
