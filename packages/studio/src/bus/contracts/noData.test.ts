import { readFileSync } from "node:fs";
import { join } from "node:path";

import ts from "@typescript/typescript6";
import { describe, expect, test } from "vite-plus/test";

import { toolNoDataSchema } from "./noData.js";
import { toolNoDataSchema as fromShared } from "./shared.js";

/** The specifiers a module imports or re-exports from, read through the parser. */
const importedBy = (file: string): string[] => {
  const path = join(import.meta.dirname, file);
  const source = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.ESNext);

  return source.statements.flatMap((statement) =>
    (ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) &&
    statement.moduleSpecifier !== undefined &&
    ts.isStringLiteralLike(statement.moduleSpecifier)
      ? [statement.moduleSpecifier.text]
      : [],
  );
};

describe("toolNoDataSchema", () => {
  test("takes an answer with no data and refuses one that holds any", () => {
    expect(toolNoDataSchema.safeParse(undefined).success).toBe(true);
    expect(toolNoDataSchema.safeParse(null).success).toBe(false);
    expect(toolNoDataSchema.safeParse({}).success).toBe(false);
  });

  test("is declared in a leaf, so a contract that states it brings no other schema with it", () => {
    // A rule an engine reads may state a contract whose one need of the bus is this schema.
    // Declared beside the shared inputs, it brought every one of them into that engine's entry.
    expect(importedBy("noData.ts")).toEqual(["zod"]);
  });

  test("is the one schema the shared contracts hand on, and no second spelling", () => {
    expect(fromShared).toBe(toolNoDataSchema);
  });
});
