import { readFileSync } from "node:fs";
import { join } from "node:path";

import ts from "@typescript/typescript6";
import { expect, test } from "vite-plus/test";

import * as searchEntry from "../../search/index.js";
import * as geoEntry from "../index.js";

test("the geo entry publishes the ceiling of a search's results, and the search entry the same one", () => {
  // A contract that bounds a search's `limit` loads the geo entry for the bounds of a segment's
  // vias already, and reads this one there: the search entry is the engine, its rows and its
  // focus, which a contract has no use for.
  expect(geoEntry.SEARCH_LIMIT_MAX).toBe(50);
  expect(searchEntry.SEARCH_LIMIT_MAX).toBe(geoEntry.SEARCH_LIMIT_MAX);
});

test("the module that declares the ceiling imports nothing, so reading it adds no module to a graph", () => {
  const path = join(import.meta.dirname, "searchLimits.ts");
  const source = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.ESNext);

  expect(source.statements.filter(ts.isImportDeclaration)).toEqual([]);
  expect(source.statements.length).toBeGreaterThan(0);
});
