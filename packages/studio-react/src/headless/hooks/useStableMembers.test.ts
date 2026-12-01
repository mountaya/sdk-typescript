import { renderHook } from "@testing-library/react";
import { expect, test } from "vite-plus/test";

import { useStableMembers } from "./useStableMembers.js";

/**
 * restated renders the hook over `previous`, then over `next`, and reports whether the second
 * render answered the value the first one did: whether the two state the same members.
 */
const restated = (previous: unknown, next: unknown): boolean => {
  const { rerender, result } = renderHook(({ value }) => useStableMembers(value), {
    initialProps: { value: previous },
  });
  const first = result.current;

  rerender({ value: next });

  return Object.is(result.current, first);
};

test("a literal restated with the members it held is the object answered first", () => {
  const links = { itinerary: () => "/" };
  const { rerender, result } = renderHook(({ seams }) => useStableMembers(seams), {
    initialProps: { seams: { links } },
  });
  const first = result.current;

  rerender({ seams: { links } });
  rerender({ seams: { links } });

  expect(result.current).toBe(first);
});

test("a member that changes is answered at once, and is the one held from then on", () => {
  const { rerender, result } = renderHook(({ seams }) => useStableMembers(seams), {
    initialProps: { seams: { locale: "fr" } },
  });
  const changed = { locale: "de" };

  rerender({ seams: changed });
  expect(result.current).toBe(changed);

  rerender({ seams: { locale: "de" } });
  expect(result.current).toBe(changed);
});

test("an absent value stays absent, and a value that arrives is answered", () => {
  const absent: { seams: { locale: string } | undefined } = { seams: undefined };
  const { rerender, result } = renderHook(({ seams }) => useStableMembers(seams), {
    initialProps: absent,
  });

  expect(result.current).toBeUndefined();

  const stated = { locale: "fr" };
  rerender({ seams: stated });

  expect(result.current).toBe(stated);
});

test("two literals holding the same members are one statement, in whatever order", () => {
  const links = { itinerary: () => "/" };
  const clock = { now: () => 0 };

  expect(restated({ clock, links }, { links, clock })).toBe(true);
  expect(restated({}, {})).toBe(true);
  expect(restated(Object.create(null), {})).toBe(true);
});

test("a member that differs, is added or is left out is a change", () => {
  const links = { itinerary: () => "/" };

  expect(restated({ links }, { links: { ...links } })).toBe(false);
  expect(restated({ links }, { clock: undefined, links })).toBe(false);
  expect(restated({ clock: undefined, links }, { links })).toBe(false);
  // The same count of members under other names.
  expect(restated({ clock: undefined }, { links: undefined })).toBe(false);
});

test("two arrays are compared member by member, in order", () => {
  const first = () => undefined;
  const second = () => undefined;

  expect(restated([first, second], [first, second])).toBe(true);
  expect(restated([first, second], [second, first])).toBe(false);
  expect(restated([first], [first, second])).toBe(false);
});

test("an array and an object with its members are two statements", () => {
  expect(restated([], {})).toBe(false);
  expect(restated(["a"], { 0: "a" })).toBe(false);
});

test("two instances of a class are the same only when they are one object", () => {
  class UrlSeam {
    read(): string {
      return "";
    }
  }
  const seam = new UrlSeam();

  // Neither holds an own member, so a walk of own members would call them equal.
  expect(restated(new UrlSeam(), new UrlSeam())).toBe(false);
  expect(restated(new Map(), new Map())).toBe(false);
  expect(restated(seam, seam)).toBe(true);
});

test("a value that is no object is compared as itself", () => {
  expect(restated("a", "a")).toBe(true);
  expect(restated(Number.NaN, Number.NaN)).toBe(true);
  expect(restated("a", "b")).toBe(false);
  expect(restated(null, {})).toBe(false);
  expect(restated({}, undefined)).toBe(false);
  expect(
    restated(
      () => 1,
      () => 1,
    ),
  ).toBe(false);
});
