import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import ts from "@typescript/typescript6";
import { expect, it } from "vite-plus/test";

import { judgeWriters, parseModule, writtenAt } from "./writers.mjs";

/**
 * One home for every date this family writes for a screen, and the gate that keeps it the only
 * one.
 *
 * `formatDate` and `formatDateRange` of `@mountaya/elements/i18n` write a date through the
 * bounded formatter cache of `./profile`, in the language's typography: in French, the first of a month is
 * "1er", a date never breaks across two lines and a range's dash is always spaced, rules
 * `Intl.DateTimeFormat` does not hold. A date written anywhere else compiles, reads right in
 * English, and writes "1 janv." and "1–31 déc." to every French reader of the surface it sits on,
 * beside a surface that writes "1er janv." and "1er – 31 déc.". The studio's `formatDateTime`, the
 * readouts of the map and of the layers' clock, and the code the embed wizard hands a developer
 * all write through the home.
 *
 * The readers go through the TypeScript parser, so a comment or a string never matches:
 *
 *  1. {@link formattersIn}: an `Intl.DateTimeFormat` or an `Intl.RelativeTimeFormat` constructed
 *     or called, unless all it is asked is `resolvedOptions()`, which probes the runtime's zone
 *     or locale and writes nothing;
 *  2. a call of `dateTimeFormat`, the cache's formatter, whose `format` writes a date in no
 *     language's typography;
 *  3. a `toLocaleDateString`, `toLocaleTimeString`, `toLocaleString`, `toDateString`,
 *     `toTimeString` or `toUTCString` call, whatever it is called on: the parser
 *     cannot tell a date from a number, and a number has `numberFormat`;
 *  4. an import of `dayjs`, static or dynamic, whose `format` writes a date in its own patterns.
 *
 * What is not read, and why: `Intl.DateTimeFormat` named as a type, which formats nothing;
 * `relativeTimeFormat`, whose moments ("in 6 hours") name no day of a month; and a date written
 * as a machine reads it (`toISOString`), which no reader is shown. Read in every hand-written
 * module of the packages and of the examples; a suite builds the date it expects as it likes, and
 * a generated module is its generator's to write.
 */

const ROOT = join(import.meta.dirname, "..", "..", "..");

/** The module every date is written through. */
const DATES_HOME = "packages/elements/src/i18n/rules/dates.ts";

/**
 * The modules that build a date formatter outside the home, each with the reason it does. Every
 * entry is held to still doing so.
 */
const EXCUSED = {
  "packages/elements/src/profile/rules/intl.ts":
    "The bounded cache itself: the one place an `Intl.DateTimeFormat` and an " +
    "`Intl.RelativeTimeFormat` are constructed, which the home writes through.",
  "packages/studio/src/seams/rules/formatters.ts":
    "`dateTimePattern` reads the locale's numeric field pattern (`DD/MM/YYYY HH:mm`) off " +
    "`formatToParts` of a reference instant: a pattern a date field is typed in, never a date " +
    "a reader is shown. Its `formatDateTime` writes through the home.",
};

/** How long the walk over the tree may take: it parses every module in scope. */
const DATES_SCAN_TIMEOUT_MS = 60_000;

/** Every hand-written TypeScript module under a directory, which may not exist. */
const sources = (dir, acc = []) => {
  if (!existsSync(dir)) {
    return acc;
  }

  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist") {
      continue;
    }

    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      sources(full, acc);
    } else if (
      /\.tsx?$/.test(entry.name) &&
      !/\.d\.ts$|\.(?:spec|test)\.tsx?$|\.gen\.ts$/.test(entry.name)
    ) {
      acc.push(full);
    }
  }

  return acc;
};

/** The modules the gate reads: every package's sources and every example's. */
const scope = () =>
  ["packages", "examples"].flatMap((tree) =>
    readdirSync(join(ROOT, tree))
      .map((name) => join(ROOT, tree, name))
      .filter((dir) => statSync(dir).isDirectory())
      .flatMap((dir) => sources(join(dir, "src"))),
  );

/** The `Intl` constructors that write a date, or a moment relative to now. */
const intlFormatters = new Set(["DateTimeFormat", "RelativeTimeFormat"]);

/** The methods that write a date in the runtime's own words. */
const dateMethods = new Set([
  "toDateString",
  "toLocaleDateString",
  "toLocaleString",
  "toLocaleTimeString",
  "toTimeString",
  "toUTCString",
]);

/** isDayjs tells whether a module specifier names dayjs or one of its plugins and locales. */
const isDayjs = (specifier) => specifier === "dayjs" || specifier.startsWith("dayjs/");

/** isIntl tells whether an expression is the `Intl` namespace, bare or off `globalThis`. */
const isIntl = (node) =>
  (ts.isIdentifier(node) && node.text === "Intl") ||
  (ts.isPropertyAccessExpression(node) && node.name.text === "Intl");

/** isProbe tells whether all a constructed formatter is asked is its `resolvedOptions()`. */
const isProbe = (node) =>
  ts.isPropertyAccessExpression(node.parent) && node.parent.name.text === "resolvedOptions";

/** formattersIn lists where a module writes a date outside the home, as `<line>: <text>`. */
const formattersIn = (path, text) => {
  const source = parseModule(path, text);
  const found = [];

  const visit = (node) => {
    if (ts.isNewExpression(node) || ts.isCallExpression(node)) {
      const callee = node.expression;
      const intl =
        ts.isPropertyAccessExpression(callee) &&
        intlFormatters.has(callee.name.text) &&
        isIntl(callee.expression) &&
        !isProbe(node);
      const cached =
        ts.isCallExpression(node) &&
        ((ts.isIdentifier(callee) && callee.text === "dateTimeFormat") ||
          (ts.isPropertyAccessExpression(callee) && callee.name.text === "dateTimeFormat"));
      const method =
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(callee) &&
        dateMethods.has(callee.name.text);
      const dynamicDayjs =
        ts.isCallExpression(node) &&
        callee.kind === ts.SyntaxKind.ImportKeyword &&
        node.arguments[0] !== undefined &&
        ts.isStringLiteralLike(node.arguments[0]) &&
        isDayjs(node.arguments[0].text);

      if (intl || cached || method || dynamicDayjs) {
        found.push(writtenAt(source, node));
      }
    }

    if (
      ts.isImportDeclaration(node) &&
      ts.isStringLiteralLike(node.moduleSpecifier) &&
      isDayjs(node.moduleSpecifier.text)
    ) {
      found.push(writtenAt(source, node));
    }

    ts.forEachChild(node, visit);
  };

  visit(source);

  return found;
};

/** writers maps each module in scope that writes a date to where it does. */
const writers = () =>
  new Map(
    scope()
      .map((file) => [file.slice(ROOT.length + 1), formattersIn(file, readFileSync(file, "utf8"))])
      .filter(([, found]) => found.length > 0),
  );

it(
  "writes every date through the home, but for the modules excused with their reason",
  () => {
    const found = writers();
    const { stale, unlisted } = judgeWriters(found, DATES_HOME, EXCUSED);

    // The floor: a walk that found nothing satisfies the rule over every module.
    expect(scope().length).toBeGreaterThan(400);
    expect(found.has(DATES_HOME), "the home writes its dates through the cache").toBe(true);
    expect(
      unlisted,
      'a date written outside the home reads "1 janv." where the family writes "1er janv.". ' +
        "Write it with formatDate or formatDateRange of @mountaya/elements/i18n, or excuse " +
        "the module above with the reason it cannot.",
    ).toEqual([]);
    expect(stale, "an excused module that no longer builds a date formatter").toEqual([]);
  },
  DATES_SCAN_TIMEOUT_MS,
);

it("finds a formatter however it is written, and nothing that only names or probes one", () => {
  for (const positive of [
    'new Intl.DateTimeFormat("fr", { dateStyle: "medium" }).format(date);',
    'Intl.DateTimeFormat("fr").format(date);',
    'new globalThis.Intl.RelativeTimeFormat("fr").format(-1, "day");',
    'dateTimeFormat("fr", { dateStyle: "medium" })?.format(date);',
    'date.toLocaleDateString("fr");',
    "new Date(at).toLocaleString();",
    'import dayjs from "dayjs";',
    'await import("dayjs/locale/fr");',
  ]) {
    expect(formattersIn("probe.ts", positive), positive).toHaveLength(1);
  }

  for (const negative of [
    "const options: Intl.DateTimeFormatOptions = {};",
    "const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;",
    "// new Intl.DateTimeFormat(locale)",
    'const code = "new Intl.DateTimeFormat(locale)";',
    'formatDate("fr", date, { dateStyle: "medium" });',
    "date.toISOString();",
    'relativeTimeFormat("fr").format(-1, "day");',
  ]) {
    expect(formattersIn("probe.ts", negative), negative).toEqual([]);
  }
});
