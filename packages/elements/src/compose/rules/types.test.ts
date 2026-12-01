import { readFileSync } from "node:fs";
import { join } from "node:path";

import ts from "@typescript/typescript6";
import { describe, expect, it } from "vite-plus/test";

import type * as client from "@mountaya/client";

import type * as vocabulary from "./types.js";

/**
 * Equals resolves to `true` only when A and B are mutually assignable in both directions, so a
 * member added to one side and not the other stops compiling.
 */
type Equals<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

/** expectTrue forces its type argument to be the literal `true`, so a `false` fails to compile. */
const expectTrue = <T extends true>(): T => true as T;

/** The statements of a module of this package, read through the parser. */
const statementsOf = (...segments: string[]): readonly ts.Statement[] => {
  const path = join(import.meta.dirname, ...segments);

  return ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.ESNext, true)
    .statements;
};

/** The names a module republishes from a specifier, each under the name it publishes it by. */
const republishedFrom = (statements: readonly ts.Statement[], specifier: string): string[] =>
  statements.flatMap((statement) =>
    ts.isExportDeclaration(statement) &&
    statement.moduleSpecifier !== undefined &&
    ts.isStringLiteral(statement.moduleSpecifier) &&
    statement.moduleSpecifier.text === specifier &&
    statement.exportClause !== undefined &&
    ts.isNamedExports(statement.exportClause)
      ? statement.exportClause.elements.map((element) => element.name.text)
      : [],
  );

/**
 * The answer of each read a map makes of the Data API, by the name `@mountaya/client` publishes
 * it under at its root.
 */
const ANSWERS = [
  "DirectionsResult",
  "GeocodeResult",
  "IsochronesResult",
  "MatrixResult",
  "PoisResult",
  "SearchResult",
  "SuggestionsResult",
];

describe("the Data API answers a map's reads return", () => {
  it("are the client's own names, republished and never aliased", () => {
    // A declaration file names an answer through a name an entry point publishes directly. The
    // client's root publishes each answer under one, and the elements hand the same name on:
    // an alias declared here over a member of `DataSchema` is a second name for the type, and
    // one no declaration file can write.
    const statements = statementsOf("types.ts");

    expect(republishedFrom(statements, "@mountaya/client").sort()).toEqual(ANSWERS);

    const aliasedAnswers = statements.flatMap((statement) =>
      ts.isTypeAliasDeclaration(statement) &&
      /^DataSchema\.\w+Result$/.test(statement.type.getText())
        ? [statement.name.text]
        : [],
    );
    expect(aliasedAnswers).toEqual([]);
  });

  it("renames none of them on the way out", () => {
    const renamed = statementsOf("types.ts").flatMap((statement) =>
      ts.isExportDeclaration(statement) &&
      statement.exportClause !== undefined &&
      ts.isNamedExports(statement.exportClause)
        ? statement.exportClause.elements
            .filter((element) => element.propertyName !== undefined)
            .map((element) => element.getText())
        : [],
    );

    expect(renamed).toEqual([]);
  });

  it("are published by the package root under those names", () => {
    const published = republishedFrom(
      statementsOf("..", "..", "index.ts"),
      "./compose/rules/types.js",
    );

    expect(published).toEqual(expect.arrayContaining(ANSWERS));
  });

  it("are the types the client's root names, each one", () => {
    expectTrue<Equals<vocabulary.DirectionsResult, client.DirectionsResult>>();
    expectTrue<Equals<vocabulary.GeocodeResult, client.GeocodeResult>>();
    expectTrue<Equals<vocabulary.IsochronesResult, client.IsochronesResult>>();
    expectTrue<Equals<vocabulary.MatrixResult, client.MatrixResult>>();
    expectTrue<Equals<vocabulary.PoisResult, client.PoisResult>>();
    expectTrue<Equals<vocabulary.SearchResult, client.SearchResult>>();
    expectTrue<Equals<vocabulary.SuggestionsResult, client.SuggestionsResult>>();
  });
});
