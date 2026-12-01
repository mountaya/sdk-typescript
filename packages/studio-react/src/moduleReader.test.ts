import { describe, expect, it } from "vite-plus/test";

import { readModule, sheetRules } from "../test/moduleReader.js";

/**
 * The reader the guard suites of this package read shipped source through.
 *
 * Every guard suite asserts an absence or a shape over text another hand wrote, and each of them
 * is right only while the reader hands it code and no prose. The cases here are the prose a
 * pattern over raw text reads as code: a docblock that writes an import, a prop named in a
 * comment, a class a stylesheet's comment says it stopped painting.
 */

describe("readModule", () => {
  it("takes every comment out of the code and keeps what a string spells", () => {
    const { code } = readModule(
      "probe.tsx",
      [
        '/** `import { a } from "left-out"` is prose. */',
        'import { b } from "kept"; // from "trailing"',
        'const address = "https://example.test/a//b"; /* block */',
        "const view = <a href={address}>{/* a comment in JSX */}// text, not a comment</a>;",
      ].join("\n"),
    );

    expect(code).not.toContain("left-out");
    expect(code).not.toContain("trailing");
    expect(code).not.toContain("block");
    expect(code).not.toContain("a comment in JSX");
    expect(code).toContain('"https://example.test/a//b"');
    expect(code).toContain("// text, not a comment");
    expect(code).toContain('import { b } from "kept";');
  });

  it("lists each import and each export from, with its names and whether it erases", () => {
    const { statements } = readModule(
      "probe.ts",
      [
        '/** @example import { ghost } from "prose"; */',
        'import type { A } from "types";',
        'import { type B, c as renamed } from "values";',
        'import "side-effect";',
        'export { d } from "relay";',
        'export type { E } from "relayed-types";',
        'export * from "star";',
      ].join("\n"),
    );

    expect(statements).toEqual([
      { form: "import", names: ["A"], specifier: "types", typeOnly: true },
      { form: "import", names: ["B", "c"], specifier: "values", typeOnly: false },
      { form: "import", names: [], specifier: "side-effect", typeOnly: false },
      { form: "export", names: ["d"], specifier: "relay", typeOnly: false },
      { form: "export", names: ["E"], specifier: "relayed-types", typeOnly: true },
      { form: "export", names: [], specifier: "star", typeOnly: false },
    ]);
  });

  it("lists what the code reaches through import(), and nothing a comment or a type names", () => {
    const { dynamicSpecifiers } = readModule(
      "probe.ts",
      [
        '// const never = import("in-a-comment");',
        'type Shape = typeof import("a-type");',
        "const text = 'import(\"in-a-string\")';",
        'const lazy = () => import("./chunk.js");',
        'const spread = import(  "spaced"  );',
        "const computed = (name: string) => import(name);",
      ].join("\n"),
    );

    expect(dynamicSpecifiers).toEqual(["./chunk.js", "spaced"]);
  });

  it("reads a built chunk as the JavaScript it is", () => {
    const { dynamicSpecifiers, statements } = readModule(
      "chunk.js",
      'import{a as b}from"./shared.js";var lazy=()=>import("./later.js");export{b};',
    );

    expect(statements.map(({ specifier }) => specifier)).toEqual(["./shared.js"]);
    expect(dynamicSpecifiers).toEqual(["./later.js"]);
  });
});

describe("sheetRules", () => {
  it("takes out a comment and the class it names, and keeps every rule", () => {
    const rules = sheetRules(
      [
        "/* .mtya-gone was painted here once. */",
        ".mtya-kept { color: red; } /* .mtya-also-gone */",
        ".mtya-last{margin:0}",
      ].join("\n"),
    );

    expect(rules).not.toContain("mtya-gone");
    expect(rules).not.toContain("mtya-also-gone");
    expect(rules).toContain(".mtya-kept { color: red; }");
    expect(rules).toContain(".mtya-last{margin:0}");
  });

  it("keeps a comment marker a string holds", () => {
    const sheet = [
      '.mtya-quote::before { content: "/* kept */"; }',
      ".mtya-apostrophe::after { content: '\\'/* kept too */'; }",
    ].join("\n");

    expect(sheetRules(sheet)).toBe(sheet);
  });

  it("separates what stood either side of a comment", () => {
    // A comment is white space to the browser, so two tokens it parted stay two tokens.
    expect(sheetRules("margin:0/* gap */auto")).toBe("margin:0 auto");
  });

  it("drops an unclosed comment to the end of the sheet", () => {
    expect(sheetRules(".mtya-kept{} /* .mtya-open")).toBe(".mtya-kept{}  ");
  });
});
