import { readFileSync } from "node:fs";
import { join } from "node:path";

import ts from "@typescript/typescript6";
import { expect, test } from "vite-plus/test";

/**
 * published reads the names the entry's barrel re-exports off its syntax, so the suite asserts
 * the surface without loading the markdown renderer and the highlighter behind the panel.
 */
const published = (): string[] => {
  const path = join(import.meta.dirname, "index.ts");
  const barrel = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.ESNext);

  return barrel.statements.flatMap((statement) =>
    ts.isExportDeclaration(statement) &&
    statement.exportClause !== undefined &&
    ts.isNamedExports(statement.exportClause)
      ? statement.exportClause.elements.map((element) => element.name.text)
      : [],
  );
};

test("the co-pilot entry publishes the panel and the inset a host lays its own chrome out by", () => {
  // The panel docks over the left edge of the host's layout. A host that places it beside
  // chrome of its own needs to know how much of that edge the panel covers, and when, or the
  // panel covers that chrome.
  expect(published().sort()).toEqual(["CopilotPanel", "useStudioCopilotInset"]);
});
