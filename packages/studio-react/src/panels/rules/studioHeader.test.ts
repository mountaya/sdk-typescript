import { createElement } from "react";
import { describe, expect, it } from "vite-plus/test";

import { isStudioHeaderBrand } from "./studioHeader.js";

/**
 * Which `header` a host handed the studio: the three brand members, or a node of its own.
 *
 * The guard decides between two renders of the same prop, so every value React accepts as a node
 * has to read as a node, and only a record with a string `title` as a brand.
 */
describe("isStudioHeaderBrand", () => {
  it.each([
    ["a title alone", { title: "Trails" }],
    ["a title with an icon", { icon: createElement("svg"), title: "Trails" }],
    ["a title with a baseline", { baseline: "by Acme", title: "Trails" }],
    ["all three", { baseline: "by Acme", icon: "A", title: "Trails" }],
    ["an empty title", { title: "" }],
  ])("reads %s as a brand", (_what, header) => {
    expect(isStudioHeaderBrand(header)).toBe(true);
  });

  it.each([
    ["an element", createElement("header", null, "Trails")],
    ["an array of nodes", [createElement("b", { key: "a" }, "Trails"), "by Acme"]],
    ["an empty array", []],
    ["a promise of a node", Promise.resolve("Trails")],
    ["null", null],
    ["undefined", undefined],
    ["a string", "Trails"],
    ["a number", 3],
    ["a boolean", false],
  ])("reads %s as a node", (_what, header) => {
    expect(isStudioHeaderBrand(header)).toBe(false);
  });

  it("reads an iterable that carries a title as a node", () => {
    // React renders an iterable as a list of children, whatever else it carries.
    const header = Object.assign(new Set(["Trails"]), { title: "Trails" });

    expect(isStudioHeaderBrand(header)).toBe(false);
  });

  it("reads a thenable that carries a title as a node", () => {
    const header = Object.assign(Promise.resolve("Trails"), { title: "Trails" });

    expect(isStudioHeaderBrand(header)).toBe(false);
  });

  it("reads an element as a node although its props carry a title", () => {
    expect(isStudioHeaderBrand(createElement("header", { title: "Trails" }))).toBe(false);
  });

  it("reads an element as a node although the object itself carries a title", () => {
    // An element is one before it is anything else: a copy of one that gained a `title` still
    // renders as the element it is.
    const header = { ...createElement("header"), title: "Trails" };

    expect(isStudioHeaderBrand(header)).toBe(false);
  });
});
