import { readFileSync } from "node:fs";
import { join } from "node:path";

import ts from "@typescript/typescript6";
import { expect, test } from "vite-plus/test";

import * as units from "@mountaya/elements/units";

import type * as video from "./index.js";

/** refuted accepts only `false`: a probe whose claim holds fails `tsc` at the call. */
const refuted = <T extends false>(_probe: T): void => {};

/**
 * published reads the names the entry's barrel re-exports off its syntax, so the suite asserts
 * the surface without loading the recorder and the muxer behind it.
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

test("the video entry publishes no unit factor, because a step converts through the units home", () => {
  // A step states a plan's milliseconds in seconds with `MILLISECONDS_PER_SECOND` from
  // `@mountaya/elements/units`, the one place every package takes a unit factor from. A factor
  // published here, under that name or another, would be a second address for one number.
  refuted<"MS_PER_SECOND" extends keyof typeof video ? true : false>(false);

  const names = published();
  expect(names).toContain("VideoExportWizard");
  expect(names).not.toContain("MS_PER_SECOND");
  expect(names.filter((name) => Object.hasOwn(units, name))).toEqual([]);
});

test("the video entry publishes the wizard and the two types its props name, and nothing else", () => {
  // The steps, the stage and the hooks read the wizard's own store slots and providers, so none
  // of them composes into another wizard: the wizard is the entry.
  expect(published().sort()).toEqual([
    "VideoExportWizard",
    "VideoExportWizardProps",
    "VideoExportWizardStrings",
  ]);
});
