// @vitest-environment happy-dom

import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, test } from "vite-plus/test";

import { MountayaMark } from "./MountayaMark.js";

/** The Mountaya mark as the studio draws it: sized by its height, hidden from a reader. */

afterEach(cleanup);

const markOf = (size: number): SVGSVGElement => {
  const mark = render(<MountayaMark size={size} />).container.querySelector("svg");
  if (mark === null) {
    throw new Error("the mark is not rendered");
  }

  return mark;
};

test("takes its height as given and its width from the artwork's aspect, 314 to 378", () => {
  const mark = markOf(378);

  expect(mark.getAttribute("height")).toBe("378");
  expect(mark.getAttribute("width")).toBe("314");
  expect(mark.getAttribute("viewBox")).toBe("0 0 314 378");

  expect(Number(markOf(24).getAttribute("width"))).toBeCloseTo((24 * 314) / 378, 10);
});

test("is decoration: a reader is told nothing of it", () => {
  expect(markOf(24).getAttribute("aria-hidden")).toBe("true");
});

test("every gradient and filter id carries the brand prefix, and every reference names one of them", () => {
  // An id is the document's, so an unprefixed one collides with a host's own artwork.
  const mark = markOf(24);
  const ids = [...mark.querySelectorAll("[id]")].map((node) => node.id);
  const referenced = [...mark.querySelectorAll("[fill^='url('], [filter^='url(']")].flatMap(
    (node) =>
      [node.getAttribute("fill"), node.getAttribute("filter")].flatMap((value) => {
        const id = /^url\(#(.+)\)$/.exec(value ?? "")?.[1];

        return id === undefined ? [] : [id];
      }),
  );

  expect(ids.length).toBeGreaterThan(0);
  expect(ids.filter((id) => !id.startsWith("mtya-brand-"))).toEqual([]);
  expect(new Set(ids).size).toBe(ids.length);
  expect(referenced.length).toBeGreaterThan(0);
  expect(referenced.filter((id) => !ids.includes(id))).toEqual([]);
});
