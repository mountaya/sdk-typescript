import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

import ts from "@typescript/typescript6";
import { expect, test } from "vite-plus/test";

import { SEARCH_TAB_ID as PUBLISHED_FROM_AGENT } from "../../agent/index.js";
import { SEARCH_TAB_ID as PUBLISHED_FROM_HANDLERS } from "../../handlers/index.js";
import { SEARCH_TAB_ID } from "./tabs.js";

const SOURCE_ROOT = join(import.meta.dirname, "..", "..");

/** Every hand-written module of the package that is no suite, as a path under `src/`. */
const modules = (directory: string = SOURCE_ROOT): string[] =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      return modules(path);
    }

    return /\.ts$/.test(entry.name) && !/\.(?:test|gen)\.ts$/.test(entry.name)
      ? [relative(SOURCE_ROOT, path).split(sep).join("/")]
      : [];
  });

/**
 * declares reports whether a module declares a variable named `name` at its top level, read
 * through the parser so a docblock that spells the name is prose and no declaration.
 */
const declares = (path: string, name: string): boolean => {
  const source = ts.createSourceFile(
    path,
    readFileSync(join(SOURCE_ROOT, path), "utf8"),
    ts.ScriptTarget.ESNext,
    true,
  );

  return source.statements.some(
    (statement) =>
      ts.isVariableStatement(statement) &&
      statement.declarationList.declarations.some(
        (declaration) => ts.isIdentifier(declaration.name) && declaration.name.text === name,
      ),
  );
};

/**
 * AWAITING_ONE_DECLARATION lists each module that still declares the reserved id beside this
 * one, and only shrinks: an entry whose module does not declare it fails as stale.
 */
const AWAITING_ONE_DECLARATION: readonly string[] = [];

test("the search tab's reserved id is one value under every entry point that publishes it", () => {
  expect(SEARCH_TAB_ID).toBe("search");
  expect(PUBLISHED_FROM_HANDLERS).toBe(SEARCH_TAB_ID);
  expect(PUBLISHED_FROM_AGENT).toBe(SEARCH_TAB_ID);
});

test("the reserved id is declared in this module and in no other", () => {
  // Two declarations of one id are two literals nothing but a suite holds equal: a module that
  // reads the id imports it from here.
  const declaring = modules().filter((path) => declares(path, "SEARCH_TAB_ID"));

  expect(declaring.filter((path) => !AWAITING_ONE_DECLARATION.includes(path))).toEqual([
    "chrome/rules/tabs.ts",
  ]);
  expect(
    AWAITING_ONE_DECLARATION.filter((path) => !declaring.includes(path)),
    "these modules do not declare the id: delete each entry",
  ).toEqual([]);

  // The control: the reader finds a declaration where one stands and none where the name is
  // imported.
  expect(declares("chrome/rules/tabs.ts", "SEARCH_TAB_ID")).toBe(true);
  expect(declares("chrome/handlers/tabs.ts", "SEARCH_TAB_ID")).toBe(false);
  expect(declares("chrome/handlers/tabs.ts", "MAX_OPEN_COPILOT_TABS")).toBe(true);
});
