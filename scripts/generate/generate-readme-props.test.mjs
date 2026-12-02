import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { expect, test } from "vite-plus/test";

/**
 * What `generate-readme-props.mjs` does with a package it has never been told about.
 *
 * Logging "nothing to document in this package" and exiting zero is the failure this rule
 * exists to make impossible, and the cost of it is concrete: `MountayaStudioProps` (the seams
 * a consumer of the studio actually configures, `transformRequest` among them) is exactly the
 * kind of surface that goes untabled while the gate that would say so says the opposite. A
 * skipped package and a forgotten package produce the same output, which is the one property a
 * gate cannot have.
 *
 * So absence is a refusal, and the refusal has to be REACHABLE: `packaging.test.mjs` holds
 * every package's lint to running this script, and what is asserted here is the verdict it gives
 * when it runs somewhere it has no answer for. The suite in `generate-readme-exports.test.mjs` is
 * this file's twin, for the generator one level coarser.
 *
 * The last case runs the other way: a package the record does claim, whose table is read row by
 * row for the type the generator prints. Every optional member in the tree is written
 * `?: T | undefined`, and which `undefined` a row leaves out is a rule of this script that no
 * README can hold, since a README only holds the props its package happens to have.
 */

const SCRIPT = join(import.meta.dirname, "generate-readme-props.mjs");
const ROOT = join(import.meta.dirname, "..", "..");

/**
 * A throwaway package under a name no `SUBJECTS` entry claims, with a props region and a real
 * interface in it, so a failure cannot be blamed on a missing marker or a missing declaration.
 */
const scaffold = (name) => {
  const root = mkdtempSync(join(tmpdir(), "readme-props-"));

  writeFileSync(join(root, "package.json"), JSON.stringify({ name }));
  writeFileSync(
    join(root, "props.ts"),
    "export interface WidgetProps {\n  /** What it says. */\n  readonly label?: string;\n}\n",
  );
  writeFileSync(join(root, "README.md"), "<!-- props:start -->\n\n<!-- props:end -->\n");

  return root;
};

/** Runs the gate in `root` and returns its combined output and exit code. */
const check = (root) => {
  try {
    execFileSync("node", [SCRIPT, "--check"], { cwd: root, encoding: "utf8", stdio: "pipe" });

    return { code: 0, output: "" };
  } catch (error) {
    return { code: error.status, output: `${error.stdout}${error.stderr}` };
  }
};

test("a package absent from SUBJECTS fails, and the failure names it", () => {
  const root = scaffold("@mountaya/not-a-real-package");

  try {
    const { code, output } = check(root);

    expect(code).toBe(1);
    // By name, because the fix is an edit to one line of one file and the person reading this has
    // to know which package to write there.
    expect(output).toContain("@mountaya/not-a-real-package is not in SUBJECTS");
    // And both fixes, because "add an empty list" is the right answer for most packages and
    // nothing else in the repository would tell them so.
    expect(output).toContain("add an empty list");
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test("SUBJECTS claims every package on disk, and names no package that is gone", () => {
  // The freshness half, read off the source rather than imported: the module is a CLI that exits
  // as it loads, so importing it to read the record would end the test run.
  //
  // The script's own refusal only fires in the package it is run in, which makes it a gate on
  // the packages that exist and not on the one that is added next. This is that half: a package
  // directory appearing with no entry fails here, before anyone wires its lint at all.
  const source = readFileSync(SCRIPT, "utf8");
  const record = source.slice(source.indexOf("const SUBJECTS = {"));
  const claimed = [...record.slice(0, record.indexOf("\n};")).matchAll(/"(@mountaya\/[\w-]+)":/g)]
    .map((match) => match[1])
    .sort();

  const names = readdirSync(join(ROOT, "packages"))
    .map(
      (pkg) => JSON.parse(readFileSync(join(ROOT, "packages", pkg, "package.json"), "utf8")).name,
    )
    .sort();

  // Both controls. A record reader that stopped matching would claim nothing, and an empty list
  // of packages would be satisfied by any record at all.
  expect(names.length).toBeGreaterThan(1);
  expect(claimed).toEqual(names);
});

/**
 * The one package the record gives exactly one subject, as `[package, interface]`, read off the
 * source as the names are above. A scaffold under that name declares one interface and its table
 * has one section.
 */
const singleSubject = () => {
  const subject = /"(@mountaya\/[\w-]+)": \["(\w+)"\],/.exec(readFileSync(SCRIPT, "utf8"));
  // The control: a record written another way would leave nothing to scaffold.
  expect(subject).not.toBeNull();

  return [subject[1], subject[2]];
};

/**
 * A package under a claimed name that publishes one module as its root, with the files given
 * over it by path and an empty props region in its README.
 */
const publishing = (name, files) => {
  const root = mkdtempSync(join(tmpdir(), "readme-props-"));
  const written = {
    "README.md": "<!-- props:start -->\n\n<!-- props:end -->\n",
    "package.json": JSON.stringify({
      exports: { ".": { "@mountaya/source": "./src/index.ts" } },
      name,
    }),
    ...files,
  };

  for (const [path, text] of Object.entries(written)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }

  return root;
};

/** Runs the generator in `root` and returns its combined output and exit code. */
const generate = (root) => {
  try {
    execFileSync("node", [SCRIPT], { cwd: root, encoding: "utf8", stdio: "pipe" });

    return { code: 0, output: "" };
  } catch (error) {
    return { code: error.status, output: `${error.stdout}${error.stderr}` };
  }
};

test("a subject is found through what its package publishes, wherever its module is", () => {
  // The record names an interface and no path. A subject is one a consumer can import, so the
  // generator follows the entry points' re-exports to the module that declares it, and a module
  // that moves takes its table with it.
  const [name, declared] = singleSubject();
  const root = publishing(name, {
    "src/index.ts": `export type { Renamed as ${declared} } from "./relay.js";\n`,
    "src/moved/rules/options.ts":
      "export interface Declared {\n" +
      "  /** What it says. */\n" +
      "  readonly label?: string | undefined;\n" +
      "}\n",
    "src/relay.ts": 'export type { Declared as Renamed } from "./moved/rules/options.js";\n',
  });

  try {
    expect(generate(root)).toEqual({ code: 0, output: "" });
    expect(
      readFileSync(join(root, "README.md"), "utf8")
        .split("\n")
        .filter((line) => line.startsWith("| `") || line.startsWith("####")),
    ).toEqual([`#### \`${declared}\``, "| `label` | `string` | What it says. |"]);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test("a subject no entry point publishes fails, and the failure names it", () => {
  const [name, declared] = singleSubject();
  const root = publishing(name, {
    "src/index.ts": "export {};\n",
    "src/rules/options.ts":
      `export interface ${declared} {\n` +
      "  /** What it says. */\n" +
      "  readonly label?: string | undefined;\n" +
      "}\n",
  });

  try {
    const { code, output } = generate(root);

    expect(code).toBe(1);
    expect(output).toContain(`${name} publishes no interface named ${declared}`);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test("a row prints the type an optional prop states, and every other undefined as written", () => {
  const [name, declared] = singleSubject();
  const file = "src/rules/subject.ts";

  // Each member is one clause of the rule. The names say which.
  const members = [
    ["optional", "readonly optional?: string | undefined;"],
    ["optionalUnion", 'readonly optionalUnion?: "a" | "b" | undefined;'],
    ["optionalBroken", 'readonly optionalBroken?:\n    | "a"\n    | "b"\n    | undefined;'],
    ["optionalHandler", "readonly optionalHandler?: ((next: string) => void) | undefined;"],
    ["optionalAnswer", "readonly optionalAnswer?: (() => string | undefined) | undefined;"],
    ["optionalFirst", "readonly optionalFirst?: undefined | string;"],
    ["optionalAlone", "readonly optionalAlone?: undefined;"],
    ["required", "readonly required: string | undefined;"],
    ["requiredHandler", "readonly requiredHandler: (() => void) | undefined;"],
  ];

  const root = publishing(name, {
    [file]: [
      `export interface ${declared} {`,
      ...members.map(([member, signature]) => `  /** The ${member} one. */\n  ${signature}`),
      "}",
      "",
    ].join("\n"),
    "src/index.ts": `export type { ${declared} } from "./rules/subject.js";\n`,
  });

  try {
    execFileSync("node", [SCRIPT], { cwd: root, encoding: "utf8", stdio: "pipe" });

    const rows = readFileSync(join(root, "README.md"), "utf8")
      .split("\n")
      .filter((line) => line.startsWith("| `"));

    expect(rows).toEqual([
      // The trailing `undefined` of an optional prop repeats what a row says by carrying no
      // `(required)` mark, so it goes, and with it the parentheses it put around a function type.
      "| `optional` | `string` | The optional one. |",
      '| `optionalUnion` | `"a" \\| "b"` | The optionalUnion one. |',
      '| `optionalBroken` | `"a" \\| "b"` | The optionalBroken one. |',
      "| `optionalHandler` | `(next: string) => void` | The optionalHandler one. |",
      // An `undefined` a function answers is part of what the prop is, and one stated first, or
      // alone, is not the suffix every optional member carries.
      "| `optionalAnswer` | `() => string \\| undefined` | The optionalAnswer one. |",
      "| `optionalFirst` | `undefined \\| string` | The optionalFirst one. |",
      "| `optionalAlone` | `undefined` | The optionalAlone one. |",
      // A required prop's `undefined` is a value the caller has to be ready to pass.
      "| `required` **(required)** | `string \\| undefined` | The required one. |",
      "| `requiredHandler` **(required)** | `(() => void) \\| undefined` | The requiredHandler one. |",
    ]);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test("a cell holds the first sentence whole, whatever full stops it holds", () => {
  // A sentence ends at a full stop a space or the end follows, outside a code span. A member
  // read off a value, a file name, a decimal and an abbreviation each hold a full stop that
  // ends nothing, and a cell cut at one would close on an open code span.
  const [name, declared] = singleSubject();
  const docs = [
    ["handle", "The `map.raw` handle a host may reach for. It is the renderer's own."],
    ["pause", "Defaults to 1.5 seconds between attempts. Whole seconds are not required."],
    ["sheet", "Loads `styles.css` once, e.g. from the host's own bundle. Never twice."],
    ["plain", "One sentence and no more"],
  ];
  const root = publishing(name, {
    "src/index.ts": `export type { ${declared} } from "./rules/subject.js";\n`,
    "src/rules/subject.ts": [
      `export interface ${declared} {`,
      ...docs.map(([member, doc]) => `  /** ${doc} */\n  readonly ${member}?: string | undefined;`),
      "}",
      "",
    ].join("\n"),
  });

  try {
    expect(generate(root)).toEqual({ code: 0, output: "" });
    expect(
      readFileSync(join(root, "README.md"), "utf8")
        .split("\n")
        .filter((line) => line.startsWith("| `")),
    ).toEqual([
      "| `handle` | `string` | The `map.raw` handle a host may reach for. |",
      "| `pause` | `string` | Defaults to 1.5 seconds between attempts. |",
      "| `sheet` | `string` | Loads `styles.css` once, e.g. from the host's own bundle. |",
      "| `plain` | `string` | One sentence and no more |",
    ]);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test("a member of an unfolded group with no doc comment fails, and the failure names it", () => {
  // A group's members are rows of the same table, built from the same doc comments. One with
  // none would be a row with an empty cell, which is what the rule exists to refuse.
  const [name, declared] = singleSubject();
  const root = publishing(name, {
    "src/index.ts": `export type { ${declared} } from "./rules/subject.js";\n`,
    "src/rules/subject.ts":
      "export interface WidgetConfig {\n" +
      "  /** The accent a widget paints with. */\n" +
      "  readonly accent?: string | undefined;\n" +
      "  readonly undocumented?: string | undefined;\n" +
      "}\n" +
      `export interface ${declared} {\n` +
      "  /** How a widget looks. */\n" +
      "  readonly appearance?: WidgetConfig | undefined;\n" +
      "}\n",
  });

  try {
    const { code, output } = generate(root);

    expect(code).toBe(1);
    expect(output).toContain("WidgetConfig.undocumented has no doc comment.");
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test("a doc comment an unfolded group leaves with no property after it fails, and the failure names it", () => {
  // The rule a subject is held to, one level down. A block a renamed member left behind is read
  // by nobody, and the table goes on describing a group by the members that happen to be left.
  const [name, declared] = singleSubject();
  const root = publishing(name, {
    "src/index.ts": `export type { ${declared} } from "./rules/subject.js";\n`,
    "src/rules/subject.ts":
      "export interface WidgetConfig {\n" +
      "  /** The glow a widget had before it was renamed. */\n" +
      "  /** The accent a widget paints with. */\n" +
      "  readonly accent?: string | undefined;\n" +
      "  /** The border a widget lost. */\n" +
      "}\n" +
      `export interface ${declared} {\n` +
      "  /** How a widget looks. */\n" +
      "  readonly appearance?: WidgetConfig | undefined;\n" +
      "}\n",
  });

  try {
    const { code, output } = generate(root);

    expect(code).toBe(1);
    expect(output).toContain("WidgetConfig has 2 doc comment(s) with no property after them.");
    expect(output).toContain("- The glow a widget had before it was renamed. (above accent)");
    expect(output).toContain("- The border a widget lost. (after the last property)");
    // The next step, in the words a reader gets.
    expect(output).toContain(
      "follows it, and no row of the table reads it. Delete it, or put its property back.",
    );
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test("a subject lists the props it inherits from an interface of its package, ahead of its own", () => {
  // A prop a subject inherits is a prop a consumer may pass. Left out of the table, it is a
  // capability the README says the component does not have.
  const [name, declared] = singleSubject();
  const root = publishing(name, {
    "src/index.ts": `export type { ${declared} } from "./rules/subject.js";\n`,
    "src/rules/shared.ts":
      "export interface SharedProps {\n" +
      "  /** The class a host styles the root with. */\n" +
      "  readonly className?: string | undefined;\n" +
      "}\n",
    "src/rules/subject.ts":
      'import type { SharedProps } from "./shared.js";\n' +
      "interface LabelledProps extends SharedProps {\n" +
      "  /** What it says. */\n" +
      "  readonly label: string;\n" +
      "}\n" +
      `export interface ${declared} extends LabelledProps {\n` +
      "  /** How large it is drawn. */\n" +
      "  readonly size?: number | undefined;\n" +
      "}\n",
  });

  try {
    expect(generate(root)).toEqual({ code: 0, output: "" });
    expect(
      readFileSync(join(root, "README.md"), "utf8")
        .split("\n")
        .filter((line) => line.startsWith("| `")),
    ).toEqual([
      "| `className` | `string` | The class a host styles the root with. |",
      "| `label` **(required)** | `string` | What it says. |",
      "| `size` | `number` | How large it is drawn. |",
    ]);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

/** The rows of the props table a generator run wrote into a scaffold's README. */
const rowsWritten = (root) =>
  readFileSync(join(root, "README.md"), "utf8")
    .split("\n")
    .filter((line) => line.startsWith("| `"));

test("a prop a subject states again prints the subject's row alone", () => {
  // A subject narrows what it inherits by stating it again, and the prop a consumer passes is
  // the subject's: its type, its requirement and its sentence.
  const [name, declared] = singleSubject();
  const root = publishing(name, {
    "src/index.ts": `export type { ${declared} } from "./rules/subject.js";\n`,
    "src/rules/subject.ts":
      "interface LabelledProps {\n" +
      "  /** The class a host styles the root with. */\n" +
      "  readonly className?: string | undefined;\n" +
      "  /** What a labelled surface says. */\n" +
      "  readonly label?: string | undefined;\n" +
      "}\n" +
      `export interface ${declared} extends LabelledProps {\n` +
      "  /** What it says, which it cannot be drawn without. */\n" +
      "  readonly label: string;\n" +
      "}\n",
  });

  try {
    expect(generate(root)).toEqual({ code: 0, output: "" });
    expect(rowsWritten(root)).toEqual([
      "| `className` | `string` | The class a host styles the root with. |",
      "| `label` **(required)** | `string` | What it says, which it cannot be drawn without. |",
    ]);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test("a prop a subject inherits by more than one path prints once, as the first parent states it", () => {
  // A parent reached through each of the interfaces a subject extends, and a prop each of them
  // declares, are one prop to a consumer. Listed once a path, the table is long by rows that
  // describe nothing more.
  const [name, declared] = singleSubject();
  const root = publishing(name, {
    "src/index.ts": `export type { ${declared} } from "./rules/subject.js";\n`,
    "src/rules/subject.ts":
      "interface RootProps {\n" +
      "  /** The class a host styles the root with. */\n" +
      "  readonly className?: string | undefined;\n" +
      "}\n" +
      "interface LabelledProps extends RootProps {\n" +
      "  /** What it says. */\n" +
      "  readonly label: string;\n" +
      "  /** The tone a labelled surface is drawn in. */\n" +
      "  readonly tone?: string | undefined;\n" +
      "}\n" +
      "interface TonedProps extends RootProps {\n" +
      "  /** The tone a toned surface is drawn in. */\n" +
      "  readonly tone?: string | undefined;\n" +
      "}\n" +
      `export interface ${declared} extends LabelledProps, TonedProps {\n` +
      "  /** How large it is drawn. */\n" +
      "  readonly size?: number | undefined;\n" +
      "}\n",
  });

  try {
    expect(generate(root)).toEqual({ code: 0, output: "" });
    expect(rowsWritten(root)).toEqual([
      "| `className` | `string` | The class a host styles the root with. |",
      "| `label` **(required)** | `string` | What it says. |",
      "| `tone` | `string` | The tone a labelled surface is drawn in. |",
      "| `size` | `number` | How large it is drawn. |",
    ]);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test("a member an unfolded group states again, or inherits from each of its parents, is one row", () => {
  // The rule a subject is held to, one level down: a group's sub-table lists what a consumer
  // may state in it, each member once.
  const [name, declared] = singleSubject();
  const root = publishing(name, {
    "src/index.ts": `export type { ${declared} } from "./rules/subject.js";\n`,
    "src/rules/subject.ts":
      "export interface PaintConfig {\n" +
      "  /** The accent a painted surface takes. */\n" +
      "  readonly accent?: string | undefined;\n" +
      "  /** The border a painted surface takes. */\n" +
      "  readonly border?: string | undefined;\n" +
      "}\n" +
      "export interface OutlineConfig {\n" +
      "  /** The border an outlined surface takes. */\n" +
      "  readonly border?: string | undefined;\n" +
      "}\n" +
      "export interface WidgetConfig extends PaintConfig, OutlineConfig {\n" +
      "  /** The accent a widget paints with, which it cannot be drawn without. */\n" +
      "  readonly accent: string;\n" +
      "}\n" +
      `export interface ${declared} {\n` +
      "  /** How a widget looks. */\n" +
      "  readonly appearance?: WidgetConfig | undefined;\n" +
      "}\n",
  });

  try {
    expect(generate(root)).toEqual({ code: 0, output: "" });
    expect(rowsWritten(root)).toEqual([
      "| `appearance` | `WidgetConfig` | How a widget looks. |",
      "| `accent` **(required)** | `string` | The accent a widget paints with, which it cannot be drawn without. |",
      "| `border` | `string` | The border a painted surface takes. |",
    ]);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

/**
 * The files of a sibling installed beside a scaffold: a package that names the source of its
 * `./words` entry under the source condition, which is what makes one a sibling whatever scope
 * it is published under, and whose barrel hands on an interface a deeper module declares.
 */
const SIBLING_FILES = {
  "node_modules/@planted/sibling/package.json": JSON.stringify({
    exports: {
      "./package.json": "./package.json",
      "./words": { "@mountaya/source": "./src/words/index.ts", import: "./dist/words/index.js" },
    },
    name: "@planted/sibling",
  }),
  "node_modules/@planted/sibling/src/words/index.ts":
    'export type { Words as SiblingWords } from "./rules/config.js";\n',
  "node_modules/@planted/sibling/src/words/rules/config.ts":
    "export interface Words {\n" +
    "  /** The language a surface reads in. */\n" +
    "  readonly language?: string | undefined;\n" +
    "  /** The locale a number is written in. */\n" +
    "  readonly locale?: string | undefined;\n" +
    "}\n",
};

test("an unfolded group lists what it inherits from an interface its module keeps to itself", () => {
  // A parent declared beside the group and not exported is one the compiler reads, so the
  // members it declares are members a consumer may state in the group.
  const [name, declared] = singleSubject();
  const root = publishing(name, {
    "src/index.ts": `export type { ${declared} } from "./rules/subject.js";\n`,
    "src/rules/subject.ts":
      "interface PrivateConfig {\n" +
      "  /** The border a private surface takes. */\n" +
      "  readonly border?: string | undefined;\n" +
      "}\n" +
      "export interface WidgetConfig extends PrivateConfig {\n" +
      "  /** The accent a widget paints with. */\n" +
      "  readonly accent?: string | undefined;\n" +
      "}\n" +
      `export interface ${declared} {\n` +
      "  /** How a widget looks. */\n" +
      "  readonly appearance?: WidgetConfig | undefined;\n" +
      "}\n",
  });

  try {
    expect(generate(root)).toEqual({ code: 0, output: "" });
    expect(rowsWritten(root)).toEqual([
      "| `appearance` | `WidgetConfig` | How a widget looks. |",
      "| `accent` | `string` | The accent a widget paints with. |",
      "| `border` | `string` | The border a private surface takes. |",
    ]);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test("an unfolded group lists what it inherits from an interface a sibling publishes", () => {
  // The members a host sets most are the ones a shared interface declares once for the family.
  // The sibling is read where its manifest names its source, so the rows need no build of it.
  const [name, declared] = singleSubject();
  const root = publishing(name, {
    ...SIBLING_FILES,
    "src/index.ts": `export type { ${declared} } from "./rules/subject.js";\n`,
    "src/rules/subject.ts":
      'import type { SiblingWords } from "@planted/sibling/words";\n' +
      "export interface WordsConfig extends SiblingWords {\n" +
      "  /** The sentences of this package, merged onto the selected language. */\n" +
      "  readonly ownStrings?: string | undefined;\n" +
      "}\n" +
      `export interface ${declared} {\n` +
      "  /** Which words a widget says. */\n" +
      "  readonly i18n?: WordsConfig | undefined;\n" +
      "}\n",
  });

  try {
    expect(generate(root)).toEqual({ code: 0, output: "" });
    expect(rowsWritten(root)).toEqual([
      "| `i18n` | `WordsConfig` | Which words a widget says. |",
      "| `language` | `string` | The language a surface reads in. |",
      "| `locale` | `string` | The locale a number is written in. |",
      "| `ownStrings` | `string` | The sentences of this package, merged onto the selected language. |",
    ]);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test("a subject lists the props it inherits from an interface a sibling publishes", () => {
  // One rule for a subject and for a group: a parent is read where the compiler finds it.
  const [name, declared] = singleSubject();
  const root = publishing(name, {
    ...SIBLING_FILES,
    "src/index.ts": `export type { ${declared} } from "./rules/subject.js";\n`,
    "src/rules/subject.ts":
      'import type { SiblingWords } from "@planted/sibling/words";\n' +
      `export interface ${declared} extends SiblingWords {\n` +
      "  /** How large it is drawn. */\n" +
      "  readonly size?: number | undefined;\n" +
      "}\n",
  });

  try {
    expect(generate(root)).toEqual({ code: 0, output: "" });
    expect(rowsWritten(root)).toEqual([
      "| `language` | `string` | The language a surface reads in. |",
      "| `locale` | `string` | The locale a number is written in. |",
      "| `size` | `number` | How large it is drawn. |",
    ]);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test("an unfolded group that extends a type the generator cannot read fails, and the failure names the type", () => {
  // The rule a subject is held to, one level down. A sub-table printed without the members a
  // parent declares is short by the rows a host looks for first, and the run would exit 0.
  const [name, declared] = singleSubject();
  const group = (imported, parent) => ({
    ...SIBLING_FILES,
    "src/index.ts": `export type { ${declared} } from "./rules/subject.js";\n`,
    "src/rules/subject.ts":
      `${imported}\n` +
      `export interface WidgetConfig extends ${parent} {\n` +
      "  /** The accent a widget paints with. */\n" +
      "  readonly accent?: string | undefined;\n" +
      "}\n" +
      `export interface ${declared} {\n` +
      "  /** How a widget looks. */\n" +
      "  readonly appearance?: WidgetConfig | undefined;\n" +
      "}\n",
  });

  const unreadable = [
    // A package outside the family names no source this script may read.
    ['import type { ForeignConfig } from "some-design-system";', "ForeignConfig"],
    ['import type { ForeignConfig } from "some-design-system";', 'Omit<ForeignConfig, "accent">'],
    // A sibling is read by the entry a specifier names: one its manifest does not hold, and a
    // name its barrel does not publish, each lead to no declaration.
    ['import type { SiblingWords } from "@planted/sibling/absent";', "SiblingWords"],
    ['import type { Unpublished } from "@planted/sibling/words";', "Unpublished"],
  ];

  for (const [imported, parent] of unreadable) {
    const root = publishing(name, group(imported, parent));

    try {
      const { code, output } = generate(root);

      expect(code, parent).toBe(1);
      expect(output, parent).toContain(
        `WidgetConfig extends ${parent}, which is no interface this package declares`,
      );
      // The next step, in the words a reader gets.
      expect(output, parent).toContain("or of an entry point a sibling publishes its source for");
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  }
});

test("an unfolded group that extends an installed package's interface fails, since the package names no source", () => {
  const [name, declared] = singleSubject();
  // The package is installed and its manifest names `import` and `types`, so the compiler reads
  // its declaration file. It names no source condition, which is the one thing the generator
  // reads a parent through.
  const root = publishing(name, {
    "node_modules/some-design-system/dist/index.d.ts":
      "export interface ForeignConfig {\n" +
      "  /** A member of somebody else's contract. */\n" +
      "  readonly foreign?: string | undefined;\n" +
      "}\n",
    "node_modules/some-design-system/package.json": JSON.stringify({
      exports: {
        ".": { import: "./dist/index.js", types: "./dist/index.d.ts" },
        "./package.json": "./package.json",
      },
      name: "some-design-system",
    }),
    "src/index.ts": `export type { ${declared} } from "./rules/subject.js";\n`,
    "src/rules/subject.ts":
      'import type { ForeignConfig } from "some-design-system";\n' +
      "export interface WidgetConfig extends ForeignConfig {\n" +
      "  /** The accent a widget paints with. */\n" +
      "  readonly accent?: string | undefined;\n" +
      "}\n" +
      `export interface ${declared} {\n` +
      "  /** How a widget looks. */\n" +
      "  readonly appearance?: WidgetConfig | undefined;\n" +
      "}\n",
  });

  try {
    const { code, output } = generate(root);

    // No row is written from a declaration file of somebody else's contract.
    expect({ code, rows: code === 0 ? rowsWritten(root) : [] }).toEqual({ code: 1, rows: [] });
    expect(output).toContain("WidgetConfig extends ForeignConfig, which is no interface");
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test("a member a sibling's interface declares with no doc comment fails by that interface", () => {
  const [name, declared] = singleSubject();
  const root = publishing(name, {
    ...SIBLING_FILES,
    "node_modules/@planted/sibling/src/words/rules/config.ts":
      "export interface Words {\n  readonly language?: string | undefined;\n}\n",
    "src/index.ts": `export type { ${declared} } from "./rules/subject.js";\n`,
    "src/rules/subject.ts":
      'import type { SiblingWords } from "@planted/sibling/words";\n' +
      "export interface WordsConfig extends SiblingWords {\n" +
      "  /** The sentences of this package, merged onto the selected language. */\n" +
      "  readonly ownStrings?: string | undefined;\n" +
      "}\n" +
      `export interface ${declared} {\n` +
      "  /** Which words a widget says. */\n" +
      "  readonly i18n?: WordsConfig | undefined;\n" +
      "}\n",
  });

  try {
    const { code, output } = generate(root);

    expect(code).toBe(1);
    expect(output).toContain("Words.language has no doc comment.");
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test("an inherited prop with no doc comment fails by the interface that declares it", () => {
  const [name, declared] = singleSubject();
  const root = publishing(name, {
    "src/index.ts": `export type { ${declared} } from "./rules/subject.js";\n`,
    "src/rules/subject.ts":
      "interface LabelledProps {\n" +
      "  readonly label: string;\n" +
      "}\n" +
      `export interface ${declared} extends LabelledProps {\n` +
      "  /** How large it is drawn. */\n" +
      "  readonly size?: number | undefined;\n" +
      "}\n",
  });

  try {
    const { code, output } = generate(root);

    expect(code).toBe(1);
    expect(output).toContain("LabelledProps.label has no doc comment.");
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test("a subject that extends a type the generator cannot read fails, and the failure names the type", () => {
  // An interface of another package and a type built by a utility each hold props this script
  // has no declaration to read. A table printed without them would be short by rows nobody
  // counted, so the run ends on the parent's name.
  const [name, declared] = singleSubject();
  const subject = (parent) => ({
    "src/index.ts": `export type { ${declared} } from "./rules/subject.js";\n`,
    "src/rules/subject.ts":
      'import type { ForeignProps } from "some-design-system";\n' +
      `export interface ${declared} extends ${parent} {\n` +
      "  /** How large it is drawn. */\n" +
      "  readonly size?: number | undefined;\n" +
      "}\n",
  });

  for (const parent of ["ForeignProps", 'Omit<ForeignProps, "size">']) {
    const root = publishing(name, subject(parent));

    try {
      const { code, output } = generate(root);

      expect(code, parent).toBe(1);
      expect(output, parent).toContain(
        `${declared} extends ${parent}, which is no interface this package declares`,
      );
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  }
});
