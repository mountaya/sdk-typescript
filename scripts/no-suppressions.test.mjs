import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, extname, join } from "node:path";

import ts from "@typescript/typescript6";
import { afterAll, expect, test } from "vitest";

import {
  authoredFiles,
  lineIndex,
  MODULE_EXTENSIONS,
  parseModule,
  readText,
} from "./lib/proseSources.mjs";

/**
 * No type suppressions, except the ones named here with the reason they cannot be written any
 * other way.
 *
 * `AGENTS.md` has forbidden all three of them since it was written, tests included, and
 * **nothing enforced the third**: Biome rewrites a `ts-ignore` into an expect-error and has no
 * opinion at all about the latter, so a suppression added to a test file passed every gate in
 * the repository. There were twelve. A law nobody can run is a law that is true until somebody
 * is in a hurry.
 *
 * (The directives are named without their `@` throughout these comments. Biome's autofix for
 * `ts-ignore` does not read a comment as prose, and it rewrote this paragraph into a sentence
 * claiming the opposite of what it says the first time it was written with them.)
 *
 * **The suppressions the law is really about are the blanket ones.** `ts-ignore` and
 * `ts-nocheck` hide every error on a line or in a file, including the ones nobody was aiming
 * at, and no argument makes one of those specific. They are refused outright and have no
 * exemption list to be added to.
 *
 * An expect-error is different in one way that matters: it fails when the line STOPS erroring,
 * so it is a two-way assertion rather than a mute button. That is what makes it
 * tempting in a test whose subject is "this must not compile" — and it is still the wrong tool
 * for nearly all of them, because it says only that SOMETHING on the next line failed. A
 * conditional-type probe says which claim is false:
 *
 *     const refuted = <T extends false>(_probe: T): void => {};
 *     refuted<"getItinerry" extends OperationIdOf<"rest"> ? true : false>(false);
 *
 * Eleven of the twelve converted to that shape, and each one got sharper: a suppressed line
 * also stops compiling when the function under it is renamed, and a probe does not.
 *
 * The twelfth is a rule a probe cannot see: excess-property checking applies to a fresh object
 * literal at an assignment, and `extends` is structural. It takes no suppression either. Its
 * suite compiles the statements through the compiler API and asserts each diagnostic's code and
 * the text it underlines, as `packages/elements-react/src/rules/elementStyle.test.ts` does, so
 * {@link EXEMPT} holds no entry.
 */

/**
 * The files allowed one expect-error suppression, and the reason a probe cannot replace it.
 *
 * An entry is a claim that a conditional type provably cannot express the rule — not that
 * rewriting it would be inconvenient. The count is exact, so a second suppression in an exempt
 * file fails this gate as loudly as a first one in any other.
 */
const EXEMPT = [];

const ROOT = join(import.meta.dirname, "..");

/**
 * Every hand-written module under `root` a suppression could hide in, as repository-relative
 * paths. The walk is the one the prose gates share, so `tests/`, a configuration file at the root
 * and a directory added tomorrow are read with the packages. Generated files and build output are
 * outside it.
 */
const modulesUnder = (root) =>
  authoredFiles(root).filter((path) => MODULE_EXTENSIONS.has(extname(path)));

/**
 * The suppressions the compiler reads in one module, each with its 1-based line.
 *
 * The answer is the parser's own record and no pattern over the text, so a directive counts
 * exactly where the compiler honours it: at the head of a line comment wherever that comment sits
 * on its line, on the last line of a block comment (the one form JSX braces take), and as the
 * whole-file pragma in a line comment above the first statement. A directive named in the middle
 * of a docblock, in a string or in JSX text suppresses nothing and is not counted, so the header
 * of this file and the argument for probes in `useStudioDispatch.test.tsx` stay prose.
 */
const suppressionsIn = (path, text) => {
  const source = parseModule(path, text);
  const lineOf = lineIndex(text);

  return [
    ...(source.commentDirectives ?? []).map(({ range, type }) => ({
      directive: type === ts.CommentDirectiveType.ExpectError ? "expect-error" : "ignore",
      line: lineOf(range.pos),
    })),
    ...[source.pragmas.get("ts-nocheck") ?? []]
      .flat()
      .map(({ range }) => ({ directive: "nocheck", line: lineOf(range.pos) })),
  ].sort((left, right) => left.line - right.line);
};

/** Every suppression in the modules under `root`, by file and line, in the order of the walk. */
const suppressionsUnder = (root) =>
  modulesUnder(root).flatMap((file) => {
    const text = readText(root, file);

    return text === null ? [] : suppressionsIn(file, text).map((entry) => ({ ...entry, file }));
  });

/**
 * The codes of the semantic diagnostics the compiler reports for one planted module, compiled
 * alone and with no library. What a directive suppresses is read from here, so the control below
 * holds {@link suppressionsIn} to the compiler and not to a reading of its scanner.
 */
const diagnosticCodes = (name, text) => {
  const options = {
    jsx: ts.JsxEmit.Preserve,
    module: ts.ModuleKind.ESNext,
    noEmit: true,
    // A planted element names no JSX namespace, which is an error of its own when implicit.
    noImplicitAny: false,
    noLib: true,
    target: ts.ScriptTarget.ESNext,
    types: [],
  };
  const source = ts.createSourceFile(name, text, ts.ScriptTarget.ESNext, true);
  const host = ts.createCompilerHost(options);
  host.fileExists = (file) => file === name;
  host.getSourceFile = (file) => (file === name ? source : undefined);
  host.readFile = (file) => (file === name ? text : undefined);

  return ts
    .createProgram([name], options, host)
    .getSemanticDiagnostics(source)
    .map(({ code }) => code);
};

/** TS2322, a number assigned to a string: the error each planted module holds outside JSX. */
const NOT_ASSIGNABLE = 2322;

/** TS2339, a property its object does not declare: the error the planted JSX holds. */
const NO_SUCH_PROPERTY = 2339;

/**
 * The placements the compiler honours, each as a module that holds one error under one directive.
 * `line` is the directive's and `error` the code the module reports once the directive is taken out.
 */
const HONOURED = [
  {
    directive: "expect-error",
    error: NOT_ASSIGNABLE,
    file: "planted.ts",
    line: 1,
    lines: ["// @ts-expect-error", "export const wrong: string = 2;"],
    placement: "a line comment at the head of its line",
  },
  {
    directive: "expect-error",
    error: NOT_ASSIGNABLE,
    file: "planted.ts",
    line: 1,
    lines: ["export const right = 1; // @ts-expect-error", "export const wrong: string = 2;"],
    placement: "a line comment after code on its line",
  },
  {
    directive: "expect-error",
    error: NO_SUCH_PROPERTY,
    file: "planted.tsx",
    line: 4,
    lines: [
      "declare const held: { yes: number };",
      "export const rendered = (",
      "  <div>",
      "    {/* @ts-expect-error */}",
      "    {held.nope}",
      "  </div>",
      ");",
    ],
    placement: "a block comment in JSX braces",
  },
  {
    directive: "ignore",
    error: NOT_ASSIGNABLE,
    file: "planted.ts",
    line: 3,
    lines: [
      "/*",
      " * The reason somebody gave.",
      " * @ts-ignore */",
      "export const wrong: string = 2;",
    ],
    placement: "the last line of a block comment",
  },
  {
    directive: "ignore",
    error: NOT_ASSIGNABLE,
    file: "planted.mts",
    line: 2,
    lines: ["export const right = 1;", "/// @ts-ignore", "export const wrong: string = 2;"],
    placement: "a line comment that opens on three slashes",
  },
  {
    directive: "nocheck",
    error: NOT_ASSIGNABLE,
    file: "planted.ts",
    line: 1,
    lines: ["// @ts-nocheck", "export const wrong: string = 2;"],
    placement: "the whole-file pragma above the first statement",
  },
];

/**
 * The places a directive is named and suppresses nothing, each as a module whose error the
 * compiler still reports.
 */
const NOT_HONOURED = [
  {
    error: NOT_ASSIGNABLE,
    file: "planted.ts",
    lines: [
      "/**",
      " * Written as probes rather than `@ts-expect-error`, for the reason the gate gives.",
      " */",
      "export const wrong: string = 2;",
    ],
    placement: "the middle of a docblock",
  },
  {
    error: NOT_ASSIGNABLE,
    file: "planted.ts",
    lines: ['export const named = "// @ts-ignore";', "export const wrong: string = 2;"],
    placement: "a string",
  },
  {
    error: NOT_ASSIGNABLE,
    file: "planted.ts",
    lines: [
      "export const named = `",
      "// @ts-expect-error",
      "`;",
      "export const wrong: string = 2;",
    ],
    placement: "a line of a template",
  },
  {
    error: NO_SUCH_PROPERTY,
    file: "planted.tsx",
    lines: [
      "declare const held: { yes: number };",
      "export const rendered = (",
      "  <div>",
      "    // @ts-expect-error",
      "    {held.nope}",
      "  </div>",
      ");",
    ],
    placement: "JSX text",
  },
  {
    error: NOT_ASSIGNABLE,
    file: "planted.ts",
    lines: ["export const right = 1;", "// @ts-nocheck", "export const wrong: string = 2;"],
    placement: "the whole-file pragma under the first statement",
  },
  {
    error: NOT_ASSIGNABLE,
    file: "planted.ts",
    lines: ["/* @ts-nocheck */", "export const wrong: string = 2;"],
    placement: "the whole-file pragma in a block comment",
  },
];

/** The planted trees of this suite, removed when it ends. */
const planted = [];

afterAll(() => {
  for (const directory of planted) {
    rmSync(directory, { force: true, recursive: true });
  }
});

/** A temporary repository holding `files`, a map of relative path to text. */
const plant = (files) => {
  const root = mkdtempSync(join(tmpdir(), "no-suppressions-"));
  planted.push(root);

  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }

  return root;
};

test.each(HONOURED)(
  "reads a directive in $placement, where the compiler honours it",
  ({ directive, error, file, line, lines }) => {
    const text = `${lines.join("\n")}\n`;

    // The compiler's half first: the module reports its error bare and nothing under the directive,
    // so the placement is one the gate has to read.
    expect(diagnosticCodes(file, text.replace("@ts-", "ts-"))).toEqual([error]);
    expect(diagnosticCodes(file, text)).toEqual([]);

    expect(suppressionsIn(file, text)).toEqual([{ directive, line }]);
  },
);

test.each(NOT_HONOURED)(
  "reads no directive in $placement, where the compiler honours none",
  ({ error, file, lines }) => {
    const text = `${lines.join("\n")}\n`;

    expect(diagnosticCodes(file, text)).toEqual([error]);
    expect(suppressionsIn(file, text)).toEqual([]);
  },
);

test("walks the suites under tests/ and the root's own modules, and no generated or built file", () => {
  const root = plant({
    "package.json": JSON.stringify({ workspaces: ["packages/*"] }),
    "packages/planted/dist/built.ts": "// @ts-ignore\nexport const wrong: string = 2;\n",
    "packages/planted/src/after.ts":
      "export const right = 1; // @ts-expect-error\nexport const wrong: string = 2;\n",
    "packages/planted/src/wire.gen.ts": "// @ts-nocheck\nexport const wrong: string = 2;\n",
    "tests/consumer/planted.test.tsx":
      "declare const held: { yes: number };\nexport const rendered = (\n  <div>\n" +
      "    {/* @ts-expect-error */}\n    {held.nope}\n  </div>\n);\n",
    "vitest.config.mts": "// @ts-nocheck\nexport const wrong: string = 2;\n",
  });

  expect(
    suppressionsUnder(root).map(({ directive, file, line }) => `${file}:${line} @ts-${directive}`),
  ).toEqual([
    "packages/planted/src/after.ts:1 @ts-expect-error",
    "tests/consumer/planted.test.tsx:4 @ts-expect-error",
    "vitest.config.mts:1 @ts-nocheck",
  ]);
});

const files = modulesUnder(ROOT);
const found = suppressionsUnder(ROOT);

test("nothing mutes the type checker wholesale", () => {
  // `ts-ignore` and `ts-nocheck` hide errors they were never aimed at, and unlike an
  // expect-error they do not fail when the problem goes away — so one left behind after a fix
  // goes on suppressing whatever lands on that line next.
  const blanket = found.filter((entry) => entry.directive !== "expect-error");

  expect(
    blanket.map(({ directive, file, line }) => `${file}:${line} @ts-${directive}`),
    "@ts-ignore and @ts-nocheck have no exemption list",
  ).toEqual([]);
});

test("every @ts-expect-error is one a conditional-type probe cannot replace", () => {
  const byFile = new Map();
  for (const entry of found.filter(({ directive }) => directive === "expect-error")) {
    byFile.set(entry.file, (byFile.get(entry.file) ?? 0) + 1);
  }

  const allowed = new Map(EXEMPT.map(({ count, file }) => [file, count]));

  // Both directions, because each catches a different way the list rots. An unexempt
  // suppression is the new one somebody added; an exemption naming a file that no longer has
  // one is a licence nobody revoked, and the next suppression in that file inherits it.
  for (const [file, count] of byFile) {
    expect(
      allowed.get(file) ?? 0,
      `${file} carries ${count} expect-error suppression(s) and is not exempt for them: write it as a conditional-type probe, or add an entry to EXEMPT saying why a probe cannot express the rule`,
    ).toBe(count);
  }

  for (const [file, count] of allowed) {
    expect(byFile.get(file) ?? 0, `${file} is exempt for ${count} and carries none`).toBe(count);
  }
});

test("every exemption carries an argument rather than a label", () => {
  // The friction is the point, and it is the same one `lint-naming.mjs` applies to its own
  // exemptions: a one-word reason is a list that grows, and a paragraph is one somebody has to
  // mean. A sentence long enough to state which rule a probe cannot see is long enough that
  // adding an entry costs more than fixing the test.
  for (const { file, why } of EXEMPT) {
    expect(why.length, `${file} needs a reason, not a label`).toBeGreaterThan(80);
  }

  console.log(
    `no-suppressions: ${files.length} files checked, ${EXEMPT.length} exempt for ${EXEMPT.reduce((total, { count }) => total + count, 0)} expect-error suppression(s).`,
  );
});
