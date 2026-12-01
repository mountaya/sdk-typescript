import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import ts from "@typescript/typescript6";
import { expect, test } from "vite-plus/test";

import { toolErrorCodeSchema } from "./types.js";

/**
 * Every refusal this package can produce, held to saying more than what went wrong in English.
 *
 * A handler's `error` string is machine narration: it is written for a model and a log, in the
 * one language this package has, and no surface may render it. So a refusal's ONLY route to a
 * reader is its `code`: the surface resolves that against `StudioStrings.failure`, in the
 * reader's language. A refusal with no code reaches a user as `failure.generic`: "Something went
 * wrong. Please try again." True, and useless.
 *
 * That makes the code-less refusals a real, countable debt rather than a style preference, which
 * is why this file counts them. The number may only go DOWN, and it is held topic by topic
 * ({@link uncodedCeilings}): each topic directory has a ceiling, and a topic the record does not
 * name holds none. One ceiling for the package would let a new code-less refusal in one topic
 * stand behind a classification in another. An equality would fail this file for every change
 * that classifies a refusal under its own topic, and so make the bus's suite an edit of every
 * such change. A ceiling above its topic's count is slack a new refusal there could take, so the
 * count line prints the slack on every run and the ceiling is lowered when one shows.
 *
 * Classifying one is usually a one-word edit, and the guard's whole value is that the word is a
 * DECISION: `not-found` and `invalid-input` say different things to a reader and to a model, and
 * neither is "internal".
 */

const SRC = join(import.meta.dirname, "..", "..");

const sourceFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      return sourceFiles(full);
    }

    return /\.ts$/.test(entry) && !/\.test\.ts$/.test(entry) ? [full] : [];
  });

/** The refusals one module writes out, each by where it stands. */
interface Refusals {
  /** The refusals that carry a `code` member, as `path:line`. */
  readonly classified: string[];
  /** Every code a refusal names with a string literal. */
  readonly codes: string[];
  /** The refusals that carry no `code` member, as `path:line`. */
  readonly unclassified: string[];
}

/**
 * Every refusal one module writes out: an object literal whose `ok` member is `false`, split by
 * whether it carries a `code`.
 *
 * Read off the compiler's nodes rather than off the text, because the question is which values
 * the SOURCE constructs. A type that declares the refusal arm and a doc comment that writes the
 * shape in braces construct nothing, and a pattern over the text counts both while it misses
 * every refusal whose message is a template, since a pattern cannot pair the braces inside one.
 * A `code` written as a shorthand member is a classification like any other: the refusal carries
 * whatever the variable holds.
 *
 * A literal with neither a `code` nor an `error` is not a refusal. `error` is the one member the
 * refusal arm requires, and the shape without it is the bus's dispatch event, which reports a
 * refusal under `errorCode`. A spread may carry either member, so a literal that spreads is
 * counted as written: uncoded unless it names a `code` itself.
 */
const refusalsIn = (path: string, text: string): Refusals => {
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.ESNext, true);
  const classified: string[] = [];
  const codes: string[] = [];
  const unclassified: string[] = [];

  /** The value a member holds, with an `as` or a `satisfies` taken off it. */
  const unwrapped = (expression: ts.Expression): ts.Expression => {
    let value = expression;
    while (
      ts.isAsExpression(value) ||
      ts.isSatisfiesExpression(value) ||
      ts.isParenthesizedExpression(value)
    ) {
      value = value.expression;
    }

    return value;
  };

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
        unwrapped(ok.initializer).kind === ts.SyntaxKind.FalseKeyword
      ) {
        const code = member("code");
        const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));

        if (code !== undefined) {
          classified.push(`${path}:${line + 1}`);
        } else if (member("error") !== undefined || node.properties.some(ts.isSpreadAssignment)) {
          unclassified.push(`${path}:${line + 1}`);
        }

        if (code !== undefined && ts.isPropertyAssignment(code)) {
          const named = unwrapped(code.initializer);
          if (ts.isStringLiteralLike(named)) {
            codes.push(named.text);
          }
        }
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(source);

  return { classified, codes, unclassified };
};

/** Every refusal the package writes out, over every shipped module. */
const failures = (): Refusals => {
  const found: Refusals = { classified: [], codes: [], unclassified: [] };

  for (const file of sourceFiles(SRC)) {
    const { classified, codes, unclassified } = refusalsIn(
      file.slice(SRC.length),
      readFileSync(file, "utf8"),
    );
    found.classified.push(...classified);
    found.codes.push(...codes);
    found.unclassified.push(...unclassified);
  }

  return found;
};

/**
 * How many refusals with no code each topic directory may still hold. A topic absent from the
 * record holds none, and an entry only shrinks: classifying a refusal lowers its topic's entry,
 * and the entry leaves with its last one.
 */
const uncodedCeilings: Readonly<Record<string, number>> = {};

/** The topic directory a `path:line` under `src/` stands in, or the file's name at the root. */
const topicOf = (place: string): string =>
  place.replace(/:\d+$/, "").split("/").filter(Boolean)[0] ?? "";

/** How many of the places stand in each topic. */
const countByTopic = (places: readonly string[]): Record<string, number> => {
  const counts: Record<string, number> = {};
  for (const place of places) {
    const topic = topicOf(place);
    counts[topic] = (counts[topic] ?? 0) + 1;
  }

  return counts;
};

/** A topic whose refusals with no code are not what its ceiling allows. */
interface CeilingReading {
  readonly allowed: number;
  readonly count: number;
  readonly topic: string;
}

/**
 * The counts read against the ceilings: each topic that holds more refusals with no code than
 * its ceiling allows (`over`), and each ceiling above what its topic holds (`slack`), both by
 * topic name.
 */
const readAgainstCeilings = (
  counts: Readonly<Record<string, number>>,
  ceilings: Readonly<Record<string, number>>,
): { readonly over: CeilingReading[]; readonly slack: CeilingReading[] } => {
  const topics = [...new Set([...Object.keys(counts), ...Object.keys(ceilings)])].sort();
  const readings = topics.map((topic) => ({
    allowed: ceilings[topic] ?? 0,
    count: counts[topic] ?? 0,
    topic,
  }));

  return {
    over: readings.filter(({ allowed, count }) => count > allowed),
    slack: readings.filter(({ allowed, count }) => count < allowed),
  };
};

test("a refusal is an object literal the source constructs, not a type or a sentence", () => {
  const { classified, codes, unclassified } = refusalsIn(
    "/probe.ts",
    [
      "/**",
      " * A refusal is `{ ok: false, error }`, and a handler returns one.",
      " */",
      "export type Refusal = { error: string; ok: false };",
      'export const refuse = () => ({ error: "nope", ok: false });',
      'export const coded = (code: string) => ({ code, error: "nope", ok: false });',
      "export const found = () => ({",
      '  code: "not-found",',
      "  detail: { id: 1 },",
      '  error: "nope",',
      "  ok: false as const,",
      "});",
      "export const fine = () => ({ ok: true, value: { ok: false } });",
      'export const event = () => ({ errorCode: "internal", name: "probe", ok: false });',
      "export const carried = (failure: object) => ({ ...failure, ok: false });",
    ].join("\n"),
  );

  expect(unclassified).toEqual(["/probe.ts:5", "/probe.ts:15"]);
  expect(classified).toEqual(["/probe.ts:6", "/probe.ts:7"]);
  expect(codes).toEqual(["not-found"]);
});

test("a topic over its ceiling is reported, a ceiling above its topic is slack, and neither hides the other", () => {
  // The planted control. One refusal classified in `zones` and one written with no code in
  // `layers` leave the package's total where it was, which is the pair a single ceiling hides.
  const { over, slack } = readAgainstCeilings({ layers: 1, video: 2 }, { video: 2, zones: 1 });

  expect(over).toEqual([{ allowed: 0, count: 1, topic: "layers" }]);
  expect(slack).toEqual([{ allowed: 1, count: 0, topic: "zones" }]);
  expect(
    countByTopic(["/zones/handlers/zones.ts:12", "/zones/rules/zone.ts:4", "/bus.ts:1"]),
  ).toEqual({ "bus.ts": 1, zones: 2 });
});

test("the refusals that carry no code are a debt that only shrinks, topic by topic", () => {
  const { classified, unclassified } = failures();

  // The control: a scan that matched nothing would report zero unclassified refusals and pass
  // this file at full strength forever.
  expect(classified.length).toBeGreaterThan(100);

  const { over, slack } = readAgainstCeilings(countByTopic(unclassified), uncodedCeilings);

  expect(
    over,
    `Classify the new refusal with a ToolErrorCode. A topic's ceiling is never raised: a refusal that cannot be classified is explained beside its entry in uncodedCeilings.\n${unclassified.join("\n")}`,
  ).toEqual([]);

  // Printed on every run, green or red, as every gate prints its count. The slack is what a
  // classification left above its topic's count: lower each entry it names.
  const allowed = Object.values(uncodedCeilings).reduce((sum, ceiling) => sum + ceiling, 0);
  const slackNote = slack.map(
    ({ allowed: ceiling, count, topic }) => `${topic} ${count} of ${ceiling}`,
  );
  console.log(
    `failure-codes: ${classified.length + unclassified.length} checked, ${unclassified.length} exempt of ${allowed} allowed` +
      (slackNote.length > 0 ? ` (slack: ${slackNote.join(", ")})` : ""),
  );
});

test("every code a refusal names is a code the vocabulary carries", () => {
  // A typo in a hand-written code is invisible at runtime (the object still has a `code` key,
  // the surface looks it up, and renders nothing), so it is caught here instead. Scoped to the
  // `ok: false` literals rather than to every `code:` in the tree, because this package holds a
  // second code vocabulary, the studio's own alerts, and the two are deliberately disjoint.
  const vocabulary = new Set<string>(toolErrorCodeSchema.options);
  const used = new Set(failures().codes);

  expect(used.size).toBeGreaterThan(5);
  expect([...used].filter((code) => !vocabulary.has(code)).sort()).toEqual([]);
});
