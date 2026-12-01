import { dirname, join } from "node:path";

import ts from "@typescript/typescript6";
import type { CSSProperties } from "react";
import { beforeAll, describe, expect, test } from "vite-plus/test";

import { type ElementStyle, elementStyle } from "./elementStyle.js";

/**
 * These are TYPE assertions, and tsc is what runs them: `npm run lint` is the gate, not
 * `npm run test`. Vitest is here so the file is compiled as part of the test program and the
 * expectations below fail loudly if it ever stops being collected at all.
 *
 * Most of them are written as conditional-type probes, which is what this repository asks for
 * instead of a suppression: a suppression says only that SOMETHING on the next line fails to
 * compile, where a probe names the claim and fails when the claim stops being true.
 *
 * **One of them cannot be,** and it is held by the compiler itself. A custom property outside
 * the namespace is refused by excess-property checking on a fresh object literal, which no
 * conditional type can observe: `extends` is structural, and a structural comparison is exactly
 * the thing excess-property checking exists to be stricter than. {@link judgementsOf} compiles
 * the assignment as a consumer writes it and reads the diagnostic, its code and the text it
 * underlines, so the rule is asserted with no suppression: a directive says only that something
 * on the next line failed, and goes on passing when the line fails for another reason.
 *
 * Every binding below holds a real value rather than a `declare`. An ambient declaration would
 * be erased and the module would throw on its first line, which is the same failure as the type
 * gate being deleted and reads nothing like it.
 */

/** Refuses anything but `false`, so a probe that stopped being false fails to compile. */
const refuted = <T extends false>(_probe: T): void => {};

/** Requires `true`, so a positive control cannot go vacuous. */
const held = <T extends true>(_probe: T): void => {};

/** Every element takes this shape, so widening it must not narrow what a consumer may pass. */
const plain: CSSProperties = { color: "red" };

/** A `CSSProperties` variable, not a fresh literal, still fits the widened prop. */
const fromPlain: ElementStyle = plain;

/** And the widened value still fits React's own `style`, which is where it ends up. */
const toReact: CSSProperties = fromPlain;

/** The seam the README documents, with no cast. */
const themed: ElementStyle = { "--mtya-accent": "#e9501e", backgroundColor: "white" };

// The positive control first. Both probes below are `extends` tests, and a type that admitted
// everything would refute nothing while reading exactly like a gate that worked.
held<CSSProperties extends ElementStyle ? true : false>(true);
held<{ "--mtya-accent": string } extends ElementStyle ? true : false>(true);

// Ordinary checking survives the widening: a length is not a number, and admitting the custom
// properties must not open that up.
refuted<{ backgroundColor: 12 } extends ElementStyle ? true : false>(false);

// A `--mtya-` property still has to hold a string, because CSS never coerces one:
// `--mtya-control-size: 32` parses as invalid and silently does nothing.
refuted<{ "--mtya-control-size": 32 } extends ElementStyle ? true : false>(false);

test("the widened style keeps a custom property beside an ordinary one", () => {
  // The runtime half is thin on purpose: what matters is that this file is in the program at
  // all, since that is what makes the declarations above load-bearing rather than dead text. A
  // key spelled `--mtya-accent` is also what React forwards verbatim to the DOM, where an
  // ordinary camelCase property would have been hyphenated on the way.
  expect(Object.keys(themed).sort()).toEqual(["--mtya-accent", "backgroundColor"]);
  expect([fromPlain, toReact]).toHaveLength(2);
});

test("elementStyle answers the style it is handed, the object itself", () => {
  // The function is the type check and nothing else: what reaches the element is what was
  // written, custom properties included.
  const written: ElementStyle = { "--mtya-x": "12", color: "red" };

  expect(elementStyle(written)).toBe(written);
});

/** TS2353: an object literal names a member the type it is checked against does not declare. */
const SURPLUS_MEMBER = 2353;

/** The module each judged statement is written in: beside this suite, importing what it imports. */
const PRELUDE = [
  'import type { CSSProperties } from "react";',
  'import { type ElementStyle, elementStyle } from "./elementStyle.js";',
];

/** What the compiler says of one statement: a diagnostic's code, and the text it underlines. */
interface Judgement {
  readonly at: string;
  readonly code: number;
}

/**
 * judgementsOf type-checks `statements`, one a line, as a module beside this suite, under the
 * options the package's suites are checked with, and answers what the compiler says of each.
 *
 * @throws For a diagnostic outside the statements, which is a defect in {@link PRELUDE}, and for
 *   a configuration that cannot be read.
 */
const judgementsOf = (statements: readonly string[]): ReadonlyArray<readonly Judgement[]> => {
  const configPath = join(import.meta.dirname, "../../tsconfig.test.json");
  const { config, error } = ts.readConfigFile(configPath, ts.sys.readFile);
  if (error !== undefined) {
    throw new Error(ts.flattenDiagnosticMessageText(error.messageText, "\n"));
  }

  const { options } = ts.parseJsonConfigFileContent(config, ts.sys, dirname(configPath));
  const path = join(import.meta.dirname, "elementStyle.judged.ts");
  const text = [...PRELUDE, ...statements].join("\n");

  // The module exists nowhere but here: the host answers for it, and reads every other file
  // from disk.
  const host = ts.createCompilerHost(options);
  const { fileExists, readFile } = host;
  host.fileExists = (file) => file === path || fileExists(file);
  host.readFile = (file) => (file === path ? text : readFile(file));

  const program = ts.createProgram({ host, options, rootNames: [path] });
  const module = program.getSourceFile(path);
  if (module === undefined) {
    throw new Error("the judged module was not read");
  }

  const judgements: Judgement[][] = statements.map(() => []);
  for (const diagnostic of [
    ...program.getSyntacticDiagnostics(module),
    ...program.getSemanticDiagnostics(module),
  ]) {
    const start = diagnostic.start ?? 0;
    const statement = judgements[module.getLineAndCharacterOfPosition(start).line - PRELUDE.length];
    if (statement === undefined) {
      throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"));
    }

    statement.push({
      at: text.slice(start, start + (diagnostic.length ?? 0)),
      code: diagnostic.code,
    });
  }

  return judgements;
};

describe("a style written as a literal, as the compiler reads it", () => {
  /** An assignment a consumer must not get past the compiler, and the member it is refused at. */
  const refused = [
    [
      "a custom property outside the namespace",
      'export const foreign: ElementStyle = { "--brand-accent": "#e9501e" };',
      '"--brand-accent"',
    ],
    [
      "a foreign custom property beside one of the namespace's own",
      'export const mixed: ElementStyle = { "--mtya-accent": "#e9501e", "--brand-accent": "red" };',
      '"--brand-accent"',
    ],
    [
      "a custom property outside the namespace, written through elementStyle",
      'export const called = elementStyle({ "--mtya-x": "12", "--brand-x": "12" });',
      '"--brand-x"',
    ],
  ] as const;

  /** An assignment that compiles. */
  const accepted = [
    [
      "the documented seam, a namespace property beside an ordinary one",
      'export const themed: ElementStyle = { "--mtya-accent": "#e9501e", backgroundColor: "white" };',
    ],
    [
      "a foreign custom property under the cast its author takes responsibility with",
      'export const cast = { "--brand-accent": "#e9501e" } as ElementStyle;',
    ],
    [
      "a style held in a variable of React's own type",
      "export const plain: CSSProperties = {}; export const held: ElementStyle = plain;",
    ],
    [
      "a namespace property written through elementStyle, as a style React's own type takes",
      'export const placed: CSSProperties = elementStyle({ "--mtya-x": "12", color: "red" });',
    ],
  ] as const;

  let judgements: ReadonlyArray<readonly Judgement[]> = [];

  // One program for every statement: building it reads React's declarations, which is the cost.
  beforeAll(() => {
    judgements = judgementsOf([
      ...refused.map(([, statement]) => statement),
      ...accepted.map(([, statement]) => statement),
    ]);
  }, 60_000);

  test.each(refused.map(([title, , member], index) => [title, member, index] as const))(
    "refuses %s",
    (_title, member, index) => {
      // This package types its OWN properties and has no opinion about others. The refusal is
      // the surplus member itself, underlined, and nothing else on the line.
      expect(judgements[index]).toEqual([{ at: member, code: SURPLUS_MEMBER }]);
    },
  );

  test.each(accepted.map(([title], index) => [title, refused.length + index] as const))(
    "accepts %s",
    (_title, index) => {
      expect(judgements[index]).toEqual([]);
    },
  );
});
