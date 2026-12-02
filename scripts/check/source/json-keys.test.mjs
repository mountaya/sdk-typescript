import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import ts from "@typescript/typescript6";
import { describe, expect, it } from "vite-plus/test";

/**
 * No key twice in a JSON file.
 *
 * A key written twice parses, and the last one wins: in a manifest the first dependency is gone, and
 * in a budget the first figure is, with nothing said by anything that reads the file. The linter
 * reads no JSON and the compiler checks none, so this does. There is no automatic fix.
 */

const ROOT = join(import.meta.dirname, "..", "..", "..");

/** The JSON files Git knows of, or has yet to be told of, each by its path from the root. */
const jsonFiles = () => {
  const { status, stdout } = spawnSync(
    "git",
    ["ls-files", "-co", "--exclude-standard", "--", "*.json"],
    { cwd: ROOT, encoding: "utf8" },
  );
  expect(status).toBe(0);

  // Git goes on listing a file the checkout no longer holds until that is committed.
  return stdout.split("\n").filter((file) => file !== "" && existsSync(join(ROOT, file)));
};

/**
 * What is wrong with the keys of one file, one sentence for each key an object holds twice.
 *
 * Read off the syntax tree, comments allowed, because a parsed object holds neither: the second of
 * two equal keys has replaced the first.
 */
const keyProblems = (file, text) => {
  const problems = [];
  const source = ts.parseJsonText(file, text);

  const visit = (node) => {
    if (ts.isObjectLiteralExpression(node)) {
      const seen = new Set();

      for (const property of node.properties) {
        const name = property.name.text;
        if (seen.has(name)) {
          const line = source.getLineAndCharacterOfPosition(property.getStart(source)).line + 1;
          problems.push(`${file}:${line} holds ${JSON.stringify(name)} twice`);
        }
        seen.add(name);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);

  return [
    ...source.parseDiagnostics.map(
      ({ messageText }) =>
        `${file} is not JSON: ${ts.flattenDiagnosticMessageText(messageText, " ")}`,
    ),
    ...problems,
  ];
};

describe("the JSON files", () => {
  it("each hold every key once", () => {
    const files = jsonFiles();

    // The walk's control: a listing that found nothing would hold nothing to the rule.
    expect(files).toContain("package.json");
    expect(files).toContain("packages/client/tsconfig.json");
    expect(files.length).toBeGreaterThan(30);

    expect(
      files.flatMap((file) => keyProblems(file, readFileSync(join(ROOT, file), "utf8"))),
    ).toEqual([]);
  });

  it("are refused for a key an object holds twice, at any depth, and read through their comments", () => {
    expect(keyProblems("a.json", '{ "a": { "b": 1, "b": 2 } }')).toEqual([
      'a.json:1 holds "b" twice',
    ]);
    expect(keyProblems("a.json", '{\n  // Why.\n  "b": 1,\n  "b": 2\n}')).toEqual([
      'a.json:4 holds "b" twice',
    ]);
    expect(keyProblems("a.json", '{ "a": [{ "b": 1 }, { "b": 2 }] }')).toEqual([]);
  });

  it("are refused where they are not JSON", () => {
    expect(keyProblems("a.json", '{ "a": }')).not.toEqual([]);
  });
});
