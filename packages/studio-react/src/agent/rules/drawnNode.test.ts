import { createElement } from "react";
import { expect, test } from "vite-plus/test";

import { drawsNothing } from "./drawnNode.js";

test.each([
  ["null", null],
  ["undefined", undefined],
  ["false", false],
  ["true", true],
  ["the empty string", ""],
  ["an empty list", []],
  ["a list of nothing", [false, null, ""]],
])("React draws nothing for %s", (_spelling, node) => {
  expect(drawsNothing(node)).toBe(true);
});

test.each([
  ["a word", "Withheld"],
  ["a space", " "],
  ["zero", 0],
  ["an element", createElement("p", null, "Withheld")],
  ["a list", ["Withheld"]],
  ["a list that draws one member", [false, "Withheld"]],
])("React draws %s", (_spelling, node) => {
  expect(drawsNothing(node)).toBe(false);
});
