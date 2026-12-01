// @vitest-environment happy-dom

import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { useCompactLayout } from "./useCompactLayout.js";

/**
 * Whether the studio lays out for a narrow viewport: the one media query every surface shares,
 * and `false` wherever nothing can be asked.
 */

afterEach(cleanup);

/** A media query list a case flips by hand, standing for the browser's. */
const mediaDouble = (matches: boolean) => {
  const listeners = new Set<(event: { matches: boolean }) => void>();
  const asked: string[] = [];
  const list = {
    addEventListener: (_type: string, listener: (event: { matches: boolean }) => void) => {
      listeners.add(listener);
    },
    matches,
    removeEventListener: (_type: string, listener: (event: { matches: boolean }) => void) => {
      listeners.delete(listener);
    },
  };

  return {
    asked,
    flip: (next: boolean): void => {
      list.matches = next;
      for (const listener of listeners) {
        listener({ matches: next });
      }
    },
    listeners,
    matchMedia: (query: string) => {
      asked.push(query);

      return list;
    },
  };
};

test("is false where the environment has no matchMedia", () => {
  vi.stubGlobal("matchMedia", undefined);

  expect(renderHook(() => useCompactLayout()).result.current).toBe(false);
});

test("asks the one query: a viewport up to 47.99em wide", () => {
  const media = mediaDouble(false);
  vi.stubGlobal("matchMedia", media.matchMedia);

  renderHook(() => useCompactLayout());

  expect(new Set(media.asked)).toEqual(new Set(["(max-width: 47.99em)"]));
});

test("answers what the query matches once mounted, and follows it when it flips", () => {
  const media = mediaDouble(true);
  vi.stubGlobal("matchMedia", media.matchMedia);

  const hook = renderHook(() => useCompactLayout());
  expect(hook.result.current).toBe(true);

  act(() => media.flip(false));
  expect(hook.result.current).toBe(false);

  act(() => media.flip(true));
  expect(hook.result.current).toBe(true);
});

test("renders false first, whatever the query matches, so a server render and its hydration agree", () => {
  const media = mediaDouble(true);
  vi.stubGlobal("matchMedia", media.matchMedia);
  const rendered: boolean[] = [];

  renderHook(() => {
    const compact = useCompactLayout();
    rendered.push(compact);

    return compact;
  });

  expect(rendered[0]).toBe(false);
  expect(rendered.at(-1)).toBe(true);
});

test("stops listening when it unmounts", () => {
  const media = mediaDouble(false);
  vi.stubGlobal("matchMedia", media.matchMedia);

  const hook = renderHook(() => useCompactLayout());
  expect(media.listeners.size).toBe(1);

  hook.unmount();
  expect(media.listeners.size).toBe(0);
});
