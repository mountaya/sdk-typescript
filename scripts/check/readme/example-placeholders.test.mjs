import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import ts from "@typescript/typescript6";
import { expect, test } from "vite-plus/test";

/**
 * What a reader supplies before an example runs, held between the example's sources and its
 * README.
 *
 * An example cannot ship a key, so its sources stand a placeholder where one goes
 * (`const PUBLISHABLE_KEY = "pk_…";`) or read a variable off `process.env`, and its README
 * tells the reader which to replace and which to set. The sources and the README are written
 * by hand, apart, and nothing compiles a README: a source that gains `user_…` beside `pk_…`
 * builds, runs for whoever wrote it, and leaves the README sending a reader to replace one
 * value where the source states another beside it. The page then fails on the id nobody told
 * them about, with an error the API words for a caller who sent a wrong id.
 *
 * So the rule is read off the sources, with no list: **an example's README names every
 * placeholder its sources state and every variable of the environment they read.**
 *
 * A placeholder is a prefix, an underscore and an ellipsis (`pk_…`, `itin_…`) inside a string
 * of a module, which is the spelling every example here uses and the one an id of the API
 * starts with. A variable is a member read off `process.env` or `import.meta.env`, the members
 * Vite defines for itself aside: by a property, by a key written as a string, or by a
 * destructuring that names it. Both are read through the parser, so a comment that mentions
 * `pk_…` states nothing and a string that does is found wherever it sits.
 *
 * An environment read any other way names no variable a README can be held to: bound whole to
 * a name, handed on as a value, spread, or read by a key the module computes. The reader
 * follows no name, so such a line fails by its path and its number, where passing over it would
 * leave whatever is read behind it held to nothing. `process` and `import.meta` are read by
 * those names, and a declaration that binds either one whole to another name fails the same way.
 * So does an import from `node:process` that names `env`, or binds the module under a name
 * other than `process`.
 *
 * A README names a variable or a placeholder where it writes the name at its own boundaries: a
 * name that stands inside a longer one is another name, and names nothing.
 *
 * The rule runs one way. A README also names what a file outside `src` reads (the secret key a
 * development server holds, in a `vite.config.ts`), so a name the README holds and no source
 * states is no fault.
 */

const ROOT = join(import.meta.dirname, "..", "..", "..");
const EXAMPLES = join(ROOT, "examples");

/** A placeholder as a source spells one: a lowercase prefix, an underscore, an ellipsis. */
const PLACEHOLDER = /[a-z][a-z0-9]*_…/g;

/** The members of `import.meta.env` Vite defines itself, which no reader sets. */
const VITE_MEMBERS = new Set(["BASE_URL", "DEV", "MODE", "PROD", "SSR"]);

/** Whether an expression is `import.meta`, whose environment holds the members Vite defines. */
const isImportMeta = (node) => ts.isMetaProperty(node) && node.name.text === "meta";

/** Whether an expression is what holds an environment: `process`, by either name, or `import.meta`. */
const isEnvironmentHolder = (node) =>
  isImportMeta(node) ||
  (ts.isIdentifier(node) && node.text === "process") ||
  (ts.isPropertyAccessExpression(node) &&
    node.name.text === "process" &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === "globalThis");

/** Whether an expression reads the environment itself: `process.env` or `import.meta.env`. */
const isEnvironment = (node) =>
  (ts.isPropertyAccessExpression(node) &&
    node.name.text === "env" &&
    isEnvironmentHolder(node.expression)) ||
  (ts.isElementAccessExpression(node) &&
    ts.isStringLiteralLike(node.argumentExpression) &&
    node.argumentExpression.text === "env" &&
    isEnvironmentHolder(node.expression));

/** The specifiers Node's `process` module is imported by. */
const PROCESS_MODULES = new Set(["node:process", "process"]);

/**
 * Whether an import takes the environment, or what holds it, under a name this reader does not
 * follow: `env` by any local name, the default under a name other than `process`, or the
 * namespace under one.
 */
const importsEnvironmentUnfollowed = (node) => {
  if (
    !ts.isStringLiteral(node.moduleSpecifier) ||
    !PROCESS_MODULES.has(node.moduleSpecifier.text)
  ) {
    return false;
  }

  const clause = node.importClause;
  if (clause === undefined) {
    return false;
  }

  const bindings = clause.namedBindings;

  return (
    (clause.name !== undefined && clause.name.text !== "process") ||
    (bindings !== undefined &&
      (ts.isNamespaceImport(bindings)
        ? bindings.name.text !== "process"
        : bindings.elements.some(
            (element) => (element.propertyName ?? element.name).text === "env",
          )))
  );
};

/** Whether a node wraps an expression and reads nothing of it: parentheses and assertions. */
const isWrapper = (node) =>
  ts.isParenthesizedExpression(node) ||
  ts.isNonNullExpression(node) ||
  ts.isAsExpression(node) ||
  ts.isSatisfiesExpression(node);

/** The expression beneath the parentheses and assertions around it. */
const unwrapped = (node) => (isWrapper(node) ? unwrapped(node.expression) : node);

/**
 * The name a property key states where the text states one: an identifier, a string, or a
 * string between brackets. A key the module computes answers `undefined`.
 */
const keyName = (key) =>
  ts.isIdentifier(key) || ts.isStringLiteralLike(key)
    ? key.text
    : ts.isComputedPropertyName(key) && ts.isStringLiteralLike(key.expression)
      ? key.expression.text
      : undefined;

/**
 * statedIn lists what one source module asks its reader for: `placeholders`, each as the
 * source spells it, and `variables`, each by the name read. Both are in the order of the text,
 * and a name read or stated twice is listed once.
 *
 * `unreadable` lists each line that reads the environment and names no variable, as
 * `{ line, text }`: the environment bound whole to a name, handed on as a value, spread, or
 * read by a key the module computes. A variable read behind such a line is one this reader
 * cannot follow, so the line is refused where a silent pass would hold the README to nothing.
 */
const statedIn = (text, fileName = "module.tsx") => {
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true);
  const lines = text.split(/\r?\n/);
  const placeholders = new Set();
  const variables = new Set();
  const unreadable = new Map();

  // A member Vite defines is no variable where it is read off Vite's environment, and is one
  // like any other read off Node's.
  const record = (name, ofVite) => {
    if (!(ofVite && VITE_MEMBERS.has(name))) {
      variables.add(name);
    }
  };

  const refuse = (node) => {
    const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));

    unreadable.set(line + 1, lines[line].trim());
  };

  // A binding pattern over an environment names a variable by the property each element reads.
  // An element that takes the rest, or reads a key the module computes, names none.
  const readPattern = (pattern, ofVite) => {
    for (const element of pattern.elements) {
      const name =
        element.dotDotDotToken === undefined
          ? keyName(element.propertyName ?? element.name)
          : undefined;

      if (name === undefined) {
        refuse(element);
      } else {
        record(name, ofVite);
      }
    }
  };

  // One `process.env` or `import.meta.env`, by what the expression around it does with it.
  const readEnvironment = (environment) => {
    const ofVite = isImportMeta(environment.expression);
    let read = environment;

    while (isWrapper(read.parent)) {
      read = read.parent;
    }

    const reader = read.parent;

    if (ts.isPropertyAccessExpression(reader) && reader.expression === read) {
      record(reader.name.text, ofVite);
    } else if (
      ts.isElementAccessExpression(reader) &&
      reader.expression === read &&
      ts.isStringLiteralLike(reader.argumentExpression)
    ) {
      record(reader.argumentExpression.text, ofVite);
    } else if (
      ts.isVariableDeclaration(reader) &&
      reader.initializer === read &&
      ts.isObjectBindingPattern(reader.name)
    ) {
      readPattern(reader.name, ofVite);
    } else {
      refuse(environment);
    }
  };

  // `const { env } = process`: the environment taken out of its holder by a destructuring,
  // which names its variables only where the element is a pattern itself.
  const readHolderPattern = (declaration) => {
    const holder = unwrapped(declaration.initializer);

    for (const element of declaration.name.elements) {
      if (element.dotDotDotToken !== undefined) {
        refuse(element);
      } else if (keyName(element.propertyName ?? element.name) === "env") {
        if (ts.isObjectBindingPattern(element.name)) {
          readPattern(element.name, isImportMeta(holder));
        } else {
          refuse(element);
        }
      }
    }
  };

  const visit = (node) => {
    if (
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node)
    ) {
      for (const [placeholder] of node.text.matchAll(PLACEHOLDER)) {
        placeholders.add(placeholder);
      }
    } else if (isEnvironment(node)) {
      readEnvironment(node);
    } else if (ts.isImportDeclaration(node) && importsEnvironmentUnfollowed(node)) {
      refuse(node);
    } else if (
      ts.isVariableDeclaration(node) &&
      node.initializer !== undefined &&
      isEnvironmentHolder(unwrapped(node.initializer))
    ) {
      if (ts.isObjectBindingPattern(node.name)) {
        readHolderPattern(node);
      } else {
        refuse(node);
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(source);

  return {
    placeholders: [...placeholders],
    unreadable: [...unreadable]
      .sort(([a], [b]) => a - b)
      .map(([line, lineText]) => ({ line, text: lineText })),
    variables: [...variables],
  };
};

test("the reader finds a placeholder in a string and a variable read off the environment, and no other", () => {
  const stated = statedIn(
    [
      "// A comment that mentions user_… states nothing.",
      'const PUBLISHABLE_KEY = "pk_…";',
      // A template with a substitution, whose head and tail are each a string of the module.
      "const message = `Set MOUNTAYA_SECRET_KEY (sk_…) for $" +
        "{PUBLISHABLE_KEY}, then itin_… too`;",
      "const secretKey = process.env.MOUNTAYA_SECRET_KEY;",
      'const again = process.env["MOUNTAYA_SECRET_KEY"];',
      'const itineraryId = import.meta.env.VITE_MOUNTAYA_ITINERARY_ID ?? "itin_…";',
      "const development = import.meta.env.DEV;",
      "const settings = { env: { HOME: 1 } }.env.HOME;",
      "export const view = <p>Loading…</p>;",
      // A destructuring names each variable by the property an element reads, whatever the
      // element binds it to, and a default beside it is a string of the module.
      "const { MOUNTAYA_PUBLISHABLE_KEY } = process.env;",
      "const {",
      '  VITE_MOUNTAYA_COLLECTION_ID: collectionId = "col_…",',
      '  "VITE_MOUNTAYA_USER_ID": userId,',
      "  PROD,",
      "} = import.meta.env;",
      "const { env: { MOUNTAYA_ORGANIZATION_ID } } = process;",
      // The environment past what wraps it, and a member Vite defines read off Node's.
      'const region = (process.env as Record<string, string>)["MOUNTAYA_REGION"];',
      "const mode = globalThis.process.env!.MODE;",
    ].join("\n"),
  );

  expect(stated).toEqual({
    placeholders: ["pk_…", "sk_…", "itin_…", "col_…"],
    unreadable: [],
    variables: [
      "MOUNTAYA_SECRET_KEY",
      "VITE_MOUNTAYA_ITINERARY_ID",
      "MOUNTAYA_PUBLISHABLE_KEY",
      "VITE_MOUNTAYA_COLLECTION_ID",
      "VITE_MOUNTAYA_USER_ID",
      "MOUNTAYA_ORGANIZATION_ID",
      "MOUNTAYA_REGION",
      "MODE",
    ],
  });
});

test("the reader refuses an environment it can name no variable of, by the line that reads it", () => {
  const stated = statedIn(
    [
      "const env = process.env;",
      "const key = env.MOUNTAYA_PUBLISHABLE_KEY;",
      "configure(import.meta.env);",
      "const named = process.env[name];",
      "const { MOUNTAYA_SECRET_KEY, ...others } = process.env;",
      "const { [name]: computed } = import.meta.env;",
      "const { env: whole } = process;",
      "const copy = { ...process.env };",
      "const secretKey = process.env.MOUNTAYA_SECRET_KEY;",
      "const node = process;",
      'import { env as fromNode } from "node:process";',
      'import nodeProcess from "node:process";',
      'import * as host from "process";',
      'import process, { argv } from "node:process";',
    ].join("\n"),
  );

  // A variable read through a name the environment is bound to is one the reader cannot
  // follow, so the binding is what it refuses. What a line names beside what it hides is kept.
  expect(stated.variables).toEqual(["MOUNTAYA_SECRET_KEY"]);
  expect(stated.unreadable).toEqual([
    { line: 1, text: "const env = process.env;" },
    { line: 3, text: "configure(import.meta.env);" },
    { line: 4, text: "const named = process.env[name];" },
    { line: 5, text: "const { MOUNTAYA_SECRET_KEY, ...others } = process.env;" },
    { line: 6, text: "const { [name]: computed } = import.meta.env;" },
    { line: 7, text: "const { env: whole } = process;" },
    { line: 8, text: "const copy = { ...process.env };" },
    { line: 10, text: "const node = process;" },
    // The environment, or what holds it, imported under a name the reader does not follow. The
    // last import binds `process` under its own name and names no `env`, so it is read.
    { line: 11, text: 'import { env as fromNode } from "node:process";' },
    { line: 12, text: 'import nodeProcess from "node:process";' },
    { line: 13, text: 'import * as host from "process";' },
  ]);
  expect(unreadableIn([{ path: "src/main.ts", ...stated }]).slice(0, 1)).toEqual([
    "src/main.ts:1 reads the environment and names no variable (`const env = process.env;`): " +
      "read each variable by its name, as `process.env.NAME` or in a destructuring that names it",
  ]);
});

/** A character a name is made of, so one beside a name belongs to a longer name. */
const NAME_CHARACTER = /[A-Za-z0-9_]/;

/**
 * Whether a README writes `name` at its own boundaries: with no character of a name before it
 * and, where `closed`, none after it. A placeholder ends on its ellipsis, so nothing after it
 * can lengthen it.
 */
const namesAtItsBoundaries = (readme, name, closed) => {
  for (let at = readme.indexOf(name); at !== -1; at = readme.indexOf(name, at + 1)) {
    const before = at === 0 ? "" : readme[at - 1];
    const after = readme[at + name.length] ?? "";

    if (!NAME_CHARACTER.test(before) && !(closed && NAME_CHARACTER.test(after))) {
      return true;
    }
  }

  return false;
};

/**
 * unnamedIn lists what a README leaves out of what its example's sources state, each as a
 * sentence that names the source.
 */
const unnamedIn = (readme, sources) =>
  sources.flatMap(({ path, placeholders, variables }) => [
    ...placeholders
      .filter((placeholder) => !namesAtItsBoundaries(readme, placeholder, false))
      .map((placeholder) => `${path} states the placeholder ${placeholder}`),
    ...variables
      .filter((name) => !namesAtItsBoundaries(readme, name, true))
      .map((name) => `${path} reads the variable ${name}`),
  ]);

/**
 * unreadableIn lists each line of an example's sources that reads the environment and names no
 * variable, as a sentence that opens with the path and the line.
 */
const unreadableIn = (sources) =>
  sources.flatMap(({ path, unreadable }) =>
    unreadable.map(
      ({ line, text }) =>
        `${path}:${line} reads the environment and names no variable (\`${text}\`): read each ` +
        "variable by its name, as `process.env.NAME` or in a destructuring that names it",
    ),
  );

test("the rule names what a README leaves out, by the source that states it", () => {
  const sources = [
    { path: "src/Studio.tsx", placeholders: ["pk_…", "user_…"], variables: [] },
    { path: "src/main.ts", placeholders: [], variables: ["MOUNTAYA_SECRET_KEY"] },
  ];

  expect(
    unnamedIn(
      "Replace `pk_…` and `user_…` in `src/Studio.tsx`, and set MOUNTAYA_SECRET_KEY=sk_….",
      sources,
    ),
  ).toEqual([]);
  // The README one placeholder behind its file, which is the defect the rule is for.
  expect(unnamedIn("Replace `pk_…` in `src/Studio.tsx`.", sources)).toEqual([
    "src/Studio.tsx states the placeholder user_…",
    "src/main.ts reads the variable MOUNTAYA_SECRET_KEY",
  ]);
  // A name inside a longer name is another name: the README names neither of these.
  expect(
    unnamedIn("Set VITE_MOUNTAYA_PUBLISHABLE_KEY and MOUNTAYA_KEY_ID, and replace `superuser_…`.", [
      {
        path: "src/main.ts",
        placeholders: ["user_…"],
        variables: ["MOUNTAYA_PUBLISHABLE_KEY", "MOUNTAYA_KEY"],
      },
    ]),
  ).toEqual([
    "src/main.ts states the placeholder user_…",
    "src/main.ts reads the variable MOUNTAYA_PUBLISHABLE_KEY",
    "src/main.ts reads the variable MOUNTAYA_KEY",
  ]);
  // The same names at their own boundaries, in the marks a README writes around one.
  expect(
    unnamedIn('Set `MOUNTAYA_KEY`=sk_…, then (MOUNTAYA_PUBLISHABLE_KEY) and "user_…".', [
      {
        path: "src/main.ts",
        placeholders: ["user_…", "sk_…"],
        variables: ["MOUNTAYA_PUBLISHABLE_KEY", "MOUNTAYA_KEY"],
      },
    ]),
  ).toEqual([]);
});

/** Every hand-written TypeScript module under a directory, by absolute path. */
const modulesUnder = (dir) =>
  statSync(dir, { throwIfNoEntry: false })?.isDirectory()
    ? readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
        entry.isDirectory()
          ? modulesUnder(join(dir, entry.name))
          : /\.tsx?$/.test(entry.name)
            ? [join(dir, entry.name)]
            : [],
      )
    : [];

test("every example's README names each placeholder and each variable its sources state", () => {
  const examples = readdirSync(EXAMPLES)
    .map((name) => join(EXAMPLES, name))
    .filter((dir) => statSync(dir).isDirectory())
    .sort();

  // The walk's control: an empty list of examples would satisfy the rule below.
  expect(examples.length).toBeGreaterThan(1);

  const faults = [];
  let checked = 0;

  for (const dir of examples) {
    const readme = readFileSync(join(dir, "README.md"), "utf8");
    const sources = modulesUnder(join(dir, "src")).map((file) => ({
      path: relative(ROOT, file),
      ...statedIn(readFileSync(file, "utf8"), file),
    }));

    // The control for this example: one that holds no module is one the walk did not read.
    expect(sources.length, relative(ROOT, dir)).toBeGreaterThan(0);

    checked += sources.reduce(
      (total, { placeholders, variables }) => total + placeholders.length + variables.length,
      0,
    );
    faults.push(
      ...unnamedIn(readme, sources).map(
        (fault) => `${fault}, and ${relative(ROOT, join(dir, "README.md"))} does not name it`,
      ),
      ...unreadableIn(sources),
    );
  }

  console.log(`example-placeholders: ${checked} checked, 0 exempt`);

  // The reader's control: the examples state placeholders today, and a reader that found none
  // would hold every README to nothing.
  expect(checked, "the reader found almost nothing the examples ask for").toBeGreaterThan(5);
  expect(
    faults,
    "a reader follows the README to run an example: name there each value to replace and each " +
      "variable to set",
  ).toEqual([]);
});
