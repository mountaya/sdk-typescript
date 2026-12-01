import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import ts from "@typescript/typescript6";
import { expect, test } from "vite-plus/test";

/**
 * Every refusal the itinerary's handlers, stores and rules write out names its category.
 *
 * A refusal with no `code` reaches a reader as the generic failure line and an agent as
 * `internal`, so neither can tell a missing entity, a value the request cannot take or a
 * declined prompt from a fault. The package holds that debt as a count that only shrinks; under
 * these directories it is zero, and this suite keeps it there.
 *
 * The same walk holds the sentences these modules hand over, summaries and errors alike, to
 * the house's punctuation.
 */

const ITINERARY = join(import.meta.dirname, "..");
const KINDS = ["handlers", "rules", "stores"];

/** An expression with its parentheses and type assertions taken off. */
const unwrapped = (expression: ts.Expression): ts.Expression => {
  let node = expression;
  while (
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node)
  ) {
    node = node.expression;
  }

  return node;
};

/** The `path:line` of every object literal that states `ok: false` and no `code`. */
const codelessRefusalsIn = (path: string, text: string): string[] => {
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.ESNext, true);
  const found: string[] = [];

  const visit = (node: ts.Node): void => {
    if (ts.isObjectLiteralExpression(node)) {
      const member = (name: string): ts.ObjectLiteralElementLike | undefined =>
        node.properties.find(
          (property) =>
            (ts.isPropertyAssignment(property) || ts.isShorthandPropertyAssignment(property)) &&
            (ts.isIdentifier(property.name) || ts.isStringLiteralLike(property.name)) &&
            property.name.text === name,
        );
      const ok = member("ok");

      if (
        ok !== undefined &&
        ts.isPropertyAssignment(ok) &&
        unwrapped(ok.initializer).kind === ts.SyntaxKind.FalseKeyword &&
        member("code") === undefined &&
        (member("error") !== undefined || node.properties.some(ts.isSpreadAssignment))
      ) {
        const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
        found.push(`${path}:${line + 1}`);
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(source);

  return found;
};

/** The `path:line` of every string literal and template that holds an em dash (U+2014). */
const emDashedStringsIn = (path: string, text: string): string[] => {
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.ESNext, true);
  const found: string[] = [];

  const visit = (node: ts.Node): void => {
    if (
      (ts.isStringLiteralLike(node) || ts.isTemplateExpression(node)) &&
      node.getText(source).includes("\u2014")
    ) {
      const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
      found.push(`${path}:${line + 1}`);
    }

    ts.forEachChild(node, visit);
  };

  visit(source);

  return found;
};

/** Every shipped module of the kinds walked, by absolute path. */
const shippedModules = (): string[] =>
  KINDS.flatMap((kind) =>
    readdirSync(join(ITINERARY, kind))
      .filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"))
      .map((name) => join(ITINERARY, kind, name)),
  );

test("the walk finds a refusal with no code, and passes one that names it", () => {
  const found = codelessRefusalsIn(
    "/probe.ts",
    [
      'export const refuse = () => ({ error: "nope", ok: false });',
      'export const coded = () => ({ code: "not-found", error: "nope", ok: false });',
      "export const fine = () => ({ ok: true, value: { ok: false } });",
      "export const carried = (failure: object) => ({ ...failure, ok: false });",
    ].join("\n"),
  );

  expect(found).toEqual(["/probe.ts:1", "/probe.ts:4"]);
});

test("no refusal under the itinerary's handlers, rules and stores goes without a code", () => {
  const modules = shippedModules();

  // The control: a walk over no module would pass at full strength forever.
  expect(modules.length).toBeGreaterThan(30);

  expect(
    modules.flatMap((path) =>
      codelessRefusalsIn(path, readFileSync(path, "utf8")).map((entry) =>
        entry.slice(ITINERARY.length + 1),
      ),
    ),
  ).toEqual([]);
});

test("no sentence a reader or a run is handed from these modules holds an em dash", () => {
  // A summary and an error are read by a person in a transcript and by a model, and the house
  // writes neither with U+2014. Comments are the prose pass's, and are not walked.
  expect(emDashedStringsIn("/probe.ts", 'export const said = "one \u2014 two";')).toEqual([
    "/probe.ts:1",
  ]);

  expect(
    shippedModules().flatMap((path) =>
      emDashedStringsIn(path, readFileSync(path, "utf8")).map((entry) =>
        entry.slice(ITINERARY.length + 1),
      ),
    ),
  ).toEqual([]);
});
