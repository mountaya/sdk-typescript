import { readFileSync } from "node:fs";
import { join } from "node:path";

import ts from "@typescript/typescript6";
import { describe, expect, test } from "vite-plus/test";

import * as store from "../stores/zoneEdit.js";
import {
  DEFAULT_ZONE_CREATE_METHOD,
  DEFAULT_ZONE_LEVEL,
  DEFAULT_ZONE_MODE,
} from "./zoneDefaults.js";

/**
 * The defaults a zone create opens on, and the reason they have a module of their own: a
 * module that reads one carries no store, and a module that validates a tool call carries no
 * form rule.
 */

const ZONES = join(import.meta.dirname, "..");

/** The modules one module imports a value from, as written. A type-only import carries nothing. */
const valueImportsOf = (path: string): string[] => {
  const source = ts.createSourceFile(
    path,
    readFileSync(join(ZONES, path), "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );

  return source.statements
    .filter(ts.isImportDeclaration)
    .filter((declaration) => {
      const clause = declaration.importClause;
      if (clause === undefined) {
        return true;
      }

      if (clause.isTypeOnly) {
        return false;
      }

      const bindings = clause.namedBindings;

      return !(
        clause.name === undefined &&
        bindings !== undefined &&
        ts.isNamedImports(bindings) &&
        bindings.elements.every((element) => element.isTypeOnly)
      );
    })
    .map((declaration) =>
      ts.isStringLiteral(declaration.moduleSpecifier) ? declaration.moduleSpecifier.text : "",
    );
};

describe("the defaults a zone create opens on", () => {
  test("are a member of the vocabulary each one defaults", () => {
    expect(store.zoneEditModeSchema.safeParse(DEFAULT_ZONE_MODE).success).toBe(true);
    expect(store.zoneEditLevelSchema.safeParse(DEFAULT_ZONE_LEVEL).success).toBe(true);
    expect(store.zoneCreateMethodSchema.safeParse(DEFAULT_ZONE_CREATE_METHOD).success).toBe(true);
  });

  test("are the ones the store publishes, by identity of value and of name", () => {
    expect(store.DEFAULT_ZONE_MODE).toBe(DEFAULT_ZONE_MODE);
    expect(store.DEFAULT_ZONE_LEVEL).toBe(DEFAULT_ZONE_LEVEL);
    expect(store.DEFAULT_ZONE_CREATE_METHOD).toBe(DEFAULT_ZONE_CREATE_METHOD);
  });

  test("stand in a module that imports no value, so reading one carries nothing with it", () => {
    expect(valueImportsOf("rules/zoneDefaults.ts")).toEqual([]);
  });
});

describe("what a zone module carries at run time", () => {
  test("the form's engine reads the defaults and no store", () => {
    const imports = valueImportsOf("engines/zoneForm.ts");

    expect(imports).toContain("../rules/zoneDefaults.js");
    expect(imports).not.toContain("../stores/zoneEdit.js");
  });

  test("the form's rules read no store either, which the engine would carry through them", () => {
    expect(valueImportsOf("rules/zoneForm.ts")).not.toContain("../stores/zoneEdit.js");
  });

  test("the tool contracts read the name and description bounds and no form rule", () => {
    const imports = valueImportsOf("contracts/zone.ts");

    expect(imports).toContain("../rules/zoneMetadata.js");
    expect(imports).not.toContain("../rules/zoneForm.js");
  });
});
