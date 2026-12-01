import { act, cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { createUiStore, type UiStoreApi } from "@mountaya/studio";

import { StudioProvider } from "../providers/studio.js";
import { useMapHoveredRow } from "./useMapHoveredRow.js";

afterEach(cleanup);
afterEach(() => vi.unstubAllGlobals());

/** stubReducedMotion installs a matchMedia answering the reduced-motion query. */
const stubReducedMotion = (reduce: boolean) => {
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      addEventListener: vi.fn(),
      addListener: vi.fn(),
      dispatchEvent: vi.fn(),
      matches: reduce && query.includes("reduce"),
      media: query,
      onchange: null,
      removeEventListener: vi.fn(),
      removeListener: vi.fn(),
    })),
  );
};

const wrap = (store: UiStoreApi) =>
  function Wrapper({ children }: { children: ReactNode }) {
    return <StudioProvider data={{ store: store }}>{children}</StudioProvider>;
  };

test("a row is hovered only when the map's record names both its kind and its id", () => {
  const store = createUiStore();
  const { result } = renderHook(() => useMapHoveredRow("segment", "seg-a"), {
    wrapper: wrap(store),
  });

  expect(result.current.hovered).toBe(false);

  act(() => {
    store.getState().setHoveredEntity({ id: "seg-a", kind: "segment" });
  });
  expect(result.current.hovered).toBe(true);

  // A waypoint that happens to share an id is a different feature. Reading only the id
  // would light up two rows for one pointer.
  act(() => {
    store.getState().setHoveredEntity({ id: "seg-a", kind: "waypoint" });
  });
  expect(result.current.hovered).toBe(false);

  act(() => {
    store.getState().setHoveredEntity(null);
  });
  expect(result.current.hovered).toBe(false);
});

test("only the two rows whose answer changed re-render", () => {
  // The selector is a boolean rather than the hovered entity precisely so a long
  // itinerary does not re-render every row on each pointer enter and leave. Counting
  // renders is the only way to pin that, since the value alone looks identical either
  // way.
  const store = createUiStore();
  let renders = 0;

  renderHook(
    () => {
      renders += 1;

      return useMapHoveredRow("segment", "seg-a");
    },
    { wrapper: wrap(store) },
  );

  const baseline = renders;

  // A pointer moving across two OTHER rows must not touch this one.
  act(() => {
    store.getState().setHoveredEntity({ id: "seg-b", kind: "segment" });
  });
  act(() => {
    store.getState().setHoveredEntity({ id: "seg-c", kind: "segment" });
  });

  expect(renders).toBe(baseline);

  act(() => {
    store.getState().setHoveredEntity({ id: "seg-a", kind: "segment" });
  });

  expect(renders).toBeGreaterThan(baseline);
});

test("becoming hovered scrolls the row into view without moving one already on screen", () => {
  const store = createUiStore();
  const scrollIntoView = vi.fn();

  const { result } = renderHook(() => useMapHoveredRow("waypoint", "wp-1"), {
    wrapper: wrap(store),
  });

  result.current.rowRef.current = { scrollIntoView } as unknown as HTMLDivElement;

  act(() => {
    store.getState().setHoveredEntity({ id: "wp-1", kind: "waypoint" });
  });

  // `block: "nearest"` is what leaves a visible row where it is; without it the list
  // jumps on every hover echo.
  expect(scrollIntoView).toHaveBeenCalledWith({ behavior: "smooth", block: "nearest" });

  // Scoped to the false→true edge: going dark scrolls nothing.
  scrollIntoView.mockClear();
  act(() => {
    store.getState().setHoveredEntity(null);
  });
  expect(scrollIntoView).not.toHaveBeenCalled();
});

test("a viewer who asked for less motion is still followed, without the animation", () => {
  stubReducedMotion(true);

  const store = createUiStore();
  const scrollIntoView = vi.fn();

  const { result } = renderHook(() => useMapHoveredRow("segment", "seg-a"), {
    wrapper: wrap(store),
  });

  result.current.rowRef.current = { scrollIntoView } as unknown as HTMLDivElement;

  act(() => {
    store.getState().setHoveredEntity({ id: "seg-a", kind: "segment" });
  });

  // The scroll is an animation the POINTER triggers, firing again every time the
  // cursor crosses another segment's line, so it honours the preference. Turning
  // motion off drops the animation, never the affordance: the row still arrives, it
  // just arrives at once.
  expect(scrollIntoView).toHaveBeenCalledWith({ behavior: "auto", block: "nearest" });
});

test("a viewer with no motion preference keeps the smooth scroll", () => {
  stubReducedMotion(false);

  const store = createUiStore();
  const scrollIntoView = vi.fn();

  const { result } = renderHook(() => useMapHoveredRow("segment", "seg-a"), {
    wrapper: wrap(store),
  });

  result.current.rowRef.current = { scrollIntoView } as unknown as HTMLDivElement;

  act(() => {
    store.getState().setHoveredEntity({ id: "seg-a", kind: "segment" });
  });

  expect(scrollIntoView).toHaveBeenCalledWith({ behavior: "smooth", block: "nearest" });
});

test("a row element without scrollIntoView does not throw", () => {
  // scrollIntoView is a layout API a headless environment need not implement, and a
  // hover echo is not worth a thrown render, which is why the call site is optional.
  const store = createUiStore();
  const { result } = renderHook(() => useMapHoveredRow("segment", "seg-a"), {
    wrapper: wrap(store),
  });

  result.current.rowRef.current = {} as HTMLDivElement;

  expect(() => {
    act(() => {
      store.getState().setHoveredEntity({ id: "seg-a", kind: "segment" });
    });
  }).not.toThrow();
});
